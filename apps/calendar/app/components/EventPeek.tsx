import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import EventIcon from "@mui/icons-material/EventOutlined";
import LocationOnOutlinedIcon from "@mui/icons-material/LocationOnOutlined";
import NotesIcon from "@mui/icons-material/Notes";
import PublicIcon from "@mui/icons-material/Public";
import RepeatIcon from "@mui/icons-material/Repeat";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Popover from "@mui/material/Popover";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { canonicalZone, dayKeyIn } from "shared/dates";
import { createEvent, deleteOccurrence, localZone } from "~/lib/actions";
import { describeRule, formatTime, formatWhen, seriesStartDay } from "~/lib/format";
import { usePrefs } from "~/lib/prefs";
import { toastError, useUi } from "~/lib/ui";

/** Plain text with web addresses made into links (descriptions often carry meeting links). */
function Linked({ text }: { text: string }) {
	const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
	return (
		<>
			{parts.map((p, i) =>
				i % 2 ? (
					<Link key={i} href={p} target="_blank" rel="noopener noreferrer" sx={{ wordBreak: "break-all" }}>
						{p}
					</Link>
				) : (
					p
				),
			)}
		</>
	);
}

/** "9am – 10am in Europe/Berlin" for an event set in another time zone than the viewer's. */
function zoneNote(start: number, end: number, tz: string, use24h: boolean): string {
	try {
		// Name the day there when it isn't the viewer's day ("Tue 9am – 10am in Europe/Berlin").
		const day = dayKeyIn(start, tz) !== dayKeyIn(start) ? `${new Date(start).toLocaleDateString(undefined, { weekday: "short", timeZone: tz })} ` : "";
		return `${day}${formatTime(start, use24h, tz)} – ${formatTime(end, use24h, tz)} in ${tz.replace(/_/g, " ")}`;
	} catch {
		return tz;
	}
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
	return (
		<Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
			<Box sx={{ color: "text.secondary", display: "flex", pt: 0.25 }}>{icon}</Box>
			<Box sx={{ minWidth: 0, flex: 1 }}>{children}</Box>
		</Stack>
	);
}

/** The card that opens when an event is clicked: details, edit, duplicate, delete. */
export function EventPeek() {
	const peek = useUi((s) => s.peek);
	const use24h = usePrefs((p) => p.use24h);
	const qc = useQueryClient();
	if (!peek) return null;
	const { occ } = peek;
	const close = () => useUi.getState().setPeek(null);
	const ev = occ.ev;
	// Open beside the event, on whichever side has room, so it doesn't cover it.
	const r = peek.anchor.isConnected ? peek.anchor.getBoundingClientRect() : null;
	const side = r && window.innerWidth - r.right < 420 && r.left > window.innerWidth - r.right ? "left" : "right";
	return (
		<Popover
			open
			anchorEl={peek.anchor}
			onClose={close}
			anchorOrigin={{ vertical: "center", horizontal: side }}
			transformOrigin={{ vertical: "center", horizontal: side === "left" ? "right" : "left" }}
			slotProps={{ paper: { role: "dialog", "aria-label": "Event details", sx: { width: 400, maxWidth: "calc(100vw - 32px)", borderRadius: 4, boxShadow: 8 } } }}
		>
			<Stack direction="row" sx={{ justifyContent: "flex-end", px: 1, pt: 1 }}>
				<Tooltip title="Edit event">
					<IconButton aria-label="Edit event" onClick={() => useUi.getState().openDraft({ kind: "edit", occ })}>
						<EditOutlinedIcon fontSize="small" />
					</IconButton>
				</Tooltip>
				<Tooltip title="Duplicate">
					<IconButton
						aria-label="Duplicate"
						onClick={() => {
							close();
							createEvent(qc, { calendar_id: ev.calendar_id, title: ev.title, description: ev.description, location: ev.location, all_day: !!ev.all_day, start: occ.start, end: occ.end, rrule: null, tz: ev.tz }).catch(toastError);
						}}
					>
						<ContentCopyIcon fontSize="small" />
					</IconButton>
				</Tooltip>
				<Tooltip title="Delete event">
					<IconButton
						aria-label="Delete event"
						onClick={() => {
							close();
							void deleteOccurrence(qc, occ);
						}}
					>
						<DeleteOutlineIcon fontSize="small" />
					</IconButton>
				</Tooltip>
				<Tooltip title="Close">
					<IconButton aria-label="Close" onClick={close}>
						<CloseIcon fontSize="small" />
					</IconButton>
				</Tooltip>
			</Stack>
			<Stack spacing={1.5} sx={{ px: 3, pb: 3 }}>
				<Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
					<Box sx={{ width: 16, height: 16, borderRadius: 1, bgcolor: occ.cal.color, mt: 0.75, flexShrink: 0 }} />
					<Box sx={{ minWidth: 0 }}>
						<Typography variant="h6" sx={{ fontWeight: 400, lineHeight: 1.3, wordBreak: "break-word" }}>
							{ev.title}
						</Typography>
						<Typography variant="body2" color="text.secondary">
							{formatWhen(occ, use24h)}
						</Typography>
					</Box>
				</Stack>
				{!occ.allDay && ev.tz && canonicalZone(ev.tz) !== canonicalZone(localZone() ?? "UTC") && (
					<Line icon={<PublicIcon fontSize="small" />}>
						<Typography variant="body2">{zoneNote(occ.start, occ.end, ev.tz, use24h)}</Typography>
					</Line>
				)}
				{ev.rrule && (
					<Line icon={<RepeatIcon fontSize="small" />}>
						<Typography variant="body2">{describeRule(ev.rrule, seriesStartDay(ev), occ.allDay, ev.tz)}</Typography>
					</Line>
				)}
				{ev.location && (
					<Line icon={<LocationOnOutlinedIcon fontSize="small" />}>
						<Typography variant="body2" sx={{ wordBreak: "break-word" }}>
							<Linked text={ev.location} />
						</Typography>
					</Line>
				)}
				{ev.description && (
					<Line icon={<NotesIcon fontSize="small" />}>
						<Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 240, overflow: "auto" }}>
							<Linked text={ev.description} />
						</Typography>
					</Line>
				)}
				<Line icon={<EventIcon fontSize="small" />}>
					<Typography variant="body2">{occ.cal.name}</Typography>
				</Line>
			</Stack>
		</Popover>
	);
}
