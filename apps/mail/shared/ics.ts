/**
 * Calendar invites (iCalendar, RFC 5545): just enough to show an invite the
 * way Gmail does and to answer it. Reads the first VEVENT of a text/calendar
 * part; builds the METHOD:REPLY an organiser's calendar reads as an RSVP.
 */

export interface IcsPerson {
	name: string | null;
	email: string | null;
	/** NEEDS-ACTION, ACCEPTED, TENTATIVE, DECLINED… */
	status?: string | null;
}

export interface IcsEvent {
	/** REQUEST (an invite), CANCEL, REPLY, PUBLISH… */
	method: string | null;
	uid: string | null;
	sequence: number;
	summary: string;
	description: string;
	location: string;
	start: Date | null;
	end: Date | null;
	allDay: boolean;
	/** The time zone the organiser wrote the times in, if it isn't UTC or local. */
	timeZone: string | null;
	recurring: boolean;
	cancelled: boolean;
	organizer: IcsPerson | null;
	attendees: IcsPerson[];
	/** The raw lines, so a reply can repeat DTSTART and friends exactly. */
	raw: Record<string, string>;
}

export type Rsvp = "ACCEPTED" | "TENTATIVE" | "DECLINED";

interface Prop {
	name: string;
	params: Record<string, string>;
	value: string;
	line: string;
}

/** Long lines are folded onto the next line starting with a space or tab. */
function unfold(text: string): string[] {
	return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter(Boolean);
}

function parseLine(line: string): Prop | null {
	// NAME;PARAM=value;PARAM="quoted:value":VALUE — the first colon outside quotes ends the name.
	let quoted = false;
	let colon = -1;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (c === '"') quoted = !quoted;
		else if (c === ":" && !quoted) {
			colon = i;
			break;
		}
	}
	if (colon < 0) return null;
	const [name, ...rest] = line.slice(0, colon).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
	const params: Record<string, string> = {};
	for (const p of rest) {
		const eq = p.indexOf("=");
		if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
	}
	return { name: name.toUpperCase(), params, value: line.slice(colon + 1), line };
}

const unescapeText = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

function person(p: Prop | undefined): IcsPerson | null {
	if (!p) return null;
	const email = p.value.replace(/^mailto:/i, "").trim() || null;
	return { name: p.params.CN?.trim() || null, email: email?.toLowerCase() ?? null, status: p.params.PARTSTAT?.toUpperCase() ?? null };
}

/** Wall-clock time in a named zone → the real instant (Intl does the zone rules). */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): Date | null {
	let fmt: Intl.DateTimeFormat;
	try {
		fmt = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
	} catch {
		return null; // Not an IANA name (Outlook writes "Pacific Standard Time").
	}
	const wanted = Date.UTC(y, mo - 1, d, h, mi, s);
	let guess = wanted;
	// Two passes settle the offset, DST edges included.
	for (let i = 0; i < 2; i++) {
		const parts = Object.fromEntries(fmt.formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
		const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
		guess += wanted - shown;
	}
	return new Date(guess);
}

/** Common Windows zone names Outlook and Exchange use, to their IANA equivalent. */
const WINDOWS_ZONES: Record<string, string> = {
	"Eastern Standard Time": "America/New_York",
	"Central Standard Time": "America/Chicago",
	"Mountain Standard Time": "America/Denver",
	"US Mountain Standard Time": "America/Phoenix",
	"Pacific Standard Time": "America/Los_Angeles",
	"Alaskan Standard Time": "America/Anchorage",
	"Hawaiian Standard Time": "Pacific/Honolulu",
	"GMT Standard Time": "Europe/London",
	"W. Europe Standard Time": "Europe/Berlin",
	"Romance Standard Time": "Europe/Paris",
	"Central Europe Standard Time": "Europe/Budapest",
	"India Standard Time": "Asia/Kolkata",
	"China Standard Time": "Asia/Shanghai",
	"Tokyo Standard Time": "Asia/Tokyo",
	"AUS Eastern Standard Time": "Australia/Sydney",
	UTC: "UTC",
};

function parseDate(p: Prop | undefined): { date: Date | null; allDay: boolean; zone: string | null } {
	if (!p) return { date: null, allDay: false, zone: null };
	const v = p.value.trim();
	const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
	if (!m) return { date: null, allDay: false, zone: null };
	const [, y, mo, d, h, mi, s, z] = m;
	if (!h || p.params.VALUE === "DATE") return { date: new Date(+y, +mo - 1, +d), allDay: true, zone: null };
	if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0))), allDay: false, zone: null };
	const tzid = p.params.TZID?.replace(/^\//, "");
	if (tzid) {
		const zone = WINDOWS_ZONES[tzid] ?? tzid;
		const date = zonedTime(+y, +mo, +d, +h, +mi, +(s ?? 0), zone);
		if (date) return { date, allDay: false, zone };
	}
	// Floating time: the same clock time wherever you are.
	return { date: new Date(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)), allDay: false, zone: tzid ?? null };
}

/** The first event in a calendar part, or null if there isn't one. */
export function parseIcs(text: string): IcsEvent | null {
	const lines = unfold(text);
	let method: string | null = null;
	let inEvent = false;
	let depth = 0; // VALARM etc. inside the event
	let done = false;
	const props: Prop[] = [];
	for (const line of lines) {
		const p = parseLine(line);
		if (!p) continue;
		if (p.name === "BEGIN") {
			if (p.value.toUpperCase() === "VEVENT" && !inEvent && !done) inEvent = true;
			else if (inEvent) depth++;
			continue;
		}
		if (p.name === "END") {
			if (inEvent && depth > 0) depth--;
			else if (inEvent && p.value.toUpperCase() === "VEVENT") {
				inEvent = false;
				done = true;
			}
			continue;
		}
		if (!inEvent && p.name === "METHOD") method = p.value.trim().toUpperCase();
		if (inEvent && depth === 0) props.push(p);
	}
	if (!props.length) return null;
	const one = (n: string) => props.find((p) => p.name === n);
	const start = parseDate(one("DTSTART"));
	let end = parseDate(one("DTEND")).date;
	if (!end && start.date) {
		const dur = one("DURATION")?.value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/);
		const ms = dur ? (((+(dur[1] ?? 0) * 7 + +(dur[2] ?? 0)) * 24 + +(dur[3] ?? 0)) * 60 + +(dur[4] ?? 0)) * 60_000 : start.allDay ? 86_400_000 : 0;
		end = ms ? new Date(start.date.getTime() + ms) : null;
	}
	const raw: Record<string, string> = {};
	for (const p of props) if (!(p.name in raw)) raw[p.name] = p.line;
	const status = one("STATUS")?.value.trim().toUpperCase();
	return {
		method,
		uid: one("UID")?.value.trim() ?? null,
		sequence: Number.parseInt(one("SEQUENCE")?.value ?? "0", 10) || 0,
		summary: unescapeText(one("SUMMARY")?.value ?? "").trim() || "(no title)",
		description: unescapeText(one("DESCRIPTION")?.value ?? "").trim(),
		location: unescapeText(one("LOCATION")?.value ?? "").trim(),
		start: start.date,
		end,
		allDay: start.allDay,
		timeZone: start.zone,
		recurring: !!one("RRULE"),
		cancelled: method === "CANCEL" || status === "CANCELLED",
		organizer: person(one("ORGANIZER")),
		attendees: props.filter((p) => p.name === "ATTENDEE").map((p) => person(p)!).filter((a) => a.email),
		raw,
	};
}

/** Lines over 75 octets are folded, as the spec asks. */
function fold(line: string): string {
	const out: string[] = [];
	let rest = line;
	while (rest.length > 74) {
		out.push(rest.slice(0, 74));
		rest = ` ${rest.slice(74)}`;
	}
	out.push(rest);
	return out.join("\r\n");
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** The RSVP an organiser's calendar applies: METHOD:REPLY with your PARTSTAT. */
export function buildReply(ev: IcsEvent, me: { email: string; name?: string | null }, answer: Rsvp, now = new Date()): string {
	const keep = ["DTSTART", "DTEND", "DURATION", "RECURRENCE-ID", "ORGANIZER", "SUMMARY", "LOCATION"].map((n) => ev.raw[n]).filter(Boolean);
	const cn = me.name ? `;CN="${me.name.replace(/"/g, "")}"` : "";
	const lines = [
		"BEGIN:VCALENDAR",
		"PRODID:-//agentic-workspace//Mail//EN",
		"VERSION:2.0",
		"CALSCALE:GREGORIAN",
		"METHOD:REPLY",
		"BEGIN:VEVENT",
		`UID:${ev.uid ?? ""}`,
		`DTSTAMP:${stamp(now)}`,
		`SEQUENCE:${ev.sequence}`,
		...keep,
		`ATTENDEE;PARTSTAT=${answer}${cn}:mailto:${me.email}`,
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** A plain copy to add to your own calendar (METHOD:PUBLISH, no attendees). */
export function buildCopy(ev: IcsEvent, now = new Date()): string {
	const keep = ["DTSTART", "DTEND", "DURATION", "RRULE", "LOCATION", "DESCRIPTION", "URL"].map((n) => ev.raw[n]).filter(Boolean);
	const lines = [
		"BEGIN:VCALENDAR",
		"PRODID:-//agentic-workspace//Mail//EN",
		"VERSION:2.0",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${ev.uid ?? `${stamp(now)}-${crypto.randomUUID()}@agentic-workspace`}`,
		`DTSTAMP:${stamp(now)}`,
		`SUMMARY:${escapeText(ev.summary)}`,
		...keep,
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return `${lines.map(fold).join("\r\n")}\r\n`;
}

export const RSVP_WORD: Record<Rsvp, string> = { ACCEPTED: "Accepted", TENTATIVE: "Tentatively accepted", DECLINED: "Declined" };
