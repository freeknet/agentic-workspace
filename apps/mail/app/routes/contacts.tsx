import AddIcon from "@mui/icons-material/Add";
import ContactsOutlinedIcon from "@mui/icons-material/ContactsOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import GroupAddOutlinedIcon from "@mui/icons-material/GroupAddOutlined";
import GroupOutlinedIcon from "@mui/icons-material/GroupOutlined";
import MailOutlineIcon from "@mui/icons-material/EmailOutlined";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import SearchIcon from "@mui/icons-material/Search";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { avatarColor } from "~/components/email-panel/people";
import { useUIStore } from "~/hooks/useUIStore";
import { confirmDialog } from "~/lib/confirm";
import { useToast } from "~/lib/toast";
import api from "~/services/api";
import { ActionButton, EmptyState, SelectionBar, ViewHeader, ViewTitle } from "@agentic/shell/View";
import type { Contact, ContactGroup, ContactPatch } from "~/types";
import { buildVCards, parseVCards } from "shared/vcard";

export function meta() {
	return [{ title: "Contacts – Mail" }];
}

type Filter = "all" | "starred" | "saved" | "frequent" | `group:${string}`;

const display = (c: Contact) => c.name || c.address.split("@")[0];
const initial = (c: Contact) => display(c).charAt(0).toUpperCase();

function lastEmailed(iso: string | null): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
	if (days < 1) return "Today";
	if (days < 2) return "Yesterday";
	if (days < 30) return `${days} days ago`;
	return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

function download(text: string, name: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/vcard" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Google Contacts for this mailbox: everyone you email plus people you've
 * saved, with details you keep (phone, company, notes), stars, and groups
 * you can email at once. Import and export as vCard (.vcf).
 */
export default function ContactsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const navigate = useNavigate();
	const toast = useToast();
	const qc = useQueryClient();
	const startCompose = useUIStore((s) => s.startCompose);
	const { data: contacts = [], isPending: isLoading } = useQuery({ queryKey: ["contacts", mailboxId], queryFn: () => api.getContacts(mailboxId!), enabled: !!mailboxId });
	const { data: groups = [] } = useQuery({ queryKey: ["contact-groups", mailboxId], queryFn: () => api.listContactGroups(mailboxId!), enabled: !!mailboxId });
	const [q, setQ] = useState("");
	const [filter, setFilter] = useState<Filter>("all");
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [editing, setEditing] = useState<Contact | "new" | null>(null);
	const [viewing, setViewing] = useState<Contact | null>(null);
	const [groupMenu, setGroupMenu] = useState<{ anchor: HTMLElement; emails: string[] } | null>(null);
	const [rowMenu, setRowMenu] = useState<{ anchor: HTMLElement; contact: Contact } | null>(null);
	const [groupDialog, setGroupDialog] = useState<{ group?: ContactGroup; members?: string[] } | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const refresh = () => {
		void qc.invalidateQueries({ queryKey: ["contacts", mailboxId] });
		void qc.invalidateQueries({ queryKey: ["contact-groups", mailboxId] });
	};
	const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

	const shown = useMemo(() => {
		const t = q.trim().toLowerCase();
		const list = contacts.filter((c) => {
			if (filter === "starred" && !c.starred) return false;
			if (filter === "saved" && !c.saved) return false;
			if (filter === "frequent" && c.count < 3) return false;
			if (filter.startsWith("group:") && !c.groups.includes(filter.slice(6))) return false;
			if (!t) return true;
			return [c.address, c.name, c.company, c.phone, c.title].some((v) => v?.toLowerCase().includes(t));
		});
		// Starred first, then by name, as Google Contacts sorts.
		return filter === "frequent" ? list : [...list].sort((a, b) => Number(b.starred) - Number(a.starred) || display(a).localeCompare(display(b), undefined, { sensitivity: "base" }));
	}, [contacts, q, filter]);

	const compose = (to: string[]) => {
		if (!to.length) return;
		navigate(`/mailbox/${encodeURIComponent(mailboxId!)}/emails/inbox`);
		startCompose({ mode: "new", originalEmail: null, prefill: { to: to.join(", ") } });
	};
	const save = async (email: string, patch: ContactPatch) => {
		try {
			await api.saveContact(mailboxId!, email, patch);
			refresh();
			return true;
		} catch (e) {
			toast.add({ title: e instanceof Error ? e.message : "Could not save the contact", variant: "error" });
			return false;
		}
	};
	const remove = async (list: Contact[]) => {
		const savedOnes = list.filter((c) => c.saved);
		if (!savedOnes.length) return toast.add({ title: "Only saved contacts can be deleted; people you email stay listed" });
		const ok = await confirmDialog({
			title: savedOnes.length === 1 ? `Delete ${display(savedOnes[0])}?` : `Delete ${savedOnes.length} contacts?`,
			body: "Their saved details and group memberships go. Your mail with them stays.",
			confirmLabel: "Delete",
			destructive: true,
		});
		if (!ok) return;
		await Promise.all(savedOnes.map((c) => api.deleteContact(mailboxId!, c.address).catch(() => null)));
		setSelected(new Set());
		refresh();
		toast.add({ title: savedOnes.length === 1 ? "Contact deleted" : `${savedOnes.length} contacts deleted` });
	};
	const importFile = async (file: File) => {
		const people = parseVCards(await file.text());
		if (!people.length) return toast.add({ title: "No contacts with email addresses in that file", variant: "error" });
		try {
			const { count } = await api.importContacts(mailboxId!, people);
			refresh();
			toast.add({ title: `Imported ${count} contact${count === 1 ? "" : "s"}`, variant: "success" });
		} catch (e) {
			toast.add({ title: e instanceof Error ? e.message : "Could not import", variant: "error" });
		}
	};
	const exportList = (list: Contact[]) =>
		download(
			buildVCards(list.map((c) => ({ email: c.address, name: c.name ?? undefined, phone: c.phone ?? undefined, company: c.company ?? undefined, title: c.title ?? undefined, notes: c.notes ?? undefined }))),
			"contacts.vcf",
		);

	const allSelected = shown.length > 0 && shown.every((c) => selected.has(c.address));
	const selectedContacts = contacts.filter((c) => selected.has(c.address));
	const filterChip = (value: Filter, label: string, icon?: React.ReactElement) => (
		<Chip
			key={value}
			label={label}
			icon={icon}
			onClick={() => {
				setFilter(value);
				setSelected(new Set());
			}}
			color={filter === value ? "primary" : "default"}
			variant={filter === value ? "filled" : "outlined"}
			size="small"
		/>
	);
	const currentGroup = filter.startsWith("group:") ? groupById.get(filter.slice(6)) : undefined;

	return (
		<Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
			<input
				ref={fileInput}
				type="file"
				accept=".vcf,text/vcard,text/x-vcard"
				hidden
				onChange={(e) => {
					const f = e.target.files?.[0];
					if (f) void importFile(f);
					e.target.value = "";
				}}
			/>
			<ViewHeader
				title={
					selected.size ? (
						<SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
							<ActionButton title="Send email" onClick={() => compose([...selected])}>
								<MailOutlineIcon />
							</ActionButton>
							<ActionButton title="Add to group" onClick={(e) => setGroupMenu({ anchor: e.currentTarget as HTMLElement, emails: [...selected] })}>
								<GroupAddOutlinedIcon />
							</ActionButton>
							<ActionButton title="Export" onClick={() => exportList(selectedContacts)}>
								<DownloadOutlinedIcon />
							</ActionButton>
							<ActionButton title="Delete" onClick={() => void remove(selectedContacts)}>
								<DeleteOutlinedIcon />
							</ActionButton>
						</SelectionBar>
					) : (
						<Stack direction="row" spacing={1.5} sx={{ alignItems: "center", minWidth: 0 }}>
							<Box aria-hidden sx={{ display: { xs: "none", sm: "flex" }, width: 36, height: 36, borderRadius: 2.5, alignItems: "center", justifyContent: "center", color: "#1a73e8", bgcolor: "color-mix(in srgb, #1a73e8 16%, transparent)" }}>
								<ContactsOutlinedIcon fontSize="small" />
							</Box>
							<ViewTitle>{currentGroup ? currentGroup.name : "Contacts"}</ViewTitle>
							<Typography variant="body2" color="text.secondary" sx={{ display: { xs: "none", sm: "block" }, whiteSpace: "nowrap" }}>
								{shown.length.toLocaleString()}
							</Typography>
						</Stack>
					)
				}
			>
				{!selected.size && (
					<>
						<Tooltip title="Import contacts (.vcf)">
							<IconButton aria-label="Import contacts" onClick={() => fileInput.current?.click()}>
								<UploadFileOutlinedIcon />
							</IconButton>
						</Tooltip>
						<Tooltip title="Export these contacts (.vcf)">
							<span>
								<IconButton aria-label="Export contacts" disabled={!shown.length} onClick={() => exportList(shown)}>
									<DownloadOutlinedIcon />
								</IconButton>
							</span>
						</Tooltip>
						<Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing("new")} sx={{ ml: 1, whiteSpace: "nowrap" }}>
							<Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
								Create contact
							</Box>
							<Box component="span" sx={{ display: { xs: "inline", sm: "none" } }}>
								New
							</Box>
						</Button>
					</>
				)}
			</ViewHeader>

			<Box sx={{ px: { xs: 2, sm: 3 }, pb: 1.5, display: "flex", flexDirection: "column", gap: 1.5, flexShrink: 0 }}>
				<TextField
					size="small"
					placeholder="Search contacts"
					value={q}
					onChange={(e) => setQ(e.target.value)}
					sx={{ maxWidth: 520 }}
					slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }, htmlInput: { "aria-label": "Search contacts" } }}
				/>
				<Box role="toolbar" aria-label="Show" sx={{ display: "flex", gap: 1, overflowX: "auto", pb: 0.5, "&::-webkit-scrollbar": { display: "none" } }}>
					{filterChip("all", "All")}
					{filterChip("starred", "Starred", <StarBorderIcon />)}
					{filterChip("saved", "Saved")}
					{filterChip("frequent", "Frequently contacted")}
					{groups.map((g) => filterChip(`group:${g.id}`, `${g.name} (${g.members.length})`, <GroupOutlinedIcon />))}
					<Chip size="small" variant="outlined" icon={<AddIcon />} label="New group" onClick={() => setGroupDialog({ members: [...selected] })} />
				</Box>
				{currentGroup && (
					<Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
						<Button size="small" startIcon={<MailOutlineIcon />} disabled={!currentGroup.members.length} onClick={() => compose(currentGroup.members)}>
							Email group
						</Button>
						<Button size="small" startIcon={<EditOutlinedIcon />} onClick={() => setGroupDialog({ group: currentGroup })}>
							Rename
						</Button>
						<Button
							size="small"
							color="error"
							startIcon={<DeleteOutlinedIcon />}
							onClick={async () => {
								if (!(await confirmDialog({ title: `Delete the group "${currentGroup.name}"?`, body: "The people in it stay in your contacts.", confirmLabel: "Delete", destructive: true }))) return;
								await api.deleteContactGroup(mailboxId!, currentGroup.id);
								setFilter("all");
								refresh();
							}}
						>
							Delete group
						</Button>
					</Box>
				)}
			</Box>

			<Box sx={{ flex: 1, overflowY: "auto", px: { xs: 0, sm: 1 }, pb: { xs: 11, md: 2 } }}>
				{isLoading ? null : shown.length === 0 ? (
					<Box sx={{ py: 8 }}>
						<EmptyState
							icon={<ContactsOutlinedIcon />}
							title={q ? "No matches" : currentGroup ? "No one in this group yet" : "No contacts yet"}
							body={q ? "Try a name, address, company or phone number." : "People you email appear here automatically. Create a contact or import a .vcf file from your phone or Google Contacts."}
						/>
					</Box>
				) : (
					<Box role="list" aria-label="Contacts">
						<Box sx={{ display: { xs: "none", md: "grid" }, gridTemplateColumns: "40px minmax(200px, 1.4fr) minmax(160px, 1fr) minmax(120px, .8fr) 120px 112px", alignItems: "center", px: 2, py: 0.5, color: "text.secondary", fontSize: 12, fontWeight: 600, borderBottom: 1, borderColor: "divider" }}>
							<Checkbox size="small" checked={allSelected} indeterminate={!allSelected && shown.some((c) => selected.has(c.address))} onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((c) => c.address)) : new Set())} slotProps={{ input: { "aria-label": "Select all" } }} sx={{ p: 0.5 }} />
							<span>Name</span>
							<span>Email</span>
							<span>Phone</span>
							<span>Last emailed</span>
							<span />
						</Box>
						{shown.map((c) => {
							const checked = selected.has(c.address);
							return (
								<Box
									key={c.address}
									role="listitem"
									onClick={() => setViewing(c)}
									sx={{
										display: "grid",
										gridTemplateColumns: { xs: "48px minmax(0, 1fr) auto", md: "40px minmax(200px, 1.4fr) minmax(160px, 1fr) minmax(120px, .8fr) 120px 112px" },
										alignItems: "center",
										gap: { xs: 1, md: 0 },
										px: 2,
										py: 0.75,
										cursor: "pointer",
										borderRadius: { sm: 2 },
										bgcolor: checked ? "action.selected" : "transparent",
										"@media (hover: hover)": { "&:hover": { bgcolor: checked ? "action.selected" : "action.hover" }, "&:hover .contact-actions": { opacity: 1 } },
									}}
								>
									<Box onClick={(e) => e.stopPropagation()} sx={{ display: "flex", alignItems: "center" }}>
										<Avatar
											component="button"
											aria-label={checked ? `Deselect ${display(c)}` : `Select ${display(c)}`}
											aria-pressed={checked}
											onClick={() => {
												const next = new Set(selected);
												if (checked) next.delete(c.address);
												else next.add(c.address);
												setSelected(next);
											}}
											sx={{ width: 36, height: 36, fontSize: 15, border: 0, cursor: "pointer", color: "#fff", bgcolor: checked ? "primary.main" : avatarColor(c.address) }}
										>
											{checked ? "✓" : initial(c)}
										</Avatar>
									</Box>
									<Box sx={{ minWidth: 0 }}>
										<Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
											{display(c)}
										</Typography>
										<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
											<Box component="span" sx={{ display: { md: "none" } }}>
												{c.address}
											</Box>
											<Box component="span" sx={{ display: { xs: "none", md: "inline" } }}>
												{[c.title, c.company].filter(Boolean).join(", ")}
											</Box>
										</Typography>
										{c.groups.length > 0 && (
											<Box sx={{ display: "flex", gap: 0.5, mt: 0.25, flexWrap: "wrap" }}>
												{c.groups.map((g) => groupById.get(g)).filter(Boolean).slice(0, 3).map((g) => (
													<Chip key={g!.id} size="small" label={g!.name} sx={{ height: 18, fontSize: 11 }} />
												))}
											</Box>
										)}
									</Box>
									<Typography variant="body2" noWrap sx={{ display: { xs: "none", md: "block" }, pr: 2 }}>
										{c.address}
									</Typography>
									<Typography variant="body2" noWrap sx={{ display: { xs: "none", md: "block" }, pr: 2, color: "text.secondary" }}>
										{c.phone}
									</Typography>
									<Typography variant="body2" noWrap sx={{ display: { xs: "none", md: "block" }, color: "text.secondary" }}>
										{lastEmailed(c.last)}
									</Typography>
									<Box className="contact-actions" onClick={(e) => e.stopPropagation()} sx={{ display: "flex", justifyContent: "flex-end", opacity: { xs: 1, md: c.starred ? 1 : 0 }, "&:focus-within": { opacity: 1 } }}>
										<Tooltip title={c.starred ? "Unstar" : "Star"}>
											<IconButton size="small" aria-label={c.starred ? `Unstar ${display(c)}` : `Star ${display(c)}`} onClick={() => void save(c.address, { starred: !c.starred })} sx={{ color: c.starred ? "warning.main" : undefined }}>
												{c.starred ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
											</IconButton>
										</Tooltip>
										<Tooltip title="Send email">
											<IconButton size="small" aria-label={`Email ${display(c)}`} onClick={() => compose([c.address])} sx={{ display: { xs: "none", sm: "inline-flex" } }}>
												<MailOutlineIcon fontSize="small" />
											</IconButton>
										</Tooltip>
										<IconButton size="small" aria-label={`More for ${display(c)}`} onClick={(e) => setRowMenu({ anchor: e.currentTarget, contact: c })}>
											<MoreVertIcon fontSize="small" />
										</IconButton>
									</Box>
								</Box>
							);
						})}
					</Box>
				)}
			</Box>

			<Menu anchorEl={rowMenu?.anchor} open={!!rowMenu} onClose={() => setRowMenu(null)}>
				{rowMenu && [
					<MenuItem key="edit" onClick={() => (setEditing(rowMenu.contact), setRowMenu(null))}>
						<ListItemIcon>
							<EditOutlinedIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Edit" />
					</MenuItem>,
					<MenuItem key="mail" onClick={() => (navigate(`/mailbox/${encodeURIComponent(mailboxId!)}/search?q=${encodeURIComponent(`from:${rowMenu.contact.address}`)}`), setRowMenu(null))}>
						<ListItemIcon>
							<SearchIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Find emails" />
					</MenuItem>,
					<MenuItem key="group" onClick={() => (setGroupMenu({ anchor: rowMenu.anchor, emails: [rowMenu.contact.address] }), setRowMenu(null))}>
						<ListItemIcon>
							<GroupAddOutlinedIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Groups…" />
					</MenuItem>,
					<MenuItem key="delete" disabled={!rowMenu.contact.saved} onClick={() => (void remove([rowMenu.contact]), setRowMenu(null))}>
						<ListItemIcon>
							<DeleteOutlinedIcon fontSize="small" />
						</ListItemIcon>
						<ListItemText primary="Delete" secondary={rowMenu.contact.saved ? undefined : "Not saved"} />
					</MenuItem>,
				]}
			</Menu>

			<GroupMenu
				anchor={groupMenu?.anchor ?? null}
				emails={groupMenu?.emails ?? []}
				groups={groups}
				onClose={() => setGroupMenu(null)}
				onToggle={async (g, add) => {
					const emails = groupMenu?.emails ?? [];
					await api.updateContactGroup(mailboxId!, g.id, add ? { add: emails } : { remove: emails });
					refresh();
				}}
				onNew={() => {
					setGroupDialog({ members: groupMenu?.emails ?? [] });
					setGroupMenu(null);
				}}
			/>

			{viewing && (
				<ContactCard
					contact={contacts.find((c) => c.address === viewing.address) ?? viewing}
					groups={groups}
					onClose={() => setViewing(null)}
					onEdit={() => {
						setEditing(viewing);
						setViewing(null);
					}}
					onEmail={() => compose([viewing.address])}
					onFindMail={() => navigate(`/mailbox/${encodeURIComponent(mailboxId!)}/search?q=${encodeURIComponent(`from:${viewing.address}`)}`)}
				/>
			)}

			<ContactDialog
				open={editing !== null}
				contact={editing === "new" ? null : editing}
				onClose={() => setEditing(null)}
				onSave={async (email, patch) => {
					if (editing === "new" && contacts.some((c) => c.address === email && c.saved)) {
						toast.add({ title: "That address is already a saved contact; editing it instead", variant: "info" });
					}
					if (await save(email, patch)) {
						setEditing(null);
						toast.add({ title: editing === "new" ? "Contact created" : "Contact saved", variant: "success" });
					}
				}}
			/>

			<GroupDialog
				open={!!groupDialog}
				group={groupDialog?.group}
				onClose={() => setGroupDialog(null)}
				onSave={async (name) => {
					try {
						if (groupDialog?.group) await api.updateContactGroup(mailboxId!, groupDialog.group.id, { name });
						else {
							const g = await api.createContactGroup(mailboxId!, name, groupDialog?.members ?? []);
							setFilter(`group:${g.id}`);
						}
						setGroupDialog(null);
						setSelected(new Set());
						refresh();
					} catch (e) {
						toast.add({ title: e instanceof Error ? e.message : "Could not save the group", variant: "error" });
					}
				}}
			/>
		</Box>
	);
}

/** Tick the groups these people belong to (a dash when only some do). */
function GroupMenu({ anchor, emails, groups, onClose, onToggle, onNew }: { anchor: HTMLElement | null; emails: string[]; groups: ContactGroup[]; onClose: () => void; onToggle: (g: ContactGroup, add: boolean) => Promise<void>; onNew: () => void }) {
	return (
		<Menu anchorEl={anchor} open={!!anchor} onClose={onClose} slotProps={{ list: { dense: true, "aria-label": "Groups" } }}>
			{groups.map((g) => {
				const n = emails.filter((e) => g.members.includes(e)).length;
				const all = n === emails.length && n > 0;
				return (
					<MenuItem key={g.id} onClick={() => void onToggle(g, !all)}>
						<Checkbox size="small" edge="start" checked={all} indeterminate={n > 0 && !all} tabIndex={-1} disableRipple sx={{ p: 0.5, mr: 1 }} />
						<ListItemText primary={g.name} secondary={`${g.members.length} ${g.members.length === 1 ? "person" : "people"}`} />
					</MenuItem>
				);
			})}
			<MenuItem onClick={onNew}>
				<ListItemIcon>
					<AddIcon fontSize="small" />
				</ListItemIcon>
				<ListItemText primary="New group" />
			</MenuItem>
		</Menu>
	);
}

function GroupDialog({ open, group, onClose, onSave }: { open: boolean; group?: ContactGroup; onClose: () => void; onSave: (name: string) => Promise<void> }) {
	const [name, setName] = useState("");
	const [was, setWas] = useState(false);
	if (open !== was) {
		setWas(open);
		if (open) setName(group?.name ?? "");
	}
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (name.trim()) void onSave(name.trim());
				}}
			>
				<DialogTitle>{group ? "Rename group" : "New group"}</DialogTitle>
				<DialogContent>
					<TextField autoFocus fullWidth label="Group name" value={name} onChange={(e) => setName(e.target.value)} sx={{ mt: 1 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
				</DialogContent>
				<DialogActions>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="contained" disabled={!name.trim()}>
						Save
					</Button>
				</DialogActions>
			</form>
		</Dialog>
	);
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Create or edit a contact. */
function ContactDialog({ open, contact, onClose, onSave }: { open: boolean; contact: Contact | null; onClose: () => void; onSave: (email: string, patch: ContactPatch) => Promise<void> }) {
	const [f, setF] = useState({ email: "", name: "", phone: "", company: "", title: "", notes: "", starred: false });
	const [was, setWas] = useState(false);
	const [busy, setBusy] = useState(false);
	if (open !== was) {
		setWas(open);
		if (open) setF({ email: contact?.address ?? "", name: contact?.name ?? "", phone: contact?.phone ?? "", company: contact?.company ?? "", title: contact?.title ?? "", notes: contact?.notes ?? "", starred: contact?.starred ?? false });
	}
	const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((cur) => ({ ...cur, [k]: e.target.value }));
	const valid = EMAIL.test(f.email.trim());
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					if (!valid) return;
					setBusy(true);
					const { email, ...rest } = f;
					await onSave(email.trim().toLowerCase(), rest);
					setBusy(false);
				}}
			>
				<DialogTitle>{contact ? `Edit ${contact.name || contact.address}` : "Create contact"}</DialogTitle>
				<DialogContent sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, pt: "8px !important" }}>
					<TextField label="Name" value={f.name} onChange={set("name")} autoFocus={!!contact} sx={{ gridColumn: "1 / -1" }} slotProps={{ htmlInput: { maxLength: 200 } }} />
					<TextField
						label="Email"
						type="email"
						required
						value={f.email}
						onChange={set("email")}
						disabled={!!contact}
						autoFocus={!contact}
						error={!!f.email && !valid}
						helperText={f.email && !valid ? "Not a valid address" : undefined}
						sx={{ gridColumn: "1 / -1" }}
					/>
					<TextField label="Phone" type="tel" value={f.phone} onChange={set("phone")} slotProps={{ htmlInput: { maxLength: 60, inputMode: "tel" } }} />
					<TextField label="Company" value={f.company} onChange={set("company")} slotProps={{ htmlInput: { maxLength: 200 } }} />
					<TextField label="Job title" value={f.title} onChange={set("title")} sx={{ gridColumn: "1 / -1" }} slotProps={{ htmlInput: { maxLength: 200 } }} />
					<TextField label="Notes" value={f.notes} onChange={set("notes")} multiline minRows={3} sx={{ gridColumn: "1 / -1" }} slotProps={{ htmlInput: { maxLength: 5000 } }} />
					<FormControlLabel control={<Checkbox checked={f.starred} onChange={(e) => setF((cur) => ({ ...cur, starred: e.target.checked }))} />} label="Starred" />
				</DialogContent>
				<DialogActions>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="contained" disabled={!valid || busy}>
						Save
					</Button>
				</DialogActions>
			</form>
		</Dialog>
	);
}

/** One person at a glance, with quick actions. */
function ContactCard({ contact: c, groups, onClose, onEdit, onEmail, onFindMail }: { contact: Contact; groups: ContactGroup[]; onClose: () => void; onEdit: () => void; onEmail: () => void; onFindMail: () => void }) {
	const row = (label: string, value: string | null | undefined, href?: string) =>
		value ? (
			<Box sx={{ display: "grid", gridTemplateColumns: "96px 1fr", gap: 1, py: 0.75 }}>
				<Typography variant="body2" color="text.secondary">
					{label}
				</Typography>
				<Typography variant="body2" sx={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
					{href ? (
						<Box component="a" href={href} sx={{ color: "primary.main" }}>
							{value}
						</Box>
					) : (
						value
					)}
				</Typography>
			</Box>
		) : null;
	const theirGroups = groups.filter((g) => c.groups.includes(g.id));
	return (
		<Dialog open onClose={onClose} fullWidth maxWidth="xs">
			<DialogContent sx={{ pt: 3 }}>
				<Stack spacing={1} sx={{ alignItems: "center", textAlign: "center", mb: 2 }}>
					<Avatar sx={{ width: 72, height: 72, fontSize: 30, color: "#fff", bgcolor: avatarColor(c.address) }}>{initial(c)}</Avatar>
					<Typography variant="h6" sx={{ overflowWrap: "anywhere" }}>
						{display(c)}
					</Typography>
					{(c.title || c.company) && (
						<Typography variant="body2" color="text.secondary">
							{[c.title, c.company].filter(Boolean).join(", ")}
						</Typography>
					)}
					<Stack direction="row" spacing={1}>
						<Button size="small" variant="contained" startIcon={<MailOutlineIcon />} onClick={onEmail}>
							Email
						</Button>
						<Button size="small" variant="outlined" startIcon={<SearchIcon />} onClick={onFindMail}>
							Emails
						</Button>
						<Button size="small" variant="outlined" startIcon={<EditOutlinedIcon />} onClick={onEdit}>
							Edit
						</Button>
					</Stack>
				</Stack>
				{row("Email", c.address, `mailto:${c.address}`)}
				{row("Phone", c.phone, c.phone ? `tel:${c.phone.replace(/[^\d+]/g, "")}` : undefined)}
				{row("Notes", c.notes)}
				{row("Groups", theirGroups.map((g) => g.name).join(", "))}
				{row("Emails", c.count ? `${c.count.toLocaleString()} message${c.count === 1 ? "" : "s"}${c.last ? `, last ${lastEmailed(c.last).toLowerCase()}` : ""}` : null)}
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Close</Button>
			</DialogActions>
		</Dialog>
	);
}
