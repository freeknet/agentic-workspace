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
import type { AccessIdentity } from "./access";
import { listMailboxes } from "./email-helpers";

const identities = new WeakMap<Request, string>();
const mcpIdentities = new WeakMap<Request, AccessIdentity>();

/** Remembers the verified Access email for this request. */
export function setIdentity(request: Request, email: string) {
	identities.set(request, email.trim().toLowerCase());
}

/** The verified Access email for this request; null in local development or for service tokens. */
export function identityOf(request: Request): string | null {
	return identities.get(request) ?? null;
}

/**
 * Remembers the full verified Access identity (user or service token) for this
 * request, so the stateless MCP handler can authorize per mailbox without
 * re-verifying the JWT. Set once in the Access middleware (workers/app.ts).
 */
export function setMcpIdentity(request: Request, identity: AccessIdentity) {
	mcpIdentities.set(request, identity);
}

/** The verified Access identity for this request; null in local development (no Access layer). */
export function mcpIdentityOf(request: Request): AccessIdentity | null {
	return mcpIdentities.get(request) ?? null;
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

/**
 * Read a mailbox's settings, let `mutate` compute the next value, and write it
 * back only if nothing changed it in between (an R2 conditional put on the
 * object's ETag), retrying on a lost race. This stops a web settings save and
 * an admin member change from silently clobbering each other — e.g. the web
 * save writing back a stale `access` and re-granting a member the admin just
 * removed. `mutate` gets the current settings (null if the mailbox is gone)
 * and returns the next settings, or null to abort (not found / not allowed).
 * Returns the written settings, or null if `mutate` aborted.
 */
export async function mutateSettings(
	env: Env,
	mailboxId: string,
	mutate: (current: Record<string, unknown> | null) => Record<string, unknown> | null,
	attempts = 5,
): Promise<Record<string, unknown> | null> {
	const key = `mailboxes/${mailboxId}.json`;
	for (let i = 0; i < attempts; i++) {
		const obj = await env.BUCKET.get(key);
		const current = obj ? ((await obj.json().catch(() => ({}))) as Record<string, unknown>) : null;
		const next = mutate(current);
		if (next === null) return null;
		if (!obj) return null; // Mutate wanted to write, but the mailbox doesn't exist.
		const written = await env.BUCKET.put(key, JSON.stringify(next), { onlyIf: { etagMatches: obj.etag } });
		if (written) return next;
	}
	throw new Error("[409] The mailbox was changed at the same time. Please try again.");
}

/** The mailboxes this request's user may open. */
export async function openableMailboxes(env: Env, request: Request) {
	const email = identityOf(request);
	const all = await listMailboxes(env.BUCKET);
	if (email === null) return all;
	const checks = await Promise.all(all.map(async (m) => canOpen(env, await readSettings(env, m.id), email)));
	return all.filter((_, i) => checks[i]);
}
