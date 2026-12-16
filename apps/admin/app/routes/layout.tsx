import AppsOutlinedIcon from "@mui/icons-material/AppsOutlined";
import BarChartIcon from "@mui/icons-material/BarChart";
import HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import PeopleOutlineIcon from "@mui/icons-material/PeopleOutlined";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import Box from "@mui/material/Box";
import List from "@mui/material/List";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { api } from "~/lib/api";
import { AccountMenu } from "@agentic/shell/AccountMenu";
import { AppHeader } from "@agentic/shell/AppHeader";
import { toggleSidebar } from "@agentic/shell/layout";
import { NAV_BAR_HEIGHT, NavBar } from "@agentic/shell/NavBar";
import { SidebarFooter, SidebarFrame, SidebarItem, SidebarScroll } from "@agentic/shell/Sidebar";

export function meta() {
	return [{ title: "Admin console" }];
}

/** Google Admin's sections, each with its own colour. */
export const SECTIONS = [
	{ to: "/", label: "Home", icon: <HomeOutlinedIcon />, color: "#4285f4", match: (p: string) => p === "/" },
	{ to: "/users", label: "Users", icon: <PeopleOutlineIcon />, color: "#34a853", match: (p: string) => p.startsWith("/users") },
	{ to: "/apps", label: "Apps", icon: <AppsOutlinedIcon />, color: "#ea4335", match: (p: string) => p.startsWith("/apps") },
	{ to: "/storage", label: "Storage", icon: <StorageOutlinedIcon />, color: "#fbbc04", match: (p: string) => p === "/storage" },
	{ to: "/usage", label: "AI & sending", icon: <BarChartIcon />, color: "#a142f4", match: (p: string) => p === "/usage" },
	{ to: "/security", label: "Security", icon: <SecurityOutlinedIcon />, color: "#5f6368", match: (p: string) => p === "/security" },
];

/** The console's frame: the shared header, the section list, and the phone nav bar. */
export default function Layout() {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const [mobileOpen, setMobileOpen] = useState(false);
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
	const go = (to: string) => {
		setMobileOpen(false);
		navigate(to);
	};
	return (
		<Box sx={{ display: "flex", flexDirection: "column", height: "100dvh", bgcolor: "background.default" }}>
			<AppHeader
				app="admin"
				homeHref="/"
				appUrls={{ mail: me?.apps.mail, drive: me?.apps.drive, calendar: me?.apps.calendar }}
				account={<AccountMenu fallback={me ? { name: me.name, email: me.email } : undefined} />}
				onMenuClick={() => toggleSidebar(() => setMobileOpen(true))}
			/>
			<Box sx={{ display: "flex", flex: 1, minHeight: 0 }}>
				<SidebarFrame open={mobileOpen} onClose={() => setMobileOpen(false)}>
					<SidebarScroll>
						<List aria-label="Admin sections" disablePadding sx={{ pt: 1 }}>
							{SECTIONS.map((s) => (
								<SidebarItem key={s.to} icon={s.icon} label={s.label} color={s.color} selected={s.match(pathname)} onClick={() => go(s.to)} />
							))}
						</List>
					</SidebarScroll>
					<SidebarFooter>
						<Typography variant="caption" color="text.secondary">
							{me?.domain}
						</Typography>
					</SidebarFooter>
				</SidebarFrame>
				<Box component="main" sx={{ flex: 1, minWidth: 0, display: "flex", pr: { md: 2 }, pb: { xs: `calc(${NAV_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))`, md: 2 } }}>
					<Box sx={{ flex: 1, minWidth: 0, overflowY: "auto", bgcolor: "background.paper", borderRadius: { md: 3 } }}>
						<Outlet />
					</Box>
				</Box>
			</Box>
			<NavBar items={SECTIONS.slice(0, 4).map((s) => ({ label: s.label, icon: s.icon, color: s.color, to: s.to, selected: s.match(pathname) }))} />
		</Box>
	);
}
