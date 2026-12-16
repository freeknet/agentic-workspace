/** Placing events: lanes for day-spanning bars, side-by-side columns for overlapping timed events. */
import { daysBetween } from "shared/dates";
import type { Occ } from "./occurrences";

export type Span<T> = { item: T; startCol: number; endCol: number; lane: number; clippedStart: boolean; clippedEnd: boolean };

/**
 * Bars across a row of consecutive days (a week): each item takes the first
 * lane free over all its days. Items must carry firstDay/lastDay.
 */
export function layoutSpans<T extends { firstDay: Date; lastDay: Date }>(items: T[], first: Date, cols: number): Span<T>[] {
	const lanes: number[][] = [];
	const out: Span<T>[] = [];
	const sorted = [...items].sort((a, b) => a.firstDay.getTime() - b.firstDay.getTime() || b.lastDay.getTime() - b.firstDay.getTime() - (a.lastDay.getTime() - a.firstDay.getTime()));
	for (const item of sorted) {
		const s = daysBetween(first, item.firstDay);
		const e = daysBetween(first, item.lastDay);
		if (e < 0 || s >= cols) continue;
		const startCol = Math.max(0, s);
		const endCol = Math.min(cols - 1, e);
		let lane = 0;
		while (lanes[lane]?.some((c) => c >= startCol && c <= endCol)) lane++;
		lanes[lane] ??= [];
		for (let c = startCol; c <= endCol; c++) lanes[lane].push(c);
		out.push({ item, startCol, endCol, lane, clippedStart: s < 0, clippedEnd: e >= cols });
	}
	return out;
}

export type Placed = { occ: Occ; top: number; bottom: number; col: number; cols: number; span: number };

/**
 * Minutes on the day's wall clock (0–1440) at instant `t`. The grid always
 * draws 24 hours, so on a DST-change day elapsed minutes would be an hour off.
 */
export function clockMinutes(t: number, dayStart: number, dayEnd: number): number {
	if (t <= dayStart) return 0;
	if (t >= dayEnd) return 1440;
	const d = new Date(t);
	return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

/**
 * Timed occurrences within one day, in minutes from its midnight: overlapping
 * ones share the width in columns, and each widens into free columns to its right.
 */
export function layoutDay(occs: Occ[], dayStart: number, dayEnd: number): Placed[] {
	const items = occs
		.map((occ) => ({ occ, top: clockMinutes(occ.start, dayStart, dayEnd), bottom: clockMinutes(occ.end, dayStart, dayEnd) }))
		.map((x) => ({ ...x, bottom: Math.max(x.bottom, x.top + 20) }))
		.sort((a, b) => a.top - b.top || b.bottom - a.bottom);
	const out: Placed[] = [];
	let cluster: Array<(typeof items)[number] & { col: number }> = [];
	let clusterEnd = -1;
	const flush = () => {
		const cols = Math.max(0, ...cluster.map((c) => c.col)) + 1;
		for (const c of cluster) {
			let span = 1;
			while (c.col + span < cols && !cluster.some((o) => o.col === c.col + span && o.top < c.bottom && o.bottom > c.top)) span++;
			out.push({ occ: c.occ, top: c.top, bottom: c.bottom, col: c.col, cols, span });
		}
		cluster = [];
	};
	for (const it of items) {
		if (cluster.length && it.top >= clusterEnd) flush();
		let col = 0;
		while (cluster.some((c) => c.col === col && c.bottom > it.top)) col++;
		cluster.push({ ...it, col });
		clusterEnd = Math.max(clusterEnd, it.bottom);
		if (cluster.length === 1) clusterEnd = it.bottom;
	}
	if (cluster.length) flush();
	return out;
}
