import RestartAltIcon from "@mui/icons-material/RestartAlt";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { VIEWS } from "~/lib/nav";
import { ACCENTS, type Accent, type Density, FONT_SIZES, type FontSize, usePrefs, type ViewKind } from "~/lib/prefs";

const caption = { display: "block", mb: 0.75 } as const;

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
	return <FormControlLabel control={<Switch size="small" checked={checked} onChange={(e) => onChange(e.target.checked)} />} label={<Typography variant="body2">{label}</Typography>} sx={{ ml: 0, mb: 1, display: "flex" }} />;
}

/** Appearance and behaviour settings, stored in this browser. */
export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const prefs = usePrefs();
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
			<DialogTitle>Settings</DialogTitle>
			<DialogContent dividers>
				<Typography variant="subtitle2" sx={{ mb: 1.5 }}>
					Appearance
				</Typography>
				<Typography variant="caption" color="text.secondary" sx={caption}>
					Accent colour
				</Typography>
				<ToggleButtonGroup exclusive size="small" value={prefs.accent} onChange={(_, v: Accent | null) => v && prefs.set("accent", v)} aria-label="Accent colour" sx={{ mb: 2.5, flexWrap: "wrap" }}>
					{(Object.keys(ACCENTS) as Accent[]).map((key) => (
						<ToggleButton key={key} value={key} aria-label={ACCENTS[key].label} sx={{ gap: 0.75, px: 1.5 }}>
							<Box sx={{ width: 14, height: 14, borderRadius: "50%", bgcolor: ACCENTS[key].light }} />
							{ACCENTS[key].label}
						</ToggleButton>
					))}
				</ToggleButtonGroup>
				<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { sm: "1fr 1fr" }, mb: 2.5 }}>
					<Box>
						<Typography variant="caption" color="text.secondary" sx={caption}>
							Density
						</Typography>
						<ToggleButtonGroup exclusive fullWidth size="small" value={prefs.density} onChange={(_, v: Density | null) => v && prefs.set("density", v)}>
							<ToggleButton value="comfortable">Comfortable</ToggleButton>
							<ToggleButton value="compact">Compact</ToggleButton>
						</ToggleButtonGroup>
					</Box>
					<TextField select label="Text size" size="small" value={prefs.fontSize} onChange={(e) => prefs.set("fontSize", e.target.value as FontSize)}>
						{(Object.keys(FONT_SIZES) as FontSize[]).map((key) => (
							<MenuItem key={key} value={key}>
								{FONT_SIZES[key].label}
							</MenuItem>
						))}
					</TextField>
				</Box>

				<Divider sx={{ mb: 2 }} />
				<Typography variant="subtitle2" sx={{ mb: 1.5 }}>
					Calendar
				</Typography>
				<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { sm: "1fr 1fr" }, mb: 2 }}>
					<TextField select size="small" label="Default view" value={prefs.defaultView} onChange={(e) => prefs.set("defaultView", e.target.value as ViewKind)}>
						{(Object.keys(VIEWS) as ViewKind[]).map((v) => (
							<MenuItem key={v} value={v}>
								{VIEWS[v].label}
							</MenuItem>
						))}
					</TextField>
					<TextField select size="small" label="Week starts on" value={prefs.weekStart} onChange={(e) => prefs.set("weekStart", Number(e.target.value))}>
						<MenuItem value={0}>Sunday</MenuItem>
						<MenuItem value={1}>Monday</MenuItem>
						<MenuItem value={6}>Saturday</MenuItem>
					</TextField>
					<TextField select size="small" label="Default event length" value={prefs.defaultDuration} onChange={(e) => prefs.set("defaultDuration", Number(e.target.value))}>
						{[15, 30, 45, 60, 90, 120].map((m) => (
							<MenuItem key={m} value={m}>
								{m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? "" : "s"}`}
							</MenuItem>
						))}
					</TextField>
				</Box>
				<Toggle label="Show weekends" checked={prefs.showWeekends} onChange={(v) => prefs.set("showWeekends", v)} />
				<Toggle label="24-hour clock" checked={prefs.use24h} onChange={(v) => prefs.set("use24h", v)} />
				<Toggle label="Show tasks with due dates on the calendar" checked={prefs.showTasks} onChange={(v) => prefs.set("showTasks", v)} />
				<Toggle label="Ask before deleting a task list" checked={prefs.confirmDelete} onChange={(v) => prefs.set("confirmDelete", v)} />
				<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 2 }}>
					Times are shown in this device's time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
				</Typography>
				<Button size="small" startIcon={<RestartAltIcon fontSize="small" />} onClick={prefs.reset}>
					Reset to defaults
				</Button>
			</DialogContent>
		</Dialog>
	);
}
