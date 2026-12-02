import Box from "@mui/material/Box";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Outlet, useMatches, useParams } from "react-router";
import AgentSidebar from "~/components/AgentSidebar";
import ComposeEmail from "~/components/ComposeEmail";
import Header from "~/components/Header";
import MailShortcuts from "~/components/MailShortcuts";
import Sidebar from "~/components/Sidebar";
import { useMailbox } from "~/queries/mailboxes";
import { useFolders } from "~/queries/folders";
import { setAppBadge } from "@agentic/shell/pwa";
import { usePushSync } from "~/lib/push";
import { DEFAULT_PREFS, usePrefs } from "~/lib/prefs";
import { ResizeHandle } from "@agentic/shell/Resizer";
import { useUIStore } from "~/hooks/useUIStore";
import { loadCompose } from "~/lib/composeRestore";
import api from "~/services/api";
import { addToast } from "~/lib/toast";
import { useLocation } from "react-router";
import { NAV_BAR_HEIGHT, NavBar } from "@agentic/shell/NavBar";
import InboxOutlinedIcon from "@mui/icons-material/InboxOutlined";
import InboxIcon from "@mui/icons-material/Inbox";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import SendIcon from "@mui/icons-material/Send";
import DraftsOutlinedIcon from "@mui/icons-material/DraftsOutlined";
import DraftsIcon from "@mui/icons-material/Drafts";
import ArchiveOutlinedIcon from "@mui/icons-material/ArchiveOutlined";
import ArchiveIcon from "@mui/icons-material/Archive";

/**
 * The same shell as Drive (app/shell/): a full-width header, the sidebar
 * column (a drawer on phones), and the content on a rounded card.
 */
export default function MailboxRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	// Prefetch mailbox data for child components
	useMailbox(mailboxId);
	const prevMailboxIdRef = useRef<string | undefined>(undefined);
	const { closeSidebar, isAgentPanelOpen, closePanel, closeComposeModal, selectedEmailId, isComposing } = useUIStore();

	useEffect(() => {
		if (prevMailboxIdRef.current && mailboxId && prevMailboxIdRef.current !== mailboxId) {
			closePanel();
			closeComposeModal();
			closeSidebar();
		}
		prevMailboxIdRef.current = mailboxId;
	}, [mailboxId, closeComposeModal, closePanel, closeSidebar]);

	// The installed app's icon shows the inbox's unread count.
	const { data: folders } = useFolders(mailboxId);
	const inboxUnread = folders?.find((f) => f.id === "inbox")?.unreadCount;
	useEffect(() => {
		if (inboxUnread !== undefined) setAppBadge(inboxUnread);
	}, [inboxUnread]);
	usePushSync(mailboxId);
	// Archived or read from a notification while the app was open: show it.
	const queryClient = useQueryClient();
	useEffect(() => {
		const refresh = () => {
			queryClient.invalidateQueries({ queryKey: ["emails"] });
			queryClient.invalidateQueries({ queryKey: ["folders"] });
		};
		window.addEventListener("app:refresh", refresh);
		return () => window.removeEventListener("app:refresh", refresh);
	}, [queryClient]);

	// Remembered across refreshes: the agent panel, and an unsent message.
	const startCompose = useUIStore((s) => s.startCompose);
	const restoredFor = useRef<string | null>(null);
	useEffect(() => {
		void useUIStore.persist.rehydrate();
	}, []);
	useEffect(() => {
		if (!mailboxId || restoredFor.current === mailboxId) return;
		restoredFor.current = mailboxId;
		const saved = loadCompose(mailboxId);
		if (!saved || useUIStore.getState().isComposing) return;
		const fields = { to: saved.to, cc: saved.cc, bcc: saved.bcc, subject: saved.subject, body: saved.body, files: saved.files, driveLinks: saved.driveLinks };
		void (async () => {
			const fetchOne = (id?: string | null) => (id ? api.getEmail(mailboxId, id).catch(() => null) : Promise.resolve(null));
			const [originalEmail, draftEmail] = await Promise.all([fetchOne(saved.originalId), fetchOne(saved.draftId)]);
			startCompose({ mode: saved.mode, originalEmail, draftEmail, restored: fields });
			addToast({
				title: saved.hadAttachments ? "Your unsent message is back. Uploads that hadn't finished weren't kept; add them again." : "Your unsent message is back.",
				variant: "info",
			});
		})();
	}, [mailboxId, startCompose]);
	const agentWidth = usePrefs((p) => p.agentWidth);
	const setPref = usePrefs((p) => p.set);

	const card = { bgcolor: "background.paper", borderRadius: { md: 3 }, overflow: "hidden" } as const;
	// The email list and search results lay out their own cards (MailboxSplitView).
	const ownCards = useMatches().some((m) => m.id === "routes/email-list" || m.id === "routes/search-results");
	// Phones: an open message or compose is full screen (no header or nav bar).
	const fullScreen = ownCards && !!(selectedEmailId || isComposing);
	const { pathname } = useLocation();
	const currentFolder = pathname.match(/\/emails\/([^/?]+)/)?.[1];
	const base = `/mailbox/${encodeURIComponent(mailboxId ?? "")}`;


	return (
		<Box sx={{ display: "flex", flexDirection: "column", height: "100dvh", overflow: "hidden", bgcolor: "background.default" }}>
			{/* On phones an open message or compose is full screen, as in Gmail's app. */}
			<Box sx={{ display: { xs: ownCards && (selectedEmailId || isComposing) ? "none" : "block", md: "block" } }}>
				<Header />
			</Box>
			<Box sx={{ display: "flex", flex: 1, minHeight: 0 }}>
				<Sidebar />
				<Box component="main" sx={{ flex: 1, minWidth: 0, display: "flex", pr: { md: 2 }, pb: { xs: fullScreen ? 0 : `calc(${NAV_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))`, md: 2 } }}>
					<Box sx={{ ...(ownCards ? {} : card), flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
						<Outlet />
					</Box>
					{isAgentPanelOpen && (
						<Box sx={{ display: { xs: "none", lg: "flex" } }}>
							{/* Dragging left widens the panel, so the handle works on the negative width. */}
							<ResizeHandle
								axis="x"
								label="Resize agent panel"
								value={-agentWidth}
								min={-720}
								max={-280}
								onChange={(v) => setPref("agentWidth", -v)}
								onReset={() => setPref("agentWidth", DEFAULT_PREFS.agentWidth)}
							/>
						</Box>
					)}
					{isAgentPanelOpen && (
						<Box sx={{ ...card, display: { xs: "none", lg: "flex" }, width: agentWidth, flexShrink: 0, flexDirection: "column" }}>
							<AgentSidebar />
						</Box>
					)}
				</Box>
			</Box>
			<ComposeEmail />
			<MailShortcuts />
			<NavBar
				hidden={fullScreen}
				items={[
					{ label: "Inbox", icon: <InboxOutlinedIcon />, activeIcon: <InboxIcon />, color: "#4285f4", to: `${base}/emails/inbox`, selected: currentFolder === "inbox", badge: inboxUnread },
					{ label: "Sent", icon: <SendOutlinedIcon />, activeIcon: <SendIcon />, color: "#34a853", to: `${base}/emails/sent`, selected: currentFolder === "sent" },
					{ label: "Drafts", icon: <DraftsOutlinedIcon />, activeIcon: <DraftsIcon />, color: "#fa7b17", to: `${base}/emails/draft`, selected: currentFolder === "draft" },
					{ label: "Archive", icon: <ArchiveOutlinedIcon />, activeIcon: <ArchiveIcon />, color: "#a142f4", to: `${base}/emails/archive`, selected: currentFolder === "archive" },
				]}
			/>
		</Box>
	);
}
