import AddIcon from "@mui/icons-material/Add";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import NoteAddOutlinedIcon from "@mui/icons-material/NoteAddOutlined";
import QuickreplyOutlinedIcon from "@mui/icons-material/QuickreplyOutlined";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import ListSubheader from "@mui/material/ListSubheader";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { plainTextToHtml } from "~/lib/plainText";
import { useToast } from "~/lib/toast";
import { stripHtml } from "~/lib/utils";
import { useMailbox, useUpdateMailbox } from "~/queries/mailboxes";
import { rainbowFor } from "@agentic/shell/theme";
import type { MailTemplate } from "~/types";

/** The mailbox's templates and a way to save the whole list. */
export function useTemplates(mailboxId: string | undefined) {
	const { data: mailbox } = useMailbox(mailboxId);
	const update = useUpdateMailbox();
	const templates: MailTemplate[] = mailbox?.settings?.templates ?? [];
	const save = async (next: MailTemplate[]) => {
		if (!mailboxId || !mailbox) return;
		await update.mutateAsync({ mailboxId, settings: { ...mailbox.settings, templates: next } });
	};
	return { templates, save, ready: !!mailbox };
}

/** Plain text of a compose body, without the quoted message below it. */
function bodyText(html: string): string {
	const top = html.split(/<blockquote|<div class="gmail_quote/i)[0];
	return stripHtml(top.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n"))
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** Name, subject and text for a template, new or existing. */
export function TemplateDialog({
	open,
	initial,
	onClose,
	onSave,
}: {
	open: boolean;
	initial?: Partial<MailTemplate> | null;
	onClose: () => void;
	onSave: (t: Omit<MailTemplate, "id">) => void | Promise<void>;
}) {
	const [name, setName] = useState("");
	const [subject, setSubject] = useState("");
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (!open) return;
		setName(initial?.name ?? "");
		setSubject(initial?.subject ?? "");
		setText(initial?.text ?? "");
	}, [open, initial]);
	const valid = name.trim().length > 0 && text.trim().length > 0;
	return (
		<Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
			<DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
				<QuickreplyOutlinedIcon sx={{ color: "#a142f4" }} /> {initial?.id ? "Edit template" : "New template"}
			</DialogTitle>
			<DialogContent>
				<Stack spacing={2} sx={{ pt: 1 }}>
					<TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required slotProps={{ htmlInput: { maxLength: 100 } }} />
					<TextField label="Subject (optional)" value={subject} onChange={(e) => setSubject(e.target.value)} helperText="Used when the message has no subject yet." slotProps={{ htmlInput: { maxLength: 500 } }} />
					<TextField label="Text" value={text} onChange={(e) => setText(e.target.value)} multiline minRows={6} required slotProps={{ htmlInput: { maxLength: 20_000 } }} />
				</Stack>
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Cancel</Button>
				<Button
					variant="contained"
					disabled={!valid || busy}
					onClick={async () => {
						setBusy(true);
						try {
							await onSave({ name: name.trim(), subject: subject.trim(), text: text.replace(/\s+$/, "") });
						} finally {
							setBusy(false);
						}
					}}
				>
					Save
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/**
 * Compose footer button: insert a template above whatever is written (and
 * above the quoted message), save this message as a template, or manage them.
 */
export function TemplatesButton({
	mailboxId,
	subject,
	setSubject,
	body,
	setBody,
	disabled,
}: {
	mailboxId: string | undefined;
	subject: string;
	setSubject: (s: string) => void;
	body: string;
	setBody: (b: string) => void;
	disabled?: boolean;
}) {
	const { templates, save } = useTemplates(mailboxId);
	const navigate = useNavigate();
	const toast = useToast();
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	const [saving, setSaving] = useState<Partial<MailTemplate> | null>(null);

	const insert = (t: MailTemplate) => {
		setAnchor(null);
		const html = plainTextToHtml(t.text);
		setBody(body && body !== "<p></p>" ? `${html}${body}` : html);
		if (!subject.trim() && t.subject) setSubject(t.subject);
	};

	return (
		<>
			<Button type="button" variant="outlined" size="small" disabled={disabled} startIcon={<QuickreplyOutlinedIcon />} onClick={(e) => setAnchor(e.currentTarget)} aria-haspopup="menu" aria-label="Templates">
				Templates
			</Button>
			<Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { minWidth: 260, maxWidth: 360 } } }}>
				<ListSubheader sx={{ lineHeight: "36px", bgcolor: "transparent" }}>Insert template</ListSubheader>
				{templates.length === 0 && (
					<MenuItem disabled sx={{ whiteSpace: "normal" }}>
						<Typography variant="body2">No templates yet. Save one from a message you've written.</Typography>
					</MenuItem>
				)}
				{templates.map((t) => (
					<MenuItem key={t.id} onClick={() => insert(t)}>
						<ListItemIcon>
							<Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: rainbowFor(t.id) }} />
						</ListItemIcon>
						<ListItemText primary={t.name} secondary={t.text.replace(/\s+/g, " ").slice(0, 60)} slotProps={{ secondary: { noWrap: true } }} />
					</MenuItem>
				))}
				<Divider />
				<MenuItem
					onClick={() => {
						setAnchor(null);
						const text = bodyText(body);
						if (!text) {
							toast.add({ title: "Write the message first, then save it as a template", variant: "info" });
							return;
						}
						setSaving({ name: subject.trim().slice(0, 100), subject: subject.trim(), text });
					}}
				>
					<ListItemIcon>
						<NoteAddOutlinedIcon fontSize="small" sx={{ color: "#34a853" }} />
					</ListItemIcon>
					<ListItemText primary="Save this message as a template" />
				</MenuItem>
				<MenuItem
					onClick={() => {
						setAnchor(null);
						if (mailboxId) navigate(`/mailbox/${mailboxId}/settings#settings-templates`);
					}}
				>
					<ListItemIcon>
						<SettingsOutlinedIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText primary="Manage templates" />
				</MenuItem>
			</Menu>
			<TemplateDialog
				open={!!saving}
				initial={saving}
				onClose={() => setSaving(null)}
				onSave={async (t) => {
					try {
						await save([...templates, { ...t, id: crypto.randomUUID() }]);
						toast.add({ title: `Template "${t.name}" saved`, variant: "success" });
						setSaving(null);
					} catch {
						toast.add({ title: "Could not save the template", variant: "error" });
					}
				}}
			/>
		</>
	);
}

/** Settings: the list of templates with add, edit and delete. Saves straight away. */
export function TemplatesSettings({ mailboxId }: { mailboxId: string | undefined }) {
	const { templates, save } = useTemplates(mailboxId);
	const toast = useToast();
	const [editing, setEditing] = useState<Partial<MailTemplate> | null>(null);
	const persist = async (next: MailTemplate[], done: string) => {
		try {
			await save(next);
			toast.add({ title: done, variant: "success" });
			return true;
		} catch {
			toast.add({ title: "Could not save templates", variant: "error" });
			return false;
		}
	};
	return (
		<Box>
			{templates.length === 0 ? (
				<Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
					Save replies you send often, then insert them from the Templates button when writing.
				</Typography>
			) : (
				<Box component="ul" sx={{ listStyle: "none", p: 0, m: 0, mb: 1.5, border: 1, borderColor: "divider", borderRadius: 3, overflow: "hidden" }}>
					{templates.map((t, i) => (
						<Box component="li" key={t.id} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.25, borderTop: i ? 1 : 0, borderColor: "divider" }}>
							<Box sx={{ width: 32, height: 32, borderRadius: 2, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", color: rainbowFor(t.id), bgcolor: `color-mix(in srgb, ${rainbowFor(t.id)} 14%, transparent)` }}>
								<QuickreplyOutlinedIcon fontSize="small" />
							</Box>
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
									{t.name}
								</Typography>
								<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
									{t.text.replace(/\s+/g, " ")}
								</Typography>
							</Box>
							<Tooltip title="Edit">
								<IconButton size="small" aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}>
									<EditOutlinedIcon fontSize="small" />
								</IconButton>
							</Tooltip>
							<Tooltip title="Delete">
								<IconButton size="small" aria-label={`Delete ${t.name}`} onClick={() => void persist(templates.filter((x) => x.id !== t.id), `Deleted "${t.name}"`)}>
									<DeleteOutlinedIcon fontSize="small" />
								</IconButton>
							</Tooltip>
						</Box>
					))}
				</Box>
			)}
			<Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setEditing({})} disabled={templates.length >= 50}>
				New template
			</Button>
			<TemplateDialog
				open={!!editing}
				initial={editing}
				onClose={() => setEditing(null)}
				onSave={async (t) => {
					const id = editing?.id;
					const next = id ? templates.map((x) => (x.id === id ? { ...t, id } : x)) : [...templates, { ...t, id: crypto.randomUUID() }];
					if (await persist(next, id ? "Template updated" : `Template "${t.name}" saved`)) setEditing(null);
				}}
			/>
		</Box>
	);
}
