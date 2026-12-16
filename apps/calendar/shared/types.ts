/** Records shared by the Worker (CalendarDO, API) and the browser. */

export type Calendar = {
	id: string;
	name: string;
	/** #rrggbb */
	color: string;
	/** 1 when the user has unticked it in the sidebar. */
	hidden: number;
	position: number;
	created_at: number;
};

/**
 * One event, or the first occurrence of a repeating series.
 *
 * Timed events: `start`/`end` are instants (ms since the epoch) and the
 * browser shows them in its own time zone. All-day events: `start` is UTC
 * midnight of the first day and `end` UTC midnight of the day after the last
 * (exclusive), so a one-day event spans 86 400 000 ms.
 */
export type CalendarEvent = {
	id: string;
	calendar_id: string;
	title: string;
	description: string;
	location: string;
	all_day: number;
	start: number;
	end: number;
	/** A subset of RFC 5545 RRULE (see shared/recurrence.ts), or null. */
	rrule: string | null;
	/** Original starts (ms) of occurrences removed from the series. */
	exdates: number[];
	/** iCalendar UID, kept so re-importing the same file updates instead of duplicating. */
	uid: string;
	/**
	 * IANA time zone a timed series repeats in (its 9:00 is 9:00 there), or
	 * null to use the viewer's own zone. Ignored for all-day events.
	 */
	tz: string | null;
	/**
	 * Set on an event that replaces one occurrence of a series (a moved or
	 * edited "this event only"): the original start of that occurrence. Such an
	 * event shares the series' `uid`, as RECURRENCE-ID does in iCalendar.
	 */
	recurrence_id: number | null;
	created_at: number;
	updated_at: number;
};

export type TaskList = {
	id: string;
	name: string;
	position: number;
	created_at: number;
};

export type Task = {
	id: string;
	list_id: string;
	title: string;
	notes: string;
	/** Due date as YYYY-MM-DD (a day, not an instant), or null. */
	due: string | null;
	completed_at: number | null;
	starred: number;
	position: number;
	created_at: number;
	updated_at: number;
};

export const MAX_TITLE = 500;
export const MAX_TEXT = 8000;
export const MAX_NAME = 100;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_EVENTS = 5000;

/** Colours offered for calendars (Google Calendar's palette, roughly). */
export const CALENDAR_COLORS = ["#039be5", "#7986cb", "#33b679", "#8e24aa", "#e67c73", "#f6bf26", "#f4511e", "#0b8043", "#3f51b5", "#d50000", "#616161", "#ad1457"];
