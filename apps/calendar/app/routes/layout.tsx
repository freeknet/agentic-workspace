import AddIcon from "@mui/icons-material/Add";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonthOutlined";
import CheckBoxIcon from "@mui/icons-material/CheckBox";
import CheckBoxOutlineBlankIcon from "@mui/icons-material/CheckBoxOutlineBlank";
import ChecklistIcon from "@mui/icons-material/ChecklistOutlined";
import KeyboardIcon from "@mui/icons-material/KeyboardOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import ViewAgendaIcon from "@mui/icons-material/ViewAgendaOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Fab from "@mui/material/Fab";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { AccountMenu } from "@agentic/shell/AccountMenu";
import { AppHeader } from "@agentic/shell/AppHeader";
import { toggleSidebar } from "@agentic/shell/layout";
import { NAV_BAR_HEIGHT, NavBar } from "@agentic/shell/NavBar";
import { useRecentSearches } from "@agentic/shell/SearchSuggestions";
import { type ShortcutGroup, ShortcutsDialog, useShortcuts } from "@agentic/shell/Shortcuts";
import { SidebarFrame, SidebarItem, SidebarPrimaryButton, SidebarScroll, SidebarSection } from "@agentic/shell/Sidebar";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Outlet, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { startOfDay } from "shared/dates";
import { CalendarEditDialog, CalendarMenu } from "~/components/CalendarDialogs";
import { EventDialog, newEventOn } from "~/components/EventDialog";
import { EventPeek } from "~/components/EventPeek";
import { MiniMonth } from "~/components/MiniMonth";
import { SettingsDialog } from "~/components/SettingsDialog";
import { refreshEvents } from "~/lib/actions";
import { api, type Calendar } from "~/lib/api";
import { useViewState, viewPath } from "~/lib/nav";
import { useMounted } from "~/lib/mounted";
import { useCalendars } from "~/lib/occurrences";
import { toastError, UiHost } from "~/lib/ui";

const SHORTCUTS: ShortcutGroup[] = [
	{
		title: "Calendar",
		items: [
			["c", "Create event"],
			["t", "Go to today"],
			["j", "Next period"],
			["k", "Previous period"],
			["d", "Day view"],
			["w", "Week view"],
			["m", "Month view"],
			["a", "Schedule view"],
		],
	},
	{
		title: "Anywhere",
		items: [
			["/", "Search"],
			["g c", "Go to the calendar"],
			["g t", "Go to tasks"],
			["shift+?", "Show shortcuts"],
		],
	},
];

function CalendarRow({ cal, canDelete }: { cal: Calendar; canDelete: boolean }) {
	const qc = useQueryClient();
	const [menu, setMenu] = useState<HTMLElement | null>(null);
	const [edit, setEdit] = useState(false);
	const toggle = () =>
		api
			.updateCalendar(cal.id, { hidden: !cal.hidden })
			.then(() => qc.invalidateQueries({ queryKey: ["calendars"] }))
			.then(() => refreshEvents(qc))
			.catch(toastError);
	return (
		<Stack direction="row" sx={{ alignItems: "center", pl: 2, pr: 1, "&:hover .more, & .more:focus-visible": { opacity: 1 } }}>
			<ButtonBase onClick={() => void toggle()} role="checkbox" aria-checked={!cal.hidden} sx={{ flex: 1, minWidth: 0, justifyContent: "flex-start", gap: 1.25, py: 0.5, px: 1, borderRadius: 2, "&:hover": { bgcolor: "action.hover" } }}>
				{cal.hidden ? <CheckBoxOutlineBlankIcon fontSize="small" sx={{ color: cal.color }} /> : <CheckBoxIcon fontSize="small" sx={{ color: cal.color }} />}
				<Typography variant="body2" noWrap>
					{cal.name}
				</Typography>
			</ButtonBase>
			<IconButton className="more" size="small" aria-label={`Options for ${cal.name}`} onClick={(e) => setMenu(e.currentTarget)} sx={{ opacity: { md: menu ? 1 : 0 } }}>
				<MoreVertIcon fontSize="small" />
			</IconButton>
			{menu && <CalendarMenu calendar={cal} anchor={menu} onClose={() => setMenu(null)} onEdit={() => setEdit(true)} canDelete={canDelete} />}
			{edit && <CalendarEditDialog calendar={cal} onClose={() => setEdit(false)} />}
		</Stack>
	);
}

function SidebarContents({ onNavigate }: { onNavigate?: () => void }) {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const { listId } = useParams();
	const { view, date } = useViewState();
	const calendars = useCalendars().data ?? [];
	const lists = useQuery({ queryKey: ["lists"], queryFn: api.lists }).data ?? [];
	const [newCal, setNewCal] = useState(false);
	const onTasks = pathname.startsWith("/tasks");
	const mounted = useMounted();
	return (
		<>
			<SidebarPrimaryButton
				icon={<AddIcon />}
				label="Create"
				onClick={() => {
					onNavigate?.();
					newEventOn(onTasks ? startOfDay(new Date()) : date);
				}}
			/>
			<SidebarScroll>
				{mounted && <MiniMonth
					selected={date}
					onPick={(d) => {
						onNavigate?.();
						navigate(viewPath(onTasks || pathname === "/search" ? "day" : view, d));
					}}
				/>}
				<List aria-label="Sections" disablePadding>
					<SidebarItem to={viewPath(view, date)} icon={<CalendarMonthIcon />} label="Calendar" color="#1a73e8" selected={!onTasks && pathname !== "/search"} onClick={onNavigate} />
					<SidebarItem to="/tasks" icon={<ChecklistIcon />} label="Tasks" color="#0b8043" selected={onTasks} onClick={onNavigate} />
				</List>
				<SidebarSection
					title="My calendars"
					action={
						<Tooltip title="New calendar">
							<IconButton size="small" aria-label="New calendar" onClick={() => setNewCal(true)}>
								<AddIcon fontSize="small" />
							</IconButton>
						</Tooltip>
					}
				/>
				{calendars.map((c) => (
					<CalendarRow key={c.id} cal={c} canDelete={calendars.length > 1} />
				))}
				{newCal && <CalendarEditDialog calendar={null} onClose={() => setNewCal(false)} />}
				<SidebarSection title="Task lists" />
				<List aria-label="Task lists" disablePadding>
					{lists.map((l) => (
						<SidebarItem key={l.id} to={`/tasks/${l.id}`} icon={<CheckBoxOutlineBlankIcon fontSize="small" />} label={l.name} selected={listId === l.id} onClick={onNavigate} />
					))}
				</List>
			</SidebarScroll>
		</>
	);
}

export default function Layout() {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const [params] = useSearchParams();
	const [q, setQ] = useState(params.get("q") ?? "");
	const recent = useRecentSearches("calendar-recent-searches");
	const [mobileOpen, setMobileOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [help, setHelp] = useState(false);
	const { view, date } = useViewState();
	const { data: config } = useQuery({ queryKey: ["config"], queryFn: api.config, staleTime: Number.POSITIVE_INFINITY });
	const onTasks = pathname.startsWith("/tasks");

	const search = (text: string) => {
		if (!text.trim()) return;
		recent.add(text);
		navigate(`/search?q=${encodeURIComponent(text.trim())}`);
	};

	useShortcuts({
		"/": () => (document.querySelector('header input[type="text"], header input:not([type])') as HTMLInputElement | null)?.focus(),
		"shift+?": () => setHelp(true),
		"g c": () => navigate(viewPath(view, date)),
		"g t": () => navigate("/tasks"),
	});

	return (
		<Box sx={{ display: "flex", flexDirection: "column", height: "100dvh", bgcolor: "background.default" }}>
			<AppHeader
				app="calendar"
				homeHref="/"
				appUrls={{ mail: config?.mailUrl, drive: config?.driveUrl, admin: config?.adminUrl }}
				search={{
					placeholder: "Search events and tasks",
					value: q,
					onChange: setQ,
					onSubmit: () => search(q),
					recent: recent.items,
					onRemoveRecent: recent.remove,
					onPick: (picked) => {
						setQ(picked);
						search(picked);
					},
					onClear: () => setQ(""),
				}}
				actions={
					<Tooltip title="Keyboard shortcuts">
						<IconButton aria-label="Keyboard shortcuts" onClick={() => setHelp(true)}>
							<KeyboardIcon />
						</IconButton>
					</Tooltip>
				}
				settings={{ onClick: () => setSettingsOpen(true) }}
				account={
					<AccountMenu>
						<Button fullWidth color="inherit" startIcon={<SettingsOutlinedIcon />} onClick={() => setSettingsOpen(true)} sx={{ justifyContent: "flex-start", px: 2.5, py: 1.5, borderRadius: 0 }}>
							Calendar settings
						</Button>
					</AccountMenu>
				}
				onMenuClick={() => toggleSidebar(() => setMobileOpen(true))}
			/>
			<Box sx={{ display: "flex", flex: 1, minHeight: 0 }}>
				<SidebarFrame open={mobileOpen} onClose={() => setMobileOpen(false)}>
					<SidebarContents onNavigate={() => setMobileOpen(false)} />
				</SidebarFrame>
				<Box component="main" sx={{ flex: 1, minWidth: 0, display: "flex", pr: { md: 2 }, pb: { xs: `calc(${NAV_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))`, md: 2 } }}>
					<Outlet />
				</Box>
			</Box>
			{!onTasks && (
				<Fab
					aria-label="Create event"
					onClick={() => newEventOn(date)}
					sx={{ display: { md: "none" }, position: "fixed", right: 16, bottom: `calc(${NAV_BAR_HEIGHT + 16}px + env(safe-area-inset-bottom, 0px))`, borderRadius: 4, bgcolor: "secondary.main", color: "secondary.contrastText" }}
				>
					<AddIcon />
				</Fab>
			)}
			<NavBar
				items={[
					{ label: "Week", icon: <CalendarMonthIcon />, color: "#1a73e8", to: viewPath("week", date), selected: !onTasks && view === "week" && pathname !== "/search" },
					{ label: "Month", icon: <CalendarMonthIcon />, color: "#a142f4", to: viewPath("month", date), selected: !onTasks && view === "month" && pathname !== "/search" },
					{ label: "Schedule", icon: <ViewAgendaIcon />, color: "#fa7b17", to: viewPath("agenda", date), selected: !onTasks && (view === "agenda" || view === "day") && pathname !== "/search" },
					{ label: "Tasks", icon: <ChecklistIcon />, color: "#0b8043", to: "/tasks", selected: onTasks },
				]}
			/>
			<SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
			<ShortcutsDialog open={help} onClose={() => setHelp(false)} groups={SHORTCUTS} />
			<EventDialog />
			<EventPeek />
			<UiHost />
		</Box>
	);
}
