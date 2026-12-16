import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { addDays, dayKey, sameDay } from "shared/dates";
import { moveOccurrence, toggleTask } from "~/lib/actions";
import type { Task } from "~/lib/api";
import { formatHour, formatTime, weekdayName } from "~/lib/format";
import { layoutDay, layoutSpans } from "~/lib/layout";
import { inAllDayRow, type Occ, occId, onDay } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { useUi } from "~/lib/ui";
import { newEventAt } from "./EventDialog";
import { readableOn, softFill } from "./colors";

const GUTTER = 64;
const SNAP = 15;
const LANE = 24;

type Drag = { occ: Occ; mode: "move" | "resize"; x0: number; y0: number; moved: boolean; days: number; mins: number; anchor: HTMLElement };
type Sel = { col: number; a: number; b: number };

function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(t);
	}, []);
	return now;
}

/** Day and week views: an all-day row over a 24-hour grid, one column per day. */
export function TimeGrid({ days, occurrences, tasks, onOpenDay }: { days: Date[]; occurrences: Occ[]; tasks: Task[]; onOpenDay: (d: Date) => void }) {
	const qc = useQueryClient();
	const navigate = useNavigate();
	const use24h = usePrefs((p) => p.use24h);
	const compact = usePrefs((p) => p.density) === "compact";
	const HOUR = compact ? 40 : 48;
	const now = useNow();
	const scroller = useRef<HTMLDivElement>(null);
	const columns = useRef<HTMLDivElement>(null);
	const [drag, setDrag] = useState<Drag | null>(null);
	const dragRef = useRef<Drag | null>(null);
	const [sel, setSel] = useState<Sel | null>(null);
	const selRef = useRef<Sel | null>(null);
	const [allDayOpen, setAllDayOpen] = useState(false);

	const first = days[0];
	const n = days.length;
	const spans = useMemo(() => {
		const items: Array<{ firstDay: Date; lastDay: Date; occ?: Occ; task?: Task }> = occurrences.filter(inAllDayRow).map((occ) => ({ firstDay: occ.firstDay, lastDay: occ.lastDay, occ }));
		for (const task of tasks) {
			const [y, m, d] = (task.due as string).split("-").map(Number);
			const day = new Date(y, m - 1, d);
			items.push({ firstDay: day, lastDay: day, task });
		}
		return layoutSpans(items, first, n);
	}, [occurrences, tasks, first, n]);
	const laneCount = Math.max(0, ...spans.map((s) => s.lane + 1));
	const maxLanes = allDayOpen ? laneCount : Math.min(laneCount, 3);

	// Start the day at 7:00, or an hour before now when today is shown.
	useLayoutEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const today = days.some((d) => sameDay(d, new Date()));
		const h = today ? Math.max(0, new Date().getHours() - 1) : 7;
		el.scrollTop = h * HOUR;
	}, [dayKey(first), n, HOUR]);

	const slotAt = (clientX: number, clientY: number) => {
		const r = (columns.current as HTMLDivElement).getBoundingClientRect();
		const col = Math.min(n - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * n)));
		const min = Math.min(24 * 60, Math.max(0, ((clientY - r.top) / HOUR) * 60));
		return { col, min };
	};

	// Pointer moves for dragging events and for selecting a time range.
	useEffect(() => {
		const move = (e: PointerEvent) => {
			const d = dragRef.current;
			if (d) {
				const r = (columns.current as HTMLDivElement).getBoundingClientRect();
				const dx = e.clientX - d.x0;
				const dy = e.clientY - d.y0;
				if (!d.moved && Math.hypot(dx, dy) < 5) return;
				const next = { ...d, moved: true, days: d.mode === "move" ? Math.round(dx / (r.width / n)) : 0, mins: Math.round(((dy / HOUR) * 60) / SNAP) * SNAP };
				dragRef.current = next;
				setDrag(next);
				return;
			}
			const s = selRef.current;
			if (s) {
				const { min } = slotAt(e.clientX, e.clientY);
				const next = { ...s, b: Math.max(s.a + SNAP, Math.ceil(min / SNAP) * SNAP) };
				selRef.current = next;
				setSel(next);
			}
		};
		const up = () => {
			const d = dragRef.current;
			dragRef.current = null;
			if (d) {
				setDrag(null);
				if (!d.moved) {
					useUi.getState().setPeek({ occ: d.occ, anchor: d.anchor });
					return;
				}
				if (!d.days && !d.mins) return;
				const s = new Date(d.occ.start);
				const start = d.mode === "move" ? new Date(s.getFullYear(), s.getMonth(), s.getDate() + d.days, s.getHours(), s.getMinutes() + d.mins).getTime() : d.occ.start;
				const end = d.mode === "move" ? start + (d.occ.end - d.occ.start) : Math.max(d.occ.start + SNAP * 60_000, d.occ.end + d.mins * 60_000);
				void moveOccurrence(qc, d.occ, start, end);
				return;
			}
			const s = selRef.current;
			selRef.current = null;
			if (s) {
				setSel(null);
				const day = days[s.col];
				const at = (m: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m).getTime();
				if (s.b - s.a <= SNAP) {
					// A click: the half hour under the pointer, default length.
					newEventAt(at(Math.floor(s.a / 30) * 30));
				} else useUi.getState().openDraft({ kind: "new", start: at(s.a), end: at(s.b), allDay: false });
			}
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", up);
		return () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", up);
		};
	});

	const startDrag = (e: React.PointerEvent<HTMLElement>, occ: Occ, mode: Drag["mode"]) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		const d: Drag = { occ, mode, x0: e.clientX, y0: e.clientY, moved: false, days: 0, mins: 0, anchor: e.currentTarget.closest("[data-occ]") as HTMLElement };
		dragRef.current = d;
		setDrag(d);
	};

	const today = new Date();
	const nowMin = (now - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 60_000;
	const weekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

	return (
		<Box sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, userSelect: drag || sel ? "none" : undefined }}>
			{/* Day headers */}
			<Box sx={{ display: "flex", overflowY: "hidden", scrollbarGutter: "stable", borderBottom: 1, borderColor: "divider" }}>
				<Box sx={{ width: GUTTER, flexShrink: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", pb: 0.5 }}>
					<Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
						{Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value}
					</Typography>
				</Box>
				<Box sx={{ flex: 1, display: "grid", gridTemplateColumns: `repeat(${n}, 1fr)` }}>
					{days.map((d) => {
						const isToday = sameDay(d, today);
						return (
							<ButtonBase key={d.getTime()} onClick={() => onOpenDay(d)} aria-label={d.toDateString()} sx={{ flexDirection: "column", py: 1, borderRadius: 2, "&:hover .num": { bgcolor: isToday ? undefined : "action.hover" } }}>
								<Typography variant="caption" sx={{ fontWeight: 500, letterSpacing: 0.8, color: isToday ? "primary.main" : "text.secondary" }}>
									{weekdayName(d.getDay(), true).toUpperCase()}
								</Typography>
								<Box className="num" sx={{ width: 44, height: 44, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 24, bgcolor: isToday ? "primary.main" : undefined, color: isToday ? "primary.contrastText" : "text.primary" }}>
									{d.getDate()}
								</Box>
							</ButtonBase>
						);
					})}
				</Box>
			</Box>

			{/* All-day row */}
			<Box sx={{ display: "flex", overflowY: "hidden", scrollbarGutter: "stable", borderBottom: 1, borderColor: "divider", minHeight: 28 }}>
				<Box sx={{ width: GUTTER, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
					{laneCount > 3 && (
						<ButtonBase onClick={() => setAllDayOpen((o) => !o)} sx={{ fontSize: 11, color: "text.secondary", borderRadius: 1, px: 0.5 }}>
							{allDayOpen ? "Less" : `+${laneCount - 3}`}
						</ButtonBase>
					)}
				</Box>
				<Box
					sx={{ flex: 1, position: "relative", height: maxLanes * LANE + 4, display: "grid", gridTemplateColumns: `repeat(${n}, 1fr)` }}
				>
					{days.map((d) => (
						<Box key={d.getTime()} onDoubleClick={() => newEventAt(d.getTime(), true)} onClick={(e) => e.detail === 1 && laneCount === 0 && newEventAt(d.getTime(), true)} sx={{ borderLeft: 1, borderColor: "divider", cursor: "pointer" }} />
					))}
					{spans
						.filter((s) => s.lane < maxLanes)
						.map((s) => {
							const style = { position: "absolute", top: s.lane * LANE + 2, left: `calc(${(s.startCol / n) * 100}% + 2px)`, width: `calc(${((s.endCol - s.startCol + 1) / n) * 100}% - 6px)`, height: LANE - 2 } as const;
							if (s.item.task) {
								const t = s.item.task;
								return <TaskChip key={`t:${t.id}`} task={t} sx={style} onToggle={() => void toggleTask(qc, t)} onOpen={() => navigate(`/tasks/${t.list_id}`)} />;
							}
							const occ = s.item.occ as Occ;
							return (
								<ButtonBase
									key={occId(occ)}
									data-occ
									onClick={(e) => useUi.getState().setPeek({ occ, anchor: e.currentTarget })}
									sx={{ ...style, justifyContent: "flex-start", px: 1, borderRadius: 1, bgcolor: occ.cal.color, color: readableOn(occ.cal.color), fontSize: 12, fontWeight: 500, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}
								>
									<Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
										{s.clippedStart ? "◂ " : ""}
										{!occ.allDay && `${formatTime(occ.start, use24h)} `}
										{occ.ev.title}
									</Box>
								</ButtonBase>
							);
						})}
				</Box>
			</Box>

			{/* Hours */}
			<Box ref={scroller} sx={{ flex: 1, minHeight: 0, overflowY: "auto", scrollbarGutter: "stable", display: "flex", position: "relative" }}>
				<Box sx={{ width: GUTTER, flexShrink: 0, position: "relative", height: 24 * HOUR }}>
					{Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
						<Typography key={h} variant="caption" color="text.secondary" sx={{ position: "absolute", top: h * HOUR - 8, right: 8, fontSize: 10 }}>
							{formatHour(h, use24h)}
						</Typography>
					))}
				</Box>
				<Box
					ref={columns}
					sx={{
						flex: 1,
						position: "relative",
						height: 24 * HOUR,
						display: "grid",
						gridTemplateColumns: `repeat(${n}, 1fr)`,
						backgroundImage: (t) => `linear-gradient(${t.vars?.palette.divider ?? "rgba(0,0,0,.12)"} 1px, transparent 1px)`,
						backgroundSize: `100% ${HOUR}px`,
					}}
				>
					{days.map((d, col) => {
						const dayStart = d.getTime();
						const dayEnd = addDays(d, 1).getTime();
						const timed = onDay(occurrences, d).filter((o) => !inAllDayRow(o));
						const placed = layoutDay(timed, dayStart, dayEnd);
						const isToday = sameDay(d, today);
						return (
							<Box
								key={dayStart}
								onPointerDown={(e) => {
									if (e.button !== 0 || (e.target as HTMLElement).closest("[data-occ]")) return;
									const { min } = slotAt(e.clientX, e.clientY);
									const a = Math.floor(min / SNAP) * SNAP;
									const s = { col, a, b: a + SNAP };
									selRef.current = s;
									setSel(s);
								}}
								sx={{ position: "relative", borderLeft: 1, borderColor: "divider", bgcolor: weekend(d) ? "action.hover" : undefined, touchAction: "pan-y" }}
							>
								{placed.map((p) => {
									const dragging = drag?.moved && drag.occ === p.occ;
									let top = p.top;
									let bottom = p.bottom;
									let shiftCols = 0;
									if (dragging && drag) {
										if (drag.mode === "move") {
											top += drag.mins;
											bottom += drag.mins;
											shiftCols = drag.days;
										} else bottom = Math.max(top + SNAP, bottom + drag.mins);
									}
									const height = ((bottom - top) / 60) * HOUR;
									const short = height < 36;
									const fill = p.occ.cal.color;
									return (
										<Box
											key={occId(p.occ)}
											data-occ
											role="button"
											tabIndex={0}
											aria-label={`${p.occ.ev.title}, ${formatTime(p.occ.start, use24h)}`}
											onPointerDown={(e) => startDrag(e, p.occ, "move")}
											onKeyDown={(e) => {
												if (e.key === "Enter" || e.key === " ") {
													e.preventDefault();
													useUi.getState().setPeek({ occ: p.occ, anchor: e.currentTarget });
												}
											}}
											sx={{
												position: "absolute",
												top: (top / 60) * HOUR + 1,
												height: height - 2,
												left: `calc(${(p.col / p.cols) * 100}% + ${shiftCols * 100}% + 1px)`,
												width: `calc(${(p.span / p.cols) * 100}% - ${p.col + p.span === p.cols ? 8 : 2}px)`,
												bgcolor: fill,
												color: readableOn(fill),
												borderRadius: 1,
												px: 0.75,
												py: short ? 0 : 0.25,
												overflow: "hidden",
												cursor: dragging ? "grabbing" : "pointer",
												boxShadow: dragging ? 6 : p.col > 0 ? "0 0 0 1px var(--mui-palette-background-paper)" : 0,
												opacity: dragging ? 0.85 : 1,
												zIndex: dragging ? 5 : 1,
												fontSize: 12,
												lineHeight: 1.3,
												touchAction: "none",
												"&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 1 },
											}}
										>
											<Box sx={{ fontWeight: 500, whiteSpace: short ? "nowrap" : undefined, overflow: "hidden", textOverflow: "ellipsis" }}>
												{p.occ.ev.title}
												{short && <Box component="span" sx={{ fontWeight: 400 }}>, {formatTime(p.occ.start, use24h)}</Box>}
											</Box>
											{!short && (
												<Box sx={{ opacity: 0.9 }}>
													{formatTime(p.occ.start, use24h)} – {formatTime(p.occ.end, use24h)}
													{p.occ.ev.location && height > 60 ? <Box sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.occ.ev.location}</Box> : null}
												</Box>
											)}
											<Box
												aria-hidden
												onPointerDown={(e) => startDrag(e, p.occ, "resize")}
												sx={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 6, cursor: "ns-resize" }}
											/>
										</Box>
									);
								})}
								{sel?.col === col && (
									<Box sx={{ position: "absolute", left: 1, right: 6, top: (sel.a / 60) * HOUR, height: ((sel.b - sel.a) / 60) * HOUR, bgcolor: "primary.main", color: "primary.contrastText", borderRadius: 1, opacity: 0.85, px: 0.75, fontSize: 12, boxShadow: 4, pointerEvents: "none" }}>
										{formatTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, sel.a), use24h)} – {formatTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, sel.b), use24h)}
									</Box>
								)}
								{isToday && (
									<Box aria-hidden sx={{ position: "absolute", left: -1, right: 0, top: (nowMin / 60) * HOUR, height: 2, bgcolor: "#ea4335", zIndex: 4, pointerEvents: "none", "&::before": { content: '""', position: "absolute", left: -6, top: -5, width: 12, height: 12, borderRadius: "50%", bgcolor: "#ea4335" } }} />
								)}
							</Box>
						);
					})}
				</Box>
			</Box>
		</Box>
	);
}

export function TaskChip({ task, sx, onToggle, onOpen }: { task: Task; sx?: object; onToggle: () => void; onOpen: () => void }) {
	const done = task.completed_at !== null;
	return (
		<Box
			sx={{ ...sx, display: "flex", alignItems: "center", gap: 0.5, borderRadius: 1, border: 1, borderColor: "primary.main", bgcolor: softFill("var(--mui-palette-primary-main)"), color: "text.primary", fontSize: 12, pr: 1, overflow: "hidden" }}
		>
			<ButtonBase aria-label={done ? `Mark "${task.title}" not done` : `Complete "${task.title}"`} onClick={onToggle} sx={{ borderRadius: "50%", p: 0.25, color: "primary.main" }}>
				{done ? <CheckCircleIcon sx={{ fontSize: 16 }} /> : <RadioButtonUncheckedIcon sx={{ fontSize: 16 }} />}
			</ButtonBase>
			<ButtonBase onClick={onOpen} sx={{ flex: 1, minWidth: 0, justifyContent: "flex-start", fontSize: 12, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textDecoration: done ? "line-through" : undefined, opacity: done ? 0.7 : 1 }}>
				<Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
					{task.title}
				</Box>
			</ButtonBase>
		</Box>
	);
}

