import { useSyncExternalStore } from "react";

/**
 * What the open conversation's Newer/Older arrows need from the list: the
 * row ids in order, where this page starts, the total, and how to open a
 * row (the list's own click handler, so it is marked read as usual).
 */
export interface ListNav {
	ids: string[];
	/** Index of ids[0] in the whole folder (page offset). */
	offset: number;
	total: number;
	open: (id: string) => void;
}

let current: ListNav | null = null;
const listeners = new Set<() => void>();

export function setListNav(nav: ListNav | null) {
	current = nav;
	for (const l of listeners) l();
}

export function useListNav(): ListNav | null {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => current,
		() => null,
	);
}

/** Position of `id` and its neighbours: newer is the row above, older the row below. */
export function neighbours(nav: ListNav | null, id: string | undefined) {
	if (!nav || !id) return null;
	const i = nav.ids.indexOf(id);
	if (i < 0) return null;
	return { position: nav.offset + i + 1, total: nav.total, newer: nav.ids[i - 1] ?? null, older: nav.ids[i + 1] ?? null };
}
