import { useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * False during server rendering and hydration, true after. Calendar views
 * depend on "today" and the browser's time zone, which the server (UTC)
 * doesn't know, so they render only in the browser.
 */
export function useMounted(): boolean {
	return useSyncExternalStore(
		noop,
		() => true,
		() => false,
	);
}
