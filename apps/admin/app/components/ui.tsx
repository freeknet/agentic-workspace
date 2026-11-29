import Box from "@mui/material/Box";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";

/** A section page: title, a line about it, and its content. */
export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
	return (
		<Box sx={{ px: { xs: 2, sm: 3, md: 4 }, py: { xs: 2, md: 3 }, maxWidth: 1200 }}>
			<Box sx={{ display: "flex", alignItems: "flex-start", gap: 2, flexWrap: "wrap", mb: 3 }}>
				<Box sx={{ flex: 1, minWidth: 220 }}>
					<Typography component="h1" sx={{ fontSize: { xs: 22, md: 26 }, fontWeight: 400 }}>
						{title}
					</Typography>
					{subtitle && (
						<Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
							{subtitle}
						</Typography>
					)}
				</Box>
				{actions}
			</Box>
			{children}
		</Box>
	);
}

/** A rounded panel, optionally a link to more. */
export function Card({ title, icon, color = "#4285f4", to, action, children }: { title: string; icon?: ReactNode; color?: string; to?: string; action?: ReactNode; children: ReactNode }) {
	return (
		<Paper variant="outlined" sx={{ p: 2.5, borderRadius: 3, display: "flex", flexDirection: "column", gap: 1.5, minWidth: 0 }}>
			<Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
				{icon && (
					<Box sx={{ width: 36, height: 36, borderRadius: 2, display: "grid", placeItems: "center", color, bgcolor: `color-mix(in srgb, ${color} 14%, transparent)`, flexShrink: 0 }}>{icon}</Box>
				)}
				<Typography variant="subtitle1" sx={{ fontWeight: 500, flex: 1, minWidth: 0 }} noWrap>
					{to ? (
						<Box component={RouterLink} to={to} sx={{ color: "inherit", textDecoration: "none", "&:hover": { textDecoration: "underline" } }}>
							{title}
						</Box>
					) : (
						title
					)}
				</Typography>
				{action}
			</Box>
			{children}
		</Paper>
	);
}

/** A labelled usage bar that turns amber past 75% and red past 90%. */
export function Meter({ label, value, max, detail }: { label: string; value: number; max: number; detail: string }) {
	const p = max > 0 ? Math.min(100, (value / max) * 100) : 0;
	const color = p >= 90 ? "error" : p >= 75 ? "warning" : "primary";
	return (
		<Box>
			<Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, mb: 0.5 }}>
				<Typography variant="body2">{label}</Typography>
				<Typography variant="body2" color="text.secondary" sx={{ textAlign: "right" }}>
					{detail}
				</Typography>
			</Box>
			<LinearProgress variant="determinate" value={p} color={color} aria-label={`${label}: ${Math.round(p)}%`} sx={{ height: 8, borderRadius: 4 }} />
		</Box>
	);
}

/** A big number with a caption. */
export function Stat({ value, label }: { value: ReactNode; label: string }) {
	return (
		<Box sx={{ minWidth: 0 }}>
			<Typography sx={{ fontSize: 28, fontWeight: 400, lineHeight: 1.2 }}>{value}</Typography>
			<Typography variant="caption" color="text.secondary">
				{label}
			</Typography>
		</Box>
	);
}

export const Grid = ({ children, min = 280 }: { children: ReactNode; min?: number }) => (
	<Box sx={{ display: "grid", gap: 2, gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}px, 100%), 1fr))` }}>{children}</Box>
);

export const Loading = () => (
	<Grid>
		{[0, 1, 2].map((i) => (
			<Skeleton key={i} variant="rounded" height={160} sx={{ borderRadius: 3 }} />
		))}
	</Grid>
);

/** Daily bars (e.g. Neurons over two weeks), with the day under each and the value on hover. */
export function DailyBars({ data, unit, max }: { data: Array<{ day: string; value: number }>; unit: string; max?: number }) {
	const top = Math.max(max ?? 0, ...data.map((d) => d.value), 1);
	return (
		<Box role="img" aria-label={`${unit} per day`} sx={{ display: "flex", alignItems: "flex-end", gap: 0.5, height: 140, pt: 1 }}>
			{data.map((d) => (
				<Box key={d.day} title={`${d.day}: ${Math.round(d.value).toLocaleString()} ${unit}`} sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 0.5, height: "100%", justifyContent: "flex-end" }}>
					<Box sx={{ width: "100%", maxWidth: 28, height: `${Math.max(2, (d.value / top) * 100)}%`, bgcolor: d.value ? "primary.main" : "action.hover", borderRadius: "4px 4px 0 0" }} />
					<Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
						{d.day.slice(8)}
					</Typography>
				</Box>
			))}
		</Box>
	);
}
