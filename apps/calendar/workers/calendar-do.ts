import { DurableObject } from "cloudflare:workers";
import { DAY_MS } from "../shared/dates";
import type { IcsEvent } from "../shared/ics";
import { parseRule, seriesEnd } from "../shared/recurrence";
import { CALENDAR_COLORS, type Calendar, type CalendarEvent, type Task, type TaskList } from "../shared/types";
import type { Env } from "./types";

/**
 * A user-facing error. Errors cross Durable Object RPC as plain Errors, so
 * the HTTP status rides in the message as "[404] Not found"; `errorStatus`
 * reads it back.
 */
export class CalendarError extends Error {
	constructor(message: string, status: 400 | 404 | 409 | 413 = 400) {
		super(`[${status}] ${message}`);
	}
}

export function errorStatus(e: unknown): { status: 400 | 404 | 409 | 413 | 500; message: string } {
	const m = /^\[(400|404|409|413)\] ([\s\S]*)$/.exec(e instanceof Error ? e.message : String(e));
	if (m) return { status: Number(m[1]) as 400 | 404 | 409 | 413, message: m[2] };
	return { status: 500, message: "Something went wrong" };
}

/** Append-only: never edit an entry, add a new one. */
const MIGRATIONS = [
	`CREATE TABLE IF NOT EXISTS calendars (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		color TEXT NOT NULL,
		hidden INTEGER NOT NULL DEFAULT 0,
		position REAL NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE IF NOT EXISTS events (
		id TEXT PRIMARY KEY,
		calendar_id TEXT NOT NULL,
		uid TEXT NOT NULL,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		location TEXT NOT NULL DEFAULT '',
		all_day INTEGER NOT NULL DEFAULT 0,
		start INTEGER NOT NULL,
		"end" INTEGER NOT NULL,
		rrule TEXT,
		exdates TEXT NOT NULL DEFAULT '[]',
		-- When the last occurrence ends (NULL: repeats forever); for range queries.
		series_end INTEGER,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS events_range ON events (start, series_end);
	CREATE INDEX IF NOT EXISTS events_calendar_uid ON events (calendar_id, uid);
	CREATE TABLE IF NOT EXISTS task_lists (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		position REAL NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE IF NOT EXISTS tasks (
		id TEXT PRIMARY KEY,
		list_id TEXT NOT NULL,
		title TEXT NOT NULL,
		notes TEXT NOT NULL DEFAULT '',
		due TEXT,
		completed_at INTEGER,
		starred INTEGER NOT NULL DEFAULT 0,
		position REAL NOT NULL,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS tasks_list ON tasks (list_id, completed_at, position);
	CREATE INDEX IF NOT EXISTS tasks_due ON tasks (due);`,
];

type EventRow = Omit<CalendarEvent, "exdates"> & { exdates: string; series_end: number | null };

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
};

export type TaskInput = { list_id: string; title: string; notes?: string; due?: string | null; starred?: boolean };

export type TaskPatch = Partial<{ list_id: string; title: string; notes: string; due: string | null; completed: boolean; starred: boolean; position: number }>;

const MAX_CALENDARS = 50;
const MAX_LISTS = 50;
const MAX_EXDATES = 1000;
const MAX_EVENTS = 50_000;
const MAX_TASKS = 50_000;
/** The API's accepted range for instants (1900 to 2200). */
const MIN_INSTANT = Date.UTC(1900, 0, 1);
const MAX_INSTANT = Date.UTC(2200, 0, 1);

/** Whether checkEvent would accept an imported event (rule and calendar aside). */
function importable(e: EventInput): boolean {
	if (!Number.isFinite(e.start) || !Number.isFinite(e.end) || e.end < e.start) return false;
	if (e.start < MIN_INSTANT || e.end > MAX_INSTANT) return false;
	if (e.all_day && (e.start % DAY_MS !== 0 || e.end % DAY_MS !== 0 || e.end === e.start)) return false;
	if (e.rrule && !parseRule(e.rrule)) return false;
	return (e.exdates?.length ?? 0) <= MAX_EXDATES;
}

function toEvent(r: EventRow): CalendarEvent {
	const { series_end: _s, exdates, ...rest } = r;
	let parsed: number[] = [];
	try {
		parsed = JSON.parse(exdates);
	} catch {}
	return { ...rest, exdates: parsed };
}

/**
 * One person's calendars, events, task lists and tasks. The Worker names each
 * object after the signed-in Access email (types.ts calendarStub), so no
 * query here needs an owner filter: everything in this database is theirs.
 */
export class CalendarDO extends DurableObject<Env> {
	private sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		ctx.blockConcurrencyWhile(async () => this.migrate());
	}

	private migrate() {
		this.sql.exec("CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
		const done = new Set(this.sql.exec<{ id: number }>("SELECT id FROM _migrations").toArray().map((r) => r.id));
		MIGRATIONS.forEach((m, i) => {
			if (done.has(i)) return;
			this.ctx.storage.transactionSync(() => {
				this.sql.exec(m);
				this.sql.exec("INSERT INTO _migrations (id, applied_at) VALUES (?, ?)", i, Date.now());
			});
		});
		// A new account starts with one calendar and one task list.
		const now = Date.now();
		if (!this.sql.exec("SELECT 1 FROM calendars LIMIT 1").toArray().length) {
			this.sql.exec("INSERT INTO calendars (id, name, color, hidden, position, created_at) VALUES (?, ?, ?, 0, 1, ?)", crypto.randomUUID(), "Calendar", CALENDAR_COLORS[0], now);
		}
		if (!this.sql.exec("SELECT 1 FROM task_lists LIMIT 1").toArray().length) {
			this.sql.exec("INSERT INTO task_lists (id, name, position, created_at) VALUES (?, ?, 1, ?)", crypto.randomUUID(), "My Tasks", now);
		}
	}

	private nextPosition(table: "calendars" | "task_lists"): number {
		return (this.sql.exec<{ p: number | null }>(`SELECT MAX(position) AS p FROM ${table}`).one().p ?? 0) + 1;
	}

	// ── calendars ──────────────────────────────────────────────────

	listCalendars(): Calendar[] {
		return this.sql.exec<Calendar>("SELECT * FROM calendars ORDER BY position, created_at").toArray();
	}

	private calendar(id: string): Calendar {
		const c = this.sql.exec<Calendar>("SELECT * FROM calendars WHERE id = ?", id).toArray()[0];
		if (!c) throw new CalendarError("Calendar not found", 404);
		return c;
	}

	createCalendar(name: string, color?: string): Calendar {
		const count = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM calendars").one().n;
		if (count >= MAX_CALENDARS) throw new CalendarError(`You can have up to ${MAX_CALENDARS} calendars`, 409);
		const id = crypto.randomUUID();
		const c = color ?? CALENDAR_COLORS[count % CALENDAR_COLORS.length];
		this.sql.exec("INSERT INTO calendars (id, name, color, hidden, position, created_at) VALUES (?, ?, ?, 0, ?, ?)", id, name, c, this.nextPosition("calendars"), Date.now());
		return this.calendar(id);
	}

	updateCalendar(id: string, patch: { name?: string; color?: string; hidden?: boolean }): Calendar {
		const c = this.calendar(id);
		this.sql.exec(
			"UPDATE calendars SET name = ?, color = ?, hidden = ? WHERE id = ?",
			patch.name ?? c.name,
			patch.color ?? c.color,
			patch.hidden === undefined ? c.hidden : patch.hidden ? 1 : 0,
			id,
		);
		return this.calendar(id);
	}

	/** Deletes the calendar and its events. The last calendar can't go. */
	deleteCalendar(id: string): { deletedEvents: number } {
		this.calendar(id);
		if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM calendars").one().n <= 1) throw new CalendarError("You need at least one calendar", 409);
		let deletedEvents = 0;
		this.ctx.storage.transactionSync(() => {
			deletedEvents = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE calendar_id = ?", id).one().n;
			this.sql.exec("DELETE FROM events WHERE calendar_id = ?", id);
			this.sql.exec("DELETE FROM calendars WHERE id = ?", id);
		});
		return { deletedEvents };
	}

	// ── events ─────────────────────────────────────────────────────

	/**
	 * Events (and whole series) that may have an occurrence in [from, to).
	 * The browser expands repeating series itself, in its own time zone.
	 */
	listEvents(from: number, to: number): CalendarEvent[] {
		return this.sql
			.exec<EventRow>('SELECT * FROM events WHERE start < ? AND (series_end IS NULL OR series_end > ?) ORDER BY start LIMIT 5000', to + DAY_MS, from - DAY_MS)
			.toArray()
			.map(toEvent);
	}

	getEvent(id: string): CalendarEvent {
		const r = this.sql.exec<EventRow>("SELECT * FROM events WHERE id = ?", id).toArray()[0];
		if (!r) throw new CalendarError("Event not found", 404);
		return toEvent(r);
	}

	private checkEvent(e: EventInput) {
		this.calendar(e.calendar_id);
		if (e.end < e.start) throw new CalendarError("The event ends before it starts");
		if (e.start < MIN_INSTANT || e.end > MAX_INSTANT) throw new CalendarError("Events must fall between 1900 and 2200");
		if (e.all_day && (e.start % DAY_MS !== 0 || e.end % DAY_MS !== 0 || e.end === e.start)) throw new CalendarError("All-day events run from midnight to midnight (UTC days)");
		if (e.rrule && !parseRule(e.rrule)) throw new CalendarError("That repeat rule isn't supported");
		if ((e.exdates?.length ?? 0) > MAX_EXDATES) throw new CalendarError("Too many removed occurrences");
	}

	private count(table: "events" | "tasks"): number {
		return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
	}

	createEvent(e: EventInput, uid?: string, capChecked = false): CalendarEvent {
		this.checkEvent(e);
		if (!capChecked && this.count("events") >= MAX_EVENTS) throw new CalendarError(`You can have up to ${MAX_EVENTS.toLocaleString("en-US")} events`, 409);
		const id = crypto.randomUUID();
		const now = Date.now();
		const rrule = e.rrule || null;
		const exdates = rrule ? (e.exdates ?? []) : [];
		this.sql.exec(
			'INSERT INTO events (id, calendar_id, uid, title, description, location, all_day, start, "end", rrule, exdates, series_end, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
			id,
			e.calendar_id,
			uid ?? `${id}@agentic-calendar`,
			e.title,
			e.description ?? "",
			e.location ?? "",
			e.all_day ? 1 : 0,
			e.start,
			e.end,
			rrule,
			JSON.stringify(exdates),
			seriesEnd({ start: e.start, end: e.end, all_day: e.all_day ? 1 : 0, rrule }),
			now,
			now,
		);
		return this.getEvent(id);
	}

	updateEvent(id: string, patch: Partial<EventInput>): CalendarEvent {
		const cur = this.getEvent(id);
		const next: EventInput = {
			calendar_id: patch.calendar_id ?? cur.calendar_id,
			title: patch.title ?? cur.title,
			description: patch.description ?? cur.description,
			location: patch.location ?? cur.location,
			all_day: patch.all_day ?? !!cur.all_day,
			start: patch.start ?? cur.start,
			end: patch.end ?? cur.end,
			rrule: patch.rrule === undefined ? cur.rrule : patch.rrule,
			exdates: patch.exdates ?? cur.exdates,
		};
		this.checkEvent(next);
		const rrule = next.rrule || null;
		this.sql.exec(
			'UPDATE events SET calendar_id = ?, title = ?, description = ?, location = ?, all_day = ?, start = ?, "end" = ?, rrule = ?, exdates = ?, series_end = ?, updated_at = ? WHERE id = ?',
			next.calendar_id,
			next.title,
			next.description ?? "",
			next.location ?? "",
			next.all_day ? 1 : 0,
			next.start,
			next.end,
			rrule,
			JSON.stringify(rrule ? (next.exdates ?? []) : []),
			seriesEnd({ start: next.start, end: next.end, all_day: next.all_day ? 1 : 0, rrule }),
			Date.now(),
			id,
		);
		return this.getEvent(id);
	}

	/** Remove one occurrence (by its original start) from a repeating series. */
	skipOccurrence(id: string, occurrence: number): CalendarEvent {
		const cur = this.getEvent(id);
		if (!cur.rrule) throw new CalendarError("That event doesn't repeat");
		if (cur.exdates.includes(occurrence)) return cur;
		return this.updateEvent(id, { exdates: [...cur.exdates, occurrence] });
	}

	deleteEvent(id: string): boolean {
		const found = this.sql.exec("SELECT 1 FROM events WHERE id = ?", id).toArray().length > 0;
		this.sql.exec("DELETE FROM events WHERE id = ?", id);
		return found;
	}

	searchEvents(q: string, limit = 50): CalendarEvent[] {
		const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
		if (!words.length) return [];
		const where = words.map(() => "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(location) LIKE ? ESCAPE '\\' OR LOWER(description) LIKE ? ESCAPE '\\')").join(" AND ");
		const args = words.flatMap((w) => {
			const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
			return [like, like, like];
		});
		return this.sql.exec<EventRow>(`SELECT * FROM events WHERE ${where} ORDER BY start DESC LIMIT ?`, ...args, limit).toArray().map(toEvent);
	}

	exportCalendar(id: string): { calendar: Calendar; events: CalendarEvent[] } {
		const calendar = this.calendar(id);
		const events = this.sql.exec<EventRow>("SELECT * FROM events WHERE calendar_id = ? ORDER BY start", id).toArray().map(toEvent);
		return { calendar, events };
	}

	/** Import parsed .ics events; an event whose UID is already in the calendar is updated. */
	importEvents(calendarId: string, events: IcsEvent[]): { created: number; updated: number; skipped: number } {
		this.calendar(calendarId);
		let created = 0;
		let updated = 0;
		let skipped = 0;
		let room = MAX_EVENTS - this.count("events");
		this.ctx.storage.transactionSync(() => {
			for (const e of events) {
				const input: EventInput = { calendar_id: calendarId, title: e.title, description: e.description, location: e.location, all_day: !!e.all_day, start: e.start, end: e.end, rrule: e.rrule, exdates: e.exdates };
				// Skip what checkEvent would refuse instead of failing the whole file.
				if (!importable(input)) {
					skipped++;
					continue;
				}
				const existing = this.sql.exec<{ id: string }>("SELECT id FROM events WHERE calendar_id = ? AND uid = ?", calendarId, e.uid).toArray()[0];
				if (existing) {
					this.updateEvent(existing.id, input);
					updated++;
				} else {
					if (room-- <= 0) throw new CalendarError(`You can have up to ${MAX_EVENTS.toLocaleString("en-US")} events`, 409);
					this.createEvent(input, e.uid, true);
					created++;
				}
			}
		});
		return { created, updated, skipped };
	}

	// ── task lists ─────────────────────────────────────────────────

	listTaskLists(): TaskList[] {
		return this.sql.exec<TaskList>("SELECT * FROM task_lists ORDER BY position, created_at").toArray();
	}

	private taskList(id: string): TaskList {
		const l = this.sql.exec<TaskList>("SELECT * FROM task_lists WHERE id = ?", id).toArray()[0];
		if (!l) throw new CalendarError("List not found", 404);
		return l;
	}

	createTaskList(name: string): TaskList {
		if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM task_lists").one().n >= MAX_LISTS) throw new CalendarError(`You can have up to ${MAX_LISTS} lists`, 409);
		const id = crypto.randomUUID();
		this.sql.exec("INSERT INTO task_lists (id, name, position, created_at) VALUES (?, ?, ?, ?)", id, name, this.nextPosition("task_lists"), Date.now());
		return this.taskList(id);
	}

	renameTaskList(id: string, name: string): TaskList {
		this.taskList(id);
		this.sql.exec("UPDATE task_lists SET name = ? WHERE id = ?", name, id);
		return this.taskList(id);
	}

	deleteTaskList(id: string): { deletedTasks: number } {
		this.taskList(id);
		if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM task_lists").one().n <= 1) throw new CalendarError("You need at least one list", 409);
		let deletedTasks = 0;
		this.ctx.storage.transactionSync(() => {
			deletedTasks = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE list_id = ?", id).one().n;
			this.sql.exec("DELETE FROM tasks WHERE list_id = ?", id);
			this.sql.exec("DELETE FROM task_lists WHERE id = ?", id);
		});
		return { deletedTasks };
	}

	// ── tasks ──────────────────────────────────────────────────────

	/** Open tasks in list order, then completed ones, newest first. */
	listTasks(listId?: string): Task[] {
		const order = "ORDER BY completed_at IS NOT NULL, CASE WHEN completed_at IS NULL THEN position END, completed_at DESC, created_at DESC, id";
		if (listId) {
			this.taskList(listId);
			return this.sql.exec<Task>(`SELECT * FROM tasks WHERE list_id = ? ${order} LIMIT 5000`, listId).toArray();
		}
		return this.sql.exec<Task>(`SELECT * FROM tasks ${order} LIMIT 5000`).toArray();
	}

	/** Tasks (open and done) due in [fromDay, toDay] (YYYY-MM-DD, inclusive), for the calendar. */
	tasksDue(fromDay: string, toDay: string): Task[] {
		return this.sql.exec<Task>("SELECT * FROM tasks WHERE due IS NOT NULL AND due >= ? AND due <= ? ORDER BY due, position", fromDay, toDay).toArray();
	}

	private task(id: string): Task {
		const t = this.sql.exec<Task>("SELECT * FROM tasks WHERE id = ?", id).toArray()[0];
		if (!t) throw new CalendarError("Task not found", 404);
		return t;
	}

	createTask(t: TaskInput): Task {
		this.taskList(t.list_id);
		if (this.count("tasks") >= MAX_TASKS) throw new CalendarError(`You can have up to ${MAX_TASKS.toLocaleString("en-US")} tasks`, 409);
		const id = crypto.randomUUID();
		const now = Date.now();
		// New tasks go on top, as in Google Tasks.
		const top = this.sql.exec<{ p: number | null }>("SELECT MIN(position) AS p FROM tasks WHERE list_id = ? AND completed_at IS NULL", t.list_id).one().p;
		this.sql.exec(
			"INSERT INTO tasks (id, list_id, title, notes, due, completed_at, starred, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)",
			id,
			t.list_id,
			t.title,
			t.notes ?? "",
			t.due ?? null,
			t.starred ? 1 : 0,
			(top ?? 1) - 1,
			now,
			now,
		);
		return this.task(id);
	}

	updateTask(id: string, p: TaskPatch): Task {
		const cur = this.task(id);
		if (p.list_id && p.list_id !== cur.list_id) this.taskList(p.list_id);
		const completed_at = p.completed === undefined ? cur.completed_at : p.completed ? (cur.completed_at ?? Date.now()) : null;
		this.sql.exec(
			"UPDATE tasks SET list_id = ?, title = ?, notes = ?, due = ?, completed_at = ?, starred = ?, position = ?, updated_at = ? WHERE id = ?",
			p.list_id ?? cur.list_id,
			p.title ?? cur.title,
			p.notes ?? cur.notes,
			p.due === undefined ? cur.due : p.due,
			completed_at,
			p.starred === undefined ? cur.starred : p.starred ? 1 : 0,
			p.position ?? cur.position,
			Date.now(),
			id,
		);
		return this.task(id);
	}

	deleteTask(id: string): boolean {
		const found = this.sql.exec("SELECT 1 FROM tasks WHERE id = ?", id).toArray().length > 0;
		this.sql.exec("DELETE FROM tasks WHERE id = ?", id);
		return found;
	}

	clearCompleted(listId: string): number {
		this.taskList(listId);
		const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE list_id = ? AND completed_at IS NOT NULL", listId).one().n;
		this.sql.exec("DELETE FROM tasks WHERE list_id = ? AND completed_at IS NOT NULL", listId);
		return n;
	}

	stats(): { calendars: number; events: number; lists: number; tasks: number; openTasks: number; bytes: number } {
		const n = (q: string) => this.sql.exec<{ n: number }>(q).one().n;
		return {
			calendars: n("SELECT COUNT(*) AS n FROM calendars"),
			events: n("SELECT COUNT(*) AS n FROM events"),
			lists: n("SELECT COUNT(*) AS n FROM task_lists"),
			tasks: n("SELECT COUNT(*) AS n FROM tasks"),
			openTasks: n("SELECT COUNT(*) AS n FROM tasks WHERE completed_at IS NULL"),
			bytes: this.sql.databaseSize,
		};
	}
}
