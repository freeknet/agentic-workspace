import SearchOffIcon from "@mui/icons-material/SearchOff";
import RepeatIcon from "@mui/icons-material/Repeat";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { EmptyState, ViewHeader } from "@agentic/shell/View";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { DAY_MS } from "shared/dates";
import { api } from "~/lib/api";
import { describeRule, formatWhen } from "~/lib/format";
import { occurrencesOf, useCalendars } from "~/lib/occurrences";
import { usePrefs } from "~/lib/prefs";
import { useUi } from "~/lib/ui";

export default function SearchRoute() {
	const [params] = useSearchParams();
	const q = params.get("q")?.trim() ?? "";
	const use24h = usePrefs((p) => p.use24h);
	const calendars = useCalendars().data ?? [];
	const results = useQuery({ queryKey: ["events", "search", q], queryFn: () => api.searchEvents(q), enabled: !!q });
	const cals = new Map(calendars.map((c) => [c.id, c]));
	const rows = (results.data ?? []).flatMap((ev) => {
		const cal = cals.get(ev.calendar_id);
		// A series shows as its first occurrence, with its repeat rule.
		return cal ? occurrencesOf({ ...ev, rrule: null }, cal, ev.start - DAY_MS, ev.end + DAY_MS).slice(0, 1).map((o) => ({ ...o, ev })) : [];
	});
	return (
		<Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", bgcolor: "background.paper", borderRadius: { md: 4 }, overflow: "hidden" }}>
			<ViewHeader title={q ? `Results for "${q}"` : "Search"} />
			<Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: { xs: 1, sm: 2 }, pb: 2 }}>
				{results.isSuccess && rows.length === 0 && (
					<Box sx={{ py: 8 }}>
						<EmptyState icon={<SearchOffIcon />} title="No events found" body="Try other words. Search looks at titles, places and descriptions." />
					</Box>
				)}
				{rows.map((o) => (
					<ButtonBase
						key={o.ev.id}
						data-occ
						onClick={(e) => useUi.getState().setPeek({ occ: o, anchor: e.currentTarget })}
						sx={{ width: "100%", justifyContent: "flex-start", gap: 2, px: 1.5, py: 1, borderRadius: 2, textAlign: "left", borderBottom: 1, borderColor: "divider", "&:hover": { bgcolor: "action.hover" } }}
					>
						<Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: o.cal.color, flexShrink: 0 }} />
						<Stack sx={{ minWidth: 0, flex: 1 }}>
							<Typography variant="body2" sx={{ fontWeight: 500 }} noWrap>
								{o.ev.title}
							</Typography>
							<Typography variant="caption" color="text.secondary" noWrap>
								{formatWhen(o, use24h)}
								{o.ev.location ? ` · ${o.ev.location}` : ""}
							</Typography>
						</Stack>
						{o.ev.rrule && (
							<Stack direction="row" spacing={0.5} sx={{ alignItems: "center", color: "text.secondary", display: { xs: "none", sm: "flex" } }}>
								<RepeatIcon fontSize="small" />
								<Typography variant="caption">{describeRule(o.ev.rrule, new Date(o.start), o.allDay)}</Typography>
							</Stack>
						)}
					</ButtonBase>
				))}
			</Box>
		</Box>
	);
}
