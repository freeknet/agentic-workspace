/**
 * Repeating events: the part of RFC 5545 RRULE that a person sets up by hand,
 * and that Google Calendar and Outlook exports mostly use.
 *
 *   FREQ=DAILY|WEEKLY|MONTHLY|YEARLY
 *   INTERVAL=n
 *   BYDAY=MO,WE,FR       (WEEKLY: which weekdays)
 *   BYDAY=2TU / -1FR     (MONTHLY: the nth weekday of the month, one entry)
 *   BYMONTHDAY=n         (MONTHLY/YEARLY: only when it equals the start's day)
 *   COUNT=n | UNTIL=...
 *
 * Anything else makes parseRule return null. Timed series repeat at the same
 * wall-clock time in the time zone doing the expanding (the browser's), so a
 * 9:00 meeting stays at 9:00 across a DST change. All-day series step in UTC
 * days, matching how all-day events are stored.
 */

import { DAY_MS } from "./dates";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export type Rule = {
	freq: Freq;
	interval: number;
	/** WEEKLY: weekdays, 0 = Sunday … 6 = Saturday. */
	byDay?: number[];
	/** MONTHLY: the nth (1–5, or -1 for last) `day` of the month. */
	nth?: { n: number; day: number };
	count?: number;
	/** Last allowed occurrence start (ms, inclusive). */
	until?: number;
};

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const FREQS = new Set<Freq>(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]);

/** 20240115 or 20240115T093000Z (or floating, read as UTC). */
function parseUntil(v: string): number | null {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(v);
	if (!m) return null;
	if (!m[4]) return Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59);
	return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

function fmtUntil(ms: number, allDay: boolean): string {
	const iso = new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
	return allDay ? iso.slice(0, 8) : iso;
}

/** Parse an RRULE value (with or without the "RRULE:" prefix); null if unsupported. */
export function parseRule(s: string | null | undefined, startDay?: number): Rule | null {
	if (!s) return null;
	const parts = new Map<string, string>();
	for (const p of s.replace(/^RRULE:/i, "").split(";")) {
		if (!p) continue;
		const [k, v] = p.split("=");
		if (!k || v === undefined) return null;
		parts.set(k.toUpperCase(), v.toUpperCase());
	}
	const freq = parts.get("FREQ") as Freq | undefined;
	if (!freq || !FREQS.has(freq)) return null;
	const rule: Rule = { freq, interval: 1 };
	for (const [k, v] of parts) {
		switch (k) {
			case "FREQ":
			case "WKST":
				break;
			case "INTERVAL": {
				const n = Number(v);
				if (!Number.isInteger(n) || n < 1 || n > 999) return null;
				rule.interval = n;
				break;
			}
			case "COUNT": {
				const n = Number(v);
				if (!Number.isInteger(n) || n < 1 || n > 5000) return null;
				rule.count = n;
				break;
			}
			case "UNTIL": {
				const t = parseUntil(v);
				if (t === null) return null;
				rule.until = t;
				break;
			}
			case "BYDAY": {
				const items = v.split(",");
				if (freq === "WEEKLY") {
					const days = items.map((d) => DAYS.indexOf(d));
					if (days.some((d) => d < 0)) return null;
					rule.byDay = [...new Set(days)].sort();
				} else if (freq === "MONTHLY" && items.length === 1) {
					const m = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(items[0]);
					const n = Number(m?.[1] ?? "");
					if (!m || !m[1] || !(n === -1 || (n >= 1 && n <= 5))) return null;
					rule.nth = { n, day: DAYS.indexOf(m[2]) };
				} else return null;
				break;
			}
			case "BYMONTHDAY":
				// Exports often spell out the start's own day; that's the default anyway.
				if ((freq !== "MONTHLY" && freq !== "YEARLY") || startDay === undefined || Number(v) !== startDay) return null;
				break;
			case "BYMONTH":
				// Same for YEARLY's own month, which the caller can't easily check; accept a single value.
				if (freq !== "YEARLY" || v.includes(",")) return null;
				break;
			default:
				return null;
		}
	}
	if (rule.count && rule.until) return null;
	return rule;
}

export function formatRule(rule: Rule, allDay: boolean): string {
	const out = [`FREQ=${rule.freq}`];
	if (rule.interval > 1) out.push(`INTERVAL=${rule.interval}`);
	if (rule.byDay?.length) out.push(`BYDAY=${rule.byDay.map((d) => DAYS[d]).join(",")}`);
	if (rule.nth) out.push(`BYDAY=${rule.nth.n}${DAYS[rule.nth.day]}`);
	if (rule.count) out.push(`COUNT=${rule.count}`);
	else if (rule.until !== undefined) out.push(`UNTIL=${fmtUntil(rule.until, allDay)}`);
	return out.join(";");
}

type Parts = { y: number; m: number; d: number; h: number; mi: number; s: number; ms: number; dow: number };

function clock(utc: boolean) {
	return {
		parts(t: number): Parts {
			const x = new Date(t);
			return utc
				? { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), h: x.getUTCHours(), mi: x.getUTCMinutes(), s: x.getUTCSeconds(), ms: x.getUTCMilliseconds(), dow: x.getUTCDay() }
				: { y: x.getFullYear(), m: x.getMonth(), d: x.getDate(), h: x.getHours(), mi: x.getMinutes(), s: x.getSeconds(), ms: x.getMilliseconds(), dow: x.getDay() };
		},
		make(y: number, m: number, d: number, p: Parts): number {
			return utc ? Date.UTC(y, m, d, p.h, p.mi, p.s, p.ms) : new Date(y, m, d, p.h, p.mi, p.s, p.ms).getTime();
		},
		daysIn(y: number, m: number): number {
			return utc ? new Date(Date.UTC(y, m + 1, 0)).getUTCDate() : new Date(y, m + 1, 0).getDate();
		},
		dowOf(y: number, m: number, d: number): number {
			return utc ? new Date(Date.UTC(y, m, d)).getUTCDay() : new Date(y, m, d).getDay();
		},
	};
}

/** Candidate starts of a series in order, from its first occurrence. */
function* candidates(rule: Rule, start: number, utc: boolean): Generator<number> {
	const c = clock(utc);
	const p = c.parts(start);
	const step = rule.interval;
	switch (rule.freq) {
		case "DAILY":
			for (let i = 0; ; i++) yield c.make(p.y, p.m, p.d + i * step, p);
		case "WEEKLY": {
			const days = rule.byDay?.length ? rule.byDay : [p.dow];
			// Weeks start on Monday (RFC 5545's default WKST).
			const order = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
			const monday = p.d - ((p.dow + 6) % 7);
			for (let w = 0; ; w++) {
				for (const day of order) {
					const t = c.make(p.y, p.m, monday + w * 7 * step + ((day + 6) % 7), p);
					if (t >= start) yield t;
				}
			}
		}
		case "MONTHLY":
			for (let k = 0; ; k++) {
				const total = p.m + k * step;
				const y = p.y + Math.floor(total / 12);
				const m = ((total % 12) + 12) % 12;
				const dim = c.daysIn(y, m);
				let d: number;
				if (rule.nth) {
					const first = c.dowOf(y, m, 1);
					const firstMatch = 1 + ((rule.nth.day - first + 7) % 7);
					if (rule.nth.n > 0) d = firstMatch + (rule.nth.n - 1) * 7;
					else d = firstMatch + Math.floor((dim - firstMatch) / 7) * 7;
					if (d > dim) continue;
				} else {
					if (p.d > dim) continue;
					d = p.d;
				}
				const t = c.make(y, m, d, p);
				if (t >= start) yield t;
			}
		case "YEARLY":
			for (let k = 0; ; k++) {
				const y = p.y + k * step;
				if (p.d > c.daysIn(y, p.m)) continue;
				yield c.make(y, p.m, p.d, p);
			}
	}
}

export type SeriesLike = { start: number; end: number; all_day: number; rrule: string | null; exdates?: number[] };

export type Occurrence = { start: number; end: number; /** The occurrence's original start: its id within the series. */ key: number };

/** Safety valve: a daily series from long ago still expands, but nothing runs away. */
const MAX_STEPS = 50_000;

/** Occurrences of an event that overlap [from, to). */
export function expand(ev: SeriesLike, from: number, to: number): Occurrence[] {
	const dur = Math.max(0, ev.end - ev.start);
	const overlaps = (s: number) => s < to && (s + dur > from || (dur === 0 && s >= from));
	const rule = parseRule(ev.rrule);
	if (!rule) return overlaps(ev.start) ? [{ start: ev.start, end: ev.end, key: ev.start }] : [];
	const ex = new Set(ev.exdates ?? []);
	const out: Occurrence[] = [];
	let produced = 0;
	let steps = 0;
	for (const t of candidates(rule, ev.start, !!ev.all_day)) {
		if (++steps > MAX_STEPS) break;
		if (rule.until !== undefined && t > rule.until) break;
		if (rule.count && produced >= rule.count) break;
		if (t >= to) break;
		produced++;
		if (!ex.has(t) && overlaps(t)) out.push({ start: t, end: t + dur, key: t });
	}
	return out;
}

/**
 * When the series' last occurrence ends, or null if it never stops. Used by
 * the Worker to find events that might touch a date range; it runs in UTC, so
 * callers allow a day of slack for wall-clock stepping.
 */
export function seriesEnd(ev: SeriesLike): number | null {
	const rule = parseRule(ev.rrule);
	if (!rule) return ev.end;
	const dur = Math.max(0, ev.end - ev.start);
	if (rule.until !== undefined) return rule.until + dur + DAY_MS;
	if (!rule.count) return null;
	let last = ev.start;
	let n = 0;
	for (const t of candidates(rule, ev.start, !!ev.all_day)) {
		last = t;
		if (++n >= rule.count) break;
	}
	return last + dur + DAY_MS;
}

/**
 * The rule cut so the series stops before `occurrenceStart` ("this and
 * following" edits split the series there). Returns null when nothing would
 * be left, i.e. the cut is at the first occurrence.
 */
export function endBefore(rrule: string, seriesStart: number, occurrenceStart: number, allDay: boolean): string | null {
	const rule = parseRule(rrule);
	if (!rule || occurrenceStart <= seriesStart) return null;
	const { count: _c, ...rest } = rule;
	return formatRule({ ...rest, until: occurrenceStart - (allDay ? DAY_MS : 1000) }, allDay);
}

export const WEEKDAY_CODES = DAYS;
