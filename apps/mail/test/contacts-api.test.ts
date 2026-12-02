import { beforeEach, describe, expect, it } from "vitest";
import { MAILBOX, api, createMailbox, deliver, mime } from "./helpers";

const base = `/api/v1/mailboxes/${encodeURIComponent(MAILBOX)}`;
const send = (method: string, body?: unknown): RequestInit => ({
	method,
	headers: { "Content-Type": "application/json" },
	body: body === undefined ? undefined : JSON.stringify(body),
});
type Contact = { address: string; name: string | null; phone: string | null; company: string | null; starred: boolean; saved: boolean; count: number; groups: string[] };
type Group = { id: string; name: string; members: string[] };
const contacts = async () => (await (await api(`${base}/contacts`)).json()) as Contact[];
const groups = async () => (await (await api(`${base}/contact-groups`)).json()) as Group[];

describe("Contacts", () => {
	beforeEach(async () => {
		await createMailbox();
		await deliver(mime({ subject: "Hello", from: "Dana Reyes <dana@sender.test>" } as Parameters<typeof mime>[0]));
	});

	it("merges saved details with people you've emailed, and adds saved-only people", async () => {
		const before = await contacts();
		const dana = before.find((c) => c.address.startsWith("dana") || c.count > 0)!;
		expect(dana.saved).toBe(false);

		expect((await api(`${base}/contacts/${encodeURIComponent(dana.address)}`, send("PUT", { name: "Dana Reyes", company: "Acme", starred: true }))).status).toBe(200);
		expect((await api(`${base}/contacts/${encodeURIComponent("Sam@Example.test")}`, send("PUT", { name: "Sam Lee", phone: "555-0100" }))).status).toBe(200);
		expect((await api(`${base}/contacts/not-an-address`, send("PUT", { name: "x" }))).status).toBe(400);

		const after = await contacts();
		expect(after.find((c) => c.address === dana.address)).toMatchObject({ name: "Dana Reyes", company: "Acme", starred: true, saved: true });
		expect(after.find((c) => c.address === "sam@example.test")).toMatchObject({ name: "Sam Lee", phone: "555-0100", count: 0, saved: true });

		// A partial update keeps the other fields; "" clears one.
		await api(`${base}/contacts/sam%40example.test`, send("PUT", { phone: "" }));
		expect((await contacts()).find((c) => c.address === "sam@example.test")).toMatchObject({ name: "Sam Lee", phone: null });

		expect((await api(`${base}/contacts/sam%40example.test`, send("DELETE"))).status).toBe(204);
		expect((await contacts()).some((c) => c.address === "sam@example.test")).toBe(false);
	});

	it("imports many at once", async () => {
		const res = await api(`${base}/contacts/import`, send("POST", [
			{ email: "a@example.test", name: "A" },
			{ email: "B@example.test", name: "B", company: "Beta" },
		]));
		expect(((await res.json()) as { count: number }).count).toBe(2);
		const all = await contacts();
		expect(all.find((c) => c.address === "b@example.test")).toMatchObject({ name: "B", company: "Beta" });
	});

	it("keeps groups of people", async () => {
		const res = await api(`${base}/contact-groups`, send("POST", { name: "Team", members: ["a@example.test", "B@example.test"] }));
		expect(res.status).toBe(201);
		const team = (await res.json()) as Group;
		expect((await api(`${base}/contact-groups`, send("POST", { name: "team" }))).status).toBe(409);

		await api(`${base}/contact-groups/${team.id}`, send("PATCH", { name: "Core team", add: ["c@example.test"], remove: ["a@example.test"] }));
		expect((await groups())[0]).toMatchObject({ name: "Core team", members: ["b@example.test", "c@example.test"] });

		expect((await api(`${base}/contact-groups/${team.id}`, send("DELETE"))).status).toBe(204);
		expect(await groups()).toEqual([]);
	});
});
