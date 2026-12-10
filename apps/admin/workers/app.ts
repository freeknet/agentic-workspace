import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { createContext, createRequestHandler, RouterContextProvider } from "react-router";
import { identify } from "./access";
import { api } from "./api";
import { sameOriginOnly } from "./same-origin";
import type { Env, Vars } from "./types";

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

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

// Cloudflare Access: only a signed-in person may use the console. It fails
// closed: with no Access app configured (POLICY_AUD unset) nothing loads.
// ADMIN_EMAILS (comma-separated Access emails; a var or a secret) names the
// administrators, and is required: Access often admits people to Mail and
// Drive with the same policy, and they must not get the console with it.
app.use("*", async (c, next) => {
	if (import.meta.env.DEV) {
		c.set("identity", { email: "dev@localhost", name: "Local developer" });
		return next();
	}
	const { POLICY_AUD, TEAM_DOMAIN } = c.env;
	if (!POLICY_AUD || !TEAM_DOMAIN) return c.text("Cloudflare Access must be configured. Set POLICY_AUD and TEAM_DOMAIN.", 500);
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
	if (who.kind !== "user") return c.text("This Access identity may not use the admin console", 403);
	const allowed = (c.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
	if (!allowed.length) return c.text("Set ADMIN_EMAILS to the administrators' Access emails.", 403);
	if (!allowed.includes(who.email.toLowerCase())) return c.text("This account isn't an administrator", 403);
	c.set("identity", { email: who.email, name: typeof payload.name === "string" ? payload.name : null });
	return next();
});

app.use("*", sameOriginOnly);
app.route("/", api);

app.all("*", (c) => {
	const context = new RouterContextProvider();
	context.set(cloudflareContext, { env: c.env, ctx: c.executionCtx as ExecutionContext });
	return requestHandler(c.req.raw, context);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
