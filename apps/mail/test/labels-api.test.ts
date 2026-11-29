import { beforeEach, describe, expect, it } from "vitest";
import { MAILBOX, api, createMailbox, deliver, mime } from "./helpers";

const base = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const send = (method: string, body?: unknown): RequestInit => ({
	method,
	headers: { "Content-Type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});
type Row = { id: string; subject: string; thread_id: string | null; labels: string[] };
type Label = { id: string; name: string; color: string | null; total: number; unread: number };
const list = async (folder: string) => ((await (await api(`${base}/emails?folder=${folder}&threaded=true`)).json()) as { emails: Row[]; totalCount: number });
const labels = async () => (await (await api(`${base}/labels`)).json()) as Label[];
const create = async (name: string, color?: string) => (await (await api(`${base}/labels`, send("POST", { name, color }))).json()) as Label;

describe("Labels", () => {
	beforeEach(async () => {
		await createMailbox();
		await deliver(mime({ subject: "Trip plans", messageId: "<t1@sender.test>" }));
		await deliver(mime({ subject: "Re: Trip plans", messageId: "<t2@sender.test>", inReplyTo: "<t1@sender.test>", references: "<t1@sender.test>" }));
		await deliver(mime({ subject: "Invoice 42" }));
	});

	it("creates, renames, recolours and deletes labels, refusing duplicate names", async () => {
		const travel = await create("Travel", "#1a73e8");
		expect(travel).toMatchObject({ name: "Travel", color: "#1a73e8", total: 0 });
		expect((await api(`${base}/labels`, send("POST", { name: "travel" }))).status).toBe(409);
		expect((await api(`${base}/labels`, send("POST", { name: "Bad", color: "red" }))).status).toBe(400);

		expect((await api(`${base}/labels/${travel.id}`, send("PATCH", { name: "Trips", color: null }))).status).toBe(200);
		expect((await labels())[0]).toMatchObject({ id: travel.id, name: "Trips", color: null });

		await create("Work");
		expect((await api(`${base}/labels/${travel.id}`, send("PATCH", { name: "work" }))).status).toBe(409);
		expect((await api(`${base}/labels/${travel.id}`, send("DELETE"))).status).toBe(204);
		expect((await labels()).map((l) => l.name)).toEqual(["Work"]);
		expect((await api(`${base}/labels/${travel.id}`, send("DELETE"))).status).toBe(404);
	});

	it("labels whole conversations, lists them in the label view and counts them", async () => {
		const travel = await create("Travel");
		const work = await create("Work");
		const { emails } = await list("inbox");
		const trip = emails.find((e) => e.subject.includes("Trip"))!;
		const invoice = emails.find((e) => e.subject.includes("Invoice"))!;

		const res = await api(`${base}/labels/apply`, send("POST", { ids: [trip.id], add: [travel.id, work.id] }));
		expect(((await res.json()) as { messages: number }).messages).toBe(2); // both messages of the conversation

		const after = (await list("inbox")).emails;
		expect(after.find((e) => e.id === trip.id)!.labels.sort()).toEqual([travel.id, work.id].sort());
		expect(after.find((e) => e.id === invoice.id)!.labels).toEqual([]);

		const view = await list(`label-${travel.id}`);
		expect(view.emails.map((e) => e.subject)).toEqual(["Re: Trip plans", "Trip plans"]);
		expect((await labels()).find((l) => l.id === travel.id)).toMatchObject({ total: 1, unread: 1 });

		// The open message knows its conversation's labels.
		const detail = (await (await api(`${base}/emails/${trip.id}`)).json()) as Row;
		expect(detail.labels.sort()).toEqual([travel.id, work.id].sort());

		await api(`${base}/labels/apply`, send("POST", { ids: [trip.id], remove: [work.id] }));
		expect((await list("inbox")).emails.find((e) => e.id === trip.id)!.labels).toEqual([travel.id]);

		// Moving to Trash takes it out of the label's view and counts.
		for (const e of view.emails) await api(`${base}/emails/${e.id}/move`, send("POST", { folderId: "trash" }));
		expect((await list(`label-${travel.id}`)).totalCount).toBe(0);
		expect((await labels()).find((l) => l.id === travel.id)!.total).toBe(0);
	});

	it("filters label arriving mail", async () => {
		const bills = await create("Bills");
		const res = await api(`${base}`, { method: "GET" });
		const mailbox = (await res.json()) as { settings?: Record<string, unknown> };
		await api(`${base}`, send("PUT", { settings: { ...(mailbox.settings ?? {}), filters: [{ id: "f1", subject: "invoice", actions: { label: bills.id } }] } }));
		await deliver(mime({ subject: "Invoice 43" }));
		const row = (await list("inbox")).emails.find((e) => e.subject === "Invoice 43")!;
		expect(row.labels).toEqual([bills.id]);
	});
});
