import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import CloseIcon from "@mui/icons-material/Close";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Skeleton from "@mui/material/Skeleton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import api from "~/services/api";

/** Gmail's "Summarize this email": a button, then a card with a few bullets. */
export function SummaryCard({ mailboxId, emailId, stateKey }: { mailboxId: string; emailId: string; stateKey: string }) {
	const [open, setOpen] = useState(false);
	const q = useQuery({
		queryKey: ["ai-summary", mailboxId, stateKey],
		queryFn: () => api.summarize(mailboxId, emailId),
		enabled: open,
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	if (!open) {
		return (
			<Button size="small" variant="outlined" startIcon={<AutoAwesomeIcon sx={{ color: "#a142f4" }} />} onClick={() => setOpen(true)} sx={{ borderRadius: 999, textTransform: "none", mb: 1.5 }}>
				Summarize this conversation
			</Button>
		);
	}
	return (
		<Box
			role="region"
			aria-label="Summary"
			sx={{ position: "relative", mb: 2, p: 2, pr: 5, borderRadius: 3, bgcolor: "color-mix(in srgb, #a142f4 8%, var(--mui-palette-background-paper))", border: 1, borderColor: "color-mix(in srgb, #a142f4 30%, transparent)" }}
		>
			<Typography variant="caption" sx={{ display: "flex", alignItems: "center", gap: 0.75, fontWeight: 600, color: "#a142f4", mb: 1 }}>
				<AutoAwesomeIcon sx={{ fontSize: 16 }} /> Summary
			</Typography>
			<Tooltip title="Close summary">
				<IconButton size="small" aria-label="Close summary" onClick={() => setOpen(false)} sx={{ position: "absolute", top: 8, right: 8 }}>
					<CloseIcon fontSize="small" />
				</IconButton>
			</Tooltip>
			{q.isPending ? (
				<>
					<Skeleton width="92%" />
					<Skeleton width="80%" />
					<Skeleton width="60%" />
				</>
			) : q.isError ? (
				<Typography variant="body2" color="error">
					{q.error instanceof Error ? q.error.message : "Couldn't summarize this conversation."}{" "}
					<Button size="small" onClick={() => void q.refetch()}>
						Try again
					</Button>
				</Typography>
			) : (
				<Box component="ul" sx={{ m: 0, pl: 2.5, "& li": { mb: 0.5 } }}>
					{q.data.summary.map((s, i) => (
						<Typography component="li" variant="body2" key={i}>
							{s}
						</Typography>
					))}
				</Box>
			)}
			<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
				Written by AI; it can be wrong. Check the messages for details.
			</Typography>
		</Box>
	);
}

/** Gmail's Smart Reply: three short answers; tapping one starts the reply with it. */
export function SmartReplies({ mailboxId, emailId, stateKey, onPick }: { mailboxId: string; emailId: string; stateKey: string; onPick: (text: string) => void }) {
	const q = useQuery({
		queryKey: ["ai-replies", mailboxId, stateKey],
		queryFn: () => api.smartReplies(mailboxId, emailId),
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	if (q.isError || (q.isSuccess && !q.data.replies.length)) return null;
	return (
		<Box role="group" aria-label="Suggested replies" sx={{ display: "flex", flexWrap: "wrap", gap: 1, width: "100%" }}>
			{q.isPending
				? [96, 120, 84].map((w) => <Skeleton key={w} variant="rounded" width={w} height={32} sx={{ borderRadius: 999 }} />)
				: q.data.replies.map((r) => (
						<Chip
							key={r}
							label={r}
							variant="outlined"
							onClick={() => onPick(r)}
							sx={{ height: 34, borderRadius: 999, fontSize: 14, borderColor: "primary.main", color: "primary.main", "& .MuiChip-label": { px: 1.75 } }}
						/>
					))}
		</Box>
	);
}
