import { describe, expect, it } from "vitest";
import { applyFilters, describeFilter, type MailFilter, matchesFilter } from "../shared/filters";

const msg = {
	sender: "Shop News <news@shop.test>",
	recipient: "me@example.com",
	cc: "team@example.com",
	subject: "Your weekly DEALS",
	text: "Big savings on shoes and hats this week",
	hasAttachment: false,
};
const f = (over: Partial<MailFilter>): MailFilter => ({ id: "f", actions: {}, ...over });

describe("matchesFilter", () => {
	it("matches each criterion case-insensitively", () => {
		expect(matchesFilter(f({ from: "SHOP.test" }), msg)).toBe(true);
		expect(matchesFilter(f({ from: "other.test" }), msg)).toBe(false);
		expect(matchesFilter(f({ to: "team@" }), msg)).toBe(true);
		expect(matchesFilter(f({ subject: "weekly deals" }), msg)).toBe(true);
		expect(matchesFilter(f({ hasWords: "shoes HATS" }), msg)).toBe(true);
		expect(matchesFilter(f({ hasWords: "shoes socks" }), msg)).toBe(false);
		expect(matchesFilter(f({ hasAttachment: true }), msg)).toBe(false);
	});
	it("needs every filled criterion, and at least one", () => {
		expect(matchesFilter(f({ from: "shop", subject: "invoice" }), msg)).toBe(false);
		expect(matchesFilter(f({ from: "  " }), msg)).toBe(false);
		expect(matchesFilter(f({}), msg)).toBe(false);
	});
});

describe("applyFilters", () => {
	it("combines actions: trash wins, then a folder, then skip inbox", () => {
		expect(applyFilters([f({ from: "shop", actions: { archive: true, star: true } })], msg)).toMatchObject({ folder: "archive", starred: true, read: false });
		expect(applyFilters([f({ from: "shop", actions: { archive: true } }), f({ id: "g", subject: "deals", actions: { moveTo: "promo", markRead: true } })], msg)).toMatchObject({ folder: "promo", read: true, matched: ["f", "g"] });
		expect(applyFilters([f({ from: "shop", actions: { moveTo: "promo" } }), f({ id: "t", from: "news", actions: { trash: true } })], msg).folder).toBe("trash");
	});
	it("ignores a folder that no longer exists", () => {
		expect(applyFilters([f({ from: "shop", actions: { moveTo: "gone" } })], msg, () => false).folder).toBe("inbox");
	});
	it("leaves unmatched mail in the inbox", () => {
		expect(applyFilters([f({ from: "nobody", actions: { trash: true } })], msg)).toEqual({ folder: "inbox", read: false, starred: false, labels: [], matched: [] });
		expect(applyFilters(undefined, msg).folder).toBe("inbox");
	});
});

describe("describeFilter", () => {
	it("reads like Gmail", () => {
		expect(describeFilter(f({ from: "shop", hasAttachment: true, actions: { archive: true, star: true } }))).toEqual({ criteria: "From: shop · Has attachment", actions: "Skip the inbox, Star it" });
	});
});
