// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import AddIcon from "@mui/icons-material/Add";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DraftsOutlinedIcon from "@mui/icons-material/DraftsOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import InboxOutlinedIcon from "@mui/icons-material/InboxOutlined";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import List from "@mui/material/List";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { type FormEvent, useMemo, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams } from "react-router";
import { Folders, labelView, SCHEDULED_VIEW, STARRED_VIEW, SYSTEM_FOLDER_IDS } from "shared/folders";
import { useCreateFolder, useFolders } from "~/queries/folders";
import { useMailbox } from "~/queries/mailboxes";
import { useUIStore } from "~/hooks/useUIStore";
import { useToast } from "~/lib/toast";
import { SidebarFooter, SidebarFrame, SidebarItem, SidebarPrimaryButton, SidebarScroll, SidebarSection } from "~/shell/Sidebar";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import { rainbowFor } from "~/theme";
import { folderColor } from "~/lib/folders";
import ReportGmailerrorredOutlinedIcon from "@mui/icons-material/ReportGmailerrorredOutlined";
import SnoozeIcon from "@mui/icons-material/SnoozeOutlined";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import ScheduleSendOutlinedIcon from "@mui/icons-material/ScheduleSendOutlined";
import LabelIcon from "@mui/icons-material/LabelOutlined";
import { LabelDialog, labelColor, useLabels } from "~/components/Labels";
import ContactsOutlinedIcon from "@mui/icons-material/ContactsOutlined";

const FOLDER_ICONS: Record<string, React.ReactNode> = {
	[Folders.INBOX]: <InboxOutlinedIcon />,
	[Folders.SENT]: <SendOutlinedIcon />,
	[Folders.DRAFT]: <DraftsOutlinedIcon />,
	[Folders.ARCHIVE]: <ArchiveOutlinedIcon />,
	[Folders.TRASH]: <DeleteOutlinedIcon />,
	[Folders.SPAM]: <ReportGmailerrorredOutlinedIcon />,
	[Folders.SNOOZED]: <SnoozeIcon />,
	[STARRED_VIEW]: <StarBorderIcon />,
	[SCHEDULED_VIEW]: <ScheduleSendOutlinedIcon />,
};

// Gmail's order. Starred is a view across folders; it has no unread count.
const SYSTEM_FOLDER_LINKS = [
	{ id: Folders.INBOX, label: "Inbox" },
	{ id: STARRED_VIEW, label: "Starred" },
	{ id: Folders.SNOOZED, label: "Snoozed" },
	{ id: Folders.SENT, label: "Sent" },
	{ id: SCHEDULED_VIEW, label: "Scheduled" },
	{ id: Folders.DRAFT, label: "Drafts" },
	{ id: Folders.ARCHIVE, label: "Archive" },
	{ id: Folders.SPAM, label: "Spam" },
	{ id: Folders.TRASH, label: "Trash" },
];
/** Shown in the list above, so not again under "Folders". */
const SHOWN_SYSTEM = new Set<string>([...SYSTEM_FOLDER_IDS, Folders.SPAM, Folders.SNOOZED]);

export default function Sidebar() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const { data: folders = [] } = useFolders(mailboxId);
	const createFolderMutation = useCreateFolder();
	const { startCompose, closeSidebar, isSidebarOpen } = useUIStore();
	const { data: currentMailbox } = useMailbox(mailboxId);
	const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
	const { data: labels = [] } = useLabels(mailboxId);
	const [newLabelOpen, setNewLabelOpen] = useState(false);
	const [newFolderName, setNewFolderName] = useState("");

	const customFolders = useMemo(
		() => folders.filter((f) => !SHOWN_SYSTEM.has(f.id)),
		[folders],
	);

	const getUnreadCount = (folderId: string) => {
		const found = folders.find((f) => f.id === folderId);
		return found?.unreadCount || 0;
	};

	const toast = useToast();

	const handleCreateFolder = async (e: FormEvent) => {
		e.preventDefault();
		const name = newFolderName.trim();
		if (!name || !mailboxId) return;
		try {
			await createFolderMutation.mutateAsync({ mailboxId, name });
			toast.add({ title: `Folder "${name}" created`, variant: "success" });
			setNewFolderName("");
			setIsCreateFolderOpen(false);
		} catch (err) {
			toast.add({ title: err instanceof Error ? err.message : "Could not create folder", variant: "error" });
		}
	};

	const displayName = useMemo(() => {
		if (!currentMailbox) return mailboxId?.split("@")[0] || "Mailbox";
		// Prefer settings.fromName > name > local part of email
		if (currentMailbox.settings?.fromName) {
			return currentMailbox.settings.fromName;
		}
		if (currentMailbox.name && currentMailbox.name !== currentMailbox.email) {
			return currentMailbox.name;
		}
		return currentMailbox.email.split("@")[0] || currentMailbox.name;
	}, [currentMailbox, mailboxId]);

	const go = (folderId: string) => {
		navigate(`/mailbox/${mailboxId}/emails/${folderId}`);
		closeSidebar();
	};

	const isActive = (folderId: string) =>
		pathname === `/mailbox/${mailboxId}/emails/${folderId}`;

	// Each folder has its own rainbow colour: system folders fixed, yours by id.
	// Conversations dragged from the list drop on a folder (or on Starred to star them).
	const [dropOn, setDropOn] = useState<string | null>(null);
	const MAIL_DRAG = "application/x-mail-ids";
	const droppable = (id: string) => id !== Folders.DRAFT && id !== Folders.SENT && id !== Folders.SNOOZED && id !== SCHEDULED_VIEW;
	const dropProps = (folderId: string) =>
		droppable(folderId)
			? {
					dropActive: dropOn === folderId,
					onDragOver: (e: React.DragEvent) => {
						if (!e.dataTransfer.types.includes(MAIL_DRAG)) return;
						e.preventDefault();
						e.dataTransfer.dropEffect = "move";
						if (dropOn !== folderId) setDropOn(folderId);
					},
					onDragLeave: () => setDropOn((cur) => (cur === folderId ? null : cur)),
					onDrop: (e: React.DragEvent) => {
						setDropOn(null);
						const raw = e.dataTransfer.getData(MAIL_DRAG);
						if (!raw) return;
						e.preventDefault();
						try {
							const ids = JSON.parse(raw) as string[];
							if (Array.isArray(ids) && ids.length) window.dispatchEvent(new CustomEvent("mail:drop", { detail: { ids, folderId } }));
						} catch {
							// not ours
						}
					},
				}
			: {};
	const folderRow = (folderId: string, label: string, icon: React.ReactNode, unread?: number) => (
		<SidebarItem key={folderId} icon={icon} label={label} color={folderColor(folderId)} selected={isActive(folderId)} onClick={() => go(folderId)} count={unread} {...dropProps(folderId)} />
	);

	return (
		<SidebarFrame open={isSidebarOpen} onClose={closeSidebar}>
			<SidebarPrimaryButton
				icon={<EditOutlinedIcon />}
				label="Compose"
				onClick={() => {
					// The compose pane lives in the list views; from elsewhere (Settings), open it over the inbox.
					if (!pathname.includes("/emails/") && !pathname.includes("/search")) navigate(`/mailbox/${mailboxId}/emails/inbox`);
					startCompose();
					closeSidebar();
				}}
			/>

			<SidebarScroll>
				<List aria-label="Mail folders" disablePadding>
					{SYSTEM_FOLDER_LINKS.map((folder) =>
						// Only Inbox and Spam show a count, as in Gmail; snoozed and archived mail is out of the way.
						folderRow(folder.id, folder.label, FOLDER_ICONS[folder.id], folder.id === Folders.INBOX || folder.id === Folders.SPAM ? getUnreadCount(folder.id) : undefined),
					)}
				</List>
				<SidebarSection
					title="Folders"
					action={
						<Tooltip title="New folder">
							<IconButton size="small" onClick={() => setIsCreateFolderOpen(true)} aria-label="Create new folder">
								<AddIcon fontSize="small" />
							</IconButton>
						</Tooltip>
					}
				/>
				<List aria-label="Your folders" disablePadding>
					{customFolders.map((folder) => folderRow(folder.id, folder.name, <FolderOutlinedIcon />, folder.unreadCount))}
				</List>
				<SidebarSection
					title="Labels"
					action={
						<Tooltip title="New label">
							<IconButton size="small" onClick={() => setNewLabelOpen(true)} aria-label="Create new label">
								<AddIcon fontSize="small" />
							</IconButton>
						</Tooltip>
					}
				/>
				<List aria-label="Labels" disablePadding>
					{labels.map((l) => (
						<SidebarItem
							key={l.id}
							icon={<LabelIcon sx={{ color: labelColor(l) }} />}
							label={l.name}
							color={labelColor(l)}
							selected={isActive(labelView(l.id))}
							onClick={() => go(labelView(l.id))}
							count={l.unread}
							{...dropProps(labelView(l.id))}
						/>
					))}
				</List>
				<List aria-label="More" disablePadding sx={{ mt: 1 }}>
					<SidebarItem
						icon={<ContactsOutlinedIcon />}
						color="#1a73e8"
						label="Contacts"
						selected={pathname.endsWith("/contacts")}
						onClick={() => {
							closeSidebar();
							navigate(`/mailbox/${mailboxId}/contacts`);
						}}
					/>
					<SidebarItem
						icon={<SettingsOutlinedIcon />}
						color="#24c1e0"
						label="Settings"
						selected={pathname.endsWith("/settings")}
						onClick={() => {
							closeSidebar();
							navigate(`/mailbox/${mailboxId}/settings`);
						}}
					/>
				</List>
			</SidebarScroll>

			{/* Which mailbox this is, where Drive shows its storage meter. */}
			<SidebarFooter>
				<Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
					{displayName}
				</Typography>
				<Typography variant="caption" sx={{ color: "text.secondary", display: "block" }} noWrap>
					{currentMailbox?.email || mailboxId}
				</Typography>
				<Link component={RouterLink} to="/?pick" underline="hover" variant="caption" onClick={closeSidebar} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, mt: 0.5 }}>
					<SwapHorizIcon sx={{ fontSize: 14 }} /> Switch mailbox
				</Link>
			</SidebarFooter>

			<LabelDialog mailboxId={mailboxId} open={newLabelOpen} onClose={() => setNewLabelOpen(false)} onSaved={(l) => go(labelView(l.id))} />

			{/* Create folder dialog */}
			<Dialog open={isCreateFolderOpen} onClose={() => setIsCreateFolderOpen(false)} fullWidth maxWidth="xs">
				<form onSubmit={handleCreateFolder}>
					<DialogTitle>Create folder</DialogTitle>
					<DialogContent>
						<TextField
							autoFocus
							fullWidth
							label="Folder name"
							placeholder="e.g. Projects"
							value={newFolderName}
							onChange={(e) => setNewFolderName(e.target.value)}
							required
							sx={{ mt: 1 }}
						/>
					</DialogContent>
					<DialogActions>
						<Button onClick={() => setIsCreateFolderOpen(false)}>Cancel</Button>
						<Button type="submit" variant="contained" disabled={!newFolderName.trim()}>
							Create
						</Button>
					</DialogActions>
				</form>
			</Dialog>
		</SidebarFrame>
	);
}
