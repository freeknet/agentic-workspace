import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";


const BASE = "https://calendar.example.com";
const H = 3_600_000;
const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

/** `headers` may include `x-test-owner` to act as a particular person (see test/worker-entry.ts). */
async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
	const init: RequestInit = { method, headers: { ...headers } };
	if (typeof body === "string") init.body = body;
	else if (body !== undefined) {
		init.body = JSON.stringify(body);
		(init.headers as Record<string, string>)["Content-Type"] = "application/json";
	}
	const res = await SELF.fetch(BASE + path, init);
	const type = res.headers.get("content-type") ?? "";
	const data = type.includes("json") ? await res.json() : await res.text();
	return { status: res.status, data: data as T, headers: res.headers };
}

async function firstCalendar(headers?: Record<string, string>) {
	return (await call("GET", "/api/calendars", undefined, headers)).data.calendars[0];
}

async function firstList(headers?: Record<string, string>) {
	return (await call("GET", "/api/lists", undefined, headers)).data.lists[0];
}

describe("calendars", () => {
	it("starts with one calendar and one task list", async () => {
		const cals = (await call("GET", "/api/calendars")).data.calendars;
		expect(cals).toHaveLength(1);
		expect(cals[0]).toMatchObject({ name: "Calendar", hidden: 0 });
		expect((await call("GET", "/api/lists")).data.lists).toMatchObject([{ name: "My Tasks" }]);
	});

	it("creates, recolours, hides and deletes a calendar with its events", async () => {
		const work = (await call("POST", "/api/calendars", { name: " Work ", color: "#D50000" })).data;
		expect(work).toMatchObject({ name: "Work", color: "#d50000" });
		expect((await call("PATCH", `/api/calendars/${work.id}`, { hidden: true })).data.hidden).toBe(1);
		await call("POST", "/api/events", { calendar_id: work.id, title: "Standup", all_day: false, start: day(2027, 1, 4) + 9 * H, end: day(2027, 1, 4) + 10 * H });
		expect((await call("DELETE", `/api/calendars/${work.id}`)).data).toEqual({ deletedEvents: 1 });
		expect((await call("GET", `/api/events?from=${day(2027, 1, 1)}&to=${day(2027, 2, 1)}`)).data.events).toEqual([]);
	});

	it("keeps the last calendar", async () => {
		const cal = await firstCalendar();
		expect((await call("DELETE", `/api/calendars/${cal.id}`)).status).toBe(409);
	});

	it("rejects bad names and colours", async () => {
		expect((await call("POST", "/api/calendars", { name: "  " })).status).toBe(400);
		expect((await call("POST", "/api/calendars", { name: "x", color: "red" })).status).toBe(400);
	});
});

describe("events", () => {
	it("creates, lists by range, edits and deletes", async () => {
		const cal = await firstCalendar();
		const ev = (await call("POST", "/api/events", { calendar_id: cal.id, title: "  ", all_day: false, start: day(2027, 3, 1) + 9 * H, end: day(2027, 3, 1) + 10 * H, location: "Room 1" })).data;
		expect(ev).toMatchObject({ title: "(No title)", location: "Room 1", all_day: 0, rrule: null, exdates: [] });
		const march = (await call("GET", `/api/events?from=${day(2027, 3, 1)}&to=${day(2027, 4, 1)}`)).data.events;
		expect(march.map((e: any) => e.id)).toEqual([ev.id]);
		expect((await call("GET", `/api/events?from=${day(2027, 5, 1)}&to=${day(2027, 6, 1)}`)).data.events).toEqual([]);
		expect((await call("PATCH", `/api/events/${ev.id}`, { title: "Review" })).data.title).toBe("Review");
		expect((await call("DELETE", `/api/events/${ev.id}`)).status).toBe(200);
		expect((await call("GET", `/api/events/${ev.id}`)).status).toBe(404);
	});

	it("returns a repeating series for any range it reaches", async () => {
		const cal = await firstCalendar();
		const ev = (await call("POST", "/api/events", { calendar_id: cal.id, title: "Gym", all_day: true, start: day(2027, 1, 1), end: day(2027, 1, 2), rrule: "FREQ=WEEKLY" })).data;
		expect((await call("GET", `/api/events?from=${day(2030, 6, 1)}&to=${day(2030, 7, 1)}`)).data.events.map((e: any) => e.id)).toEqual([ev.id]);
		const skipped = (await call("POST", `/api/events/${ev.id}/skip`, { occurrence: day(2027, 1, 8) })).data;
		expect(skipped.exdates).toEqual([day(2027, 1, 8)]);
		// A series with an end stops showing up after it.
		await call("PATCH", `/api/events/${ev.id}`, { rrule: "FREQ=WEEKLY;COUNT=2" });
		expect((await call("GET", `/api/events?from=${day(2027, 3, 1)}&to=${day(2027, 4, 1)}`)).data.events).toEqual([]);
	});

	it("validates times, all-day bounds and repeat rules", async () => {
		const cal = await firstCalendar();
		const base = { calendar_id: cal.id, title: "x", all_day: false };
		expect((await call("POST", "/api/events", { ...base, start: day(2027, 1, 2), end: day(2027, 1, 1) })).status).toBe(400);
		expect((await call("POST", "/api/events", { ...base, all_day: true, start: day(2027, 1, 1) + H, end: day(2027, 1, 2) })).status).toBe(400);
		expect((await call("POST", "/api/events", { ...base, start: day(2027, 1, 1), end: day(2027, 1, 1) + H, rrule: "FREQ=SECONDLY" })).status).toBe(400);
		expect((await call("POST", "/api/events", { ...base, calendar_id: crypto.randomUUID(), start: day(2027, 1, 1), end: day(2027, 1, 1) + H })).status).toBe(404);
		expect((await call("GET", `/api/events?from=${day(2027, 1, 1)}&to=${day(2029, 1, 1)}`)).status).toBe(400);
	});

	it("searches titles, places and notes", async () => {
		const cal = await firstCalendar();
		await call("POST", "/api/events", { calendar_id: cal.id, title: "Dentist", location: "Main St", all_day: false, start: day(2027, 1, 1), end: day(2027, 1, 1) + H });
		await call("POST", "/api/events", { calendar_id: cal.id, title: "Lunch", description: "50% off", all_day: false, start: day(2027, 1, 2), end: day(2027, 1, 2) + H });
		expect((await call("GET", "/api/events/search?q=main")).data.events.map((e: any) => e.title)).toEqual(["Dentist"]);
		expect((await call("GET", "/api/events/search?q=50%25")).data.events.map((e: any) => e.title)).toEqual(["Lunch"]);
		expect((await call("GET", "/api/events/search?q=_")).data.events).toEqual([]);
	});
});

describe("ics", () => {
	const ICS = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"X-WR-CALNAME:Holidays",
		"BEGIN:VTIMEZONE",
		"TZID:America/Chicago",
		"BEGIN:STANDARD",
		"DTSTART:19701101T020000",
		"END:STANDARD",
		"END:VTIMEZONE",
		"BEGIN:VEVENT",
		"UID:one@example",
		"DTSTART;VALUE=DATE:20270101",
		"DTEND;VALUE=DATE:20270102",
		"SUMMARY:New Year\\, again",
		"END:VEVENT",
		"BEGIN:VEVENT",
		"UID:two@example",
		"DTSTART;TZID=America/Chicago:20270115T090000",
		"DURATION:PT1H30M",
		"SUMMARY:Planning with a very long title that has to be folded across lines when it is wr",
		" itten back out",
		"RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3",
		"EXDATE;TZID=America/Chicago:20270215T090000",
		"BEGIN:VALARM",
		"TRIGGER:-PT10M",
		"SUMMARY:alarm text is not the event's",
		"END:VALARM",
		"END:VEVENT",
		"BEGIN:VEVENT",
		"UID:two@example",
		"RECURRENCE-ID;TZID=America/Chicago:20270315T090000",
		"DTSTART;TZID=America/Chicago:20270315T100000",
		"SUMMARY:moved",
		"END:VEVENT",
		"BEGIN:VEVENT",
		"UID:three@example",
		"DTSTART:20270201T120000Z",
		"DTEND:20270201T130000Z",
		"RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU",
		"SUMMARY:Odd rule",
		"END:VEVENT",
		"END:VCALENDAR",
	].join("\r\n");

	it("imports events, updates them on re-import and exports them", async () => {
		const cal = await firstCalendar();
		const r = (await call("POST", `/api/calendars/${cal.id}/import?tz=UTC`, ICS)).data;
		// The moved occurrence (RECURRENCE-ID) is kept as its own event.
		expect(r).toMatchObject({ created: 4, updated: 0, skipped: 0, simplified: 1, name: "Holidays" });
		const events = (await call("GET", `/api/events?from=${day(2027, 1, 1)}&to=${day(2027, 3, 1)}`)).data.events;
		const ny = events.find((e: any) => e.uid === "one@example");
		expect(ny).toMatchObject({ title: "New Year, again", all_day: 1, start: day(2027, 1, 1), end: day(2027, 1, 2) });
		const plan = events.find((e: any) => e.uid === "two@example");
		expect(plan).toMatchObject({ start: Date.UTC(2027, 0, 15, 15), end: Date.UTC(2027, 0, 15, 16, 30), rrule: "FREQ=MONTHLY;COUNT=3", tz: "America/Chicago", exdates: [Date.UTC(2027, 1, 15, 15), Date.UTC(2027, 2, 15, 14)] });
		expect(plan.title).toContain("written back out");
		expect(events.find((e: any) => e.uid === "three@example").rrule).toBeNull();

		expect((await call("POST", `/api/calendars/${cal.id}/import`, ICS)).data).toMatchObject({ created: 0, updated: 4 });

		const out = await call("GET", `/api/calendars/${cal.id}/export.ics`);
		expect(out.headers.get("content-type")).toContain("text/calendar");
		expect(out.data).toContain("SUMMARY:New Year\\, again");
		expect(out.data).toContain("DTSTART;VALUE=DATE:20270101");
		expect(out.data).toContain("RRULE:FREQ=MONTHLY;COUNT=3");
		expect(out.data).toContain("EXDATE;TZID=America/Chicago:20270215T090000");
		expect(out.data).toContain("RECURRENCE-ID;TZID=America/Chicago:20270315T090000");
		expect((out.data as string).split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
	});

	it("refuses things that aren't calendars", async () => {
		const cal = await firstCalendar();
		expect((await call("POST", `/api/calendars/${cal.id}/import`, "hello")).status).toBe(400);
	});
});

describe("tasks", () => {
	it("adds tasks on top, completes, reopens and clears them", async () => {
		const list = await firstList();
		const a = (await call("POST", "/api/tasks", { list_id: list.id, title: "First" })).data;
		const b = (await call("POST", "/api/tasks", { list_id: list.id, title: "Second", due: "2027-01-05", notes: "n" })).data;
		expect((await call("GET", `/api/tasks?list=${list.id}`)).data.tasks.map((t: any) => t.title)).toEqual(["Second", "First"]);
		const done = (await call("PATCH", `/api/tasks/${b.id}`, { completed: true })).data;
		expect(done.completed_at).toBeTypeOf("number");
		expect((await call("GET", `/api/tasks?list=${list.id}`)).data.tasks.map((t: any) => t.title)).toEqual(["First", "Second"]);
		expect((await call("PATCH", `/api/tasks/${b.id}`, { completed: false })).data.completed_at).toBeNull();
		await call("PATCH", `/api/tasks/${a.id}`, { completed: true });
		expect((await call("DELETE", `/api/lists/${list.id}/completed`)).data).toEqual({ deleted: 1 });
		expect((await call("GET", "/api/tasks?from=2027-01-01&to=2027-01-31")).data.tasks.map((t: any) => t.id)).toEqual([b.id]);
	});

	it("moves tasks between lists and deletes a list with its tasks", async () => {
		const home = await firstList();
		const errands = (await call("POST", "/api/lists", { name: "Errands" })).data;
		const t = (await call("POST", "/api/tasks", { list_id: home.id, title: "Milk" })).data;
		expect((await call("PATCH", `/api/tasks/${t.id}`, { list_id: errands.id, starred: true })).data).toMatchObject({ list_id: errands.id, starred: 1 });
		expect((await call("PATCH", `/api/lists/${errands.id}`, { name: "Shop" })).data.name).toBe("Shop");
		expect((await call("DELETE", `/api/lists/${errands.id}`)).data).toEqual({ deletedTasks: 1 });
		expect((await call("DELETE", `/api/lists/${home.id}`)).status).toBe(409);
	});

	it("validates titles and due dates", async () => {
		const list = await firstList();
		expect((await call("POST", "/api/tasks", { list_id: list.id, title: " " })).status).toBe(400);
		expect((await call("POST", "/api/tasks", { list_id: list.id, title: "x", due: "2027-02-30" })).status).toBe(400);
		expect((await call("POST", "/api/tasks", { list_id: crypto.randomUUID(), title: "x" })).status).toBe(404);
	});
});

describe("isolation", () => {
	it("keeps each person's calendars and tasks apart", async () => {
		const alice = { "x-test-owner": "alice@test" };
		const bob = { "x-test-owner": "bob@test" };
		const aCal = await firstCalendar(alice);
		const ev = (await call("POST", "/api/events", { calendar_id: aCal.id, title: "Secret", all_day: true, start: day(2027, 1, 1), end: day(2027, 1, 2) }, alice)).data;
		const aList = await firstList(alice);
		const task = (await call("POST", "/api/tasks", { list_id: aList.id, title: "Hidden" }, alice)).data;

		expect((await firstCalendar(bob)).id).not.toBe(aCal.id);
		expect((await call("GET", `/api/events?from=${day(2026, 12, 1)}&to=${day(2027, 2, 1)}`, undefined, bob)).data.events).toEqual([]);
		expect((await call("GET", `/api/events/${ev.id}`, undefined, bob)).status).toBe(404);
		expect((await call("PATCH", `/api/events/${ev.id}`, { title: "x" }, bob)).status).toBe(404);
		expect((await call("DELETE", `/api/events/${ev.id}`, undefined, bob)).status).toBe(404);
		expect((await call("POST", "/api/events", { calendar_id: aCal.id, title: "x", all_day: true, start: day(2027, 1, 1), end: day(2027, 1, 2) }, bob)).status).toBe(404);
		expect((await call("PATCH", `/api/tasks/${task.id}`, { completed: true }, bob)).status).toBe(404);
		expect((await call("GET", "/api/tasks", undefined, bob)).data.tasks).toEqual([]);
		expect((await call("GET", `/api/events/${ev.id}`, undefined, alice)).data.title).toBe("Secret");
	});

	it("refuses cross-site writes", async () => {
		const res = await SELF.fetch(`${BASE}/api/lists`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ name: "x" }) });
		expect(res.status).toBe(403);
	});
});

describe("review fixes", () => {
	const wrap = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");

	it("skips events it can't keep instead of failing the import", async () => {
		const cal = await firstCalendar();
		const ics = wrap(
			"BEGIN:VEVENT", "UID:ok@x", "DTSTART;VALUE=DATE:20270301", "SUMMARY:Fine", "END:VEVENT",
			"BEGIN:VEVENT", "UID:old@x", "DTSTART:18500101T000000Z", "DTEND:18500101T010000Z", "SUMMARY:Too old", "END:VEVENT",
		);
		const r = await call("POST", `/api/calendars/${cal.id}/import?tz=UTC`, ics);
		expect(r.status).toBe(200);
		expect(r.data).toMatchObject({ created: 1, skipped: 1 });
	});

	it("reads Outlook's Windows zone names and date-only UNTIL", async () => {
		const cal = await firstCalendar();
		const ics = wrap(
			"BEGIN:VEVENT", "UID:win@x", "DTSTART;TZID=W. Europe Standard Time:20270115T090000", "DTEND;TZID=W. Europe Standard Time:20270115T100000",
			"RRULE:FREQ=DAILY;UNTIL=20270117", "SUMMARY:Standup", "END:VEVENT",
		);
		await call("POST", `/api/calendars/${cal.id}/import?tz=America/New_York`, ics);
		const ev = (await call("GET", `/api/events/search?q=Standup`)).data.events[0];
		expect(ev.start).toBe(Date.UTC(2027, 0, 15, 8));
		expect(ev.tz).toBe("Europe/Berlin");
		// The 17th ends at midnight in the event's own zone (Berlin), 23:00 UTC.
		expect(ev.rrule).toBe("FREQ=DAILY;UNTIL=20270117T225959Z");
	});

	it("measures the import limit in bytes and bounds task positions", async () => {
		const cal = await firstCalendar();
		const big = `BEGIN:VCALENDAR\r\nX-PAD:${"é".repeat(2_700_000)}\r\nEND:VCALENDAR`;
		expect((await call("POST", `/api/calendars/${cal.id}/import`, big)).status).toBe(413);
		const list = await firstList();
		const task = (await call("POST", "/api/tasks", { list_id: list.id, title: "x" })).data;
		expect((await call("PATCH", `/api/tasks/${task.id}`, { position: 1e300 })).status).toBe(400);
	});
});


describe("occurrence overrides, time zones and search", () => {
	const wrap = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
	const range = `from=${day(2027, 3, 1)}&to=${day(2027, 5, 1)}`;

	it("imports moved and cancelled occurrences, re-imports without duplicates, exports them back", async () => {
		const cal = (await call("POST", "/api/calendars", { name: "Imported" })).data;
		const ics = wrap(
			// Overrides may come before their series.
			"BEGIN:VEVENT", "UID:weekly@x", "RECURRENCE-ID;TZID=Europe/Berlin:20270329T090000", "DTSTART;TZID=Europe/Berlin:20270330T140000", "DTEND;TZID=Europe/Berlin:20270330T150000", "SUMMARY:Sync (moved)", "END:VEVENT",
			"BEGIN:VEVENT", "UID:weekly@x", "DTSTART;TZID=Europe/Berlin:20270322T090000", "DTEND;TZID=Europe/Berlin:20270322T100000", "RRULE:FREQ=WEEKLY;COUNT=4", "SUMMARY:Sync", "END:VEVENT",
			"BEGIN:VEVENT", "UID:weekly@x", "RECURRENCE-ID;TZID=Europe/Berlin:20270405T090000", "DTSTART;TZID=Europe/Berlin:20270405T090000", "STATUS:CANCELLED", "SUMMARY:Sync", "END:VEVENT",
		);
		const r = await call("POST", `/api/calendars/${cal.id}/import?tz=UTC`, ics);
		expect(r.data).toMatchObject({ created: 2, skipped: 0 });
		const mine = async () => (await call("GET", `/api/events?${range}`)).data.events.filter((e: any) => e.calendar_id === cal.id);
		let events = await mine();
		const series = events.find((e: any) => e.rrule);
		const moved = events.find((e: any) => !e.rrule);
		expect(series).toMatchObject({ tz: "Europe/Berlin", start: Date.UTC(2027, 2, 22, 8), recurrence_id: null });
		// The 29th is after DST starts (28 March), so 09:00 in Berlin is 07:00 UTC.
		expect(series.exdates.sort()).toEqual([Date.UTC(2027, 2, 29, 7), Date.UTC(2027, 3, 5, 7)]);
		expect(moved).toMatchObject({ uid: "weekly@x", recurrence_id: Date.UTC(2027, 2, 29, 7), start: Date.UTC(2027, 2, 30, 12), title: "Sync (moved)" });

		// The same file again changes nothing.
		expect((await call("POST", `/api/calendars/${cal.id}/import?tz=UTC`, ics)).data).toMatchObject({ created: 0 });
		expect(await mine()).toHaveLength(2);

		const out = (await call("GET", `/api/calendars/${cal.id}/export.ics`)).data as string;
		expect(out).toContain("BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin");
		expect(out).toContain("TZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200");
		expect(out).toContain("DTSTART;TZID=Europe/Berlin:20270322T090000");
		expect(out).toContain("RECURRENCE-ID;TZID=Europe/Berlin:20270329T090000");
		expect(out).toContain("EXDATE;TZID=Europe/Berlin:20270405T090000");

		// Deleting the series takes its moved occurrence along; undo brings both back.
		const del = await call("DELETE", `/api/events/${series.id}`);
		expect(del.data.deleted.map((e: any) => e.id).sort()).toEqual([series.id, moved.id].sort());
		expect(await mine()).toEqual([]);
		expect((await call("POST", "/api/events/restore", { events: del.data.deleted })).data).toEqual({ restored: 2 });
		events = await mine();
		expect(events.map((e: any) => e.id).sort()).toEqual([series.id, moved.id].sort());
	});

	it("links a 'this event only' edit to its series", async () => {
		const cal = await firstCalendar();
		const s = (await call("POST", "/api/events", { calendar_id: cal.id, title: "Daily", all_day: false, start: day(2027, 3, 1) + 9 * H, end: day(2027, 3, 1) + 10 * H, rrule: "FREQ=DAILY;COUNT=5", tz: "America/New_York" })).data;
		expect(s.tz).toBe("America/New_York");
		const occurrence = day(2027, 3, 3) + 9 * H;
		const o = await call("POST", "/api/events", { calendar_id: cal.id, title: "Daily (late)", all_day: false, start: occurrence + 2 * H, end: occurrence + 3 * H, override_of: { series_id: s.id, occurrence } });
		expect(o.status).toBe(201);
		expect(o.data).toMatchObject({ uid: s.uid, recurrence_id: occurrence, rrule: null });
		expect((await call("GET", `/api/events/${s.id}`)).data.exdates).toEqual([occurrence]);
		expect((await call("DELETE", `/api/events/${s.id}`)).data.deleted).toHaveLength(2);
		expect((await call("GET", `/api/events/${o.data.id}`)).status).toBe(404);
	});

	it("searches whatever the case or accents, in events and tasks", async () => {
		const cal = await firstCalendar();
		await call("POST", "/api/events", { calendar_id: cal.id, title: "Ärger im Büro", all_day: true, start: day(2027, 6, 1), end: day(2027, 6, 2) });
		for (const q of ["ärger", "ÄRGER", "arger", "büro BURO"]) {
			expect((await call("GET", `/api/events/search?q=${encodeURIComponent(q)}`)).data.events.map((e: any) => e.title)).toEqual(["Ärger im Büro"]);
		}
		const list = await firstList();
		await call("POST", "/api/tasks", { list_id: list.id, title: "Überweisung", notes: "Miete für Café" });
		expect((await call("GET", `/api/tasks/search?q=${encodeURIComponent("café")}`)).data.tasks.map((t: any) => t.title)).toEqual(["Überweisung"]);
		expect((await call("GET", "/api/tasks/search?q=uberweisung")).data.tasks[0]).not.toHaveProperty("search");
	});
});

describe("hardening", () => {
	it("refuses rules that could smuggle lines into an export", async () => {
		const cal = await firstCalendar();
		const base = { calendar_id: cal.id, title: "x", all_day: false, start: day(2027, 1, 4) + 9 * H, end: day(2027, 1, 4) + 10 * H };
		expect((await call("POST", "/api/events", { ...base, rrule: "FREQ=DAILY;INTERVAL=2\r\nATTENDEE:mailto:x@example.com" })).status).toBe(400);
		expect((await call("POST", "/api/events", { ...base, rrule: "FREQ=DAILY;INTERVAL= 2" })).status).toBe(400);
		// Accepted rules are stored the way this app writes them.
		expect((await call("POST", "/api/events", { ...base, rrule: "rrule:freq=weekly;byday=we,mo" })).data.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE");
		expect((await call("POST", "/api/events", { ...base, tz: "Mars/Olympus" })).status).toBe(400);
	});

	it("caps JSON bodies and sends hardening headers", async () => {
		const res = await call("POST", "/api/lists", { name: "x".repeat(300_000) });
		expect(res.status).toBe(413);
		const ok = await call("GET", "/api/calendars");
		expect(ok.headers.get("cache-control")).toBe("private, no-store");
		expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
	});

	it("falls back to UTC for an unknown import zone", async () => {
		const cal = await firstCalendar();
		const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:float@x", "DTSTART:20270301T090000", "SUMMARY:Floating", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
		const r = await call("POST", `/api/calendars/${cal.id}/import?tz=${encodeURIComponent("Not/AZone")}`, ics);
		expect(r.status).toBe(200);
		expect((await call("GET", "/api/events/search?q=Floating")).data.events[0].start).toBe(Date.UTC(2027, 2, 1, 9));
	});
});

describe("second review fixes", () => {
	const t0 = day(2028, 3, 6) + 9 * H;
	async function seriesWithOverride(cal: { id: string }, rrule = "FREQ=DAILY;COUNT=10") {
		const s = (await call("POST", "/api/events", { calendar_id: cal.id, title: "Series", all_day: false, start: t0, end: t0 + H, rrule, tz: "UTC" })).data;
		const occurrence = t0 + 2 * 86_400_000;
		const o = (await call("POST", "/api/events", { calendar_id: cal.id, title: "Moved", all_day: false, start: occurrence + H, end: occurrence + 2 * H, tz: "UTC", override_of: { series_id: s.id, occurrence } })).data;
		return { s, o, occurrence };
	}

	it("moves edited occurrences with their series, and deletes them with it even if it stopped repeating", async () => {
		const a = (await call("POST", "/api/calendars", { name: "A" })).data;
		const b = (await call("POST", "/api/calendars", { name: "B" })).data;
		const { s, o } = await seriesWithOverride(a);
		await call("PATCH", `/api/events/${s.id}`, { calendar_id: b.id });
		expect((await call("GET", `/api/events/${o.id}`)).data.calendar_id).toBe(b.id);
		await call("PATCH", `/api/events/${s.id}`, { rrule: null });
		expect((await call("DELETE", `/api/events/${s.id}`)).data.deleted).toHaveLength(2);
	});

	it("moves edited occurrences to the new series on a 'this and following' split, and drops the rest at the cut", async () => {
		const cal = (await call("POST", "/api/calendars", { name: "Split" })).data;
		const { s, o, occurrence } = await seriesWithOverride(cal);
		const from = t0 + 86_400_000;
		const next = (await call("POST", "/api/events", { calendar_id: cal.id, title: "Series v2", all_day: false, start: from, end: from + H, rrule: "FREQ=DAILY;COUNT=9", tz: "UTC", split_of: { series_id: s.id, from } })).data;
		expect(next.exdates).toEqual([occurrence]);
		await call("PATCH", `/api/events/${s.id}`, { rrule: `FREQ=DAILY;UNTIL=${new Date(from - 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}` });
		expect((await call("GET", `/api/events/${o.id}`)).data.uid).toBe(next.uid);

		// A cut with no new series ("delete this and following") takes the later edits with it.
		const other = await seriesWithOverride(cal);
		await call("PATCH", `/api/events/${other.s.id}`, { rrule: `FREQ=DAILY;UNTIL=${new Date(t0 + 86_400_000 - 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}` });
		expect((await call("GET", `/api/events/${other.o.id}`)).status).toBe(404);
	});

	it("undoes a big delete, keeps skips for edits on re-import, and never restores a duplicate UID", async () => {
		const cal = (await call("POST", "/api/calendars", { name: "Undo" })).data;
		const { s, o, occurrence } = await seriesWithOverride(cal);
		const deleted = (await call("DELETE", `/api/events/${s.id}`)).data.deleted;
		const padded = deleted.map((e: any) => ({ ...e, description: "x".repeat(8000) }));
		expect((await call("POST", "/api/events/restore", { events: padded })).status).toBe(200);
		expect((await call("GET", `/api/events/${o.id}`)).status).toBe(200);

		// Re-importing the series from a file that doesn't know the edit keeps skipping its occurrence.
		const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
		const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", `UID:${s.uid}`, `DTSTART:${stamp(t0)}`, `DTEND:${stamp(t0 + H)}`, "RRULE:FREQ=DAILY;COUNT=10", "SUMMARY:Series", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
		await call("POST", `/api/calendars/${cal.id}/import`, ics);
		expect((await call("GET", `/api/events/${s.id}`)).data.exdates).toContain(occurrence);

		// Undoing a delete after something else took the UID keeps the newcomer only.
		const gone = (await call("DELETE", `/api/events/${s.id}`)).data.deleted;
		await call("POST", `/api/calendars/${cal.id}/import`, ics);
		expect((await call("POST", "/api/events/restore", { events: gone })).data.restored).toBe(1);
	});

	it("refuses an override for an instant outside the series", async () => {
		const cal = await firstCalendar();
		const s = (await call("POST", "/api/events", { calendar_id: cal.id, title: "S", all_day: false, start: t0, end: t0 + H, rrule: "FREQ=DAILY;COUNT=2", tz: "UTC" })).data;
		const r = await call("POST", "/api/events", { calendar_id: cal.id, title: "x", all_day: false, start: t0, end: t0 + H, override_of: { series_id: s.id, occurrence: t0 - 86_400_000 } });
		expect(r.status).toBe(400);
	});
});
