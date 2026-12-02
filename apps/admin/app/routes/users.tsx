import PersonAddAltOutlinedIcon from "@mui/icons-material/PersonAddAltOutlined";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Loading, Page } from "~/components/ui";
import { api, ApiError, isError } from "~/lib/api";
import { formatBytes } from "~/lib/format";
import type { MailConfig } from "@agentic/contracts/admin";

export function meta() {
	return [{ title: "Users – Admin console" }];
}

const AVATAR_COLORS = ["#1a73e8", "#e8710a", "#188038", "#d93025", "#9334e6", "#007b83"];
const colorFor = (s: string) => AVATAR_COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_COLORS.length];

/** Google Admin's Users: every mailbox, its use, and what's switched on. */
export default function Users() {
	const { data, isPending } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	const navigate = useNavigate();
	const [adding, setAdding] = useState(false);
	const mail = data && !isError(data.mail) ? data.mail : null;
	const boxes = mail?.mailboxes ?? [];
	const config = mail?.config ?? null;
	const freeFixed = (config?.emailAddresses ?? []).filter((a) => !boxes.some((b) => b.id.toLowerCase() === a.toLowerCase()));
	const canAdd = !!config && boxes.length < config.maxMailboxes && (config.mailboxCreation !== "fixed" || freeFixed.length > 0);

	return (
		<Page
			title="Users"
			subtitle="Each user is a mailbox on your domain, with its own mail, labels, contacts and settings."
			actions={
				<Button variant="contained" startIcon={<PersonAddAltOutlinedIcon />} onClick={() => setAdding(true)} disabled={!canAdd}>
					Add user
				</Button>
			}
		>
			{isPending ? (
				<Loading />
			) : !mail ? (
				<Typography color="error">Mail isn't answering the console.</Typography>
			) : (
				<Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
					<Box sx={{ display: { xs: "none", md: "grid" }, gridTemplateColumns: "minmax(240px, 2fr) 1fr 1fr 1fr minmax(160px, 1.4fr)", px: 2.5, py: 1, bgcolor: "action.hover", fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
						<span>User</span>
						<span>Emails</span>
						<span>Storage</span>
						<span>Unread</span>
						<span>Status</span>
					</Box>
					{boxes.map((b) => (
						<Box
							key={b.id}
							role="link"
							tabIndex={0}
							onClick={() => navigate(`/users/${encodeURIComponent(b.id)}`)}
							onKeyDown={(e) => e.key === "Enter" && navigate(`/users/${encodeURIComponent(b.id)}`)}
							sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(240px, 2fr) 1fr 1fr 1fr minmax(160px, 1.4fr)" }, gap: { xs: 1, md: 0 }, alignItems: "center", px: 2.5, py: 1.5, borderTop: 1, borderColor: "divider", cursor: "pointer", "&:hover": { bgcolor: "action.hover" } }}
						>
							<Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
								<Avatar sx={{ bgcolor: colorFor(b.id), width: 36, height: 36 }}>{b.name.charAt(0).toUpperCase()}</Avatar>
								<Box sx={{ minWidth: 0 }}>
									<Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
										{b.name}
									</Typography>
									<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
										{b.id}
									</Typography>
								</Box>
							</Box>
							<Typography variant="body2">{b.storage.emails.toLocaleString()}</Typography>
							<Typography variant="body2">{formatBytes(b.storage.databaseBytes + b.storage.attachmentBytes)}</Typography>
							<Typography variant="body2">{b.inboxUnread}</Typography>
							<Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
								<Chip size="small" color="success" variant="outlined" label="Active" />
								{b.autoReply && <Chip size="small" label="Auto-reply on" />}
								{b.forwarding && <Chip size="small" label="Forwarding" />}
								{b.autoDraft && <Chip size="small" label="AI drafts" />}
								{b.members.length > 0 && <Chip size="small" variant="outlined" label={`${b.members.length} member${b.members.length === 1 ? "" : "s"}`} />}
							</Box>
						</Box>
					))}
				</Paper>
			)}
			<AddUserDialog open={adding} onClose={() => setAdding(false)} config={config ? { ...config, emailAddresses: freeFixed } : null} count={boxes.length} />
		</Page>
	);
}

function AddUserDialog({ open, onClose, config, count }: { open: boolean; onClose: () => void; config: MailConfig | null; count: number }) {
	const qc = useQueryClient();
	const domains = config?.domains ?? [];
	const fixed = config?.mailboxCreation === "fixed";
	const freeFixed = (config?.emailAddresses ?? []).filter((a) => a);
	const [local, setLocal] = useState("");
	const [domain, setDomain] = useState("");
	const [pick, setPick] = useState("");
	const [name, setName] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const dom = domain || domains[0] || "";
	const address = fixed ? pick || freeFixed[0] || "" : `${local.trim().toLowerCase()}@${dom}`;
	const full = config ? count >= config.maxMailboxes : false;
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError("");
					try {
						await api.createMailbox(address, name.trim() || address.split("@")[0]);
						await qc.invalidateQueries({ queryKey: ["overview"] });
						setLocal("");
						setName("");
						onClose();
					} catch (err) {
						// Mail's policy explains why (reserved name, limit, domain…).
						setError(err instanceof ApiError ? err.message : "Couldn't add the user");
					} finally {
						setBusy(false);
					}
				}}
			>
				<DialogTitle>Add a user</DialogTitle>
				<DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
					<TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
					{fixed ? (
						<TextField select label="Email address" value={address} onChange={(e) => setPick(e.target.value)} helperText="This deployment only allows the addresses in EMAIL_ADDRESSES (MAILBOX_CREATION is fixed)">
							{freeFixed.map((a) => (
								<MenuItem key={a} value={a}>
									{a}
								</MenuItem>
							))}
						</TextField>
					) : (
						<Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
							<TextField label="Username" value={local} onChange={(e) => setLocal(e.target.value.replace(/\s/g, ""))} required sx={{ flex: 1 }} slotProps={{ htmlInput: { autoCapitalize: "none", spellCheck: false, maxLength: 64 } }} />
							<Typography sx={{ mt: 2 }}>@</Typography>
							<TextField select label="Domain" value={dom} onChange={(e) => setDomain(e.target.value)} sx={{ minWidth: 180 }}>
								{domains.map((d) => (
									<MenuItem key={d} value={d}>
										{d}
									</MenuItem>
								))}
							</TextField>
						</Box>
					)}
					{config && (
						<Typography variant="caption" color="text.secondary">
							{count} of {config.maxMailboxes} mailboxes used (MAX_MAILBOXES).
							{config.reserved.length ? ` Reserved names: ${config.reserved.join(", ")}.` : ""} Letters, numbers, dots, dashes and underscores.
							{config.plusAddressing ? " Mail to name+anything@ arrives in name@." : ""}
						</Typography>
					)}
					{full && (
						<Typography variant="body2" color="error">
							The mailbox limit is reached. Raise MAX_MAILBOXES in Mail's wrangler.jsonc to add more.
						</Typography>
					)}
					{error && (
						<Typography variant="body2" color="error">
							{error}
						</Typography>
					)}
				</DialogContent>
				<DialogActions>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="contained" disabled={busy || full || (fixed ? !address : !local.trim())}>
						Add user
					</Button>
				</DialogActions>
			</form>
		</Dialog>
	);
}
