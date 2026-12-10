import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import LogoutIcon from "@mui/icons-material/Logout";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { Card, Grid, Loading, Page } from "~/components/ui";
import { api, isError } from "~/lib/api";
import { signOut } from "@agentic/shell/AccountMenu";

export function meta() {
	return [{ title: "Security – Admin console" }];
}

const PROTECTIONS = [
	["Sign-in", "Every app sits behind Cloudflare Access: Google sign-in, a one-month session shared by Mail, Drive and this console."],
	["Each app checks too", "Every request carries Access's signed token, and each Worker verifies it itself (no token, no page)."],
	["Between apps", "Mail, Drive and the console talk over Cloudflare service bindings, which can't be reached from the internet."],
	["Forms and buttons", "Writes must come from the app's own site, so another site can't act with your session."],
	["Mail content", "Emails show in a sandboxed frame with no scripts; remote images wait until you allow them; AI reads mail as content, never as instructions."],
	["Mailboxes", "Each can be limited to named Access sign-ins (Users → a user → Who can open). Mail only accepts addresses its rules allow, and refuses the rest."],
	["Audit log", "Adding, changing and deleting users is recorded with who did it."],
	["Share links", "Drive links are random tokens that expire (30 days by default); turn any off from Apps."],
] as const;

const ACTIONS: Record<string, string> = {
	"mailbox.create": "Added user",
	"mailbox.delete": "Deleted user",
	"mailbox.settings": "Changed settings of",
	"mailbox.members": "Changed who can open",
	"device.remove": "Removed a device from",
};

/** What protects the deployment, who's signed in, and where the controls are. */
export default function Security() {
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
	const { data: ov } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	const { data: log, isPending: logPending } = useQuery({ queryKey: ["audit"], queryFn: api.audit });
	const cfg = ov && !isError(ov.mail) ? ov.mail.config : null;
	const count = ov && !isError(ov.mail) ? ov.mail.mailboxes.length : 0;
	return (
		<Page title="Security" subtitle="How Mail, Drive and this console are protected.">
			<Grid min={340}>
				<Card title="You" icon={<KeyOutlinedIcon />} color="#5f6368">
					<Typography variant="body1">{me?.name ?? "Signed in"}</Typography>
					<Typography variant="body2" color="text.secondary">
						{me?.email}
					</Typography>
					<Typography variant="body2" color="text.secondary">
						Access team: {me?.teamDomain?.replace(/^https:\/\//, "") ?? "…"}
					</Typography>
					<Box>
						<Button startIcon={<LogoutIcon />} color="error" variant="outlined" onClick={() => void signOut(window.location.origin + "/")}>
							Sign out of every app
						</Button>
					</Box>
				</Card>
				<Card title="Access policies" icon={<ShieldOutlinedIcon />} color="#1a73e8">
					<Typography variant="body2">Who may sign in, sign-in methods and sessions are set in Cloudflare Zero Trust.</Typography>
					<Box>
						<Button endIcon={<OpenInNewIcon />} href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener">
							Open Zero Trust
						</Button>
					</Box>
				</Card>
				<Card title="Mailbox rules" icon={<MarkEmailReadOutlinedIcon />} color="#188038">
					{cfg ? (
						<Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 0.5, fontSize: 14 }}>
							{(
								[
									["Domains", cfg.domains.join(", ")],
									["New mailboxes", { fixed: "Only the listed addresses", admin: "Added from this console", open: "Anyone signed in to Mail" }[cfg.mailboxCreation]],
									["Listed addresses", cfg.emailAddresses.join(", ") || "None"],
									["Limit", `${count} of ${cfg.maxMailboxes} used`],
									["Reserved names", cfg.reserved.join(", ") || "None"],
									["Plus addressing", cfg.plusAddressing ? "On" : "Off"],
									["Members required", cfg.requireMembers ? "Yes: a mailbox with no members opens for no one" : "No (REQUIRE_MAILBOX_MEMBERS is \"false\"): a mailbox with no members opens for anyone Access lets in"],
								] as const
							).map(([k, v]) => (
								<Box key={k} sx={{ display: "contents" }}>
									<Typography component="dt" variant="body2" color="text.secondary">
										{k}
									</Typography>
									<Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: "anywhere" }}>
										{v}
									</Typography>
								</Box>
							))}
						</Box>
					) : (
						<Typography variant="body2" color="text.secondary">
							Mail isn't answering.
						</Typography>
					)}
					<Typography variant="caption" color="text.secondary">
						Set in Mail's wrangler.jsonc (MAILBOX_CREATION, EMAIL_ADDRESSES, MAX_MAILBOXES, RESERVED_ADDRESSES, PLUS_ADDRESSING, REQUIRE_MAILBOX_MEMBERS) and applied on deploy.
					</Typography>
				</Card>
			</Grid>
			<Typography component="h2" sx={{ fontSize: 18, mt: 4, mb: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
				<HistoryOutlinedIcon color="action" /> Audit log
			</Typography>
			{logPending ? (
				<Loading />
			) : !log?.entries.length ? (
				<Typography variant="body2" color="text.secondary">
					No admin actions yet. Adding, changing and deleting users shows here.
				</Typography>
			) : (
				<Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
					{log.entries.map((e, i) => (
						<Box key={`${e.at}-${i}`} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "170px 1fr 1.4fr" }, gap: { xs: 0.25, md: 2 }, px: 2.5, py: 1.25, borderTop: i ? 1 : 0, borderColor: "divider" }}>
							<Typography variant="body2" color="text.secondary">
								{new Date(e.at).toLocaleString()}
							</Typography>
							<Typography variant="body2" noWrap title={e.actor}>
								{e.actor}
							</Typography>
							<Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
								{ACTIONS[e.action] ?? e.action} <b>{e.target}</b>
								{e.detail ? ` (${e.detail})` : ""}
							</Typography>
						</Box>
					))}
				</Paper>
			)}
			<Typography component="h2" sx={{ fontSize: 18, mt: 4, mb: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
				<SecurityOutlinedIcon color="action" /> Protections in place
			</Typography>
			<Box component="dl" sx={{ m: 0, display: "grid", gap: 1.5 }}>
				{PROTECTIONS.map(([title, body]) => (
					<Box key={title}>
						<Typography component="dt" variant="body2" sx={{ fontWeight: 600 }}>
							{title}
						</Typography>
						<Typography component="dd" variant="body2" color="text.secondary" sx={{ m: 0 }}>
							{body}
						</Typography>
					</Box>
				))}
			</Box>
		</Page>
	);
}
