// Shared shell (packages/shell): used by Mail, Drive, Calendar and the admin console.
import AddToDriveIcon from "@mui/icons-material/AddToDrive";
import AdminPanelSettingsIcon from "@mui/icons-material/AdminPanelSettings";
import AppsIcon from "@mui/icons-material/Apps";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import MailIcon from "@mui/icons-material/Mail";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Popover from "@mui/material/Popover";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useState } from "react";

export type AppId = "mail" | "drive" | "calendar" | "admin";

export const APP_BRANDS: Record<AppId, { name: string; color: string; icon: (size: number) => React.ReactNode }> = {
	mail: { name: "Mail", color: "#ea4335", icon: (size) => <MailIcon sx={{ fontSize: size, color: "#ea4335" }} /> },
	drive: { name: "Drive", color: "#1a73e8", icon: (size) => <AddToDriveIcon sx={{ fontSize: size, color: "#1a73e8" }} /> },
	calendar: { name: "Calendar", color: "#0b8043", icon: (size) => <CalendarMonthIcon sx={{ fontSize: size, color: "#0b8043" }} /> },
	admin: { name: "Admin", color: "#5f6368", icon: (size) => <AdminPanelSettingsIcon sx={{ fontSize: size, color: "#5f6368" }} /> },
};

/**
 * The apps launcher (3×3 grid button). The apps sit behind the same
 * Cloudflare Access team, so switching needs no second sign-in. Apps without
 * a URL are left out; with only the current app it renders nothing.
 */
export function AppsMenu({ current, urls }: { current: AppId; urls: Partial<Record<AppId, string | null>> }) {
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const apps = (Object.keys(APP_BRANDS) as AppId[]).filter((id) => id === current || urls[id]);
	if (apps.length < 2) return null;
	return (
		<>
			<Tooltip title="Apps">
				<IconButton aria-label="Apps" aria-haspopup="true" aria-expanded={!!anchor} onClick={(e) => setAnchor(e.currentTarget)}>
					<AppsIcon />
				</IconButton>
			</Tooltip>
			<Popover
				open={!!anchor}
				anchorEl={anchor}
				onClose={() => setAnchor(null)}
				anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
				transformOrigin={{ vertical: "top", horizontal: "right" }}
				slotProps={{ paper: { sx: { borderRadius: 3, p: 1.5, bgcolor: "background.default" } } }}
			>
				<Paper sx={{ p: 1, borderRadius: 2, display: "grid", gridTemplateColumns: `repeat(${Math.min(apps.length, 3)}, 96px)`, gap: 0.5 }}>
					{apps.map((id) => (
						<Stack
							key={id}
							component="a"
							href={id === current ? "/" : (urls[id] ?? "/")}
							aria-current={id === current ? "page" : undefined}
							spacing={0.5}
							sx={{
								alignItems: "center",
								py: 1.5,
								borderRadius: 2,
								textDecoration: "none",
								color: "text.primary",
								transition: "background-color .15s, transform .15s",
								bgcolor: id === current ? `color-mix(in srgb, ${APP_BRANDS[id].color} 14%, transparent)` : undefined,
								"&:hover": { bgcolor: `color-mix(in srgb, ${APP_BRANDS[id].color} 18%, transparent)`, transform: "translateY(-1px)" },
							}}
						>
							{/* Each app's icon on a soft tile of its own colour. */}
							<Box sx={{ width: 52, height: 52, borderRadius: 3, display: "flex", alignItems: "center", justifyContent: "center", bgcolor: `color-mix(in srgb, ${APP_BRANDS[id].color} 12%, var(--mui-palette-background-paper))` }}>
								{APP_BRANDS[id].icon(32)}
							</Box>
							<Typography variant="body2">{APP_BRANDS[id].name}</Typography>
						</Stack>
					))}
				</Paper>
			</Popover>
		</>
	);
}
