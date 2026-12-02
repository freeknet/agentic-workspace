import AddIcon from "@mui/icons-material/Add";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import LabelIcon from "@mui/icons-material/Label";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { confirmDialog } from "~/lib/confirm";
import { useToast } from "~/lib/toast";
import api from "~/services/api";
import type { Label } from "~/types";

/** Gmail's label colours (background); text is white on all of them. */
export const LABEL_COLORS = [
	{ name: "Tomato", color: "#d50000" },
	{ name: "Tangerine", color: "#f4511e" },
	{ name: "Banana", color: "#f6bf26" },
	{ name: "Sage", color: "#33b679" },
	{ name: "Basil", color: "#0b8043" },
	{ name: "Peacock", color: "#039be5" },
	{ name: "Blueberry", color: "#3f51b5" },
	{ name: "Lavender", color: "#7986cb" },
	{ name: "Grape", color: "#8e24aa" },
	{ name: "Flamingo", color: "#e67c73" },
	{ name: "Graphite", color: "#616161" },
] as const;

/** A label with no colour of its own shows in neutral grey. */
export const labelColor = (l: Pick<Label, "color"> | undefined) => l?.color || "#9aa0a6";

export function useLabels(mailboxId: string | undefined) {
	return useQuery({
		queryKey: ["labels", mailboxId],
		queryFn: () => api.listLabels(mailboxId!),
		enabled: !!mailboxId,
		staleTime: 60_000,
	});
}

/** Create, change and apply labels, keeping lists, counts and the open message current. */
export function useLabelActions(mailboxId: string | undefined) {
	const qc = useQueryClient();
	const toast = useToast();
	const refresh = () => {
		void qc.invalidateQueries({ queryKey: ["labels", mailboxId] });
		void qc.invalidateQueries({ queryKey: ["emails", mailboxId] });
	};
	const fail = (e: unknown, fallback: string) => toast.add({ title: e instanceof Error && e.message ? e.message : fallback, variant: "error" });
	return {
		create: async (name: string, color: string | null): Promise<Label | null> => {
			try {
				const label = await api.createLabel(mailboxId!, { name, color });
				refresh();
				return label;
			} catch (e) {
				fail(e, "Could not create the label");
				return null;
			}
		},
		update: async (id: string, patch: { name?: string; color?: string | null }) => {
			try {
				await api.updateLabel(mailboxId!, id, patch);
				refresh();
				return true;
			} catch (e) {
				fail(e, "Could not change the label");
				return false;
			}
		},
		remove: async (label: Label) => {
			const ok = await confirmDialog({
				title: `Delete the label "${label.name}"?`,
				body: "Conversations keep everything else; only this label comes off them.",
				confirmLabel: "Delete",
				destructive: true,
			});
			if (!ok) return false;
			try {
				await api.deleteLabel(mailboxId!, label.id);
				refresh();
				toast.add({ title: `Deleted "${label.name}"` });
				return true;
			} catch (e) {
				fail(e, "Could not delete the label");
				return false;
			}
		},
		apply: async (ids: string[], add: string[], remove: string[] = []) => {
			if (!ids.length || (!add.length && !remove.length)) return;
			try {
				await api.applyLabels(mailboxId!, { ids, add, remove });
				refresh();
			} catch (e) {
				fail(e, "Could not change labels");
			}
		},
	};
}

/** A label on a row or a message: its colour, its name, and optionally a remove button. */
export function LabelChip({ label, onRemove, onClick, size = "small" }: { label: Label; onRemove?: () => void; onClick?: () => void; size?: "small" | "medium" }) {
	const bg = labelColor(label);
	return (
		<Box
			component="span"
			onClick={
				onClick
					? (e: React.MouseEvent) => {
							e.stopPropagation();
							onClick();
						}
					: undefined
			}
			sx={{
				display: "inline-flex",
				alignItems: "center",
				gap: 0.25,
				maxWidth: 140,
				flexShrink: 0,
				px: 0.75,
				py: size === "small" ? "1px" : "3px",
				borderRadius: 1,
				fontSize: size === "small" ? 11 : 12,
				fontWeight: 500,
				lineHeight: 1.4,
				color: label.color ? "#fff" : "text.primary",
				bgcolor: label.color ? bg : "action.selected",
				cursor: onClick ? "pointer" : "default",
				verticalAlign: "middle",
			}}
		>
			<Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
				{label.name}
			</Box>
			{onRemove && (
				<Box
					component="button"
					type="button"
					aria-label={`Remove label ${label.name}`}
					onClick={(e: React.MouseEvent) => {
						e.stopPropagation();
						onRemove();
					}}
					sx={{ display: "inline-flex", p: 0, ml: 0.25, border: 0, bgcolor: "transparent", color: "inherit", cursor: "pointer", opacity: 0.8, "&:hover": { opacity: 1 } }}
				>
					<CloseIcon sx={{ fontSize: 12 }} />
				</Box>
			)}
		</Box>
	);
}

/** Colour swatches; null is "no colour". */
export function ColorPicker({ value, onChange }: { value: string | null; onChange: (c: string | null) => void }) {
	const swatch = (c: string | null, name: string) => (
		<Tooltip key={name} title={name}>
			<Box
				component="button"
				type="button"
				aria-label={name}
				aria-pressed={value === c}
				onClick={() => onChange(c)}
				sx={{
					width: 26,
					height: 26,
					borderRadius: "50%",
					cursor: "pointer",
					display: "grid",
					placeItems: "center",
					color: "#fff",
					border: 2,
					borderColor: value === c ? "text.primary" : "transparent",
					bgcolor: c ?? "action.selected",
					outline: c ? "none" : "1px dashed var(--mui-palette-divider)",
				}}
			>
				{value === c && <CheckIcon sx={{ fontSize: 14, color: c ? "#fff" : "text.primary" }} />}
			</Box>
		</Tooltip>
	);
	return (
		<Box role="group" aria-label="Label colour" sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
			{swatch(null, "No colour")}
			{LABEL_COLORS.map((c) => swatch(c.color, c.name))}
		</Box>
	);
}

/** New label, or edit one: a name and a colour. */
export function LabelDialog({ open, label, initialName = "", onClose, onSaved, mailboxId }: { open: boolean; label?: Label | null; initialName?: string; onClose: () => void; onSaved?: (l: Label) => void; mailboxId: string | undefined }) {
	const actions = useLabelActions(mailboxId);
	const [name, setName] = useState(label?.name ?? initialName);
	const [color, setColor] = useState<string | null>(label?.color ?? LABEL_COLORS[5].color);
	const [busy, setBusy] = useState(false);
	const [lastOpen, setLastOpen] = useState(false);
	// Start fresh each time it opens.
	if (open !== lastOpen) {
		setLastOpen(open);
		if (open) {
			setName(label?.name ?? initialName);
			setColor(label ? label.color : LABEL_COLORS[5].color);
		}
	}
	const save = async () => {
		const n = name.trim();
		if (!n) return;
		setBusy(true);
		if (label) {
			if (await actions.update(label.id, { name: n, color })) {
				onSaved?.({ ...label, name: n, color });
				onClose();
			}
		} else {
			const made = await actions.create(n, color);
			if (made) {
				onSaved?.(made);
				onClose();
			}
		}
		setBusy(false);
	};
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void save();
				}}
			>
				<DialogTitle>{label ? "Edit label" : "New label"}</DialogTitle>
				<DialogContent>
					<TextField autoFocus fullWidth label="Label name" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ mt: 1, mb: 2 }} />
					<Typography variant="body2" sx={{ mb: 1 }}>
						Colour
					</Typography>
					<ColorPicker value={color} onChange={setColor} />
				</DialogContent>
				<DialogActions>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="contained" disabled={!name.trim() || busy}>
						{label ? "Save" : "Create"}
					</Button>
				</DialogActions>
			</form>
		</Dialog>
	);
}

/**
 * Gmail's "Label as" menu: every label with a tick for the ones on the
 * selected conversations (a dash when only some have it). Ticking applies at
 * once; typing filters, and a name that doesn't exist yet can be created.
 */
export function LabelMenu({
	mailboxId,
	anchor,
	onClose,
	ids,
	current,
}: {
	mailboxId: string | undefined;
	anchor: { x: number; y: number } | HTMLElement | null;
	onClose: () => void;
	/** The conversations to label. */
	ids: string[];
	/** For each label id, how many of `ids` carry it. */
	current: Record<string, number>;
}) {
	const { data: labels = [] } = useLabels(mailboxId);
	const actions = useLabelActions(mailboxId);
	const [q, setQ] = useState("");
	const [creating, setCreating] = useState<string | null>(null);
	const [local, setLocal] = useState<Record<string, number> | null>(null);
	const counts = local ?? current;
	const shown = labels.filter((l) => l.name.toLowerCase().includes(q.trim().toLowerCase()));
	const exact = labels.some((l) => l.name.toLowerCase() === q.trim().toLowerCase());
	const close = () => {
		setQ("");
		setLocal(null);
		onClose();
	};
	const toggle = (l: Label) => {
		const all = (counts[l.id] ?? 0) >= ids.length;
		setLocal({ ...counts, [l.id]: all ? 0 : ids.length });
		void (all ? actions.apply(ids, [], [l.id]) : actions.apply(ids, [l.id]));
	};
	const position = anchor && !(anchor instanceof HTMLElement) ? { anchorReference: "anchorPosition" as const, anchorPosition: { top: anchor.y, left: anchor.x } } : { anchorEl: anchor as HTMLElement | null };
	return (
		<>
			<Menu open={!!anchor} onClose={close} {...position} slotProps={{ paper: { sx: { width: 260, maxHeight: 420 } }, list: { dense: true, "aria-label": "Label as" } }} autoFocus={false}>
				<Box sx={{ px: 1.5, pt: 0.5, pb: 1 }} onKeyDown={(e) => e.stopPropagation()}>
					<Typography variant="caption" sx={{ display: "block", fontWeight: 600, color: "text.secondary", mb: 0.5 }}>
						Label as:
					</Typography>
					<TextField
						autoFocus
						size="small"
						fullWidth
						placeholder="Search or create"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && q.trim() && !exact) setCreating(q.trim());
							else if (e.key === "Enter" && shown[0]) toggle(shown[0]);
						}}
						slotProps={{ input: { startAdornment: <InputAdornment position="start"><LabelIcon fontSize="small" sx={{ color: "text.disabled" }} /></InputAdornment> } }}
					/>
				</Box>
				{shown.map((l) => {
					const n = counts[l.id] ?? 0;
					return (
						<MenuItem key={l.id} onClick={() => toggle(l)} sx={{ py: 0.25 }}>
							<Checkbox size="small" edge="start" checked={n >= ids.length && n > 0} indeterminate={n > 0 && n < ids.length} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 1 }} />
							<LabelIcon fontSize="small" sx={{ color: labelColor(l), mr: 1 }} />
							<ListItemText primary={l.name} slotProps={{ primary: { noWrap: true } }} />
						</MenuItem>
					);
				})}
				{!labels.length && !q && (
					<Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
						No labels yet.
					</Typography>
				)}
				<Divider />
				<MenuItem onClick={() => setCreating(q.trim())}>
					<ListItemIcon>
						<AddIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText primary={q.trim() && !exact ? `Create "${q.trim()}"` : "Create new"} />
				</MenuItem>
			</Menu>
			<LabelDialog
				mailboxId={mailboxId}
				open={creating !== null}
				initialName={creating ?? ""}
				onClose={() => setCreating(null)}
				onSaved={(made) => {
					void actions.apply(ids, [made.id]);
					close();
				}}
			/>
		</>
	);
}

/** Settings: every label, to rename, recolour or delete. */
export function LabelsSettings({ mailboxId }: { mailboxId: string | undefined }) {
	const { data: labels = [] } = useLabels(mailboxId);
	const actions = useLabelActions(mailboxId);
	const [editing, setEditing] = useState<Label | null | undefined>(undefined);
	return (
		<Box>
			{labels.length === 0 ? (
				<Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
					Labels tag conversations so you can find them again; a conversation can have several. Add them from a message's label button or here.
				</Typography>
			) : (
				<Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, mb: 1.5 }}>
					{labels.map((l) => (
						<Box component="li" key={l.id} sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
							<LabelIcon fontSize="small" sx={{ color: labelColor(l) }} />
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography variant="body2" noWrap>
									{l.name}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{l.total} conversation{l.total === 1 ? "" : "s"}
									{l.unread ? `, ${l.unread} unread` : ""}
								</Typography>
							</Box>
							<Tooltip title="Edit">
								<IconButton size="small" aria-label={`Edit ${l.name}`} onClick={() => setEditing(l)}>
									<EditOutlinedIcon fontSize="small" />
								</IconButton>
							</Tooltip>
							<Tooltip title="Delete">
								<IconButton size="small" aria-label={`Delete ${l.name}`} onClick={() => void actions.remove(l)}>
									<DeleteOutlinedIcon fontSize="small" />
								</IconButton>
							</Tooltip>
						</Box>
					))}
				</Box>
			)}
			<Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing(null)}>
				New label
			</Button>
			<LabelDialog mailboxId={mailboxId} open={editing !== undefined} label={editing ?? null} onClose={() => setEditing(undefined)} />
		</Box>
	);
}
