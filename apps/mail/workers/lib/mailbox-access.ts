/**
 * Who may open which mailbox.
 *
 * Cloudflare Access decides who may use the app at all. On top of that,
 * each mailbox can list its members (Access sign-in emails, set from the
 * admin console), and only they can open it. A mailbox with no members
 * opens for no one, so letting a new person through Access never shows them
 * someone else's mail. A single-person deployment that wants the old
 * behaviour (no members: anyone Access lets in) sets
 * REQUIRE_MAILBOX_MEMBERS = "false".
 *
 * The signed-in email comes from the verified Access JWT (workers/app.ts),
 * never from a header a client could set.
 */
import type { Env } from "../types";
import { listMailboxes } from "./email-helpers";

const identities = new WeakMap<Request, string>();

/** Remembers the verified Access email for this request. */
export function setIdentity(request: Request, email: string) {
	identities.set(request, email.trim().toLowerCase());
}

/** The verified Access email for this request; null in local development or for service tokens. */
export function identityOf(request: Request): string | null {
	return identities.get(request) ?? null;
}

export interface MailboxAccess {
	members?: string[];
}

export function membersOf(settings: unknown): string[] {
	const m = (settings as { access?: MailboxAccess } | null)?.access?.members;
	return Array.isArray(m) ? m.map((e) => String(e).trim().toLowerCase()).filter(Boolean) : [];
}

/** Whether a mailbox with no members stays closed (the default; REQUIRE_MAILBOX_MEMBERS = "false" opens it to anyone Access lets in). */
export const membersRequired = (env: Env) => String((env as { REQUIRE_MAILBOX_MEMBERS?: string }).REQUIRE_MAILBOX_MEMBERS ?? "").trim().toLowerCase() !== "false";

/** Whether `email` may open a mailbox with these settings (null email: dev or a service token, already limited by Access). */
export function canOpen(env: Env, settings: unknown, email: string | null): boolean {
	if (email === null) return true;
	const members = membersOf(settings);
	if (!members.length) return !membersRequired(env);
	return members.includes(email);
}

/** A mailbox's stored settings, or null if it doesn't exist. */
export async function readSettings(env: Env, mailboxId: string): Promise<Record<string, unknown> | null> {
	const obj = await env.BUCKET.get(`mailboxes/${mailboxId}.json`);
	return obj ? ((await obj.json().catch(() => ({}))) as Record<string, unknown>) : null;
}

/** The mailboxes this request's user may open. */
export async function openableMailboxes(env: Env, request: Request) {
	const email = identityOf(request);
	const all = await listMailboxes(env.BUCKET);
	if (email === null) return all;
	const checks = await Promise.all(all.map(async (m) => canOpen(env, await readSettings(env, m.id), email)));
	return all.filter((_, i) => checks[i]);
}
