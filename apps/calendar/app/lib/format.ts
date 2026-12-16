import { addDays, DAY_MS, dayKeyIn, parseDayKey, utcDayKey } from "shared/dates";
import { parseRule, type Rule } from "shared/recurrence";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINALS: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last" };

export function weekdayName(d: number, short = false): string {
	return short ? WEEKDAYS[d].slice(0, 3) : WEEKDAYS[d];
}

export function ordinal(n: number): string {
	return ORDINALS[n] ?? String(n);
}

/** Which nth weekday of its month a date is (1–5). */
export function nthOfMonth(d: Date): number {
	return Math.ceil(d.getDate() / 7);
}

export function isLastOfMonth(d: Date): boolean {
	return addDays(d, 7).getMonth() !== d.getMonth();
}

/** A time of day, on the browser's clock or `timeZone`'s. */
export function formatTime(ms: number | Date, use24h: boolean, timeZone?: string): string {
	const d = typeof ms === "number" ? new Date(ms) : ms;
	if (use24h) return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
	const s = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
	// "9:00 AM" → "9am", as in Google Calendar; keep minutes when they matter.
	return s.replace(/:00(?=\s?[AaPp])/, "").replace(/\s?([AaPp])\.?\s?[Mm]\.?/, (_, x: string) => `${x.toLowerCase()}m`);
}

export function formatHour(h: number, use24h: boolean): string {
	if (use24h) return `${String(h).padStart(2, "0")}:00`;
	if (h === 0) return "12 AM";
	if (h === 12) return "12 PM";
	return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

export function formatDayLong(d: Date): string {
	return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export function formatDayShort(d: Date): string {
	return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function formatMonthYear(d: Date): string {
	return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** "Tuesday, January 5 · 9 – 10am" or "January 5 – 7" for the event popover. */
export function formatWhen(o: { start: number; end: number; allDay: boolean }, use24h: boolean): string {
	if (o.allDay) {
		const first = parseDayKey(utcDayKey(o.start));
		const last = parseDayKey(utcDayKey(o.end - DAY_MS));
		if (first.getTime() === last.getTime()) return formatDayLong(first);
		return `${formatDayShort(first)} – ${formatDayShort(last)}`;
	}
	const s = new Date(o.start);
	const e = new Date(o.end);
	if (s.toDateString() === e.toDateString()) return `${formatDayLong(s)} · ${formatTime(s, use24h)} – ${formatTime(e, use24h)}`;
	return `${formatDayShort(s)}, ${formatTime(s, use24h)} – ${formatDayShort(e)}, ${formatTime(e, use24h)}`;
}

/** A repeat rule in words: "Weekly on Monday, Wednesday", "Every 2 days, 5 times". */
/**
 * The day a series starts on, as a local Date for describing its rule: its
 * UTC day (all-day) or its day on its own zone's clock, which is where it repeats.
 */
export function seriesStartDay(ev: { start: number; all_day: number; tz?: string | null }): Date {
	return parseDayKey(ev.all_day ? utcDayKey(ev.start) : dayKeyIn(ev.start, ev.tz));
}

/** `tz`: the zone a timed series repeats in, for its end date. */
export function describeRule(rrule: string | null | undefined, start: Date, allDay = false, tz?: string | null): string {
	const rule = parseRule(rrule);
	if (!rule) return "Does not repeat";
	return describe(rule, start, allDay, tz);
}

export function describe(rule: Rule, start: Date, allDay: boolean, tz?: string | null): string {
	const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[rule.freq];
	const every = rule.interval > 1 ? `Every ${rule.interval} ${unit}s` : { DAILY: "Daily", WEEKLY: "Weekly", MONTHLY: "Monthly", YEARLY: "Annually" }[rule.freq];
	let on = "";
	if (rule.freq === "WEEKLY") {
		const days = rule.byDay?.length ? rule.byDay : [start.getDay()];
		on = days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d)) ? " on weekdays" : ` on ${days.map((d) => weekdayName(d)).join(", ")}`;
	} else if (rule.freq === "MONTHLY") {
		on = rule.nth ? ` on the ${ordinal(rule.nth.n)} ${weekdayName(rule.nth.day)}` : ` on day ${start.getDate()}`;
	} else if (rule.freq === "YEARLY") {
		on = ` on ${start.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`;
	}
	let ends = "";
	if (rule.count) ends = `, ${rule.count} times`;
	else if (rule.until !== undefined) {
		const u = parseDayKey(allDay ? utcDayKey(rule.until) : dayKeyIn(rule.until, tz));
		ends = `, until ${u.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
	}
	return every + on + ends;
}
