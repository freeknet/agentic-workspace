/**
 * Creating and deleting mailboxes, under the deployment's mailbox policy
 * (lib/mailbox-policy.ts), with an audit trail. Shared by the web API
 * (workers/index.ts) and the admin console's RPC entrypoint (workers/admin.ts).
 */
import type { Env } from "../types";
import { listMailboxes } from "./email-helpers";
import { mailboxPolicy, newMailboxProblem, type PolicyEnv } from "./mailbox-policy";

export class MailboxAdminError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 403 | 404 | 409,
	) {
		super(message);
	}
}

export const policyFor = (env: Env) => mailboxPolicy(env as unknown as PolicyEnv);

/** Deletes every R2 object under a prefix. */
export async function deletePrefix(bucket: R2Bucket, prefix: string) {
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, cursor });
		const keys = page.objects.map((o) => o.key);
		if (keys.length) await bucket.delete(keys);
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
}

// ── Audit log ──────────────────────────────────────────────────────
// One small R2 object per event, named so the newest list first.

export interface AuditEntry {
	at: number;
	/** Who did it: the signed-in email, or "system". */
	actor: string;
	action: string;
	target: string;
	detail?: string;
}

const AUDIT_PREFIX = "audit/";

/**
 * Append one audit event. Best-effort by default (a transient R2 hiccup must
 * not drop inbound mail on the delivery path). Pass `required` for sensitive
 * admin actions: the write failure then throws, so the caller can refuse to
 * apply an action it could not record. Entries use unique, time-ordered keys
 * and are never overwritten; durable tamper-resistance (an append-only store
 * outside this bucket) is tracked separately.
 */
export async function audit(env: Env, entry: Omit<AuditEntry, "at">, opts: { required?: boolean } = {}) {
	const at = Date.now();
	const key = `${AUDIT_PREFIX}${String(9_999_999_999_999 - at).padStart(13, "0")}-${crypto.randomUUID().slice(0, 8)}.json`;
	try {
		await env.BUCKET.put(key, JSON.stringify({ at, ...entry }), { httpMetadata: { contentType: "application/json" } });
	} catch (e) {
		console.error("Audit write failed:", (e as Error).message);
		if (opts.required) throw new Error("[409] Could not record this action in the audit log, so it was not applied. Try again.");
	}
}

export async function listAudit(env: Env, limit = 100): Promise<AuditEntry[]> {
	const page = await env.BUCKET.list({ prefix: AUDIT_PREFIX, limit: Math.min(limit, 500) });
	const rows = await Promise.all(page.objects.map(async (o) => (await env.BUCKET.get(o.key))?.json<AuditEntry>().catch(() => null)));
	return rows.filter((r): r is AuditEntry => !!r);
}

// ── Mailboxes ──────────────────────────────────────────────────────

/** A new mailbox: its settings record in R2 and a ready Durable Object, if the policy allows it. */
export async function createMailboxRecord(
	env: Env,
	rawEmail: string,
	name: string,
	settings: Record<string, unknown> = {},
	opts: { via: "admin" | "web" | "self"; actor: string; members?: string[] } = { via: "web", actor: "unknown" },
) {
	const email = rawEmail.trim().toLowerCase();
	const existing = await listMailboxes(env.BUCKET);
	if (existing.some((m) => m.id === email)) throw new MailboxAdminError("Mailbox already exists", 409);
	const problem = newMailboxProblem(policyFor(env), email, existing.length, opts.via);
	if (problem) throw new MailboxAdminError(problem, 403);
	const defaults = { fromName: name, forwarding: { enabled: false, email: "" }, signature: { enabled: false, text: "" }, autoReply: { enabled: false, subject: "", message: "" } };
	const { access: _ignored, ...rest } = settings as Record<string, unknown> & { access?: unknown };
	const finalSettings: Record<string, unknown> = { ...defaults, ...rest };
	// Whoever makes a mailbox from Mail becomes its member, so it is theirs (lib/mailbox-access.ts).
	if (opts.members?.length) finalSettings.access = { members: opts.members };
	await env.BUCKET.put(`mailboxes/${email}.json`, JSON.stringify(finalSettings));
	await env.MAILBOX.get(env.MAILBOX.idFromName(email)).getFolders();
	await audit(env, { actor: opts.actor, action: "mailbox.create", target: email, detail: opts.members?.length ? `via ${opts.via}; member ${opts.members.join(", ")}` : `via ${opts.via}`, }, { required: opts.via === "admin" });
	return { id: email, email, name, settings: finalSettings };
}

/** Deletes a mailbox for good: its Durable Object data, attachments and raw mail, then the record. */
export async function deleteMailboxData(env: Env, mailboxId: string, actor = "unknown") {
	const key = `mailboxes/${mailboxId}.json`;
	if (!(await env.BUCKET.head(key))) throw new MailboxAdminError("Not found", 404);
	// Record the intent before anything is destroyed: this is irreversible, so
	// if the audit log can't be written we must not proceed (required: true).
	await audit(env, { actor, action: "mailbox.delete", target: mailboxId, detail: "deleting mailbox and all its data" }, { required: true });
	const stub = env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));
	const emailIds = await stub.purge();
	for (const id of emailIds) await deletePrefix(env.BUCKET, `attachments/${id}/`);
	await deletePrefix(env.BUCKET, `raw/${mailboxId}/`);
	await env.BUCKET.delete(key);
	await audit(env, { actor, action: "mailbox.delete.done", target: mailboxId, detail: `${emailIds.length} emails deleted` });
}
