import AlarmOnOutlinedIcon from "@mui/icons-material/AlarmOnOutlined";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import ReplyOutlinedIcon from "@mui/icons-material/ReplyOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "~/lib/toast";
import api from "~/services/api";
import type { Followup } from "~/types";

export const FOLLOWUP_CHOICES = [
	{ days: 1, label: "Tomorrow" },
	{ days: 3, label: "In 3 days" },
	{ days: 7, label: "In a week" },
] as const;

/** At 9am, `days` days from `from`: reminders land at the start of a working day. */
export function followupTime(days: number, from = new Date()): Date {
	const d = new Date(from);
	d.setDate(d.getDate() + days);
	d.setHours(9, 0, 0, 0);
	return d;
}

const ago = (iso: string) => {
	const days = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000));
	return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};
const firstName = (recipient: string) => {
	const first = recipient.split(",")[0]?.trim() ?? "";
	return first.replace(/<.*>/, "").trim() || first.split("@")[0] || "them";
};

export function useFollowups(mailboxId: string | undefined) {
	return useQuery({ queryKey: ["followups", mailboxId], queryFn: () => api.listFollowups(mailboxId!), enabled: !!mailboxId, refetchInterval: 5 * 60_000 });
}

/** Compose: "Remind me if no reply" (off, tomorrow, 3 days, a week). */
export function FollowupButton({ value, onChange, disabled }: { value: number | null; onChange: (days: number | null) => void; disabled?: boolean }) {
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const label = value ? `Remind me if no reply: ${FOLLOWUP_CHOICES.find((c) => c.days === value)?.label.toLowerCase()}` : "Remind me if no reply";
	return (
		<>
			<Tooltip title={label}>
				<span>
					<IconButton size="small" aria-label={label} aria-pressed={!!value} disabled={disabled} onClick={(e) => setAnchor(e.currentTarget)} sx={{ color: value ? "primary.main" : undefined, bgcolor: value ? "action.selected" : undefined }}>
						<AlarmOnOutlinedIcon fontSize="small" />
					</IconButton>
				</span>
			</Tooltip>
			<Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ list: { dense: true, "aria-label": "Remind me if no reply" } }}>
				<Typography variant="caption" sx={{ display: "block", px: 2, py: 0.5, color: "text.secondary", fontWeight: 600 }}>
					Remind me if no reply
				</Typography>
				{FOLLOWUP_CHOICES.map((c) => (
					<MenuItem key={c.days} onClick={() => (onChange(c.days), setAnchor(null))}>
						<ListItemIcon>{value === c.days && <CheckIcon fontSize="small" />}</ListItemIcon>
						<ListItemText primary={c.label} secondary={followupTime(c.days).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} />
					</MenuItem>
				))}
				<MenuItem onClick={() => (onChange(null), setAnchor(null))}>
					<ListItemIcon>{!value && <CheckIcon fontSize="small" />}</ListItemIcon>
					<ListItemText primary="Don't remind me" />
				</MenuItem>
			</Menu>
		</>
	);
}

/**
 * Top of the inbox, like Gmail's nudges: conversations with no reply by the
 * time you asked to be reminded, with Follow up and Dismiss.
 */
export function FollowupSection({ mailboxId, onOpen }: { mailboxId: string; onOpen: (emailId: string) => void }) {
	const { data = [] } = useFollowups(mailboxId);
	const qc = useQueryClient();
	const toast = useToast();
	const due = data.filter((f) => f.due);
	if (!due.length) return null;
	const dismiss = async (f: Followup) => {
		await api.clearFollowup(mailboxId, f.email_id).catch(() => null);
		void qc.invalidateQueries({ queryKey: ["followups", mailboxId] });
		toast.add({ title: "Reminder dismissed" });
	};
	return (
		<Box component="section" aria-label="Follow up" sx={{ borderBottom: 1, borderColor: "divider", bgcolor: "color-mix(in srgb, #e8710a 7%, transparent)" }}>
			<Typography variant="caption" sx={{ display: "flex", alignItems: "center", gap: 0.75, px: { xs: 2, md: 2.5 }, pt: 1, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", color: "#e8710a" }}>
				<NotificationsActiveOutlinedIcon sx={{ fontSize: 16 }} /> Follow up
			</Typography>
			{due.map((f) => (
				<Box key={f.thread_id} sx={{ display: "flex", alignItems: "center", gap: 1, px: { xs: 2, md: 2.5 }, py: 0.75, cursor: "pointer", "@media (hover: hover)": { "&:hover": { bgcolor: "action.hover" } } }} onClick={() => onOpen(f.email_id)}>
					<Box sx={{ minWidth: 0, flex: 1 }}>
						<Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
							{f.subject || "(no subject)"}
						</Typography>
						<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
							Sent {ago(f.date)} · no reply from {firstName(f.recipient)}
						</Typography>
					</Box>
					<Button size="small" startIcon={<ReplyOutlinedIcon />} onClick={(e) => (e.stopPropagation(), onOpen(f.email_id))} sx={{ flexShrink: 0 }}>
						Follow up
					</Button>
					<Button size="small" color="inherit" onClick={(e) => (e.stopPropagation(), void dismiss(f))} sx={{ flexShrink: 0, color: "text.secondary" }}>
						Dismiss
					</Button>
				</Box>
			))}
		</Box>
	);
}

/** In a conversation: the reminder that's set (with Cancel), or set one. */
export function FollowupBanner({ mailboxId, emailId, threadId, canSet }: { mailboxId: string; emailId: string; threadId: string; canSet: boolean }) {
	const { data = [] } = useFollowups(mailboxId);
	const qc = useQueryClient();
	const toast = useToast();
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const current = data.find((f) => f.thread_id === threadId);
	const refresh = () => void qc.invalidateQueries({ queryKey: ["followups", mailboxId] });
	if (!current && !canSet) return null;
	if (current) {
		const when = new Date(current.due_at);
		return (
			<Box sx={{ display: "flex", alignItems: "center", gap: 1, mx: { xs: 2, md: 3.5 }, mb: 1.5, px: 1.5, py: 0.75, borderRadius: 2, bgcolor: "color-mix(in srgb, #e8710a 9%, transparent)" }}>
				<AlarmOnOutlinedIcon sx={{ fontSize: 18, color: "#e8710a" }} />
				<Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
					{current.due ? "No reply yet. Time to follow up." : `Reminding you ${when.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} if there's no reply`}
				</Typography>
				<Button
					size="small"
					onClick={async () => {
						await api.clearFollowup(mailboxId, emailId).catch(() => null);
						refresh();
					}}
				>
					{current.due ? "Dismiss" : "Cancel"}
				</Button>
			</Box>
		);
	}
	return (
		<>
			<Button size="small" startIcon={<AlarmOnOutlinedIcon />} onClick={(e) => setAnchor(e.currentTarget)} sx={{ mx: { xs: 2, md: 3.5 }, mb: 1, alignSelf: "flex-start", textTransform: "none" }}>
				Remind me if no reply
			</Button>
			<Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ list: { dense: true } }}>
				{FOLLOWUP_CHOICES.map((c) => (
					<MenuItem
						key={c.days}
						onClick={async () => {
							setAnchor(null);
							try {
								await api.setFollowup(mailboxId, emailId, followupTime(c.days).toISOString());
								refresh();
								toast.add({ title: `We'll remind you ${c.label.toLowerCase()} if there's no reply`, variant: "success" });
							} catch (e) {
								toast.add({ title: e instanceof Error ? e.message : "Could not set the reminder", variant: "error" });
							}
						}}
					>
						<ListItemText primary={c.label} secondary={followupTime(c.days).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} />
					</MenuItem>
				))}
			</Menu>
		</>
	);
}
