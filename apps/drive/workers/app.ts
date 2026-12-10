import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { createContext, createRequestHandler, RouterContextProvider } from "react-router";
import { identify } from "./access";
import { api } from "./api";
import { sameOriginOnly } from "./same-origin";
import { share } from "./share";
import type { Env } from "./types";

export { DriveDO } from "./drive-do";
export { DriveAdmin, DriveService } from "./service";

export const cloudflareContext = createContext<{ env: Env; ctx: ExecutionContext }>();

const requestHandler = createRequestHandler(() => import("virtual:react-router/server-build"), import.meta.env.MODE);

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function jwksFor(teamDomain: string) {
	const issuer = new URL(teamDomain).origin;
	const certs = new URL("/cdn-cgi/access/certs", issuer);
	let jwks = jwksCache.get(certs.href);
	if (!jwks) {
		jwks = createRemoteJWKSet(certs);
		jwksCache.set(certs.href, jwks);
	}
	return { issuer, jwks };
}

/** Share links are public (an Access Bypass app covers /s); the token is the credential. */
export function isPublicPath(path: string): boolean {
	return path.startsWith("/s/");
}

const app = new Hono<{ Bindings: Env }>();

// Cloudflare Access: only a signed-in person (not a service token) may use the app.
app.use("*", async (c, next) => {
	if (import.meta.env.DEV || isPublicPath(c.req.path)) return next();
	const { POLICY_AUD, TEAM_DOMAIN } = c.env;
	if (!POLICY_AUD || !TEAM_DOMAIN) {
		return c.text("Cloudflare Access must be configured in production. Set POLICY_AUD and TEAM_DOMAIN.", 500);
	}
	const token = c.req.header("cf-access-jwt-assertion");
	if (!token) return c.text("Missing required CF Access JWT", 403);
	let payload: JWTPayload;
	try {
		const { issuer, jwks } = jwksFor(TEAM_DOMAIN);
		({ payload } = await jwtVerify(token, jwks, { issuer, audience: POLICY_AUD }));
	} catch {
		return c.text("Invalid or expired Access token", 403);
	}
	const who = identify(payload);
	if (who.kind !== "user") return c.text("This Access identity may not use this app", 403);
	// Drive is one shared store: DRIVE_USERS (comma-separated Access emails) limits who may open it.
	const allowed = String((c.env as { DRIVE_USERS?: string }).DRIVE_USERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
	if (allowed.length && !allowed.includes(who.email.toLowerCase())) return c.text("This account can't use Drive", 403);
	return next();
});

// CSRF: refuse cross-site writes anywhere in the app (api.ts repeats this so
// the API is covered on its own too).
app.use("*", sameOriginOnly);

// Clickjacking: the app's own pages carry an Access session cookie, so no other
// site may frame them (and trick a signed-in user into clicking "Empty trash"
// or "Create link"). File and share-download responses set their own, stricter
// CSP in serveFile, so leave any response that already has one untouched.
app.use("*", async (c, next) => {
	await next();
	if (c.res.headers.has("Content-Security-Policy")) return;
	// Hono finalizes response headers as immutable, so re-wrap to add the guard.
	const res = new Response(c.res.body, c.res);
	res.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
	res.headers.set("X-Frame-Options", "DENY");
	c.res = res;
});

app.route("/", share);
app.route("/", api);

app.all("*", (c) => {
	const context = new RouterContextProvider();
	context.set(cloudflareContext, { env: c.env, ctx: c.executionCtx as ExecutionContext });
	return requestHandler(c.req.raw, context);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
