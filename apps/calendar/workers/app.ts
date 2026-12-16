import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { createContext, createRequestHandler, RouterContextProvider } from "react-router";
import { identify } from "./access";
import { api } from "./api";
import { sameOriginOnly } from "./same-origin";
import type { CalendarVariables, Env } from "./types";

/** Owner used when Access is skipped in local development (import.meta.env.DEV). */
const DEV_OWNER = "dev@local";

export { CalendarDO } from "./calendar-do";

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

const app = new Hono<{ Bindings: Env; Variables: CalendarVariables }>();

// Cloudflare Access: only a signed-in person (not a service token) may use the
// app. Their email picks their own Durable Object, so one account never sees
// another's calendars or tasks. Nothing here is public.
app.use("*", async (c, next) => {
	if (import.meta.env.DEV) {
		c.set("owner", DEV_OWNER);
		return next();
	}
	const { POLICY_AUD, TEAM_DOMAIN } = c.env;
	if (!POLICY_AUD || !TEAM_DOMAIN) {
		return c.text("Cloudflare Access must be configured in production. Set POLICY_AUD and TEAM_DOMAIN.", 500);
	}
	const token = c.req.header("cf-access-jwt-assertion");
	if (!token) return c.text("Missing required CF Access JWT", 403);
	let payload: JWTPayload;
	try {
		const { issuer, jwks } = jwksFor(TEAM_DOMAIN);
		({ payload } = await jwtVerify(token, jwks, { issuer, audience: POLICY_AUD, algorithms: ["RS256"], clockTolerance: 5 }));
	} catch {
		return c.text("Invalid or expired Access token", 403);
	}
	const who = identify(payload);
	if (who.kind !== "user") return c.text("This Access identity may not use this app", 403);
	const email = who.email.toLowerCase();
	// CALENDAR_USERS (comma-separated Access emails) limits who may open Calendar at all.
	const allowed = String(c.env.CALENDAR_USERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
	if (allowed.length && !allowed.includes(email)) return c.text("This account can't use Calendar", 403);
	c.set("owner", email);
	return next();
});

// CSRF: refuse cross-site writes anywhere in the app (api.ts repeats this so
// the API is covered on its own too).
app.use("*", sameOriginOnly);

// Clickjacking (no other site may frame the app), plus the usual hardening.
// The CSP leaves scripts alone (React Router inlines its hydration data) but
// stops <base> and form hijacks and plugins.
app.use("*", async (c, next) => {
	await next();
	const res = new Response(c.res.body, c.res);
	if (!res.headers.has("Content-Security-Policy")) res.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
	res.headers.set("X-Frame-Options", "DENY");
	res.headers.set("X-Content-Type-Options", "nosniff");
	res.headers.set("Referrer-Policy", "same-origin");
	res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
	if (!import.meta.env.DEV) res.headers.set("Strict-Transport-Security", "max-age=31536000");
	c.res = res;
});

app.route("/", api);

app.all("*", (c) => {
	const context = new RouterContextProvider();
	context.set(cloudflareContext, { env: c.env, ctx: c.executionCtx as ExecutionContext });
	return requestHandler(c.req.raw, context);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
