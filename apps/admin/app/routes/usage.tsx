import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import SendOutlinedIcon from "@mui/icons-material/SendOutlined";
import Typography from "@mui/material/Typography";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Card, DailyBars, Grid, Loading, Meter, Page } from "~/components/ui";
import { api, isError } from "~/lib/api";

export function meta() {
	return [{ title: "AI & sending – Admin console" }];
}

/** Today's limits and the last two weeks: Workers AI Neurons and Resend recipients. */
export default function Usage() {
	const { data, isPending } = useQuery({ queryKey: ["overview"], queryFn: api.overview });
	const mail = data && !isError(data.mail) ? data.mail : null;
	const details = useQueries({ queries: (mail?.mailboxes ?? []).map((b) => ({ queryKey: ["mailbox", b.id], queryFn: () => api.mailbox(b.id) })) });
	if (isPending || !data) return <Page title="AI & sending">{<Loading />}</Page>;
	if (!mail) return <Page title="AI & sending">{<Typography color="error">Mail isn't answering.</Typography>}</Page>;
	return (
		<Page title="AI & sending" subtitle="Workers AI's free plan gives 10,000 Neurons a day for the whole account (resets at midnight UTC). Resend sends to 100 recipients a day.">
			<Grid min={360}>
				{mail.mailboxes.map((b, i) => {
					const d = details[i]?.data;
					return (
						<Card key={b.id} title={b.id} icon={<AutoAwesomeIcon />} color="#a142f4" to={`/users/${encodeURIComponent(b.id)}`}>
							<Meter label="AI today" value={b.ai.neurons} max={b.ai.limit} detail={`${Math.round(b.ai.neurons).toLocaleString()} of ${b.ai.limit.toLocaleString()} Neurons`} />
							{d ? <DailyBars data={d.aiHistory.map((h) => ({ day: h.day, value: h.neurons }))} unit="Neurons" /> : null}
							{d?.ai.models.map((m) => (
								<Typography key={m.model} variant="caption" color="text.secondary">
									{m.model.split("/").pop()}: {m.calls} calls today
								</Typography>
							))}
							<Typography variant="body2" color="text.secondary">
								AI drafts for every email: {b.autoDraft ? "on" : "off"}. Summaries and Smart Reply run when you open mail.
							</Typography>
						</Card>
					);
				})}
				{mail.mailboxes.map((b) => (
					<Card key={`${b.id}-send`} title={`Sending from ${b.id}`} icon={<SendOutlinedIcon />} color="#34a853">
						<Meter label="Recipients today" value={b.sending.used} max={b.sending.limit} detail={`${b.sending.used} of ${b.sending.limit}`} />
						<Typography variant="body2" color={b.sending.pausedUntil && b.sending.pausedUntil > Date.now() ? "error" : "text.secondary"}>
							{b.sending.pausedUntil && b.sending.pausedUntil > Date.now() ? `Paused until ${new Date(b.sending.pausedUntil).toLocaleString()} (the provider asked to slow down).` : "Sending normally."}
						</Typography>
					</Card>
				))}
			</Grid>
		</Page>
	);
}
