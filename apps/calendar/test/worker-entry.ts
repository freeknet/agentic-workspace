// Test entry for @cloudflare/vitest-plugin. The production entry (workers/app.ts)
// imports the React Router server build, which only exists inside Vite, and
// enforces Access; tests drive the API directly.
//
// Access isn't run here, so this stands in for the one thing app.ts's auth
// middleware gives the API: the request's owner. Tests send `x-test-owner` to
// act as a particular person (default "user@test").
import { Hono } from "hono";
import { api } from "../workers/api";
import type { CalendarVariables, Env } from "../workers/types";

export { CalendarDO } from "../workers/calendar-do";

const app = new Hono<{ Bindings: Env; Variables: CalendarVariables }>();
app.use("*", async (c, next) => {
	c.set("owner", (c.req.header("x-test-owner") ?? "user@test").toLowerCase());
	return next();
});
app.route("/", api);

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
