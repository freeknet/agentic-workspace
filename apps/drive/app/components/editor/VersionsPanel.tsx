import CloseIcon from "@mui/icons-material/Close";
import HistoryIcon from "@mui/icons-material/History";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Item } from "~/lib/api";
import { formatBytes } from "~/lib/format";
import type { EditorKind } from "../../../shared/docs";

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Version history: every save keeps the previous contents (the latest 25).
 * Pick one to see it; Restore puts it back (and the current text becomes a
 * version too, so nothing is lost).
 */
export default function VersionsPanel({ open, item, kind, onClose, onRestore }: { open: boolean; item: Item; kind: EditorKind; onClose: () => void; onRestore: (versionId: string) => Promise<void> }) {
	const versions = useQuery({ queryKey: ["versions", item.id], queryFn: () => api.versions(item.id), enabled: open });
	const [picked, setPicked] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const preview = useQuery({ queryKey: ["version", item.id, picked], queryFn: () => api.versionText(item.id, picked!), enabled: !!picked, staleTime: Number.POSITIVE_INFINITY });
	const list = versions.data?.versions ?? [];
	return (
		<Drawer anchor="right" open={open} onClose={onClose} slotProps={{ paper: { sx: { width: { xs: "100vw", sm: 520 }, display: "flex", flexDirection: "column" } } }}>
			<Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, py: 1.5, borderBottom: 1, borderColor: "divider" }}>
				<HistoryIcon color="action" />
				<Typography variant="h6" sx={{ flex: 1, fontSize: 18 }}>
					Version history
				</Typography>
				<IconButton aria-label="Close version history" onClick={onClose}>
					<CloseIcon />
				</IconButton>
			</Box>
			<Box sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateRows: picked ? "minmax(120px, 40%) 1fr" : "1fr" }}>
				<List dense sx={{ overflowY: "auto" }}>
					<ListItemButton selected={!picked} onClick={() => setPicked(null)}>
						<ListItemText primary="Current version" secondary={`${when(item.updated_at)} · ${formatBytes(item.size)}`} />
					</ListItemButton>
					{list.map((v) => (
						<ListItemButton key={v.id} selected={picked === v.id} onClick={() => setPicked(v.id)}>
							<ListItemText primary={when(v.created_at)} secondary={formatBytes(v.size)} />
						</ListItemButton>
					))}
					{versions.isSuccess && !list.length && (
						<Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
							Earlier versions appear here after you edit and save.
						</Typography>
					)}
				</List>
				{picked && (
					<Box sx={{ minHeight: 0, display: "flex", flexDirection: "column", borderTop: 1, borderColor: "divider" }}>
						<Box sx={{ flex: 1, minHeight: 0, overflow: "auto", bgcolor: "background.default" }}>
							{preview.data === undefined ? (
								<Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
									Loading…
								</Typography>
							) : kind === "doc" ? (
								// The saved HTML in a frame that can't run scripts or load anything.
								<Box
									component="iframe"
									title="Version preview"
									sandbox=""
									srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{font:15px/1.6 Arial,sans-serif;margin:16px;color:#222}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px}</style>${preview.data}`}
									sx={{ border: 0, width: "100%", height: "100%", bgcolor: "#fff" }}
								/>
							) : (
								<Box component="pre" sx={{ m: 0, p: 2, fontFamily: "ui-monospace, monospace", fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
									{preview.data}
								</Box>
							)}
						</Box>
						<Box sx={{ p: 1.5, display: "flex", justifyContent: "flex-end", gap: 1, borderTop: 1, borderColor: "divider" }}>
							<Button onClick={() => setPicked(null)}>Back</Button>
							<Button
								variant="contained"
								disabled={busy}
								onClick={async () => {
									setBusy(true);
									try {
										await onRestore(picked);
										setPicked(null);
									} finally {
										setBusy(false);
									}
								}}
							>
								Restore this version
							</Button>
						</Box>
					</Box>
				)}
			</Box>
		</Drawer>
	);
}
