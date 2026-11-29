import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { MAILBOX, api, createMailbox, deliver, mailboxStub, mime } from "./helpers";

const base = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const post = (body?: unknown): RequestInit => ({
	method: "POST",
	headers: { "Content-Type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});
const list = async (folder: string) =>
	((await (await api(`${base}/emails?folder=${folder}&threaded=true`)).json()) as { emails: Array<{ id: string; subject: string; read: boolean; snoozed_until?: string | null }> }).emails;

describe("Snooze", () => {
	beforeEach(async () => {
		await createMailbox();
		await deliver(mime({ subject: "Snooze me", messageId: "<a1@sender.test>" }));
		await deliver(mime({ subject: "Re: Snooze me", messageId: "<a2@sender.test>", inReplyTo: "<a1@sender.test>", references: "<a1@sender.test>" }));
		await deliver(mime({ subject: "Stay put" }));
	});

	it("moves the whole conversation to Snoozed and back with unsnooze", async () => {
		const [row] = (await list("inbox")).filter((e) => e.subject.includes("Snooze me"));
		const until = new Date(Date.now() + 3_600_000).toISOString();
		const res = await api(`${base}/emails/${row.id}/snooze`, post({ until }));
		expect(res.status).toBe(200);
		expect(((await res.json()) as { moved: number }).moved).toBe(2);

		expect((await list("inbox")).map((e) => e.subject)).toEqual(["Stay put"]);
		const snoozed = await list("snoozed");
		expect(snoozed).toHaveLength(1);
		expect(snoozed[0].snoozed_until).toBe(until);

		await api(`${base}/emails/${row.id}/unsnooze`, post());
		expect(await list("snoozed")).toHaveLength(0);
		expect(await list("inbox")).toHaveLength(2);
	});

	it("wakes due conversations on the alarm, newest message unread", async () => {
		const [row] = (await list("inbox")).filter((e) => e.subject.includes("Snooze me"));
		await api(`${base}/threads/${(await (await api(`${base}/emails/${row.id}`)).json() as { thread_id: string }).thread_id}/read`, post());
		await api(`${base}/emails/${row.id}/snooze`, post({ until: new Date(Date.now() + 3_600_000).toISOString() }));

		// Pretend the hour has passed.
		await runInDurableObject(mailboxStub(), (_i, state) => {
			state.storage.sql.exec(`UPDATE emails SET snoozed_until = ?1 WHERE folder_id = 'snoozed'`, new Date(Date.now() - 1000).toISOString());
		});
		await runDurableObjectAlarm(mailboxStub());

		expect(await list("snoozed")).toHaveLength(0);
		const back = (await list("inbox")).find((e) => e.subject.includes("Snooze me"))!;
		expect(back).toBeTruthy();
		expect(back.read).toBe(false);
		expect(back.snoozed_until ?? null).toBeNull();
	});

	it("rejects times in the past or too far ahead", async () => {
		const [row] = await list("inbox");
		expect((await api(`${base}/emails/${row.id}/snooze`, post({ until: "2001-01-01T00:00:00Z" }))).status).toBe(400);
		expect((await api(`${base}/emails/${row.id}/snooze`, post({ until: "nonsense" }))).status).toBe(400);
		expect((await api(`${base}/emails/${row.id}/snooze`, post({}))).status).toBe(400);
		expect((await api(`${base}/emails/${row.id}/snooze`, post({ until: new Date(Date.now() + 500 * 86_400_000).toISOString() }))).status).toBe(400);
	});

	it("moving a snoozed message elsewhere clears its snooze", async () => {
		const [row] = (await list("inbox")).filter((e) => e.subject === "Stay put");
		await api(`${base}/emails/${row.id}/snooze`, post({ until: new Date(Date.now() + 3_600_000).toISOString() }));
		await api(`${base}/emails/${row.id}/move`, post({ folderId: "archive" }));
		const email = (await (await api(`${base}/emails/${row.id}`)).json()) as { folder_id: string; snoozed_until: string | null };
		expect(email.folder_id).toBe("archive");
		expect(email.snoozed_until).toBeNull();
	});
});

describe("Starred view", () => {
	beforeEach(async () => {
		await createMailbox();
	});

	it("lists starred mail from every folder except Spam and Trash", async () => {
		for (const subject of ["A", "B", "C", "D"]) await deliver(mime({ subject }));
		const rows = await list("inbox");
		const id = (s: string) => rows.find((e) => e.subject === s)!.id;
		for (const s of ["A", "B", "C"]) await api(`${base}/emails/${id(s)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ starred: true }) });
		await api(`${base}/emails/${id("B")}/move`, post({ folderId: "archive" }));
		await api(`${base}/emails/${id("C")}/move`, post({ folderId: "trash" }));

		const res = (await (await api(`${base}/emails?folder=starred&threaded=true`)).json()) as { emails: Array<{ subject: string }>; totalCount: number };
		expect(res.emails.map((e) => e.subject).sort()).toEqual(["A", "B"]);
		expect(res.totalCount).toBe(2);
	});
});

describe("Mute and mark all read", () => {
	beforeEach(async () => {
		await createMailbox();
	});

	it("files later replies to a muted conversation in Archive, read", async () => {
		await deliver(mime({ subject: "Noisy", messageId: "<n1@sender.test>" }));
		const [row] = await list("inbox");
		expect((await api(`${base}/emails/${row.id}/mute`, post())).status).toBe(200);
		expect(await list("inbox")).toHaveLength(0);
		expect(((await (await api(`${base}/emails/${row.id}`)).json()) as { muted: boolean }).muted).toBe(true);

		await deliver(mime({ subject: "Re: Noisy", messageId: "<n2@sender.test>", inReplyTo: "<n1@sender.test>", references: "<n1@sender.test>" }));
		expect(await list("inbox")).toHaveLength(0);
		const archived = await list("archive");
		expect(archived).toHaveLength(1);

		await api(`${base}/emails/${row.id}/unmute`, post());
		await deliver(mime({ subject: "Re: Noisy", messageId: "<n3@sender.test>", inReplyTo: "<n2@sender.test>", references: "<n1@sender.test> <n2@sender.test>" }));
		expect((await list("inbox")).map((e) => e.subject)).toEqual(["Re: Noisy"]);
	});

	it("marks a whole folder read", async () => {
		for (const subject of ["X", "Y"]) await deliver(mime({ subject }));
		const res = (await (await api(`${base}/folders/inbox/read`, post())).json()) as { marked: number };
		expect(res.marked).toBe(2);
		expect((await list("inbox")).every((e) => e.read)).toBe(true);
	});
});

describe("Filters", () => {
	const put = (settings: unknown): RequestInit => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings }) });
	beforeEach(async () => {
		await createMailbox();
	});

	it("files matching new mail: skip inbox, read, star", async () => {
		const res = await api(base, put({ fromName: "Test", filters: [{ id: "f1", from: "deals.test", actions: { archive: true, markRead: true, star: true } }] }));
		expect(res.status).toBe(200);
		await deliver(mime({ subject: "Sale!", from: "Shop <news@deals.test>" }));
		await deliver(mime({ subject: "Hello", from: "Pat <pat@friend.test>" }));
		expect((await list("inbox")).map((e) => e.subject)).toEqual(["Hello"]);
		const [archived] = await list("archive");
		expect(archived.subject).toBe("Sale!");
		expect(archived.read).toBe(true);
		const full = (await (await api(`${base}/emails/${archived.id}`)).json()) as { starred: boolean };
		expect(full.starred).toBe(true);
	});

	it("deletes to Trash and ignores filters with no criteria", async () => {
		await api(base, put({ filters: [{ id: "t", subject: "unsubscribe me", actions: { trash: true } }, { id: "empty", actions: { trash: true } }] }));
		await deliver(mime({ subject: "Please unsubscribe me now" }));
		await deliver(mime({ subject: "Keep" }));
		expect((await list("inbox")).map((e) => e.subject)).toEqual(["Keep"]);
		expect(await list("trash")).toHaveLength(1);
	});

	it("applies a filter to mail already in the inbox", async () => {
		await deliver(mime({ subject: "Receipt 1", from: "Store <bills@store.test>" }));
		await deliver(mime({ subject: "Receipt 2", from: "Store <bills@store.test>" }));
		await deliver(mime({ subject: "Other" }));
		const r = (await (await api(`${base}/filters/apply`, post({ id: "x", from: "store.test", actions: { archive: true } }))).json()) as { matched: number };
		expect(r.matched).toBe(2);
		expect((await list("inbox")).map((e) => e.subject)).toEqual(["Other"]);
		expect((await api(`${base}/filters/apply`, post({ id: "bad", actions: { archive: "yes" } }))).status).toBe(400);
	});
});

describe("Scheduled view", () => {
	beforeEach(async () => {
		await createMailbox();
	});

	it("lists sends waiting for a later time, soonest first, and cancel moves them to Drafts", async () => {
		const later = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
		for (const [subject, h] of [["In two hours", 2], ["In one hour", 1]] as const) {
			const res = await api(`${base}/emails`, post({ to: "bob@other.test", from: MAILBOX, subject, text: "hi", send_at: later(h) }));
			expect(res.status).toBe(202);
		}
		// A normal send (only the short undo window) is not "scheduled".
		await api(`${base}/emails`, post({ to: "bob@other.test", from: MAILBOX, subject: "Now", text: "hi" }));

		const res = (await (await api(`${base}/emails?folder=scheduled`)).json()) as { emails: Array<{ id: string; subject: string; send_at: string }>; totalCount: number };
		expect(res.emails.map((e) => e.subject)).toEqual(["In one hour", "In two hours"]);
		expect(res.totalCount).toBe(2);
		expect(Date.parse(res.emails[0].send_at)).toBeGreaterThan(Date.now());

		expect((await api(`${base}/emails/${res.emails[0].id}/cancel-send`, post())).status).toBe(200);
		const after = (await (await api(`${base}/emails?folder=scheduled`)).json()) as { emails: unknown[] };
		expect(after.emails).toHaveLength(1);
		const drafts = (await (await api(`${base}/emails?folder=draft`)).json()) as { emails: Array<{ subject: string }> };
		expect(drafts.emails.map((e) => e.subject)).toContain("In one hour");
	});
});
