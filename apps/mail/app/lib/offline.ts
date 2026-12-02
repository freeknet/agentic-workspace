/**
 * Offline reading, as Gmail's offline mode does it:
 * - The mail you've loaded (lists, conversations, folders) is kept in this
 *   browser's IndexedDB and shown when there's no connection.
 * - Recent inbox conversations are fetched ahead of time so they open offline.
 * - Archive, delete, read, star, snooze and mute made offline are queued and
 *   sent when the connection is back; the screen updates straight away.
 * Signing out clears it all (clearOfflineData).
 */
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Query, QueryClient } from "@tanstack/react-query";
import { clear, createStore, del, get, set } from "idb-keyval";
import { useSyncExternalStore } from "react";
import type { Email } from "~/types";
import { queryKeys } from "~/queries/keys";

const store = typeof indexedDB === "undefined" ? undefined : createStore("mail-offline", "cache");

/** Where the query cache is saved between visits. */
export const persister = createAsyncStoragePersister({
	storage: store
		? {
				getItem: (k: string) => get<string>(k, store).then((v) => v ?? null),
				setItem: (k: string, v: string) => set(k, v, store),
				removeItem: (k: string) => del(k, store),
			}
		: undefined,
	throttleTime: 2000,
	key: "mail-cache",
});

/** Saved for a week; a new cache format (bump BUSTER) starts fresh. */
export const PERSIST_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
export const BUSTER = "offline-v1";
const KEPT = new Set(["emails", "folders", "mailboxes", "config", "contacts", "labels"]);

/** Only finished mail data is saved (not searches, drafts in progress or errors). */
export function shouldSave(query: Query): boolean {
	return query.state.status === "success" && KEPT.has(String(query.queryKey[0]));
}

// ── Queued changes ──────────────────────────────────────────────────────────

export interface QueuedChange {
	url: string;
	method: string;
	body?: string;
	at: number;
}

const QUEUE_KEY = "mail-offline-queue";
const listeners = new Set<() => void>();
let queue: QueuedChange[] = readQueue();
let client: QueryClient | null = null;

function readQueue(): QueuedChange[] {
	try {
		return typeof localStorage === "undefined" ? [] : (JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as QueuedChange[]);
	} catch {
		return [];
	}
}
function writeQueue(next: QueuedChange[]) {
	queue = next;
	try {
		localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
	} catch {
		// Storage blocked: the queue still lives for this visit.
	}
	for (const l of listeners) l();
}

/** Changes waiting for the connection (for the "N changes waiting" notice). */
export function usePendingChanges(): number {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		() => queue.length,
		() => 0,
	);
}

/** Changes that can wait for the connection: per-message actions, not sends. */
const QUEUEABLE: [string, RegExp][] = [
	["PUT", /\/api\/v1\/mailboxes\/[^/]+\/emails\/[^/]+$/],
	["DELETE", /\/api\/v1\/mailboxes\/[^/]+\/emails\/[^/]+$/],
	["POST", /\/api\/v1\/mailboxes\/[^/]+\/emails\/[^/]+\/(move|snooze|unsnooze|mute|unmute)$/],
	["POST", /\/api\/v1\/mailboxes\/[^/]+\/threads\/[^/]+\/read$/],
	["POST", /\/api\/v1\/mailboxes\/[^/]+\/folders\/[^/]+\/read$/],
	["POST", /\/api\/v1\/mailboxes\/[^/]+\/labels\/apply$/],
];

export function canQueue(url: string, method: string): boolean {
	const path = url.split("?")[0];
	return QUEUEABLE.some(([m, re]) => m === method && re.test(path));
}

/** Holds a change for later and shows its effect now. */
export function queueChange(url: string, method: string, body?: string) {
	writeQueue([...queue, { url, method, body, at: Date.now() }]);
	if (client) patchCache(client, url, method, body);
}

let flushing = false;
/** Sends what was queued, oldest first; stops at the first network failure. */
export async function flushQueue(): Promise<void> {
	if (flushing || !queue.length || (typeof navigator !== "undefined" && !navigator.onLine)) return;
	flushing = true;
	try {
		while (queue.length) {
			const [next] = queue;
			try {
				await fetch(next.url, { method: next.method, body: next.body, headers: { "Content-Type": "application/json" }, credentials: "same-origin" });
			} catch {
				return; // Still offline: try again on the next "online".
			}
			// Sent (or refused by the server, e.g. the message is gone): either way it's done.
			writeQueue(queue.slice(1));
		}
		await client?.invalidateQueries();
	} finally {
		flushing = false;
	}
}

// ── Showing a queued change straight away ───────────────────────────────────

type ListData = { emails: Email[]; totalCount: number };
const isList = (q: Query) => q.queryKey[0] === "emails" && typeof q.queryKey[2] === "object" && q.queryKey[2] !== null;

function patchLists(qc: QueryClient, mailboxId: string, fn: (e: Email, params: Record<string, string>) => Email | null) {
	for (const q of qc.getQueryCache().findAll({ queryKey: ["emails", mailboxId] })) {
		if (!isList(q)) continue;
		const data = q.state.data as ListData | undefined;
		if (!data?.emails) continue;
		const params = q.queryKey[2] as Record<string, string>;
		const emails = data.emails.map((e) => fn(e, params)).filter((e): e is Email => !!e);
		qc.setQueryData(q.queryKey, { ...data, emails, totalCount: Math.max(0, data.totalCount - (data.emails.length - emails.length)) });
	}
}

function patchDetail(qc: QueryClient, mailboxId: string, id: string, patch: Partial<Email>) {
	const key = queryKeys.emails.detail(mailboxId, id);
	const prev = qc.getQueryData<Email>(key);
	if (prev) qc.setQueryData(key, { ...prev, ...patch });
}

export function patchCache(qc: QueryClient, url: string, method: string, body?: string) {
	const m = url.split("?")[0].match(/\/api\/v1\/mailboxes\/([^/]+)\/(emails|threads|folders)\/([^/]+)(?:\/([a-z-]+))?$/);
	if (!m) return;
	const mailboxId = decodeURIComponent(m[1]);
	const [, , kind, rawId, action] = m;
	const id = decodeURIComponent(rawId);
	const data = body ? (JSON.parse(body) as Record<string, unknown>) : {};
	const sameThread = (e: Email) => e.id === id || e.thread_id === id;

	if (kind === "emails" && method === "PUT") {
		const patch = { ...(typeof data.read === "boolean" ? { read: data.read } : {}), ...(typeof data.starred === "boolean" ? { starred: data.starred } : {}) };
		patchLists(qc, mailboxId, (e) => (e.id === id ? { ...e, ...patch } : e));
		patchDetail(qc, mailboxId, id, patch);
	} else if (kind === "emails" && method === "DELETE") {
		patchLists(qc, mailboxId, (e) => (e.id === id ? null : e));
	} else if (kind === "emails" && (action === "move" || action === "snooze" || action === "mute")) {
		const to = action === "move" ? String(data.folderId ?? "") : action === "snooze" ? "snoozed" : null;
		// Leaves every list but the one it's going to (mute only leaves the inbox).
		patchLists(qc, mailboxId, (e, p) => (e.id !== id ? e : action === "mute" ? (p.folder === "inbox" ? null : e) : p.folder === to ? e : null));
		if (to) patchDetail(qc, mailboxId, id, { folder_id: to });
	} else if (kind === "threads" && action === "read") {
		patchLists(qc, mailboxId, (e) => (sameThread(e) ? { ...e, read: true, thread_unread_count: 0 } as Email : e));
	} else if (kind === "folders" && action === "read") {
		patchLists(qc, mailboxId, (e, p) => (p.folder === id ? ({ ...e, read: true, thread_unread_count: 0 } as Email) : e));
	}
}

// ── Setup, prefetch, clearing ───────────────────────────────────────────────

/** Call once in the browser with the app's query client. */
export function startOffline(qc: QueryClient) {
	if (client) return;
	client = qc;
	window.addEventListener("online", () => void flushQueue());
	// A dropped connection doesn't always flip navigator.onLine: retry now and then.
	document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void flushQueue());
	setInterval(() => queue.length && void flushQueue(), 30_000);
	void flushQueue();
}

const PREFETCH = 25;
let lastPrefetch = "";

/**
 * Fetches the newest inbox conversations in the background so they open
 * offline. Runs when the browser is idle; only what isn't already saved.
 */
export function prefetchForOffline(qc: QueryClient, mailboxId: string, emails: Email[], getEmail: (id: string) => Promise<Email>, getThread: (threadId: string) => Promise<Email[]>) {
	if (typeof navigator !== "undefined" && !navigator.onLine) return;
	const rows = emails.slice(0, PREFETCH);
	const sig = rows.map((e) => e.id).join(",");
	if (!rows.length || sig === lastPrefetch) return;
	lastPrefetch = sig;
	const run = async () => {
		for (const e of rows) {
			if (!navigator.onLine) return;
			try {
				if (e.thread_id) {
					const key = queryKeys.emails.thread(mailboxId, e.thread_id);
					if (!qc.getQueryData(key)) {
						const thread = await getThread(e.thread_id);
						qc.setQueryData(key, thread);
						for (const m of thread) qc.setQueryData(queryKeys.emails.detail(mailboxId, m.id), m);
					}
				}
				const key = queryKeys.emails.detail(mailboxId, e.id);
				if (!qc.getQueryData(key)) qc.setQueryData(key, await getEmail(e.id));
			} catch {
				// One failure (deleted meanwhile) doesn't stop the rest.
			}
		}
	};
	const idle = (window as Window & { requestIdleCallback?: (fn: () => void) => void }).requestIdleCallback;
	if (idle) idle(() => void run());
	else setTimeout(() => void run(), 2000);
}

/** Removes saved mail and queued changes (sign out, or Settings). */
export async function clearOfflineData() {
	writeQueue([]);
	client?.clear();
	if (store) await clear(store).catch(() => {});
	try {
		await (navigator.serviceWorker?.controller?.postMessage({ type: "CLEAR_PAGES" }) ?? Promise.resolve());
	} catch {
		// No service worker: nothing more to clear.
	}
}
