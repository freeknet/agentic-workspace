import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import CheckIcon from "@mui/icons-material/Check";
import EventBusyOutlinedIcon from "@mui/icons-material/EventBusyOutlined";
import LocationOnOutlinedIcon from "@mui/icons-material/LocationOnOutlined";
import PeopleOutlineIcon from "@mui/icons-material/GroupOutlined";
import RepeatIcon from "@mui/icons-material/Repeat";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonGroup from "@mui/material/ButtonGroup";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "~/lib/toast";
import { useMailbox } from "~/queries/mailboxes";
import api from "~/services/api";
import type { Email } from "~/types";
import { buildCopy, buildReply, type IcsEvent, parseIcs, RSVP_WORD, type Rsvp } from "shared/ics";

const isCalendar = (a: { mimetype: string; filename: string }) => /^(text\/calendar|application\/ics)/i.test(a.mimetype) || /\.ics$/i.test(a.filename);

/** The calendar part of a message, if it has one. */
export function calendarAttachment(email: Email) {
	return email.attachments?.find(isCalendar) ?? null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "Thu, Dec 3 · 11:00am – 12:00pm", or "Wed, Dec 24 (all day)". */
function formatWhen(ev: IcsEvent): string {
	if (!ev.start) return "";
	const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
	const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M/i, (_, x) => `${x.toLowerCase()}m`);
	if (ev.allDay) {
		const last = ev.end ? new Date(ev.end.getTime() - 86_400_000) : null;
		return last && last.toDateString() !== ev.start.toDateString() ? `${day(ev.start)} – ${day(last)} (all day)` : `${day(ev.start)} (all day)`;
	}
	if (!ev.end) return `${day(ev.start)} · ${time(ev.start)}`;
	if (ev.end.toDateString() === ev.start.toDateString()) return `${day(ev.start)} · ${time(ev.start)} – ${time(ev.end)}`;
	return `${day(ev.start)} ${time(ev.start)} – ${day(ev.end)} ${time(ev.end)}`;
}

/** Google Calendar's "add event" page, filled in. */
function googleCalendarUrl(ev: IcsEvent): string {
	const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
	const date = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
	const dates = ev.start ? (ev.allDay ? `${date(ev.start)}/${date(ev.end ?? new Date(ev.start.getTime() + 86_400_000))}` : `${utc(ev.start)}/${utc(ev.end ?? ev.start)}`) : "";
	const q = new URLSearchParams({ action: "TEMPLATE", text: ev.summary, dates, details: ev.description.slice(0, 1500), location: ev.location });
	return `https://calendar.google.com/calendar/render?${q}`;
}

function downloadIcs(text: string, name: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "event"}.ics`;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const savedKey = (uid: string) => `rsvp:${uid}`;
function savedAnswer(uid: string | null): Rsvp | null {
	if (!uid) return null;
	try {
		return (localStorage.getItem(savedKey(uid)) as Rsvp | null) ?? null;
	} catch {
		return null;
	}
}

/**
 * Gmail's invite card: what, when (in your time), where and who, with
 * Yes / Maybe / No answers sent to the organiser as a calendar reply, and a
 * button to put it in your own calendar.
 */
export default function InviteCard({ mailboxId, email, mailboxEmail }: { mailboxId: string; email: Email; mailboxEmail?: string }) {
	const att = calendarAttachment(email);
	const { data: mailbox } = useMailbox(mailboxId);
	const toast = useToast();
	const queryClient = useQueryClient();
	const { data: ev } = useQuery({
		queryKey: ["invite", email.id, att?.id],
		queryFn: async () => parseIcs(await (await api.getAttachment(mailboxId, email.id, att!.id)).text()),
		enabled: !!att,
		staleTime: Number.POSITIVE_INFINITY,
	});
	const [answer, setAnswer] = useState<Rsvp | null>(null);
	const [sending, setSending] = useState<Rsvp | null>(null);
	if (!att || !ev) return null;

	const me = (mailboxEmail ?? mailbox?.email ?? "").toLowerCase();
	const mine = ev.attendees.find((a) => a.email === me);
	const fromMe = email.sender.toLowerCase().includes(me) && !!me;
	const current = answer ?? savedAnswer(ev.uid) ?? (mine?.status && mine.status !== "NEEDS-ACTION" ? (mine.status as Rsvp) : null);
	const canAnswer = ev.method === "REQUEST" && !ev.cancelled && !fromMe && !!ev.organizer?.email && !!ev.uid;
	const past = !!ev.end && ev.end.getTime() < Date.now();
	const guests = ev.attendees.filter((a) => a.email !== ev.organizer?.email);

	const rsvp = async (choice: Rsvp) => {
		if (!ev.organizer?.email || !me) return;
		setSending(choice);
		try {
			const name = mailbox?.settings?.fromName || null;
			const ics = buildReply(ev, { email: me, name }, choice);
			const who = name || me;
			const verb = { ACCEPTED: "accepted", TENTATIVE: "tentatively accepted", DECLINED: "declined" }[choice];
			await api.replyToEmail(mailboxId, email.id, {
				to: ev.organizer.email,
				from: name ? { email: me, name } : me,
				subject: `${RSVP_WORD[choice]}: ${ev.summary}`,
				text: `${who} has ${verb} this invitation.\n\n${ev.summary}\n${formatWhen(ev)}${ev.location ? `\n${ev.location}` : ""}`,
				attachments: [{ content: btoa(unescape(encodeURIComponent(ics))), filename: "invite.ics", type: "text/calendar; method=REPLY; charset=UTF-8", disposition: "attachment" }],
			});
			setAnswer(choice);
			try {
				if (ev.uid) localStorage.setItem(savedKey(ev.uid), choice);
			} catch {
				// Private window: the answer just isn't remembered here.
			}
			toast.add({ title: `Replied "${choice === "ACCEPTED" ? "Yes" : choice === "TENTATIVE" ? "Maybe" : "No"}" to ${ev.organizer.name || ev.organizer.email}`, variant: "success" });
			void queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
		} catch {
			toast.add({ title: "Could not send your reply", variant: "error" });
		} finally {
			setSending(null);
		}
	};

	const choice = (value: Rsvp, label: string) => (
		<Button
			onClick={() => void rsvp(value)}
			disabled={!!sending}
			variant={current === value ? "contained" : "outlined"}
			startIcon={current === value ? <CheckIcon /> : undefined}
			aria-pressed={current === value}
		>
			{sending === value ? "Sending…" : label}
		</Button>
	);

	const start = ev.start;
	return (
		<Paper variant="outlined" sx={{ display: "flex", gap: 2, p: 2, borderRadius: 3, mb: 2, maxWidth: 640, opacity: past && !ev.cancelled ? 0.75 : 1 }}>
			{/* Calendar page: month over day, as Gmail shows it. */}
			<Box
				aria-hidden
				sx={{ flexShrink: 0, width: 56, borderRadius: 2, overflow: "hidden", textAlign: "center", border: 1, borderColor: "divider", alignSelf: "flex-start", bgcolor: "background.paper" }}
			>
				<Box sx={{ bgcolor: ev.cancelled ? "text.disabled" : "#1a73e8", color: "#fff", fontSize: 11, fontWeight: 700, py: 0.25, textTransform: "uppercase" }}>
					{start ? start.toLocaleDateString(undefined, { month: "short" }) : <CalendarMonthOutlinedIcon sx={{ fontSize: 14 }} />}
				</Box>
				<Box sx={{ fontSize: 22, fontWeight: 500, lineHeight: 1.6 }}>{start ? start.getDate() : "?"}</Box>
				<Box sx={{ fontSize: 11, color: "text.secondary", pb: 0.5 }}>{start ? start.toLocaleDateString(undefined, { weekday: "short" }) : ""}</Box>
			</Box>

			<Box sx={{ minWidth: 0, flex: 1 }}>
				{ev.cancelled && (
					<Typography variant="caption" sx={{ display: "flex", alignItems: "center", gap: 0.5, color: "error.main", fontWeight: 700, mb: 0.5 }}>
						<EventBusyOutlinedIcon sx={{ fontSize: 16 }} /> This event has been cancelled
					</Typography>
				)}
				<Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.3, textDecoration: ev.cancelled ? "line-through" : "none", overflowWrap: "anywhere" }}>
					{ev.summary}
				</Typography>
				<Typography variant="body2" sx={{ mt: 0.25 }}>
					{formatWhen(ev)}
					{past && !ev.cancelled ? " · Past" : ""}
				</Typography>
				{ev.recurring && (
					<Typography variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
						<RepeatIcon sx={{ fontSize: 16 }} /> Repeats
					</Typography>
				)}
				{ev.location && (
					<Typography variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, mt: 0.25, overflowWrap: "anywhere" }}>
						<LocationOnOutlinedIcon sx={{ fontSize: 16, mt: "2px" }} />
						{/^https?:\/\//i.test(ev.location) ? (
							<Link href={ev.location} target="_blank" rel="noopener noreferrer">
								{ev.location}
							</Link>
						) : (
							<Link href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}`} target="_blank" rel="noopener noreferrer" color="inherit">
								{ev.location}
							</Link>
						)}
					</Typography>
				)}
				{(ev.organizer || guests.length > 0) && (
					<Typography variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, mt: 0.25, overflowWrap: "anywhere" }}>
						<PeopleOutlineIcon sx={{ fontSize: 16, mt: "2px" }} />
						<span>
							{ev.organizer && `${ev.organizer.name || ev.organizer.email} (organiser)`}
							{guests.length > 0 && `${ev.organizer ? ", " : ""}${guests.slice(0, 3).map((g) => (g.email === me ? "you" : g.name || g.email)).join(", ")}${guests.length > 3 ? ` and ${guests.length - 3} more` : ""}`}
						</span>
					</Typography>
				)}

				<Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 1.5 }}>
					{canAnswer && (
						<>
							<Typography variant="body2" sx={{ fontWeight: 500, mr: 0.5 }}>
								Going?
							</Typography>
							<ButtonGroup size="small" aria-label="Reply to the invitation">
								{choice("ACCEPTED", "Yes")}
								{choice("TENTATIVE", "Maybe")}
								{choice("DECLINED", "No")}
							</ButtonGroup>
						</>
					)}
					{!ev.cancelled && (
						<>
							<Button size="small" startIcon={<CalendarMonthOutlinedIcon />} onClick={() => downloadIcs(buildCopy(ev), ev.summary)}>
								Add to calendar
							</Button>
							<Button size="small" href={googleCalendarUrl(ev)} target="_blank" rel="noopener noreferrer">
								Google Calendar
							</Button>
						</>
					)}
				</Box>
				{ev.timeZone && ev.start && !ev.allDay && (
					<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
						Shown in your time zone (organiser: {ev.timeZone.replace(/_/g, " ")})
					</Typography>
				)}
			</Box>
		</Paper>
	);
}
