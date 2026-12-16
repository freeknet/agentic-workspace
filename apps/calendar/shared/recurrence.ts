/**
 * Repeating events: the part of RFC 5545 RRULE that a person sets up by hand,
 * and that Google Calendar and Outlook exports mostly use.
 *
 *   FREQ=DAILY|WEEKLY|MONTHLY|YEARLY
 *   INTERVAL=n
 *   BYDAY=MO,WE,FR       (WEEKLY: which weekdays)
 *   BYDAY=2TU / -1FR     (MONTHLY: the nth weekday of the month, one entry)
 *   BYMONTHDAY=n         (MONTHLY/YEARLY: only when it equals the start's day)
 *   BYMONTH=n            (YEARLY: only when it equals the start's month)
 *   WKST=SU|MO|...       (which day starts a week, for WEEKLY with INTERVAL > 1)
 *   COUNT=n | UNTIL=...
 *
 * Anything else makes parseRule return null. Timed series repeat at the same
 * wall-clock time in their own time zone (the event's `tz`, or the browser's
 * when it has none), so a 9:00 meeting stays at 9:00 across a DST change.
 * All-day series step in UTC days, matching how all-day events are stored.
 */

import { DAY_MS, wallTime, zonedToUtc } from "./dates";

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
	/** First day of the week, 0 = Sunday … 6 = Saturday (default Monday). */
	wkst?: number;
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
export function parseRule(s: string | null | undefined, startDay?: number, startMonth?: number): Rule | null {
	if (!s) return null;
	const parts = new Map<string, string>();
	for (const p of s.replace(/^RRULE:/i, "").split(";")) {
		if (!p) continue;
		const [k, v, extra] = p.split("=");
		// Only the characters a rule can use: no spaces or line breaks to smuggle into an export.
		if (!k || v === undefined || extra !== undefined || !/^[A-Za-z]+$/.test(k) || !/^[A-Za-z0-9,+-]+$/.test(v)) return null;
		parts.set(k.toUpperCase(), v.toUpperCase());
	}
	const freq = parts.get("FREQ") as Freq | undefined;
	if (!freq || !FREQS.has(freq)) return null;
	const rule: Rule = { freq, interval: 1 };
	for (const [k, v] of parts) {
		switch (k) {
			case "FREQ":
				break;
			case "WKST": {
				const d = DAYS.indexOf(v);
				if (d < 0) return null;
				if (d !== 1) rule.wkst = d;
				break;
			}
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
				// Same for YEARLY's own month (1–12). Unchecked when the caller doesn't know it.
				if (freq !== "YEARLY" || !/^\d{1,2}$/.test(v) || (startMonth !== undefined && Number(v) !== startMonth)) return null;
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
	if (rule.wkst !== undefined && rule.wkst !== 1 && rule.freq === "WEEKLY" && rule.interval > 1) out.push(`WKST=${DAYS[rule.wkst]}`);
	if (rule.count) out.push(`COUNT=${rule.count}`);
	else if (rule.until !== undefined) out.push(`UNTIL=${fmtUntil(rule.until, allDay)}`);
	return out.join(";");
}

type Parts = { y: number; m: number; d: number; h: number; mi: number; s: number; ms: number; dow: number };

/**
 * Which clock a series steps on: "utc" (all-day series), "local" (the
 * browser's zone) or an IANA zone name (the event's own).
 */
export type Zone = "utc" | "local" | (string & {});

function clock(zone: Zone) {
	const utc = zone === "utc";
	const local = zone === "local";
	return {
		parts(t: number): Parts {
			const x = new Date(t);
			if (utc) return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), h: x.getUTCHours(), mi: x.getUTCMinutes(), s: x.getUTCSeconds(), ms: x.getUTCMilliseconds(), dow: x.getUTCDay() };
			if (local) return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate(), h: x.getHours(), mi: x.getMinutes(), s: x.getSeconds(), ms: x.getMilliseconds(), dow: x.getDay() };
			const w = wallTime(t, zone);
			return { y: w.y, m: w.m - 1, d: w.d, h: w.h, mi: w.mi, s: w.s, ms: ((t % 1000) + 1000) % 1000, dow: w.dow };
		},
		make(y: number, m: number, d: number, p: Parts): number {
			if (utc) return Date.UTC(y, m, d, p.h, p.mi, p.s, p.ms);
			if (local) return new Date(y, m, d, p.h, p.mi, p.s, p.ms).getTime();
			return zonedToUtc(y, m + 1, d, p.h, p.mi, p.s, zone) + p.ms;
		},
		// Day counts and weekdays are the same on every clock.
		daysIn(y: number, m: number): number {
			return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
		},
		dowOf(y: number, m: number, d: number): number {
			return new Date(Date.UTC(y, m, d)).getUTCDay();
		},
	};
}

/** The clock a series steps on. */
export function zoneOf(ev: { all_day: number; tz?: string | null }): Zone {
	return ev.all_day ? "utc" : ev.tz || "local";
}

/**
 * Candidate starts of a series in order, from its first occurrence, or from
 * `skip` whole periods (days, weeks, months or years times INTERVAL) later.
 */
function* candidates(rule: Rule, start: number, zone: Zone, skip = 0): Generator<number> {
	const c = clock(zone);
	const p = c.parts(start);
	const step = rule.interval;
	// The start's own day is the start itself: rebuilding it from the wall clock
	// could pick the other copy of a time that happens twice (DST ends).
	const own = Date.UTC(p.y, p.m, p.d);
	const at = (y: number, m: number, d: number) => (Date.UTC(y, m, d) === own ? start : c.make(y, m, d, p));
	switch (rule.freq) {
		case "DAILY":
			for (let i = skip; ; i++) {
				// A start in a repeated hour (DST ends) maps back to its first copy; never before the start.
				const t = at(p.y, p.m, p.d + i * step);
				if (t >= start) yield t;
			}
		case "WEEKLY": {
			const days = rule.byDay?.length ? rule.byDay : [p.dow];
			// Weeks start on WKST (Monday unless the rule says otherwise); it
			// decides which days share a week when INTERVAL skips weeks.
			const ws = rule.wkst ?? 1;
			const pos = (d: number) => (d - ws + 7) % 7;
			const order = [...days].sort((a, b) => pos(a) - pos(b));
			const weekStart = p.d - pos(p.dow);
			for (let w = skip; ; w++) {
				for (const day of order) {
					const t = at(p.y, p.m, weekStart + w * 7 * step + pos(day));
					if (t >= start) yield t;
				}
			}
		}
		case "MONTHLY":
			for (let k = skip; ; k++) {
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
				const t = at(y, m, d);
				if (t >= start) yield t;
			}
		case "YEARLY":
			for (let k = skip; ; k++) {
				const y = p.y + k * step;
				if (p.d > c.daysIn(y, p.m)) continue;
				const t = at(y, p.m, p.d);
				if (t >= start) yield t;
			}
	}
}

export type SeriesLike = { start: number; end: number; all_day: number; rrule: string | null; exdates?: number[]; tz?: string | null };

export type Occurrence = { start: number; end: number; /** The occurrence's original start: its id within the series. */ key: number };

/** Safety valve: nothing runs away, whatever an imported rule says. */
const MAX_STEPS = 50_000;

/** The longest a period of the rule can be, in ms. */
function longestPeriod(rule: Rule): number {
	const days = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[rule.freq];
	return rule.interval * days * DAY_MS;
}

/**
 * Whole periods that end before `from` for sure, so stepping can start there.
 * Only for rules without COUNT (counting needs every occurrence from the
 * start). Two days of slack cover DST and the clock's offset from UTC.
 */
function periodsBefore(rule: Rule, start: number, dur: number, from: number): number {
	if (rule.count) return 0;
	return Math.max(0, Math.floor((from - dur - start - 2 * DAY_MS) / longestPeriod(rule)));
}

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
	for (const t of candidates(rule, ev.start, zoneOf(ev), periodsBefore(rule, ev.start, dur, from))) {
		if (++steps > MAX_STEPS) break;
		if (rule.until !== undefined && t > rule.until) break;
		if (rule.count && produced >= rule.count) break;
		if (t >= to) break;
		produced++;
		if (!ex.has(t) && overlaps(t)) out.push({ start: t, end: t + dur, key: t });
	}
	return out;
}

const HOUR_MS = 3_600_000;

/** The start of the series' last occurrence when stepped on a UTC clock. */
function lastByCount(rule: Rule & { count: number }, start: number): number {
	let last = start;
	let n = 0;
	for (const t of candidates(rule, start, "utc")) {
		last = t;
		if (++n >= rule.count) break;
	}
	return last;
}

/**
 * When the series' last occurrence ends, or null if it never stops. Used by
 * the Worker to find events that might touch a date range. It runs in UTC,
 * while browsers step timed series on their own clock, where the start may
 * fall on the day before or after (a monthly series on the 31st in Los
 * Angeles is on the 1st in UTC). So a COUNT series is also stepped as if the
 * clock were 14 hours behind and ahead, and the latest end wins; a day of
 * slack covers DST.
 */
export function seriesEnd(ev: SeriesLike): number | null {
	const rule = parseRule(ev.rrule);
	if (!rule) return ev.end;
	const dur = Math.max(0, ev.end - ev.start);
	if (rule.until !== undefined) return rule.until + dur + DAY_MS;
	if (!rule.count) return null;
	const counted = rule as Rule & { count: number };
	// Long counts get a cheap upper bound instead of stepping every occurrence
	// (a big import would otherwise run out of CPU). It only widens range queries.
	if (rule.count > 100) {
		const perPeriod = rule.freq === "WEEKLY" ? (rule.byDay?.length ?? 1) : 1;
		// Rules that skip periods (a 5th weekday, the 29th–31st, February 29) have no
		// tight bound. The start's day is checked on every clock it could step on
		// (UTC ±14 hours covers any zone).
		const days = (ev.all_day ? [0] : [-14 * HOUR_MS, 0, 14 * HOUR_MS]).map((off) => new Date(ev.start + off));
		const skips =
			(rule.freq === "MONTHLY" && (rule.nth ? rule.nth.n === 5 : days.some((d) => d.getUTCDate() > 28))) ||
			(rule.freq === "YEARLY" && days.some((d) => d.getUTCMonth() === 1 && d.getUTCDate() === 29));
		if (skips) return null;
		return ev.start + Math.ceil(rule.count / perPeriod) * longestPeriod(rule) + dur + 2 * DAY_MS;
	}
	const shifts = ev.all_day ? [0] : [-14 * HOUR_MS, 0, 14 * HOUR_MS];
	const last = Math.max(...shifts.map((off) => lastByCount(counted, ev.start + off) - off));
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

/**
 * The rule for the new series that a "this and following" edit starts at
 * `occurrenceStart`. A COUNT rule keeps only the occurrences that were still
 * to come (removed ones count, as RFC 5545 has it), so the two halves add up
 * to the original. The series steps on `zone`, as `expand` does.
 */
export function ruleFrom(rrule: string, seriesStart: number, occurrenceStart: number, allDay: boolean, zone: Zone = allDay ? "utc" : "local"): string {
	const rule = parseRule(rrule);
	if (!rule?.count) return rrule;
	let used = 0;
	for (const t of candidates(rule, seriesStart, zone)) {
		if (t >= occurrenceStart || used >= rule.count) break;
		used++;
	}
	return formatRule({ ...rule, count: Math.max(1, rule.count - used) }, allDay);
}

export const WEEKDAY_CODES = DAYS;
