import UnsubscribeIcon from "@mui/icons-material/UnsubscribeOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Link from "@mui/material/Link";
import { useMemo, useState } from "react";
import { useUIStore } from "~/hooks/useUIStore";
import { unsubscribeTarget } from "~/lib/unsubscribe";

/**
 * Gmail's "Unsubscribe" beside a mailing list's sender. It asks first, then
 * opens the list's own unsubscribe page or starts the unsubscribe email.
 */
export function UnsubscribeLink({ rawHeaders, sender }: { rawHeaders?: string | null; sender: string }) {
	const target = useMemo(() => unsubscribeTarget(rawHeaders), [rawHeaders]);
	const startCompose = useUIStore((s) => s.startCompose);
	const [open, setOpen] = useState(false);
	if (!target) return null;
	const host = target.kind === "url" ? new URL(target.href).hostname : target.to;

	return (
		<>
			<Link
				component="button"
				type="button"
				variant="caption"
				underline="always"
				onClick={(e: React.MouseEvent) => {
					e.stopPropagation();
					setOpen(true);
				}}
				sx={{ color: "text.secondary", fontWeight: 500, flexShrink: 0 }}
			>
				Unsubscribe
			</Link>
			<Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth onClick={(e) => e.stopPropagation()}>
				<DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
					<Box component="span" sx={{ display: "flex", p: 1, borderRadius: 2, color: "#ea4335", bgcolor: "color-mix(in srgb, #ea4335 14%, transparent)" }}>
						<UnsubscribeIcon />
					</Box>
					Unsubscribe?
				</DialogTitle>
				<DialogContent>
					<DialogContentText>
						{target.kind === "url"
							? `Stop getting mail from ${sender}. This opens their unsubscribe page (${host}) in a new tab.`
							: `Stop getting mail from ${sender}. This starts an unsubscribe email to ${host} for you to send.`}
					</DialogContentText>
				</DialogContent>
				<DialogActions>
					<Button onClick={() => setOpen(false)}>Cancel</Button>
					<Button
						variant="contained"
						onClick={() => {
							setOpen(false);
							if (target.kind === "url") window.open(target.href, "_blank", "noopener,noreferrer");
							else startCompose({ mode: "new", originalEmail: null, prefill: { to: target.to, subject: target.subject, text: target.body } });
						}}
					>
						Unsubscribe
					</Button>
				</DialogActions>
			</Dialog>
		</>
	);
}
