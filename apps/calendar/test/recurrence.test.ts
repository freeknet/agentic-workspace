import { describe, expect, it } from "vitest";
import { DAY_MS, foldText, zonedToUtc } from "../shared/dates";
import { vtimezone } from "../shared/ics";
import { endBefore, expand, formatRule, parseRule, ruleFrom, seriesEnd } from "../shared/recurrence";

const H = 3_600_000;
const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const allDay = (start: number, rrule: string | null, exdates: number[] = []) => ({ start, end: start + DAY_MS, all_day: 1, rrule, exdates });
const keys = (occ: { start: number }[]) => occ.map((o) => new Date(o.start).toISOString().slice(0, 10));

describe("parseRule", () => {
	it("reads the supported subset and writes it back", () => {
		expect(parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE")).toEqual({ freq: "WEEKLY", interval: 2, byDay: [1, 3] });
		expect(parseRule("RRULE:FREQ=MONTHLY;BYDAY=-1FR")).toEqual({ freq: "MONTHLY", interval: 1, nth: { n: -1, day: 5 } });
		expect(formatRule({ freq: "DAILY", interval: 1, count: 5 }, false)).toBe("FREQ=DAILY;COUNT=5");
		expect(formatRule({ freq: "DAILY", interval: 3, until: day(2027, 1, 2) }, true)).toBe("FREQ=DAILY;INTERVAL=3;UNTIL=20270102");
	});

	it("refuses what it can't follow", () => {
		expect(parseRule("FREQ=HOURLY")).toBeNull();
		expect(parseRule("FREQ=MONTHLY;BYDAY=MO,TU")).toBeNull();
		expect(parseRule("FREQ=DAILY;BYSETPOS=1")).toBeNull();
		expect(parseRule("FREQ=DAILY;COUNT=2;UNTIL=20270101")).toBeNull();
		expect(parseRule("")).toBeNull();
	});
});

describe("expand", () => {
	it("returns a one-off event only when it overlaps", () => {
		const ev = { start: day(2027, 1, 5) + 9 * H, end: day(2027, 1, 5) + 10 * H, all_day: 0, rrule: null };
		expect(expand(ev, day(2027, 1, 1), day(2027, 1, 8))).toHaveLength(1);
		expect(expand(ev, day(2027, 1, 6), day(2027, 1, 8))).toHaveLength(0);
	});

	it("repeats daily with COUNT and skips removed occurrences", () => {
		const ev = allDay(day(2027, 1, 1), "FREQ=DAILY;COUNT=5", [day(2027, 1, 3)]);
		expect(keys(expand(ev, day(2026, 12, 1), day(2027, 2, 1)))).toEqual(["2027-01-01", "2027-01-02", "2027-01-04", "2027-01-05"]);
	});

	it("repeats weekly on chosen days, every other week", () => {
		// Fri 2027-01-01.
		const ev = allDay(day(2027, 1, 1), "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR");
		expect(keys(expand(ev, day(2027, 1, 1), day(2027, 1, 30)))).toEqual(["2027-01-01", "2027-01-11", "2027-01-15", "2027-01-25", "2027-01-29"]);
	});

	it("repeats monthly on the day, skipping short months", () => {
		const ev = allDay(day(2027, 1, 31), "FREQ=MONTHLY;COUNT=4");
		expect(keys(expand(ev, day(2027, 1, 1), day(2028, 1, 1)))).toEqual(["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"]);
	});

	it("repeats monthly on the nth or last weekday", () => {
		const second = allDay(day(2027, 1, 12), "FREQ=MONTHLY;BYDAY=2TU;COUNT=3");
		expect(keys(expand(second, day(2027, 1, 1), day(2028, 1, 1)))).toEqual(["2027-01-12", "2027-02-09", "2027-03-09"]);
		const last = allDay(day(2027, 1, 29), "FREQ=MONTHLY;BYDAY=-1FR;COUNT=3");
		expect(keys(expand(last, day(2027, 1, 1), day(2028, 1, 1)))).toEqual(["2027-01-29", "2027-02-26", "2027-03-26"]);
	});

	it("repeats yearly and stops at UNTIL", () => {
		const ev = allDay(day(2024, 2, 29), "FREQ=YEARLY;UNTIL=20320301");
		expect(keys(expand(ev, day(2024, 1, 1), day(2035, 1, 1)))).toEqual(["2024-02-29", "2028-02-29", "2032-02-29"]);
	});

	it("keeps COUNT across a range that starts later", () => {
		const ev = allDay(day(2027, 1, 1), "FREQ=DAILY;COUNT=3");
		expect(keys(expand(ev, day(2027, 1, 3), day(2027, 2, 1)))).toEqual(["2027-01-03"]);
	});
});

describe("series helpers", () => {
	it("finds where a series ends", () => {
		expect(seriesEnd(allDay(day(2027, 1, 1), "FREQ=DAILY"))).toBeNull();
		expect(seriesEnd(allDay(day(2027, 1, 1), "FREQ=DAILY;COUNT=3"))).toBe(day(2027, 1, 3) + 2 * DAY_MS);
		expect(seriesEnd(allDay(day(2027, 1, 1), null))).toBe(day(2027, 1, 2));
	});

	it("cuts a series before an occurrence", () => {
		const cut = endBefore("FREQ=DAILY;COUNT=10", day(2027, 1, 1), day(2027, 1, 4), true);
		expect(cut).toBe("FREQ=DAILY;UNTIL=20270103");
		expect(keys(expand(allDay(day(2027, 1, 1), cut), day(2027, 1, 1), day(2027, 2, 1)))).toEqual(["2027-01-01", "2027-01-02", "2027-01-03"]);
		expect(endBefore("FREQ=DAILY", day(2027, 1, 1), day(2027, 1, 1), true)).toBeNull();
	});
});

describe("zonedToUtc", () => {
	it("converts wall-clock times in a zone, across DST", () => {
		expect(zonedToUtc(2027, 1, 15, 9, 0, 0, "America/Chicago")).toBe(Date.UTC(2027, 0, 15, 15));
		expect(zonedToUtc(2027, 7, 15, 9, 0, 0, "America/Chicago")).toBe(Date.UTC(2027, 6, 15, 14));
		expect(zonedToUtc(2027, 7, 15, 9, 0, 0, "Not/AZone")).toBe(Date.UTC(2027, 6, 15, 9));
	});
});

describe("review fixes", () => {
	it("bounds a COUNT series for browsers whose clock shows another day", () => {
		// Jan 31 20:00 in Los Angeles is Feb 1 in UTC: stepped on day 31 the series runs into September.
		const ev = { start: Date.UTC(2024, 1, 1, 4), end: Date.UTC(2024, 1, 1, 5), all_day: 0, rrule: "FREQ=MONTHLY;COUNT=12" };
		expect(seriesEnd(ev)).toBeGreaterThanOrEqual(Date.UTC(2025, 7, 31));
	});

	it("gives the new half of a split COUNT series only what was left", () => {
		const start = day(2027, 1, 1) + 9 * H;
		expect(ruleFrom("FREQ=DAILY;COUNT=10", start, start + 3 * DAY_MS, false)).toBe("FREQ=DAILY;COUNT=7");
		expect(ruleFrom("FREQ=WEEKLY;BYDAY=MO", start, start + 7 * DAY_MS, false)).toBe("FREQ=WEEKLY;BYDAY=MO");
	});

	it("uses WKST to pair days in every-other-week rules", () => {
		// Sunday Jan 3 2027 with WKST=SU: Sun and Mon of the same week, then two weeks on.
		const ev = { start: day(2027, 1, 3) + 9 * H, end: day(2027, 1, 3) + 10 * H, all_day: 0, rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU" };
		expect(keys(expand(ev, day(2027, 1, 1), day(2027, 1, 25)))).toEqual(["2027-01-03", "2027-01-04", "2027-01-17", "2027-01-18"]);
		expect(formatRule(parseRule(ev.rrule) as NonNullable<ReturnType<typeof parseRule>>, false)).toContain("WKST=SU");
	});

	it("checks BYMONTH against the start's month when it is known", () => {
		expect(parseRule("FREQ=YEARLY;BYMONTH=3", undefined, 1)).toBeNull();
		expect(parseRule("FREQ=YEARLY;BYMONTH=3", undefined, 3)).not.toBeNull();
	});

	it("reads a time skipped by DST with the offset from before", () => {
		// 2:30 on Mar 14 2027 doesn't exist in New York; RFC 5545 makes it 3:30 EDT.
		expect(zonedToUtc(2027, 3, 14, 2, 30, 0, "America/New_York")).toBe(Date.UTC(2027, 2, 14, 7, 30));
		// 1:30 on Nov 7 2027 happens twice; the first (EDT) wins.
		expect(zonedToUtc(2027, 11, 7, 1, 30, 0, "America/New_York")).toBe(Date.UTC(2027, 10, 7, 5, 30));
	});
});

describe("own time zones", () => {
	const at = (tz: string) => ({ end: 0, all_day: 0, tz });
	it("repeats a timed series at its wall time in its own zone, across DST", () => {
		const start = Date.UTC(2027, 2, 22, 8); // Monday 09:00 in Berlin
		const ev = { ...at("Europe/Berlin"), start, end: start + H, rrule: "FREQ=WEEKLY;COUNT=3" };
		expect(expand(ev, day(2027, 3, 1), day(2027, 5, 1)).map((o) => o.start)).toEqual([start, Date.UTC(2027, 2, 29, 7), Date.UTC(2027, 3, 5, 7)]);
		// A monthly series on the 31st in Los Angeles stays on the 31st there.
		const la31 = zonedToUtc(2027, 1, 31, 22, 0, 0, "America/Los_Angeles");
		const monthly = expand({ ...at("America/Los_Angeles"), start: la31, end: la31 + H, rrule: "FREQ=MONTHLY;COUNT=3" }, day(2027, 1, 1), day(2027, 6, 2));
		expect(monthly.map((o) => o.start)).toEqual([la31, zonedToUtc(2027, 3, 31, 22, 0, 0, "America/Los_Angeles"), zonedToUtc(2027, 5, 31, 22, 0, 0, "America/Los_Angeles")]);
		expect(ruleFrom("FREQ=MONTHLY;COUNT=3", la31, zonedToUtc(2027, 3, 31, 22, 0, 0, "America/Los_Angeles"), false, "America/Los_Angeles")).toBe("FREQ=MONTHLY;COUNT=2");
	});

	it("jumps ahead in long series instead of stepping from the start", () => {
		const start = Date.UTC(1901, 0, 1, 9);
		const occ = expand({ start, end: start + H, all_day: 0, rrule: "FREQ=DAILY", tz: "UTC" }, day(2150, 6, 1), day(2150, 6, 8));
		expect(occ.map((o) => o.start)).toEqual(Array.from({ length: 7 }, (_, i) => Date.UTC(2150, 5, 1 + i, 9)));
		const weekly = expand(allDay(day(1901, 1, 7), "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH"), day(2150, 6, 1), day(2150, 7, 1));
		const plain = expand(allDay(day(1901, 1, 7), "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=21500701"), day(2150, 6, 1), day(2150, 7, 1));
		expect(keys(weekly)).toEqual(keys(plain));
		expect(weekly.length).toBeGreaterThan(3);
	});

	it("bounds long counts cheaply", () => {
		const start = day(2027, 1, 1);
		const end = seriesEnd(allDay(start, "FREQ=DAILY;COUNT=5000")) as number;
		expect(end).toBeGreaterThanOrEqual(day(2027, 1, 1) + 5000 * DAY_MS);
		expect(seriesEnd(allDay(day(2028, 2, 29), "FREQ=YEARLY;COUNT=500"))).toBeNull();
	});

	it("rejects rule text with spaces or line breaks", () => {
		expect(parseRule("FREQ=DAILY;INTERVAL= 2")).toBeNull();
		expect(parseRule("FREQ=DAILY;INTERVAL=2\r\nATTENDEE:x")).toBeNull();
		expect(parseRule("FREQ=DAILY=1")).toBeNull();
	});

	it("folds text for search and writes VTIMEZONE observances", () => {
		expect(foldText("Ärger im BÜRO, Café")).toBe("arger im buro, cafe");
		const vt = vtimezone("Europe/Berlin", 2027, 2027).join("\n");
		expect(vt).toContain("BEGIN:DAYLIGHT\nDTSTART:20270328T020000\nTZOFFSETFROM:+0100\nTZOFFSETTO:+0200");
		expect(vt).toContain("BEGIN:STANDARD\nDTSTART:20271031T030000\nTZOFFSETFROM:+0200\nTZOFFSETTO:+0100");
		expect(vtimezone("Asia/Tokyo", 2027, 2028).filter((l) => l.startsWith("BEGIN:"))).toEqual(["BEGIN:VTIMEZONE", "BEGIN:STANDARD"]);
	});
});

describe("second review fixes", () => {
	it("bounds long monthly counts that start late in the month on the event's clock", () => {
		const start = Date.UTC(2021, 8, 1, 2); // Aug 31 16:00 in Honolulu
		const ev = { start, end: start + H, all_day: 0, rrule: "FREQ=MONTHLY;COUNT=153", tz: "Pacific/Honolulu" };
		const last = expand(ev, day(2043, 1, 1), day(2044, 1, 1)).at(-1);
		expect(last).toBeDefined();
		const end = seriesEnd(ev);
		expect(end === null || end > (last as { end: number }).end).toBe(true);
	});

	it("never yields an occurrence before a start in the repeated fall-back hour", () => {
		const start = Date.UTC(2026, 10, 1, 6, 30); // the second 01:30 in New York
		const occ = expand({ start, end: start + H, all_day: 0, rrule: "FREQ=DAILY;COUNT=3", tz: "America/New_York" }, day(2026, 10, 30), day(2026, 11, 10));
		expect(occ[0].start).toBe(start);
		expect(occ.every((o) => o.start >= start)).toBe(true);
	});

	it("only takes zone names, not offsets that would break a TZID line", async () => {
		const { isTimeZone } = await import("../shared/dates");
		expect(isTimeZone("+05:00")).toBe(false);
		expect(isTimeZone("Europe/Berlin")).toBe(true);
		expect(isTimeZone("Etc/GMT+5")).toBe(true);
	});

	it("keeps a series written in UTC on UTC", async () => {
		const { parseIcs } = await import("../shared/ics");
		const r = parseIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:u", "DTSTART:20260105T090000Z", "RRULE:FREQ=WEEKLY", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), "America/New_York");
		expect(r.events[0].tz).toBe("UTC");
	});
});
