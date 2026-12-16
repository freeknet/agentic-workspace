import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { DAY_MS, isDayKey, isTimeZone } from "../shared/dates";
import { parseIcs, toIcs } from "../shared/ics";
import { CALENDAR_COLORS, MAX_IMPORT_BYTES, MAX_IMPORT_EVENTS, MAX_NAME, MAX_TEXT, MAX_TITLE } from "../shared/types";
import { errorStatus } from "./calendar-do";
import { sameOriginOnly } from "./same-origin";
import { type CalendarVariables, calendarStub, type Env } from "./types";

export const api = new Hono<{ Bindings: Env; Variables: CalendarVariables }>().basePath("/api");

api.onError((e, c) => {
	if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "Invalid request" }, 400);
	const { status, message } = errorStatus(e);
	if (status === 500) console.error("API error:", e);
	return c.json({ error: message }, status);
});

// CSRF: Access authenticates by cookie, so another site's form or fetch would
// carry it. Writes must come from this origin.
api.use("*", sameOriginOnly);

// Answers are one person's data: never kept by a cache or the browser.
api.use("*", async (c, next) => {
	await next();
	c.res.headers.set("Cache-Control", "private, no-store");
	c.res.headers.set("X-Content-Type-Options", "nosniff");
});

// Bodies are read only up to a limit (even without Content-Length); an import, a whole .ics file, may be bigger.
const tooBig = bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: "That request is too big" }, 413) });
const fileTooBig = bodyLimit({ maxSize: MAX_IMPORT_BYTES, onError: (c) => c.json({ error: "That file is too big (5 MB at most)" }, 413) });
// An undo sends back everything a delete removed: a series and up to thousands of its occurrences.
const restoreTooBig = bodyLimit({ maxSize: 32 * 1024 * 1024, onError: (c) => c.json({ error: "That request is too big" }, 413) });
api.use("*", async (c, next) => {
	if (c.req.method === "POST" && /\/import$/.test(c.req.path)) return fileTooBig(c, next);
	if (c.req.method === "POST" && /\/events\/restore$/.test(c.req.path)) return restoreTooBig(c, next);
	return tooBig(c, next);
});

/** The signed-in person's object; fails closed if the middleware didn't set an owner. */
function store(c: { env: Env; get: (k: "owner") => string | undefined }) {
	const owner = c.get("owner");
	if (!owner) throw new Error("[400] Not signed in");
	return calendarStub(c.env, owner);
}

async function body<T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
	const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
	if (!parsed.success) throw new Error(`[400] ${parsed.error.issues[0]?.message ?? "Invalid request"}`);
	return parsed.data;
}

const id = z.uuid();
const name = z.string().trim().min(1, "Give it a name").max(MAX_NAME);
const color = z
	.string()
	.regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour")
	.transform((s) => s.toLowerCase());
const instant = z.number().int().min(Date.UTC(1900, 0, 1)).max(Date.UTC(2200, 0, 1));
const dayKey = z.string().refine(isDayKey, "Use a YYYY-MM-DD date");

/** Settings the browser needs: where the other apps live, for the launcher. */
api.get("/config", (c) =>
	c.json({ mailUrl: c.env.MAIL_URL || null, driveUrl: c.env.DRIVE_URL || null, adminUrl: c.env.ADMIN_URL || null, colors: CALENDAR_COLORS }),
);

// ── calendars ──────────────────────────────────────────────────────

api.get("/calendars", async (c) => c.json({ calendars: await store(c).listCalendars() }));

api.post("/calendars", async (c) => {
	const b = await body(c, z.object({ name, color: color.optional() }));
	return c.json(await store(c).createCalendar(b.name, b.color), 201);
});

api.patch("/calendars/:id", async (c) => {
	const b = await body(c, z.object({ name: name.optional(), color: color.optional(), hidden: z.boolean().optional() }));
	return c.json(await store(c).updateCalendar(id.parse(c.req.param("id")), b));
});

api.delete("/calendars/:id", async (c) => c.json(await store(c).deleteCalendar(id.parse(c.req.param("id")))));

api.get("/calendars/:id/export.ics", async (c) => {
	const { calendar, events } = await store(c).exportCalendar(id.parse(c.req.param("id")));
	const file = `${calendar.name.replace(/[^\w .-]+/g, "_").trim() || "calendar"}.ics`;
	return new Response(toIcs(calendar.name, events), {
		headers: {
			"Content-Type": "text/calendar; charset=utf-8",
			"Content-Disposition": `attachment; filename="${file}"`,
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff",
		},
	});
});

/** Import an .ics file (the raw text as the body) into a calendar. ?tz= is the browser's zone, for floating times. */
api.post("/calendars/:id/import", async (c) => {
	const calendarId = id.parse(c.req.param("id"));
	const length = Number(c.req.header("content-length") ?? 0);
	if (length > MAX_IMPORT_BYTES) return c.json({ error: "That file is too big (5 MB at most)" }, 413);
	const body = await c.req.arrayBuffer();
	if (body.byteLength > MAX_IMPORT_BYTES) return c.json({ error: "That file is too big (5 MB at most)" }, 413);
	const text = new TextDecoder().decode(body);
	if (!/BEGIN:VCALENDAR/i.test(text)) return c.json({ error: "That isn't an iCalendar (.ics) file" }, 400);
	const asked = c.req.query("tz") ?? "";
	const tz = asked && isTimeZone(asked) ? asked : "UTC";
	const parsed = parseIcs(text, tz);
	if (parsed.events.length > MAX_IMPORT_EVENTS) return c.json({ error: `That file has more than ${MAX_IMPORT_EVENTS} events` }, 413);
	const r = await store(c).importEvents(calendarId, parsed.events);
	return c.json({ ...r, skipped: parsed.skipped + r.skipped, simplified: parsed.simplified, name: parsed.name });
});

// ── events ─────────────────────────────────────────────────────────

// Only rule characters (no spaces or line breaks); the server also rewrites the rule as it understood it.
const rrule = z.string().max(500).regex(/^(RRULE:)?[A-Za-z0-9=;,+-]*$/i, "That repeat rule isn't supported").nullable();
const tz = z.string().max(64).refine(isTimeZone, "Unknown time zone").nullable();
const eventFields = {
	calendar_id: id,
	title: z.string().trim().max(MAX_TITLE).transform((s) => s || "(No title)"),
	description: z.string().max(MAX_TEXT).optional(),
	location: z.string().trim().max(MAX_TITLE).optional(),
	all_day: z.boolean(),
	start: instant,
	end: instant,
	rrule: rrule.optional(),
	exdates: z.array(instant).max(1000).optional(),
	tz: tz.optional(),
};

/** Events and series that may touch [from, to) (ms). At most a ~13-month window. */
api.get("/events", async (c) => {
	const from = instant.parse(Number(c.req.query("from")));
	const to = instant.parse(Number(c.req.query("to")));
	if (to <= from || to - from > 400 * DAY_MS) return c.json({ error: "Ask for at most 400 days at a time" }, 400);
	return c.json({ events: await store(c).listEvents(from, to) });
});

api.get("/events/search", async (c) => c.json({ events: await store(c).searchEvents(z.string().max(200).parse(c.req.query("q") ?? "")) }));

api.get("/events/:id", async (c) => c.json(await store(c).getEvent(id.parse(c.req.param("id")))));

/** `override_of` makes the new event replace one occurrence of a series ("this event only"). */
api.post("/events", async (c) => {
	const { override_of, split_of, ...e } = await body(
		c,
		z.object({ ...eventFields, override_of: z.object({ series_id: id, occurrence: instant }).optional(), split_of: z.object({ series_id: id, from: instant }).optional() }),
	);
	return c.json(await store(c).createEvent(e, undefined, false, null, override_of, split_of), 201);
});

/** Undo a delete: the events exactly as DELETE returned them. */
const storedEvent = z.object({
	...eventFields,
	id,
	title: z.string().max(MAX_TITLE),
	description: z.string().max(MAX_TEXT),
	location: z.string().max(MAX_TITLE),
	all_day: z.union([z.literal(0), z.literal(1)]),
	rrule,
	exdates: z.array(instant).max(1000),
	tz,
	uid: z.string().min(1).max(255).regex(/^[^\u0000-\u001f\u007f]+$/),
	recurrence_id: instant.nullable(),
	created_at: z.number().int().nonnegative(),
	updated_at: z.number().int().nonnegative(),
});

api.post("/events/restore", async (c) => {
	const b = await body(c, z.object({ events: z.array(storedEvent).min(1).max(20_000) }));
	return c.json({ restored: await store(c).restoreEvents(b.events) });
});

api.patch("/events/:id", async (c) => c.json(await store(c).updateEvent(id.parse(c.req.param("id")), await body(c, z.object(eventFields).partial()))));

/** Remove one occurrence of a repeating event (its original start, ms). */
api.post("/events/:id/skip", async (c) => {
	const b = await body(c, z.object({ occurrence: instant }));
	return c.json(await store(c).skipOccurrence(id.parse(c.req.param("id")), b.occurrence));
});

/** Deletes an event (a series with its edited occurrences); answers with what went, for undo. */
api.delete("/events/:id", async (c) => {
	const deleted = await store(c).deleteEvent(id.parse(c.req.param("id")));
	return deleted ? c.json({ deleted }) : c.json({ error: "Event not found" }, 404);
});

// ── task lists ─────────────────────────────────────────────────────

api.get("/lists", async (c) => c.json({ lists: await store(c).listTaskLists() }));

api.post("/lists", async (c) => c.json(await store(c).createTaskList((await body(c, z.object({ name }))).name), 201));

api.patch("/lists/:id", async (c) => c.json(await store(c).renameTaskList(id.parse(c.req.param("id")), (await body(c, z.object({ name }))).name)));

api.delete("/lists/:id", async (c) => c.json(await store(c).deleteTaskList(id.parse(c.req.param("id")))));

api.delete("/lists/:id/completed", async (c) => c.json({ deleted: await store(c).clearCompleted(id.parse(c.req.param("id"))) }));

// ── tasks ──────────────────────────────────────────────────────────

api.get("/tasks/search", async (c) => c.json({ tasks: await store(c).searchTasks(z.string().max(200).parse(c.req.query("q") ?? "")) }));

const title = z.string().trim().min(1, "Give the task a title").max(MAX_TITLE);

/** ?list= one list; ?from=&to= (YYYY-MM-DD) tasks due in those days; neither: every task. */
api.get("/tasks", async (c) => {
	const s = store(c);
	const from = c.req.query("from");
	const to = c.req.query("to");
	if (from || to) return c.json({ tasks: await s.tasksDue(dayKey.parse(from), dayKey.parse(to)) });
	const list = c.req.query("list");
	return c.json({ tasks: await s.listTasks(list ? id.parse(list) : undefined) });
});

api.post("/tasks", async (c) => {
	const b = await body(c, z.object({ list_id: id, title, notes: z.string().max(MAX_TEXT).optional(), due: dayKey.nullable().optional(), starred: z.boolean().optional() }));
	return c.json(await store(c).createTask(b), 201);
});

api.patch("/tasks/:id", async (c) => {
	const b = await body(
		c,
		z.object({
			list_id: id.optional(),
			title: title.optional(),
			notes: z.string().max(MAX_TEXT).optional(),
			due: dayKey.nullable().optional(),
			completed: z.boolean().optional(),
			starred: z.boolean().optional(),
			position: z.number().min(-1e12).max(1e12).optional(),
		}),
	);
	return c.json(await store(c).updateTask(id.parse(c.req.param("id")), b));
});

api.delete("/tasks/:id", async (c) => {
	const ok = await store(c).deleteTask(id.parse(c.req.param("id")));
	return ok ? c.body(null, 204) : c.json({ error: "Task not found" }, 404);
});

api.get("/stats", async (c) => c.json(await store(c).stats()));
