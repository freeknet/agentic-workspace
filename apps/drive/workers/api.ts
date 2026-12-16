import { Hono } from "hono";
import { z } from "zod";
import { DEFAULT_SHARE_DAYS, FREE_STORAGE_BYTES, MAX_SHARE_DAYS } from "../shared/limits";
import { errorStatus } from "./drive-do";
import { abortUpload, beginUpload, completeUpload, copyFile, createDocument, indexBatch, indexItem, restoreVersion, saveContent, serveFile, uploadPart } from "./files";
import { sameOriginOnly } from "./same-origin";
import { driveStub, type DriveVariables, type Env } from "./types";

export const api = new Hono<{ Bindings: Env; Variables: DriveVariables }>().basePath("/api");

api.onError((e, c) => {
	if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "Invalid request" }, 400);
	const { status, message } = errorStatus(e);
	if (status === 500) console.error("API error:", e);
	return c.json({ error: message }, status);
});

// CSRF: Access authenticates by cookie, so another site's form or fetch would
// carry it. Writes must come from this origin.
api.use("*", sameOriginOnly);

/**
 * The signed-in owner for this request, set by the Access middleware in app.ts.
 * If it is somehow missing (a plumbing mistake, a route reached without the
 * middleware), fail closed rather than let an unscoped query run — the DO
 * would reject an empty owner anyway, but refusing here is unambiguous.
 */
function ownerOf(c: { get: (k: "owner") => string | undefined }): string {
	const owner = c.get("owner");
	if (!owner) throw new Error("[400] Not signed in");
	return owner;
}

const id = z.uuid();
const parentId = id.nullable();

async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
	const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
	if (!parsed.success) throw new Error(`[400] ${parsed.error.issues[0]?.message ?? "Invalid request"}`);
	return parsed.data;
}

export function shareUrl(env: Env, token: string): string {
	return `${(env.PUBLIC_URL || "").replace(/\/$/, "")}/s/${token}`;
}

export function shareExpiry(days: number | null | undefined): number | null {
	if (days === null) return null;
	const d = days ?? DEFAULT_SHARE_DAYS;
	return Date.now() + Math.min(Math.max(d, 1), MAX_SHARE_DAYS) * 86_400_000;
}

/** Settings the browser needs: where the other apps live, for the app switcher. */
api.get("/config", (c) => c.json({ mailUrl: c.env.MAIL_URL || null, adminUrl: c.env.ADMIN_URL || null, calendarUrl: c.env.CALENDAR_URL || null }));

// ── browsing ───────────────────────────────────────────────────────

api.get("/files", async (c) => {
	const parent = c.req.query("parent");
	return c.json(await driveStub(c.env).list(parent && parent !== "root" ? id.parse(parent) : null, ownerOf(c)));
});

api.get("/files/:id", async (c) => {
	const item = await driveStub(c.env).getItem(id.parse(c.req.param("id")), ownerOf(c));
	return item ? c.json(item) : c.json({ error: "Not found" }, 404);
});

api.get("/files/:id/content", async (c) => {
	const item = await driveStub(c.env).getItem(id.parse(c.req.param("id")), ownerOf(c));
	if (!item || item.kind !== "file" || item.trashed_at) return c.json({ error: "Not found" }, 404);
	return serveFile(c.env, item, c.req.raw, { download: c.req.query("download") === "1" });
});

api.get("/search", async (c) => c.json({ items: await driveStub(c.env).search(c.req.query("q") ?? "", ownerOf(c)) }));

// Full-text search: the browser indexes the owner's files uploaded before it existed, a batch at a time.
api.post("/search/reindex", async (c) => {
	const looked = await indexBatch(c.env, 25, ownerOf(c));
	return c.json({ indexed: looked, done: looked < 25 });
});

// ── editing ────────────────────────────────────────────────────────

api.post("/docs", async (c) => {
	const b = await body(c, z.object({ parentId, kind: z.enum(["doc", "sheet", "text"]), name: z.string().max(255).optional() }));
	return c.json(await createDocument(c.env, b.parentId, b.kind, ownerOf(c), b.name), 201);
});

api.put("/files/:id/content", async (c) => {
	const text = await c.req.text();
	return c.json(await saveContent(c.env, id.parse(c.req.param("id")), text, ownerOf(c)));
});

api.get("/files/:id/versions", async (c) => c.json({ versions: await driveStub(c.env).listVersions(id.parse(c.req.param("id")), ownerOf(c)) }));

api.get("/files/:id/versions/:vid", async (c) => {
	const v = await driveStub(c.env).getVersion(id.parse(c.req.param("id")), id.parse(c.req.param("vid")), ownerOf(c));
	const obj = v ? await c.env.BUCKET.get(v.r2_key) : null;
	if (!obj) return c.json({ error: "Version not found" }, 404);
	return new Response(obj.body, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" } });
});

api.post("/files/:id/versions/:vid/restore", async (c) => c.json(await restoreVersion(c.env, id.parse(c.req.param("id")), id.parse(c.req.param("vid")), ownerOf(c))));

api.get("/stats", async (c) => c.json({ ...(await driveStub(c.env).stats(ownerOf(c))), limit: FREE_STORAGE_BYTES }));

// ── changing ───────────────────────────────────────────────────────

api.post("/folders", async (c) => {
	const b = await body(c, z.object({ parentId, name: z.string() }));
	return c.json(await driveStub(c.env).createFolder(b.parentId, b.name, ownerOf(c)), 201);
});

api.patch("/files/:id", async (c) => {
	const b = await body(
		c,
		z.object({
			name: z.string().optional(),
			parentId: parentId.optional(),
			starred: z.boolean().optional(),
			color: z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/), z.null()]).optional(),
		}),
	);
	const drive = driveStub(c.env);
	const owner = ownerOf(c);
	const itemId = id.parse(c.req.param("id"));
	const { starred, color, ...rest } = b;
	let item = starred === undefined ? null : await drive.setStarred(itemId, starred, owner);
	if (color !== undefined) item = await drive.setColor(itemId, color ? color.toLowerCase() : null, owner);
	if (rest.name !== undefined || rest.parentId !== undefined) item = await drive.update(itemId, rest, owner);
	return item ? c.json(item) : c.json(await drive.getItem(itemId, owner));
});

api.get("/recent", async (c) => c.json({ items: await driveStub(c.env).listRecent(ownerOf(c), Number(c.req.query("limit") ?? 50) || 50) }));

api.get("/starred", async (c) => c.json({ items: await driveStub(c.env).listStarred(ownerOf(c)) }));

/** Move to the trash, or with ?permanent=1 delete a trashed item for good. */
api.delete("/files/:id", async (c) => {
	const drive = driveStub(c.env);
	const owner = ownerOf(c);
	const itemId = id.parse(c.req.param("id"));
	if (c.req.query("permanent") === "1") return c.json({ deleted: await drive.purge(itemId, owner) });
	return c.json(await drive.trash(itemId, owner));
});

api.post("/files/:id/copy", async (c) => {
	const item = await copyFile(c.env, id.parse(c.req.param("id")), ownerOf(c));
	c.executionCtx.waitUntil(indexItem(c.env, item).catch(() => {}));
	return c.json(item, 201);
});

api.post("/files/:id/restore", async (c) => c.json(await driveStub(c.env).restore(id.parse(c.req.param("id")), ownerOf(c))));

api.get("/trash", async (c) => c.json({ items: await driveStub(c.env).listTrash(ownerOf(c)) }));

api.delete("/trash", async (c) => c.json({ deleted: await driveStub(c.env).emptyTrash(ownerOf(c)) }));

// ── uploads (R2 multipart; each part is its own request, under the 100 MB cap) ──

api.post("/uploads", async (c) => {
	const b = await body(c, z.object({ parentId, name: z.string(), size: z.number().int().nonnegative(), mime: z.string().optional() }));
	const result = await beginUpload(c.env, b, ownerOf(c));
	if ("file" in result) c.executionCtx.waitUntil(indexItem(c.env, result.file).catch(() => {}));
	return c.json(result, 201);
});

api.put("/uploads/:id/parts/:n", async (c) => {
	const length = Number(c.req.header("content-length"));
	if (!Number.isFinite(length)) return c.json({ error: "Content-Length is required" }, 411);
	return c.json(await uploadPart(c.env, id.parse(c.req.param("id")), Number(c.req.param("n")), c.req.raw.body, length, ownerOf(c)));
});

api.post("/uploads/:id/complete", async (c) => {
	const b = await body(c, z.object({ parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string() })).min(1) }));
	const item = await completeUpload(c.env, id.parse(c.req.param("id")), b.parts, ownerOf(c));
	// Text files go into the full-text search index (in the background).
	c.executionCtx.waitUntil(indexItem(c.env, item).catch(() => {}));
	return c.json(item, 201);
});

api.delete("/uploads/:id", async (c) => {
	await abortUpload(c.env, id.parse(c.req.param("id")), ownerOf(c));
	return c.body(null, 204);
});

// ── share links ────────────────────────────────────────────────────

api.get("/files/:id/shares", async (c) => {
	const shares = await driveStub(c.env).listShares(id.parse(c.req.param("id")), ownerOf(c));
	return c.json({ shares: shares.map((s) => ({ ...s, url: shareUrl(c.env, s.token) })) });
});

api.post("/files/:id/shares", async (c) => {
	const b = await body(c, z.object({ expiresInDays: z.number().int().min(1).max(MAX_SHARE_DAYS).nullable().optional() }));
	const share = await driveStub(c.env).createShare(id.parse(c.req.param("id")), shareExpiry(b.expiresInDays), ownerOf(c));
	return c.json({ ...share, url: shareUrl(c.env, share.token) }, 201);
});

api.delete("/shares/:token", async (c) => {
	const ok = await driveStub(c.env).revokeShare(c.req.param("token"), ownerOf(c));
	return ok ? c.body(null, 204) : c.json({ error: "Not found" }, 404);
});
