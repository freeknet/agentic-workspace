import AddToDriveIcon from "@mui/icons-material/AddToDrive";
import MailIcon from "@mui/icons-material/Mail";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { Card, Grid, Loading, Meter, Page } from "~/components/ui";
import { api, isError } from "~/lib/api";
import { formatBytes } from "~/lib/format";

export function meta() {
	return [{ title: "Storage – Admin console" }];
}

const TYPE_COLORS = ["#4285f4", "#ea4335", "#fbbc04", "#34a853", "#a142f4", "#24c1e0", "#fa7b17", "#5f6368"];

/** Where the space goes: Drive by file type, and each mailbox's database and attachments. */
export default function Storage() {
	const { data, isPending } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	if (isPending || !data) return <Page title="Storage">{<Loading />}</Page>;
	const mail = isError(data.mail) ? null : data.mail;
	const drive = isError(data.drive) ? null : data.drive;
	const types = [...(drive?.byMime ?? [])].sort((a, b) => b.bytes - a.bytes);
	return (
		<Page title="Storage" subtitle="Drive uses R2's free 10 GB. Each mailbox's database can hold up to 1 GB; attachments live in R2 beside it.">
			<Grid min={360}>
				{drive && (
					<Card title="Drive" icon={<AddToDriveIcon />} color="#1a73e8">
						<Meter label="Used" value={drive.bytes} max={drive.limit} detail={`${formatBytes(drive.bytes)} of ${formatBytes(drive.limit)}`} />
						{/* One bar split by file type, then the legend. */}
						<Box sx={{ display: "flex", height: 12, borderRadius: 6, overflow: "hidden", bgcolor: "action.hover" }} role="img" aria-label="Drive storage by file type">
							{types.map((t, i) => (
								<Box key={t.name} title={`${t.name}: ${formatBytes(t.bytes)}`} sx={{ width: `${drive.bytes ? (t.bytes / drive.bytes) * 100 : 0}%`, bgcolor: TYPE_COLORS[i % TYPE_COLORS.length] }} />
							))}
						</Box>
						{types.map((t, i) => (
							<Box key={t.name} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
								<Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: TYPE_COLORS[i % TYPE_COLORS.length] }} />
								<Typography variant="body2" sx={{ flex: 1 }}>
									{t.name}
								</Typography>
								<Typography variant="body2" color="text.secondary">
									{formatBytes(t.bytes)} · {t.files.toLocaleString()} file{t.files === 1 ? "" : "s"}
								</Typography>
							</Box>
						))}
						<Typography variant="body2" color="text.secondary">
							Trash: {formatBytes(drive.trashBytes)} (deleted for good after 30 days)
						</Typography>
					</Card>
				)}
				{mail?.mailboxes.map((b) => (
					<Card key={b.id} title={b.id} icon={<MailIcon />} color="#ea4335" to={`/users/${encodeURIComponent(b.id)}`}>
						<Meter label="Database" value={b.storage.databaseBytes} max={b.storage.databaseLimitBytes} detail={`${formatBytes(b.storage.databaseBytes)} of ${formatBytes(b.storage.databaseLimitBytes)}`} />
						<Typography variant="body2" color="text.secondary">
							{b.storage.emails.toLocaleString()} emails · {b.storage.attachments.toLocaleString()} attachments ({formatBytes(b.storage.attachmentBytes)})
						</Typography>
					</Card>
				))}
			</Grid>
		</Page>
	);
}
