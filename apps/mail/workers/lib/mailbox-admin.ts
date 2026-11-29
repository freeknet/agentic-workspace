/**
 * Creating and deleting mailboxes: shared by the web API (workers/index.ts)
 * and the admin app's RPC entrypoint (workers/admin.ts).
 */
import type { Env } from "../types";

export class MailboxAdminError extends Error {
	constructor(
		message: string,
		readonly status: 403 | 404 | 409,
	) {
		super(message);
	}
}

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

/** A new mailbox: its settings record in R2 and a ready Durable Object. Only configured addresses. */
export async function createMailboxRecord(env: Env, rawEmail: string, name: string, settings: Record<string, unknown> = {}) {
	const email = rawEmail.toLowerCase();
	const allowed = ((env.EMAIL_ADDRESSES ?? []) as string[]).map((a) => a.toLowerCase());
	if (allowed.length > 0 && !allowed.includes(email)) throw new MailboxAdminError("Mailbox creation is restricted to configured EMAIL_ADDRESSES", 403);
	const key = `mailboxes/${email}.json`;
	if (await env.BUCKET.head(key)) throw new MailboxAdminError("Mailbox already exists", 409);
	const defaults = { fromName: name, forwarding: { enabled: false, email: "" }, signature: { enabled: false, text: "" }, autoReply: { enabled: false, subject: "", message: "" } };
	const finalSettings = { ...defaults, ...settings };
	await env.BUCKET.put(key, JSON.stringify(finalSettings));
	await env.MAILBOX.get(env.MAILBOX.idFromName(email)).getFolders();
	return { id: email, email, name, settings: finalSettings };
}

/** Deletes a mailbox for good: its Durable Object data, attachments and raw mail, then the record. */
export async function deleteMailboxData(env: Env, mailboxId: string) {
	const key = `mailboxes/${mailboxId}.json`;
	if (!(await env.BUCKET.head(key))) throw new MailboxAdminError("Not found", 404);
	const stub = env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));
	const emailIds = await stub.purge();
	for (const id of emailIds) await deletePrefix(env.BUCKET, `attachments/${id}/`);
	await deletePrefix(env.BUCKET, `raw/${mailboxId}/`);
	await env.BUCKET.delete(key);
}
