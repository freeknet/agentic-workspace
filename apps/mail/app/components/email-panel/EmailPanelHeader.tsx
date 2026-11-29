// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import NotificationsOffOutlinedIcon from "@mui/icons-material/NotificationsOffOutlined";
import UnfoldLessIcon from "@mui/icons-material/UnfoldLess";
import UnfoldMoreIcon from "@mui/icons-material/UnfoldMore";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { LabelChip } from "~/components/Labels";
import type { Label } from "~/types";

interface EmailPanelHeaderProps {
	subject: string;
	messageCount: number;
	showThreadCount: boolean;
	/** Conversation is muted: replies skip the inbox. */
	muted?: boolean;
	/** Every message is open (the button then collapses them). */
	allExpanded?: boolean;
	/** Expand or collapse every message, as Gmail's header button does. */
	onToggleAll?: () => void;
	/** Labels on the conversation, each removable. */
	labels?: Label[];
	onRemoveLabel?: (id: string) => void;
	onOpenLabel?: (id: string) => void;
}

export default function EmailPanelHeader({ subject, messageCount, showThreadCount, muted, allExpanded, onToggleAll, labels, onRemoveLabel, onOpenLabel }: EmailPanelHeaderProps) {
	return (
		<Box sx={{ px: { xs: 2, md: 3.5 }, pb: 1.5, flexShrink: 0, display: "flex", alignItems: "flex-start", gap: 1 }}>
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography component="h2" sx={{ fontSize: 22, overflowWrap: "anywhere" }}>
					{subject || "(no subject)"}
					{muted && (
						<Chip
							size="small"
							icon={<NotificationsOffOutlinedIcon />}
							label="Muted"
							sx={{ ml: 1, height: 22, fontSize: 12, verticalAlign: "middle", color: "text.secondary" }}
						/>
					)}
				</Typography>
				{!!labels?.length && (
					<Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.75 }}>
						{labels.map((l) => (
							<LabelChip key={l.id} label={l} size="medium" onClick={onOpenLabel ? () => onOpenLabel(l.id) : undefined} onRemove={onRemoveLabel ? () => onRemoveLabel(l.id) : undefined} />
						))}
					</Box>
				)}
				{showThreadCount && (
					<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
						{messageCount} messages in this thread
					</Typography>
				)}
			</Box>
			{showThreadCount && onToggleAll && (
				<Tooltip title={allExpanded ? "Collapse all" : "Expand all"}>
					<IconButton size="small" aria-label={allExpanded ? "Collapse all" : "Expand all"} onClick={onToggleAll} sx={{ mt: 0.25 }}>
						{allExpanded ? <UnfoldLessIcon /> : <UnfoldMoreIcon />}
					</IconButton>
				</Tooltip>
			)}
		</Box>
	);
}
