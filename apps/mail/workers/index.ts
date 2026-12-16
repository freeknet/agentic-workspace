// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { parseSendAt, queueSend } from "./lib/send";
import { deleteUpload, storeUpload } from "./lib/uploads";
import { UNDO_DELAY_MS, type WebhookEvent } from "./durableObject/outbox";
import { verifySvixSignature } from "./lib/svix";
import type { AutoReplySettings } from "./durableObject/autoreply";
import { isAgentModel } from "../shared/ai-models";
import { Folders, LABEL_VIEW_PREFIX, SCHEDULED_VIEW, STARRED_VIEW } from "../shared/folders";
import type { MailFilter } from "../shared/filters";
import {
	validateSender,
	SenderValidationError,
	listMailboxes,
} from "./lib/email-helpers";
import { SendEmailRequestSchema } from "./lib/schemas";
import { handleReplyEmail, handleForwardEmail } from "./routes/reply-forward";
import { registerDriveRoutes } from "./routes/drive";
import { notifyNewMail, registerPushRoutes } from "./routes/push";
import type { Env } from "./types";
import { requireMailbox, type MailboxContext } from "./lib/mailbox";
import { sameOriginOnly } from "./lib/same-origin";
import { mailboxAi } from "./lib/ai-meter";
import { smartReplies, summarize } from "./lib/assist";
import { createMailboxRecord, deleteMailboxData, MailboxAdminError, policyFor } from "./lib/mailbox-admin";
import { canOpen, identityOf, mutateSettings, openableMailboxes, readSettings } from "./lib/mailbox-access";
import { recipientMailbox } from "./lib/mailbox-policy";

type AppContext = Context<MailboxContext>;

// -- Request body schemas (kept for validation) ---------------------

const FilterSchema = z.object({
	id: z.string().min(1).max(64),
	from: z.string().max(320).optional(),
	to: z.string().max(320).optional(),
	subject: z.string().max(500).optional(),
	hasWords: z.string().max(500).optional(),
	hasAttachment: z.boolean().optional(),
	actions: z.object({
		archive: z.boolean().optional(),
		markRead: z.boolean().optional(),
		star: z.boolean().optional(),
		moveTo: z.string().max(64).optional(),
		trash: z.boolean().optional(),
		label: z.string().max(64).optional(),
	}),
});

const LabelBody = z.object({
	name: z.string().trim().min(1).max(80),
	color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional(),
});

// B13: settings were stored as arbitrary JSON. Unknown keys are dropped.
export const MailboxSettingsSchema = z.object({
	fromName: z.string().max(200).optional(),
	forwarding: z.object({ enabled: z.boolean(), email: z.union([z.email(), z.literal("")]) }).optional(),
	signature: z.object({ enabled: z.boolean(), text: z.string().max(10_000), html: z.string().max(50_000).optional() }).optional(),
	autoReply: z.object({
		enabled: z.boolean(),
		subject: z.string().max(500),
		message: z.string().max(20_000),
		startsAt: z.union([z.iso.datetime({ offset: true }), z.literal("")]).optional(),
		endsAt: z.union([z.iso.datetime({ offset: true }), z.literal("")]).optional(),
	}).optional(),
	agentSystemPrompt: z.string().max(20_000).optional(),
	/** Filters run on arriving mail (shared/filters.ts). */
	filters: z.array(FilterSchema).max(100).optional(),
	/** Canned replies for compose: plain text, like the signature. */
	templates: z.array(z.object({
		id: z.string().min(1).max(64),
		name: z.string().min(1).max(100),
		subject: z.string().max(500),
		text: z.string().max(20_000),
	})).max(50).optional(),
	agent: z.object({
		/** Draft a reply to every inbound email (costs Neurons). Off by default (plan §E3). */
		autoDraft: z.boolean(),
		model: z.string().refine(isAgentModel, "Unknown model"),
	}).optional(),
});

const CreateMailboxBody = z.object({
	email: z.email(),
	name: z.string().min(1),
	settings: MailboxSettingsSchema.optional(),
});

const DraftBody = z.object({
	to: z.string().optional(),
	cc: z.string().optional(),
	bcc: z.string().optional(),
	subject: z.string().optional(),
	body: z.string(),
	in_reply_to: z.string().optional(),
	thread_id: z.string().optional(),
	draft_id: z.string().optional(),
});

// -- Helpers --------------------------------------------------------

function slugify(text: string) { // can return "" for non-alphanumeric input
	return text.toString().toLowerCase()
		.replace(/\s+/g, "-").replace(/[^\w-]+/g, "")
		.replace(/--+/g, "-").replace(/^-+/, "").replace(/-+$/, "");
}

function intQuery(c: AppContext, key: string): number | undefined {
	const v = c.req.query(key);
	if (!v) return undefined;
	const n = Number(v);
	return Number.isNaN(n) ? undefined : n;
}

function boolQuery(c: AppContext, key: string): boolean | undefined {
	const v = c.req.query(key);
	if (v === undefined || v === "") return undefined;
	return v === "true" || v === "1";
}

// -- App & middleware -----------------------------------------------

const app = new Hono<MailboxContext>();
app.use("/api/*", cors({
	origin: (origin) => {
		// Same-origin requests have no Origin header — allow them.
		if (!origin) return origin;
		// Allow localhost for the Vite dev server, but only in a dev build —
		// `import.meta.env.DEV` is statically false in the deployed worker, so a
		// production deploy never reflects a localhost Origin back to an attacker.
		if (import.meta.env.DEV) {
			try {
				const url = new URL(origin);
				if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return origin;
			} catch { /* invalid origin */ }
		}
		// Returning undefined omits Access-Control-Allow-Origin, which only stops
		// another site *reading* responses. Stopping it *making* requests is
		// sameOriginOnly's job, below.
		return undefined;
	},
}));
// CSRF: Access authenticates by cookie, so refuse cross-site writes (and in
// app.ts, cross-site WebSocket upgrades). The Svix webhook sends no Origin.
app.use("*", sameOriginOnly);
app.use("/api/v1/mailboxes/:mailboxId/*", requireMailbox);

// Invalid request bodies (schema.parse throws ZodError) are client errors, not 500s.
app.onError((err, c) => {
	if (err instanceof z.ZodError) {
		return c.json({ error: "Invalid request", issues: z.treeifyError(err) }, 400);
	}
	console.error("Unhandled API error:", err);
	return c.json({ error: "Internal Server Error" }, 500);
});

// -- Config ---------------------------------------------------------

app.get("/api/v1/config", (c) => {
	const policy = policyFor(c.env);
	return c.json({ domains: policy.domains, emailAddresses: policy.fixed, mailboxCreation: policy.mode, adminUrl: c.env.ADMIN_URL || null, calendarUrl: c.env.CALENDAR_URL || null });
});

// -- Mailboxes ------------------------------------------------------


app.get("/api/v1/mailboxes", async (c) => {
	// Only the mailboxes this person may open (lib/mailbox-access.ts).
	const mine = await openableMailboxes(c.env, c.req.raw);
	return c.json(mine.map((m) => ({ ...m, name: m.id })));
});

app.post("/api/v1/mailboxes", async (c) => {
	const { name, settings, email } = CreateMailboxBody.parse(await c.req.json());
	try {
		const me = identityOf(c.req.raw);
		// A signed-in person who can't open any mailbox may make one for themselves.
		const self = me !== null && (await openableMailboxes(c.env, c.req.raw)).length === 0;
		const via = self ? "self" : "web";
		return c.json(await createMailboxRecord(c.env, email, name, settings, { via, actor: me ?? "owner", members: me ? [me] : undefined }), 201);
	} catch (e) {
		if (e instanceof MailboxAdminError) return c.json({ error: e.message }, e.status);
		throw e;
	}
});

app.get("/api/v1/mailboxes/:mailboxId", async (c) => {
	const mailboxId = c.req.param("mailboxId")!;
	const stored = await readSettings(c.env, mailboxId);
	if (!stored || !canOpen(c.env, stored, identityOf(c.req.raw))) return c.json({ error: "Not found" }, 404);
	const { access: _access, ...settings } = stored;
	return c.json({ id: mailboxId, name: mailboxId, email: mailboxId, settings });
});

app.put("/api/v1/mailboxes/:mailboxId", async (c) => {
	const mailboxId = c.req.param("mailboxId")!;
	const { settings } = z.object({ settings: MailboxSettingsSchema }).parse(await c.req.json());
	const who = identityOf(c.req.raw);
	// Compare-and-swap: re-read `access` on each attempt and keep it, so this
	// save can't revert a member change the admin console made concurrently.
	// Who may open the mailbox is set from the admin console only, never here.
	const written = await mutateSettings(c.env, mailboxId, (current) => {
		if (!current || !canOpen(c.env, current, who)) return null;
		return current.access ? { ...settings, access: current.access } : settings;
	});
	if (!written) return c.json({ error: "Not found" }, 404);
	const { access: _access, ...out } = written;
	return c.json({ id: mailboxId, name: mailboxId, email: mailboxId, settings: out });
});

app.delete("/api/v1/mailboxes/:mailboxId", async (c) => {
	// Deleting a whole mailbox is the admin console's job unless MAILBOX_CREATION is "open".
	if (policyFor(c.env).mode !== "open") return c.json({ error: "Mailboxes are deleted from the admin console" }, 403);
	const mailboxId = c.req.param("mailboxId")!;
	if (!canOpen(c.env, await readSettings(c.env, mailboxId), identityOf(c.req.raw))) return c.json({ error: "Not found" }, 404);
	try {
		await deleteMailboxData(c.env, mailboxId, identityOf(c.req.raw) ?? "owner");
	} catch (e) {
		if (e instanceof MailboxAdminError) return c.json({ error: e.message }, e.status);
		throw e;
	}
	return c.body(null, 204);
});

// -- Emails ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/emails", async (c: AppContext) => {
	const folder = c.req.query("folder");
	const thread_id = c.req.query("thread_id");
	const threaded = boolQuery(c, "threaded");
	const page = intQuery(c, "page");
	const limit = intQuery(c, "limit");
	const sortColumn = c.req.query("sortColumn") as any;
	const sortDirection = c.req.query("sortDirection") as "ASC" | "DESC" | undefined;
	const stub = c.var.mailboxStub;

	// A label: every conversation carrying it, outside Spam and Trash.
	if (folder?.startsWith(LABEL_VIEW_PREFIX)) {
		const opts = { query: "", label_id: folder.slice(LABEL_VIEW_PREFIX.length), exclude_folders: [Folders.SPAM, Folders.TRASH] };
		const emails = await (stub as any).searchEmails({ ...opts, page, limit });
		const totalCount = await (stub as any).countSearchResults(opts);
		return c.json({ emails: await stub.withLabels(emails), totalCount });
	}
	// Scheduled: sends waiting for a later time, soonest first.
	if (folder === SCHEDULED_VIEW) return c.json(await (stub as any).listScheduled(page, limit));
	// Starred is a view, not a folder: every starred message outside Spam and Trash.
	if (folder === STARRED_VIEW) {
		const opts = { query: "", is_starred: true, exclude_folders: [Folders.SPAM, Folders.TRASH] };
		const emails = await (stub as any).searchEmails({ ...opts, page, limit });
		const totalCount = await (stub as any).countSearchResults(opts);
		return c.json({ emails: await stub.withLabels(emails), totalCount });
	}
	if (threaded && folder) {
		const emails = await (stub as any).getThreadedEmails({ folder, page, limit });
		const totalCount = await (stub as any).countThreadedEmails(folder);
		return c.json({ emails: await stub.withLabels(emails), totalCount });
	}
	const emails = await stub.getEmails({ folder, thread_id, page, limit, sortColumn, sortDirection });
	if (folder) {
		const totalCount = await stub.countEmails({ folder, thread_id });
		return c.json({ emails, totalCount });
	}
	return c.json(emails);
});

app.post("/api/v1/mailboxes/:mailboxId/emails", async (c: AppContext) => {
	const mailboxId = c.req.param("mailboxId")!;
	const body = SendEmailRequestSchema.parse(await c.req.json());
	const { to, cc, bcc, from, subject, html, text, attachments, in_reply_to, references, thread_id, draft_id, send_at } = body;

	try {
		validateSender(to, from, mailboxId);
	} catch (e) {
		if (e instanceof SenderValidationError) return c.json({ error: e.message }, 400);
		throw e;
	}

	const result = await queueSend(c.env, c.var.mailboxStub, {
		mailboxId, from, to, cc, bcc, subject, html, text, attachments,
		inReplyTo: in_reply_to ?? null, references: references ?? [], threadId: thread_id ?? null,
		draftId: draft_id ?? null, delayMs: UNDO_DELAY_MS, sendAt: parseSendAt(send_at),
	});
	if (!result.ok) return c.json({ error: result.error }, result.status);
	return c.json({ id: result.id, status: "queued", send_at: result.sendAt }, 202);
});

// Outgoing attachments: raw PUT, streamed to R2 (plan §A5). 411 without Content-Length.
app.put("/api/v1/mailboxes/:mailboxId/uploads", async (c: AppContext) => {
	const r = await storeUpload(c.env, c.req.param("mailboxId")!, c.req.raw);
	if (!r.ok) return c.json({ error: r.error }, r.status);
	return c.json(r.upload, 201);
});

app.delete("/api/v1/mailboxes/:mailboxId/uploads/:uploadId", async (c: AppContext) => {
	const ok = await deleteUpload(c.env, c.req.param("mailboxId")!, c.req.param("uploadId")!);
	return ok ? c.body(null, 204) : c.json({ error: "Invalid upload id" }, 400);
});

// Undo send: only while the message is still inside its undo window.
app.post("/api/v1/mailboxes/:mailboxId/emails/:id/cancel-send", async (c: AppContext) => {
	const r = await c.var.mailboxStub.cancelOutgoing(c.req.param("id")!);
	if (r === "not_found") return c.json({ error: "Not in outbox" }, 404);
	if (r === "too_late") return c.json({ error: "Already sent" }, 409);
	return c.json({ id: c.req.param("id"), status: "draft" });
});

app.get("/api/v1/mailboxes/:mailboxId/outbox/:id", async (c: AppContext) => {
	const entry = await c.var.mailboxStub.getOutboxEntry(c.req.param("id")!);
	return entry ? c.json(entry) : c.json({ error: "Not found" }, 404);
});

app.get("/api/v1/mailboxes/:mailboxId/stats", async (c: AppContext) => {
	const stub = c.var.mailboxStub;
	const [storage, quota, ai] = await Promise.all([stub.getStorageStats(), stub.getSendQuota(), stub.getAiUsage()]);
	return c.json({ storage, quota, ai });
});

app.get("/api/v1/mailboxes/:mailboxId/send-quota", async (c: AppContext) => {
	return c.json(await c.var.mailboxStub.getSendQuota());
});

// Compose-time warning: which of these recipients are on Resend's suppression list.
app.post("/api/v1/mailboxes/:mailboxId/suppressions/check", async (c: AppContext) => {
	const { emails } = z.object({ emails: z.array(z.string()).max(200) }).parse(await c.req.json());
	return c.json({ suppressed: await c.var.mailboxStub.checkSuppressed(emails) });
});

app.post("/api/v1/mailboxes/:mailboxId/drafts", async (c: AppContext) => {
	const mailboxId = c.req.param("mailboxId")!;
	const { to, cc, bcc, subject, body, in_reply_to, thread_id, draft_id } = DraftBody.parse(await c.req.json());
	const stub = c.var.mailboxStub;
	const messageId = crypto.randomUUID();
	const now = new Date().toISOString();
	await stub.saveDraft({
		id: messageId, subject: subject || "", sender: mailboxId.toLowerCase(),
		recipient: (to || "").toLowerCase(), cc: cc?.toLowerCase() || null, bcc: bcc?.toLowerCase() || null,
		date: now, body, in_reply_to: in_reply_to || null, email_references: null,
		thread_id: thread_id || in_reply_to || messageId,
	}, draft_id ?? null);
	return c.json({ id: messageId, status: "draft", subject: subject || "", recipient: to || "", date: now }, 201);
});

app.get("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const email = await c.var.mailboxStub.getEmail(c.req.param("id")!);
	if (!email) return c.json({ error: "Email not found" }, 404);
	const [labelled] = await c.var.mailboxStub.withLabels([email as { id: string; thread_id?: string | null }]);
	return new Response(JSON.stringify({ ...email, labels: labelled.labels }), {
		headers: { "Content-Type": "application/json" },
	});
});

// -- Follow-up reminders ---------------------------------------------

const FollowupBody = z.object({ at: z.iso.datetime({ offset: true }) });

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/followup", async (c: AppContext) => {
	const { at } = FollowupBody.parse(await c.req.json());
	const due = Date.parse(at);
	if (due < Date.now() - 60_000 || due > Date.now() + 366 * 86_400_000) return c.json({ error: "Pick a time within the next year" }, 400);
	const ok = await c.var.mailboxStub.setFollowup(c.req.param("id")!, due, c.req.param("mailboxId")!);
	return ok ? c.json({ status: "set", due_at: due }) : c.json({ error: "Email not found" }, 404);
});

app.delete("/api/v1/mailboxes/:mailboxId/emails/:id/followup", async (c: AppContext) =>
	(await c.var.mailboxStub.clearFollowup(c.req.param("id")!)) ? c.body(null, 204) : c.json({ error: "No reminder on this conversation" }, 404),
);

app.get("/api/v1/mailboxes/:mailboxId/followups", async (c: AppContext) => c.json(await c.var.mailboxStub.listFollowups()));

// -- AI help: summary and smart replies ------------------------------

async function assist(c: AppContext, kind: "summary" | "replies") {
	const mailboxId = c.req.param("mailboxId")!;
	const stub = c.var.mailboxStub;
	const email = (await stub.getEmail(c.req.param("id")!)) as { id: string; thread_id?: string | null } | null;
	if (!email) return c.json({ error: "Email not found" }, 404);
	const thread = ((await (stub as any).getThreadEmails(email.thread_id || email.id)) as Array<{ id: string; folder_id?: string; sender: string; date: string; subject?: string; body?: string; body_text?: string }>)
		.filter((m) => m.folder_id !== "draft")
		.sort((a, b) => a.date.localeCompare(b.date));
	const messages = thread.length ? thread : [email as never];
	const last = messages[messages.length - 1];
	const key = `${kind}:${email.thread_id || email.id}:${last.id}:${messages.length}`;
	const cached = await stub.getAiCache(key);
	if (cached) return c.json({ [kind === "summary" ? "summary" : "replies"]: JSON.parse(cached), cached: true });

	const usage = await stub.getAiUsage();
	if (usage.neurons >= usage.limit) return c.json({ error: "Today's free AI allowance is used up; it resets at midnight UTC" }, 429);
	try {
		const ai = mailboxAi(c.env, mailboxId);
		const result = kind === "summary" ? await summarize(ai, messages, mailboxId) : await smartReplies(ai, messages, mailboxId);
		// Cache only a usable answer, so a poor one is asked again next time.
		if (result.length >= (kind === "summary" ? 1 : 2)) await stub.setAiCache(key, JSON.stringify(result));
		return c.json({ [kind === "summary" ? "summary" : "replies"]: result, cached: false });
	} catch (e) {
		console.error(`AI ${kind} failed:`, (e as Error).message);
		return c.json({ error: "The AI couldn't answer just now; try again in a moment" }, 502);
	}
}

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/summary", (c: AppContext) => assist(c, "summary"));
app.post("/api/v1/mailboxes/:mailboxId/emails/:id/smart-replies", (c: AppContext) => assist(c, "replies"));

// -- Labels ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/labels", async (c: AppContext) => c.json(await c.var.mailboxStub.listLabels()));

app.post("/api/v1/mailboxes/:mailboxId/labels", async (c: AppContext) => {
	const body = LabelBody.parse(await c.req.json());
	const label = await c.var.mailboxStub.createLabel(body.name, body.color ?? null);
	return label ? c.json(label, 201) : c.json({ error: `A label called "${body.name}" already exists` }, 409);
});

app.patch("/api/v1/mailboxes/:mailboxId/labels/:labelId", async (c: AppContext) => {
	const body = LabelBody.partial().parse(await c.req.json());
	const result = await c.var.mailboxStub.updateLabel(c.req.param("labelId")!, body);
	if (result === "missing") return c.json({ error: "Label not found" }, 404);
	if (result === "taken") return c.json({ error: `A label called "${body.name}" already exists` }, 409);
	return c.json({ status: "updated" });
});

app.delete("/api/v1/mailboxes/:mailboxId/labels/:labelId", async (c: AppContext) =>
	(await c.var.mailboxStub.deleteLabel(c.req.param("labelId")!)) ? c.body(null, 204) : c.json({ error: "Label not found" }, 404),
);

const ApplyLabelsBody = z.object({
	ids: z.array(z.string().min(1)).min(1).max(200),
	add: z.array(z.string().min(1)).max(50).optional(),
	remove: z.array(z.string().min(1)).max(50).optional(),
});

app.post("/api/v1/mailboxes/:mailboxId/labels/apply", async (c: AppContext) => {
	const { ids, add, remove } = ApplyLabelsBody.parse(await c.req.json());
	const changed = await c.var.mailboxStub.setLabels(ids, add, remove);
	return c.json({ status: "applied", messages: changed });
});

app.put("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const { read, starred } = (await c.req.json()) as { read?: boolean; starred?: boolean };
	const email = await c.var.mailboxStub.updateEmail(c.req.param("id")!, { read, starred });
	return email ? c.json(email) : c.json({ error: "Email not found" }, 404);
});

app.delete("/api/v1/mailboxes/:mailboxId/emails/:id", async (c: AppContext) => {
	const id = c.req.param("id")!;
	const attachments = await c.var.mailboxStub.deleteEmail(id);
	if (attachments === null) return c.json({ error: "Not found" }, 404);
	if (attachments.length > 0) await c.env.BUCKET.delete(attachments.map((att: any) => `attachments/${id}/${att.id}/${att.filename}`));
	return c.body(null, 204);
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/move", async (c: AppContext) => {
	const { folderId } = (await c.req.json()) as { folderId: string };
	const success = await c.var.mailboxStub.moveEmail(c.req.param("id")!, folderId);
	return success ? c.json({ status: "moved" }) : c.json({ error: "Folder not found" }, 400);
});

// -- Snooze ---------------------------------------------------------

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/snooze", async (c: AppContext) => {
	const { until } = (await c.req.json().catch(() => ({}))) as { until?: string };
	const t = until ? Date.parse(until) : Number.NaN;
	if (Number.isNaN(t) || t < Date.now() - 60_000 || t > Date.now() + 400 * 86_400_000) {
		return c.json({ error: "Pick a time in the next year" }, 400);
	}
	const at = new Date(t).toISOString();
	const moved = await (c.var.mailboxStub as any).snooze(c.req.param("id")!, at, c.req.param("mailboxId"));
	return moved ? c.json({ status: "snoozed", until: at, moved }) : c.json({ error: "Email not found" }, 404);
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/unsnooze", async (c: AppContext) => {
	const moved = await (c.var.mailboxStub as any).unsnooze(c.req.param("id")!);
	return c.json({ status: "unsnoozed", moved });
});

// -- Mute, and mark a whole folder read ------------------------------

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/mute", async (c: AppContext) => {
	const ok = await (c.var.mailboxStub as any).mute(c.req.param("id")!);
	return ok ? c.json({ status: "muted" }) : c.json({ error: "Email not found" }, 404);
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/unmute", async (c: AppContext) => {
	const ok = await (c.var.mailboxStub as any).unmute(c.req.param("id")!);
	return ok ? c.json({ status: "unmuted" }) : c.json({ error: "Email not found" }, 404);
});

app.post("/api/v1/mailboxes/:mailboxId/filters/apply", async (c: AppContext) => {
	const filter = FilterSchema.parse(await c.req.json());
	const matched = await (c.var.mailboxStub as any).applyFilterToInbox(filter);
	return c.json({ status: "applied", matched });
});

app.post("/api/v1/mailboxes/:mailboxId/folders/:id/read", async (c: AppContext) => {
	const marked = await (c.var.mailboxStub as any).markFolderRead(c.req.param("id")!);
	return c.json({ status: "marked_read", marked });
});

// -- Threads --------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/threads/:threadId", async (c: AppContext) => {
	const emails = await (c.var.mailboxStub as any).getThreadEmails(c.req.param("threadId")!);
	return c.json(await c.var.mailboxStub.withLabels(emails));
});

app.post("/api/v1/mailboxes/:mailboxId/threads/:threadId/read", async (c: AppContext) => {
	await c.var.mailboxStub.markThreadRead(c.req.param("threadId")!);
	return c.json({ status: "marked_read" });
});

// -- Reply / Forward ------------------------------------------------

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/reply", handleReplyEmail);
app.post("/api/v1/mailboxes/:mailboxId/emails/:id/forward", handleForwardEmail);

// -- Folders --------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/folders", async (c: AppContext) => c.json(await c.var.mailboxStub.getFolders()));

// Recipient suggestions for compose.
app.get("/api/v1/mailboxes/:mailboxId/contacts", async (c: AppContext) => c.json(await c.var.mailboxStub.getContacts()));

const ContactBody = z.object({
	name: z.string().max(200).optional(),
	phone: z.string().max(60).optional(),
	company: z.string().max(200).optional(),
	title: z.string().max(200).optional(),
	notes: z.string().max(5000).optional(),
	starred: z.boolean().optional(),
});
const contactEmail = (raw: string | undefined) => {
	const email = decodeURIComponent(raw ?? "").trim().toLowerCase();
	return z.email().max(254).safeParse(email).success ? email : null;
};

app.put("/api/v1/mailboxes/:mailboxId/contacts/:email", async (c: AppContext) => {
	const email = contactEmail(c.req.param("email"));
	if (!email) return c.json({ error: "Not a valid email address" }, 400);
	await c.var.mailboxStub.saveContact(email, ContactBody.parse(await c.req.json()));
	return c.json({ status: "saved" });
});

app.delete("/api/v1/mailboxes/:mailboxId/contacts/:email", async (c: AppContext) => {
	const email = contactEmail(c.req.param("email"));
	if (!email) return c.json({ error: "Not a valid email address" }, 400);
	return (await c.var.mailboxStub.deleteContact(email)) ? c.body(null, 204) : c.json({ error: "Not a saved contact" }, 404);
});

// Import (vCard, parsed in the browser): many at once.
app.post("/api/v1/mailboxes/:mailboxId/contacts/import", async (c: AppContext) => {
	const rows = z.array(ContactBody.extend({ email: z.email().max(254) })).max(2000).parse(await c.req.json());
	for (const { email, ...rest } of rows) await c.var.mailboxStub.saveContact(email.toLowerCase(), rest);
	return c.json({ status: "imported", count: rows.length });
});

const GroupBody = z.object({ name: z.string().trim().min(1).max(80), members: z.array(z.email().max(254)).max(500).optional() });

app.get("/api/v1/mailboxes/:mailboxId/contact-groups", async (c: AppContext) => c.json(await c.var.mailboxStub.listContactGroups()));

app.post("/api/v1/mailboxes/:mailboxId/contact-groups", async (c: AppContext) => {
	const body = GroupBody.parse(await c.req.json());
	const group = await c.var.mailboxStub.createContactGroup(body.name, (body.members ?? []).map((m) => m.toLowerCase()));
	return group ? c.json(group, 201) : c.json({ error: `A group called "${body.name}" already exists` }, 409);
});

app.patch("/api/v1/mailboxes/:mailboxId/contact-groups/:groupId", async (c: AppContext) => {
	const body = z
		.object({ name: z.string().trim().min(1).max(80).optional(), add: z.array(z.email().max(254)).max(500).optional(), remove: z.array(z.string().max(254)).max(500).optional() })
		.parse(await c.req.json());
	const result = await c.var.mailboxStub.updateContactGroup(c.req.param("groupId")!, { ...body, add: body.add?.map((m) => m.toLowerCase()) });
	if (result === "missing") return c.json({ error: "Group not found" }, 404);
	if (result === "taken") return c.json({ error: `A group called "${body.name}" already exists` }, 409);
	return c.json({ status: "updated" });
});

app.delete("/api/v1/mailboxes/:mailboxId/contact-groups/:groupId", async (c: AppContext) =>
	(await c.var.mailboxStub.deleteContactGroup(c.req.param("groupId")!)) ? c.body(null, 204) : c.json({ error: "Group not found" }, 404),
);

app.post("/api/v1/mailboxes/:mailboxId/folders", async (c: AppContext) => {
	const { name } = (await c.req.json()) as { name: string };
	const slug = slugify(name);
	if (!slug) return c.json({ error: "Folder name must contain alphanumeric characters" }, 400);
	const f = await c.var.mailboxStub.createFolder(slug, name);
	return f ? c.json(f, 201) : c.json({ error: "Folder with this name already exists" }, 409);
});

app.put("/api/v1/mailboxes/:mailboxId/folders/:id", async (c: AppContext) => {
	const { name } = (await c.req.json()) as { name: string };
	const f = await c.var.mailboxStub.updateFolder(c.req.param("id")!, name);
	return f ? c.json(f) : c.json({ error: "Folder not found" }, 404);
});

app.delete("/api/v1/mailboxes/:mailboxId/folders/:id", async (c: AppContext) => {
	const ok = await c.var.mailboxStub.deleteFolder(c.req.param("id")!);
	return ok ? c.body(null, 204) : c.json({ error: "Folder not found or cannot be deleted" }, 400);
});

// -- Search ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/search", async (c: AppContext) => {
	const searchOpts: Record<string, unknown> = {
		query: c.req.query("query") || "", folder: c.req.query("folder"), from: c.req.query("from"),
		to: c.req.query("to"), subject: c.req.query("subject"), date_start: c.req.query("date_start"),
		date_end: c.req.query("date_end"), is_read: boolQuery(c, "is_read"),
		is_starred: boolQuery(c, "is_starred"), has_attachment: boolQuery(c, "has_attachment"),
	};
	const stub = c.var.mailboxStub as any;
	const emails = await stub.searchEmails({ ...searchOpts, page: intQuery(c, "page"), limit: intQuery(c, "limit") });
	const totalCount = await stub.countSearchResults(searchOpts);
	return c.json({ emails, totalCount });
});

// -- Drive (agentic-drive over a service binding; optional) --------

registerDriveRoutes(app);
registerPushRoutes(app);

// -- Attachments ----------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId", async (c: AppContext) => {
	const emailId = c.req.param("emailId")!;
	const attachmentId = c.req.param("attachmentId")!;
	const attachment = await c.var.mailboxStub.getAttachment(attachmentId);
	if (!attachment || attachment.email_id !== emailId) return c.json({ error: "Attachment not found" }, 404);
	const obj = await c.env.BUCKET.get(`attachments/${emailId}/${attachmentId}/${attachment.filename}`);
	if (!obj) return c.json({ error: "Attachment file not found" }, 404);
	return new Response(obj.body, { headers: attachmentHeaders(attachment.mimetype, attachment.filename) });
});

/**
 * Headers for an attachment download. The type and name come from whoever
 * sent the email, so: always a download, never sniffed into something else,
 * text never served as a page, and a sandbox CSP in case a browser renders it
 * anyway. Header values must be Latin-1, so the plain filename is ASCII-only
 * and the real one goes in filename*.
 */
export function attachmentHeaders(mimetype: string, filename: string): Headers {
	const m = (mimetype ?? "").trim().toLowerCase();
	const type = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(m) ? m : "application/octet-stream";
	const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
	return new Headers({
		"Content-Type": type.startsWith("text/") ? "text/plain; charset=utf-8" : type,
		"Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
		"X-Content-Type-Options": "nosniff",
		"Content-Security-Policy": "sandbox; default-src 'none'",
		"Cache-Control": "private, no-store",
	});
}

// -- Resend webhooks ------------------------------------------------
// Reached through an Access Bypass app on this exact path; the Access JWT
// middleware in app.ts skips it (B3). The Svix signature is the only auth.

const addressOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

app.post("/webhooks/resend", async (c) => {
	const secret = c.env.RESEND_WEBHOOK_SECRET;
	if (!secret) return c.json({ error: "Webhook secret not configured" }, 500);

	const raw = await c.req.text();
	const svixId = c.req.header("svix-id");
	const ok = await verifySvixSignature(secret, {
		id: svixId,
		timestamp: c.req.header("svix-timestamp"),
		signature: c.req.header("svix-signature"),
	}, raw);
	if (!ok || !svixId) return c.json({ error: "Invalid signature" }, 401);

	let event: WebhookEvent;
	try {
		event = JSON.parse(raw) as WebhookEvent;
	} catch {
		return c.json({ error: "Invalid JSON" }, 400);
	}
	if (typeof event?.type !== "string") return c.json({ error: "Missing type" }, 400);

	// Suppressions are team-wide: mirror them into every mailbox. Email events
	// belong to the mailbox they were sent from.
	let targets: string[];
	if (event.type.startsWith("suppression.")) {
		targets = (await listMailboxes(c.env.BUCKET)).map((m) => m.id);
	} else {
		const from = typeof event.data?.from === "string" ? addressOf(event.data.from) : "";
		targets = from && (await c.env.BUCKET.head(`mailboxes/${from}.json`)) ? [from] : [];
	}

	const results: string[] = [];
	for (const mailboxId of targets) {
		const stub = c.env.MAILBOX.get(c.env.MAILBOX.idFromName(mailboxId));
		results.push(await stub.applyWebhook(svixId, event));
	}
	return c.json({ received: true, results });
});

// -- Receive inbound email ------------------------------------------
// Design A (plan §A2): stream the raw message into R2 without buffering or
// parsing it here (a plain Worker gets ~10 ms CPU on Free), then let the
// mailbox's Durable Object parse it.

const MAX_EMAIL_SIZE = 25 * 1024 * 1024;

/** The parts of ForwardableEmailMessage this handler uses. */
export interface InboundMessage {
	from: string;
	to: string;
	raw: ReadableStream<Uint8Array>;
	rawSize: number;
	/** False when Email Routing won't forward this message (e.g. it already looped). */
	canBeForwarded?: boolean;
	setReject(reason: string): void;
	/** Send the original message on unchanged; the address must be a verified Email Routing destination. */
	forward(rcptTo: string, headers?: Headers): Promise<unknown>;
}

async function receiveEmail(message: InboundMessage, env: Env, ctx: ExecutionContext) {
	// Route on the SMTP envelope recipient, not header To/Cc, so Cc, Bcc and
	// list mail arrive and nothing is guessed from headers.
	// The deployment's mailbox policy maps the recipient to a mailbox: served
	// domains only, user+tag@ to user@, and (in "fixed") listed addresses only.
	const mailboxId = recipientMailbox(policyFor(env), message.to);
	const mailboxObj = mailboxId ? await env.BUCKET.get(`mailboxes/${mailboxId}.json`) : null;
	if (!mailboxId || !mailboxObj) {
		message.setReject("550 5.1.1 No such user here");
		return;
	}
	if (message.rawSize > MAX_EMAIL_SIZE) {
		message.setReject("552 5.3.4 Message size exceeds fixed maximum message size");
		return;
	}
	if (message.rawSize <= 0) throw new Error(`Invalid message size: ${message.rawSize}`);

	const id = crypto.randomUUID();
	const key = `raw/${mailboxId}/${id}.eml`;
	// R2 needs a known length for a streamed body; FixedLengthStream also
	// rejects a stream that doesn't match the declared size.
	const { readable, writable } = new FixedLengthStream(message.rawSize);
	await Promise.all([message.raw.pipeTo(writable), env.BUCKET.put(key, readable)]);

	const stub = env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));
	const settings = (await mailboxObj.json().catch(() => ({}))) as {
		autoReply?: AutoReplySettings;
		fromName?: string;
		agent?: { autoDraft?: boolean };
		forwarding?: { enabled?: boolean; email?: string };
		filters?: MailFilter[];
	};
	const stored = await stub.ingestRaw({ key, id, envelopeTo: mailboxId, envelopeFrom: message.from, autoReply: settings.autoReply, fromName: settings.fromName, filters: settings.filters });
	await forwardCopy(message, mailboxId, settings.forwarding);
	// Muted, filtered out of the inbox or marked read by a filter: no notification.
	if (!stored.muted) ctx.waitUntil(notifyNewMail(env, stub, mailboxId, stored));

	// Auto-draft is opt-in: every draft costs Neurons from the 10,000/day free allocation.
	if (!settings.agent?.autoDraft) return;
	const agentStub = env.EMAIL_AGENT.get(env.EMAIL_AGENT.idFromName(mailboxId));
	ctx.waitUntil(agentStub.fetch(new Request("https://agents/onNewEmail", {
		method: "POST", headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ mailboxId, emailId: stored.emailId, sender: stored.sender, subject: stored.subject, threadId: stored.threadId }),
	})).catch((e) => console.error("Auto-draft trigger failed:", (e as Error).message)));
}

/**
 * Forwarding (Settings): keep the message here and also send the original on
 * to another address through Email Routing, so DKIM, headers and attachments
 * stay intact and it costs no Resend quota. Email Routing only forwards to
 * verified destination addresses; a failure is logged and the stored copy is
 * kept, so the sender never sees a bounce.
 */
async function forwardCopy(message: InboundMessage, mailboxId: string, forwarding?: { enabled?: boolean; email?: string }) {
	const to = forwarding?.email?.trim().toLowerCase();
	if (!forwarding?.enabled || !to || to === mailboxId || message.canBeForwarded === false) return;
	try {
		await message.forward(to, new Headers({ "X-Forwarded-For": mailboxId }));
	} catch (e) {
		console.error(`Forward to ${to} failed (is it a verified Email Routing destination?):`, (e as Error).message);
	}
}

export { app, receiveEmail };
