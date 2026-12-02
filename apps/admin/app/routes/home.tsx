import AppsOutlinedIcon from "@mui/icons-material/AppsOutlined";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";
import LanguageIcon from "@mui/icons-material/Language";
import PeopleOutlineIcon from "@mui/icons-material/PeopleOutlined";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import StorageOutlinedIcon from "@mui/icons-material/StorageOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { Link as RouterLink } from "react-router";
import { Card, Grid, Loading, Meter, Page, Stat } from "~/components/ui";
import { api, isError } from "~/lib/api";
import { formatBytes, pct } from "~/lib/format";

export function meta() {
	return [{ title: "Admin console" }];
}

/**
 * Google Admin's home: the deployment at a glance (users, storage, today's
 * AI and sending, apps, domains, security) and anything that needs a look.
 */
export default function Home() {
	const { data, isPending } = useQuery({ queryKey: ["overview"], queryFn: api.overview, refetchInterval: 60_000 });
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
	if (isPending || !data) return <Page title="Admin console" subtitle={me?.domain ? `Mail and Drive for ${me.domain}` : "Mail and Drive"}>{<Loading />}</Page>;
	const mail = isError(data.mail) ? null : data.mail;
	const drive = isError(data.drive) ? null : data.drive;
	const boxes = mail?.mailboxes ?? [];
	const mailBytes = boxes.reduce((n, b) => n + b.storage.databaseBytes + b.storage.attachmentBytes, 0);
	const neurons = boxes.reduce((n, b) => n + b.ai.neurons, 0);
	const aiLimit = boxes[0]?.ai.limit ?? 10_000;

	// Things that need attention, most urgent first.
	const alerts: Array<{ severity: "error" | "warning" | "info"; text: string; to?: string }> = [];
	if (!mail) alerts.push({ severity: "error", text: "Mail isn't answering the console." });
	if (!drive) alerts.push({ severity: "error", text: "Drive isn't answering the console." });
	for (const b of boxes) {
		if (b.sending.pausedUntil && b.sending.pausedUntil > Date.now()) alerts.push({ severity: "error", text: `Sending from ${b.id} is paused until ${new Date(b.sending.pausedUntil).toLocaleString()}.`, to: `/users/${encodeURIComponent(b.id)}` });
		if (pct(b.sending.used, b.sending.limit) >= 80) alerts.push({ severity: "warning", text: `${b.id} has used ${b.sending.used} of today's ${b.sending.limit} recipients.`, to: "/usage" });
		if (b.spamUnread > 0) alerts.push({ severity: "info", text: `${b.spamUnread} unread in ${b.id}'s spam. Worth a look for missed mail.` });
	}
	if (pct(neurons, aiLimit) >= 75) alerts.push({ severity: "warning", text: `Today's AI use is at ${pct(neurons, aiLimit)}% of the free allowance.`, to: "/usage" });
	if (drive && pct(drive.bytes, drive.limit) >= 80) alerts.push({ severity: "warning", text: `Drive is ${pct(drive.bytes, drive.limit)}% full.`, to: "/storage" });
	if (drive && drive.index.indexed < drive.index.files) alerts.push({ severity: "info", text: `Drive search covers ${drive.index.indexed} of ${drive.index.files} files.`, to: "/apps" });

	return (
		<Page title={`Welcome${me?.name ? `, ${me.name.split(" ")[0]}` : ""}`} subtitle={me?.domain ? `Mail and Drive for ${me.domain}` : "Mail and Drive"}>
			{alerts.length > 0 && (
				<Stack spacing={1} sx={{ mb: 3 }}>
					{alerts.map((a) => (
						<Alert
							key={a.text}
							severity={a.severity}
							icon={a.severity === "error" ? <ErrorOutlineIcon /> : a.severity === "warning" ? <WarningAmberIcon /> : undefined}
							action={
								a.to ? (
									<Button color="inherit" size="small" component={RouterLink} to={a.to}>
										Review
									</Button>
								) : undefined
							}
							sx={{ borderRadius: 2 }}
						>
							{a.text}
						</Alert>
					))}
				</Stack>
			)}
			<Grid>
				<Card title="Users" icon={<PeopleOutlineIcon />} color="#34a853" to="/users">
					<Box sx={{ display: "flex", gap: 4 }}>
						<Stat value={boxes.length} label={boxes.length === 1 ? "mailbox" : "mailboxes"} />
						<Stat value={boxes.reduce((n, b) => n + b.inboxUnread, 0)} label="unread in inboxes" />
						<Stat value={boxes.reduce((n, b) => n + b.devices, 0)} label="devices notified" />
					</Box>
					<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
						{boxes.map((b) => (
							<Chip key={b.id} label={b.id} size="small" component={RouterLink} to={`/users/${encodeURIComponent(b.id)}`} clickable />
						))}
					</Stack>
				</Card>
				<Card title="Storage" icon={<StorageOutlinedIcon />} color="#fbbc04" to="/storage">
					{drive && <Meter label="Drive" value={drive.bytes} max={drive.limit} detail={`${formatBytes(drive.bytes)} of ${formatBytes(drive.limit)}`} />}
					<Meter label="Mail" value={mailBytes} max={boxes.length * 1024 ** 3 || 1} detail={`${formatBytes(mailBytes)} · ${boxes.reduce((n, b) => n + b.storage.emails, 0).toLocaleString()} emails`} />
				</Card>
				<Card title="AI & sending today" icon={<AutoAwesomeIcon />} color="#a142f4" to="/usage">
					<Meter label="AI (Workers AI Neurons)" value={neurons} max={aiLimit} detail={`${Math.round(neurons).toLocaleString()} of ${aiLimit.toLocaleString()}`} />
					{boxes.map((b) => (
						<Meter key={b.id} label={`Recipients from ${b.id.split("@")[0]}`} value={b.sending.used} max={b.sending.limit} detail={`${b.sending.used} of ${b.sending.limit}`} />
					))}
				</Card>
				<Card title="Apps" icon={<AppsOutlinedIcon />} color="#ea4335" to="/apps">
					<Stack spacing={1}>
						<AppRow name="Mail" ok={!!mail} detail={mail ? `${boxes.length} mailbox${boxes.length === 1 ? "" : "es"}` : "Not answering"} href={me?.apps.mail} />
						<AppRow name="Drive" ok={!!drive} detail={drive ? `${drive.files.toLocaleString()} files · ${drive.shares} share link${drive.shares === 1 ? "" : "s"}` : "Not answering"} href={me?.apps.drive} />
					</Stack>
				</Card>
				<Card title="Domains" icon={<LanguageIcon />} color="#24c1e0">
					{(mail?.config.domains ?? []).map((d) => (
						<Box key={d}>
							<Typography variant="body1">{d}</Typography>
							<Typography variant="caption" color="text.secondary">
								Addresses: {(mail?.config.emailAddresses ?? []).filter((a) => a.endsWith(`@${d}`)).join(", ") || "any"}
							</Typography>
						</Box>
					))}
				</Card>
				<Card title="Security" icon={<SecurityOutlinedIcon />} color="#5f6368" to="/security">
					<Typography variant="body2">Every app sits behind Cloudflare Access with Google sign-in.</Typography>
					<Typography variant="body2" color="text.secondary">
						Signed in as {me?.email ?? "…"}
					</Typography>
				</Card>
			</Grid>
		</Page>
	);
}

function AppRow({ name, ok, detail, href }: { name: string; ok: boolean; detail: string; href?: string }) {
	return (
		<Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
			<Box aria-hidden sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: ok ? "success.main" : "error.main", flexShrink: 0 }} />
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography variant="body2" sx={{ fontWeight: 500 }}>
					{name}
				</Typography>
				<Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
					{detail}
				</Typography>
			</Box>
			{href && (
				<Button size="small" href={href} target="_blank" rel="noopener">
					Open
				</Button>
			)}
		</Box>
	);
}
