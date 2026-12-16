import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Popover from "@mui/material/Popover";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { addDays, sameDay } from "shared/dates";
import { toggleTask } from "~/lib/actions";
import type { Task } from "~/lib/api";
import { formatTime, weekdayName } from "~/lib/format";
import { layoutSpans } from "~/lib/layout";
import { inAllDayRow, type Occ, occId, onDay } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { useUi } from "~/lib/ui";
import { newEventAt } from "./EventDialog";
import { readableOn } from "./colors";
import { TaskChip } from "./TimeGrid";

const HEAD = 28;
const LANE = 22;

type Item = { firstDay: Date; lastDay: Date; occ?: Occ; task?: Task };

function itemsFor(occurrences: Occ[], tasks: Task[]): Item[] {
	const items: Item[] = occurrences.map((occ) => ({ firstDay: occ.firstDay, lastDay: occ.lastDay, occ }));
	for (const task of tasks) {
		const [y, m, d] = (task.due as string).split("-").map(Number);
		const day = new Date(y, m - 1, d);
		items.push({ firstDay: day, lastDay: day, task });
	}
	return items;
}

function OccLine({ occ, use24h, onClick }: { occ: Occ; use24h: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void }) {
	const bar = inAllDayRow(occ);
	return (
		<ButtonBase
			data-occ
			onClick={onClick}
			sx={{
				width: "100%",
				height: LANE - 2,
				justifyContent: "flex-start",
				gap: 0.75,
				px: 0.75,
				borderRadius: 1,
				fontSize: 12,
				whiteSpace: "nowrap",
				overflow: "hidden",
				bgcolor: bar ? occ.cal.color : undefined,
				color: bar ? readableOn(occ.cal.color) : "text.primary",
				fontWeight: bar ? 500 : 400,
				"&:hover": { bgcolor: bar ? occ.cal.color : "action.hover", filter: bar ? "brightness(.95)" : undefined },
			}}
		>
			{!bar && <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: occ.cal.color, flexShrink: 0 }} />}
			{!bar && <Box component="span" sx={{ color: "text.secondary", flexShrink: 0 }}>{formatTime(occ.start, use24h)}</Box>}
			<Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
				{occ.ev.title}
			</Box>
		</ButtonBase>
	);
}

/** Month view: 5 or 6 weeks, events as bars across the days they cover. */
export function MonthView({ month, days, cols, occurrences, tasks, onOpenDay }: { month: Date; days: Date[]; cols: number; occurrences: Occ[]; tasks: Task[]; onOpenDay: (d: Date) => void }) {
	const qc = useQueryClient();
	const navigate = useNavigate();
	const use24h = usePrefs((p) => p.use24h);
	const grid = useRef<HTMLDivElement>(null);
	const [rowHeight, setRowHeight] = useState(120);
	const [more, setMore] = useState<{ day: Date; anchor: HTMLElement } | null>(null);
	const weeks = days.length / cols;

	useEffect(() => {
		const el = grid.current;
		if (!el) return;
		const ro = new ResizeObserver(() => setRowHeight(el.clientHeight / weeks));
		ro.observe(el);
		return () => ro.disconnect();
	}, [weeks]);

	const items = useMemo(() => itemsFor(occurrences, tasks), [occurrences, tasks]);
	const rows = useMemo(() => Array.from({ length: weeks }, (_, w) => layoutSpans(items, days[w * cols], cols)), [items, days, weeks, cols]);
	const fit = Math.max(1, Math.floor((rowHeight - HEAD - 4) / LANE));
	const today = new Date();

	const peek = (occ: Occ) => (e: React.MouseEvent<HTMLElement>) => {
		e.stopPropagation();
		useUi.getState().setPeek({ occ, anchor: e.currentTarget });
	};

	return (
		<Box sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
			<Box sx={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
				{days.slice(0, cols).map((d) => (
					<Typography key={d.getDay()} variant="caption" sx={{ textAlign: "center", fontWeight: 500, color: "text.secondary", py: 0.5, borderLeft: 1, borderColor: "divider", letterSpacing: 0.8 }}>
						{weekdayName(d.getDay(), true).toUpperCase()}
					</Typography>
				))}
			</Box>
			<Box ref={grid} sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateRows: `repeat(${weeks}, 1fr)` }}>
				{rows.map((spans, w) => {
					const weekDays = days.slice(w * cols, w * cols + cols);
					const hidden = weekDays.map((_, c) => spans.filter((s) => s.lane >= fit - 1 && s.startCol <= c && s.endCol >= c).length);
					const overflow = (c: number) => spans.some((s) => s.lane >= fit && s.startCol <= c && s.endCol >= c);
					return (
						<Box key={w} sx={{ position: "relative", display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, borderTop: 1, borderColor: "divider", minHeight: 0, overflow: "hidden" }}>
							{weekDays.map((d) => {
								const isToday = sameDay(d, today);
								const out = d.getMonth() !== month.getMonth();
								return (
									<Box
										key={d.getTime()}
										onClick={(e) => {
											if (!(e.target as HTMLElement).closest("[data-occ],button")) {
												const at = new Date(d);
												at.setHours(9, 0, 0, 0);
												newEventAt(at.getTime());
											}
										}}
										sx={{ borderLeft: 1, borderColor: "divider", cursor: "pointer", bgcolor: out ? "action.hover" : undefined, pt: 0.5, textAlign: "center" }}
									>
										<ButtonBase
											onClick={() => onOpenDay(d)}
											aria-label={d.toDateString()}
											sx={{ minWidth: 24, width: d.getDate() === 1 && !isToday ? "auto" : 24, px: d.getDate() === 1 && !isToday ? 0.75 : 0, height: 24, borderRadius: 3, whiteSpace: "nowrap", fontSize: 12, fontWeight: 500, bgcolor: isToday ? "primary.main" : undefined, color: isToday ? "primary.contrastText" : out ? "text.secondary" : "text.primary", "&:hover": { bgcolor: isToday ? "primary.dark" : "action.selected" } }}
										>
											{d.getDate() === 1 && !isToday ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : d.getDate()}
										</ButtonBase>
									</Box>
								);
							})}
							{spans.map((s) => {
								// The last lane gives way to "N more" if any day the bar covers overflows.
								const many = Array.from({ length: s.endCol - s.startCol + 1 }, (_, i) => s.startCol + i).some(overflow);
								if (s.lane >= fit || (many && s.lane === fit - 1)) return null;
								const style = { position: "absolute", top: HEAD + s.lane * LANE, left: `calc(${(s.startCol / cols) * 100}% + 2px)`, width: `calc(${((s.endCol - s.startCol + 1) / cols) * 100}% - 5px)` } as const;
								if (s.item.task) {
									const t = s.item.task;
									return <TaskChip key={`t:${t.id}`} task={t} sx={{ ...style, height: LANE - 2 }} onToggle={() => void toggleTask(qc, t)} onOpen={() => navigate(`/tasks/${t.list_id}`)} />;
								}
								const occ = s.item.occ as Occ;
								return (
									<Box key={occId(occ)} sx={style}>
										<OccLine occ={occ} use24h={use24h} onClick={peek(occ)} />
									</Box>
								);
							})}
							{weekDays.map((d, c) =>
								overflow(c) ? (
									<ButtonBase
										key={`more:${c}`}
										onClick={(e) => setMore({ day: d, anchor: e.currentTarget })}
										sx={{ position: "absolute", top: HEAD + (fit - 1) * LANE, left: `calc(${(c / cols) * 100}% + 2px)`, width: `calc(${100 / cols}% - 5px)`, height: LANE - 2, justifyContent: "flex-start", px: 0.75, borderRadius: 1, fontSize: 12, fontWeight: 500, "&:hover": { bgcolor: "action.hover" } }}
									>
										{hidden[c]} more
									</ButtonBase>
								) : null,
							)}
						</Box>
					);
				})}
			</Box>
			{more && (
				<Popover open anchorEl={more.anchor} onClose={() => setMore(null)} anchorOrigin={{ vertical: "center", horizontal: "center" }} transformOrigin={{ vertical: "center", horizontal: "center" }} slotProps={{ paper: { role: "dialog", "aria-label": "More events", sx: { width: 240, p: 1.5, borderRadius: 3 } } }}>
					<Stack spacing={0.25}>
						<ButtonBase
							onClick={() => {
								setMore(null);
								onOpenDay(more.day);
							}}
							sx={{ alignSelf: "center", flexDirection: "column", borderRadius: 2, px: 1, mb: 1 }}>
							<Typography variant="caption" color="text.secondary">
								{weekdayName(more.day.getDay(), true).toUpperCase()}
							</Typography>
							<Typography sx={{ fontSize: 24 }}>{more.day.getDate()}</Typography>
						</ButtonBase>
						{tasks
							.filter((t) => t.due && sameDay(new Date(`${t.due}T00:00`), more.day))
							.map((t) => (
								<TaskChip key={t.id} task={t} sx={{ height: LANE - 2 }} onToggle={() => void toggleTask(qc, t)} onOpen={() => navigate(`/tasks/${t.list_id}`)} />
							))}
						{onDay(occurrences, more.day).map((occ) => (
							<OccLine key={occId(occ)} occ={occ} use24h={use24h} onClick={peek(occ)} />
						))}
					</Stack>
				</Popover>
			)}
		</Box>
	);
}

export function monthDays(month: Date, weekStart: number, showWeekends: boolean): Date[] {
	const first = new Date(month.getFullYear(), month.getMonth(), 1);
	const start = addDays(first, -((first.getDay() - weekStart + 7) % 7));
	const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
	const weeks = Math.ceil((Math.round((last.getTime() - start.getTime()) / 86_400_000) + 1) / 7);
	const days: Date[] = [];
	for (let i = 0; i < weeks * 7; i++) days.push(addDays(start, i));
	return showWeekends ? days : days.filter((d) => d.getDay() !== 0 && d.getDay() !== 6);
}
