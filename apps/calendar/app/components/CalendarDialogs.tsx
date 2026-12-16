import CheckIcon from "@mui/icons-material/Check";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FileUploadOutlinedIcon from "@mui/icons-material/FileUploadOutlined";
import VisibilityOffOutlinedIcon from "@mui/icons-material/VisibilityOffOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CALENDAR_COLORS, MAX_NAME } from "shared/types";
import { refreshEvents } from "~/lib/actions";
import { api, type Calendar } from "~/lib/api";
import { confirmDialog } from "~/lib/confirm";
import { toast, toastError } from "~/lib/ui";

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
	return (
		<Box role="radiogroup" aria-label="Colour" sx={{ display: "grid", gridTemplateColumns: "repeat(6, 32px)", gap: 1 }}>
			{CALENDAR_COLORS.map((c) => (
				<ButtonBase key={c} role="radio" aria-checked={value === c} aria-label={c} onClick={() => onChange(c)} sx={{ width: 32, height: 32, borderRadius: "50%", bgcolor: c, color: "#fff" }}>
					{value === c && <CheckIcon fontSize="small" />}
				</ButtonBase>
			))}
		</Box>
	);
}

/** New calendar, or rename / recolour an existing one. */
export function CalendarEditDialog({ calendar, onClose }: { calendar: Calendar | null; onClose: () => void }) {
	const qc = useQueryClient();
	const [name, setName] = useState(calendar?.name ?? "");
	const [color, setColor] = useState(calendar?.color ?? CALENDAR_COLORS[1]);
	const [busy, setBusy] = useState(false);
	const save = async () => {
		if (busy || !name.trim()) return;
		setBusy(true);
		try {
			if (calendar) await api.updateCalendar(calendar.id, { name: name.trim(), color });
			else await api.createCalendar(name.trim(), color);
			await qc.invalidateQueries({ queryKey: ["calendars"] });
			onClose();
		} catch (e) {
			toastError(e);
		} finally {
			setBusy(false);
		}
	};
	return (
		<Dialog open onClose={onClose} maxWidth="xs" fullWidth>
			<DialogTitle>{calendar ? "Edit calendar" : "New calendar"}</DialogTitle>
			<DialogContent>
				<TextField
					autoFocus
					fullWidth
					label="Name"
					value={name}
					onChange={(e) => setName(e.target.value)}
					onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void save()}
					slotProps={{ htmlInput: { maxLength: MAX_NAME } }}
					sx={{ mt: 1, mb: 2.5 }}
				/>
				<ColorPicker value={color} onChange={setColor} />
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={busy || !name.trim()} onClick={() => void save()}>
					{calendar ? "Save" : "Create"}
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/** The ⋮ menu of a calendar in the sidebar. */
export function CalendarMenu({ calendar, anchor, onClose, onEdit, canDelete }: { calendar: Calendar; anchor: HTMLElement; onClose: () => void; onEdit: () => void; canDelete: boolean }) {
	const qc = useQueryClient();
	const file = useRef<HTMLInputElement>(null);
	const refresh = async () => {
		await qc.invalidateQueries({ queryKey: ["calendars"] });
		await refreshEvents(qc);
	};
	return (
		<>
			<Menu open anchorEl={anchor} onClose={onClose} slotProps={{ paper: { sx: { minWidth: 240 } }, list: { dense: true } }}>
				<MenuItem
					onClick={() => {
						onClose();
						api.updateCalendar(calendar.id, { hidden: !calendar.hidden }).then(refresh).catch(toastError);
					}}
				>
					<ListItemIcon>{calendar.hidden ? <VisibilityOutlinedIcon fontSize="small" /> : <VisibilityOffOutlinedIcon fontSize="small" />}</ListItemIcon>
					<ListItemText>{calendar.hidden ? "Show" : "Hide from view"}</ListItemText>
				</MenuItem>
				<MenuItem
					onClick={() => {
						onClose();
						onEdit();
					}}
				>
					<ListItemIcon>
						<EditOutlinedIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Rename or recolour</ListItemText>
				</MenuItem>
				<Divider />
				<MenuItem onClick={() => file.current?.click()}>
					<ListItemIcon>
						<FileUploadOutlinedIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Import .ics file…</ListItemText>
				</MenuItem>
				<MenuItem component="a" href={api.exportUrl(calendar.id)} download onClick={onClose}>
					<ListItemIcon>
						<FileDownloadOutlinedIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Export (.ics)</ListItemText>
				</MenuItem>
				{canDelete && <Divider />}
				{canDelete && (
					<MenuItem
						sx={{ color: "error.main" }}
						onClick={async () => {
							onClose();
							const ok = await confirmDialog({ title: `Delete "${calendar.name}"?`, body: "The calendar and all its events will be deleted. This can't be undone.", confirmLabel: "Delete", destructive: true });
							if (!ok) return;
							try {
								const r = await api.deleteCalendar(calendar.id);
								await refresh();
								toast(`Deleted "${calendar.name}" and ${r.deletedEvents} event${r.deletedEvents === 1 ? "" : "s"}`);
							} catch (e) {
								toastError(e);
							}
						}}
					>
						<ListItemIcon sx={{ color: "error.main" }}>
							<DeleteOutlineIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText>Delete</ListItemText>
					</MenuItem>
				)}
			</Menu>
			<input
				ref={file}
				type="file"
				accept=".ics,text/calendar"
				hidden
				onChange={async (e) => {
					const f = e.target.files?.[0];
					e.target.value = "";
					onClose();
					if (!f) return;
					try {
						const r = await api.importIcs(calendar.id, f);
						await refresh();
						const notes = [r.updated ? `${r.updated} updated` : "", r.skipped ? `${r.skipped} skipped` : "", r.simplified ? `${r.simplified} with repeats this app can't follow, kept as one event` : ""].filter(Boolean);
						toast(`Imported ${r.created} event${r.created === 1 ? "" : "s"} into ${calendar.name}${notes.length ? ` (${notes.join(", ")})` : ""}`);
					} catch (err) {
						toastError(err);
					}
				}}
			/>
		</>
	);
}
