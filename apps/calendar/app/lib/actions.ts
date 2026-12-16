/**
 * Saving, moving and deleting events, including the three ways a change to a
 * repeating series can apply (this one, this and following, all).
 */
import type { QueryClient } from "@tanstack/react-query";
import { endBefore } from "shared/recurrence";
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
	return { calendar_id: ev.calendar_id, title: ev.title, description: ev.description, location: ev.location, all_day: !!ev.all_day, start: ev.start, end: ev.end, rrule: ev.rrule, exdates: ev.exdates };
}

/** Put a one-off event back as it was (undo). */
async function restore(qc: QueryClient, before: CalendarEvent) {
	await api.updateEvent(before.id, inputOf(before)).catch(toastError);
	await refreshEvents(qc);
}

export async function createEvent(qc: QueryClient, input: EventInput) {
	const ev = await api.createEvent(input);
	await refreshEvents(qc);
	toast("Event saved", {
		undo: async () => {
			await api.deleteEvent(ev.id).catch(toastError);
			await refreshEvents(qc);
		},
	});
	return ev;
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
	const cut = s === "following" ? endBefore(ev.rrule, ev.start, occ.key, allDay) : null;
	if (s === "this") {
		await api.skipOccurrence(ev.id, occ.key);
		await api.createEvent({ ...input, rrule: null, exdates: [] });
	} else if (s === "following" && cut) {
		await api.updateEvent(ev.id, { rrule: cut });
		await api.createEvent({ ...input, exdates: [] });
	} else {
		// All events (or "following" from the first one): shift the whole series
		// by however far this occurrence moved, keeping removed dates in step.
		const delta = input.start - occ.start;
		const sameKind = input.all_day === allDay;
		await api.updateEvent(ev.id, {
			...input,
			start: ev.start + delta,
			end: ev.start + delta + (input.end - input.start),
			exdates: sameKind && input.rrule === ev.rrule ? ev.exdates.map((x) => x + delta) : [],
		});
	}
	await refreshEvents(qc);
	toast(s === "this" ? "Event saved" : "Events saved", s === "all" || (s === "following" && !cut) ? { undo: () => restore(qc, ev) } : {});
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
			await api.deleteEvent(ev.id);
			await refreshEvents(qc);
			toast("Event deleted", {
				undo: async () => {
					await api.createEvent(inputOf(ev)).catch(toastError);
					await refreshEvents(qc);
				},
			});
			return true;
		}
		const s = await chooseScope("delete");
		if (!s) return false;
		const cut = s === "following" ? endBefore(ev.rrule, ev.start, occ.key, !!ev.all_day) : null;
		if (s === "this") await api.skipOccurrence(ev.id, occ.key);
		else if (cut) await api.updateEvent(ev.id, { rrule: cut });
		else await api.deleteEvent(ev.id);
		await refreshEvents(qc);
		const undo =
			s === "this" || cut
				? () => restore(qc, ev)
				: async () => {
						await api.createEvent(inputOf(ev)).catch(toastError);
						await refreshEvents(qc);
					};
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
				if (t && task.completed_at) await api.updateTask(t.id, { completed: true }).catch(() => {});
				await refreshTasks(qc);
			},
		});
	} catch (e) {
		toastError(e);
	}
}
