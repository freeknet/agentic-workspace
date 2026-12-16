import { Hono } from "hono";
import { z } from "zod";
import { sameOriginOnly } from "./same-origin";
import { type Env, rpcError, type Vars } from "./types";

/**
 * The console's API: everything it shows or changes goes through Mail's
 * MailAdmin and Drive's DriveAdmin RPC entrypoints (service bindings).
 */
export const api = new Hono<{ Bindings: Env; Variables: Vars }>().basePath("/api");

api.onError((e, c) => {
	if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "Invalid request" }, 400);
	const { status, message } = rpcError(e);
	if (status === 500) console.error("Admin API error:", e);
	return c.json({ error: message }, status);
});
api.use("*", sameOriginOnly);

// Normalize to lowercase so mailbox ids match regardless of how the caller
// cased the address — mailbox records and membership are keyed on the id.
const email = z
	.email()
	.max(254)
	.transform((s) => s.toLowerCase());

/** Who's signed in, and where the apps live. */
api.get("/me", (c) =>
	c.json({
		...c.get("identity"),
		teamDomain: c.env.TEAM_DOMAIN ?? null,
		// The domain the apps run on, from Mail's address (mail.example.com → example.com).
		domain: new URL(c.env.MAIL_URL).hostname.split(".").slice(1).join("."),
		apps: { mail: c.env.MAIL_URL, drive: c.env.DRIVE_URL, calendar: c.env.CALENDAR_URL || null },
	}),
);

/** Home: Mail and Drive at a glance. Either side may be down; the other still shows. */
api.get("/overview", async (c) => {
	const [mail, drive] = await Promise.allSettled([c.env.MAIL.overview(), c.env.DRIVE.overview()]);
	return c.json({
		mail: mail.status === "fulfilled" ? mail.value : { error: "Mail didn't answer" },
		drive: drive.status === "fulfilled" ? drive.value : { error: "Drive didn't answer" },
	});
});

// ── Users (mailboxes) ─────────────────────────────────────────────

api.get("/mailboxes/:id", async (c) => c.json(await c.env.MAIL.mailbox(email.parse(c.req.param("id")))));

// Every change carries who made it, for Mail's audit log.
const actor = (c: { get: (k: "identity") => Vars["identity"] }) => c.get("identity").email;

api.put("/mailboxes/:id/settings", async (c) => c.json(await c.env.MAIL.updateSettings(email.parse(c.req.param("id")), await c.req.json(), actor(c))));

api.put("/mailboxes/:id/members", async (c) => {
	const { members } = z.object({ members: z.array(z.string().max(254)).max(50) }).parse(await c.req.json());
	return c.json({ members: await c.env.MAIL.setMembers(email.parse(c.req.param("id")), members, actor(c)) });
});

api.post("/mailboxes", async (c) => {
	const b = z.object({ email, name: z.string().trim().min(1).max(200) }).parse(await c.req.json());
	return c.json(await c.env.MAIL.createMailbox(b.email, b.name, actor(c)), 201);
});

api.get("/audit", async (c) => c.json({ entries: await c.env.MAIL.auditLog(200) }));

api.delete("/mailboxes/:id", async (c) => {
	const id = email.parse(c.req.param("id"));
	// Deleting everything needs the address typed back, as a guard against slips.
	const { confirm } = z.object({ confirm: z.string() }).parse(await c.req.json().catch(() => ({})));
	if (confirm.trim().toLowerCase() !== id.toLowerCase()) return c.json({ error: "Type the mailbox address to confirm" }, 400);
	await c.env.MAIL.deleteMailbox(id, actor(c));
	return c.body(null, 204);
});

api.delete("/mailboxes/:id/devices", async (c) => {
	const { endpoint } = z.object({ endpoint: z.url().max(2000) }).parse(await c.req.json());
	await c.env.MAIL.removeDevice(email.parse(c.req.param("id")), endpoint, actor(c));
	return c.body(null, 204);
});

// ── Drive ─────────────────────────────────────────────────────────

api.get("/drive/shares", async (c) => c.json({ shares: await c.env.DRIVE.shares() }));

// Drive has no audit log of its own, so the console records its destructive
// Drive actions in Mail's shared audit log (MAIL.record), attributed to the
// signed-in admin. revokeShare is recorded after it succeeds; emptyTrash is
// recorded before (it is irreversible, and record() fails closed).
api.delete("/drive/shares/:token", async (c) => {
	const token = z.string().min(10).max(64).parse(c.req.param("token"));
	const revoked = await c.env.DRIVE.revokeShare(token);
	if (revoked) await c.env.MAIL.record({ action: "drive.share.revoke", target: token.slice(0, 12) }, actor(c));
	return c.json({ revoked });
});
api.post("/drive/empty-trash", async (c) => {
	await c.env.MAIL.record({ action: "drive.trash.empty", target: "drive" }, actor(c));
	return c.json({ deleted: await c.env.DRIVE.emptyTrash() });
});
api.post("/drive/reindex", async (c) => c.json(await c.env.DRIVE.reindex()));
