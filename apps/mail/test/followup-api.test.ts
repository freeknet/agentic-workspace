import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { MAILBOX, api, createMailbox, deliver, mailboxStub, mime } from "./helpers";

const base = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const send = (method: string, body?: unknown): RequestInit => ({
	method,
	headers: { "Content-Type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});
type Followup = { thread_id: string; email_id: string; due_at: number; due: boolean; subject: string };
const followups = async () => (await (await api(`${base}/followups`)).json()) as Followup[];
const inbox = async () => ((await (await api(`${base}/emails?folder=inbox&threaded=true`)).json()) as { emails: Array<{ id: string; subject: string }> }).emails;

describe("Follow-up reminders", () => {
	beforeEach(async () => {
		await createMailbox();
		await deliver(mime({ subject: "Quote request", messageId: "<q1@sender.test>" }));
	});

	it("sets, lists, cancels and refuses silly times", async () => {
		const [msg] = await inbox();
		const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
		expect((await api(`${base}/emails/${msg.id}/followup`, send("POST", { at }))).status).toBe(200);
		const [f] = await followups();
		expect(f).toMatchObject({ email_id: msg.id, subject: "Quote request", due: false });

		expect((await api(`${base}/emails/${msg.id}/followup`, send("POST", { at: "2001-01-01T00:00:00Z" }))).status).toBe(400);
		expect((await api(`${base}/emails/nope/followup`, send("POST", { at }))).status).toBe(404);

		expect((await api(`${base}/emails/${msg.id}/followup`, send("DELETE"))).status).toBe(204);
		expect(await followups()).toEqual([]);
	});

	it("is cancelled by a reply and comes due on the alarm otherwise", async () => {
		const [msg] = await inbox();
		await api(`${base}/emails/${msg.id}/followup`, send("POST", { at: new Date(Date.now() + 3_600_000).toISOString() }));

		// Time passes with no reply: the alarm marks it due.
		await runInDurableObject(mailboxStub(), (_i, state) => {
			state.storage.sql.exec("UPDATE followups SET due_at = ?1", Date.now() - 1000);
		});
		await runDurableObjectAlarm(mailboxStub());
		const [due] = await followups();
		expect(due.due).toBe(true);
		await runInDurableObject(mailboxStub(), (_i, state) => {
			expect([...state.storage.sql.exec("SELECT notified FROM followups")][0]).toMatchObject({ notified: 1 });
		});

		// Then they reply: the reminder goes.
		await deliver(mime({ subject: "Re: Quote request", messageId: "<q2@sender.test>", inReplyTo: "<q1@sender.test>", references: "<q1@sender.test>" }));
		expect(await followups()).toEqual([]);
	});
});
