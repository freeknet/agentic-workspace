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

/**
 * The instant (ms) at which the wall clock in `timeZone` shows the given
 * local time. Used to import iCalendar times written with a TZID.
 */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): number {
	const guess = Date.UTC(y, mo - 1, d, h, mi, s);
	let fmt: Intl.DateTimeFormat;
	try {
		fmt = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
	} catch {
		return guess;
	}
	const offsetAt = (t: number) => {
		const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
		return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second)) - t;
	};
	// Two passes settle the offset, also next to a DST change.
	let t = guess - offsetAt(guess);
	t = guess - offsetAt(t);
	return t;
}
