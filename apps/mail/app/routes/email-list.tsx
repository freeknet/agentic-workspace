// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import DraftsOutlinedIcon from "@mui/icons-material/DraftsOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import ForwardIcon from "@mui/icons-material/Forward";
import InboxIcon from "@mui/icons-material/Inbox";
import MailOutlinedIcon from "@mui/icons-material/MailOutlined";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import MarkEmailUnreadOutlinedIcon from "@mui/icons-material/MarkEmailUnreadOutlined";
import MoveToInboxOutlinedIcon from "@mui/icons-material/MoveToInboxOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import ReplyIcon from "@mui/icons-material/Reply";
import ReplyAllIcon from "@mui/icons-material/ReplyAll";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import Pagination from "@mui/material/Pagination";
import Skeleton from "@mui/material/Skeleton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { isTyping, useShortcuts } from "~/shell/Shortcuts";
import { Folders, LABEL_VIEW_PREFIX, labelView, SCHEDULED_VIEW, STARRED_VIEW } from "shared/folders";
import { formatListDate } from "shared/dates";
import MailboxSplitView from "~/components/MailboxSplitView";
import { DeliveryBadge } from "~/components/DeliveryBadge";
import { getSnippetText } from "~/lib/utils";
import { confirmDialog } from "~/lib/confirm";
import { rowPadding, type SwipeChoice, usePrefs } from "~/lib/prefs";
import { useToast } from "~/lib/toast";
import api from "~/services/api";
import { useDeleteEmail, useEmails, useMarkThreadRead, useMoveEmail, useUpdateEmail } from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { queryKeys } from "~/queries/keys";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email } from "~/types";
import { ActionButton, EmptyState, MenuEntry, PositionedMenu, SelectionBar, ViewHeader, ViewTitle } from "~/shell/View";
import Collapse from "@mui/material/Collapse";
import Fab from "@mui/material/Fab";
import Zoom from "@mui/material/Zoom";
import { TransitionGroup } from "react-transition-group";
import Avatar from "@mui/material/Avatar";
import CheckIcon from "@mui/icons-material/Check";
import { SwipeRow } from "~/components/SwipeRow";
import { avatarColor } from "~/components/email-panel/people";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import { NAV_BAR_HEIGHT } from "~/shell/NavBar";
import { dateGroup, folderColor, folderIcon } from "~/lib/folders";
import Stack from "@mui/material/Stack";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import SnoozeIcon from "@mui/icons-material/SnoozeOutlined";
import { SnoozeMenu, useSnoozeActions } from "~/components/SnoozeMenu";
import { formatSnoozeTime } from "~/lib/snooze";
import NotificationsOffOutlinedIcon from "@mui/icons-material/NotificationsOffOutlined";
import ReportGmailerrorredOutlinedIcon from "@mui/icons-material/ReportGmailerrorredOutlined";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import ScheduleSendOutlinedIcon from "@mui/icons-material/ScheduleSendOutlined";
import CancelScheduleSendOutlinedIcon from "@mui/icons-material/CancelScheduleSendOutlined";
import { setListNav } from "~/lib/listNav";
import type { SwipeAction } from "~/components/SwipeRow";
import { haptic, usePullToRefresh } from "~/shell/device";
import { PullIndicator } from "~/shell/PullIndicator";
import { prefetchForOffline } from "~/lib/offline";
import LabelOutlinedIcon from "@mui/icons-material/LabelOutlined";
import LabelOffOutlinedIcon from "@mui/icons-material/LabelOffOutlined";
import { LabelChip, LabelMenu, labelColor, useLabelActions, useLabels } from "~/components/Labels";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { FollowupSection } from "~/components/FollowUps";

const FOLDER_EMPTY_STATES: Record<
	string,
	{
		icon: React.ReactNode;
		title: string;
		description: string;
		showCompose?: boolean;
	}
> = {
	[Folders.INBOX]: {
		icon: <TaskAltIcon />,
		title: "You're all caught up",
		description: "Nothing waiting in your inbox. New mail shows up here the moment it arrives.",
		showCompose: true,
	},
	[Folders.SENT]: {
		icon: <SendOutlinedIcon />,
		title: "No sent emails",
		description: "Emails you send will show up here.",
		showCompose: true,
	},
	[Folders.DRAFT]: {
		icon: <DraftsOutlinedIcon />,
		title: "No drafts",
		description: "Emails you're still working on will be saved here.",
		showCompose: true,
	},
	[Folders.ARCHIVE]: {
		icon: <ArchiveOutlinedIcon />,
		title: "Archive is empty",
		description: "Move emails here to keep your inbox clean without deleting them.",
	},
	[Folders.SNOOZED]: {
		icon: <SnoozeIcon />,
		title: "Nothing snoozed",
		description: "Snooze a conversation to tuck it away; it comes back to your inbox, unread, at the time you pick.",
	},
	[SCHEDULED_VIEW]: {
		icon: <ScheduleSendOutlinedIcon />,
		title: "Nothing scheduled",
		description: "Use the arrow beside Send to pick a time; the message waits here until then, and you can cancel it.",
		showCompose: true,
	},
	[STARRED_VIEW]: {
		icon: <StarBorderIcon />,
		title: "No starred messages",
		description: "Star messages to find them here quickly, wherever they're filed.",
	},
	[Folders.TRASH]: {
		icon: <DeleteOutlinedIcon />,
		title: "Trash is empty",
		description: "Deleted emails will appear here. You can restore them or permanently delete them.",
	},
};

function EmailListSkeleton() {
	return (
		<Box sx={{ p: 1, display: "flex", flexDirection: "column", gap: 1 }}>
			{Array.from({ length: 8 }).map((_, i) => (
				<Box key={i} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1.5, py: 1.5 }}>
					<Skeleton variant="circular" width={18} height={18} />
					<Skeleton variant="circular" width={16} height={16} />
					<Box sx={{ flex: 1 }}>
						<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
							<Skeleton variant="text" width={96} />
							<Skeleton variant="text" sx={{ flex: 1 }} />
							<Skeleton variant="text" width={48} />
						</Box>
						<Skeleton variant="text" width="75%" />
					</Box>
				</Box>
			))}
		</Box>
	);
}

function FolderEmptyState({ folder, onCompose }: { folder?: string; onCompose: () => void }) {
	const config = (folder && FOLDER_EMPTY_STATES[folder]) || {
		icon: <MailOutlinedIcon />,
		title: "No emails",
		description: "This folder is empty.",
	};
	return (
		<Box sx={{ py: 10, px: 3 }}>
			<EmptyState
				icon={config.icon}
				title={config.title}
				body={config.description}
				action={
					"showCompose" in config && config.showCompose ? (
						<Box>
							<Button variant="contained" startIcon={<EditOutlinedIcon />} onClick={onCompose}>
								Compose
							</Button>
						</Box>
					) : undefined
				}
			/>
		</Box>
	);
}

export default function EmailListRoute() {
	const { mailboxId, folder } = useParams<{
		mailboxId: string;
		folder: string;
	}>();
	const { selectedEmailId, isComposing, selectEmail, closePanel, startCompose } = useUIStore();

	// The open message lives in the URL (?open=<id>), so a refresh, a shared
	// link or a notification click lands on it. Whichever side changed last
	// wins: opening a message updates the URL, a new URL opens its message.
	const [searchParams, setSearchParams] = useSearchParams();
	// The page is in the URL too (?page=2), so a refresh stays on it.
	const page = Math.max(1, Number(searchParams.get("page")) || 1);
	const setPage = (p: number) =>
		setSearchParams((prev) => {
			const n = new URLSearchParams(prev);
			if (p > 1) n.set("page", String(p));
			else n.delete("page");
			return n;
		}, { replace: true });
	const openId = searchParams.get("open");
	const prevSync = useRef<{ sel: string | null; url: string | null } | undefined>(undefined);
	useEffect(() => {
		const sel = selectedEmailId ?? null;
		const url = openId ?? null;
		const prev = prevSync.current;
		prevSync.current = { sel, url };
		if (url === sel) return;
		const urlChanged = !prev || prev.url !== url;
		const selChanged = !prev || prev.sel !== sel;
		if (url && urlChanged) {
			// A new address (refresh, link, notification, back/forward) opens its message.
			selectEmail(url);
		} else if (selChanged || !url) {
			setSearchParams(
				(p) => {
					const n = new URLSearchParams(p);
					if (sel) n.set("open", sel);
					else n.delete("open");
					return n;
				},
				{ replace: true },
			);
		}
	}, [openId, selectedEmailId, selectEmail, setSearchParams]);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const viewKey = `mail-list:${mailboxId}:${folder}:${page}`;
	const listRef = useRef<HTMLDivElement>(null);
	const navigate = useNavigate();
	// Touch long-press selects a row (as in Gmail's app); a mouse right-click opens the menu.
	const lastPointer = useRef("mouse");
	const [bulkBusy, setBulkBusy] = useState(false);

	const pageSize = usePrefs((p) => p.pageSize);
	const showAvatars = usePrefs((p) => p.showAvatars);
	const refreshSeconds = usePrefs((p) => p.refreshSeconds);
	const density = usePrefs((p) => p.density);
	const showSnippets = usePrefs((p) => p.showSnippets);
	const markReadOnOpen = usePrefs((p) => p.markReadOnOpen);
	const confirmBeforeDelete = usePrefs((p) => p.confirmBeforeDelete);

	const toast = useToast();
	const queryClient = useQueryClient();
	const updateEmail = useUpdateEmail();
	const markThreadRead = useMarkThreadRead();
	const deleteEmail = useDeleteEmail();
	const moveEmail = useMoveEmail();

	const params = useMemo(
		() => ({
			folder: folder || "",
			page: String(page),
			limit: String(pageSize),
		}),
		[folder, page, pageSize],
	);

	const { data: emailData, isFetching: isRefreshing, isPending: noDataYet, fetchStatus } = useEmails(mailboxId, params, {
		refetchInterval: refreshSeconds > 0 ? refreshSeconds * 1000 : undefined,
	});

	const emails = emailData?.emails ?? [];
	const totalCount = emailData?.totalCount ?? 0;

	const { data: folders = [] } = useFolders(mailboxId);

	const { data: labels = [] } = useLabels(mailboxId);
	const labelById = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels]);
	const viewLabel = folder?.startsWith(LABEL_VIEW_PREFIX) ? labelById.get(folder.slice(LABEL_VIEW_PREFIX.length)) : undefined;
	const labelActions = useLabelActions(mailboxId);
	const [labelMenu, setLabelMenu] = useState<{ anchor: { x: number; y: number } | HTMLElement; ids: string[] } | null>(null);
	/** For the label menu: how many of these rows carry each label. */
	const labelCounts = (ids: string[]) => {
		const out: Record<string, number> = {};
		for (const e of emails) if (ids.includes(e.id)) for (const l of e.labels ?? []) out[l] = (out[l] ?? 0) + 1;
		return out;
	};

	const folderName = useMemo(() => {
		if (viewLabel) return viewLabel.name;
		const found = folders.find((f) => f.id === folder);
		if (found) return found.name;
		return folder ? folder.charAt(0).toUpperCase() + folder.slice(1) : "Inbox";
	}, [folders, folder, viewLabel]);

	// The tab title, as in Gmail: "Inbox (3) – address – Mail".
	const folderUnread = folders.find((f) => f.id === folder)?.unreadCount ?? 0;
	useEffect(() => {
		document.title = `${folderName}${folderUnread ? ` (${folderUnread})` : ""} – ${mailboxId ?? ""} – Mail`;
	}, [folderName, folderUnread, mailboxId]);

	const isPanelOpen = selectedEmailId !== null || isComposing;
	const selectedCount = selected.size;
	const allSelected = emails.length > 0 && emails.every((e) => selected.has(e.id));
	const someSelected = emails.some((e) => selected.has(e.id));

	// Track folder identity to detect folder changes vs page changes
	const prevFolderRef = useRef<string | undefined>(undefined);
	const lastClickedRef = useRef<number | null>(null);

	useEffect(() => {
		const prev = prevFolderRef.current;
		prevFolderRef.current = `${mailboxId}/${folder}`;
		// Only a switch between folders closes the reading/compose pane; on first
		// load it may hold a compose started from another page.
		const folderChanged = prev !== undefined && prev !== `${mailboxId}/${folder}`;

		if (folderChanged) {
			closePanel();
			setPage(1);
		}
		setSelected(new Set());
		lastClickedRef.current = null;
	}, [mailboxId, folder, closePanel]);

	useEffect(() => {
		setSelected(new Set());
		lastClickedRef.current = null;
	}, [page]);

	// Rows can disappear (deleted, moved, a background refresh): drop them from
	// the selection so "N selected" and bulk actions only cover visible rows.
	useEffect(() => {
		setSelected((prev) => {
			const visible = new Set(emails.map((e) => e.id));
			const kept = [...prev].filter((id) => visible.has(id));
			return kept.length === prev.size ? prev : new Set(kept);
		});
	}, [emails]);

	// A different page size reshuffles pages: start again at page 1.
	const prevPageSize = useRef(pageSize);
	useEffect(() => {
		if (prevPageSize.current !== pageSize) setPage(1);
		prevPageSize.current = pageSize;
	}, [pageSize]);

	// After deleting the last rows of the last page, step back to a page that exists.
	useEffect(() => {
		if (!emailData) return;
		const lastPage = Math.max(1, Math.ceil(totalCount / pageSize));
		if (page > lastPage) setPage(lastPage);
	}, [emailData, totalCount, pageSize, page]);

	/**
	 * Rows are conversations: the row id is the newest message. Expand to every
	 * message of each conversation in this folder, so moving or deleting a row
	 * doesn't leave its older messages behind.
	 */
	const expandRows = async (ids: string[]): Promise<string[]> => {
		if (!mailboxId) return ids;
		const out = new Set(ids);
		const rows = emails.filter((e) => out.has(e.id) && e.thread_id && (e.thread_count ?? 1) > 1);
		await Promise.all(
			rows.map(async (row) => {
				const messages = await api.getThread(mailboxId, row.thread_id!);
				for (const m of messages) if (m.folder_id === row.folder_id) out.add(m.id);
			}),
		);
		return [...out];
	};

	const invalidateMail = () => {
		if (!mailboxId) return;
		queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
		queryClient.invalidateQueries({ queryKey: queryKeys.folders.list(mailboxId) });
	};
	// Offline reading: the newest inbox conversations are fetched in the background.
	useEffect(() => {
		if (!mailboxId || folder !== Folders.INBOX || !emails.length) return;
		prefetchForOffline(queryClient, mailboxId, emails, (id) => api.getEmail(mailboxId, id), (t) => api.getThread(mailboxId, t));
	}, [mailboxId, folder, emails, queryClient]);
	const { pull, busy: pulling } = usePullToRefresh(listRef, () =>
		mailboxId
			? Promise.all([queryClient.refetchQueries({ queryKey: ["emails", mailboxId] }), queryClient.refetchQueries({ queryKey: queryKeys.folders.list(mailboxId) })])
			: undefined,
	);

	// ── selection ────────────────────────────────────────────────────
	const setSelection = (ids: string[]) => setSelected(new Set(ids));

	const toggleRow = (index: number, checked: boolean, shiftKey: boolean) => {
		const ids = emails.map((e) => e.id);
		let range: string[] = [];

		if (shiftKey && lastClickedRef.current !== null) {
			const a = Math.min(lastClickedRef.current, index);
			const b = Math.max(lastClickedRef.current, index);
			range = ids.slice(a, b + 1);
		}

		const next = new Set(selected);
		if (checked) {
			next.add(ids[index]);
			for (const id of range) next.add(id);
		} else {
			next.delete(ids[index]);
			if (range.length) for (const id of range) next.delete(id);
		}
		lastClickedRef.current = index;
		setSelected(next);
	};

	const toggleAll = (checked: boolean) => {
		setSelection(checked ? emails.map((e) => e.id) : []);
		lastClickedRef.current = null;
	};

	// Scroll position and selection come back after a refresh (this tab, per
	// folder and page), once the list has loaded.
	const rememberTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const rememberView = (patch: { top?: number; ids?: string[] }) => {
		clearTimeout(rememberTimer.current);
		rememberTimer.current = setTimeout(() => {
			try {
				const prev = JSON.parse(sessionStorage.getItem(viewKey) ?? "{}");
				sessionStorage.setItem(viewKey, JSON.stringify({ ...prev, ...patch }));
			} catch {}
		}, 150);
	};
	const restoredView = useRef<string | null>(null);
	useEffect(() => {
		if (!emails.length || restoredView.current === viewKey) return;
		restoredView.current = viewKey;
		try {
			const saved = JSON.parse(sessionStorage.getItem(viewKey) ?? "{}") as { top?: number; ids?: string[] };
			if (saved.ids?.length) {
				const here = new Set(emails.map((e) => e.id));
				const keep = saved.ids.filter((id) => here.has(id));
				if (keep.length) setSelected(new Set(keep));
			}
			if (saved.top) requestAnimationFrame(() => listRef.current?.scrollTo({ top: saved.top }));
		} catch {}
	}, [emails, viewKey]);
	useEffect(() => {
		if (restoredView.current === viewKey) rememberView({ ids: [...selected] });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selected]);

	// ── keyboard (Gmail-style; "?" lists them, Settings can turn them off) ──
	// The cursor is the row j/k move to; actions without a selection use the
	// open message, else the cursor row.
	const [cursor, setCursor] = useState(-1);
	const [scrolled, setScrolled] = useState(false);
	useEffect(() => {
		if (!selectedEmailId) return;
		const i = emails.findIndex((e) => e.id === selectedEmailId);
		if (i >= 0) setCursor(i);
	}, [selectedEmailId, emails]);
	useEffect(() => setCursor(-1), [folder, page]);
	const shortcutsOn = usePrefs((p) => p.keyboardShortcuts);
	const cursorRow = cursor >= 0 ? emails[cursor] : undefined;
	const openRow = selectedEmailId ? emails.find((e) => e.id === selectedEmailId) : undefined;
	const focusRow = openRow ?? cursorRow;
	const keyTargets = () => (selected.size ? emails.filter((e) => selected.has(e.id)) : focusRow ? [focusRow] : []);
	const moveCursor = (delta: number) => {
		if (!emails.length) return;
		const next = Math.min(emails.length - 1, Math.max(0, (cursor < 0 ? (delta > 0 ? -1 : emails.length) : cursor) + delta));
		setCursor(next);
		document.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
		// With a message open, j/k step through messages, as in Gmail.
		if (selectedEmailId) handleRowClick(emails[next]);
	};
	useShortcuts(
		{
			j: () => moveCursor(1),
			k: () => moveCursor(-1),
			arrowdown: () => !selectedEmailId && moveCursor(1),
			arrowup: () => !selectedEmailId && moveCursor(-1),
			o: () => cursorRow && handleRowClick(cursorRow),
			enter: () => cursorRow && !selectedEmailId && handleRowClick(cursorRow),
			u: () => selectedEmailId && closePanel(),
			x: () => {
				if (!cursorRow) return;
				const next = new Set(selected);
				if (next.has(cursorRow.id)) next.delete(cursorRow.id);
				else next.add(cursorRow.id);
				setSelected(next);
			},
			"shift+a": () => toggleAll(selected.size !== emails.length),
			e: () => {
				const t = keyTargets();
				if (t.length && folder !== Folders.ARCHIVE) void bulkMove(Folders.ARCHIVE, t.map((r) => r.id));
			},
			"#": () => {
				const t = keyTargets();
				if (t.length) void bulkDelete(t.map((r) => r.id));
			},
			"!": () => {
				const t = keyTargets();
				if (!t.length || folder === Folders.DRAFT || folder === Folders.SENT) return;
				void bulkMove(folder === Folders.SPAM ? Folders.INBOX : Folders.SPAM, t.map((r) => r.id));
			},
			m: () => {
				const t = keyTargets();
				if (t.length && folder !== Folders.DRAFT && folder !== Folders.SENT) void muteRows(t.map((r) => r.id));
			},
			l: () => {
				const t = keyTargets();
				const el = t.length ? document.querySelector<HTMLElement>(`[data-row="${emails.indexOf(t[0])}"]`) : null;
				if (el) {
					const r = el.getBoundingClientRect();
					setLabelMenu({ anchor: { x: r.left + 48, y: r.bottom }, ids: t.map((x) => x.id) });
				}
			},
			b: () => {
				const t = keyTargets();
				if (!t.length || !canSnooze) return;
				openSnooze(t.map((r) => r.id), document.querySelector(`[data-row="${emails.indexOf(t[0])}"]`));
			},
			s: () => {
				const t = keyTargets();
				if (t.length) void bulkUpdate({ starred: !t.every((r) => r.starred) }, t.map((r) => r.id));
			},
			"shift+i": () => {
				const t = keyTargets();
				if (t.length) void bulkUpdate({ read: true }, t.map((r) => r.id));
			},
			"shift+u": () => {
				const t = keyTargets();
				if (t.length) void bulkUpdate({ read: false }, t.map((r) => r.id));
			},
			r: () => focusRow && void composeFrom(focusRow, "reply"),
			a: () => focusRow && void composeFrom(focusRow, "reply-all"),
			f: () => focusRow && void composeFrom(focusRow, "forward"),
			v: () => {
				const t = keyTargets();
				if (!t.length) return;
				const row = document.querySelector(`[data-row="${emails.indexOf(t[0])}"]`)?.getBoundingClientRect();
				setMoveMenu({ x: row ? row.left + 80 : window.innerWidth / 2, y: row ? row.bottom : window.innerHeight / 3, ids: t.map((r) => r.id) });
			},
			escape: () => selected.size && setSelection([]),
			delete: () => selected.size && void bulkDelete(),
			backspace: () => selected.size && void bulkDelete(),
		},
		shortcutsOn,
	);
	// Select-all is standard, so it works even with single-key shortcuts off.
	useShortcuts({
		"mod+a": () => {
			if (!isTyping()) toggleAll(true);
		},
	});

	// ── actions ──────────────────────────────────────────────────────
	const toggleStar = (e: React.MouseEvent, email: Email) => {
		e.preventDefault();
		e.stopPropagation();
		if (mailboxId)
			updateEmail.mutate({
				mailboxId,
				id: email.id,
				data: { starred: !email.starred },
			});
	};

	const handleDelete = async (e: React.MouseEvent, emailId: string) => {
		e.preventDefault();
		e.stopPropagation();
		if (!mailboxId) return;
		// Outside Trash, Delete moves to Trash (Undo moves it back). In Trash it is
		// deleted for good, with its attachments, and always asks first.
		const inTrash = folder === Folders.TRASH;
		if (inTrash || confirmBeforeDelete) {
			const ok = await confirmDialog(
				inTrash
					? {
							title: "Delete forever?",
							body: "This email and its attachments will be deleted permanently. This can't be undone.",
							confirmLabel: "Delete forever",
							destructive: true,
						}
					: {
							title: "Move this email to Trash?",
							body: "You can restore it from Trash.",
							confirmLabel: "Move to Trash",
							destructive: true,
						},
			);
			if (!ok) return;
		}
		if (selectedEmailId === emailId) closePanel();
		let ids = [emailId];
		try {
			ids = await expandRows([emailId]);
		} catch {
			// Fall back to the newest message alone.
		}
		if (inTrash) {
			for (const id of ids)
				deleteEmail.mutate({ mailboxId, id }, { onError: () => toast.add({ title: "Could not delete the email", variant: "error" }) });
			toast.add({ title: "Deleted forever" });
			return;
		}
		for (const id of ids)
			moveEmail.mutate(
				{ mailboxId, id, folderId: Folders.TRASH },
				{ onError: () => toast.add({ title: "Could not move the email to Trash", variant: "error" }) },
			);
		const backTo = folder && folder !== STARRED_VIEW ? folder : Folders.INBOX;
		toast.add({
			title: "Moved to Trash",
			actions: [
				{
					children: "Undo",
					onClick: async () => {
						try {
							await Promise.all(ids.map((id) => api.moveEmail(mailboxId, id, backTo)));
						} catch {
							toast.add({ title: "Could not undo the delete", variant: "error" });
						} finally {
							invalidateMail();
						}
					},
				},
			],
		});
	};

	async function bulkDelete(only?: string[]) {
		const ids = only ?? [...selected];
		if (!mailboxId || ids.length === 0) return;
		const n = `${ids.length} email${ids.length === 1 ? "" : "s"}`;
		const inTrash = folder === Folders.TRASH;
		if (inTrash || confirmBeforeDelete) {
			const ok = await confirmDialog(
				inTrash
					? {
							title: `Delete ${n} forever?`,
							body: "They and their attachments will be deleted permanently. This can't be undone.",
							confirmLabel: "Delete forever",
							destructive: true,
						}
					: {
							title: `Move ${n} to Trash?`,
							body: "You can restore them from Trash.",
							confirmLabel: "Move to Trash",
							destructive: true,
						},
			);
			if (!ok) return false;
		}
		setBulkBusy(true);
		try {
			// Outside Trash this is a move, so Undo can bring them back.
			const all = await expandRows(ids);
			await Promise.all(all.map((id) => (inTrash ? api.deleteEmail(mailboxId, id) : api.moveEmail(mailboxId, id, Folders.TRASH))));
			if (selectedEmailId && ids.includes(selectedEmailId)) closePanel();
			setSelected(new Set());
			invalidateMail();
			const backTo = folder && folder !== STARRED_VIEW ? folder : Folders.INBOX;
			toast.add({
				title: inTrash ? `Deleted ${n} forever` : `Moved ${n} to Trash`,
				actions: inTrash
					? undefined
					: [
							{
								children: "Undo",
								onClick: async () => {
									try {
										await Promise.all(all.map((id) => api.moveEmail(mailboxId, id, backTo)));
									} catch {
										toast.add({ title: "Could not undo the delete", variant: "error" });
									} finally {
										invalidateMail();
									}
								},
							},
						],
			});
		} catch {
			toast.add({ title: "Could not delete the selected emails", variant: "error" });
		} finally {
			setBulkBusy(false);
		}
	}

	async function bulkUpdate(data: { read?: boolean; starred?: boolean }, only?: string[]) {
		const ids = only ?? [...selected];
		if (!mailboxId || ids.length === 0) return;
		setBulkBusy(true);
		try {
			if (data.read === true) {
				// Mark every message of each conversation read, so the unread dot and counts clear.
				const rows = emails.filter((e) => ids.includes(e.id));
				await Promise.all(rows.map((e) => (e.thread_id ? api.markThreadRead(mailboxId, e.thread_id) : api.updateEmail(mailboxId, e.id, data))));
			} else {
				await Promise.all(ids.map((id) => api.updateEmail(mailboxId, id, data)));
			}
			invalidateMail();
			const n = ids.length;
			toast.add({
				title:
					data.read === true
						? `Marked ${n} as read`
						: data.read === false
							? `Marked ${n} as unread`
							: data.starred === false
								? `Removed the star from ${n}`
								: `Starred ${n} email${n === 1 ? "" : "s"}`,
			});
		} catch {
			toast.add({ title: "Could not update the selected emails", variant: "error" });
		} finally {
			setBulkBusy(false);
		}
	}

	async function bulkMove(folderId: string, only?: string[]) {
		const ids = only ?? [...selected];
		if (!mailboxId || ids.length === 0) return;
		const backTo = folder && folder !== STARRED_VIEW ? folder : Folders.INBOX;
		const target = folders.find((f) => f.id === folderId)?.name ?? folderId;
		setBulkBusy(true);
		try {
			const all = await expandRows(ids);
			await Promise.all(all.map((id) => api.moveEmail(mailboxId, id, folderId)));
			if (selectedEmailId && ids.includes(selectedEmailId)) closePanel();
			setSelected(new Set());
			invalidateMail();
			toast.add({
				title: `Moved ${ids.length} to ${target}`,
				actions: [
					{
						children: "Undo",
						onClick: async () => {
							try {
								await Promise.all(all.map((id) => api.moveEmail(mailboxId, id, backTo)));
								invalidateMail();
							} catch {
								toast.add({ title: "Could not undo the move", variant: "error" });
							}
						},
					},
				],
			});
		} catch {
			toast.add({ title: "Could not move the selected emails", variant: "error" });
		} finally {
			setBulkBusy(false);
		}
	}

	/** Gmail's Mute: the conversation leaves the inbox and its replies skip it. */
	async function muteRows(ids: string[]) {
		if (!mailboxId || !ids.length) return;
		const backTo = folder && folder !== STARRED_VIEW ? folder : Folders.INBOX;
		try {
			const all = await expandRows(ids);
			await Promise.all(ids.map((id) => api.muteEmail(mailboxId, id)));
			if (selectedEmailId && ids.includes(selectedEmailId)) closePanel();
			setSelected(new Set());
			invalidateMail();
			toast.add({
				title: ids.length === 1 ? "Conversation muted" : `Muted ${ids.length} conversations`,
				actions: [
					{
						children: "Undo",
						onClick: async () => {
							await Promise.all(ids.map((id) => api.unmuteEmail(mailboxId, id)));
							await Promise.all(all.map((id) => api.moveEmail(mailboxId, id, backTo)));
							invalidateMail();
						},
					},
				],
			});
		} catch {
			toast.add({ title: "Could not mute", variant: "error" });
		}
	}

	async function markAllRead() {
		if (!mailboxId || !folder || folder === STARRED_VIEW) return;
		try {
			const { marked } = await api.markFolderRead(mailboxId, folder);
			toast.add({ title: marked ? `Marked ${marked} as read` : "Everything here is already read", variant: "success" });
		} catch {
			toast.add({ title: "Could not mark all as read", variant: "error" });
		} finally {
			invalidateMail();
		}
	}

	// Rows dropped on a sidebar folder (the Sidebar sends this event): move them there, or star them on Starred.
	const dropRef = useRef<(e: Event) => void>(() => {});
	dropRef.current = (e: Event) => {
		const { ids, folderId } = (e as CustomEvent<{ ids: string[]; folderId: string }>).detail;
		const known = ids.filter((id) => emails.some((m) => m.id === id));
		if (!known.length || folderId === folder) return;
		if (folderId === STARRED_VIEW) void bulkUpdate({ starred: true }, known);
		else if (folderId.startsWith(LABEL_VIEW_PREFIX)) {
			const id = folderId.slice(LABEL_VIEW_PREFIX.length);
			void labelActions.apply(known, [id]).then(() => toast.add({ title: `Labelled ${known.length} "${labelById.get(id)?.name ?? ""}"` }));
		}
		else void bulkMove(folderId, known);
	};
	useEffect(() => {
		const on = (e: Event) => dropRef.current(e);
		window.addEventListener("mail:drop", on);
		return () => window.removeEventListener("mail:drop", on);
	}, []);

	/** What a swipe does on this row (Settings > Swipe actions), or null where it doesn't apply. */
	const swipeAction = (choice: SwipeChoice, email: Email, index: number): SwipeAction | null => {
		switch (choice) {
			case "archive":
				if (folder === Folders.ARCHIVE || folder === Folders.TRASH || folder === Folders.DRAFT) return null;
				return { label: "Archive", icon: <ArchiveOutlinedIcon />, color: "#1e8e3e", removes: true, run: () => void bulkMove(Folders.ARCHIVE, [email.id]) };
			case "trash":
				return { label: folder === Folders.TRASH ? "Delete forever" : "Delete", icon: <DeleteOutlinedIcon />, color: "#d93025", removes: true, run: () => bulkDelete([email.id]) };
			case "read": {
				if (folder === Folders.DRAFT) return null;
				const unread = hasUnread(email);
				return {
					label: unread ? "Mark as read" : "Mark as unread",
					icon: unread ? <MarkEmailReadOutlinedIcon /> : <MarkEmailUnreadOutlinedIcon />,
					color: "#1a73e8",
					run: () => void bulkUpdate({ read: unread }, [email.id]),
				};
			}
			case "snooze":
				if (!canSnooze) return null;
				return { label: "Snooze", icon: <SnoozeIcon />, color: "#e8710a", run: () => openSnooze([email.id], document.querySelector(`[data-row="${index}"]`)) };
			default:
				return null;
		}
	};

	// Thread-aware helpers
	const hasUnread = (email: Email): boolean => {
		if (email.thread_unread_count !== undefined) {
			return email.thread_unread_count > 0;
		}
		return !email.read;
	};

	const handleRowClick = (email: Email) => {
		selectEmail(email.id);
		if (!mailboxId || !markReadOnOpen || !hasUnread(email)) return;
		if (email.thread_id && email.thread_count && email.thread_count > 1) {
			markThreadRead.mutate({ mailboxId, threadId: email.thread_id });
		} else {
			updateEmail.mutate({ mailboxId, id: email.id, data: { read: true } });
		}
	};

	// The open conversation's Newer/Older arrows step through this list (this page).
	const navRef = useRef({ emails, open: handleRowClick });
	navRef.current = { emails, open: handleRowClick };
	useEffect(() => {
		setListNav({
			ids: emails.map((e) => e.id),
			offset: (page - 1) * pageSize,
			total: totalCount,
			open: (id) => {
				const i = navRef.current.emails.findIndex((e) => e.id === id);
				if (i < 0) return;
				setCursor(i);
				navRef.current.open(navRef.current.emails[i]);
			},
		});
	}, [emails, page, pageSize, totalCount]);
	useEffect(() => () => setListNav(null), []);

	const formatParticipants = (email: Email): string => {
		if (email.participants) {
			const names = email.participants
				.split(",")
				.map((p) => p.trim().split("@")[0])
				.filter((name, idx, arr) => arr.indexOf(name) === idx);
			if (names.length <= 3) return names.join(", ");
			return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
		}
		return email.sender.split("@")[0];
	};

	const rowPy = rowPadding(density);

	// ── right-click menu ─────────────────────────────────────────────
	const [menu, setMenu] = useState<{ x: number; y: number; email: Email | null } | null>(null);
	const [moveMenu, setMoveMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);
	// Snooze menu: at a point (right-click, keyboard, hover button) for these rows.
	const [snoozeAt, setSnoozeAt] = useState<{ top: number; left: number; ids: string[]; open: boolean } | null>(null);
	const { snooze, unsnooze } = useSnoozeActions(mailboxId);
	const inSnoozed = folder === Folders.SNOOZED;
	const swipeRight = usePrefs((p) => p.swipeRight);
	const swipeLeft = usePrefs((p) => p.swipeLeft);
	const inScheduled = folder === SCHEDULED_VIEW;
	/** Cancel scheduled sends: they go back to Drafts, as Gmail does. */
	async function cancelScheduled(ids: string[]) {
		if (!mailboxId || !ids.length) return;
		const results = await Promise.allSettled(ids.map((id) => api.cancelSend(mailboxId, id)));
		const failed = results.filter((r) => r.status === "rejected").length;
		if (selectedEmailId && ids.includes(selectedEmailId)) closePanel();
		setSelected(new Set());
		invalidateMail();
		toast.add(
			failed
				? { title: failed === ids.length ? "Too late to cancel: already sending" : `${ids.length - failed} cancelled; ${failed} already sending`, variant: "error" }
				: { title: ids.length === 1 ? "Send cancelled; it's in Drafts" : `Cancelled ${ids.length}; they're in Drafts`, variant: "success" },
		);
	}
	const canSnooze = folder !== Folders.DRAFT && folder !== Folders.SENT && folder !== Folders.TRASH && folder !== Folders.SPAM && !inSnoozed && folder !== SCHEDULED_VIEW;
	const openSnooze = (ids: string[], el?: Element | null) => {
		const r = el?.getBoundingClientRect();
		setSnoozeAt({ top: r ? r.bottom : window.innerHeight / 3, left: r ? r.left : window.innerWidth / 2, ids, open: true });
	};
	const afterSnooze = (ids: string[]) => () => {
		if (selectedEmailId && ids.includes(selectedEmailId)) closePanel();
		setSelected(new Set());
	};
	const moveTargets = folders.filter((f) => f.id !== folder && f.id !== Folders.DRAFT && f.id !== Folders.SENT && f.id !== Folders.SNOOZED);

	const openRowMenu = (e: React.MouseEvent, email: Email) => {
		e.preventDefault();
		e.stopPropagation();
		// Right-clicking an unselected row acts on that row alone, as in Drive.
		if (!selected.has(email.id)) setSelection([]);
		setMenu({ x: e.clientX, y: e.clientY, email });
	};

	/** The rows a menu action applies to: the selection if the row is in it, else the row. */
	const menuTargets = (email: Email) => (selected.has(email.id) ? emails.filter((e) => selected.has(e.id)) : [email]);

	const composeFrom = async (email: Email, mode: "reply" | "reply-all" | "forward") => {
		if (!mailboxId) return;
		try {
			const full = await api.getEmail(mailboxId, email.id);
			startCompose({ mode, originalEmail: full });
		} catch {
			toast.add({ title: "Could not open the email", variant: "error" });
		}
	};

	const rowMenuEntries = (email: Email) => {
		const targets = menuTargets(email);
		const ids = targets.map((t) => t.id);
		const one = targets.length === 1;
		const allRead = targets.every((t) => !hasUnread(t));
		const allStarred = targets.every((t) => t.starred);
		const run = (fn: () => unknown) => () => {
			setMenu(null);
			void fn();
		};
		if (inScheduled) {
			return [
				one && <MenuEntry key="open" icon={<OpenInNewIcon fontSize="small" />} label="Open" hint="Enter" onClick={run(() => handleRowClick(email))} />,
				<MenuEntry key="cancel" icon={<CancelScheduleSendOutlinedIcon fontSize="small" />} label="Cancel send" danger onClick={run(() => cancelScheduled(ids))} />,
			].filter(Boolean);
		}
		return [
			one && <MenuEntry key="open" icon={<OpenInNewIcon fontSize="small" />} label="Open" hint="Enter" onClick={run(() => handleRowClick(email))} />,
			one && folder !== Folders.DRAFT && (
				<MenuEntry key="reply" icon={<ReplyIcon fontSize="small" />} label="Reply" onClick={run(() => composeFrom(email, "reply"))} />
			),
			one && folder !== Folders.DRAFT && (
				<MenuEntry key="reply-all" icon={<ReplyAllIcon fontSize="small" />} label="Reply all" onClick={run(() => composeFrom(email, "reply-all"))} />
			),
			one && folder !== Folders.DRAFT && (
				<MenuEntry key="forward" icon={<ForwardIcon fontSize="small" />} label="Forward" onClick={run(() => composeFrom(email, "forward"))} />
			),
			one && folder !== Folders.DRAFT && <Divider key="d1" />,
			<MenuEntry
				key="read"
				icon={allRead ? <MarkEmailUnreadOutlinedIcon fontSize="small" /> : <MarkEmailReadOutlinedIcon fontSize="small" />}
				label={allRead ? "Mark as unread" : "Mark as read"}
				onClick={run(() => bulkUpdate({ read: !allRead }, ids))}
			/>,
			<MenuEntry
				key="star"
				icon={allStarred ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
				label={allStarred ? "Remove star" : "Add star"}
				onClick={run(() => bulkUpdate({ starred: !allStarred }, ids))}
			/>,
			<Divider key="d2" />,
			folder !== Folders.ARCHIVE && folder !== Folders.TRASH && (
				<MenuEntry key="archive" icon={<ArchiveOutlinedIcon fontSize="small" />} label="Archive" onClick={run(() => bulkMove(Folders.ARCHIVE, ids))} />
			),
			canSnooze && (
				<MenuEntry
					key="snooze"
					icon={<SnoozeIcon fontSize="small" />}
					label="Snooze…"
					hint="B"
					onClick={() => {
						const at = menu;
						setMenu(null);
						if (at) setSnoozeAt({ top: at.y, left: at.x, ids, open: true });
					}}
				/>
			),
			folder !== Folders.DRAFT && folder !== Folders.SENT && (
				<MenuEntry key="mute" icon={<NotificationsOffOutlinedIcon fontSize="small" />} label="Mute" hint="M" onClick={run(() => muteRows(ids))} />
			),
			folder !== Folders.DRAFT && folder !== Folders.SENT && folder !== Folders.TRASH && (
				<MenuEntry
					key="spam"
					icon={folder === Folders.SPAM ? <MoveToInboxOutlinedIcon fontSize="small" /> : <ReportGmailerrorredOutlinedIcon fontSize="small" />}
					label={folder === Folders.SPAM ? "Not spam" : "Report spam"}
					hint="!"
					onClick={run(() => bulkMove(folder === Folders.SPAM ? Folders.INBOX : Folders.SPAM, ids))}
				/>
			),
			inSnoozed && (
				<MenuEntry key="unsnooze" icon={<MoveToInboxOutlinedIcon fontSize="small" />} label="Unsnooze" onClick={run(() => unsnooze(ids))} />
			),
			(folder === Folders.ARCHIVE || folder === Folders.TRASH) && (
				<MenuEntry key="inbox" icon={<MoveToInboxOutlinedIcon fontSize="small" />} label="Move to Inbox" onClick={run(() => bulkMove(Folders.INBOX, ids))} />
			),
			moveTargets.length > 0 && (
				<MenuEntry
					key="move"
					icon={<DriveFileMoveOutlinedIcon fontSize="small" />}
					label="Move to…"
					onClick={() => {
						const at = menu;
						setMenu(null);
						if (at) setMoveMenu({ x: at.x, y: at.y, ids });
					}}
				/>
			),
			<Divider key="d3" />,
			<MenuEntry
				key="delete"
				icon={folder === Folders.TRASH ? <DeleteForeverOutlinedIcon fontSize="small" /> : <DeleteOutlinedIcon fontSize="small" />}
				label={folder === Folders.TRASH ? "Delete forever" : "Delete"}
				hint="Delete"
				danger={folder === Folders.TRASH}
				onClick={run(() => bulkDelete(ids))}
			/>,
		].filter(Boolean);
	};

	return (
		<MailboxSplitView selectedEmailId={selectedEmailId} isComposing={isComposing}>
			<ViewHeader
				title={
					<Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0 }}>
						<Checkbox
							checked={allSelected}
							indeterminate={!allSelected && someSelected}
							onChange={(e) => toggleAll(e.target.checked)}
							disabled={emails.length === 0}
							slotProps={{ input: { "aria-label": "Select all conversations" } }}
						/>
						<Box sx={{ flex: 1, minWidth: 0 }}>
							{selectedCount > 0 ? (
								<SelectionBar count={selectedCount} onClear={() => setSelection([])}>
									<ActionButton title="Mark as read" disabled={bulkBusy} onClick={() => void bulkUpdate({ read: true })}>
										<MarkEmailReadOutlinedIcon />
									</ActionButton>
									<ActionButton title="Mark as unread" disabled={bulkBusy} onClick={() => void bulkUpdate({ read: false })}>
										<MarkEmailUnreadOutlinedIcon />
									</ActionButton>
									<ActionButton title="Add star" disabled={bulkBusy} onClick={() => void bulkUpdate({ starred: true })}>
										<StarBorderIcon />
									</ActionButton>
									{folder !== Folders.ARCHIVE && folder !== Folders.TRASH && (
										<ActionButton title="Archive" disabled={bulkBusy} onClick={() => void bulkMove(Folders.ARCHIVE)}>
											<ArchiveOutlinedIcon />
										</ActionButton>
									)}
									{inScheduled && (
										<ActionButton title="Cancel send" disabled={bulkBusy} onClick={() => void cancelScheduled([...selected])}>
											<CancelScheduleSendOutlinedIcon />
										</ActionButton>
									)}
									{canSnooze && (
										<ActionButton title="Snooze" disabled={bulkBusy} onClick={(e) => openSnooze([...selected], e.currentTarget)}>
											<SnoozeIcon />
										</ActionButton>
									)}
									{inSnoozed && (
										<ActionButton title="Unsnooze" disabled={bulkBusy} onClick={() => void unsnooze([...selected]).then(afterSnooze([...selected]))}>
											<MoveToInboxOutlinedIcon />
										</ActionButton>
									)}
									<ActionButton
										title="Label as… (l)"
										disabled={bulkBusy}
										onClick={(e) => setLabelMenu({ anchor: e.currentTarget, ids: [...selected] })}
									>
										<LabelOutlinedIcon />
									</ActionButton>
									{viewLabel && (
										<ActionButton
											title={`Remove label "${viewLabel.name}"`}
											disabled={bulkBusy}
											onClick={() => {
												const ids = [...selected];
												setSelected(new Set());
												void labelActions.apply(ids, [], [viewLabel.id]);
											}}
										>
											<LabelOffOutlinedIcon />
										</ActionButton>
									)}
									{moveTargets.length > 0 && (
										<ActionButton
											title="Move to…"
											disabled={bulkBusy}
											onClick={(e) => {
												const r = e.currentTarget.getBoundingClientRect();
												setMoveMenu({ x: r.left, y: r.bottom, ids: [...selected] });
											}}
										>
											<DriveFileMoveOutlinedIcon />
										</ActionButton>
									)}
									<ActionButton title={folder === Folders.TRASH ? "Delete forever" : "Delete"} disabled={bulkBusy} onClick={() => void bulkDelete()}>
										{folder === Folders.TRASH ? <DeleteForeverOutlinedIcon /> : <DeleteOutlinedIcon />}
									</ActionButton>
								</SelectionBar>
							) : (
								<Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
									<Box
										aria-hidden
										sx={{
											display: { xs: "none", sm: "flex" },
											width: 36,
											height: 36,
											borderRadius: 2.5,
											alignItems: "center",
											justifyContent: "center",
											color: viewLabel ? labelColor(viewLabel) : folderColor(folder ?? "inbox"),
											bgcolor: `color-mix(in srgb, ${viewLabel ? labelColor(viewLabel) : folderColor(folder ?? "inbox")} 16%, transparent)`,
										}}
									>
										{viewLabel ? <LabelOutlinedIcon fontSize="small" /> : folderIcon(folder ?? "inbox", { fontSize: "small" })}
									</Box>
									<ViewTitle>{folderName}</ViewTitle>
								</Stack>
							)}
						</Box>
					</Box>
				}
			>
				{folderUnread > 0 && selectedCount === 0 && folder !== STARRED_VIEW && (
					<Tooltip title="Mark all as read">
						<IconButton size="small" aria-label="Mark all as read" onClick={() => void markAllRead()} sx={{ mr: 0.5 }}>
							<DoneAllIcon fontSize="small" />
						</IconButton>
					</Tooltip>
				)}
				{totalCount > 0 && selectedCount === 0 && (
					<Typography variant="body2" color="text.secondary" sx={{ mr: 1, display: { xs: "none", sm: "block" }, whiteSpace: "nowrap" }}>
						{totalCount} conversation{totalCount !== 1 ? "s" : ""}
					</Typography>
				)}
			</ViewHeader>

			{/* Email rows */}
			<Box
				ref={listRef}
				sx={{ flex: 1, overflowY: "auto", containerType: "inline-size", containerName: "list", position: "relative", overscrollBehaviorY: "contain", pb: { xs: 11, md: 0 } }}
				onScroll={(e) => {
					const top = (e.currentTarget as HTMLElement).scrollTop;
					setScrolled(top > 24);
					rememberView({ top });
				}}
				onContextMenu={(e) => {
					e.preventDefault();
					setMenu({ x: e.clientX, y: e.clientY, email: null });
				}}
			>
				<PullIndicator pull={pull} busy={pulling} />
				{folder === Folders.INBOX && mailboxId && <FollowupSection mailboxId={mailboxId} onOpen={(id) => selectEmail(id)} />}
				{noDataYet && fetchStatus === "paused" ? (
					// Offline, and this folder was never opened here: nothing saved to show.
					<Box sx={{ py: 8 }}>
						<EmptyState icon={<CloudOffOutlinedIcon />} title="Not saved for offline" body="This folder hasn't been opened on this device yet. It will load when you're back online." />
					</Box>
				) : (isRefreshing || noDataYet) && emails.length === 0 ? (
					<EmailListSkeleton />
				) : emails.length > 0 ? (
					<TransitionGroup component={null}>
						{emails.flatMap((email, index) => {
							// A heading where the date group changes (Today, Yesterday, …).
							const group = dateGroup(email.date);
							const heading =
								index === 0 || dateGroup(emails[index - 1].date) !== group ? (
									<Collapse key={`group-${group}`} timeout={200}>
										<Typography
											component="h3"
											variant="caption"
											sx={{ display: "block", px: { xs: 2, md: 2.5 }, pt: index === 0 ? 1 : 2, pb: 0.75, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", color: "text.secondary", borderBottom: 1, borderColor: "divider" }}
										>
											{group}
										</Typography>
									</Collapse>
								) : null;
							const isSelected = selectedEmailId === email.id;
							const checked = selected.has(email.id);
							const snippet = getSnippetText(email.snippet);
							const unread = hasUnread(email);
							const row = (
								<Collapse key={email.id} timeout={200}>
								<SwipeRow disabled={inScheduled} right={swipeAction(swipeRight, email, index)} left={swipeAction(swipeLeft, email, index)}>
								<Box
									className="mail-row"
									role="button"
									tabIndex={0}
									draggable={folder !== Folders.DRAFT && !inScheduled}
									onDragStart={(e) => {
										const ids = selected.has(email.id) ? [...selected] : [email.id];
										e.dataTransfer.setData("application/x-mail-ids", JSON.stringify(ids));
										e.dataTransfer.effectAllowed = "move";
										// A small label instead of a ghost of the whole row.
										const tag = document.createElement("div");
										tag.textContent = ids.length === 1 ? email.subject || "1 conversation" : `${ids.length} conversations`;
										tag.style.cssText = "position:fixed;top:-100px;padding:6px 12px;border-radius:8px;background:#0b57d0;color:#fff;font:500 13px 'Google Sans',sans-serif;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
										document.body.appendChild(tag);
										e.dataTransfer.setDragImage(tag, 12, 12);
										setTimeout(() => tag.remove(), 0);
									}}
									data-row={index}
									onClick={() => {
										setCursor(index);
										handleRowClick(email);
									}}
									onPointerDown={(e) => {
										lastPointer.current = e.pointerType;
									}}
									onContextMenu={(e) => {
										if (lastPointer.current === "touch") {
											e.preventDefault();
											e.stopPropagation();
											haptic("select");
											toggleRow(index, !checked, false);
											return;
										}
										openRowMenu(e, email);
									}}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											handleRowClick(email);
										}
									}}
									sx={{
										display: "flex",
										alignItems: "center",
										gap: 1,
										width: "100%",
										textAlign: "left",
										cursor: "pointer",
										borderBottom: 1,
										borderColor: "divider",
										px: isPanelOpen ? { xs: 1.5, md: 1.5 } : { xs: 1.5, md: 2.5 },
										py: rowPy,
										bgcolor: checked ? "action.selected" : isSelected ? "action.focus" : unread ? "var(--row-unread-bg)" : "var(--row-read-bg)",
										// The keyboard cursor (j/k): a bar on the left, as in Gmail.
										boxShadow: index === cursor && shortcutsOn ? "inset 3px 0 0 var(--mui-palette-primary-main)" : "none",
										// Wide list: the hover actions take the date's place, as in Gmail.
										"@container list (min-width: 760px)": { "@media (hover: hover)": { "&:hover .row-meta": { display: "none" } } },
										"@media (hover: hover)": { "&:hover .row-actions": { display: "flex" }, "&:hover": { bgcolor: checked ? "action.selected" : "action.hover", boxShadow: index === cursor && shortcutsOn ? "inset 3px 0 0 var(--mui-palette-primary-main)" : "inset 1px 0 0 var(--mui-palette-divider), inset -1px 0 0 var(--mui-palette-divider), 0 1px 2px 0 rgba(60,64,67,.3), 0 1px 3px 1px rgba(60,64,67,.15)", zIndex: 1, position: "relative" } },
									}}
								>
									<Checkbox
										size="small"
										checked={checked}
										onClick={(e) => e.stopPropagation()}
										onKeyDown={(e) => {
											// Space/Enter toggle the box; don't let the row open the message. Other keys (Delete, Esc) still reach the list shortcuts.
											if (e.key === " " || e.key === "Enter") e.stopPropagation();
										}}
										onChange={(e) =>
											toggleRow(index, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)
										}
										slotProps={{ input: { "aria-label": `Select ${email.subject}` } }}
										sx={{ p: 0.5, display: { xs: "none", sm: "inline-flex" } }}
									/>
									<Avatar
										component="button"
										aria-label={checked ? `Deselect ${email.subject}` : `Select ${email.subject}`}
										aria-pressed={checked}
										onClick={(e: React.MouseEvent) => {
											e.stopPropagation();
											toggleRow(index, !checked, false);
										}}
										sx={{
											display: { xs: "flex", sm: "none" },
											width: 40,
											height: 40,
											flexShrink: 0,
											border: 0,
											cursor: "pointer",
											fontSize: 17,
											color: "#fff",
											bgcolor: checked ? "primary.main" : avatarColor(email.sender),
											transition: "background-color .15s, transform .15s",
											transform: checked ? "rotateY(180deg)" : "none",
										}}
									>
										{checked ? <CheckIcon sx={{ transform: "rotateY(180deg)" }} /> : formatParticipants(email).charAt(0).toUpperCase()}
									</Avatar>

									{/* Star */}
									<IconButton
										size="small"
										aria-label={email.starred ? "Unstar" : "Star"}
										onClick={(e) => {
											e.stopPropagation();
											toggleStar(e, email);
										}}
										sx={{ p: 0.25, color: email.starred ? "warning.main" : "text.disabled", display: { xs: "none", sm: "inline-flex" } }}
									>
										{email.starred ? <StarIcon sx={{ fontSize: 16 }} /> : <StarBorderIcon sx={{ fontSize: 16 }} />}
									</IconButton>
									{/* Larger screens: the sender's picture, if that preference is on. */}
									{showAvatars && (
										<Avatar aria-hidden sx={{ display: { xs: "none", sm: "flex" }, width: 32, height: 32, fontSize: 14, flexShrink: 0, color: "#fff", bgcolor: avatarColor(email.sender) }}>
											{formatParticipants(email).charAt(0).toUpperCase()}
										</Avatar>
									)}

									{/* Content. Narrow list: sender and date, then subject — snippet. Wide list: one line, as in Gmail. */}
									<Box
										sx={{
											minWidth: 0,
											flex: 1,
											display: "grid",
											gridTemplateColumns: "minmax(0, 1fr) auto",
											gridTemplateAreas: '"who meta" "what what" "snip snip"',
											columnGap: 1,
											alignItems: "center",
											"@container list (min-width: 760px)": {
												gridTemplateColumns: "minmax(0, 168px) minmax(0, 1fr) auto",
												gridTemplateAreas: '"who what meta"',
												columnGap: 2.5,
											},
										}}
									>
										<Box sx={{ gridArea: "who", display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
											<Typography variant="body2" noWrap sx={{ fontWeight: unread ? 700 : 400, color: "text.primary", minWidth: 0 }}>
												{formatParticipants(email)}
											</Typography>
											{(email.thread_count ?? 1) > 1 && (
												<Typography component="span" variant="caption" sx={{ color: "text.secondary", fontWeight: unread ? 700 : 400, flexShrink: 0 }}>
													{email.thread_count}
												</Typography>
											)}
											{email.has_draft && (
												<Typography variant="caption" sx={{ color: "error.main", fontWeight: 600, flexShrink: 0 }}>
													Draft
												</Typography>
											)}
											{email.folder_id === Folders.SENT && <DeliveryBadge status={email.delivery_status} />}
											{email.needs_reply && !email.has_draft && (
												<Tooltip title="Needs reply">
													<ReplyIcon sx={{ fontSize: 14, color: "warning.main", flexShrink: 0 }} />
												</Tooltip>
											)}
										</Box>
										<Typography variant="body2" noWrap sx={{ gridArea: "what", mt: 0.25, "@container list (min-width: 760px)": { mt: 0 } }}>
											{(email.labels ?? [])
												.filter((id) => id !== viewLabel?.id && labelById.has(id))
												.slice(0, 3)
												.map((id) => (
													<Box key={id} component="span" sx={{ mr: 0.5 }}>
														<LabelChip label={labelById.get(id)!} onClick={() => navigate(`/mailbox/${mailboxId}/emails/${labelView(id)}`)} />
													</Box>
												))}
											<Box component="span" sx={{ fontWeight: unread ? 700 : 400, color: "text.primary" }}>
												{email.subject || "(no subject)"}
											</Box>
											{showSnippets && snippet && (
												<Box component="span" sx={{ color: "text.secondary", fontWeight: 400, display: { xs: "none", sm: "inline" } }}>
													{" "}
													&ndash; {snippet}
												</Box>
											)}
										</Typography>
										<Box className="row-meta" sx={{ gridArea: "meta", display: "flex", alignItems: "center", gap: 0.5, justifySelf: "end" }}>
											{email.has_attachments && (
												<Tooltip title="Has attachments">
													<AttachFileIcon aria-label="Has attachments" sx={{ fontSize: 16, color: "text.secondary", transform: "rotate(45deg)" }} />
												</Tooltip>
											)}
											{inScheduled && email.send_at ? (
												<Tooltip title={`Sends ${new Date(email.send_at).toLocaleString()}`}>
													<Typography variant="caption" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, fontWeight: 600, color: "#1a73e8", whiteSpace: "nowrap", fontSize: 12 }}>
														<ScheduleSendOutlinedIcon sx={{ fontSize: 14 }} />
														{formatSnoozeTime(new Date(email.send_at))}
													</Typography>
												</Tooltip>
											) : inSnoozed && email.snoozed_until ? (
												<Tooltip title={`Snoozed until ${new Date(email.snoozed_until).toLocaleString()}`}>
													<Typography variant="caption" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, fontWeight: 600, color: "#e8710a", whiteSpace: "nowrap", fontSize: 12 }}>
														<SnoozeIcon sx={{ fontSize: 14 }} />
														{formatSnoozeTime(new Date(email.snoozed_until))}
													</Typography>
												</Tooltip>
											) : (
												<Typography variant="caption" sx={{ fontWeight: unread ? 700 : 400, color: unread ? "text.primary" : "text.secondary", whiteSpace: "nowrap", fontSize: 12 }}>
													{formatListDate(email.date)}
												</Typography>
											)}
										</Box>
										{showSnippets && snippet && (
											<Typography variant="body2" color="text.secondary" noWrap sx={{ gridArea: "snip", display: { xs: "block", sm: "none" } }}>
												{snippet}
											</Typography>
										)}
									</Box>
									<IconButton
										size="small"
										aria-label={email.starred ? "Unstar" : "Star"}
										onClick={(e) => {
											e.stopPropagation();
											toggleStar(e, email);
										}}
										sx={{ display: { xs: "inline-flex", sm: "none" }, alignSelf: "flex-end", color: email.starred ? "warning.main" : "text.disabled" }}
									>
										{email.starred ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
									</IconButton>

									{/* Hover actions */}
									<Box className="row-actions" sx={{ display: "none", alignItems: "center", flexShrink: 0 }}>
										{folder !== Folders.ARCHIVE && folder !== Folders.TRASH && folder !== Folders.DRAFT && (
											<Tooltip title="Archive">
												<IconButton
													size="small"
													aria-label="Archive"
													onClick={(e) => {
														e.stopPropagation();
														void bulkMove(Folders.ARCHIVE, [email.id]);
													}}
												>
													<ArchiveOutlinedIcon sx={{ fontSize: 16 }} />
												</IconButton>
											</Tooltip>
										)}
										<Tooltip title={email.read ? "Mark unread" : "Mark read"}>
											<IconButton
												size="small"
												aria-label={email.read ? "Mark unread" : "Mark read"}
												onClick={(e) => {
													e.stopPropagation();
													if (mailboxId)
														updateEmail.mutate({ mailboxId, id: email.id, data: { read: !email.read } });
												}}
											>
												{email.read ? (
													<MarkEmailUnreadOutlinedIcon sx={{ fontSize: 16 }} />
												) : (
													<MarkEmailReadOutlinedIcon sx={{ fontSize: 16 }} />
												)}
											</IconButton>
										</Tooltip>
										<Tooltip title="Delete">
											<IconButton
												size="small"
												aria-label="Delete"
												onClick={(e) => void handleDelete(e, email.id)}
											>
												<DeleteOutlinedIcon sx={{ fontSize: 16 }} />
											</IconButton>
										</Tooltip>
										{canSnooze && (
											<Tooltip title="Snooze">
												<IconButton
													size="small"
													aria-label="Snooze"
													onClick={(e) => {
														e.stopPropagation();
														openSnooze([email.id], e.currentTarget);
													}}
												>
													<SnoozeIcon sx={{ fontSize: 16 }} />
												</IconButton>
											</Tooltip>
										)}
										{inSnoozed && (
											<Tooltip title="Unsnooze">
												<IconButton
													size="small"
													aria-label="Unsnooze"
													onClick={(e) => {
														e.stopPropagation();
														void unsnooze([email.id]);
													}}
												>
													<MoveToInboxOutlinedIcon sx={{ fontSize: 16 }} />
												</IconButton>
											</Tooltip>
										)}
									</Box>
								</Box>
								</SwipeRow>
								</Collapse>
							);
							return heading ? [heading, row] : [row];
						})}
					</TransitionGroup>
				) : (
					<FolderEmptyState folder={folder} onCompose={() => startCompose()} />
				)}
			</Box>
			<Zoom in={!isComposing}>
				<Fab
					variant={scrolled ? "circular" : "extended"}
					aria-label="Compose"
					onClick={() => startCompose()}
					sx={{
						display: { xs: "inline-flex", md: "none" },
						position: "fixed",
						right: 16,
						// Above the phone navigation bar.
						bottom: `calc(${NAV_BAR_HEIGHT + 16}px + env(safe-area-inset-bottom, 0px))`,
						zIndex: (t) => t.zIndex.speedDial,
						bgcolor: "primary.light",
						color: "primary.dark",
						borderRadius: 4,
						transition: "width .2s, padding .2s",
						"&:hover": { bgcolor: "primary.light" },
					}}
				>
					<EditOutlinedIcon sx={{ mr: scrolled ? 0 : 1 }} />
					{!scrolled && "Compose"}
				</Fab>
			</Zoom>

			{/* Pagination */}
			{totalCount > pageSize && (
				<Box sx={{ display: "flex", justifyContent: "center", py: 1.5, borderTop: 1, borderColor: "divider", flexShrink: 0 }}>
					<Pagination
						size="small"
						page={page}
						count={Math.max(1, Math.ceil(totalCount / pageSize))}
						onChange={(_, p) => setPage(p)}
					/>
				</Box>
			)}
			{menu && (
				<PositionedMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
					{menu.email
						? rowMenuEntries(menu.email)
						: [
								<MenuEntry
									key="compose"
									icon={<EditOutlinedIcon fontSize="small" />}
									label="Compose"
									onClick={() => {
										setMenu(null);
										startCompose();
									}}
								/>,
							]}
				</PositionedMenu>
			)}
			<LabelMenu mailboxId={mailboxId} anchor={labelMenu?.anchor ?? null} ids={labelMenu?.ids ?? []} current={labelMenu ? labelCounts(labelMenu.ids) : {}} onClose={() => setLabelMenu(null)} />
			<SnoozeMenu
				position={snoozeAt?.open ? { top: snoozeAt.top, left: snoozeAt.left } : null}
				// Closing keeps the ids: "Pick date & time" closes the menu before its dialog picks.
				onClose={() => setSnoozeAt((s) => (s ? { ...s, open: false } : s))}
				onPick={(until) => {
					const ids = snoozeAt?.ids ?? [];
					void snooze(ids, until, afterSnooze(ids));
				}}
			/>
			{moveMenu && (
				<PositionedMenu x={moveMenu.x} y={moveMenu.y} onClose={() => setMoveMenu(null)}>
					{moveTargets.map((f) => (
						<MenuEntry
							key={f.id}
							icon={<FolderOutlinedIcon fontSize="small" />}
							label={f.name}
							onClick={() => {
								const ids = moveMenu.ids;
								setMoveMenu(null);
								void bulkMove(f.id, ids);
							}}
						/>
					))}
				</PositionedMenu>
			)}
		</MailboxSplitView>
	);
}
