/**
 * Gmail's snooze choices, worked out from the current time:
 * Later today (18:00, while it's still before 17:00), Tomorrow (08:00),
 * This weekend (Saturday 08:00, on weekdays) and Next week (Monday 08:00).
 */
export interface SnoozeOption {
	id: "later" | "tomorrow" | "weekend" | "nextweek";
	label: string;
	at: Date;
}

function atHour(base: Date, addDays: number, hour: number): Date {
	const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + addDays, hour, 0, 0, 0);
	return d;
}

export function snoozeOptions(now = new Date()): SnoozeOption[] {
	const out: SnoozeOption[] = [];
	if (now.getHours() < 17) out.push({ id: "later", label: "Later today", at: atHour(now, 0, 18) });
	out.push({ id: "tomorrow", label: "Tomorrow", at: atHour(now, 1, 8) });
	const dow = now.getDay(); // 0 Sunday … 6 Saturday
	// Weekdays only, and not Friday's "tomorrow" twice over: Saturday is then the same as Tomorrow.
	if (dow >= 1 && dow <= 4) out.push({ id: "weekend", label: "This weekend", at: atHour(now, 6 - dow, 8) });
	out.push({ id: "nextweek", label: "Next week", at: atHour(now, ((8 - dow) % 7) || 7, 8) });
	return out;
}

/** "Tue 8:00 AM" for this week, "Dec 3, 8:00 AM" further out. */
export function formatSnoozeTime(at: Date, now = new Date()): string {
	const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	const days = (at.getTime() - now.getTime()) / 86_400_000;
	if (at.toDateString() === now.toDateString()) return time;
	if (days < 6.5 && days > -1) return `${at.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
	return `${at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })}, ${time}`;
}

/** A value for <input type="datetime-local">, in local time. */
export function toLocalInput(d: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
