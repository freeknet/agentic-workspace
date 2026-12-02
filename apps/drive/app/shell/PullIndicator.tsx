// Shared shell: keep identical in agentic-inbox, agentic-drive and agentic-admin (app/shell/).
import RefreshIcon from "@mui/icons-material/Refresh";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";

/** The round spinner that follows a pull-to-refresh (see usePullToRefresh). Place inside a positioned box. */
export function PullIndicator({ pull, busy }: { pull: number; busy: boolean }) {
	if (!pull && !busy) return null;
	const y = busy ? 56 : Math.min(pull, 1.6) * 56;
	return (
		<Box
			aria-hidden={!busy}
			role={busy ? "status" : undefined}
			aria-label={busy ? "Refreshing" : undefined}
			sx={{
				position: "absolute",
				top: 0,
				left: "50%",
				zIndex: 5,
				width: 40,
				height: 40,
				ml: "-20px",
				mt: "-44px",
				borderRadius: "50%",
				display: "grid",
				placeItems: "center",
				bgcolor: "background.paper",
				color: "primary.main",
				boxShadow: 3,
				transform: `translateY(${y}px)`,
				transition: busy || !pull ? "transform .2s ease" : "none",
				pointerEvents: "none",
			}}
		>
			{busy ? (
				<CircularProgress size={22} thickness={5} />
			) : (
				<RefreshIcon sx={{ fontSize: 24, opacity: Math.min(pull, 1), transform: `rotate(${pull * 270}deg)` }} />
			)}
		</Box>
	);
}
