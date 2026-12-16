import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { addDays, DAY_MS, dayKey, dayKeyToUtc, parseDayKey, utcDayKey } from "shared/dates";
import { expand } from "shared/recurrence";
import { api, type Calendar, type CalendarEvent, type Task } from "./api";
import { usePrefs } from "./prefs";

/** One occurrence of an event as the views draw it. */
export type Occ = {
	ev: CalendarEvent;
	cal: Calendar;
	start: number;
	end: number;
	/** Original start within its series (=== ev.start for one-off events). */
	key: number;
	allDay: boolean;
	/** First and last local day it covers (all-day events: their UTC days). */
	firstDay: Date;
	lastDay: Date;
};

export function occId(o: Pick<Occ, "ev" | "key">): string {
	return `${o.ev.id}:${o.key}`;
}

export function useCalendars() {
	return useQuery({ queryKey: ["calendars"], queryFn: api.calendars, staleTime: 60_000 });
}

/** Turn an event's occurrences in [from, to) into what the views draw. */
export function occurrencesOf(ev: CalendarEvent, cal: Calendar, from: number, to: number): Occ[] {
	// All-day events live on UTC days; widen the window so a local range sees them.
	const pad = ev.all_day ? DAY_MS : 0;
	return expand(ev, from - pad, to + pad).flatMap((o) => {
		const allDay = !!ev.all_day;
		const firstDay = allDay ? parseDayKey(utcDayKey(o.start)) : new Date(new Date(o.start).setHours(0, 0, 0, 0));
		const lastDay = allDay ? parseDayKey(utcDayKey(o.end - DAY_MS)) : new Date(new Date(Math.max(o.start, o.end - 1)).setHours(0, 0, 0, 0));
		// Re-check against the local window now that the days are known.
		if (firstDay.getTime() >= to || lastDay.getTime() + DAY_MS <= from) return [];
		return [{ ev, cal, start: o.start, end: o.end, key: o.key, allDay, firstDay, lastDay }];
	});
}

/** Everything a calendar view needs for the local days [from, to). */
export function useRange(from: Date, to: Date) {
	const f = from.getTime();
	const t = to.getTime();
	const showTasks = usePrefs((p) => p.showTasks);
	const calendars = useCalendars();
	const events = useQuery({ queryKey: ["events", f, t], queryFn: () => api.events(f, t), placeholderData: keepPreviousData });
	const tasks = useQuery({
		queryKey: ["tasks", "due", dayKey(from), dayKey(addDays(to, -1))],
		queryFn: () => api.tasksDue(dayKey(from), dayKey(addDays(to, -1))),
		enabled: showTasks,
		placeholderData: keepPreviousData,
	});
	const occurrences = useMemo(() => {
		const cals = new Map((calendars.data ?? []).map((c) => [c.id, c]));
		const out: Occ[] = [];
		for (const ev of events.data ?? []) {
			const cal = cals.get(ev.calendar_id);
			if (!cal || cal.hidden) continue;
			out.push(...occurrencesOf(ev, cal, f, t));
		}
		return out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || b.end - b.start - (a.end - a.start));
	}, [events.data, calendars.data, f, t]);
	const dueTasks: Task[] = showTasks ? (tasks.data ?? []) : [];
	return { occurrences, tasks: dueTasks, calendars: calendars.data ?? [], loading: events.isLoading || calendars.isLoading };
}

/** Occurrences touching one local day. */
export function onDay(occs: Occ[], day: Date): Occ[] {
	const t = day.getTime();
	return occs.filter((o) => o.firstDay.getTime() <= t && o.lastDay.getTime() >= t);
}

/** Timed occurrences shorter than a day sit in the time grid; the rest go in the all-day row. */
export function inAllDayRow(o: Occ): boolean {
	return o.allDay || o.end - o.start >= DAY_MS;
}

export { dayKeyToUtc };
