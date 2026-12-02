// Shared service worker: keep identical in agentic-inbox, agentic-drive and agentic-admin (public/sw.js).
//
// What it does:
// - Pages: network first (Cloudflare Access redirects pass straight through).
//   Each page you open is remembered, so it opens again offline; a page never
//   opened shows the offline page. Cleared on sign-out (CLEAR_PAGES message).
// - PRECACHE message: the page sends every route's built files so screens
//   not opened yet still work offline.
// - Built assets (/assets/*, content-hashed) and icons: cache first.
// - Google Fonts (stylesheet and font files): cache first, so text keeps
//   its typeface offline.
// - API calls and everything else: untouched, never cached.
// - Share target: files and text shared to the installed app are POSTed to
//   /share-target; they are held in a cache and the app picks them up from
//   the landing page given as ?share= on this script's URL.
// - Push: shows the notification the server sent, sets the app badge, and
//   opens or focuses the app on click.
// Registered by PwaSupport (app/shell/pwa.tsx) as /sw.js?name=…&share=….

const VERSION = 2;
const ASSET_CACHE = `assets-v${VERSION}`;
const SHARE_CACHE = "share-target";
const FONT_CACHE = "fonts-v1";
const PAGE_CACHE = "pages-v1";
const MAX_PAGES = 40;
const FONT_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
const MAX_ASSETS = 300;

const params = new URL(self.location.href).searchParams;
const APP_NAME = params.get("name") || "App";
const SHARE_LANDING = params.get("share") || "/";

self.addEventListener("install", (event) => {
	// A first install activates at once; an update waits until the page asks
	// (the "new version" prompt), so an open page never runs mixed versions.
	// The offline page shows the app icon, so keep it (best effort).
	event.waitUntil(
		Promise.all([
			caches
				.open(ASSET_CACHE)
				.then((cache) => cache.add("/icons/icon-192.png"))
				.catch(() => {}),
			dropNonFiles(),
		]),
	);
});

/**
 * Removes pages cached in place of built files by older versions. Runs at
 * install, while the old version still serves the open page, because a page
 * that can't start never shows the "new version" prompt.
 */
async function dropNonFiles() {
	for (const key of await caches.keys()) {
		if (!key.startsWith("assets-v")) continue;
		const cache = await caches.open(key);
		for (const req of await cache.keys()) {
			const res = await cache.match(req);
			if (res && (res.headers.get("content-type") || "").includes("text/html")) await cache.delete(req);
		}
	}
}

self.addEventListener("message", (event) => {
	if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
	if (event.data?.type === "CLEAR_PAGES") event.waitUntil(caches.delete(PAGE_CACHE));
	if (event.data?.type === "PRECACHE" && Array.isArray(event.data.urls)) {
		event.waitUntil(
			(async () => {
				const cache = await caches.open(ASSET_CACHE);
				for (const u of event.data.urls.slice(0, 200)) {
					if (typeof u !== "string" || !u.startsWith("/assets/") || (await cache.match(u))) continue;
					try {
						const res = await fetch(u, { credentials: "same-origin" });
						if (isFile(res)) await cache.put(u, res);
					} catch {
						return; // Offline or signed out: next visit tries again.
					}
				}
			})(),
		);
	}
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			const keep = new Set([ASSET_CACHE, SHARE_CACHE, FONT_CACHE, PAGE_CACHE]);
			for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
			if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method === "GET" && FONT_HOSTS.has(url.hostname)) {
		event.respondWith(cacheFirst(request, FONT_CACHE));
		return;
	}
	if (url.origin !== self.location.origin) return;

	if (request.method === "POST" && url.pathname === "/share-target") {
		event.respondWith(receiveShare(request));
		return;
	}
	if (request.method !== "GET") return;

	if (request.mode === "navigate") {
		event.respondWith(page(event));
		return;
	}
	if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
		event.respondWith(cacheFirst(request));
	}
});

async function page(event) {
	const key = new URL(event.request.url);
	key.search = "";
	key.hash = "";
	try {
		const preloaded = await event.preloadResponse;
		const response = preloaded || (await fetch(event.request));
		// Remember real pages only: not a sign-in redirect, an error or another site.
		const type = response.headers.get("content-type") || "";
		if (response.ok && response.type === "basic" && !response.redirected && type.includes("text/html")) {
			const copy = response.clone();
			event.waitUntil(
				caches.open(PAGE_CACHE).then(async (cache) => {
					await cache.put(key.href, copy);
					const keys = await cache.keys();
					for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PAGES))) await cache.delete(k);
				}),
			);
		}
		return response;
	} catch {
		const saved = await caches.open(PAGE_CACHE).then((c) => c.match(key.href));
		return saved || offlinePage();
	}
}

async function cacheFirst(request, name = ASSET_CACHE) {
	const cache = await caches.open(name);
	const hit = await cache.match(request);
	if (hit) return hit;
	const response = await fetch(request);
	// Only keep real files: an Access sign-in redirect or an error must not stick.
	if (isFile(response)) {
		await cache.put(request, response.clone());
		trim(cache);
	}
	return response;
}

/**
 * A real built file: not an error, not a redirect (Access sign-in) and not an
 * HTML page served in its place. A page cached under a script's URL would
 * stop the app from starting until the cache is cleared.
 */
function isFile(response) {
	if (!response.ok || response.redirected || (response.type !== "basic" && response.type !== "cors")) return false;
	return !(response.headers.get("content-type") || "").includes("text/html");
}

async function trim(cache) {
	const keys = await cache.keys();
	for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(key);
}

async function receiveShare(request) {
	const form = await request.formData();
	const id = crypto.randomUUID();
	const cache = await caches.open(SHARE_CACHE);
	const text = (name) => {
		const v = form.get(name);
		return typeof v === "string" ? v : "";
	};
	const meta = { title: text("title"), text: text("text"), url: text("url"), files: [], at: Date.now() };
	let n = 0;
	for (const file of form.getAll("files")) {
		if (typeof file === "string") continue;
		const key = `/__share/${id}/${n++}`;
		await cache.put(
			key,
			new Response(file, {
				headers: { "content-type": file.type || "application/octet-stream", "x-filename": encodeURIComponent(file.name || "file") },
			}),
		);
		meta.files.push(key);
	}
	await cache.put(`/__share/${id}/meta`, Response.json(meta));
	const sep = SHARE_LANDING.includes("?") ? "&" : "?";
	return Response.redirect(`${SHARE_LANDING}${sep}share=${id}`, 303);
}

self.addEventListener("push", (event) => {
	let data = {};
	try {
		data = event.data ? event.data.json() : {};
	} catch {
		data = { body: event.data ? event.data.text() : "" };
	}
	const jobs = [
		self.registration.showNotification(data.title || APP_NAME, {
			body: data.body || "",
			tag: data.tag,
			icon: "/icons/icon-192.png",
			badge: "/icons/badge-96.png",
			timestamp: data.timestamp || Date.now(),
			// Buttons (Archive, Mark as read): each names the same-origin requests it makes.
			actions: Array.isArray(data.actions) ? data.actions.filter((a) => a && data.requests?.[a.action]).slice(0, 2) : [],
			data: { url: data.url || "/", requests: data.requests || {} },
		}),
	];
	if (typeof data.badge === "number" && self.navigator.setAppBadge) {
		jobs.push((data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {}));
	}
	event.waitUntil(Promise.all(jobs));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
	const requests = event.action ? event.notification.data?.requests?.[event.action] : null;
	if (Array.isArray(requests)) {
		// A button: do it without opening the app. If that fails (signed out), open the app instead.
		event.waitUntil(
			(async () => {
				try {
					for (const r of requests) {
						const url = new URL(r.url, self.location.origin);
						if (url.origin !== self.location.origin) throw new Error("cross-origin");
						const res = await fetch(url, {
							method: r.method || "POST",
							credentials: "same-origin",
							redirect: "error",
							headers: { "content-type": "application/json" },
							body: r.body === undefined ? undefined : JSON.stringify(r.body),
						});
						if (!res.ok) throw new Error(String(res.status));
					}
					const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
					for (const w of windows) w.postMessage({ type: "REFRESH" });
				} catch {
					await self.clients.openWindow(target);
				}
			})(),
		);
		return;
	}
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
			if (open) {
				await open.focus();
				// Let the app route in place; a full navigation is the fallback.
				open.postMessage({ type: "OPEN_URL", url: target });
				return;
			}
			await self.clients.openWindow(target);
		})(),
	);
});

function offlinePage() {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${APP_NAME} is offline</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f8fafd;color:#1f1f1f}
@media (prefers-color-scheme:dark){body{background:#1b1b1b;color:#e3e3e3}p{color:#a8a8a8}}
main{text-align:center;padding:24px}img{width:72px;height:72px;opacity:.9}h1{font-size:22px;font-weight:400;margin:16px 0 4px}p{margin:0 0 24px;color:#5f6368}
button{font:inherit;font-weight:500;border:0;border-radius:999px;padding:10px 24px;background:#0b57d0;color:#fff;cursor:pointer}</style></head>
<body><main><img src="/icons/icon-192.png" alt=""><h1>You're offline</h1><p>${APP_NAME} will reload when you're back online.</p><button onclick="location.reload()">Try again</button></main>
<script>addEventListener("online",()=>location.reload())</script></body></html>`;
	return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
