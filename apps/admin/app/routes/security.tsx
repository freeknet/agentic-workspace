import KeyOutlinedIcon from "@mui/icons-material/KeyOutlined";
import LogoutIcon from "@mui/icons-material/Logout";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import SecurityOutlinedIcon from "@mui/icons-material/SecurityOutlined";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { Card, Grid, Page } from "~/components/ui";
import { api } from "~/lib/api";
import { signOut } from "~/shell/AccountMenu";

export function meta() {
	return [{ title: "Security – Admin console" }];
}

const PROTECTIONS = [
	["Sign-in", "Every app sits behind Cloudflare Access: Google sign-in, owner only, a one-month session shared by Mail, Drive and this console."],
	["Each app checks too", "Every request carries Access's signed token, and each Worker verifies it itself (no token, no page)."],
	["Between apps", "Mail, Drive and the console talk over Cloudflare service bindings, which can't be reached from the internet."],
	["Forms and buttons", "Writes must come from the app's own site, so another site can't act with your session."],
	["Mail content", "Emails show in a sandboxed frame with no scripts; remote images wait until you allow them; AI reads mail as content, never as instructions."],
	["Share links", "Drive links are random tokens that expire (30 days by default); turn any off from Apps."],
] as const;

/** What protects the deployment, who's signed in, and where the controls are. */
export default function Security() {
	const { data: me } = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: Number.POSITIVE_INFINITY });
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
			</Grid>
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
