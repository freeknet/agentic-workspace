// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ChatBubbleOutlinedIcon from "@mui/icons-material/ChatBubbleOutlined";
import CloseIcon from "@mui/icons-material/Close";
import CodeIcon from "@mui/icons-material/Code";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import MailOutlinedIcon from "@mui/icons-material/MailOutlined";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import MarkEmailUnreadOutlinedIcon from "@mui/icons-material/MarkEmailUnreadOutlined";
import ReplyAllIcon from "@mui/icons-material/ReplyAll";
import ReplyIcon from "@mui/icons-material/Reply";
import ForwardIcon from "@mui/icons-material/Forward";
import SendIcon from "@mui/icons-material/Send";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Tooltip from "@mui/material/Tooltip";
import { useState } from "react";
import type { Folder, Email } from "~/types";
import SnoozeIcon from "@mui/icons-material/SnoozeOutlined";
import MoveToInboxOutlinedIcon from "@mui/icons-material/MoveToInboxOutlined";
import ReportGmailerrorredOutlinedIcon from "@mui/icons-material/ReportGmailerrorredOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import ListItemIcon from "@mui/material/ListItemIcon";
import { SnoozeMenu } from "~/components/SnoozeMenu";
import NotificationsOffOutlinedIcon from "@mui/icons-material/NotificationsOffOutlined";
import NotificationsActiveOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import Typography from "@mui/material/Typography";
import { neighbours, useListNav } from "~/lib/listNav";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import { canShare } from "~/shell/device";
import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";

interface EmailPanelToolbarProps {
	email: Email;
	mailboxId?: string;
	isDraftFolder: boolean;
	isSending: boolean;
	moveToFolders: Folder[];
	lastReceivedMessage?: Email;
	onBack: () => void;
	onSendDraft: () => void;
	onEditDraft: () => void;
	onReply: () => void;
	onReplyAll: () => void;
	onForward: () => void;
	onToggleStar: () => void;
	onToggleRead: () => void;
	onMove: (folderId: string) => void;
	onViewSource: () => void;
	onDelete: () => void;
	/** Snooze the conversation (not offered for drafts, sent, spam or trash). */
	onSnooze?: (until: Date) => void;
	/** In Snoozed: back to the inbox now. */
	onUnsnooze?: () => void;
	onPrint: () => void;
	/** Opens the "Label as" menu for the conversation. */
	onLabel?: (anchor: HTMLElement) => void;
	/** Phones: the system share sheet (offered only where the browser has one). */
	onShare?: () => void;
	/** Mute or unmute the conversation (not offered for drafts and sent mail). */
	onToggleMute?: () => void;
}

export default function EmailPanelToolbar({
	email,
	isDraftFolder,
	isSending,
	moveToFolders,
	onBack,
	onSendDraft,
	onEditDraft,
	onReply,
	onReplyAll,
	onForward,
	onToggleStar,
	onToggleRead,
	onMove,
	onViewSource,
	onDelete,
	onSnooze,
	onUnsnooze,
	onPrint,
	onLabel,
	onShare,
	onToggleMute,
}: EmailPanelToolbarProps) {
	const [snoozeAnchor, setSnoozeAnchor] = useState<HTMLElement | null>(null);
	const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
	const inSpam = email.folder_id === "spam";
	const nav = useListNav();
	const pos = neighbours(nav, email.id);
	const canSpam = !isDraftFolder && email.folder_id !== "sent" && email.folder_id !== "trash";
	// Tooltips name the keyboard shortcut too ("?" lists them all).
	const hint = (title: string, key?: string) => (key ? `${title} (${key})` : title);
	// On phones the toolbar keeps back, archive, delete, unread and move, as in
	// Gmail's app; reply, star and source are on each message instead.
	// Wide panes only (by the pane's own width, so a narrow pane beside the
	// agent panel gets the compact set too).
	const WIDE = "@container panel (min-width: 600px)";
	const desktopOnly = { display: "none", [WIDE]: { display: "inline-flex" } } as const;
	const iconButton = (title: string, icon: React.ReactNode, onClick: () => void, key?: string, onlyDesktop = false) => (
		<Tooltip title={hint(title, key)}>
			<IconButton size="small" onClick={onClick} aria-label={title} sx={onlyDesktop ? desktopOnly : undefined}>
				{icon}
			</IconButton>
		</Tooltip>
	);

	return (
		<Box
			sx={{
				display: "flex",
				alignItems: "center",
				gap: 0.5,
				px: { xs: 1, sm: 2 },
				pt: 1.5,
				pb: 0.5,
				minHeight: 64,
				flexShrink: 0,
			}}
		>
			<IconButton
				size="small"
				onClick={onBack}
				aria-label="Back to list"
				sx={{ display: { xs: "inline-flex", md: "none" }, flexShrink: 0 }}
			>
				<ArrowBackIcon />
			</IconButton>

			{isDraftFolder ? (
				<>
					<Button
						variant="contained"
						size="small"
						startIcon={isSending ? <CircularProgress size={16} color="inherit" /> : <SendIcon />}
						onClick={onSendDraft}
						disabled={isSending}
					>
						{isSending ? "Sending..." : "Send"}
					</Button>
					<Button variant="outlined" size="small" startIcon={<EditOutlinedIcon />} onClick={onEditDraft}>
						Edit
					</Button>
				</>
			) : (
				<>
					{iconButton("Reply", <ReplyIcon />, onReply, "r", true)}
					{iconButton("Reply all", <ReplyAllIcon />, onReplyAll, "a", true)}
					{iconButton("Forward", <ForwardIcon />, onForward, "f", true)}
				</>
			)}

			<Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 1, display: "none", [WIDE]: { display: "block" } }} />
			{/* Phones: actions sit on the right, after the back arrow. */}
			<Box sx={{ flex: 1, [WIDE]: { display: "none" } }} />

			{iconButton(
				email.starred ? "Unstar" : "Star",
				<Box component="span" sx={{ display: "flex", color: email.starred ? "warning.main" : "inherit" }}>
					{email.starred ? <StarIcon /> : <StarBorderIcon />}
				</Box>,
				onToggleStar,
				undefined,
				true,
			)}

			{iconButton(
				email.read ? "Mark as unread" : "Mark as read",
				email.read ? <MailOutlinedIcon /> : <MarkEmailReadOutlinedIcon />,
				onToggleRead,
			)}

			{onLabel && (
				<Tooltip title="Label as (l)">
					<IconButton size="small" aria-label="Label as" onClick={(e) => onLabel(e.currentTarget)}>
						<LabelOutlinedIcon />
					</IconButton>
				</Tooltip>
			)}
			<MoveToFolderMenu folders={moveToFolders} onMove={onMove} />
			{email.folder_id !== "archive" && !isDraftFolder && iconButton("Archive", <ArchiveOutlinedIcon />, () => onMove("archive"), "e")}
			{onSnooze && (
				<Tooltip title={hint("Snooze", "b")}>
					<IconButton size="small" aria-label="Snooze" aria-haspopup="menu" onClick={(e) => setSnoozeAnchor(e.currentTarget)}>
						<SnoozeIcon />
					</IconButton>
				</Tooltip>
			)}
			{onUnsnooze && iconButton("Unsnooze", <MoveToInboxOutlinedIcon />, onUnsnooze)}
			{canSpam && !inSpam && iconButton("Report spam", <ReportGmailerrorredOutlinedIcon />, () => onMove("spam"), "!", true)}
			{inSpam && (
				<Button size="small" variant="outlined" startIcon={<MoveToInboxOutlinedIcon />} onClick={() => onMove("inbox")} sx={{ ml: 0.5, flexShrink: 0 }}>
					Not spam
				</Button>
			)}
			<SnoozeMenu anchor={snoozeAnchor} onClose={() => setSnoozeAnchor(null)} onPick={(until) => onSnooze?.(until)} />

			<Box sx={{ [WIDE]: { ml: "auto" }, display: "flex", alignItems: "center", gap: 0.25 }}>
				{/* Gmail's "3 of 50" with Newer / Older (also k / j). */}
				{pos && (
					<Box sx={{ display: "none", [WIDE]: { display: "flex" }, alignItems: "center", gap: 0.25, mr: 0.5 }}>
						<Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap", mr: 0.5 }}>
							{pos.position.toLocaleString()} of {pos.total.toLocaleString()}
						</Typography>
						<Tooltip title="Newer (k)">
							<span>
								<IconButton size="small" aria-label="Newer" disabled={!pos.newer} onClick={() => pos.newer && nav?.open(pos.newer)}>
									<ChevronLeftIcon />
								</IconButton>
							</span>
						</Tooltip>
						<Tooltip title="Older (j)">
							<span>
								<IconButton size="small" aria-label="Older" disabled={!pos.older} onClick={() => pos.older && nav?.open(pos.older)}>
									<ChevronRightIcon />
								</IconButton>
							</span>
						</Tooltip>
					</Box>
				)}
				{iconButton("Delete", <DeleteOutlinedIcon />, onDelete, "#")}
				<Tooltip title="More">
					<IconButton size="small" aria-label="More" aria-haspopup="menu" onClick={(e) => setMoreAnchor(e.currentTarget)}>
						<MoreVertIcon />
					</IconButton>
				</Tooltip>
				<Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)}>
					<MenuItem
						onClick={() => {
							setMoreAnchor(null);
							onPrint();
						}}
					>
						<ListItemIcon>
							<PrintOutlinedIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Print all" />
					</MenuItem>
					{onShare && canShare() && (
						<MenuItem
							onClick={() => {
								setMoreAnchor(null);
								onShare();
							}}
						>
							<ListItemIcon>
								<ShareOutlinedIcon fontSize="small" />
							</ListItemIcon>
							<ListItemText primary="Share" secondary="Send to another app" />
						</MenuItem>
					)}
					{onToggleMute && (
						<MenuItem
							onClick={() => {
								setMoreAnchor(null);
								onToggleMute();
							}}
						>
							<ListItemIcon>
								{email.muted ? <NotificationsActiveOutlinedIcon fontSize="small" /> : <NotificationsOffOutlinedIcon fontSize="small" />}
							</ListItemIcon>
							<ListItemText primary={email.muted ? "Unmute" : "Mute"} secondary={email.muted ? undefined : "Replies skip the inbox"} />
						</MenuItem>
					)}
					{canSpam && !inSpam && (
						<MenuItem
							onClick={() => {
								setMoreAnchor(null);
								onMove("spam");
							}}
						>
							<ListItemIcon>
								<ReportGmailerrorredOutlinedIcon fontSize="small" />
							</ListItemIcon>
							<ListItemText primary="Report spam" />
						</MenuItem>
					)}
					<MenuItem
						onClick={() => {
							setMoreAnchor(null);
							onViewSource();
						}}
					>
						<ListItemIcon>
							<CodeIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Show original" />
					</MenuItem>
				</Menu>
				<Tooltip title="Close (u)">
					<IconButton
						size="small"
						onClick={onBack}
						aria-label="Close"
						sx={{ display: { xs: "none", md: "inline-flex" } }}
					>
						<CloseIcon />
					</IconButton>
				</Tooltip>
			</Box>
		</Box>
	);
}

function MoveToFolderMenu({ folders, onMove }: { folders: Folder[]; onMove: (id: string) => void }) {
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);

	return (
		<>
			<Tooltip title="Move to folder (v)">
				<IconButton
					size="small"
					onClick={(e) => setAnchor(e.currentTarget)}
					aria-label="Move to folder"
					aria-expanded={!!anchor}
				>
					<DriveFileMoveOutlinedIcon />
				</IconButton>
			</Tooltip>
			<Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
				<MenuItem disabled sx={{ minHeight: 32, fontSize: 12 }}>
					Move to
				</MenuItem>
				<Divider />
				{folders.map((f) => (
					<MenuItem
						key={f.id}
						onClick={() => {
							onMove(f.id);
							setAnchor(null);
						}}
					>
						<ListItemText primary={f.name} slotProps={{ primary: { sx: { fontSize: 14 } } }} />
					</MenuItem>
				))}
			</Menu>
		</>
	);
}
