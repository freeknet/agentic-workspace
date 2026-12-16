import { DurableObject } from "cloudflare:workers";
import { DAY_MS, foldText, isTimeZone } from "../shared/dates";
import type { IcsEvent } from "../shared/ics";
import { formatRule, parseRule, seriesEnd } from "../shared/recurrence";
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

/** Append-only: never edit an entry, add a new one. A function runs with the SQL handle. */
const MIGRATIONS: Array<string | ((sql: SqlStorage) => void)> = [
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
	// Per-event time zones, occurrence overrides, and folded text for search
	// (SQLite's LOWER only knows ASCII).
	`ALTER TABLE events ADD COLUMN tz TEXT;
	ALTER TABLE events ADD COLUMN recurrence_id INTEGER;
	ALTER TABLE events ADD COLUMN search TEXT NOT NULL DEFAULT '';
	ALTER TABLE tasks ADD COLUMN search TEXT NOT NULL DEFAULT '';
	CREATE INDEX IF NOT EXISTS events_uid ON events (uid, recurrence_id);`,
	(sql) => {
		for (const r of sql.exec<{ id: string; title: string; location: string; description: string }>("SELECT id, title, location, description FROM events").toArray()) {
			sql.exec("UPDATE events SET search = ? WHERE id = ?", eventSearch(r), r.id);
		}
		for (const r of sql.exec<{ id: string; title: string; notes: string }>("SELECT id, title, notes FROM tasks").toArray()) {
			sql.exec("UPDATE tasks SET search = ? WHERE id = ?", taskSearch(r), r.id);
		}
	},
	// seriesEnd's bound for long monthly/yearly counts was too short for some zones.
	(sql) => {
		for (const r of sql.exec<{ id: string; start: number; end: number; all_day: number; rrule: string }>('SELECT id, start, "end", all_day, rrule FROM events WHERE rrule IS NOT NULL').toArray()) {
			sql.exec("UPDATE events SET series_end = ? WHERE id = ?", seriesEnd(r), r.id);
		}
	},
];

/** Task columns as the API returns them (not the search text). */
const TASK_COLS = "id, list_id, title, notes, due, completed_at, starred, position, created_at, updated_at";

function eventSearch(e: { title: string; location?: string; description?: string }): string {
	return foldText(`${e.title}\n${e.location ?? ""}\n${e.description ?? ""}`);
}

function taskSearch(t: { title: string; notes?: string }): string {
	return foldText(`${t.title}\n${t.notes ?? ""}`);
}

/** A LIKE clause matching every word of `q` (folded) in a `search` column, with its arguments. */
function searchWords(q: string): { where: string; args: string[] } | null {
	const words = foldText(q).trim().split(/\s+/).filter(Boolean).slice(0, 8);
	if (!words.length) return null;
	return {
		where: words.map(() => "search LIKE ? ESCAPE '\\'").join(" AND "),
		args: words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
	};
}

type EventRow = Omit<CalendarEvent, "exdates"> & { exdates: string; series_end: number | null; search: string };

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
	tz?: string | null;
};

/** Which occurrence of which series a new event replaces ("this event only"). */
export type OverrideOf = { series_id: string; occurrence: number };

/**
 * A new series that continues `series_id` from its occurrence `from` ("this
 * and following"). Edited occurrences from there on move to the new series if
 * it starts where the old one would have; otherwise they no longer fit it and
 * go when the old series is cut.
 */
export type SplitOf = { series_id: string; from: number };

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
	if (e.tz && !isTimeZone(e.tz)) return false;
	return (e.exdates?.length ?? 0) <= MAX_EXDATES;
}

/** The rule as this app writes it: what parseRule understood, nothing else. */
function canonicalRule(rrule: string | null | undefined, allDay: boolean): string | null {
	const rule = rrule ? parseRule(rrule) : null;
	return rule ? formatRule(rule, allDay) : null;
}

function toEvent(r: EventRow): CalendarEvent {
	const { series_end: _s, search: _q, exdates, ...rest } = r;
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
				if (typeof m === "string") this.sql.exec(m);
				else m(this.sql);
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
		if (e.tz && !isTimeZone(e.tz)) throw new CalendarError("Unknown time zone");
	}

	private count(table: "events" | "tasks"): number {
		return this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
	}

	/**
	 * `uid`/`recurrenceId` come from an import. `override` makes the event
	 * replace one occurrence of a series in the same calendar: the series
	 * skips that occurrence and the new event shares its UID.
	 */
	createEvent(e: EventInput, uid?: string, capChecked = false, recurrenceId: number | null = null, override?: OverrideOf, split?: SplitOf): CalendarEvent {
		this.checkEvent(e);
		if (!capChecked && this.count("events") >= MAX_EVENTS) throw new CalendarError(`You can have up to ${MAX_EVENTS.toLocaleString("en-US")} events`, 409);
		const id = crypto.randomUUID();
		const now = Date.now();
		let rrule = canonicalRule(e.rrule, e.all_day);
		const tz = e.all_day ? null : e.tz || null;
		// One transaction when an override also edits its series (imports already run in one).
		const atomic = (f: () => void) => (override || split ? this.ctx.storage.transactionSync(f) : f());
		atomic(() => {
			let exdates = rrule ? (e.exdates ?? []) : [];
			let relink: string[] = [];
			if (split && rrule) {
				const old = this.getEvent(split.series_id);
				if (old.calendar_id === e.calendar_id && old.recurrence_id === null && e.start === split.from) {
					const moved = this.sql.exec<{ id: string; recurrence_id: number }>("SELECT id, recurrence_id FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id >= ?", old.calendar_id, old.uid, split.from).toArray();
					relink = moved.map((m) => m.id);
					exdates = [...new Set([...exdates, ...moved.map((m) => m.recurrence_id)])].slice(0, MAX_EXDATES);
				}
			}
			if (override) {
				const series = this.getEvent(override.series_id);
				if (!series.rrule) throw new CalendarError("That event doesn't repeat");
				const last = this.sql.exec<{ e: number | null }>("SELECT series_end AS e FROM events WHERE id = ?", series.id).one().e;
				if (override.occurrence < series.start || (last !== null && override.occurrence >= last)) throw new CalendarError("That isn't an occurrence of the series");
				this.skipOccurrence(series.id, override.occurrence);
				// Linked only within one calendar (an iCalendar UID lives in one).
				if (series.calendar_id === e.calendar_id) {
					uid = series.uid;
					recurrenceId = override.occurrence;
					rrule = null;
				}
			}
			if (!rrule) exdates = [];
			const newUid = uid ?? `${id}@agentic-calendar`;
			for (const o of relink) this.sql.exec("UPDATE events SET uid = ? WHERE id = ?", newUid, o);
			this.sql.exec(
				'INSERT INTO events (id, calendar_id, uid, title, description, location, all_day, start, "end", rrule, exdates, series_end, created_at, updated_at, tz, recurrence_id, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
				id,
				e.calendar_id,
				newUid,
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
				tz,
				recurrenceId,
				eventSearch(e),
			);
		});
		return this.getEvent(id);
	}

	/**
	 * Put deleted events back exactly as they were (undo), keeping their ids
	 * and UIDs so overrides stay linked to their series. Ids still in use are
	 * left alone.
	 */
	restoreEvents(events: CalendarEvent[]): number {
		let restored = 0;
		this.ctx.storage.transactionSync(() => {
			let room = MAX_EVENTS - this.count("events");
			for (const ev of events) {
				if (this.sql.exec("SELECT 1 FROM events WHERE id = ?", ev.id).toArray().length) continue;
				// Something else took its place (a re-import, say): keep that, so UIDs stay unique.
				if (this.sql.exec("SELECT 1 FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS ?", ev.calendar_id, ev.uid, ev.recurrence_id).toArray().length) continue;
				if (room-- <= 0) throw new CalendarError(`You can have up to ${MAX_EVENTS.toLocaleString("en-US")} events`, 409);
				const input: EventInput = { calendar_id: ev.calendar_id, title: ev.title, description: ev.description, location: ev.location, all_day: !!ev.all_day, start: ev.start, end: ev.end, rrule: ev.rrule, exdates: ev.exdates, tz: ev.tz };
				this.checkEvent(input);
				// An override never repeats itself.
				const rrule = ev.recurrence_id === null ? canonicalRule(ev.rrule, !!ev.all_day) : null;
				this.sql.exec(
					'INSERT INTO events (id, calendar_id, uid, title, description, location, all_day, start, "end", rrule, exdates, series_end, created_at, updated_at, tz, recurrence_id, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
					ev.id,
					ev.calendar_id,
					ev.uid,
					ev.title,
					ev.description,
					ev.location,
					ev.all_day ? 1 : 0,
					ev.start,
					ev.end,
					rrule,
					JSON.stringify(rrule ? ev.exdates : []),
					seriesEnd({ start: ev.start, end: ev.end, all_day: ev.all_day ? 1 : 0, rrule }),
					ev.created_at,
					Date.now(),
					ev.all_day ? null : ev.tz || null,
					ev.recurrence_id,
					eventSearch(ev),
				);
				restored++;
			}
		});
		return restored;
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
			tz: patch.tz === undefined ? cur.tz : patch.tz,
		};
		this.checkEvent(next);
		const rrule = canonicalRule(next.rrule, next.all_day);
		// An override that becomes a series (or moves calendar) is on its own now.
		const unlink = cur.recurrence_id !== null && (rrule !== null || next.calendar_id !== cur.calendar_id);
		this.sql.exec(
			'UPDATE events SET calendar_id = ?, title = ?, description = ?, location = ?, all_day = ?, start = ?, "end" = ?, rrule = ?, exdates = ?, series_end = ?, tz = ?, search = ?, uid = ?, recurrence_id = ?, updated_at = ? WHERE id = ?',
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
			next.all_day ? null : next.tz || null,
			eventSearch(next),
			unlink ? `${id}@agentic-calendar` : cur.uid,
			unlink ? null : cur.recurrence_id,
			Date.now(),
			id,
		);
		if (cur.recurrence_id === null) {
			// A series' edited occurrences go where it goes…
			if (next.calendar_id !== cur.calendar_id) this.sql.exec("UPDATE events SET calendar_id = ? WHERE calendar_id = ? AND uid = ? AND recurrence_id IS NOT NULL", next.calendar_id, cur.calendar_id, cur.uid);
			// …and those past a new end (a "this and following" cut) go with the occurrences they replaced.
			const until = rrule ? parseRule(rrule)?.until : undefined;
			if (until !== undefined) this.sql.exec("DELETE FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id > ?", next.calendar_id, cur.uid, until);
		}
		return this.getEvent(id);
	}

	/** Remove one occurrence (by its original start) from a repeating series. */
	skipOccurrence(id: string, occurrence: number): CalendarEvent {
		const cur = this.getEvent(id);
		if (!cur.rrule) throw new CalendarError("That event doesn't repeat");
		if (cur.exdates.includes(occurrence)) return cur;
		return this.updateEvent(id, { exdates: [...cur.exdates, occurrence] });
	}

	/**
	 * Deletes an event. Deleting a series also deletes the occurrences that
	 * were edited on their own (as other calendars do). Returns everything
	 * deleted, for undo, or null if there was no such event.
	 */
	deleteEvent(id: string): CalendarEvent[] | null {
		const r = this.sql.exec<EventRow>("SELECT * FROM events WHERE id = ?", id).toArray()[0];
		if (!r) return null;
		const ev = toEvent(r);
		const gone = [ev];
		this.ctx.storage.transactionSync(() => {
			if (ev.recurrence_id === null) {
				const overrides = this.sql.exec<EventRow>("SELECT * FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS NOT NULL", ev.calendar_id, ev.uid).toArray();
				gone.push(...overrides.map(toEvent));
				this.sql.exec("DELETE FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS NOT NULL", ev.calendar_id, ev.uid);
			}
			this.sql.exec("DELETE FROM events WHERE id = ?", id);
		});
		return gone;
	}

	/** Events with every word of `q` in their title, place or description, whatever the case or accents. */
	searchEvents(q: string, limit = 50): CalendarEvent[] {
		const s = searchWords(q);
		if (!s) return [];
		return this.sql.exec<EventRow>(`SELECT * FROM events WHERE ${s.where} ORDER BY start DESC LIMIT ?`, ...s.args, limit).toArray().map(toEvent);
	}

	/** Tasks with every word of `q` in their title or notes; open ones first. */
	searchTasks(q: string, limit = 50): Task[] {
		const s = searchWords(q);
		if (!s) return [];
		return this.sql
			.exec<Task>(`SELECT ${TASK_COLS} FROM tasks WHERE ${s.where} ORDER BY completed_at IS NOT NULL, updated_at DESC LIMIT ?`, ...s.args, limit)
			.toArray();
	}

	exportCalendar(id: string): { calendar: Calendar; events: CalendarEvent[] } {
		const calendar = this.calendar(id);
		const events = this.sql.exec<EventRow>("SELECT * FROM events WHERE calendar_id = ? ORDER BY start", id).toArray().map(toEvent);
		return { calendar, events };
	}

	/**
	 * Import parsed .ics events; an event whose UID (and RECURRENCE-ID) is
	 * already in the calendar is updated. Overrides of single occurrences
	 * (RECURRENCE-ID) become their own events, and their series skips the
	 * occurrence they replace; a cancelled one only removes the occurrence.
	 */
	importEvents(calendarId: string, events: IcsEvent[]): { created: number; updated: number; skipped: number } {
		this.calendar(calendarId);
		let created = 0;
		let updated = 0;
		let skipped = 0;
		let room = MAX_EVENTS - this.count("events");
		const find = (uid: string, rid: number | null) =>
			this.sql.exec<{ id: string }>("SELECT id FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS ?", calendarId, uid, rid).toArray()[0];
		// Series first, so their overrides find them.
		const ordered = [...events].sort((a, b) => Number(a.recurrence_id !== null) - Number(b.recurrence_id !== null));
		this.ctx.storage.transactionSync(() => {
			for (const e of ordered) {
				const input: EventInput = { calendar_id: calendarId, title: e.title, description: e.description, location: e.location, all_day: !!e.all_day, start: e.start, end: e.end, rrule: e.rrule, exdates: e.exdates, tz: e.tz };
				const rid = e.recurrence_id;
				if (rid !== null) {
					// The series no longer has that occurrence of its own.
					const series = find(e.uid, null);
					if (series) {
						const cur = this.getEvent(series.id);
						if (cur.rrule && !cur.exdates.includes(rid)) {
							// With no room to skip the occurrence it would show twice; leave the override out.
							if (cur.exdates.length >= MAX_EXDATES) {
								skipped++;
								continue;
							}
							this.updateEvent(series.id, { exdates: [...cur.exdates, rid] });
						}
					}
					if (e.cancelled) {
						const gone = find(e.uid, rid);
						if (gone) this.sql.exec("DELETE FROM events WHERE id = ?", gone.id);
						updated++;
						continue;
					}
					input.rrule = null;
				}
				// Skip what checkEvent would refuse instead of failing the whole file.
				if (!importable(input)) {
					skipped++;
					continue;
				}
				const existing = find(e.uid, rid);
				if (existing && rid === null && input.rrule) {
					// Keep skipping occurrences that edited ones (from this file or made here) replace.
					const replaced = this.sql.exec<{ r: number }>("SELECT recurrence_id AS r FROM events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS NOT NULL", calendarId, e.uid).toArray().map((x) => x.r);
					input.exdates = [...new Set([...(input.exdates ?? []), ...replaced])].slice(0, MAX_EXDATES);
				}
				if (existing) {
					this.updateEvent(existing.id, input);
					updated++;
				} else {
					if (room-- <= 0) throw new CalendarError(`You can have up to ${MAX_EVENTS.toLocaleString("en-US")} events`, 409);
					this.createEvent(input, e.uid, true, rid);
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
			return this.sql.exec<Task>(`SELECT ${TASK_COLS} FROM tasks WHERE list_id = ? ${order} LIMIT 5000`, listId).toArray();
		}
		return this.sql.exec<Task>(`SELECT ${TASK_COLS} FROM tasks ${order} LIMIT 5000`).toArray();
	}

	/** Tasks (open and done) due in [fromDay, toDay] (YYYY-MM-DD, inclusive), for the calendar. */
	tasksDue(fromDay: string, toDay: string): Task[] {
		return this.sql.exec<Task>(`SELECT ${TASK_COLS} FROM tasks WHERE due IS NOT NULL AND due >= ? AND due <= ? ORDER BY due, position`, fromDay, toDay).toArray();
	}

	private task(id: string): Task {
		const t = this.sql.exec<Task>(`SELECT ${TASK_COLS} FROM tasks WHERE id = ?`, id).toArray()[0];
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
			"INSERT INTO tasks (id, list_id, title, notes, due, completed_at, starred, position, created_at, updated_at, search) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)",
			id,
			t.list_id,
			t.title,
			t.notes ?? "",
			t.due ?? null,
			t.starred ? 1 : 0,
			(top ?? 1) - 1,
			now,
			now,
			taskSearch(t),
		);
		return this.task(id);
	}

	updateTask(id: string, p: TaskPatch): Task {
		const cur = this.task(id);
		if (p.list_id && p.list_id !== cur.list_id) this.taskList(p.list_id);
		const completed_at = p.completed === undefined ? cur.completed_at : p.completed ? (cur.completed_at ?? Date.now()) : null;
		this.sql.exec(
			"UPDATE tasks SET list_id = ?, title = ?, notes = ?, due = ?, completed_at = ?, starred = ?, position = ?, search = ?, updated_at = ? WHERE id = ?",
			p.list_id ?? cur.list_id,
			p.title ?? cur.title,
			p.notes ?? cur.notes,
			p.due === undefined ? cur.due : p.due,
			completed_at,
			p.starred === undefined ? cur.starred : p.starred ? 1 : 0,
			p.position ?? cur.position,
			taskSearch({ title: p.title ?? cur.title, notes: p.notes ?? cur.notes }),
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
