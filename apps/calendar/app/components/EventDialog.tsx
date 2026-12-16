import AccessTimeIcon from "@mui/icons-material/AccessTime";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EventIcon from "@mui/icons-material/EventOutlined";
import LocationOnOutlinedIcon from "@mui/icons-material/LocationOnOutlined";
import NotesIcon from "@mui/icons-material/Notes";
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
import { type ReactNode, useState } from "react";
import { addDays, DAY_MS, dayKey, dayKeyToUtc, isDayKey, parseDayKey, utcDayKey } from "shared/dates";
import { MAX_TEXT, MAX_TITLE } from "shared/types";
import { createEvent, deleteOccurrence, saveOccurrence } from "~/lib/actions";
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
};

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

function initialForm(d: Draft, defaultCalendar: string): Form {
	if (d.kind === "new") {
		const s = new Date(d.start);
		const e = new Date(d.end);
		return {
			title: d.title ?? "",
			calendar_id: defaultCalendar,
			allDay: d.allDay,
			startDay: d.allDay ? utcDayKey(d.start) : dayKey(s),
			startTime: hhmm(s),
			endDay: d.allDay ? utcDayKey(d.end - DAY_MS) : dayKey(e),
			endTime: hhmm(e),
			rrule: null,
			location: "",
			description: "",
		};
	}
	const { occ } = d;
	const s = new Date(occ.start);
	const e = new Date(occ.end);
	return {
		title: occ.ev.title,
		calendar_id: occ.ev.calendar_id,
		allDay: occ.allDay,
		startDay: occ.allDay ? utcDayKey(occ.start) : dayKey(s),
		startTime: occ.allDay ? "09:00" : hhmm(s),
		endDay: occ.allDay ? utcDayKey(occ.end - DAY_MS) : dayKey(e),
		endTime: occ.allDay ? "10:00" : hhmm(e),
		rrule: occ.ev.rrule,
		location: occ.ev.location,
		description: occ.ev.description,
	};
}

function toTimes(f: Form): { start: number; end: number } | null {
	if (!isDayKey(f.startDay) || !isDayKey(f.endDay)) return null;
	if (f.allDay) return { start: dayKeyToUtc(f.startDay), end: dayKeyToUtc(f.endDay) + DAY_MS };
	const at = (day: string, time: string) => {
		const [h, m] = time.split(":").map(Number);
		const d = parseDayKey(day);
		d.setHours(h || 0, m || 0, 0, 0);
		return d.getTime();
	};
	return { start: at(f.startDay, f.startTime), end: at(f.endDay, f.endTime) };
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
				const end = new Date(after.start + len);
				next.endDay = dayKey(end);
				next.endTime = hhmm(end);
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
								<RepeatPicker value={f.rrule} onChange={(r) => set("rrule", r)} start={startDate} allDay={f.allDay} />
							</Stack>
							{!f.allDay && times && !invalid && (
								<Typography variant="caption" color="text.secondary">
									{Intl.DateTimeFormat().resolvedOptions().timeZone} · {Math.round((times.end - times.start) / 60_000)} min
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
