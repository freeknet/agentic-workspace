// Shared shell: keep identical in agentic-inbox and agentic-drive (app/shell/).
//
// Phone and browser features, each a no-op where the device lacks it: a short
// vibration for feedback, the system share sheet, the phone's contact list,
// keeping the screen on, and pull to refresh for scrolling lists.
import { type RefObject, useEffect, useRef, useState } from "react";

// ── Haptics ─────────────────────────────────────────────────────────────────

const PATTERNS = { tick: 8, select: 15, success: [10, 40, 10], warn: [30, 60, 30] } as const;

/** A light buzz (Android; iPhones ignore it). Only on touch screens, never on desktops. */
export function haptic(kind: keyof typeof PATTERNS = "tick") {
	if (typeof navigator === "undefined" || !("vibrate" in navigator)) return;
	if (!window.matchMedia?.("(pointer: coarse)").matches) return;
	try {
		navigator.vibrate(PATTERNS[kind] as number | number[]);
	} catch {
		// Blocked until the user has touched the page: harmless.
	}
}

// ── Share sheet ─────────────────────────────────────────────────────────────

/** True when the system share sheet can take this (files need a separate check). */
export function canShare(data?: ShareData): boolean {
	if (typeof navigator === "undefined" || !navigator.share) return false;
	if (!data) return true;
	try {
		return navigator.canShare ? navigator.canShare(data) : !data.files;
	} catch {
		return false;
	}
}

/** Opens the share sheet. Resolves false if it isn't available or failed, true if shared or dismissed. */
export async function share(data: ShareData): Promise<boolean> {
	if (!canShare(data)) return false;
	try {
		await navigator.share(data);
		return true;
	} catch (e) {
		// Closing the sheet isn't a failure.
		return (e as DOMException)?.name === "AbortError";
	}
}

// ── Contacts (Android Chrome) ───────────────────────────────────────────────

type ContactsManager = { select: (props: string[], opts?: { multiple?: boolean }) => Promise<{ name?: string[]; email?: string[] }[]> };
const contactsApi = (): ContactsManager | undefined => (typeof navigator === "undefined" ? undefined : (navigator as Navigator & { contacts?: ContactsManager }).contacts);

export const canPickContacts = () => typeof window !== "undefined" && !!contactsApi() && "ContactsManager" in window;

/** Lets the user pick people from the phone's address book; returns "Name <address>" entries. */
export async function pickContacts(): Promise<string[]> {
	const api = contactsApi();
	if (!api) return [];
	try {
		const people = await api.select(["name", "email"], { multiple: true });
		return people.flatMap((p) => {
			const name = p.name?.[0]?.replace(/[<>",]/g, "").trim();
			return (p.email ?? []).slice(0, 1).map((address) => (name ? `${name} <${address}>` : address));
		});
	} catch {
		return [];
	}
}

// ── Screen wake lock ────────────────────────────────────────────────────────

/** Keeps the screen on while `active` (e.g. during an upload); taken again when the page comes back. */
export function useWakeLock(active: boolean) {
	useEffect(() => {
		if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
		let lock: WakeLockSentinel | null = null;
		let gone = false;
		const take = async () => {
			if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
			try {
				lock = await navigator.wakeLock.request("screen");
				if (gone) lock.release().catch(() => {});
			} catch {
				// Battery saver or no permission: carry on without it.
			}
		};
		void take();
		document.addEventListener("visibilitychange", take);
		return () => {
			gone = true;
			document.removeEventListener("visibilitychange", take);
			lock?.release().catch(() => {});
		};
	}, [active]);
}

// ── Pull to refresh ─────────────────────────────────────────────────────────

const PULL_TRIGGER = 72;

/**
 * Pull down at the top of a scrolling list to refresh it, as in the phone
 * apps (an installed app has no browser reload). Touch only. Returns how far
 * it's pulled (0–1+) and whether a refresh is running, for the spinner.
 */
export function usePullToRefresh(ref: RefObject<HTMLElement | null>, onRefresh: () => Promise<unknown> | void) {
	const [pull, setPull] = useState(0);
	const [busy, setBusy] = useState(false);
	const cb = useRef(onRefresh);
	cb.current = onRefresh;

	// The list may mount after the first render (loading states): follow the element.
	const [el, setEl] = useState<HTMLElement | null>(null);
	useEffect(() => {
		if (ref.current !== el) setEl(ref.current);
	});

	useEffect(() => {
		if (!el) return;
		let startY: number | null = null;
		let dist = 0;
		let armed = false;
		const onStart = (e: TouchEvent) => {
			if (el.scrollTop > 0 || e.touches.length !== 1) return;
			startY = e.touches[0].clientY;
			dist = 0;
			armed = false;
		};
		const onMove = (e: TouchEvent) => {
			if (startY === null) return;
			const dy = e.touches[0].clientY - startY;
			if (dy <= 0 || el.scrollTop > 0) {
				if (dist) setPull(0);
				startY = el.scrollTop > 0 ? null : startY;
				dist = 0;
				return;
			}
			// Resistance: the spinner moves slower than the finger.
			dist = Math.min(dy * 0.5, PULL_TRIGGER * 1.6);
			setPull(dist / PULL_TRIGGER);
			if (dist >= PULL_TRIGGER && !armed) {
				armed = true;
				haptic("tick");
			} else if (dist < PULL_TRIGGER) armed = false;
		};
		const onEnd = async () => {
			if (startY === null) return;
			startY = null;
			const go = dist >= PULL_TRIGGER;
			dist = 0;
			setPull(0);
			if (!go) return;
			setBusy(true);
			try {
				await Promise.all([cb.current(), new Promise((r) => setTimeout(r, 400))]);
			} finally {
				setBusy(false);
			}
		};
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchmove", onMove, { passive: true });
		el.addEventListener("touchend", onEnd);
		el.addEventListener("touchcancel", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchmove", onMove);
			el.removeEventListener("touchend", onEnd);
			el.removeEventListener("touchcancel", onEnd);
		};
	}, [el]);

	return { pull, busy };
}
