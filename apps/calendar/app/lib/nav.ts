import { useParams } from "react-router";
import { addDays, addMonths, dayKey, isDayKey, parseDayKey, startOfDay, startOfMonth, startOfWeek } from "shared/dates";
import { usePrefs, type ViewKind } from "./prefs";

export const VIEWS: Record<ViewKind, { label: string; key: string }> = {
	day: { label: "Day", key: "d" },
	week: { label: "Week", key: "w" },
	month: { label: "Month", key: "m" },
	agenda: { label: "Schedule", key: "a" },
};

export const AGENDA_DAYS = 42;

export function viewPath(view: ViewKind, date: Date): string {
	return `/${view}/${dayKey(date)}`;
}

/** The view and day in the address bar, or the default view of today. */
export function useViewState(): { view: ViewKind; date: Date; valid: boolean } {
	const params = useParams();
	const defaultView = usePrefs((p) => p.defaultView);
	const view = (params.view ?? defaultView) as ViewKind;
	const valid = !params.view || (view in VIEWS && !!params.date && isDayKey(params.date));
	const date = params.date && isDayKey(params.date) ? parseDayKey(params.date) : startOfDay(new Date());
	return { view: view in VIEWS ? view : "week", date, valid };
}

/** The days a view shows. */
export function viewDays(view: ViewKind, date: Date, weekStart: number, showWeekends: boolean): Date[] {
	if (view === "day") return [startOfDay(date)];
	if (view === "agenda") return Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(startOfDay(date), i));
	if (view === "week") {
		const s = startOfWeek(date, weekStart);
		const days = Array.from({ length: 7 }, (_, i) => addDays(s, i));
		return showWeekends ? days : days.filter((d) => d.getDay() !== 0 && d.getDay() !== 6);
	}
	return [];
}

/** Previous / next period. */
export function step(view: ViewKind, date: Date, dir: 1 | -1): Date {
	if (view === "day") return addDays(date, dir);
	if (view === "week") return addDays(date, 7 * dir);
	if (view === "agenda") return addDays(date, AGENDA_DAYS * dir);
	return addMonths(startOfMonth(date), dir);
}
