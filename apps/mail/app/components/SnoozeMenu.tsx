import SnoozeIcon from "@mui/icons-material/SnoozeOutlined";
import EventIcon from "@mui/icons-material/EventOutlined";
import WbTwilightIcon from "@mui/icons-material/WbTwilightOutlined";
import WbSunnyIcon from "@mui/icons-material/WbSunnyOutlined";
import WeekendIcon from "@mui/icons-material/WeekendOutlined";
import DateRangeIcon from "@mui/icons-material/DateRangeOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { formatSnoozeTime, snoozeOptions, toLocalInput } from "~/lib/snooze";
import { useToast } from "~/lib/toast";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";

const ICONS: Record<string, ReactNode> = {
	later: <WbTwilightIcon fontSize="small" sx={{ color: "#fa7b17" }} />,
	tomorrow: <WbSunnyIcon fontSize="small" sx={{ color: "#fbbc04" }} />,
	weekend: <WeekendIcon fontSize="small" sx={{ color: "#34a853" }} />,
	nextweek: <DateRangeIcon fontSize="small" sx={{ color: "#4285f4" }} />,
};

/**
 * Gmail's "Snooze until…" menu: the preset times, then "Pick date & time".
 * Opens at `anchor` (an element) or at `position` (a point, for right-click).
 */
export function SnoozeMenu({
	anchor,
	position,
	onClose,
	onPick,
}: {
	anchor?: HTMLElement | null;
	position?: { top: number; left: number } | null;
	onClose: () => void;
	onPick: (until: Date) => void;
}) {
	const open = !!anchor || !!position;
	const options = useMemo(() => (open ? snoozeOptions() : []), [open]);
	const [custom, setCustom] = useState(false);
	const [value, setValue] = useState("");
	const min = toLocalInput(new Date(Date.now() + 5 * 60_000));
	const picked = value ? new Date(value) : null;
	const valid = !!picked && !Number.isNaN(picked.getTime()) && picked.getTime() > Date.now();

	return (
		<>
			<Menu
				open={open}
				onClose={onClose}
				anchorEl={anchor ?? undefined}
				anchorReference={position ? "anchorPosition" : "anchorEl"}
				anchorPosition={position ?? undefined}
				slotProps={{ paper: { sx: { minWidth: 260 } }, list: { "aria-label": "Snooze until" } }}
			>
				<ListSubheader sx={{ lineHeight: "36px", bgcolor: "transparent", display: "flex", alignItems: "center", gap: 1 }}>
					<SnoozeIcon fontSize="small" /> Snooze until…
				</ListSubheader>
				{options.map((o) => (
					<MenuItem
						key={o.id}
						onClick={() => {
							onClose();
							onPick(o.at);
						}}
					>
						<ListItemIcon>{ICONS[o.id]}</ListItemIcon>
						<ListItemText primary={o.label} />
						<Typography variant="body2" color="text.secondary" sx={{ ml: 3 }}>
							{formatSnoozeTime(o.at)}
						</Typography>
					</MenuItem>
				))}
				<Divider />
				<MenuItem
					onClick={() => {
						onClose();
						const d = new Date(Date.now() + 86_400_000);
						d.setHours(8, 0, 0, 0);
						setValue(toLocalInput(d));
						setCustom(true);
					}}
				>
					<ListItemIcon>
						<EventIcon fontSize="small" sx={{ color: "#a142f4" }} />
					</ListItemIcon>
					<ListItemText primary="Pick date & time" />
				</MenuItem>
			</Menu>
			<Dialog open={custom} onClose={() => setCustom(false)} maxWidth="xs" fullWidth>
				<DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
					<SnoozeIcon /> Pick date & time
				</DialogTitle>
				<DialogContent>
					<TextField
						type="datetime-local"
						fullWidth
						autoFocus
						label="Snooze until"
						value={value}
						onChange={(e) => setValue(e.target.value)}
						slotProps={{ inputLabel: { shrink: true }, htmlInput: { min } }}
						sx={{ mt: 1 }}
					/>
					<Box sx={{ minHeight: 24, mt: 1 }}>
						{picked && !valid && (
							<Typography variant="caption" color="error">
								Pick a time in the future.
							</Typography>
						)}
					</Box>
				</DialogContent>
				<DialogActions>
					<Button onClick={() => setCustom(false)}>Cancel</Button>
					<Button
						variant="contained"
						disabled={!valid}
						onClick={() => {
							setCustom(false);
							if (picked) onPick(picked);
						}}
					>
						Snooze
					</Button>
				</DialogActions>
			</Dialog>
		</>
	);
}

/**
 * Snooze or wake conversations by any of their message ids, with a toast
 * that can undo. `after` runs once the server has moved them (close the pane,
 * clear the selection…).
 */
export function useSnoozeActions(mailboxId: string | undefined) {
	const qc = useQueryClient();
	const toast = useToast();
	const refresh = () => {
		if (!mailboxId) return;
		qc.invalidateQueries({ queryKey: ["emails", mailboxId] });
		qc.invalidateQueries({ queryKey: queryKeys.folders.list(mailboxId) });
	};
	const unsnooze = async (ids: string[], quiet = false) => {
		if (!mailboxId || !ids.length) return;
		try {
			await Promise.all(ids.map((id) => api.unsnoozeEmail(mailboxId, id)));
			if (!quiet) toast.add({ title: ids.length === 1 ? "Moved back to the inbox" : `Moved ${ids.length} back to the inbox`, variant: "success" });
		} catch {
			toast.add({ title: "Could not unsnooze", variant: "error" });
		} finally {
			refresh();
		}
	};
	const snooze = async (ids: string[], until: Date, after?: () => void) => {
		if (!mailboxId || !ids.length) return;
		try {
			await Promise.all(ids.map((id) => api.snoozeEmail(mailboxId, id, until)));
			after?.();
			toast.add({
				title: `${ids.length === 1 ? "Snoozed" : `Snoozed ${ids.length}`} until ${formatSnoozeTime(until)}`,
				actions: [{ children: "Undo", onClick: () => unsnooze(ids, true) }],
			});
		} catch {
			toast.add({ title: "Could not snooze", variant: "error" });
		} finally {
			refresh();
		}
	};
	return { snooze, unsnooze };
}
