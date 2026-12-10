import { SELF, env, createExecutionContext, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { DriveService } from "../workers/service";
import type { Env } from "../workers/types";

const E = env as unknown as Env;
const BASE = "https://drive.example.com";

/** `headers` may include `x-test-owner` to act as a particular person (see test/worker-entry.ts). */
async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
	const init: RequestInit = { method, headers: { ...headers } };
	if (body instanceof Uint8Array || typeof body === "string") {
		init.body = body;
		(init.headers as Record<string, string>)["Content-Length"] = String(typeof body === "string" ? new TextEncoder().encode(body).length : body.byteLength);
	} else if (body !== undefined) {
		init.body = JSON.stringify(body);
		(init.headers as Record<string, string>)["Content-Type"] = "application/json";
	}
	const res = await SELF.fetch(BASE + path, init);
	const type = res.headers.get("content-type") ?? "";
	const data = type.includes("json") ? await res.json() : await res.text();
	return { status: res.status, data: data as T, headers: res.headers };
}

/** Upload a small file (one part) through the public API, optionally as a given owner (x-test-owner). */
async function upload(name: string, content: string, parentId: string | null = null, mime = "text/plain", headers: Record<string, string> = {}) {
	const bytes = new TextEncoder().encode(content);
	const begin = await call("POST", "/api/uploads", { parentId, name, size: bytes.byteLength, mime }, headers);
	expect(begin.status).toBe(201);
	if (begin.data.file) return begin.data.file;
	const part = await call("PUT", `/api/uploads/${begin.data.uploadId}/parts/1`, bytes, headers);
	expect(part.status).toBe(200);
	const done = await call("POST", `/api/uploads/${begin.data.uploadId}/complete`, { parts: [part.data] }, headers);
	expect(done.status).toBe(201);
	return done.data;
}

describe("folders", () => {
	it("creates, lists, renames and moves", async () => {
		const docs = (await call("POST", "/api/folders", { parentId: null, name: "Docs" })).data;
		const work = (await call("POST", "/api/folders", { parentId: docs.id, name: "  Work  " })).data;
		expect(work.name).toBe("Work");
		await upload("b.txt", "bee");
		const root = (await call("GET", "/api/files")).data;
		expect(root.items.map((i: any) => i.name)).toEqual(["Docs", "b.txt"]);
		const inside = (await call("GET", `/api/files?parent=${docs.id}`)).data;
		expect(inside.breadcrumbs).toEqual([{ id: docs.id, name: "Docs" }]);
		expect((await call("PATCH", `/api/files/${work.id}`, { name: "Jobs", parentId: null })).data).toMatchObject({ name: "Jobs", parent_id: null });
	});

	it("refuses to move a folder into itself or a subfolder", async () => {
		const a = (await call("POST", "/api/folders", { parentId: null, name: "A" })).data;
		const b = (await call("POST", "/api/folders", { parentId: a.id, name: "B" })).data;
		expect((await call("PATCH", `/api/files/${a.id}`, { parentId: b.id })).status).toBe(409);
		expect((await call("PATCH", `/api/files/${a.id}`, { parentId: a.id })).status).toBe(409);
	});

	it("rejects empty names and unknown folders", async () => {
		expect((await call("POST", "/api/folders", { parentId: null, name: "  " })).status).toBe(400);
		expect((await call("POST", "/api/folders", { parentId: crypto.randomUUID(), name: "x" })).status).toBe(404);
		expect((await call("GET", "/api/files?parent=not-a-uuid")).status).toBe(400);
	});
});

describe("uploads and downloads", () => {
	it("stores a file and serves it back, with Range", async () => {
		const f = await upload("hello.txt", "hello world");
		expect(f).toMatchObject({ name: "hello.txt", size: 11, mime: "text/plain" });
		const full = await call("GET", `/api/files/${f.id}/content`);
		expect(full.data).toBe("hello world");
		expect(full.headers.get("content-security-policy")).toContain("sandbox");
		expect(full.headers.get("content-disposition")).toMatch(/^inline/);
		const part = await call("GET", `/api/files/${f.id}/content`, undefined, { Range: "bytes=6-10" });
		expect(part.status).toBe(206);
		expect(part.data).toBe("world");
		expect(part.headers.get("content-range")).toBe("bytes 6-10/11");
	});

	it("never serves HTML inline", async () => {
		const f = await upload("x.html", "<script>alert(1)</script>", null, "text/html");
		const res = await call("GET", `/api/files/${f.id}/content`);
		expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
		expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
	});

	it("keeps non-ASCII file names", async () => {
		const f = await upload("résumé 2026.txt", "x");
		const res = await call("GET", `/api/files/${f.id}/content?download=1`);
		expect(res.headers.get("content-disposition")).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9%202026.txt");
	});

	it("handles empty files without a multipart upload", async () => {
		const f = await upload("empty.txt", "");
		expect(f.size).toBe(0);
		expect((await call("GET", `/api/files/${f.id}/content`)).data).toBe("");
	});

	it("checks part sizes, part numbers and the size limit", async () => {
		const begin = (await call("POST", "/api/uploads", { parentId: null, name: "a.bin", size: 10 })).data;
		expect(begin).toMatchObject({ partCount: 1 });
		expect((await call("PUT", `/api/uploads/${begin.uploadId}/parts/1`, new Uint8Array(9))).status).toBe(400);
		expect((await call("PUT", `/api/uploads/${begin.uploadId}/parts/2`, new Uint8Array(10))).status).toBe(400);
		expect((await call("POST", `/api/uploads/${begin.uploadId}/complete`, { parts: [] })).status).toBe(400);
		expect((await call("POST", "/api/uploads", { parentId: null, name: "big", size: 6 * 1024 ** 3 })).status).toBe(413);
	});

	it("aborts an upload", async () => {
		const begin = (await call("POST", "/api/uploads", { parentId: null, name: "a.bin", size: 10 })).data;
		expect((await call("DELETE", `/api/uploads/${begin.uploadId}`)).status).toBe(204);
		expect((await call("PUT", `/api/uploads/${begin.uploadId}/parts/1`, new Uint8Array(10))).status).toBe(404);
	});
});

describe("trash", () => {
	it("trashes a folder with its contents, restores it, and purges R2 on delete", async () => {
		const dir = (await call("POST", "/api/folders", { parentId: null, name: "Old" })).data;
		const f = await upload("in.txt", "inside", dir.id);
		const key = (await call("GET", `/api/files/${f.id}`)).data.r2_key;
		await call("DELETE", `/api/files/${dir.id}`);
		expect((await call("GET", "/api/files")).data.items).toEqual([]);
		expect((await call("GET", "/api/trash")).data.items.map((i: any) => i.name)).toEqual(["Old"]);
		expect((await call("GET", `/api/files/${f.id}/content`)).status).toBe(404);

		await call("POST", `/api/files/${dir.id}/restore`);
		expect((await call("GET", `/api/files?parent=${dir.id}`)).data.items.map((i: any) => i.name)).toEqual(["in.txt"]);

		await call("DELETE", `/api/files/${dir.id}`);
		expect((await call("DELETE", `/api/files/${dir.id}?permanent=1`)).data).toEqual({ deleted: 2 });
		expect(await E.BUCKET.head(key)).toBeNull();
	});

	it("only deletes for good what is in the trash", async () => {
		const f = await upload("keep.txt", "x");
		expect((await call("DELETE", `/api/files/${f.id}?permanent=1`)).status).toBe(409);
	});

	it("counts storage, including the trash", async () => {
		await upload("a.txt", "12345");
		const b = await upload("b.txt", "123");
		await call("DELETE", `/api/files/${b.id}`);
		expect((await call("GET", "/api/stats")).data).toMatchObject({ bytes: 8, files: 2, trashBytes: 3, limit: 10 * 1024 ** 3 });
	});
});

describe("starred and recent", () => {
	it("stars items without changing their modified time, and lists recent files", async () => {
		const a = await upload("a.txt", "a");
		const dir = (await call("POST", "/api/folders", { parentId: null, name: "Keep" })).data;
		const b = await upload("b.txt", "b");
		const starred = (await call("PATCH", `/api/files/${a.id}`, { starred: true })).data;
		expect(starred.starred).toBe(1);
		expect(starred.updated_at).toBe(a.updated_at);
		await call("PATCH", `/api/files/${dir.id}`, { starred: true });
		expect((await call("GET", "/api/starred")).data.items.map((i: any) => i.name)).toEqual(["Keep", "a.txt"]);
		expect((await call("GET", "/api/recent")).data.items.map((i: any) => i.name)).toEqual(["b.txt", "a.txt"]);
		await call("DELETE", `/api/files/${a.id}`);
		expect((await call("GET", "/api/starred")).data.items.map((i: any) => i.name)).toEqual(["Keep"]);
		expect((await call("GET", "/api/recent")).data.items.map((i: any) => i.name)).toEqual([b.name]);
	});
});

describe("search", () => {
	it("finds by name and treats % and _ literally", async () => {
		await upload("Budget 2026.xlsx", "x");
		await upload("100%_done.txt", "x");
		expect((await call("GET", "/api/search?q=budget")).data.items.map((i: any) => i.name)).toEqual(["Budget 2026.xlsx"]);
		expect((await call("GET", "/api/search?q=%25_")).data.items.map((i: any) => i.name)).toEqual(["100%_done.txt"]);
	});
});

describe("share links", () => {
	it("serves a public page and download, counts downloads, and can be revoked", async () => {
		const f = await upload("report.pdf", "%PDF-1.4 fake", null, "application/pdf");
		const s = (await call("POST", `/api/files/${f.id}/shares`, { expiresInDays: 7 })).data;
		expect(s.url).toBe(`${BASE}/s/${s.token}`);
		expect(s.expires_at).toBeGreaterThan(Date.now() + 6 * 86_400_000);

		const pageRes = await call("GET", `/s/${s.token}`);
		expect(pageRes.status).toBe(200);
		expect(pageRes.data).toContain("report.pdf");
		expect(pageRes.headers.get("x-robots-tag")).toContain("noindex");

		const dl = await call("GET", `/s/${s.token}/download`);
		expect(dl.data).toBe("%PDF-1.4 fake");
		expect(dl.headers.get("content-disposition")).toMatch(/^attachment/);
		expect((await call("GET", `/api/files/${f.id}/shares`)).data.shares[0].downloads).toBe(1);

		expect((await call("DELETE", `/api/shares/${s.token}`)).status).toBe(204);
		expect((await call("GET", `/s/${s.token}`)).status).toBe(404);
	});

	it("escapes file names on the public page", async () => {
		const f = await upload("<img src=x onerror=alert(1)>.txt", "x");
		const s = (await call("POST", `/api/files/${f.id}/shares`, {})).data;
		const html = (await call("GET", `/s/${s.token}`)).data as string;
		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;.txt");
	});

	it("stops working when the file is trashed, and rejects malformed tokens", async () => {
		const f = await upload("a.txt", "x");
		const s = (await call("POST", `/api/files/${f.id}/shares`, { expiresInDays: null })).data;
		expect(s.expires_at).toBeNull();
		await call("DELETE", `/api/files/${f.id}`);
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(404);
		expect((await call("GET", "/s/short")).status).toBe(404);
	});

	it("doesn't share folders", async () => {
		const d = (await call("POST", "/api/folders", { parentId: null, name: "D" })).data;
		expect((await call("POST", `/api/files/${d.id}/shares`, {})).status).toBe(400);
	});
});

describe("config", () => {
	it("tells the browser where Mail lives, for the app switcher", async () => {
		expect((await call("GET", "/api/config")).data).toMatchObject({ mailUrl: "https://mail.example.com" });
	});
});

describe("service binding (used by agentic-inbox)", () => {
	const svc = () => new DriveService(createExecutionContext(), E);
	// Mail passes the signed-in person's email; the web API acts as the same
	// person via x-test-owner so the files show up in both.
	const OWNER = "svc-user@test";
	const as = { "x-test-owner": OWNER };

	it("saves a stream into a folder path and makes a share link", async () => {
		const bytes = new TextEncoder().encode("attachment bytes");
		const item = await svc().saveFile(OWNER, { name: "invoice.pdf", size: bytes.byteLength, mime: "application/pdf", body: new Response(bytes).body!, folder: ["From email"], source: "email" });
		expect(item).toMatchObject({ name: "invoice.pdf", size: 16 });
		const again = await svc().saveFile(OWNER, { name: "two.txt", size: 1, body: new Response("x").body!, folder: ["From email"] });
		expect(again.parent_id).toBe(item.parent_id);
		const root = (await call("GET", "/api/files", undefined, as)).data.items;
		expect(root.map((i: any) => i.name)).toEqual(["From email"]);

		const link = await svc().createShareLink(OWNER, item.id, 3);
		expect(link.url).toMatch(/^https:\/\/drive\.example\.com\/s\/[A-Za-z0-9_-]+$/);
		expect((await call("GET", new URL(link.url).pathname + "/download")).data).toBe("attachment bytes");
	});

	it("runs a multipart upload end to end", async () => {
		const bytes = new TextEncoder().encode("large file stand-in");
		const begin = await svc().beginUpload(OWNER, { name: "video.mp4", size: bytes.byteLength, mime: "video/mp4", folder: ["Shared from email"] });
		if (!("uploadId" in begin)) throw new Error("expected a multipart upload");
		const part = await svc().uploadPart(OWNER, begin.uploadId, 1, new Response(bytes).body!, bytes.byteLength);
		const file = await svc().completeUpload(OWNER, begin.uploadId, [part], "email");
		expect(file).toMatchObject({ name: "video.mp4", mime: "video/mp4", size: bytes.byteLength });
		expect((await svc().info(OWNER)).files).toBe(1);
	});
});

describe("cross-site request guard", () => {
	it("refuses cross-site writes but allows same-origin ones and reads", async () => {
		const evil = { Origin: "https://evil.test", "Sec-Fetch-Site": "cross-site" };
		expect((await call("POST", "/api/folders", { parentId: null, name: "x" }, evil)).status).toBe(403);
		expect((await call("POST", "/api/folders", { parentId: null, name: "x" }, { "Sec-Fetch-Site": "same-site" })).status).toBe(403);
		expect((await call("POST", "/api/folders", { parentId: null, name: "ok" }, { Origin: BASE, "Sec-Fetch-Site": "same-origin" })).status).toBe(201);
		expect((await call("GET", "/api/files", undefined, evil)).status).toBe(200);
	});
});

describe("copies and folder colours", () => {
	it("makes a copy next to the original with its own bytes", async () => {
		const folder = (await call("POST", "/api/folders", { parentId: null, name: "Copies" })).data;
		const file = await upload("plan.txt", "the plan", folder.id);
		const first = await call("POST", `/api/files/${file.id}/copy`);
		expect(first.status).toBe(201);
		expect(first.data.name).toBe("Copy of plan.txt");
		expect(first.data.parent_id).toBe(folder.id);
		expect(first.data.id).not.toBe(file.id);
		const second = await call("POST", `/api/files/${file.id}/copy`);
		expect(second.data.name).toBe("Copy of plan (2).txt");
		expect((await call("GET", `/api/files/${first.data.id}/content`)).data).toBe("the plan");
		// Deleting the original for good leaves the copy readable.
		await call("DELETE", `/api/files/${file.id}`);
		await call("DELETE", `/api/files/${file.id}?permanent=1`);
		expect((await call("GET", `/api/files/${first.data.id}/content`)).data).toBe("the plan");
		expect((await call("POST", `/api/files/${folder.id}/copy`)).status).toBe(404);
	});

	it("sets and clears a folder colour, files can't have one", async () => {
		const folder = (await call("POST", "/api/folders", { parentId: null, name: "Coloured" })).data;
		const set = await call("PATCH", `/api/files/${folder.id}`, { color: "#4986E7" });
		expect(set.data.color).toBe("#4986e7");
		expect((await call("PATCH", `/api/files/${folder.id}`, { color: "blue" })).status).toBe(400);
		expect((await call("PATCH", `/api/files/${folder.id}`, { color: null })).data.color).toBeNull();
		const file = await upload("x.txt", "x");
		expect((await call("PATCH", `/api/files/${file.id}`, { color: "#ffffff" })).status).toBe(400);
	});
});

describe("editing and full-text search", () => {
	it("creates documents, saves with versions, restores, and finds them by their words", async () => {
		const doc = (await call("POST", "/api/docs", { parentId: null, kind: "doc" })).data;
		expect(doc).toMatchObject({ name: "Untitled document", mime: "application/vnd.drive.document+html" });
		const second = (await call("POST", "/api/docs", { parentId: null, kind: "doc" })).data;
		expect(second.name).not.toBe(doc.name); // a free name

		const saved = await call("PUT", `/api/files/${doc.id}/content`, "<h1>Trip plan</h1><p>Book the <b>ferry</b> to Mackinac.</p>");
		expect(saved.status).toBe(200);
		expect(saved.data.size).toBeGreaterThan(20);
		// Saves seconds apart (autosave) keep one version, the empty start; not one per save.
		let versions = (await call("GET", `/api/files/${doc.id}/versions`)).data.versions;
		expect(versions).toHaveLength(1);

		// Ten minutes on, the next save keeps the first draft as a version.
		await runInDurableObject(env.DRIVE.get(env.DRIVE.idFromName("drive")), (_i, state) => {
			state.storage.sql.exec("UPDATE versions SET created_at = created_at - 3600000");
		});
		await call("PUT", `/api/files/${doc.id}/content`, "<p>Second draft about lighthouses.</p>");
		versions = (await call("GET", `/api/files/${doc.id}/versions`)).data.versions;
		expect(versions).toHaveLength(2);
		const firstDraft = await call("GET", `/api/files/${doc.id}/versions/${versions[0].id}`);
		expect(firstDraft.data).toContain("ferry");

		// Search reads contents: the current text matches, the old one doesn't.
		const hits = (await call("GET", "/api/search?q=lighthouse")).data.items;
		expect(hits.map((i: { id: string }) => i.id)).toContain(doc.id);
		expect(hits.find((i: { id: string }) => i.id === doc.id).snippet).toContain("\u0001lighthouses\u0002");
		expect((await call("GET", "/api/search?q=ferry")).data.items.map((i: { id: string }) => i.id)).not.toContain(doc.id);

		// Restoring always keeps the current text as a version too.
		const restored = await call("POST", `/api/files/${doc.id}/versions/${versions[0].id}/restore`);
		expect(restored.status).toBe(200);
		expect((await call("GET", "/api/search?q=ferry")).data.items.map((i: { id: string }) => i.id)).toContain(doc.id);
		expect((await call("GET", `/api/files/${doc.id}/versions`)).data.versions).toHaveLength(3);

		// Downloads get an .html name.
		const dl = await call("GET", `/api/files/${doc.id}/content?download=1`);
		expect(dl.headers.get("content-disposition")).toContain('Untitled document.html"');
	});

	it("indexes uploaded text files and skips others", async () => {
		const notes = await upload("notes.md", "# Groceries\n\nRemember the cardamom.");
		await upload("photo.bin", "not text at all", null, "application/octet-stream");
		// Background indexing, or the browser's catch-up batch.
		for (let i = 0; i < 3; i++) await call("POST", "/api/search/reindex");
		const hits = (await call("GET", "/api/search?q=cardamom")).data.items;
		expect(hits.map((i: { id: string }) => i.id)).toEqual([notes.id]);
		expect((await call("POST", "/api/search/reindex")).data).toMatchObject({ indexed: 0, done: true });
	});

	it("refuses huge saves and missing files", async () => {
		const txt = (await call("POST", "/api/docs", { parentId: null, kind: "text" })).data;
		expect(txt.name).toBe("Untitled.txt");
		expect((await call("PUT", `/api/files/${txt.id}/content`, "x".repeat(5 * 1024 * 1024 + 1))).status).toBe(413);
		expect((await call("PUT", `/api/files/${crypto.randomUUID()}/content`, "hi")).status).toBe(404);
	});
});

describe("hardening", () => {
	it("permanently revokes share links when a file is trashed (restore doesn't bring them back)", async () => {
		const f = await upload("secret.txt", "classified");
		const s = (await call("POST", `/api/files/${f.id}/shares`, {})).data;
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(200);
		await call("DELETE", `/api/files/${f.id}`); // to trash
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(404);
		await call("POST", `/api/files/${f.id}/restore`);
		// The file is back, but its old public link must stay dead.
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(404);
		expect((await call("GET", `/api/files/${f.id}/shares`)).data.shares).toEqual([]);
	});

	it("serves scriptable types as downloads, not inline (allowlist)", async () => {
		const svg = await upload("drawing.svg", "<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>", null, "image/svg+xml");
		const html = await upload("page.html", "<h1>hi</h1>", null, "text/html");
		const xsl = await upload("sheet.xsl", "<xsl/>", null, "application/foo+xml");
		for (const item of [svg, html, xsl]) {
			const res = await call("GET", `/api/files/${item.id}/content`);
			expect(res.headers.get("content-disposition")).toMatch(/^attachment/);
		}
		// A safe raster image is still shown inline.
		const png = await upload("pic.png", "\x89PNG\r\n", null, "image/png");
		expect((await call("GET", `/api/files/${png.id}/content`)).headers.get("content-disposition")).toMatch(/^inline/);
	});
	// The frame-ancestors / X-Frame-Options guard is added in workers/app.ts,
	// which the API-level test harness (test/worker-entry.ts) bypasses, so it
	// isn't exercised here.
});

describe("owner isolation", () => {
	const alice = { "x-test-owner": "alice@test" };
	const bob = { "x-test-owner": "bob@test" };

	it("keeps each person's listing, search, recent and stats to their own files", async () => {
		await call("POST", "/api/folders", { parentId: null, name: "Alice folder" }, alice);
		await upload("a-note.txt", "secret alpha", null, "text/plain", alice);
		await upload("bob.txt", "bravo", null, "text/plain", bob);

		const aliceRoot = (await call("GET", "/api/files", undefined, alice)).data.items.map((i: any) => i.name);
		expect(aliceRoot).toEqual(["Alice folder", "a-note.txt"]);
		const bobRoot = (await call("GET", "/api/files", undefined, bob)).data.items.map((i: any) => i.name);
		expect(bobRoot).toEqual(["bob.txt"]);

		// Bob's search and recent never surface Alice's files.
		expect((await call("GET", "/api/search?q=note", undefined, bob)).data.items).toEqual([]);
		expect((await call("GET", "/api/recent", undefined, bob)).data.items.map((i: any) => i.name)).toEqual(["bob.txt"]);
		// Per-person storage: Bob's usage is only his own file.
		expect((await call("GET", "/api/stats", undefined, bob)).data).toMatchObject({ files: 1, bytes: 5 });
	});

	it("won't let one person read, change, trash, copy or share another's file", async () => {
		const aliceFile = await upload("private.txt", "classified", null, "text/plain", alice);
		const id = aliceFile.id;

		// Reads
		expect((await call("GET", `/api/files/${id}`, undefined, bob)).status).toBe(404);
		expect((await call("GET", `/api/files/${id}/content`, undefined, bob)).status).toBe(404);
		expect((await call("GET", `/api/files/${id}/versions`, undefined, bob)).status).toBe(404);
		// Writes
		expect((await call("PATCH", `/api/files/${id}`, { name: "hijacked" }, bob)).status).toBe(404);
		expect((await call("PATCH", `/api/files/${id}`, { starred: true }, bob)).status).toBe(404);
		expect((await call("DELETE", `/api/files/${id}`, undefined, bob)).status).toBe(404);
		expect((await call("POST", `/api/files/${id}/copy`, undefined, bob)).status).toBe(404);
		expect((await call("POST", `/api/files/${id}/shares`, {}, bob)).status).toBe(404);
		expect((await call("GET", `/api/files/${id}/shares`, undefined, bob)).status).toBe(404);

		// Alice's file is untouched and still only hers.
		expect((await call("GET", `/api/files/${id}`, undefined, alice)).data).toMatchObject({ name: "private.txt" });
	});

	it("won't let one person move their file under another's folder", async () => {
		const bobFolder = (await call("POST", "/api/folders", { parentId: null, name: "Bob only" }, bob)).data;
		const aliceFile = await upload("mine.txt", "x", null, "text/plain", alice);
		// Alice can't target Bob's folder as a parent (she can't see it → 404).
		expect((await call("PATCH", `/api/files/${aliceFile.id}`, { parentId: bobFolder.id }, alice)).status).toBe(404);
	});

	it("won't let one person revoke another's share link, but the public link still works", async () => {
		const aliceFile = await upload("shared.txt", "open to all", null, "text/plain", alice);
		const s = (await call("POST", `/api/files/${aliceFile.id}/shares`, {}, alice)).data;
		// A share link is public: anyone with the token downloads it, no owner needed.
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(200);
		// Bob can't revoke it.
		expect((await call("DELETE", `/api/shares/${s.token}`, undefined, bob)).status).toBe(404);
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(200);
		// Alice can.
		expect((await call("DELETE", `/api/shares/${s.token}`, undefined, alice)).status).toBe(204);
		expect((await call("GET", `/s/${s.token}/download`)).status).toBe(404);
	});

	it("scopes the Mail service binding to the owner it's told", async () => {
		const svc = new DriveService(createExecutionContext(), E);
		await svc.saveFile("alice@test", { name: "a.pdf", size: 1, body: new Response("a").body!, folder: ["From email"] });
		await svc.saveFile("bob@test", { name: "b.pdf", size: 1, body: new Response("b").body!, folder: ["From email"] });
		expect((await svc.info("alice@test")).files).toBe(1);
		expect((await svc.list("bob@test", null)).items.map((i) => i.name)).toEqual(["From email"]);
		// Alice's service view never contains Bob's file.
		const aliceNames = (await svc.search("alice@test", "b.pdf")).map((i) => i.name);
		expect(aliceNames).toEqual([]);
	});
});
