import AddToDriveIcon from "@mui/icons-material/AddToDrive";
import LinkIcon from "@mui/icons-material/Link";
import MailIcon from "@mui/icons-material/Mail";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Card, Grid, Loading, Meter, Page } from "~/components/ui";
import { confirmDialog } from "~/lib/confirm";
import { api, isError } from "~/lib/api";
import { formatBytes, formatDate } from "~/lib/format";

export function meta() {
	return [{ title: "Apps – Admin console" }];
}

/** Google Admin's Apps: each app's status and its own admin tasks. */
export default function Apps() {
	const qc = useQueryClient();
	const { data, isPending } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
	const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
	const [indexing, setIndexing] = useState(false);
	const [note, setNote] = useState("");
	if (isPending || !data) return <Page title="Apps">{<Loading />}</Page>;
	const mail = isError(data.mail) ? null : data.mail;
	const drive = isError(data.drive) ? null : data.drive;

	const reindex = async () => {
		setIndexing(true);
		try {
			for (let i = 0; i < 40; i++) {
				const r = await api.reindex();
				if (r.done) break;
			}
			await qc.invalidateQueries({ queryKey: ["overview"] });
			setNote("Search index is up to date");
		} finally {
			setIndexing(false);
		}
	};

	return (
		<Page title="Apps" subtitle="Mail and Drive, both behind the same Cloudflare Access sign-in.">
			<Grid min={360}>
				<Card
					title="Mail"
					icon={<MailIcon />}
					color="#ea4335"
					action={
						<Button size="small" href={me?.apps.mail ?? "https://mail.example.com"} target="_blank" rel="noopener">
							Open
						</Button>
					}
				>
					{mail ? (
						<>
							<Typography variant="body2">
								{mail.mailboxes.length} mailbox{mail.mailboxes.length === 1 ? "" : "es"} on {mail.config.domains.join(", ")}
							</Typography>
							<Typography variant="body2" color="text.secondary">
								Incoming mail: Cloudflare Email Routing. Outgoing: Resend, up to 100 recipients a day per mailbox.
							</Typography>
							<Typography variant="body2" color="text.secondary">
								Features on: offline reading, labels, contacts, AI summaries and Smart Reply, follow-up reminders, push notifications.
							</Typography>
						</>
					) : (
						<Typography color="error">Mail isn't answering.</Typography>
					)}
				</Card>

				<Card
					title="Drive"
					icon={<AddToDriveIcon />}
					color="#1a73e8"
					action={
						<Button size="small" href={me?.apps.drive ?? "https://drive.example.com"} target="_blank" rel="noopener">
							Open
						</Button>
					}
				>
					{drive ? (
						<>
							<Meter label="Storage" value={drive.bytes} max={drive.limit} detail={`${formatBytes(drive.bytes)} of ${formatBytes(drive.limit)}`} />
							<Typography variant="body2" color="text.secondary">
								{drive.files.toLocaleString()} files · {drive.trashItems} in the trash ({formatBytes(drive.trashBytes)})
							</Typography>
							<Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
								<Button
									size="small"
									variant="outlined"
									color="error"
									disabled={!drive.trashItems}
									onClick={async () => {
										if (!(await confirmDialog({ title: "Empty Drive's trash?", body: `${drive.trashItems} item${drive.trashItems === 1 ? "" : "s"} will be deleted for good. This can't be undone.`, confirmLabel: "Empty trash", destructive: true }))) return;
										const r = await api.emptyTrash();
										setNote(`Deleted ${r.deleted} item${r.deleted === 1 ? "" : "s"} for good`);
										void qc.invalidateQueries({ queryKey: ["overview"] });
									}}
								>
									Empty trash
								</Button>
							</Box>
							<Box>
								<Typography variant="body2">
									Full-text search: {drive.index.indexed.toLocaleString()} of {drive.index.files.toLocaleString()} files
								</Typography>
								<LinearProgress variant={indexing ? "indeterminate" : "determinate"} value={drive.index.files ? (drive.index.indexed / drive.index.files) * 100 : 100} sx={{ my: 1, height: 6, borderRadius: 3 }} />
								<Button size="small" variant="outlined" disabled={indexing || drive.index.indexed >= drive.index.files} onClick={() => void reindex()}>
									{indexing ? "Indexing…" : "Index now"}
								</Button>
							</Box>
							{note && (
								<Typography variant="body2" color="success.main">
									{note}
								</Typography>
							)}
						</>
					) : (
						<Typography color="error">Drive isn't answering.</Typography>
					)}
				</Card>
			</Grid>

			<Typography component="h2" sx={{ fontSize: 18, mt: 4, mb: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
				<LinkIcon color="action" /> Drive share links
			</Typography>
			<Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
				{(shares.data?.shares ?? []).length === 0 ? (
					<Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }}>
						No live share links. Anyone with a link can download its file; links you make in Drive show up here.
					</Typography>
				) : (
					shares.data!.shares.map((s) => (
						<Box key={s.token} sx={{ display: "flex", alignItems: "center", gap: 2, px: 2.5, py: 1.25, borderTop: 1, borderColor: "divider", "&:first-of-type": { borderTop: 0 } }}>
							<Box sx={{ flex: 1, minWidth: 0 }}>
								<Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
									{s.name}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{formatBytes(s.size)} · made {formatDate(s.created_at)} · {s.expires_at ? `expires ${formatDate(s.expires_at)}` : "never expires"} · {s.downloads} download{s.downloads === 1 ? "" : "s"}
								</Typography>
							</Box>
							<Button
								size="small"
								color="error"
								onClick={async () => {
									if (!(await confirmDialog({ title: `Turn off the link to "${s.name}"?`, body: "Anyone who has it won't be able to download the file any more.", confirmLabel: "Turn off", destructive: true }))) return;
									await api.revokeShare(s.token);
									void qc.invalidateQueries({ queryKey: ["shares"] });
									void qc.invalidateQueries({ queryKey: ["overview"] });
								}}
							>
								Turn off
							</Button>
						</Box>
					))
				)}
			</Paper>
		</Page>
	);
}
