import { describe, expect, it } from "vitest";
import { buildCopy, buildReply, parseIcs, zonedTime } from "../shared/ics";

// A Google Calendar invite, shortened (folded description, quoted CN, alarm inside the event).
const INVITE = [
	"BEGIN:VCALENDAR",
	"PRODID:-//Google Inc//Google Calendar 70.9054//EN",
	"VERSION:2.0",
	"METHOD:REQUEST",
	"BEGIN:VEVENT",
	"DTSTART:20261203T170000Z",
	"DTEND:20261203T180000Z",
	"DTSTAMP:20261128T120000Z",
	'ORGANIZER;CN="Dana Reyes":mailto:dana@example.com',
	"UID:abc123@google.com",
	'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN="Lawrence":mailto:Lawrence@example.com',
	"ATTENDEE;PARTSTAT=ACCEPTED;CN=Dana Reyes:mailto:dana@example.com",
	"DESCRIPTION:Bring the build logs\\, please.\\nWe'll go over the failin",
	" g tests.",
	"LOCATION:Room 4\\; Main St",
	"SEQUENCE:2",
	"STATUS:CONFIRMED",
	"SUMMARY:Build review",
	"BEGIN:VALARM",
	"ACTION:DISPLAY",
	"DESCRIPTION:Reminder",
	"END:VALARM",
	"END:VEVENT",
	"END:VCALENDAR",
].join("\r\n");

describe("parseIcs", () => {
	it("reads an invite", () => {
		const ev = parseIcs(INVITE)!;
		expect(ev.method).toBe("REQUEST");
		expect(ev.summary).toBe("Build review");
		expect(ev.location).toBe("Room 4; Main St");
		expect(ev.description).toBe("Bring the build logs, please.\nWe'll go over the failing tests.");
		expect(ev.start?.toISOString()).toBe("2026-12-03T17:00:00.000Z");
		expect(ev.end?.toISOString()).toBe("2026-12-03T18:00:00.000Z");
		expect(ev.sequence).toBe(2);
		expect(ev.organizer).toEqual({ name: "Dana Reyes", email: "dana@example.com", status: null });
		expect(ev.attendees.map((a) => [a.email, a.status])).toEqual([
			["lawrence@example.com", "NEEDS-ACTION"],
			["dana@example.com", "ACCEPTED"],
		]);
		expect(ev.cancelled).toBe(false);
	});

	it("reads time zones, all-day events and durations", () => {
		const tz = parseIcs("BEGIN:VEVENT\nDTSTART;TZID=America/Chicago:20260710T090000\nDURATION:PT1H30M\nSUMMARY:x\nEND:VEVENT")!;
		expect(tz.start?.toISOString()).toBe("2026-07-10T14:00:00.000Z"); // CDT is UTC-5
		expect(tz.end?.toISOString()).toBe("2026-07-10T15:30:00.000Z");
		expect(tz.timeZone).toBe("America/Chicago");

		const outlook = parseIcs("BEGIN:VEVENT\nDTSTART;TZID=Eastern Standard Time:20261215T100000\nSUMMARY:x\nEND:VEVENT")!;
		expect(outlook.start?.toISOString()).toBe("2026-12-15T15:00:00.000Z"); // EST is UTC-5

		const day = parseIcs("BEGIN:VEVENT\nDTSTART;VALUE=DATE:20261224\nSUMMARY:Holiday\nEND:VEVENT")!;
		expect(day.allDay).toBe(true);
		expect(day.end!.getTime() - day.start!.getTime()).toBe(86_400_000);
	});

	it("notices cancellations and returns null without an event", () => {
		expect(parseIcs("BEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nUID:1\nSUMMARY:Gone\nEND:VEVENT\nEND:VCALENDAR")!.cancelled).toBe(true);
		expect(parseIcs("BEGIN:VCALENDAR\nEND:VCALENDAR")).toBeNull();
	});

	it("converts DST edges", () => {
		// 2026-03-08 is the US spring-forward day; 10:00 that morning is CDT.
		expect(zonedTime(2026, 3, 8, 10, 0, 0, "America/Chicago")?.toISOString()).toBe("2026-03-08T15:00:00.000Z");
		expect(zonedTime(2026, 3, 7, 10, 0, 0, "America/Chicago")?.toISOString()).toBe("2026-03-07T16:00:00.000Z");
		expect(zonedTime(2026, 1, 1, 0, 0, 0, "Not/AZone")).toBeNull();
	});
});

describe("buildReply", () => {
	it("answers with METHOD:REPLY, the same UID and sequence, and our PARTSTAT", () => {
		const ev = parseIcs(INVITE)!;
		const out = buildReply(ev, { email: "lawrence@example.com", name: "Lawrence" }, "ACCEPTED", new Date("2026-11-29T10:00:00Z"));
		expect(out).toContain("METHOD:REPLY\r\n");
		expect(out).toContain("UID:abc123@google.com\r\n");
		expect(out).toContain("SEQUENCE:2\r\n");
		expect(out).toContain("DTSTAMP:20261129T100000Z\r\n");
		expect(out).toContain('ORGANIZER;CN="Dana Reyes":mailto:dana@example.com');
		expect(out).toContain('ATTENDEE;PARTSTAT=ACCEPTED;CN="Lawrence":mailto:lawrence@example.com');
		// Reads back as the same event.
		expect(parseIcs(out)!.uid).toBe("abc123@google.com");
		for (const line of out.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
	});

	it("makes a copy for your own calendar", () => {
		const out = buildCopy(parseIcs(INVITE)!);
		expect(out).toContain("METHOD:PUBLISH");
		expect(out).toContain("SUMMARY:Build review");
		expect(out).not.toContain("ATTENDEE");
	});
});
