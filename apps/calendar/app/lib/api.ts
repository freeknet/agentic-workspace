/** Browser client for the Calendar API. */
import type { Calendar, CalendarEvent, Task, TaskList } from "shared/types";

export type { Calendar, CalendarEvent, Task, TaskList };

export type EventInput = {
	calendar_id: string;
	title: string;
	description?: string;
	location?: string;
	all_day: boolean;
	start: number;
	end: number;
	rrule?: string | null;
	exdates?: number[];
	/** IANA zone a timed series repeats in; null for the viewer's own. */
	tz?: string | null;
};

export type TaskPatch = Partial<{ list_id: string; title: string; notes: string; due: string | null; completed: boolean; starred: boolean; position: number }>;

export type ImportResult = { created: number; updated: number; skipped: number; simplified: number; name: string | null };

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method,
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (res.status === 204) return undefined as T;
	const data = (await res.json().catch(() => ({}))) as { error?: string };
	if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
	return data as T;
}

export const api = {
	config: () => request<{ mailUrl: string | null; driveUrl: string | null; adminUrl: string | null; colors: string[] }>("GET", "/api/config"),
	// Calendars
	calendars: () => request<{ calendars: Calendar[] }>("GET", "/api/calendars").then((r) => r.calendars),
	createCalendar: (name: string, color?: string) => request<Calendar>("POST", "/api/calendars", { name, color }),
	updateCalendar: (id: string, patch: { name?: string; color?: string; hidden?: boolean }) => request<Calendar>("PATCH", `/api/calendars/${id}`, patch),
	deleteCalendar: (id: string) => request<{ deletedEvents: number }>("DELETE", `/api/calendars/${id}`),
	exportUrl: (id: string) => `/api/calendars/${id}/export.ics`,
	importIcs: async (id: string, file: File) => {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const res = await fetch(`/api/calendars/${id}/import?tz=${encodeURIComponent(tz)}`, { method: "POST", headers: { "Content-Type": "text/calendar" }, body: await file.text() });
		const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
		if (!res.ok) throw new ApiError(data.error || `Import failed (${res.status})`, res.status);
		return data;
	},
	// Events
	events: (from: number, to: number) => request<{ events: CalendarEvent[] }>("GET", `/api/events?from=${from}&to=${to}`).then((r) => r.events),
	searchEvents: (q: string) => request<{ events: CalendarEvent[] }>("GET", `/api/events/search?q=${encodeURIComponent(q)}`).then((r) => r.events),
	event: (id: string) => request<CalendarEvent>("GET", `/api/events/${id}`),
	/** `override_of`: the new event replaces that occurrence of the series ("this event only"). */
	createEvent: (e: EventInput & { override_of?: { series_id: string; occurrence: number }; split_of?: { series_id: string; from: number } }) => request<CalendarEvent>("POST", "/api/events", e),
	updateEvent: (id: string, patch: Partial<EventInput>) => request<CalendarEvent>("PATCH", `/api/events/${id}`, patch),
	skipOccurrence: (id: string, occurrence: number) => request<CalendarEvent>("POST", `/api/events/${id}/skip`, { occurrence }),
	/** Deletes an event (a series with its edited occurrences); returns them for undo. */
	deleteEvent: (id: string) => request<{ deleted: CalendarEvent[] }>("DELETE", `/api/events/${id}`).then((r) => r.deleted),
	restoreEvents: (events: CalendarEvent[]) => request<{ restored: number }>("POST", "/api/events/restore", { events }),
	// Tasks
	lists: () => request<{ lists: TaskList[] }>("GET", "/api/lists").then((r) => r.lists),
	createList: (name: string) => request<TaskList>("POST", "/api/lists", { name }),
	renameList: (id: string, name: string) => request<TaskList>("PATCH", `/api/lists/${id}`, { name }),
	deleteList: (id: string) => request<{ deletedTasks: number }>("DELETE", `/api/lists/${id}`),
	clearCompleted: (id: string) => request<{ deleted: number }>("DELETE", `/api/lists/${id}/completed`),
	tasks: (listId?: string) => request<{ tasks: Task[] }>("GET", `/api/tasks${listId ? `?list=${listId}` : ""}`).then((r) => r.tasks),
	searchTasks: (q: string) => request<{ tasks: Task[] }>("GET", `/api/tasks/search?q=${encodeURIComponent(q)}`).then((r) => r.tasks),
	tasksDue: (from: string, to: string) => request<{ tasks: Task[] }>("GET", `/api/tasks?from=${from}&to=${to}`).then((r) => r.tasks),
	createTask: (t: { list_id: string; title: string; notes?: string; due?: string | null; starred?: boolean }) => request<Task>("POST", "/api/tasks", t),
	updateTask: (id: string, patch: TaskPatch) => request<Task>("PATCH", `/api/tasks/${id}`, patch),
	deleteTask: (id: string) => request<void>("DELETE", `/api/tasks/${id}`),
};
