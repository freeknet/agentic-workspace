import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import FilterAltOutlinedIcon from "@mui/icons-material/FilterAltOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { describeFilter, hasCriteria, type MailFilter } from "shared/filters";
import { Folders } from "shared/folders";
import { useToast } from "~/lib/toast";
import { useFolders } from "~/queries/folders";
import { useMailbox, useUpdateMailbox } from "~/queries/mailboxes";
import api from "~/services/api";
import { useLabels } from "~/components/Labels";

/** The mailbox's filters and a way to save the whole list. */
export function useFilters(mailboxId: string | undefined) {
	const { data: mailbox } = useMailbox(mailboxId);
	const update = useUpdateMailbox();
	const filters: MailFilter[] = mailbox?.settings?.filters ?? [];
	const save = async (next: MailFilter[]) => {
		if (!mailboxId || !mailbox) return;
		await update.mutateAsync({ mailboxId, settings: { ...mailbox.settings, filters: next } });
	};
	return { filters, save };
}

const NOT_TARGETS = new Set<string>([Folders.INBOX, Folders.DRAFT, Folders.SENT, Folders.SNOOZED, Folders.TRASH]);

/**
 * Create or edit a filter: Gmail's "matches these" fields, then what to do.
 * New filters can also be run over the inbox straight away.
 */
export function FilterDialog({
	mailboxId,
	open,
	initial,
	onClose,
}: {
	mailboxId: string | undefined;
	open: boolean;
	initial?: Partial<MailFilter> | null;
	onClose: () => void;
}) {
	const { filters, save } = useFilters(mailboxId);
	const { data: folders = [] } = useFolders(mailboxId);
	const toast = useToast();
	const qc = useQueryClient();
	const [f, setF] = useState<MailFilter>({ id: "", actions: {} });
	const [applyNow, setApplyNow] = useState(true);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (!open) return;
		setF({ id: initial?.id ?? "", from: initial?.from ?? "", to: initial?.to ?? "", subject: initial?.subject ?? "", hasWords: initial?.hasWords ?? "", hasAttachment: !!initial?.hasAttachment, actions: { ...initial?.actions } });
		setApplyNow(!initial?.id);
	}, [open, initial]);

	const set = (patch: Partial<MailFilter>) => setF((cur) => ({ ...cur, ...patch }));
	const act = (patch: Partial<MailFilter["actions"]>) => setF((cur) => ({ ...cur, actions: { ...cur.actions, ...patch } }));
	const hasAction = Object.values(f.actions).some(Boolean);
	const valid = hasCriteria(f) && hasAction;
	const targets = folders.filter((x) => !NOT_TARGETS.has(x.id));
	const { data: labels = [] } = useLabels(mailboxId);

	const submit = async () => {
		const clean: MailFilter = {
			id: f.id || crypto.randomUUID(),
			...(f.from?.trim() && { from: f.from.trim() }),
			...(f.to?.trim() && { to: f.to.trim() }),
			...(f.subject?.trim() && { subject: f.subject.trim() }),
			...(f.hasWords?.trim() && { hasWords: f.hasWords.trim() }),
			...(f.hasAttachment && { hasAttachment: true }),
			actions: Object.fromEntries(Object.entries(f.actions).filter(([, v]) => v)) as MailFilter["actions"],
		};
		setBusy(true);
		try {
			await save(f.id ? filters.map((x) => (x.id === f.id ? clean : x)) : [...filters, clean]);
			let note = f.id ? "Filter updated" : "Filter created";
			if (applyNow && mailboxId) {
				const { matched } = await api.applyFilter(mailboxId, clean);
				note += matched ? `, and applied to ${matched} message${matched === 1 ? "" : "s"} in your inbox` : "";
				qc.invalidateQueries({ queryKey: ["emails", mailboxId] });
				qc.invalidateQueries({ queryKey: ["folders", mailboxId] });
			}
			toast.add({ title: note, variant: "success" });
			onClose();
		} catch {
			toast.add({ title: "Could not save the filter", variant: "error" });
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
			<DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
				<Box component="span" sx={{ display: "flex", p: 0.75, borderRadius: 2, color: "#34a853", bgcolor: "color-mix(in srgb, #34a853 14%, transparent)" }}>
					<FilterAltOutlinedIcon />
				</Box>
				{f.id ? "Edit filter" : "Create a filter"}
			</DialogTitle>
			<DialogContent>
				<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
					New mail that matches everything you fill in:
				</Typography>
				<Stack spacing={1.5}>
					<TextField size="small" label="From" placeholder="name or address" value={f.from} onChange={(e) => set({ from: e.target.value })} autoFocus={!initial?.from} />
					<TextField size="small" label="To" value={f.to} onChange={(e) => set({ to: e.target.value })} />
					<TextField size="small" label="Subject" value={f.subject} onChange={(e) => set({ subject: e.target.value })} />
					<TextField size="small" label="Has the words" value={f.hasWords} onChange={(e) => set({ hasWords: e.target.value })} />
					<FormControlLabel control={<Checkbox size="small" checked={!!f.hasAttachment} onChange={(e) => set({ hasAttachment: e.target.checked })} />} label="Has attachment" />
				</Stack>
				<Divider sx={{ my: 2 }} />
				<Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
					Do this:
				</Typography>
				<Stack>
					<FormControlLabel control={<Checkbox size="small" checked={!!f.actions.archive} onChange={(e) => act({ archive: e.target.checked })} />} label="Skip the inbox (archive it)" />
					<FormControlLabel control={<Checkbox size="small" checked={!!f.actions.markRead} onChange={(e) => act({ markRead: e.target.checked })} />} label="Mark as read" />
					<FormControlLabel control={<Checkbox size="small" checked={!!f.actions.star} onChange={(e) => act({ star: e.target.checked })} />} label="Star it" />
					<Box sx={{ display: "flex", alignItems: "center", gap: 1, my: 0.5 }}>
						<FormControlLabel
							control={<Checkbox size="small" checked={!!f.actions.moveTo} onChange={(e) => act({ moveTo: e.target.checked ? (targets[0]?.id ?? Folders.ARCHIVE) : undefined })} />}
							label="Move to"
							sx={{ mr: 0 }}
						/>
						<TextField select size="small" value={f.actions.moveTo ?? ""} onChange={(e) => act({ moveTo: e.target.value || undefined })} disabled={!f.actions.moveTo} sx={{ minWidth: 180 }} slotProps={{ htmlInput: { "aria-label": "Folder" } }}>
							{targets.map((x) => (
								<MenuItem key={x.id} value={x.id}>
									{x.name}
								</MenuItem>
							))}
						</TextField>
					</Box>
					<Box sx={{ display: "flex", alignItems: "center", gap: 1, my: 0.5 }}>
						<FormControlLabel
							control={<Checkbox size="small" checked={!!f.actions.label} disabled={!labels.length} onChange={(e) => act({ label: e.target.checked ? labels[0]?.id : undefined })} />}
							label="Apply the label"
							sx={{ mr: 0 }}
						/>
						<TextField select size="small" value={f.actions.label ?? ""} onChange={(e) => act({ label: e.target.value || undefined })} disabled={!f.actions.label} sx={{ minWidth: 180 }} slotProps={{ htmlInput: { "aria-label": "Label" } }}>
							{labels.map((x) => (
								<MenuItem key={x.id} value={x.id}>
									{x.name}
								</MenuItem>
							))}
						</TextField>
					</Box>
					<FormControlLabel control={<Checkbox size="small" checked={!!f.actions.trash} onChange={(e) => act({ trash: e.target.checked })} />} label="Delete it" />
				</Stack>
				<Divider sx={{ my: 2 }} />
				<FormControlLabel control={<Checkbox size="small" checked={applyNow} onChange={(e) => setApplyNow(e.target.checked)} />} label="Also apply to matching mail already in the inbox" />
				{!valid && (
					<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
						Fill in at least one field and pick at least one action.
					</Typography>
				)}
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={!valid || busy} onClick={() => void submit()}>
					{f.id ? "Save filter" : "Create filter"}
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/** Settings: every filter in plain words, with edit and delete. */
export function FiltersSettings({ mailboxId }: { mailboxId: string | undefined }) {
	const { filters, save } = useFilters(mailboxId);
	const { data: folders = [] } = useFolders(mailboxId);
	const toast = useToast();
	const [editing, setEditing] = useState<Partial<MailFilter> | null>(null);
	const folderName = (id: string) => folders.find((x) => x.id === id)?.name ?? id;
	const { data: labels = [] } = useLabels(mailboxId);
	const labelName = (id: string) => labels.find((x) => x.id === id)?.name ?? "deleted label";
	return (
		<Box>
			{filters.length === 0 ? (
				<Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
					Sort new mail automatically: skip the inbox, star, file or delete messages that match. You can also start one from any message's menu (Filter messages like this).
				</Typography>
			) : (
				<Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, mb: 1.5, border: 1, borderColor: "divider", borderRadius: 3, overflow: "hidden" }}>
					{filters.map((x, i) => {
						const d = describeFilter(x, folderName, labelName);
						return (
							<Box component="li" key={x.id} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.25, borderTop: i ? 1 : 0, borderColor: "divider" }}>
								<Box sx={{ width: 32, height: 32, borderRadius: 2, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#34a853", bgcolor: "color-mix(in srgb, #34a853 14%, transparent)" }}>
									<FilterAltOutlinedIcon fontSize="small" />
								</Box>
								<Box sx={{ flex: 1, minWidth: 0 }}>
									<Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
										{d.criteria}
									</Typography>
									<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
										{d.actions}
									</Typography>
								</Box>
								<Tooltip title="Edit">
									<IconButton size="small" aria-label="Edit filter" onClick={() => setEditing(x)}>
										<EditOutlinedIcon fontSize="small" />
									</IconButton>
								</Tooltip>
								<Tooltip title="Delete">
									<IconButton
										size="small"
										aria-label="Delete filter"
										onClick={async () => {
											try {
												await save(filters.filter((y) => y.id !== x.id));
												toast.add({ title: "Filter deleted", variant: "success" });
											} catch {
												toast.add({ title: "Could not delete the filter", variant: "error" });
											}
										}}
									>
										<DeleteOutlinedIcon fontSize="small" />
									</IconButton>
								</Tooltip>
							</Box>
						);
					})}
				</Box>
			)}
			<Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setEditing({})} disabled={filters.length >= 100}>
				Create a filter
			</Button>
			<FilterDialog mailboxId={mailboxId} open={!!editing} initial={editing} onClose={() => setEditing(null)} />
		</Box>
	);
}
