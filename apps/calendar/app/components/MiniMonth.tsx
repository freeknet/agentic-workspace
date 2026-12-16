import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { addMonths, dayKey, parseDayKey, sameDay, startOfMonth } from "shared/dates";
import { formatMonthYear, weekdayName } from "~/lib/format";
import { usePrefs } from "~/lib/prefs";
import { monthDays } from "./MonthView";

/** The small month in the sidebar: pick a day to jump to it. */
export function MiniMonth({ selected, onPick, highlight }: { selected: Date; onPick: (d: Date) => void; highlight?: (d: Date) => boolean }) {
	const weekStart = usePrefs((p) => p.weekStart);
	const [month, setMonth] = useState(() => startOfMonth(selected));
	// Follow the selected day when it changes, not on every render (the Date is new each time).
	const key = dayKey(selected);
	useEffect(() => setMonth(startOfMonth(parseDayKey(key))), [key]);
	const days = monthDays(month, weekStart, true);
	const today = new Date();
	return (
		<Box sx={{ px: 2, pb: 1 }}>
			<Stack direction="row" sx={{ alignItems: "center", pl: 1 }}>
				<Typography variant="body2" sx={{ flex: 1, fontWeight: 500 }}>
					{formatMonthYear(month)}
				</Typography>
				<IconButton size="small" aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))}>
					<ChevronLeftIcon fontSize="small" />
				</IconButton>
				<IconButton size="small" aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))}>
					<ChevronRightIcon fontSize="small" />
				</IconButton>
			</Stack>
			<Box sx={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", textAlign: "center" }}>
				{days.slice(0, 7).map((d) => (
					<Typography key={d.getDay()} variant="caption" sx={{ fontSize: 10, color: "text.secondary", py: 0.5 }}>
						{weekdayName(d.getDay()).slice(0, 1)}
					</Typography>
				))}
				{days.map((d) => {
					const isToday = sameDay(d, today);
					const isSel = sameDay(d, selected);
					const out = d.getMonth() !== month.getMonth();
					return (
						<ButtonBase
							key={d.getTime()}
							onClick={() => onPick(d)}
							aria-label={d.toDateString()}
							aria-current={isToday ? "date" : undefined}
							sx={{
								mx: "auto",
								width: 28,
								height: 28,
								borderRadius: "50%",
								fontSize: 11,
								fontWeight: isToday || highlight?.(d) ? 700 : 400,
								color: isToday ? "primary.contrastText" : out ? "text.disabled" : "text.primary",
								bgcolor: isToday ? "primary.main" : isSel ? "primary.light" : undefined,
								"&:hover": { bgcolor: isToday ? "primary.dark" : "action.hover" },
							}}
						>
							{d.getDate()}
						</ButtonBase>
					);
				})}
			</Box>
		</Box>
	);
}
