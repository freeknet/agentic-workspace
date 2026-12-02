// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import AttachFileOutlinedIcon from "@mui/icons-material/AttachFileOutlined";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import BeachAccessOutlinedIcon from "@mui/icons-material/BeachAccessOutlined";
import ForwardOutlinedIcon from "@mui/icons-material/ForwardOutlined";
import NotificationsOutlinedIcon from "@mui/icons-material/NotificationsOutlined";
import ViewQuiltOutlinedIcon from "@mui/icons-material/ViewQuiltOutlined";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import PaletteOutlinedIcon from "@mui/icons-material/PaletteOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import TuneOutlinedIcon from "@mui/icons-material/TuneOutlined";
import Box from "@mui/material/Box";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import LinearProgress from "@mui/material/LinearProgress";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { formatBytes } from "~/lib/utils";
import { useMailbox, useUpdateMailbox } from "~/queries/mailboxes";
import api from "~/services/api";
import { useToast } from "~/lib/toast";
import { AGENT_MODELS, DEFAULT_AGENT_MODEL } from "shared/ai-models";
import { ACCENTS, DEFAULT_PREFS, FONT_SIZES, SWIPE_CHOICES, usePrefs, type Accent, type Density, type FontSize, type ReadingPane, type SwipeChoice } from "~/lib/prefs";
import { useShellLayout } from "@agentic/shell/layout";
import { ViewHeader } from "@agentic/shell/View";
import { usePushNotifications } from "~/lib/push";
import { useUIStore } from "~/hooks/useUIStore";
import QuickreplyOutlinedIcon from "@mui/icons-material/QuickreplyOutlined";
import { TemplatesSettings } from "~/components/Templates";
import FilterAltOutlinedIcon from "@mui/icons-material/FilterAltOutlined";
import { FiltersSettings } from "~/components/Filters";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { clearOfflineData, usePendingChanges } from "~/lib/offline";
import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";
import { LabelsSettings } from "~/components/Labels";

// Placeholder shown in the textarea when no custom prompt is set.
// The authoritative default prompt lives in workers/agent/index.ts (DEFAULT_SYSTEM_PROMPT).
const PROMPT_PLACEHOLDER = `You are an email assistant that helps manage this inbox. You read emails, draft replies, and help organize conversations.\n\nWrite like a real person. Short, direct, flowing prose. Plain text only.\n\n(Leave empty to use the full built-in default prompt)`;

/** ISO string to a `datetime-local` value in local time. */
function isoToLocal(iso?: string): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `datetime-local` value (local time) to an ISO string, or "" for none. */
function localToIso(local: string): string {
	if (!local) return "";
	const d = new Date(local);
	return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

function Section({
	icon,
	title,
	aside,
	children,
}: {
	icon: ReactNode;
	title: string;
	aside?: ReactNode;
	children: ReactNode;
}) {
	return (
		<Box component="section" id={sectionId(title)} sx={{ ...sectionSx, scrollMarginTop: 56 }}>
			<Box sx={{ mb: 2, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
				<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
					<Box sx={{ display: "flex", width: 32, height: 32, borderRadius: 2, alignItems: "center", justifyContent: "center", bgcolor: "action.hover" }}>{icon}</Box>
					<Typography variant="subtitle2">{title}</Typography>
				</Box>
				{aside}
			</Box>
			{children}
		</Box>
	);
}

/** New-mail notifications on this device (acts at once; not part of Save). */
function NotificationsSection({ mailboxId }: { mailboxId: string | undefined }) {
	const { status, busy, enable, disable } = usePushNotifications(mailboxId);
	const toast = useToast();
	const note: Record<string, string> = {
		unsupported: "This browser can't show notifications from Mail. On iPhone and iPad, add Mail to your Home Screen first.",
		unavailable: "Notifications aren't set up on the server yet.",
		blocked: "Notifications are blocked for this site. Allow them in the browser's site settings, then come back here.",
		off: "Get a notification on this device when new mail arrives, even when Mail is closed.",
		on: "This device is notified when new mail arrives in the inbox.",
	};
	const toggle = async (on: boolean) => {
		try {
			await (on ? enable() : disable());
		} catch (e) {
			toast.add({ title: (e as Error).message || "Couldn't change notifications", variant: "error" });
		}
	};
	return (
		<Section icon={<NotificationsOutlinedIcon fontSize="small" sx={{ color: "#ea4335" }} />} title="Notifications">
			<FormControlLabel
				control={
					<Switch
						checked={status === "on"}
						disabled={busy || !status || status === "unsupported" || status === "unavailable"}
						onChange={(e) => toggle(e.target.checked)}
					/>
				}
				label={<Typography variant="body2">Notify me about new mail on this device</Typography>}
			/>
			{status && (
				<Typography variant="caption" color="text.secondary" sx={captionSx}>
					{note[status]}
				</Typography>
			)}
		</Section>
	);
}

/** Offline reading: what's saved on this device, and clearing it. */
function OfflineSection() {
	const queryClient = useQueryClient();
	const toast = useToast();
	const pending = usePendingChanges();
	const [, force] = useState(0);
	const saved = queryClient
		.getQueryCache()
		.findAll({ queryKey: ["emails"] })
		.filter((q) => q.state.status === "success" && typeof q.queryKey[2] === "string" && q.queryKey[2] !== "thread").length;
	return (
		<Section icon={<CloudOffOutlinedIcon fontSize="small" sx={{ color: "#5f6368" }} />} title="Offline">
			<Typography variant="body2">
				{saved ? `${saved.toLocaleString()} message${saved === 1 ? "" : "s"} saved on this device` : "Nothing saved on this device yet"}
				{pending ? `, ${pending} change${pending === 1 ? "" : "s"} waiting to be sent` : ""}.
			</Typography>
			<Typography variant="caption" color="text.secondary" sx={captionSx}>
				Mail you open, and the newest 25 inbox conversations, are kept for a week so you can read them without a connection. Archive, delete, read, star, snooze and mute work offline and are sent when you reconnect. Signing out clears it.
			</Typography>
			<Button
				size="small"
				variant="outlined"
				sx={{ mt: 1.5 }}
				onClick={async () => {
					await clearOfflineData();
					force((n) => n + 1);
					toast.add({ title: "Offline data cleared" });
				}}
			>
				Clear offline data
			</Button>
		</Section>
	);
}

/** Where things sit: reading pane, sidebar, panel sizes (stored in this browser). */
function LayoutSection() {
	const prefs = usePrefs();
	const collapsed = useShellLayout((s) => s.sidebarCollapsed);
	const setCollapsed = useShellLayout((s) => s.setSidebarCollapsed);
	return (
		<Section icon={<ViewQuiltOutlinedIcon fontSize="small" sx={{ color: "#24c1e0" }} />} title="Layout">
			<Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
				<Box>
					<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>
						Reading pane
					</Typography>
					<ToggleButtonGroup
						exclusive
						value={prefs.readingPane}
						onChange={(_, v: ReadingPane | null) => v && prefs.set("readingPane", v)}
						size="small"
						sx={{ flexWrap: "wrap" }}
					>
						<ToggleButton value="right">Right of the list</ToggleButton>
						<ToggleButton value="below">Below the list</ToggleButton>
						<ToggleButton value="off">No split</ToggleButton>
					</ToggleButtonGroup>
					<Typography variant="caption" color="text.secondary" sx={captionSx}>
						Drag the gap between the list and the message to resize; double-click it to reset. With no split, a message opens in place of the list. On phones a message always opens full screen.
					</Typography>
				</Box>
				<Toggle checked={collapsed} onChange={setCollapsed} label="Collapse the sidebar to icons (the menu button in the header does this too)" />
				<Box>
					<Button
						size="small"
						startIcon={<RestartAltIcon sx={{ fontSize: 14 }} />}
						onClick={() => {
							prefs.set("readingPane", DEFAULT_PREFS.readingPane);
							prefs.set("listWidth", DEFAULT_PREFS.listWidth);
							prefs.set("listHeight", DEFAULT_PREFS.listHeight);
							prefs.set("agentWidth", DEFAULT_PREFS.agentWidth);
							setCollapsed(false);
						}}
					>
						Reset layout
					</Button>
				</Box>
			</Box>
		</Section>
	);
}

function Toggle({
	checked,
	onChange,
	label,
}: {
	checked: boolean;
	onChange: (v: boolean) => void;
	label: string;
}) {
	return (
		<FormControlLabel
			control={<Switch checked={checked} onChange={(e) => onChange(e.target.checked)} size="small" />}
			label={<Typography variant="body2">{label}</Typography>}
			sx={{ alignItems: "flex-start", ml: 0, "& .MuiFormControlLabel-label": { pt: 0.5 } }}
		/>
	);
}

function UsageBar({ value, max, label }: { value: number; max: number; label: string }) {
	const pct = Math.min(100, max > 0 ? (value / max) * 100 : 0);
	const color = pct > 90 ? "error" : pct > 70 ? "warning" : "primary";
	return (
		<LinearProgress
			variant="determinate"
			value={pct}
			color={color}
			aria-label={label}
			sx={{ height: 8, borderRadius: 1 }}
		/>
	);
}

const captionSx = { display: "block", mt: 0.5 };
/** Anchor id for a settings section title. */
const sectionId = (title: string) => `settings-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
/** The jump chips: section titles with their colour. */
const SETTINGS_SECTIONS: [string, string][] = [
	["Account", "#5f6368"],
	["Appearance", "#f538a0"],
	["Layout", "#24c1e0"],
	["Behaviour", "#4285f4"],
	["Notifications", "#ea4335"],
	["Signature", "#fa7b17"],
	["Filters", "#34a853"],
	["Templates", "#a142f4"],
	["Vacation auto-reply", "#fbbc04"],
	["Forwarding", "#a142f4"],
	["Usage", "#34a853"],
];
/** Smooth-scroll to a section; jump straight there if the smooth scroll didn't run (background tab, reduced motion). */
function jumpTo(id: string) {
	const el = document.getElementById(id);
	if (!el) return;
	el.scrollIntoView({ behavior: "smooth", block: "start" });
	const before = el.getBoundingClientRect().top;
	setTimeout(() => {
		if (Math.abs(el.getBoundingClientRect().top - before) < 2 && before > 120) el.scrollIntoView({ block: "start" });
	}, 450);
}
/** Sections are separated by a rule, as in Drive's settings. */
const sectionSx = { py: 3, borderTop: 1, borderColor: "divider", "&:first-of-type": { borderTop: 0, pt: 1 } } as const;

export default function SettingsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const toast = useToast();
	const { data: mailbox } = useMailbox(mailboxId);
	const updateMailboxMutation = useUpdateMailbox();
	const { data: stats } = useQuery({
		queryKey: ["stats", mailboxId],
		queryFn: () => api.getStats(mailboxId!),
		enabled: !!mailboxId,
	});

	const [displayName, setDisplayName] = useState("");
	const [agentPrompt, setAgentPrompt] = useState("");
	const [sigEnabled, setSigEnabled] = useState(false);
	const [sigText, setSigText] = useState("");
	const [arEnabled, setArEnabled] = useState(false);
	const [arSubject, setArSubject] = useState("");
	const [arMessage, setArMessage] = useState("");
	const [arStart, setArStart] = useState("");
	const [arEnd, setArEnd] = useState("");
	const [fwdEnabled, setFwdEnabled] = useState(false);
	const [fwdEmail, setFwdEmail] = useState("");
	const [autoDraft, setAutoDraft] = useState(false);
	const [agentModel, setAgentModel] = useState(DEFAULT_AGENT_MODEL);
	const [isSaving, setIsSaving] = useState(false);
	const prefs = usePrefs();

	// Fill the form once per mailbox: a later refetch (after saving a filter or
	// template) must not overwrite what's being typed.
	const filledFor = useRef<string | null>(null);
	useEffect(() => {
		if (!mailbox || filledFor.current === mailbox.id) return;
		filledFor.current = mailbox.id;
		const st = mailbox.settings;
		setAutoDraft(!!st?.agent?.autoDraft);
		setAgentModel(st?.agent?.model || DEFAULT_AGENT_MODEL);
		setDisplayName(st?.fromName || mailbox.name || "");
		setAgentPrompt(st?.agentSystemPrompt || "");
		setSigEnabled(!!st?.signature?.enabled);
		setSigText(st?.signature?.text || "");
		setArEnabled(!!st?.autoReply?.enabled);
		setArSubject(st?.autoReply?.subject || "");
		setArMessage(st?.autoReply?.message || "");
		setArStart(isoToLocal(st?.autoReply?.startsAt));
		setArEnd(isoToLocal(st?.autoReply?.endsAt));
		setFwdEnabled(!!st?.forwarding?.enabled);
		setFwdEmail(st?.forwarding?.email || "");
	}, [mailbox]);

	// A link to one section (#settings-templates) lands on it once the page has drawn.
	const loaded = !!mailbox;
	useEffect(() => {
		const id = window.location.hash.slice(1);
		if (!loaded || !id) return;
		const raf = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
		return () => cancelAnimationFrame(raf);
	}, [loaded]);

	const handleSave = async () => {
		if (!mailbox || !mailboxId) return;
		if (arEnabled && !arMessage.trim()) {
			toast.add({ title: "Write an auto-reply message first", variant: "error" });
			return;
		}
		const fwd = fwdEmail.trim();
		if (fwdEnabled && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fwd)) {
			toast.add({ title: "Enter the address to forward to", variant: "error" });
			return;
		}
		setIsSaving(true);
		const settings = {
			...mailbox.settings,
			fromName: displayName,
			agentSystemPrompt: agentPrompt.trim() || undefined,
			agent: { autoDraft, model: agentModel },
			// Plain-text signature only; an old HTML version is dropped so the two can't disagree.
			signature: { enabled: sigEnabled, text: sigText },
			autoReply: {
				enabled: arEnabled,
				subject: arSubject,
				message: arMessage,
				startsAt: localToIso(arStart),
				endsAt: localToIso(arEnd),
			},
			forwarding: { enabled: fwdEnabled, email: fwd },
		};
		try {
			await updateMailboxMutation.mutateAsync({ mailboxId, settings });
			toast.add({ title: "Settings saved!" });
		} catch {
			toast.add({ title: "Failed to save settings", variant: "error" });
		} finally {
			setIsSaving(false);
		}
	};

	if (!mailbox) {
		return (
			<Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
				<CircularProgress />
			</Box>
		);
	}

	const isCustomPrompt = agentPrompt.trim().length > 0;

	return (
		<Box sx={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
			<ViewHeader title="Settings">
				<Button
					variant="contained"
					onClick={handleSave}
					disabled={isSaving}
					startIcon={isSaving ? <CircularProgress size={14} color="inherit" /> : undefined}
				>
					Save changes
				</Button>
			</ViewHeader>
			<Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 2, md: 3.5 }, pb: 4 }}>
			{/* Jump to a section; the bar stays in view while scrolling. */}
			<Box
				role="navigation"
				aria-label="Settings sections"
				sx={{ position: "sticky", top: 0, zIndex: 1, bgcolor: "background.paper", display: "flex", gap: 0.75, py: 1.25, mb: 1, overflowX: "auto", maxWidth: 720, scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" }, borderBottom: 1, borderColor: "divider" }}
			>
				{SETTINGS_SECTIONS.map(([label, color]) => (
					<Chip
						key={label}
						label={label}
						size="small"
						variant="outlined"
						icon={<Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color, ml: "8px !important" }} />}
						onClick={() => jumpTo(sectionId(label))}
						sx={{ flexShrink: 0 }}
					/>
				))}
			</Box>
			<Box sx={{ display: "flex", flexDirection: "column", maxWidth: 720 }}>
				<Box component="section" id={sectionId("Account")} sx={{ ...sectionSx, scrollMarginTop: 56 }}>
					<Typography variant="subtitle2" sx={{ mb: 2 }}>
						Account
					</Typography>
					<Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
						<TextField
							label="Display Name"
							value={displayName}
							onChange={(e) => setDisplayName(e.target.value)}
							fullWidth
							size="small"
							// The value arrives after the first render; keep the label up so it never overlaps.
							slotProps={{ inputLabel: { shrink: true } }}
						/>
						<TextField label="Email" type="email" value={mailbox.email} disabled fullWidth size="small" />
					</Box>
				</Box>

				<Section icon={<PaletteOutlinedIcon fontSize="small" sx={{ color: "#f538a0" }} />} title="Appearance">
					<Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
						<Box>
							<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
								Accent colour
							</Typography>
							<ToggleButtonGroup
								exclusive
								value={prefs.accent}
								onChange={(_, v: Accent | null) => v && prefs.set("accent", v)}
								size="small"
								aria-label="Accent colour"
								// Wraps on phones instead of running off the screen.
								sx={{ flexWrap: "wrap", "& .MuiToggleButtonGroup-grouped": { borderRadius: "8px !important", border: 1, borderColor: "divider", m: 0.25 } }}
							>
								{(Object.keys(ACCENTS) as Accent[]).map((key) => (
									<ToggleButton key={key} value={key} aria-label={ACCENTS[key].label} sx={{ gap: 0.75, px: 1.5 }}>
										<Box
											sx={{
												width: 14,
												height: 14,
												borderRadius: "50%",
												bgcolor: ACCENTS[key].light,
											}}
										/>
										{ACCENTS[key].label}
									</ToggleButton>
								))}
							</ToggleButtonGroup>
						</Box>
						<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { sm: "1fr 1fr" } }}>
							<Box>
								<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>
									Row density
								</Typography>
								<ToggleButtonGroup
									exclusive
									value={prefs.density}
									onChange={(_, v: Density | null) => v && prefs.set("density", v)}
									size="small"
									fullWidth
								>
									<ToggleButton value="comfortable">Comfortable</ToggleButton>
									<ToggleButton value="compact">Compact</ToggleButton>
								</ToggleButtonGroup>
							</Box>
							<TextField
								select
								label="Text size"
								value={prefs.fontSize}
								onChange={(e) => prefs.set("fontSize", e.target.value as FontSize)}
								size="small"
							>
								{(Object.keys(FONT_SIZES) as FontSize[]).map((key) => (
									<MenuItem key={key} value={key}>
										{FONT_SIZES[key].label}
									</MenuItem>
								))}
							</TextField>
						</Box>
						<Toggle
							checked={prefs.showSnippets}
							onChange={(v) => prefs.set("showSnippets", v)}
							label="Show a preview line of each message"
						/>
						<Toggle checked={prefs.showAvatars} onChange={(v) => prefs.set("showAvatars", v)} label="Show sender pictures in the list" />
					</Box>
				</Section>

				<LayoutSection />

				<Section icon={<TuneOutlinedIcon fontSize="small" sx={{ color: "#4285f4" }} />} title="Behaviour">
					<Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
						<Toggle
							checked={prefs.confirmBeforeDelete}
							onChange={(v) => prefs.set("confirmBeforeDelete", v)}
							label="Ask before deleting emails"
						/>
						<Toggle
							checked={prefs.markReadOnOpen}
							onChange={(v) => prefs.set("markReadOnOpen", v)}
							label="Mark an email as read when I open it"
						/>
						<Toggle
							checked={prefs.sendAndArchive}
							onChange={(v) => prefs.set("sendAndArchive", v)}
							label="Send & archive: replying to a message in the inbox also archives the conversation"
						/>
						<Toggle
							checked={prefs.smartReply}
							onChange={(v) => prefs.set("smartReply", v)}
							label="Smart Reply: suggest short replies under a conversation (uses the AI allowance)"
						/>
						<Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
							<Toggle
								checked={prefs.keyboardShortcuts}
								onChange={(v) => prefs.set("keyboardShortcuts", v)}
								label="Keyboard shortcuts (c to compose, j/k to move, e to archive…)"
							/>
							<Button size="small" onClick={() => useUIStore.getState().setShortcutsOpen(true)}>
								Show shortcuts
							</Button>
						</Box>
						<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { sm: "1fr 1fr" } }}>
							<TextField
								select
								label="Messages per page"
								value={prefs.pageSize}
								onChange={(e) => prefs.set("pageSize", Number(e.target.value) as 25 | 50)}
								size="small"
							>
								<MenuItem value={25}>25</MenuItem>
								<MenuItem value={50}>50</MenuItem>
							</TextField>
							<TextField
								select
								label="Auto-refresh"
								value={prefs.refreshSeconds}
								onChange={(e) => prefs.set("refreshSeconds", Number(e.target.value) as 0 | 15 | 30 | 60)}
								size="small"
							>
								<MenuItem value={0}>Off</MenuItem>
								<MenuItem value={15}>Every 15 seconds</MenuItem>
								<MenuItem value={30}>Every 30 seconds</MenuItem>
								<MenuItem value={60}>Every minute</MenuItem>
							</TextField>
							{/* Phones and tablets: swipe a message sideways. */}
							<TextField select label="Swipe right" value={prefs.swipeRight} onChange={(e) => prefs.set("swipeRight", e.target.value as SwipeChoice)} size="small" helperText="On touch screens">
								{SWIPE_CHOICES.map((c) => (
									<MenuItem key={c.value} value={c.value}>
										{c.label}
									</MenuItem>
								))}
							</TextField>
							<TextField select label="Swipe left" value={prefs.swipeLeft} onChange={(e) => prefs.set("swipeLeft", e.target.value as SwipeChoice)} size="small" helperText="On touch screens">
								{SWIPE_CHOICES.map((c) => (
									<MenuItem key={c.value} value={c.value}>
										{c.label}
									</MenuItem>
								))}
							</TextField>
						</Box>
						<Typography variant="caption" color="text.secondary">
							Preferences are stored in this browser only. Selection, Shift-click and Ctrl+A work in the message list.
						</Typography>
						<Box>
							<Button size="small" startIcon={<RestartAltIcon sx={{ fontSize: 14 }} />} onClick={prefs.reset}>
								Reset preferences
							</Button>
						</Box>
					</Box>
				</Section>

				<NotificationsSection mailboxId={mailboxId} />
				<OfflineSection />

				<Section icon={<AttachFileOutlinedIcon fontSize="small" sx={{ color: "#fa7b17" }} />} title="Signature">
					<Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
						<Toggle
							checked={sigEnabled}
							onChange={setSigEnabled}
							label="Add a signature to new messages, replies and forwards"
						/>
						<TextField
							value={sigText}
							onChange={(e) => setSigText(e.target.value)}
							multiline
							minRows={4}
							placeholder="Your name"
							fullWidth
							size="small"
							slotProps={{ htmlInput: { "aria-label": "Signature" } }}
						/>
					</Box>
				</Section>

				<Section icon={<FilterAltOutlinedIcon fontSize="small" sx={{ color: "#34a853" }} />} title="Filters">
					<FiltersSettings mailboxId={mailboxId} />
				</Section>

				<Section icon={<LabelOutlinedIcon fontSize="small" sx={{ color: "#039be5" }} />} title="Labels">
					<LabelsSettings mailboxId={mailboxId} />
				</Section>
				<Section icon={<QuickreplyOutlinedIcon fontSize="small" sx={{ color: "#a142f4" }} />} title="Templates">
					<TemplatesSettings mailboxId={mailboxId} />
				</Section>

				<Section
					icon={<BeachAccessOutlinedIcon fontSize="small" sx={{ color: "#fbbc04" }} />}
					title="Vacation auto-reply"
					aside={
						<Chip
							size="small"
							label={arEnabled ? "On" : "Off"}
							color={arEnabled ? "primary" : "default"}
							variant={arEnabled ? "filled" : "outlined"}
						/>
					}
				>
					<Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
						<Toggle
							checked={arEnabled}
							onChange={setArEnabled}
							label="Reply automatically to people who write to you"
						/>
						<TextField
							label="Subject (leave empty to use Re: their subject)"
							value={arSubject}
							onChange={(e) => setArSubject(e.target.value)}
							fullWidth
							size="small"
						/>
						<TextField
							value={arMessage}
							onChange={(e) => setArMessage(e.target.value)}
							multiline
							minRows={5}
							placeholder="I am away until Monday and will reply when I am back."
							fullWidth
							size="small"
							slotProps={{ htmlInput: { "aria-label": "Auto-reply message" } }}
						/>
						<Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { sm: "1fr 1fr" } }}>
							<TextField
								label="Starts (optional)"
								type="datetime-local"
								value={arStart}
								onChange={(e) => setArStart(e.target.value)}
								size="small"
								slotProps={{ inputLabel: { shrink: true } }}
							/>
							<TextField
								label="Ends (optional)"
								type="datetime-local"
								value={arEnd}
								onChange={(e) => setArEnd(e.target.value)}
								size="small"
								slotProps={{ inputLabel: { shrink: true } }}
							/>
						</Box>
						<Typography variant="caption" color="text.secondary">
							Each sender gets at most one reply every 4 days. Mailing lists, automated mail and no-reply
							senders never get one. Replies count against the daily send limit.
						</Typography>
					</Box>
				</Section>

				<Section
					icon={<ForwardOutlinedIcon fontSize="small" sx={{ color: "#a142f4" }} />}
					title="Forwarding"
					aside={
						<Chip
							size="small"
							label={fwdEnabled ? "On" : "Off"}
							color={fwdEnabled ? "primary" : "default"}
							variant={fwdEnabled ? "filled" : "outlined"}
						/>
					}
				>
					<Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
						<Toggle
							checked={fwdEnabled}
							onChange={setFwdEnabled}
							label="Also send a copy of every incoming email to another address"
						/>
						<TextField
							label="Forward to"
							type="email"
							value={fwdEmail}
							onChange={(e) => setFwdEmail(e.target.value)}
							placeholder="you@example.com"
							fullWidth
							size="small"
						/>
						<Typography variant="caption" color="text.secondary">
							Mail stays in this inbox too. The address must first be added and verified under Email Routing →
							Destination addresses in the Cloudflare dashboard, or forwarding silently does nothing. Forwarding
							doesn't count against the daily send limit.
						</Typography>
					</Box>
				</Section>

				<Box component="section" sx={sectionSx}>
					<Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2 }}>
						<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
							<AutoAwesomeOutlinedIcon fontSize="small" sx={{ color: "text.secondary" }} />
							<Typography variant="subtitle2">AI Agent Prompt</Typography>
							<Chip
								size="small"
								label={isCustomPrompt ? "Custom" : "Default"}
								color={isCustomPrompt ? "primary" : "default"}
								variant={isCustomPrompt ? "filled" : "outlined"}
							/>
						</Box>
						{isCustomPrompt && (
							<Button size="small" startIcon={<RestartAltIcon sx={{ fontSize: 14 }} />} onClick={() => setAgentPrompt("")}>
								Reset to default
							</Button>
						)}
					</Box>
					<Box sx={{ mb: 2, display: "flex", flexDirection: "column", gap: 1.5, borderBottom: 1, borderColor: "divider", pb: 2 }}>
						<Toggle
							checked={autoDraft}
							onChange={setAutoDraft}
							label="Draft a reply to every new email automatically"
						/>
						<Typography variant="caption" color="text.secondary">
							Off by default. Each auto-draft uses Workers AI Neurons (roughly 50 to 150 per email, including the
							safety scans). Auto-drafting stops for the day at 90% of the free 10,000 daily Neurons. The chat panel
							works either way.
						</Typography>
						<FormControl size="small" fullWidth>
							<TextField
								select
								label="Model"
								value={agentModel}
								onChange={(e) => setAgentModel(e.target.value)}
								size="small"
							>
								{AGENT_MODELS.map((m) => (
									<MenuItem key={m.id} value={m.id}>
										{m.label}
									</MenuItem>
								))}
							</TextField>
						</FormControl>
					</Box>
					<Typography variant="caption" color="text.secondary" sx={captionSx}>
						Customize how the AI agent behaves for this mailbox. Leave empty to use the built-in default prompt.
					</Typography>
					<TextField
						value={agentPrompt}
						onChange={(e) => setAgentPrompt(e.target.value)}
						placeholder={PROMPT_PLACEHOLDER}
						multiline
						minRows={12}
						fullWidth
						size="small"
						sx={{ mt: 1, "& textarea": { fontFamily: "monospace", fontSize: 12, lineHeight: 1.6 } }}
					/>
					<Typography variant="caption" color="text.secondary" sx={captionSx}>
						The prompt is sent as the system message to the AI model. It controls the agent's personality, writing
						style, and behavior rules.
					</Typography>
				</Box>

				<Section icon={<StorageOutlinedIcon fontSize="small" sx={{ color: "#34a853" }} />} title="Usage">
					{stats ? (
						<Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
							<Box>
								<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
									<Typography variant="body2">Mailbox database</Typography>
									<Typography variant="body2">
										{formatBytes(stats.storage.databaseBytes)} of {formatBytes(stats.storage.databaseLimitBytes, 0)}
									</Typography>
								</Box>
								<UsageBar
									label="Mailbox database"
									value={stats.storage.databaseBytes}
									max={stats.storage.databaseLimitBytes}
								/>
								<Typography variant="caption" color="text.secondary" sx={captionSx}>
									{stats.storage.emails.toLocaleString()} messages. Attachments ({stats.storage.attachments.toLocaleString()},{" "}
									{formatBytes(stats.storage.attachmentBytes)}) are stored separately in R2.
								</Typography>
							</Box>
							<Box>
								<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
									<Typography variant="body2">Recipients sent today (UTC)</Typography>
									<Typography variant="body2">
										{stats.quota.used} of {stats.quota.limit}
									</Typography>
								</Box>
								<UsageBar label="Recipients sent today" value={stats.quota.used} max={stats.quota.limit} />
								{stats.quota.pausedUntil ? (
									<Typography variant="caption" sx={{ color: "error.main", ...captionSx }}>
										Sending is paused until {new Date(stats.quota.pausedUntil).toLocaleString()} (Resend quota).
									</Typography>
								) : null}
							</Box>
							<Box>
								<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
									<Typography variant="body2">Workers AI today (UTC, estimate)</Typography>
									<Typography variant="body2">
										{Math.round(stats.ai.neurons).toLocaleString()} of {stats.ai.limit.toLocaleString()} Neurons
									</Typography>
								</Box>
								<UsageBar label="Workers AI Neurons today" value={stats.ai.neurons} max={stats.ai.limit} />
								<Typography variant="caption" color="text.secondary" sx={captionSx}>
									{stats.ai.models.length === 0
										? "No AI calls today."
										: stats.ai.models
												.map((m) => `${m.model.split("/").pop()}: ${m.calls} calls, ${Math.round(m.neurons)} Neurons`)
												.join(" · ")}{" "}
									The free allocation is shared by everything on this Cloudflare account.
								</Typography>
							</Box>
						</Box>
					) : (
						<CircularProgress size={20} />
					)}
				</Section>

			</Box>
			</Box>
		</Box>
	);
}
