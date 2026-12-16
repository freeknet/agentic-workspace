import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { addDays, dayKey, dayKeyIn, dayKeyToUtc, endOfDayIn, isDayKey, utcDayKey } from "shared/dates";
import { type Freq, formatRule, parseRule, type Rule } from "shared/recurrence";
import { describe, describeRule, isLastOfMonth, nthOfMonth, weekdayName } from "~/lib/format";

/** The quick choices, Google-Calendar style, for an event starting on `start`. */
function presets(start: Date, allDay: boolean): Array<{ label: string; rrule: string | null }> {
	const dow = start.getDay();
	// A 5th weekday is always the month's last one.
	const n = nthOfMonth(start) === 5 ? -1 : nthOfMonth(start);
	const out: Array<{ label: string; rrule: string | null }> = [
		{ label: "Does not repeat", rrule: null },
		{ label: "Daily", rrule: "FREQ=DAILY" },
		{ label: `Weekly on ${weekdayName(dow)}`, rrule: "FREQ=WEEKLY" },
		{ label: describe({ freq: "MONTHLY", interval: 1, nth: { n, day: dow } }, start, allDay), rrule: formatRule({ freq: "MONTHLY", interval: 1, nth: { n, day: dow } }, allDay) },
	];
	if (isLastOfMonth(start) && n !== -1) out.push({ label: describe({ freq: "MONTHLY", interval: 1, nth: { n: -1, day: dow } }, start, allDay), rrule: formatRule({ freq: "MONTHLY", interval: 1, nth: { n: -1, day: dow } }, allDay) });
	out.push(
		{ label: `Monthly on day ${start.getDate()}`, rrule: "FREQ=MONTHLY" },
		{ label: describe({ freq: "YEARLY", interval: 1 }, start, allDay), rrule: "FREQ=YEARLY" },
		{ label: "Every weekday (Monday to Friday)", rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
	);
	return out;
}

const CUSTOM = "__custom__";
const NONE = "none";

/** "Repeat" select with a Custom… dialog for interval, weekdays and how it ends. */
/** `tz`: the zone a timed series repeats in (its end date is a day there). */
export function RepeatPicker({ value, onChange, start, allDay, tz }: { value: string | null; onChange: (rrule: string | null) => void; start: Date; allDay: boolean; tz?: string | null }) {
	const [custom, setCustom] = useState(false);
	const list = presets(start, allDay);
	const known = list.some((p) => p.rrule === value);
	return (
		<>
			<TextField
				select
				size="small"
				label="Repeat"
				value={known ? (value ?? NONE) : CUSTOM}
				onChange={(e) => {
					if (e.target.value === CUSTOM) setCustom(true);
					else onChange(e.target.value === NONE ? null : e.target.value);
				}}
				sx={{ minWidth: 240 }}
			>
				{list.map((p) => (
					<MenuItem key={p.label} value={p.rrule ?? NONE}>
						{p.label}
					</MenuItem>
				))}
				{!known && <MenuItem value={CUSTOM}>{describeRule(value, start, allDay, tz)}</MenuItem>}
				<MenuItem value={CUSTOM} onClick={() => setCustom(true)}>
					Custom…
				</MenuItem>
			</TextField>
			{custom && (
				<CustomRepeat
					initial={parseRule(value) ?? { freq: "WEEKLY", interval: 1, byDay: [start.getDay()] }}
					start={start}
					allDay={allDay}
					tz={tz}
					onClose={() => setCustom(false)}
					onSave={(r) => {
						setCustom(false);
						onChange(formatRule(r, allDay));
					}}
				/>
			)}
		</>
	);
}

const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

function CustomRepeat({ initial, start, allDay, tz, onClose, onSave }: { initial: Rule; start: Date; allDay: boolean; tz?: string | null; onClose: () => void; onSave: (r: Rule) => void }) {
	const [freq, setFreq] = useState<Freq>(initial.freq);
	const [interval, setInterval] = useState(String(initial.interval));
	const [days, setDays] = useState<number[]>(initial.byDay?.length ? initial.byDay : [start.getDay()]);
	const [monthly, setMonthly] = useState<"day" | "nth">(initial.nth ? "nth" : "day");
	const [ends, setEnds] = useState<"never" | "on" | "after">(initial.count ? "after" : initial.until !== undefined ? "on" : "never");
	const [until, setUntil] = useState(initial.until !== undefined ? (allDay ? utcDayKey(initial.until) : dayKeyIn(initial.until, tz)) : dayKey(addDays(start, 90)));
	const [count, setCount] = useState(String(initial.count ?? 10));
	const n = Number(interval);
	const valid = Number.isInteger(n) && n >= 1 && n <= 999 && (ends !== "after" || (Number(count) >= 1 && Number(count) <= 5000)) && (ends !== "on" || isDayKey(until)) && (freq !== "WEEKLY" || days.length > 0);

	const build = (): Rule => {
		const r: Rule = { freq, interval: n };
		if (freq === "WEEKLY") r.byDay = [...days].sort();
		if (freq === "MONTHLY" && monthly === "nth") r.nth = { n: nthOfMonth(start) === 5 ? -1 : nthOfMonth(start), day: start.getDay() };
		if (ends === "after") r.count = Number(count);
		// Until the end of that day: all-day series store UTC days, timed ones local time.
		if (ends === "on") r.until = allDay ? dayKeyToUtc(until) : endOfDayIn(until, tz);
		return r;
	};

	return (
		<Dialog open onClose={onClose} maxWidth="xs" fullWidth>
			<DialogTitle>Custom recurrence</DialogTitle>
			<DialogContent>
				<Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 1, mb: 2 }}>
					<Typography variant="body2">Repeat every</Typography>
					<TextField size="small" type="number" value={interval} onChange={(e) => setInterval(e.target.value)} sx={{ width: 80 }} slotProps={{ htmlInput: { min: 1, max: 999, "aria-label": "Interval" } }} />
					<TextField select size="small" value={freq} onChange={(e) => setFreq(e.target.value as Freq)} aria-label="Unit">
						<MenuItem value="DAILY">{n === 1 ? "day" : "days"}</MenuItem>
						<MenuItem value="WEEKLY">{n === 1 ? "week" : "weeks"}</MenuItem>
						<MenuItem value="MONTHLY">{n === 1 ? "month" : "months"}</MenuItem>
						<MenuItem value="YEARLY">{n === 1 ? "year" : "years"}</MenuItem>
					</TextField>
				</Stack>
				{freq === "WEEKLY" && (
					<Box sx={{ mb: 2 }}>
						<Typography variant="body2" sx={{ mb: 1 }}>
							Repeat on
						</Typography>
						<ToggleButtonGroup value={days} onChange={(_, v: number[]) => setDays(v)} size="small" aria-label="Weekdays">
							{LETTERS.map((l, i) => (
								<ToggleButton key={i} value={i} aria-label={weekdayName(i)} sx={{ width: 36, borderRadius: "50% !important", border: "0 !important", mx: 0.25 }}>
									{l}
								</ToggleButton>
							))}
						</ToggleButtonGroup>
					</Box>
				)}
				{freq === "MONTHLY" && (
					<TextField select fullWidth size="small" value={monthly} onChange={(e) => setMonthly(e.target.value as "day" | "nth")} sx={{ mb: 2 }}>
						<MenuItem value="day">Monthly on day {start.getDate()}</MenuItem>
						<MenuItem value="nth">{describe({ freq: "MONTHLY", interval: 1, nth: { n: nthOfMonth(start) === 5 ? -1 : nthOfMonth(start), day: start.getDay() } }, start, allDay)}</MenuItem>
					</TextField>
				)}
				<Typography variant="body2">Ends</Typography>
				<RadioGroup value={ends} onChange={(e) => setEnds(e.target.value as typeof ends)}>
					<FormControlLabel value="never" control={<Radio />} label="Never" />
					<Stack direction="row" sx={{ alignItems: "center" }}>
						<FormControlLabel value="on" control={<Radio />} label="On" sx={{ width: 96 }} />
						<TextField size="small" type="date" value={until} disabled={ends !== "on"} onChange={(e) => setUntil(e.target.value)} slotProps={{ htmlInput: { "aria-label": "End date" } }} />
					</Stack>
					<Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 1 }}>
						<FormControlLabel value="after" control={<Radio />} label="After" sx={{ width: 88 }} />
						<TextField size="small" type="number" value={count} disabled={ends !== "after"} onChange={(e) => setCount(e.target.value)} sx={{ width: 90 }} slotProps={{ htmlInput: { min: 1, max: 5000, "aria-label": "Occurrences" } }} />
						<Typography variant="body2">occurrences</Typography>
					</Stack>
				</RadioGroup>
				{valid && (
					<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2 }}>
						{describe(build(), start, allDay, tz)}
					</Typography>
				)}
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={!valid} onClick={() => onSave(build())}>
					Done
				</Button>
			</DialogActions>
		</Dialog>
	);
}
