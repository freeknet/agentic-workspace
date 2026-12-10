import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { MailAdmin } from "../workers/admin";
import { mutateSettings } from "../workers/lib/mailbox-access";
import type { Env } from "../workers/types";

const e = env as unknown as Env;
const key = (id: string) => `mailboxes/${id}.json`;

describe("mutateSettings: compare-and-swap", () => {
	it("writes once and merges onto the current value when there is no race", async () => {
		const id = "cas-plain@x.test";
		await e.BUCKET.put(key(id), JSON.stringify({ fromName: "orig", access: { members: ["a@x.test"] } }));

		let calls = 0;
		const written = await mutateSettings(e, id, (current) => {
			calls++;
			return { ...(current ?? {}), fromName: "mine" };
		});
		expect(calls).toBe(1);
		expect(written).toMatchObject({ fromName: "mine", access: { members: ["a@x.test"] } });
		expect(await (await e.BUCKET.get(key(id)))!.json()).toMatchObject({ fromName: "mine" });
	});

	it("retries on a lost race (ETag mismatch) and re-reads before writing", async () => {
		const id = "cas-retry@x.test";
		await e.BUCKET.put(key(id), JSON.stringify({ fromName: "v0", access: { members: ["keep@x.test"] } }));

		// Make the first conditional put miss, as if another writer bumped the
		// ETag between our get and put; the second put goes through. Each retry
		// re-reads, so the final write is layered on fresh settings, not stale.
		const realPut = e.BUCKET.put.bind(e.BUCKET);
		let puts = 0;
		const seen: unknown[] = [];
		(e.BUCKET as { put: typeof e.BUCKET.put }).put = (async (k: string, v: string, opts?: unknown) => {
			if (k === key(id)) {
				puts++;
				if (puts === 1) return null; // conditional put failed -> retry
			}
			return realPut(k, v, opts as never);
		}) as typeof e.BUCKET.put;

		try {
			let calls = 0;
			const written = await mutateSettings(e, id, (current) => {
				calls++;
				seen.push(current);
				return { ...(current ?? {}), fromName: "web-save" };
			});
			expect(calls).toBe(2); // read, miss, re-read, write
			expect(puts).toBe(2);
			expect(written).toMatchObject({ fromName: "web-save", access: { members: ["keep@x.test"] } });
		} finally {
			(e.BUCKET as { put: typeof e.BUCKET.put }).put = realPut;
		}
	});

	it("throws [409] when the race is lost on every attempt", async () => {
		const id = "cas-exhaust@x.test";
		await e.BUCKET.put(key(id), JSON.stringify({ fromName: "v0" }));
		const realPut = e.BUCKET.put.bind(e.BUCKET);
		(e.BUCKET as { put: typeof e.BUCKET.put }).put = (async (k: string, v: string, opts?: unknown) =>
			k === key(id) ? null : realPut(k, v, opts as never)) as typeof e.BUCKET.put;
		try {
			await expect(mutateSettings(e, id, (current) => ({ ...(current ?? {}), fromName: "x" }), 3)).rejects.toThrow(/\[409\]/);
		} finally {
			(e.BUCKET as { put: typeof e.BUCKET.put }).put = realPut;
		}
	});

	it("aborts (returns null) when the mutate function returns null, leaving the object untouched", async () => {
		const id = "cas-abort@x.test";
		await e.BUCKET.put(key(id), JSON.stringify({ fromName: "x" }));
		const out = await mutateSettings(e, id, () => null);
		expect(out).toBeNull();
		expect(await (await e.BUCKET.get(key(id)))!.json()).toMatchObject({ fromName: "x" });
	});

	it("returns null when the mailbox does not exist", async () => {
		const out = await mutateSettings(e, "nope@x.test", (current) => ({ ...(current ?? {}), fromName: "y" }));
		expect(out).toBeNull();
	});
});

describe("MailAdmin.removeDevice", () => {
	it("throws 404 for a mailbox that does not exist, without spinning up a DO", async () => {
		const ctx = createExecutionContext();
		const admin = new MailAdmin(ctx, e);
		await expect(admin.removeDevice("ghost@x.test", "https://push.example/endpoint")).rejects.toThrow(/\[404\]/);
	});
});
