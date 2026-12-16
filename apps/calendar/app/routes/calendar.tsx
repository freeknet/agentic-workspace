import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useShortcuts } from "@agentic/shell/Shortcuts";
import { useMemo } from "react";
import { Navigate, useNavigate } from "react-router";
import { addDays, dayKey, parseDayKey, startOfDay, startOfMonth } from "shared/dates";
import { AgendaView } from "~/components/AgendaView";
import { newEventOn } from "~/components/EventDialog";
import { MonthView, monthDays } from "~/components/MonthView";
import { TimeGrid } from "~/components/TimeGrid";
import { formatMonthYear } from "~/lib/format";
import { step, useViewState, VIEWS, viewDays, viewPath } from "~/lib/nav";
import { useMounted } from "~/lib/mounted";
import { useRange } from "~/lib/occurrences";
import { usePrefs, type ViewKind } from "~/lib/prefs";

function title(view: ViewKind, days: Date[], date: Date): string {
	if (view === "day") return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
	if (view === "month") return formatMonthYear(date);
	const a = days[0];
	const b = days[days.length - 1];
	if (a.getMonth() === b.getMonth()) return formatMonthYear(a);
	const short = (d: Date) => d.toLocaleDateString(undefined, { month: "short" });
	return a.getFullYear() === b.getFullYear() ? `${short(a)} – ${short(b)} ${b.getFullYear()}` : `${short(a)} ${a.getFullYear()} – ${short(b)} ${b.getFullYear()}`;
}

export default function CalendarRoute() {
	const { view, date, valid } = useViewState();
	const navigate = useNavigate();
	const weekStart = usePrefs((p) => p.weekStart);
	const showWeekends = usePrefs((p) => p.showWeekends);
	const month = startOfMonth(date);
	const key = dayKey(date);
	const days = useMemo(() => {
		const d = parseDayKey(key);
		return view === "month" ? monthDays(startOfMonth(d), weekStart, showWeekends) : viewDays(view, d, weekStart, showWeekends);
	}, [view, key, weekStart, showWeekends]);
	const from = days[0];
	const to = addDays(days[days.length - 1], 1);
	const { occurrences, tasks } = useRange(from, to);

	const go = (v: ViewKind, d: Date) => navigate(viewPath(v, d));
	const openDay = (d: Date) => go("day", d);
	useShortcuts({
		t: () => go(view, startOfDay(new Date())),
		j: () => go(view, step(view, date, 1)),
		n: () => go(view, step(view, date, 1)),
		k: () => go(view, step(view, date, -1)),
		p: () => go(view, step(view, date, -1)),
		d: () => go("day", date),
		w: () => go("week", date),
		m: () => go("month", date),
		a: () => go("agenda", date),
		c: () => newEventOn(view === "day" ? date : startOfDay(new Date())),
	});

	const mounted = useMounted();
	if (!valid) return <Navigate to="/" replace />;

	return (
		<Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", bgcolor: "background.paper", borderRadius: { md: 4 }, overflow: "hidden" }}>
			<Stack direction="row" spacing={1} sx={{ alignItems: "center", px: { xs: 1, sm: 2 }, py: 1, minHeight: 64, flexShrink: 0 }}>
				<Tooltip title={mounted ? new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : ""}>
					<Button variant="outlined" color="inherit" onClick={() => go(view, startOfDay(new Date()))} sx={{ borderRadius: 5, px: 2, borderColor: "divider" }}>
						Today
					</Button>
				</Tooltip>
				<Tooltip title={`Previous ${view === "agenda" ? "period" : view}`}>
					<IconButton aria-label="Previous" onClick={() => go(view, step(view, date, -1))}>
						<ChevronLeftIcon />
					</IconButton>
				</Tooltip>
				<Tooltip title={`Next ${view === "agenda" ? "period" : view}`}>
					<IconButton aria-label="Next" onClick={() => go(view, step(view, date, 1))} sx={{ ml: "0 !important" }}>
						<ChevronRightIcon />
					</IconButton>
				</Tooltip>
				<Typography component="h1" noWrap sx={{ fontSize: { xs: 18, sm: 22 }, flex: 1, minWidth: 0 }}>
					{/* Dates are written in the browser's locale, so only after hydration. */}
					{mounted ? title(view, days, date) : "\u00a0"}
				</Typography>
				<TextField select size="small" value={view} onChange={(e) => go(e.target.value as ViewKind, date)} aria-label="View" slotProps={{ select: { renderValue: (v) => VIEWS[v as ViewKind].label } }} sx={{ minWidth: 120, "& .MuiOutlinedInput-root": { borderRadius: 5 } }}>
					{(Object.keys(VIEWS) as ViewKind[]).map((v) => (
						<MenuItem key={v} value={v}>
							{VIEWS[v].label}
							<Typography component="span" variant="body2" color="text.secondary" sx={{ ml: "auto", pl: 3, "@media (pointer: coarse)": { display: "none" } }}>
								{VIEWS[v].key.toUpperCase()}
							</Typography>
						</MenuItem>
					))}
				</TextField>
			</Stack>
			{!mounted ? (
				<Box sx={{ flex: 1 }} />
			) : view === "month" ? (
				<MonthView month={month} days={days} cols={showWeekends ? 7 : 5} occurrences={occurrences} tasks={tasks} onOpenDay={openDay} />
			) : view === "agenda" ? (
				<AgendaView days={days} occurrences={occurrences} tasks={tasks} onOpenDay={openDay} />
			) : (
				<TimeGrid days={days} occurrences={occurrences} tasks={tasks} onOpenDay={openDay} />
			)}
		</Box>
	);
}
