import AccessTimeIcon from "@mui/icons-material/AccessTime";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EventIcon from "@mui/icons-material/EventOutlined";
import LocationOnOutlinedIcon from "@mui/icons-material/LocationOnOutlined";
import NotesIcon from "@mui/icons-material/Notes";
import PublicIcon from "@mui/icons-material/Public";
import Autocomplete from "@mui/material/Autocomplete";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { addDays, DAY_MS, dayKey, dayKeyToUtc, isDayKey, parseDayKey, utcDayKey, wallTime, zonedToUtc, zoneOffset } from "shared/dates";
import { MAX_TEXT, MAX_TITLE } from "shared/types";
import { createEvent, deleteOccurrence, localZone, saveOccurrence } from "~/lib/actions";
import { formatTime } from "~/lib/format";
import type { EventInput } from "~/lib/api";
import { useCalendars } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { type Draft, toastError, useUi } from "~/lib/ui";
import { RepeatPicker } from "./RepeatPicker";

type Form = {
	title: string;
	calendar_id: string;
	allDay: boolean;
	startDay: string;
	startTime: string;
	endDay: string;
	endTime: string;
	rrule: string | null;
	location: string;
	description: string;
	/** IANA zone the day and time fields are in (timed events). */
	tz: string;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The browser's zone, or UTC if it won't say. */
function ownZone(): string {
	return localZone() ?? "UTC";
}

/** An instant's day (YYYY-MM-DD) and time (HH:MM) on `tz`'s clock. */
function wallFields(ms: number, tz: string): { day: string; time: string } {
	const w = wallTime(ms, tz);
	return { day: `${String(w.y).padStart(4, "0")}-${pad2(w.m)}-${pad2(w.d)}`, time: `${pad2(w.h)}:${pad2(w.mi)}` };
}

function initialForm(d: Draft, defaultCalendar: string): Form {
	if (d.kind === "new") {
		const tz = ownZone();
		const s = wallFields(d.start, tz);
		const e = wallFields(d.end, tz);
		return {
			title: d.title ?? "",
			calendar_id: defaultCalendar,
			allDay: d.allDay,
			startDay: d.allDay ? utcDayKey(d.start) : s.day,
			// Switching an all-day draft to timed starts at 9:00, as an edited one does.
			startTime: d.allDay ? "09:00" : s.time,
			endDay: d.allDay ? utcDayKey(d.end - DAY_MS) : e.day,
			endTime: d.allDay ? "10:00" : e.time,
			rrule: null,
			location: "",
			description: "",
			tz,
		};
	}
	const { occ } = d;
	// The times show on the event's own clock, so a Berlin meeting reads 9:00 here too.
	const tz = occ.ev.tz || ownZone();
	const s = wallFields(occ.start, tz);
	const e = wallFields(occ.end, tz);
	return {
		title: occ.ev.title,
		calendar_id: occ.ev.calendar_id,
		allDay: occ.allDay,
		startDay: occ.allDay ? utcDayKey(occ.start) : s.day,
		startTime: occ.allDay ? "09:00" : s.time,
		endDay: occ.allDay ? utcDayKey(occ.end - DAY_MS) : e.day,
		endTime: occ.allDay ? "10:00" : e.time,
		rrule: occ.ev.rrule,
		location: occ.ev.location,
		description: occ.ev.description,
		tz,
	};
}

function toTimes(f: Form): { start: number; end: number } | null {
	if (!isDayKey(f.startDay) || !isDayKey(f.endDay)) return null;
	if (f.allDay) return { start: dayKeyToUtc(f.startDay), end: dayKeyToUtc(f.endDay) + DAY_MS };
	const at = (day: string, time: string) => {
		const [y, mo, d] = day.split("-").map(Number);
		const [h, m] = time.split(":").map(Number);
		return zonedToUtc(y, mo, d, h || 0, m || 0, 0, f.tz);
	};
	return { start: at(f.startDay, f.startTime), end: at(f.endDay, f.endTime) };
}

/** Every zone the browser knows (plus `current`, if it isn't one of them). */
function zoneList(current: string): string[] {
	let zones: string[] = [];
	try {
		zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
	} catch {}
	if (!zones.includes("UTC")) zones = [...zones, "UTC"];
	return zones.includes(current) ? zones : [current, ...zones];
}

/** "GMT+01:00" for a zone at an instant. */
function gmtLabel(tz: string, at: number): string {
	const m = Math.round(zoneOffset(at, tz) / 60_000);
	const a = Math.abs(m);
	return `GMT${m < 0 ? "-" : "+"}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
}

/** Pick the zone the event's times are in; searchable by city or offset. */
function ZonePicker({ value, onChange, at }: { value: string; onChange: (tz: string) => void; at: number }) {
	const own = ownZone();
	// Offsets for the event's day; recomputed only when that day changes.
	const day = Math.floor(at / DAY_MS);
	const options = useMemo(() => {
		const list = zoneList(value).map((tz) => ({ tz, gmt: gmtLabel(tz, day * DAY_MS), offset: zoneOffset(day * DAY_MS, tz) }));
		return list.sort((a, b) => Number(b.tz === own) - Number(a.tz === own) || a.offset - b.offset || a.tz.localeCompare(b.tz));
	}, [value, own, day]);
	const name = (tz: string) => tz.replace(/_/g, " ");
	return (
		<Autocomplete
			size="small"
			disableClearable
			options={options}
			value={options.find((o) => o.tz === value) ?? options[0]}
			onChange={(_, o) => o && onChange(o.tz)}
			isOptionEqualToValue={(a, b) => a.tz === b.tz}
			getOptionLabel={(o) => `(${o.gmt}) ${name(o.tz)}`}
			filterOptions={(opts, { inputValue }) => {
				const q = inputValue.trim().toLowerCase().replace(/[\s_]+/g, " ");
				return q ? opts.filter((o) => `${o.gmt} ${name(o.tz)}`.toLowerCase().includes(q)) : opts;
			}}
			renderOption={(props, o) => (
				<li {...props} key={o.tz}>
					<Typography variant="body2" sx={{ color: "text.secondary", minWidth: 96 }}>
						{o.gmt}
					</Typography>
					<Typography variant="body2">
						{name(o.tz)}
						{o.tz === own ? " (your time zone)" : ""}
					</Typography>
				</li>
			)}
			renderInput={(params) => <TextField {...params} label="Time zone" />}
			sx={{ minWidth: 260, flex: 1 }}
		/>
	);
}

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
	return (
		<Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
			<Box sx={{ color: "text.secondary", pt: 1, display: "flex" }}>{icon}</Box>
			<Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
		</Stack>
	);
}

/** Create or edit an event. Mounted while `useUi().draft` is set. */
export function EventDialog() {
	const draft = useUi((s) => s.draft);
	if (!draft) return null;
	return <EventForm key={draft.kind === "edit" ? `${draft.occ.ev.id}:${draft.occ.key}` : `new:${draft.start}`} draft={draft} />;
}

function EventForm({ draft }: { draft: Draft }) {
	const close = () => useUi.getState().openDraft(null);
	const qc = useQueryClient();
	const phone = useMediaQuery("(max-width:599.95px)");
	const calendars = useCalendars().data ?? [];
	const fallback = calendars.find((c) => !c.hidden)?.id ?? calendars[0]?.id ?? "";
	const [f, setF] = useState<Form>(() => initialForm(draft, fallback));
	const [busy, setBusy] = useState(false);
	const use24h = usePrefs((p) => p.use24h);
	const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((cur) => ({ ...cur, [k]: v }));
	const calendarId = f.calendar_id || fallback;
	const times = toTimes(f);
	const invalid = !times || times.end < times.start || (f.allDay && times.end <= times.start);
	const color = calendars.find((c) => c.id === calendarId)?.color;

	// Moving the start keeps the event's length, as in Google Calendar.
	const moveStart = (day: string, time: string) => {
		setF((cur) => {
			const before = toTimes(cur);
			const next = { ...cur, startDay: day, startTime: time };
			const after = toTimes(next);
			if (!before || !after) return next;
			const len = before.end - before.start;
			if (cur.allDay) {
				next.endDay = utcDayKey(after.start + len - DAY_MS);
			} else {
				const end = wallFields(after.start + len, cur.tz);
				next.endDay = end.day;
				next.endTime = end.time;
			}
			return next;
		});
	};

	const save = async () => {
		if (busy || !times || invalid || !calendarId) return;
		const input: EventInput = {
			calendar_id: calendarId,
			title: f.title.trim(),
			description: f.description,
			location: f.location.trim(),
			all_day: f.allDay,
			start: times.start,
			end: times.end,
			rrule: f.rrule,
			tz: f.allDay ? null : f.tz,
		};
		setBusy(true);
		try {
			const done = draft.kind === "new" ? (await createEvent(qc, input), true) : await saveOccurrence(qc, draft.occ, input);
			if (done) close();
		} catch (e) {
			toastError(e);
		} finally {
			setBusy(false);
		}
	};

	const remove = async () => {
		if (draft.kind !== "edit") return;
		if (await deleteOccurrence(qc, draft.occ)) close();
	};

	const startDate = parseDayKey(isDayKey(f.startDay) ? f.startDay : dayKey(new Date()));

	return (
		<Dialog
			open
			onClose={close}
			fullScreen={phone}
			fullWidth
			maxWidth="sm"
			aria-label={draft.kind === "new" ? "New event" : "Edit event"}
			slotProps={{ paper: { sx: { borderRadius: phone ? 0 : 4 } } }}
		>
			<Stack direction="row" sx={{ alignItems: "center", px: 1, pt: 1 }}>
				<IconButton aria-label="Close" onClick={close}>
					<CloseIcon />
				</IconButton>
				<Box sx={{ flex: 1 }} />
				{draft.kind === "edit" && (
					<IconButton aria-label="Delete event" onClick={() => void remove()}>
						<DeleteOutlineIcon />
					</IconButton>
				)}
			</Stack>
			<DialogContent sx={{ pt: 0 }}>
				<Stack spacing={2.5}>
					<TextField
						autoFocus
						variant="standard"
						placeholder="Add title"
						value={f.title}
						onChange={(e) => set("title", e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
								e.preventDefault();
								void save();
							}
						}}
						slotProps={{ htmlInput: { maxLength: MAX_TITLE, "aria-label": "Title" }, input: { sx: { fontSize: 24, pl: 6 } } }}
					/>
					<Row icon={<AccessTimeIcon />}>
						<Stack spacing={1.5}>
							<Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" } }}>
								<TextField size="small" type="date" label="Starts" value={f.startDay} onChange={(e) => moveStart(e.target.value, f.startTime)} slotProps={{ inputLabel: { shrink: true } }} />
								{!f.allDay && <TextField size="small" type="time" aria-label="Start time" value={f.startTime} onChange={(e) => moveStart(f.startDay, e.target.value)} slotProps={{ htmlInput: { step: 300, "aria-label": "Start time" } }} />}
								<Typography sx={{ display: { xs: "none", sm: "block" }, color: "text.secondary" }}>–</Typography>
								<TextField size="small" type="date" label="Ends" value={f.endDay} onChange={(e) => set("endDay", e.target.value)} slotProps={{ inputLabel: { shrink: true } }} error={invalid} />
								{!f.allDay && <TextField size="small" type="time" value={f.endTime} onChange={(e) => set("endTime", e.target.value)} error={invalid} slotProps={{ htmlInput: { step: 300, "aria-label": "End time" } }} />}
							</Stack>
							{invalid && (
								<Typography variant="caption" color="error">
									{times ? "The event ends before it starts." : "Pick a start and end date."}
								</Typography>
							)}
							<Stack direction="row" spacing={2} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
								<FormControlLabel
									control={
										<Switch
											checked={f.allDay}
											onChange={(e) => {
												const allDay = e.target.checked;
												setF((cur) => {
													// A timed event that crosses midnight keeps its days; a same-day one stays one day.
													const next = { ...cur, allDay };
													if (!allDay && cur.startDay === cur.endDay && cur.startTime >= cur.endTime) {
														const h = Number(cur.startTime.slice(0, 2));
														next.endTime = h >= 23 ? "23:59" : `${String(h + 1).padStart(2, "0")}${cur.startTime.slice(2)}`;
													}
													return next;
												});
											}}
										/>
									}
									label="All day"
								/>
								<RepeatPicker value={f.rrule} onChange={(r) => set("rrule", r)} start={startDate} allDay={f.allDay} tz={f.allDay ? null : f.tz} />
							</Stack>
							{!f.allDay && (
								<Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
									<PublicIcon fontSize="small" sx={{ color: "text.secondary" }} />
									{/* Changing the zone keeps the times as typed: 9:00 stays 9:00, in the new zone. */}
									<ZonePicker value={f.tz} onChange={(tz) => set("tz", tz)} at={times?.start ?? Date.now()} />
								</Stack>
							)}
							{!f.allDay && times && !invalid && (
								<Typography variant="caption" color="text.secondary">
									{Math.round((times.end - times.start) / 60_000)} min
									{f.tz !== ownZone() && ` · ${formatTime(times.start, use24h)} – ${formatTime(times.end, use24h)} your time`}
								</Typography>
							)}
						</Stack>
					</Row>
					<Row icon={<LocationOnOutlinedIcon />}>
						<TextField fullWidth size="small" placeholder="Add location" value={f.location} onChange={(e) => set("location", e.target.value)} slotProps={{ htmlInput: { maxLength: MAX_TITLE, "aria-label": "Location" } }} />
					</Row>
					<Row icon={<NotesIcon />}>
						<TextField fullWidth multiline minRows={3} maxRows={10} size="small" placeholder="Add description" value={f.description} onChange={(e) => set("description", e.target.value)} slotProps={{ htmlInput: { maxLength: MAX_TEXT, "aria-label": "Description" } }} />
					</Row>
					<Row icon={<EventIcon sx={{ color }} />}>
						<TextField select fullWidth size="small" label="Calendar" value={calendarId} onChange={(e) => set("calendar_id", e.target.value)}>
							{calendars.map((c) => (
								<MenuItem key={c.id} value={c.id}>
									<Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
										<Box sx={{ width: 12, height: 12, borderRadius: "50%", bgcolor: c.color }} />
										<span>{c.name}</span>
									</Stack>
								</MenuItem>
							))}
						</TextField>
					</Row>
				</Stack>
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={close}>Cancel</Button>
				<Button variant="contained" disabled={busy || invalid || !calendarId} onClick={() => void save()}>
					Save
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/** A new event starting at `start` (ms), as long as the default length. */
export function newEventAt(start: number, allDay = false) {
	const { defaultDuration } = usePrefs.getState();
	if (allDay) {
		const day = dayKeyToUtc(dayKey(new Date(start)));
		useUi.getState().openDraft({ kind: "new", start: day, end: day + DAY_MS, allDay: true });
	} else useUi.getState().openDraft({ kind: "new", start, end: start + defaultDuration * 60_000, allDay: false });
}

/** "Create" with no slot chosen: the next half hour today, or 9:00 on another day. */
export function newEventOn(day: Date) {
	const now = new Date();
	let at: Date;
	if (day.toDateString() === now.toDateString()) {
		at = new Date(now);
		at.setMinutes(now.getMinutes() < 30 ? 30 : 60, 0, 0);
	} else {
		at = addDays(day, 0);
		at.setHours(9, 0, 0, 0);
	}
	newEventAt(at.getTime());
}
