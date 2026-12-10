/**
 * Who may have a mailbox, set per deployment in wrangler.jsonc `vars`:
 *
 * - DOMAINS: comma-separated domains this deployment serves. Mailboxes and
 *   incoming mail are only ever on these.
 * - MAILBOX_CREATION: how mailboxes come to exist.
 *     "fixed" — only the addresses in EMAIL_ADDRESSES (the strictest; the
 *               default when EMAIL_ADDRESSES is set and this isn't).
 *     "admin" — any valid address on DOMAINS, created from the admin console
 *               (agentic-admin) only; EMAIL_ADDRESSES are still set up on
 *               first visit. The default otherwise.
 *     "open"  — like "admin", and Mail's own "New mailbox" button works too.
 * - EMAIL_ADDRESSES: addresses set up automatically (and, in "fixed", the
 *   only ones allowed).
 * - MAX_MAILBOXES: a cap on how many mailboxes may exist (default 10; each
 *   one is a Durable Object and counts against the account's free limits).
 * - RESERVED_ADDRESSES: local parts nobody may claim (comma-separated; set
 *   to "" to allow all). The default holds the names certificate
 *   authorities send domain-validation mail to (admin@, hostmaster@, …), so a
 *   mailbox can't be used to get a TLS certificate for the domain, plus
 *   system names people trust.
 * - PLUS_ADDRESSING: "off" turns off user+anything@ delivering to user@.
 */

export type CreationMode = "fixed" | "admin" | "open";

export interface PolicyEnv {
	DOMAINS?: string;
	EMAIL_ADDRESSES?: string[] | readonly string[];
	MAILBOX_CREATION?: string;
	MAX_MAILBOXES?: string | number;
	RESERVED_ADDRESSES?: string;
	PLUS_ADDRESSING?: string;
}

export interface MailboxPolicy {
	mode: CreationMode;
	domains: string[];
	fixed: string[];
	max: number;
	reserved: string[];
	plusAddressing: boolean;
}

export const DEFAULT_RESERVED = ["admin", "administrator", "hostmaster", "postmaster", "webmaster", "root", "abuse", "security", "ssladmin", "ssl-admin", "it", "mailer-daemon", "noreply", "no-reply"];
export const DEFAULT_MAX_MAILBOXES = 10;

/** A local part: letters, digits, dots, dashes and underscores; no leading, trailing or doubled dots; no "+". */
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

export function mailboxPolicy(env: PolicyEnv): MailboxPolicy {
	const fixed = [...(env.EMAIL_ADDRESSES ?? [])].map((a) => a.trim().toLowerCase()).filter(Boolean);
	const raw = (env.MAILBOX_CREATION ?? "").trim().toLowerCase();
	const mode: CreationMode = raw === "fixed" || raw === "admin" || raw === "open" ? raw : fixed.length ? "fixed" : "admin";
	const max = Number(env.MAX_MAILBOXES ?? DEFAULT_MAX_MAILBOXES);
	return {
		mode,
		domains: (env.DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean),
		fixed,
		max: Number.isFinite(max) && max > 0 ? Math.floor(max) : DEFAULT_MAX_MAILBOXES,
		reserved: env.RESERVED_ADDRESSES === undefined ? DEFAULT_RESERVED : env.RESERVED_ADDRESSES.split(",").map((r) => r.trim().toLowerCase()).filter(Boolean),
		plusAddressing: (env.PLUS_ADDRESSING ?? "on").trim().toLowerCase() !== "off",
	};
}

/**
 * Why `email` can't become a new mailbox, or null if it can. `via` is where
 * the request came from: the admin console, Mail's own page, the automatic
 * set-up of EMAIL_ADDRESSES, or "self": Mail's page for a signed-in person
 * who can't open any mailbox yet, who may make one for themselves (not in
 * "fixed", where only EMAIL_ADDRESSES exist).
 */
export function newMailboxProblem(policy: MailboxPolicy, rawEmail: string, existing: number, via: "admin" | "web" | "self" | "auto"): string | null {
	const email = rawEmail.trim().toLowerCase();
	const at = email.lastIndexOf("@");
	if (at < 1) return "Not an email address";
	const local = email.slice(0, at);
	const domain = email.slice(at + 1);
	if (!policy.domains.includes(domain)) return policy.domains.length ? `Mailboxes can only be on ${policy.domains.join(", ")}` : "No domains are configured (DOMAINS)";
	if (!LOCAL_PART.test(local) || local.includes("..")) return "Use letters, numbers, dots, dashes or underscores (no spaces or +)";
	const listed = policy.fixed.includes(email);
	if (policy.mode === "fixed" && !listed) return "This deployment only allows the addresses in EMAIL_ADDRESSES";
	if (via === "web" && policy.mode !== "open" && !listed) return "Mailboxes are added from the admin console";
	if (policy.reserved.includes(local) && !listed) return `"${local}@" is reserved (RESERVED_ADDRESSES) so it can't be used to impersonate the domain or get certificates for it`;
	if (existing >= policy.max) return `This deployment allows at most ${policy.max} mailbox${policy.max === 1 ? "" : "es"} (MAX_MAILBOXES)`;
	return null;
}

/**
 * Which mailbox an incoming message's envelope recipient belongs to, or null
 * when it's not on a served domain (or, in "fixed", not a listed address).
 * user+tag@ maps to user@ unless PLUS_ADDRESSING is off. Whether the
 * mailbox exists is checked by the caller.
 */
export function recipientMailbox(policy: MailboxPolicy, rcpt: string): string | null {
	const email = rcpt.trim().toLowerCase();
	const at = email.lastIndexOf("@");
	if (at < 1) return null;
	let local = email.slice(0, at);
	const domain = email.slice(at + 1);
	if (!policy.domains.includes(domain)) return null;
	if (policy.plusAddressing && local.includes("+")) local = local.slice(0, local.indexOf("+"));
	const id = `${local}@${domain}`;
	if (policy.mode === "fixed" && !policy.fixed.includes(id)) return null;
	return id;
}
