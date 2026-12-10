import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { canOpen, identityOf, membersOf, setIdentity } from "../workers/lib/mailbox-access";
import { createMailboxRecord } from "../workers/lib/mailbox-admin";
import { groupConversations, recentMessages } from "../workers/agent";
import { DEFAULT_RESERVED, mailboxPolicy, newMailboxProblem, recipientMailbox } from "../workers/lib/mailbox-policy";
import type { Env } from "../workers/types";
import { MAILBOX, api, createMailbox, deliver, mime } from "./helpers";

const base = { DOMAINS: "example.com, Example.org", EMAIL_ADDRESSES: ["owner@example.com"] };

describe("mailbox policy (deploy settings)", () => {
	it("defaults to the strictest mode when addresses are listed, and to admin otherwise", () => {
		expect(mailboxPolicy(base).mode).toBe("fixed");
		expect(mailboxPolicy({ DOMAINS: "example.com" }).mode).toBe("admin");
		expect(mailboxPolicy({ ...base, MAILBOX_CREATION: "Admin" }).mode).toBe("admin");
		expect(mailboxPolicy({ ...base, MAILBOX_CREATION: "nonsense" }).mode).toBe("fixed");
		const p = mailboxPolicy(base);
		expect(p.domains).toEqual(["example.com", "example.org"]);
		expect(p.max).toBe(10);
		expect(p.reserved).toEqual(DEFAULT_RESERVED);
		expect(p.plusAddressing).toBe(true);
		expect(mailboxPolicy({ ...base, MAX_MAILBOXES: "3", RESERVED_ADDRESSES: "", PLUS_ADDRESSING: "off" })).toMatchObject({ max: 3, reserved: [], plusAddressing: false });
	});

	it("fixed: only the listed addresses", () => {
		const p = mailboxPolicy(base);
		expect(newMailboxProblem(p, "owner@example.com", 0, "web")).toBeNull();
		expect(newMailboxProblem(p, "someone@example.com", 0, "admin")).toMatch(/EMAIL_ADDRESSES/);
	});

	it("admin: any valid address on the domains, from the console only", () => {
		const p = mailboxPolicy({ ...base, MAILBOX_CREATION: "admin", MAX_MAILBOXES: "3" });
		expect(newMailboxProblem(p, "Jane.Doe@Example.com", 1, "admin")).toBeNull();
		expect(newMailboxProblem(p, "jane@example.com", 1, "web")).toMatch(/admin console/);
		expect(newMailboxProblem(p, "owner@example.com", 1, "web")).toBeNull(); // listed addresses still set up automatically
		expect(newMailboxProblem(p, "jane@other.test", 1, "admin")).toMatch(/only be on example.com, example.org/);
		expect(newMailboxProblem(p, "jane+x@example.com", 1, "admin")).toMatch(/no spaces or \+/);
		expect(newMailboxProblem(p, ".jane@example.com", 1, "admin")).toMatch(/letters, numbers/);
		expect(newMailboxProblem(p, "ja..ne@example.com", 1, "admin")).toMatch(/letters, numbers/);
		expect(newMailboxProblem(p, "a b@example.com", 1, "admin")).toMatch(/letters, numbers/);
		expect(newMailboxProblem(p, "nobody", 1, "admin")).toMatch(/Not an email/);
		// Certificate authorities validate domains through these: reserved unless listed.
		for (const r of ["admin", "hostmaster", "postmaster", "webmaster", "administrator"]) expect(newMailboxProblem(p, `${r}@example.com`, 1, "admin")).toMatch(/reserved/);
		expect(newMailboxProblem(p, "jane@example.com", 3, "admin")).toMatch(/at most 3 mailboxes/);
	});

	it("open: Mail's own page may add mailboxes too", () => {
		const p = mailboxPolicy({ ...base, MAILBOX_CREATION: "open" });
		expect(newMailboxProblem(p, "jane@example.com", 1, "web")).toBeNull();
	});

	it("routes incoming mail by domain, plus addressing and the fixed list", () => {
		const admin = mailboxPolicy({ ...base, MAILBOX_CREATION: "admin" });
		expect(recipientMailbox(admin, "Jane+News@Example.com")).toBe("jane@example.com");
		expect(recipientMailbox(admin, "jane@other.test")).toBeNull();
		expect(recipientMailbox(mailboxPolicy({ ...base, MAILBOX_CREATION: "admin", PLUS_ADDRESSING: "off" }), "jane+news@example.com")).toBe("jane+news@example.com");
		const fixed = mailboxPolicy(base);
		expect(recipientMailbox(fixed, "owner+x@example.com")).toBe("owner@example.com");
		expect(recipientMailbox(fixed, "jane@example.com")).toBeNull();
	});
});

describe("who may open a mailbox", () => {
	const E = env as unknown as Env;
	it("opens only for members; with none, for no one unless REQUIRE_MAILBOX_MEMBERS is \"false\"", () => {
		expect(canOpen(E, {}, "a@x.test")).toBe(false);
		expect(canOpen({ ...E, REQUIRE_MAILBOX_MEMBERS: "false" } as Env, {}, "a@x.test")).toBe(true);
		expect(canOpen(E, { access: { members: ["A@x.test"] } }, "a@x.test")).toBe(true);
		expect(canOpen(E, { access: { members: ["a@x.test"] } }, "b@x.test")).toBe(false);
		expect(canOpen(E, { access: { members: ["a@x.test"] } }, null)).toBe(true); // local dev / service token
		expect(canOpen({ ...E, REQUIRE_MAILBOX_MEMBERS: "true" } as Env, {}, "a@x.test")).toBe(false);
		expect(membersOf({ access: { members: [" B@x.test ", ""] } })).toEqual(["b@x.test"]);
		const r = new Request("https://x.test");
		expect(identityOf(r)).toBeNull();
		setIdentity(r, "Me@X.test");
		expect(identityOf(r)).toBe("me@x.test");
	});

	it("keeps members when the mailbox's own settings are saved from Mail", async () => {
		await createMailbox();
		const key = `mailboxes/${MAILBOX}.json`;
		const stored = (await (await env.BUCKET.get(key))!.json()) as Record<string, unknown>;
		await env.BUCKET.put(key, JSON.stringify({ ...stored, access: { members: ["me@example.com"] } }));
		const got = (await (await api(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`)).json()) as { settings: Record<string, unknown> };
		expect(got.settings.access).toBeUndefined(); // not shown to the mailbox itself
		const res = await api(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: { fromName: "Me" } }) });
		expect(res.status).toBe(200);
		const after = (await (await env.BUCKET.get(key))!.json()) as { fromName: string; access: { members: string[] } };
		expect(after).toMatchObject({ fromName: "Me", access: { members: ["me@example.com"] } });
	});

	it("lets someone with no mailbox make their own (not in fixed), and makes them its only member", async () => {
		const admin = mailboxPolicy({ DOMAINS: "example.com", MAILBOX_CREATION: "admin" });
		expect(newMailboxProblem(admin, "new@example.com", 1, "web")).toMatch(/admin console/);
		expect(newMailboxProblem(admin, "new@example.com", 1, "self")).toBeNull();
		expect(newMailboxProblem(admin, "admin@example.com", 1, "self")).toMatch(/reserved/);
		expect(newMailboxProblem(mailboxPolicy(base), "new@example.com", 1, "self")).toMatch(/EMAIL_ADDRESSES/);
		const made = await createMailboxRecord({ ...(env as unknown as Env), MAILBOX_CREATION: "admin" } as Env, "friend@example.com", "Friend", { access: { members: ["intruder@x.test"] } } as Record<string, unknown>, { via: "self", actor: "friend@gmail.test", members: ["friend@gmail.test"] });
		expect(made.settings.access).toEqual({ members: ["friend@gmail.test"] });
		const stored = await (await env.BUCKET.get("mailboxes/friend@example.com.json"))!.json();
		expect(canOpen(env as unknown as Env, stored, "friend@gmail.test")).toBe(true);
		expect(canOpen(env as unknown as Env, stored, "owner@gmail.test")).toBe(false);
	});

	it("delivers user+tag@ to user@", async () => {
		await createMailbox();
		const r = await deliver(mime({ subject: "Tagged" }), { to: "me+news@example.com" });
		expect(r.rejected).toBeNull();
		const list = (await (await api(`/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}/emails?folder=inbox&threaded=true`)).json()) as { emails: Array<{ subject: string }> };
		expect(list.emails.map((e) => e.subject)).toContain("Tagged");
		expect((await deliver(mime({ subject: "x" }), { to: "me@other.test" })).rejected).toMatch(/No such user/);
	});
});

describe("email agent context", () => {
	it("groups listed emails into conversations like the inbox", () => {
		const e = (id: string, thread_id: string, date: string, subject = "Strobe") => ({ id, thread_id, date, subject, sender: "a@x.test", recipient: "me@example.com", read: 1, snippet: `hi ${id}` });
		const out = groupConversations([e("3", "t1", "2026-11-27"), e("2", "t1", "2026-11-26"), e("1", "t2", "2026-11-01", "Other")]);
		expect(out.conversation_count).toBe(2);
		expect(out.email_count).toBe(3);
		expect(out.conversations[0]).toMatchObject({ thread_id: "t1", messages_in_folder: 2, latest_date: "2026-11-27", latest_snippet: "hi 3" });
	});

	it("keeps only recent chat turns, starting on a user message", () => {
		const msgs = Array.from({ length: 40 }, (_, i) => ({ role: i % 3 === 0 ? "user" : "assistant", i }));
		const kept = recentMessages(msgs);
		expect(kept.length).toBeLessThanOrEqual(24);
		expect(kept[0].role).toBe("user");
		expect(kept.at(-1)).toBe(msgs.at(-1));
		expect(recentMessages(msgs.slice(0, 5))).toHaveLength(5);
	});
});
