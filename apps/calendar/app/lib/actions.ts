/**
 * Saving, moving and deleting events, including the three ways a change to a
 * repeating series can apply (this one, this and following, all).
 */
import type { QueryClient } from "@tanstack/react-query";
import { dayKeyIn, dayKeyToUtc, endOfDayIn, utcDayKey, wallTime, zonedToUtc } from "shared/dates";
import { endBefore, formatRule, parseRule, ruleFrom, type Zone, zoneOf } from "shared/recurrence";
import { api, type CalendarEvent, type EventInput, type Task, type TaskPatch } from "./api";
import type { Occ } from "./occurrences";
import { chooseScope, type Scope, toast, toastError } from "./ui";

export function refreshEvents(qc: QueryClient) {
	return qc.invalidateQueries({ queryKey: ["events"] });
}

export function refreshTasks(qc: QueryClient) {
	return qc.invalidateQueries({ queryKey: ["tasks"] });
}

function inputOf(ev: CalendarEvent): EventInput {
	return { calendar_id: ev.calendar_id, title: ev.title, description: ev.description, location: ev.location, all_day: !!ev.all_day, start: ev.start, end: ev.end, rrule: ev.rrule, exdates: ev.exdates, tz: ev.tz };
}

/** The browser's IANA zone, which new timed events repeat in. */
export function localZone(): string | null {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
	} catch {
		return null;
	}
}

/** Put deleted events back with their ids (undo). */
async function undelete(qc: QueryClient, deleted: CalendarEvent[]) {
	await api.restoreEvents(deleted).catch(toastError);
	await refreshEvents(qc);
}

/** Put a one-off event back as it was (undo). */
async function restore(qc: QueryClient, before: CalendarEvent) {
	await api.updateEvent(before.id, inputOf(before)).catch(toastError);
	await refreshEvents(qc);
}

export async function createEvent(qc: QueryClient, input: EventInput) {
	// A timed event belongs to the zone it was made in, so a series keeps its time there.
	const ev = await api.createEvent({ ...input, tz: input.all_day ? null : input.tz === undefined ? localZone() : input.tz });
	await refreshEvents(qc);
	toast("Event saved", {
		undo: async () => {
			await api.deleteEvent(ev.id).catch(toastError);
			await refreshEvents(qc);
		},
	});
	return ev;
}

type Ymd = { y: number; m: number; d: number };

/** The calendar day of an instant on a series' clock (UTC for all-day times). */
function ymd(ms: number, zone: Zone): Ymd {
	const x = new Date(ms);
	if (zone === "utc") return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() };
	if (zone === "local") return { y: x.getFullYear(), m: x.getMonth(), d: x.getDate() };
	const w = wallTime(ms, zone);
	return { y: w.y, m: w.m - 1, d: w.d };
}

function dayDiff(a: Ymd, b: Ymd): number {
	return Math.round((Date.UTC(b.y, b.m, b.d) - Date.UTC(a.y, a.m, a.d)) / 86_400_000);
}

/**
 * Moves series times (the start, removed dates) the way one occurrence moved
 * from `from` to `to`: by whole calendar days, landing at `to`'s clock time.
 * Adding milliseconds instead would be an hour off across a DST change.
 */
function wallShift(from: number, fromZone: Zone, to: number, toZone: Zone) {
	const days = dayDiff(ymd(from, fromZone), ymd(to, toZone));
	const local = new Date(to);
	const clock = toZone === "local" || toZone === "utc" ? { h: local.getHours(), mi: local.getMinutes(), s: local.getSeconds() } : wallTime(to, toZone);
	return {
		days,
		map(x: number): number {
			const p = ymd(x, fromZone);
			if (toZone === "utc") return Date.UTC(p.y, p.m, p.d + days);
			if (toZone === "local") return new Date(p.y, p.m, p.d + days, clock.h, clock.mi, clock.s).getTime();
			return zonedToUtc(p.y, p.m + 1, p.d + days, clock.h, clock.mi, clock.s, toZone);
		},
	};
}

/**
 * A rule's weekdays moved by `days` (a weekly MO,WE dragged a day later
 * becomes TU,TH). A monthly "nth weekday" rule is re-read from where the
 * occurrence landed (`at`, on `zone`'s clock): the 2nd Tuesday dragged to the
 * Friday three days later is the 3rd Friday, not the 2nd.
 */
function shiftWeekdays(rrule: string, days: number, allDay: boolean, at: number, zone: Zone): string {
	const shift = ((days % 7) + 7) % 7;
	const rule = parseRule(rrule);
	if (!rule || days === 0 || (!rule.byDay && !rule.nth)) return rrule;
	if (rule.byDay && shift) rule.byDay = rule.byDay.map((d) => (d + shift) % 7).sort((a, b) => a - b);
	if (rule.nth) {
		const [y, m, d] = (zone === "utc" ? utcDayKey(at) : dayKeyIn(at, zone === "local" ? null : zone)).split("-").map(Number);
		const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
		const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
		const last = d + 7 > dim;
		const n = Math.ceil(d / 7);
		rule.nth = { day: dow, n: last && (rule.nth.n === -1 || n === 5) ? -1 : n };
	}
	return formatRule(rule, allDay);
}

/**
 * A rule's UNTIL read again when an event switches between all-day and timed:
 * the same last day, written the way the new kind keeps it (a UTC date, or
 * the end of that day on the series' clock).
 */
function convertUntil(rrule: string, from: Zone, to: Zone): string {
	const rule = parseRule(rrule);
	if (!rule || rule.until === undefined || (from === "utc") === (to === "utc")) return rrule;
	const day = from === "utc" ? utcDayKey(rule.until) : dayKeyIn(rule.until, from === "local" ? null : from);
	rule.until = to === "utc" ? dayKeyToUtc(day) : endOfDayIn(day, to === "local" ? null : to);
	return formatRule(rule, to === "utc");
}

/**
 * Apply `input` (the edited values of occurrence `occ`) to the event or series.
 * Returns false if the person backed out of the "which events?" question.
 */
export async function saveOccurrence(qc: QueryClient, occ: Occ, input: EventInput, scope?: Scope): Promise<boolean> {
	const ev = occ.ev;
	if (!ev.rrule) {
		await api.updateEvent(ev.id, input);
		await refreshEvents(qc);
		toast("Event saved", { undo: () => restore(qc, ev) });
		return true;
	}
	const s = scope ?? (await chooseScope("edit"));
	if (!s) return false;
	const allDay = !!ev.all_day;
	const tz = input.tz === undefined ? ev.tz : input.tz;
	const fromZone = zoneOf(ev);
	const toZone = zoneOf({ all_day: input.all_day ? 1 : 0, tz });
	const cut = s === "following" ? endBefore(ev.rrule, ev.start, occ.key, allDay) : null;
	let undo: (() => Promise<void>) | undefined;
	if (s === "this") {
		// One request: the series skips the occurrence and the edited copy takes its place.
		const made = await api.createEvent({ ...input, tz, rrule: null, exdates: [], override_of: { series_id: ev.id, occurrence: occ.key } });
		undo = async () => {
			await api.deleteEvent(made.id).catch(toastError);
			await restore(qc, ev);
		};
	} else {
		const shift = wallShift(occ.start, fromZone, input.start, toZone);
		const sameKind = input.all_day === allDay;
		// An unchanged rule follows the move to another weekday; an edited one is taken as set.
		const keepRule = input.rrule === ev.rrule;
		const moveRule = (r: string | null | undefined) => (r && keepRule ? shiftWeekdays(convertUntil(r, fromZone, toZone), shift.days, input.all_day, input.start, toZone) : (r ?? null));
		if (s === "following" && cut) {
			// The new series starts here, with the rest of the count and the
			// removed dates that are still to come.
			const rest = keepRule && ev.rrule ? ruleFrom(ev.rrule, ev.start, occ.key, allDay, fromZone) : input.rrule;
			// The new series first, so edited occurrences still to come can move to it before the cut.
			await api.createEvent({
				...input,
				tz,
				rrule: moveRule(rest),
				exdates: sameKind && keepRule ? ev.exdates.filter((x) => x > occ.key).map(shift.map) : [],
				split_of: { series_id: ev.id, from: occ.key },
			});
			await api.updateEvent(ev.id, { rrule: cut });
		} else {
			// All events (or "following" from the first one): shift the whole series
			// by however far this occurrence moved, keeping removed dates in step.
			const start = shift.map(ev.start);
			await api.updateEvent(ev.id, {
				...input,
				rrule: moveRule(input.rrule),
				start,
				end: start + (input.end - input.start),
				exdates: sameKind && keepRule ? ev.exdates.map(shift.map) : [],
			});
		}
	}
	await refreshEvents(qc);
	if (s === "all" || (s === "following" && !cut)) undo = () => restore(qc, ev);
	toast(s === "this" ? "Event saved" : "Events saved", undo ? { undo } : {});
	return true;
}

/** Drag to a new time: same as editing the times. */
export async function moveOccurrence(qc: QueryClient, occ: Occ, start: number, end: number) {
	try {
		return await saveOccurrence(qc, occ, { ...inputOf(occ.ev), start, end });
	} catch (e) {
		toastError(e);
		await refreshEvents(qc);
		return false;
	}
}

export async function deleteOccurrence(qc: QueryClient, occ: Occ): Promise<boolean> {
	const ev = occ.ev;
	try {
		if (!ev.rrule) {
			const deleted = await api.deleteEvent(ev.id);
			await refreshEvents(qc);
			toast("Event deleted", { undo: () => undelete(qc, deleted) });
			return true;
		}
		const s = await chooseScope("delete");
		if (!s) return false;
		const cut = s === "following" ? endBefore(ev.rrule, ev.start, occ.key, !!ev.all_day) : null;
		let deleted: CalendarEvent[] = [];
		if (s === "this") await api.skipOccurrence(ev.id, occ.key);
		else if (cut) await api.updateEvent(ev.id, { rrule: cut });
		else deleted = await api.deleteEvent(ev.id);
		await refreshEvents(qc);
		const undo = s === "this" || cut ? () => restore(qc, ev) : () => undelete(qc, deleted);
		toast(s === "this" ? "Event deleted" : "Events deleted", { undo });
		return true;
	} catch (e) {
		toastError(e);
		return false;
	}
}

// ── tasks ──────────────────────────────────────────────────────────

export async function updateTask(qc: QueryClient, task: Task, patch: TaskPatch, message?: string) {
	try {
		await api.updateTask(task.id, patch);
		await refreshTasks(qc);
		if (message) {
			const back: TaskPatch = {};
			for (const k of Object.keys(patch) as (keyof TaskPatch)[]) {
				if (k === "completed") back.completed = task.completed_at !== null;
				else (back as Record<string, unknown>)[k] = task[k as keyof Task];
			}
			toast(message, {
				undo: async () => {
					await api.updateTask(task.id, back).catch(toastError);
					await refreshTasks(qc);
				},
			});
		}
	} catch (e) {
		toastError(e);
	}
}

export async function toggleTask(qc: QueryClient, task: Task) {
	const done = task.completed_at === null;
	await updateTask(qc, task, { completed: done }, done ? "Task completed" : "Task marked not done");
}

export async function deleteTask(qc: QueryClient, task: Task) {
	try {
		await api.deleteTask(task.id);
		await refreshTasks(qc);
		toast("Task deleted", {
			undo: async () => {
				const t = await api.createTask({ list_id: task.list_id, title: task.title, notes: task.notes, due: task.due, starred: !!task.starred }).catch(toastError);
				if (t) await api.updateTask(t.id, { position: task.position, ...(task.completed_at ? { completed: true } : {}) }).catch(() => {});
				await refreshTasks(qc);
			},
		});
	} catch (e) {
		toastError(e);
	}
}
