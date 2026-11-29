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
	const free = (mail?.config.emailAddresses ?? []).filter((a) => !boxes.some((b) => b.id.toLowerCase() === a.toLowerCase()));

	return (
		<Page
			title="Users"
			subtitle="Each user is a mailbox on your domain, with its own mail, labels, contacts and settings."
			actions={
				<Button variant="contained" startIcon={<PersonAddAltOutlinedIcon />} onClick={() => setAdding(true)} disabled={!free.length && !!mail?.config.emailAddresses.length}>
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
							</Box>
						</Box>
					))}
				</Paper>
			)}
			<AddUserDialog open={adding} onClose={() => setAdding(false)} addresses={free} domains={mail?.config.domains ?? []} />
		</Page>
	);
}

function AddUserDialog({ open, onClose, addresses, domains }: { open: boolean; onClose: () => void; addresses: string[]; domains: string[] }) {
	const qc = useQueryClient();
	const [address, setAddress] = useState("");
	const [name, setName] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const restricted = addresses.length > 0;
	const value = address || (restricted ? addresses[0] : "");
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					setBusy(true);
					setError("");
					try {
						await api.createMailbox(value, name.trim() || value.split("@")[0]);
						await qc.invalidateQueries({ queryKey: ["overview"] });
						onClose();
					} catch (err) {
						setError(err instanceof ApiError ? err.message : "Couldn't add the user");
					} finally {
						setBusy(false);
					}
				}}
			>
				<DialogTitle>Add a user</DialogTitle>
				<DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
					<TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
					{restricted ? (
						<TextField select label="Email address" value={value} onChange={(e) => setAddress(e.target.value)} helperText="Addresses this deployment is set up for (EMAIL_ADDRESSES)">
							{addresses.map((a) => (
								<MenuItem key={a} value={a}>
									{a}
								</MenuItem>
							))}
						</TextField>
					) : (
						<TextField label="Email address" type="email" required value={address} onChange={(e) => setAddress(e.target.value)} helperText={domains.length ? `On ${domains.join(" or ")}` : undefined} />
					)}
					{error && (
						<Typography variant="body2" color="error">
							{error}
						</Typography>
					)}
				</DialogContent>
				<DialogActions>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="contained" disabled={busy || !value}>
						Add user
					</Button>
				</DialogActions>
			</form>
		</Dialog>
	);
}
