import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import SearchOffIcon from "@mui/icons-material/SearchOff";
import RepeatIcon from "@mui/icons-material/Repeat";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { EmptyState, ViewHeader } from "@agentic/shell/View";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";
import { DAY_MS, parseDayKey } from "shared/dates";
import { toggleTask } from "~/lib/actions";
import { api } from "~/lib/api";
import { describeRule, formatDayShort, formatWhen, seriesStartDay } from "~/lib/format";
import { occurrencesOf, useCalendars } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { useUi } from "~/lib/ui";

export default function SearchRoute() {
	const [params] = useSearchParams();
	const q = params.get("q")?.trim() ?? "";
	const use24h = usePrefs((p) => p.use24h);
	const calendars = useCalendars().data ?? [];
	const results = useQuery({ queryKey: ["events", "search", q], queryFn: () => api.searchEvents(q), enabled: !!q });
	const tasks = useQuery({ queryKey: ["tasks", "search", q], queryFn: () => api.searchTasks(q), enabled: !!q });
	const lists = new Map((useQuery({ queryKey: ["lists"], queryFn: api.lists }).data ?? []).map((l) => [l.id, l.name]));
	const qc = useQueryClient();
	const navigate = useNavigate();
	const foundTasks = tasks.data ?? [];
	const cals = new Map(calendars.map((c) => [c.id, c]));
	const rows = (results.data ?? []).flatMap((ev) => {
		const cal = cals.get(ev.calendar_id);
		// A series shows as its first occurrence, with its repeat rule.
		if (!cal) return [];
		// Its first occurrence that wasn't removed (within a year), else the series' own start.
		const first = ev.rrule ? occurrencesOf(ev, cal, ev.start - DAY_MS, ev.start + 400 * DAY_MS)[0] : undefined;
		return (first ? [first] : occurrencesOf({ ...ev, rrule: null }, cal, ev.start - DAY_MS, ev.end + DAY_MS).slice(0, 1)).map((o) => ({ ...o, ev }));
	});
	return (
		<Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", bgcolor: "background.paper", borderRadius: { md: 4 }, overflow: "hidden" }}>
			<ViewHeader title={q ? `Results for "${q}"` : "Search"} />
			<Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1, sm: 2 }, pb: 2 }}>
				{(results.isPending || tasks.isPending) && !!q && rows.length === 0 && foundTasks.length === 0 && (
					<Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 2 }}>
						Searching…
					</Typography>
				)}
				{(results.isError || tasks.isError) && (
					<Typography variant="body2" color="error" sx={{ px: 1.5, py: 2 }}>
						Search failed{results.isError ? " for events" : ""}{results.isError && tasks.isError ? " and" : ""}{tasks.isError ? " for tasks" : ""}. Try again in a moment.
					</Typography>
				)}
				{results.isSuccess && tasks.isSuccess && rows.length === 0 && foundTasks.length === 0 && (
					<Box sx={{ py: 8 }}>
						<EmptyState icon={<SearchOffIcon />} title="Nothing found" body="Try other words. Search looks at event titles, places and descriptions, and at task titles and notes." />
					</Box>
				)}
				{rows.length > 0 && foundTasks.length > 0 && (
					<Typography variant="overline" color="text.secondary" sx={{ display: "block", px: 1.5, pt: 1 }}>
						Events
					</Typography>
				)}
				{rows.map((o) => (
					<ButtonBase
						key={o.ev.id}
						data-occ
						onClick={(e) => useUi.getState().setPeek({ occ: o, anchor: e.currentTarget })}
						sx={{ width: "100%", justifyContent: "flex-start", gap: 2, px: 1.5, py: 1, borderRadius: 2, textAlign: "left", borderBottom: 1, borderColor: "divider", "&:hover": { bgcolor: "action.hover" } }}
					>
						<Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: o.cal.color, flexShrink: 0 }} />
						<Stack sx={{ minWidth: 0, flex: 1 }}>
							<Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
								{o.ev.title}
							</Typography>
							<Typography variant="caption" color="text.secondary" noWrap>
								{formatWhen(o, use24h)}
								{o.ev.location ? ` · ${o.ev.location}` : ""}
							</Typography>
						</Stack>
						{o.ev.rrule && (
							<Stack direction="row" spacing={0.5} sx={{ alignItems: "center", color: "text.secondary", display: { xs: "none", sm: "flex" } }}>
								<RepeatIcon fontSize="small" />
								<Typography variant="caption">{describeRule(o.ev.rrule, seriesStartDay(o.ev), o.allDay, o.ev.tz)}</Typography>
							</Stack>
						)}
					</ButtonBase>
				))}
				{foundTasks.length > 0 && (
					<Typography variant="overline" color="text.secondary" sx={{ display: "block", px: 1.5, pt: 2 }}>
						Tasks
					</Typography>
				)}
				{foundTasks.map((t) => {
					const done = t.completed_at !== null;
					return (
						<Stack key={t.id} direction="row" spacing={1} sx={{ alignItems: "center", px: 0.5, borderBottom: 1, borderColor: "divider" }}>
							<IconButton size="small" aria-label={done ? `Mark "${t.title}" not done` : `Complete "${t.title}"`} onClick={() => void toggleTask(qc, t)} sx={{ color: done ? "primary.main" : "text.secondary" }}>
								{done ? <CheckCircleIcon fontSize="small" /> : <RadioButtonUncheckedIcon fontSize="small" />}
							</IconButton>
							<ButtonBase onClick={() => navigate(`/tasks/${t.list_id}`)} sx={{ flex: 1, minWidth: 0, justifyContent: "flex-start", textAlign: "left", py: 1, borderRadius: 2, "&:hover": { bgcolor: "action.hover" } }}>
								<Stack sx={{ minWidth: 0 }}>
									<Typography variant="body2" sx={{ fontWeight: 500, textDecoration: done ? "line-through" : "none", color: done ? "text.secondary" : "text.primary" }} noWrap>
										{t.title}
									</Typography>
									<Typography variant="caption" color="text.secondary" noWrap>
										{[lists.get(t.list_id), t.due ? `Due ${formatDayShort(parseDayKey(t.due))}` : null].filter(Boolean).join(" · ")}
									</Typography>
								</Stack>
							</ButtonBase>
						</Stack>
					);
				})}
			</Box>
		</Box>
	);
}
