import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DevicesOutlinedIcon from "@mui/icons-material/DevicesOutlined";
import LockPersonOutlinedIcon from "@mui/icons-material/LockPersonOutlined";
import Chip from "@mui/material/Chip";
import MailOutlineIcon from "@mui/icons-material/MailOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router";
import { Card, DailyBars, Grid, Loading, Meter, Page, Stat } from "~/components/ui";
import { api, ApiError, isError } from "~/lib/api";
import { formatBytes, formatDate } from "~/lib/format";
import type { MailboxSettings } from "@agentic/contracts/admin";

export function meta() {
	return [{ title: "User – Admin console" }];
}

/** "2026-11-29T09:00" ⇄ ISO, for the auto-reply dates. */
const toLocal = (iso?: string) => {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const toIso = (local: string) => (local ? new Date(local).toISOString() : "");

/** One user: their numbers, mail settings (as the admin sees them), devices, AI use, and deletion. */
export default function User() {
	const { id = "" } = useParams<{ id: string }>();
	const navigate = useNavigate();
	const qc = useQueryClient();
	const { data, isPending, error } = useQuery({ queryKey: ["mailbox", id], queryFn: () => api.mailbox(id) });
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
	const { data: ov } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	const overview = ov && !isError(ov.mail) ? ov.mail.config : null;
	const [form, setForm] = useState<MailboxSettings | null>(null);
	const [saved, setSaved] = useState("");
	const [saveError, setSaveError] = useState("");
	const [deleting, setDeleting] = useState(false);

	// Fill the form once per user, so a refresh doesn't overwrite typing.
	const [filledFor, setFilledFor] = useState("");
	useEffect(() => {
		if (data && filledFor !== data.id) {
			setForm(data.settings);
			setFilledFor(data.id);
		}
	}, [data, filledFor]);

	if (isPending || !form) return <Page title={id}>{error ? <Typography color="error">{(error as Error).message}</Typography> : <Loading />}</Page>;
	if (!data) return null;
	const set = (patch: Partial<MailboxSettings>) => {
		setSaved("");
		setForm((f) => ({ ...f, ...patch }));
	};
	const save = async () => {
		setSaveError("");
		try {
			await api.saveSettings(id, form);
			setSaved("Saved");
			void qc.invalidateQueries({ queryKey: ["overview"] });
		} catch (e) {
			setSaveError(e instanceof ApiError ? e.message : "Couldn't save");
		}
	};
	const fwd = form.forwarding ?? { enabled: false, email: "" };
	const ar = form.autoReply ?? { enabled: false, subject: "", message: "" };
	const sig = form.signature ?? { enabled: false, text: "" };
	const agent = form.agent ?? { autoDraft: false, model: "@cf/zai-org/glm-4.7-flash" };
	const name = form.fromName || id.split("@")[0];

	return (
		<Page
			title={name}
			subtitle={id}
			actions={
				<Box sx={{ display: "flex", gap: 1 }}>
					<IconButton aria-label="Back to users" component={RouterLink} to="/users">
						<ArrowBackIcon />
					</IconButton>
					<Button variant="outlined" endIcon={<OpenInNewIcon />} href={me?.apps.mail ?? "https://mail.example.com"} target="_blank" rel="noopener">
						Open Mail
					</Button>
				</Box>
			}
		>
			<Box sx={{ display: "flex", alignItems: "center", gap: 2, mb: 3 }}>
				<Avatar sx={{ width: 56, height: 56, fontSize: 24, bgcolor: "#1a73e8" }}>{name.charAt(0).toUpperCase()}</Avatar>
				<Box sx={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
					<Stat value={data.storage.emails.toLocaleString()} label="emails" />
					<Stat value={data.folders.find((f) => f.id === "inbox")?.unreadCount ?? 0} label="unread in inbox" />
					<Stat value={data.devices.length} label="devices" />
				</Box>
			</Box>

			<Grid min={340}>
				<Card title="Mail settings" icon={<MailOutlineIcon />} color="#ea4335">
					<TextField label="Display name" size="small" value={form.fromName ?? ""} onChange={(e) => set({ fromName: e.target.value })} />
					<FormControlLabel control={<Switch checked={fwd.enabled} onChange={(e) => set({ forwarding: { ...fwd, enabled: e.target.checked } })} />} label="Forward a copy of incoming mail" />
					{fwd.enabled && <TextField label="Forward to" size="small" type="email" value={fwd.email} onChange={(e) => set({ forwarding: { ...fwd, email: e.target.value } })} />}
					<FormControlLabel control={<Switch checked={ar.enabled} onChange={(e) => set({ autoReply: { ...ar, enabled: e.target.checked } })} />} label="Vacation responder" />
					{ar.enabled && (
						<>
							<TextField label="Subject" size="small" value={ar.subject} onChange={(e) => set({ autoReply: { ...ar, subject: e.target.value } })} />
							<TextField label="Message" size="small" multiline minRows={3} value={ar.message} onChange={(e) => set({ autoReply: { ...ar, message: e.target.value } })} />
							<Box sx={{ display: "flex", gap: 1 }}>
								<TextField label="Starts" type="datetime-local" size="small" fullWidth value={toLocal(ar.startsAt)} onChange={(e) => set({ autoReply: { ...ar, startsAt: toIso(e.target.value) } })} slotProps={{ inputLabel: { shrink: true } }} />
								<TextField label="Ends" type="datetime-local" size="small" fullWidth value={toLocal(ar.endsAt)} onChange={(e) => set({ autoReply: { ...ar, endsAt: toIso(e.target.value) } })} slotProps={{ inputLabel: { shrink: true } }} />
							</Box>
						</>
					)}
					<FormControlLabel control={<Switch checked={sig.enabled} onChange={(e) => set({ signature: { ...sig, enabled: e.target.checked } })} />} label="Signature" />
					{sig.enabled && <TextField label="Signature" size="small" multiline minRows={2} value={sig.text} onChange={(e) => set({ signature: { ...sig, text: e.target.value, html: undefined } })} />}
					<FormControlLabel control={<Switch checked={agent.autoDraft} onChange={(e) => set({ agent: { ...agent, autoDraft: e.target.checked } })} />} label="AI drafts a reply to every incoming email" />
					<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
						<Button variant="contained" onClick={() => void save()}>
							Save
						</Button>
						<Typography variant="body2" color={saveError ? "error" : "success.main"}>
							{saveError || saved}
						</Typography>
					</Box>
				</Card>

				<Card title="Storage and sending" icon={<StorageOutlinedIcon />} color="#fbbc04">
					<Meter label="Mail database" value={data.storage.databaseBytes} max={data.storage.databaseLimitBytes} detail={`${formatBytes(data.storage.databaseBytes)} of ${formatBytes(data.storage.databaseLimitBytes)}`} />
					<Typography variant="body2" color="text.secondary">
						{data.storage.attachments.toLocaleString()} attachments, {formatBytes(data.storage.attachmentBytes)}
					</Typography>
					<Meter label="Recipients today" value={data.sending.used} max={data.sending.limit} detail={`${data.sending.used} of ${data.sending.limit}`} />
					{data.sending.pausedUntil && data.sending.pausedUntil > Date.now() && (
						<Typography variant="body2" color="error">
							Sending is paused until {new Date(data.sending.pausedUntil).toLocaleString()}.
						</Typography>
					)}
				</Card>

				<Card title="AI use" icon={<AutoAwesomeIcon />} color="#a142f4">
					<Meter label="Today (Neurons)" value={data.ai.neurons} max={data.ai.limit} detail={`${Math.round(data.ai.neurons).toLocaleString()} of ${data.ai.limit.toLocaleString()}`} />
					<DailyBars data={data.aiHistory.map((d) => ({ day: d.day, value: d.neurons }))} unit="Neurons" />
					{data.ai.models.map((m) => (
						<Typography key={m.model} variant="caption" color="text.secondary">
							{m.model.split("/").pop()}: {m.calls} calls, {Math.round(m.neurons).toLocaleString()} Neurons today
						</Typography>
					))}
				</Card>

				<MembersCard id={id} members={data.members} requireMembers={!!overview?.requireMembers} />

				<Card title="Notification devices" icon={<DevicesOutlinedIcon />} color="#1a73e8">
					{data.devices.length === 0 ? (
						<Typography variant="body2" color="text.secondary">
							No device gets new-mail notifications.
						</Typography>
					) : (
						data.devices.map((d) => (
							<Box key={d.endpoint} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
								<Box sx={{ flex: 1, minWidth: 0 }}>
									<Typography variant="body2" noWrap>
										{d.service.includes("apple") ? "Safari / iPhone" : d.service.includes("google") ? "Chrome / Android" : d.service.includes("mozilla") ? "Firefox" : d.service.includes("windows") ? "Edge / Windows" : d.service}
									</Typography>
									<Typography variant="caption" color="text.secondary">
										Since {formatDate(d.created_at)}
									</Typography>
								</Box>
								<Button
									size="small"
									color="error"
									onClick={async () => {
										await api.removeDevice(id, d.endpoint);
										void qc.invalidateQueries({ queryKey: ["mailbox", id] });
									}}
								>
									Remove
								</Button>
							</Box>
						))
					)}
				</Card>

				<Card title="Delete user" icon={<DeleteForeverOutlinedIcon />} color="#d93025">
					<Typography variant="body2" color="text.secondary">
						Deletes the mailbox for good: every email, attachment, label, contact and setting. It can't be undone.
					</Typography>
					<Box>
						<Button color="error" variant="outlined" onClick={() => setDeleting(true)}>
							Delete {id}
						</Button>
					</Box>
				</Card>
			</Grid>
			<DeleteDialog
				open={deleting}
				id={id}
				onClose={() => setDeleting(false)}
				onDeleted={() => {
					void qc.invalidateQueries({ queryKey: ["overview"] });
					navigate("/users");
				}}
			/>
		</Page>
	);
}

/**
 * Who may open this mailbox in Mail: Access sign-in emails. With none, anyone
 * your Access policy lets in can (unless REQUIRE_MAILBOX_MEMBERS is on).
 * People also need the Access policy to let them sign in at all.
 */
function MembersCard({ id, members, requireMembers }: { id: string; members: string[]; requireMembers: boolean }) {
	const qc = useQueryClient();
	const [list, setList] = useState(members);
	const [adding, setAdding] = useState("");
	const [msg, setMsg] = useState("");
	const [err, setErr] = useState("");
	const dirty = list.join(",") !== members.join(",");
	const add = () => {
		const e = adding.trim().toLowerCase();
		if (!e) return;
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return setErr("Not an email address");
		setErr("");
		if (!list.includes(e)) setList([...list, e]);
		setAdding("");
	};
	return (
		<Card title="Who can open this mailbox" icon={<LockPersonOutlinedIcon />} color="#188038">
			<Typography variant="body2" color="text.secondary">
				{list.length
					? "Only these Cloudflare Access sign-ins can open it in Mail."
					: requireMembers
						? "No one can open it yet (REQUIRE_MAILBOX_MEMBERS is on). Add the people who should."
						: "Anyone your Access policy lets in can open it. Add people to limit it to them."}
			</Typography>
			<Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
				{list.map((m) => (
					<Chip key={m} label={m} onDelete={() => setList(list.filter((x) => x !== m))} />
				))}
			</Box>
			<Box sx={{ display: "flex", gap: 1 }}>
				<TextField size="small" fullWidth placeholder="person@example.com" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} error={!!err} helperText={err || "Their Access sign-in email"} />
				<Button onClick={add}>Add</Button>
			</Box>
			<Typography variant="caption" color="text.secondary">
				They also need to be allowed by Mail's Access policy in Cloudflare Zero Trust.
			</Typography>
			<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
				<Button
					variant="contained"
					disabled={!dirty}
					onClick={async () => {
						setMsg("");
						try {
							const r = await api.setMembers(id, list);
							setList(r.members);
							setMsg("Saved");
							void qc.invalidateQueries({ queryKey: ["mailbox", id] });
							void qc.invalidateQueries({ queryKey: ["overview"] });
						} catch (e) {
							setErr(e instanceof ApiError ? e.message : "Couldn't save");
						}
					}}
				>
					Save
				</Button>
				<Typography variant="body2" color="success.main">
					{msg}
				</Typography>
			</Box>
		</Card>
	);
}

/** Type the address to confirm, as Google Admin asks for destructive steps. */
function DeleteDialog({ open, id, onClose, onDeleted }: { open: boolean; id: string; onClose: () => void; onDeleted: () => void }) {
	const [typed, setTyped] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	return (
		<Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
			<DialogTitle>Delete {id}?</DialogTitle>
			<DialogContent sx={{ display: "grid", gap: 2 }}>
				<Typography variant="body2">All of this mailbox's mail and settings will be deleted for good. Type the address to confirm.</Typography>
				<TextField size="small" placeholder={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
				{error && (
					<Typography variant="body2" color="error">
						{error}
					</Typography>
				)}
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose}>Cancel</Button>
				<Button
					color="error"
					variant="contained"
					disabled={busy || typed.trim().toLowerCase() !== id.toLowerCase()}
					onClick={async () => {
						setBusy(true);
						try {
							await api.deleteMailbox(id, typed);
							onDeleted();
						} catch (e) {
							setError(e instanceof ApiError ? e.message : "Couldn't delete");
						} finally {
							setBusy(false);
						}
					}}
				>
					Delete for good
				</Button>
			</DialogActions>
		</Dialog>
	);
}
