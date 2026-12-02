import { describe, expect, it } from "vitest";
import { snoozeOptions, toLocalInput } from "../app/lib/snooze";
import { unsubscribeTarget } from "../app/lib/unsubscribe";

const ids = (d: Date) => snoozeOptions(d).map((o) => o.id);

describe("snoozeOptions", () => {
	it("offers later today, tomorrow, weekend and next week on a weekday morning", () => {
		const tue = new Date(2026, 11, 1, 9, 30); // Tuesday
		const opts = snoozeOptions(tue);
		expect(opts.map((o) => o.id)).toEqual(["later", "tomorrow", "weekend", "nextweek"]);
		expect(opts[0].at).toEqual(new Date(2026, 11, 1, 18));
		expect(opts[1].at).toEqual(new Date(2026, 11, 2, 8));
		expect(opts[2].at).toEqual(new Date(2026, 11, 5, 8)); // Saturday
		expect(opts[3].at).toEqual(new Date(2026, 11, 7, 8)); // Monday
	});
	it("drops later today in the evening", () => {
		expect(ids(new Date(2026, 11, 1, 19))).not.toContain("later");
	});
	it("skips this weekend on Friday and at the weekend", () => {
		expect(ids(new Date(2026, 11, 4, 9))).not.toContain("weekend");
		expect(ids(new Date(2026, 11, 5, 9))).not.toContain("weekend");
	});
	it("next week from Sunday is the next day, from Monday a week on", () => {
		const sun = snoozeOptions(new Date(2026, 11, 6, 9)).find((o) => o.id === "nextweek")!;
		expect(sun.at).toEqual(new Date(2026, 11, 7, 8));
		const mon = snoozeOptions(new Date(2026, 11, 7, 9)).find((o) => o.id === "nextweek")!;
		expect(mon.at).toEqual(new Date(2026, 11, 14, 8));
	});
	it("formats datetime-local values", () => {
		expect(toLocalInput(new Date(2026, 0, 2, 3, 4))).toBe("2026-01-02T03:04");
	});
});

describe("unsubscribeTarget", () => {
	const raw = (v: string) => JSON.stringify([{ key: "list-unsubscribe", value: v }]);
	it("prefers the https link", () => {
		expect(unsubscribeTarget(raw("<mailto:u@list.example?subject=stop>, <https://list.example/u?id=1>"))).toEqual({ kind: "url", href: "https://list.example/u?id=1" });
	});
	it("falls back to mailto with its subject", () => {
		expect(unsubscribeTarget(raw("<mailto:u@list.example?subject=stop>"))).toEqual({ kind: "mailto", to: "u@list.example", subject: "stop", body: "" });
	});
	it("ignores http and javascript links", () => {
		expect(unsubscribeTarget(raw("<http://x.example/u>, <javascript:alert(1)>"))).toBeNull();
	});
	it("reads object-shaped headers and handles junk", () => {
		expect(unsubscribeTarget(JSON.stringify({ "List-Unsubscribe": "<https://a.example/>" }))?.kind).toBe("url");
		expect(unsubscribeTarget("not json")).toBeNull();
		expect(unsubscribeTarget(null)).toBeNull();
	});
});
