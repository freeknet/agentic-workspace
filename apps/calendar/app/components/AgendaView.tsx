import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import EventAvailableIcon from "@mui/icons-material/EventAvailableOutlined";
import { EmptyState } from "@agentic/shell/View";
import { useNavigate } from "react-router";
import { sameDay } from "shared/dates";
import { toggleTask } from "~/lib/actions";
import type { Task } from "~/lib/api";
import { formatTime, weekdayName } from "~/lib/format";
import { type Occ, occId, onDay } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { useUi } from "~/lib/ui";
import { TaskChip } from "./TimeGrid";

/** Schedule: the days ahead that have something on, as a list. */
export function AgendaView({ days, occurrences, tasks, onOpenDay }: { days: Date[]; occurrences: Occ[]; tasks: Task[]; onOpenDay: (d: Date) => void }) {
	const use24h = usePrefs((p) => p.use24h);
	const qc = useQueryClient();
	const navigate = useNavigate();
	const today = new Date();
	const rows = days
		.map((d) => ({ d, occs: onDay(occurrences, d), tasks: tasks.filter((t) => t.due && sameDay(new Date(`${t.due}T00:00`), d)) }))
		.filter((r) => r.occs.length || r.tasks.length);
	if (!rows.length) {
		return (
			<Box sx={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
				<EmptyState icon={<EventAvailableIcon />} title="Nothing planned" body="No events in the next few weeks. Click Create to add one." />
			</Box>
		);
	}
	return (
		<Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1, sm: 2 }, pb: 2 }}>
			{rows.map(({ d, occs, tasks: dueTasks }) => {
				const isToday = sameDay(d, today);
				return (
					<Stack key={d.getTime()} direction="row" spacing={2} sx={{ py: 1, borderBottom: 1, borderColor: "divider", alignItems: "flex-start" }}>
						<ButtonBase onClick={() => onOpenDay(d)} sx={{ width: 120, flexShrink: 0, justifyContent: "flex-start", gap: 1, borderRadius: 2, py: 0.5 }}>
							<Box sx={{ width: 32, height: 32, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, bgcolor: isToday ? "primary.main" : undefined, color: isToday ? "primary.contrastText" : "text.primary" }}>{d.getDate()}</Box>
							<Typography variant="caption" sx={{ color: isToday ? "primary.main" : "text.secondary", textAlign: "left", lineHeight: 1.2 }}>
								{d.toLocaleDateString(undefined, { month: "short" }).toUpperCase()}, {weekdayName(d.getDay(), true).toUpperCase()}
							</Typography>
						</ButtonBase>
						<Stack spacing={0.25} sx={{ flex: 1, minWidth: 0, pt: 0.25 }}>
							{dueTasks.map((t) => (
								<TaskChip key={t.id} task={t} sx={{ height: 28, maxWidth: 480 }} onToggle={() => void toggleTask(qc, t)} onOpen={() => navigate(`/tasks/${t.list_id}`)} />
							))}
							{occs.map((o: Occ) => (
								<ButtonBase
									key={occId(o)}
									data-occ
									onClick={(e) => useUi.getState().setPeek({ occ: o, anchor: e.currentTarget })}
									sx={{ justifyContent: "flex-start", gap: 2, px: 1, py: 0.75, borderRadius: 2, textAlign: "left", "&:hover": { bgcolor: "action.hover" } }}
								>
									<Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: o.cal.color, flexShrink: 0 }} />
									<Typography variant="body2" sx={{ width: 140, flexShrink: 0, color: "text.secondary" }}>
										{o.allDay || o.end - o.start >= 86_400_000 ? "All day" : `${formatTime(o.start, use24h)} – ${formatTime(o.end, use24h)}`}
									</Typography>
									<Typography variant="body2" noWrap sx={{ fontWeight: 500, minWidth: 0 }}>
										{o.ev.title}
										{o.ev.location && (
											<Box component="span" sx={{ fontWeight: 400, color: "text.secondary" }}>
												{" "}
												· {o.ev.location}
											</Box>
										)}
									</Typography>
								</ButtonBase>
							))}
						</Stack>
					</Stack>
				);
			})}
		</Box>
	);
}
