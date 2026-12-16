/**
 * Date helpers. "Day keys" are YYYY-MM-DD strings naming a calendar day with
 * no time zone attached (all-day events and task due dates use them).
 */

export const DAY_MS = 86_400_000;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** The local calendar day of a Date as YYYY-MM-DD. */
export function dayKey(d: Date): string {
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The UTC calendar day of an instant as YYYY-MM-DD (all-day events). */
export function utcDayKey(ms: number): string {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function isDayKey(s: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const [y, m, d] = s.split("-").map(Number);
	const t = new Date(Date.UTC(y, m - 1, d));
	return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Local midnight of a day key. */
export function parseDayKey(s: string): Date {
	const [y, m, d] = s.split("-").map(Number);
	return new Date(y, m - 1, d);
}

/** UTC midnight of a day key, in ms (how all-day events store their days). */
export function dayKeyToUtc(s: string): number {
	const [y, m, d] = s.split("-").map(Number);
	return Date.UTC(y, m - 1, d);
}

export function addDays(d: Date, n: number): Date {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

export function addMonths(d: Date, n: number): Date {
	const day = d.getDate();
	const r = new Date(d.getFullYear(), d.getMonth() + n, 1, d.getHours(), d.getMinutes());
	// Clamp (Jan 31 + 1 month → Feb 28/29) so month views don't skip a month.
	r.setDate(Math.min(day, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()));
	return r;
}

export function startOfDay(d: Date): Date {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Start of the week containing `d`; weekStart 0 = Sunday, 1 = Monday. */
export function startOfWeek(d: Date, weekStart: number): Date {
	const s = startOfDay(d);
	return addDays(s, -((s.getDay() - weekStart + 7) % 7));
}

export function startOfMonth(d: Date): Date {
	return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function sameDay(a: Date, b: Date): boolean {
	return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Days from a to b (local calendar days, DST-safe). */
export function daysBetween(a: Date, b: Date): number {
	return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS);
}

/** Whether `timeZone` is an IANA zone this runtime knows. */
export function isTimeZone(timeZone: string): boolean {
	// Names only ("Europe/Berlin", "UTC", "Etc/GMT+5"): Intl also takes "+05:00",
	// whose colon would break a TZID line in an export.
	return timeZone.length <= 64 && /^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(timeZone) && zoneFormat(timeZone) !== null;
}

const formats = new Map<string, Intl.DateTimeFormat | null>();

/** A cached formatter giving every field of an instant on `timeZone`'s clock; null if the zone is unknown. */
function zoneFormat(timeZone: string): Intl.DateTimeFormat | null {
	let f = formats.get(timeZone);
	if (f === undefined) {
		try {
			f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
		} catch {
			f = null;
		}
		if (formats.size > 200) formats.clear();
		formats.set(timeZone, f);
	}
	return f;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type WallTime = { y: number; m: number; d: number; h: number; mi: number; s: number; dow: number };

/** An instant on `timeZone`'s wall clock (month 1–12), or on UTC's if the zone is unknown. */
export function wallTime(ms: number, timeZone: string): WallTime {
	const f = zoneFormat(timeZone);
	if (!f) {
		const x = new Date(ms);
		return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate(), h: x.getUTCHours(), mi: x.getUTCMinutes(), s: x.getUTCSeconds(), dow: x.getUTCDay() };
	}
	const p: Record<string, string> = {};
	for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
	return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second), dow: WEEKDAY_INDEX[p.weekday] ?? 0 };
}

/** How far `timeZone`'s clock is ahead of UTC at instant `ms`, in ms (whole seconds). */
export function zoneOffset(ms: number, timeZone: string): number {
	const t = Math.floor(ms / 1000) * 1000;
	const w = wallTime(t, timeZone);
	return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - t;
}

/**
 * The instant (ms) at which the wall clock in `timeZone` shows the given
 * local time. Used to import iCalendar times written with a TZID and to step
 * series in their own zone. A time that happens twice (DST ends) is the first
 * one; a time skipped when DST starts is read with the offset from before the
 * change, as RFC 5545 says. Day and month may overflow (Date.UTC rules).
 */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): number {
	const wall = Date.UTC(y, mo - 1, d, h, mi, s);
	if (!zoneFormat(timeZone)) return wall;
	// Offsets a day either side; DST changes are months apart, so at most one lies between.
	const offBefore = zoneOffset(wall - DAY_MS, timeZone);
	const offAfter = zoneOffset(wall + DAY_MS, timeZone);
	const before = wall - offBefore;
	if (offBefore === offAfter) return before;
	const after = wall - offAfter;
	const fits = (t: number) => t + zoneOffset(t, timeZone) === wall;
	const ok = [before, after].filter(fits);
	return ok.length ? Math.min(...ok) : before;
}

/** The day (YYYY-MM-DD) an instant falls on: on `timeZone`'s clock, or the browser's without one. */
export function dayKeyIn(ms: number, timeZone?: string | null): string {
	if (!timeZone) return dayKey(new Date(ms));
	const w = wallTime(ms, timeZone);
	return `${String(w.y).padStart(4, "0")}-${pad(w.m)}-${pad(w.d)}`;
}

/** The last second of a day key on `timeZone`'s clock (the browser's without one), in ms. */
export function endOfDayIn(day: string, timeZone?: string | null): number {
	const [y, m, d] = day.split("-").map(Number);
	if (!timeZone) return new Date(y, m - 1, d, 23, 59, 59).getTime();
	return zonedToUtc(y, m, d, 23, 59, 59, timeZone);
}

/** The zone's canonical name ("Asia/Calcutta" → "Asia/Kolkata"), to compare zones. */
export function canonicalZone(timeZone: string): string {
	try {
		return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
	} catch {
		return timeZone;
	}
}

/**
 * Text folded for searching: lower case, accents dropped ("Ärger" → "arger"),
 * so search matches whatever the letters, not just ASCII.
 */
export function foldText(s: string): string {
	return s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}
