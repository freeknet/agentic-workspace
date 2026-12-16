/**
 * iCalendar (.ics, RFC 5545) import and export for events: enough to move a
 * calendar in from Google Calendar or Outlook and back out again.
 */

import { DAY_MS, isTimeZone, wallTime, zonedToUtc, zoneOffset } from "./dates";
import { parseRule } from "./recurrence";
import { MAX_TEXT, MAX_TITLE } from "./types";

export type IcsEvent = {
	uid: string;
	title: string;
	description: string;
	location: string;
	all_day: number;
	start: number;
	end: number;
	rrule: string | null;
	exdates: number[];
	/** The zone a timed event's DTSTART was written in (TZID), or null. */
	tz: string | null;
	/** Original start of the occurrence this event replaces (RECURRENCE-ID), or null. */
	recurrence_id: number | null;
	/** A cancelled occurrence of a series: only removes that occurrence. */
	cancelled?: boolean;
};

export type IcsParseResult = {
	events: IcsEvent[];
	/** Calendar name from X-WR-CALNAME, if any. */
	name: string | null;
	/** Events skipped (no start, or cancelled). */
	skipped: number;
	/** Repeat rules this app can't follow, imported as their first occurrence only. */
	simplified: number;
};

// ── reading ─────────────────────────────────────────────────────────

type Prop = { name: string; params: Record<string, string>; value: string };

function unfold(text: string): string[] {
	return text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): Prop | null {
	// NAME;PARAM=a;PARAM="b:c":value — the first colon outside quotes ends the params.
	let quoted = false;
	let colon = -1;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (ch === '"') quoted = !quoted;
		else if (ch === ":" && !quoted) {
			colon = i;
			break;
		}
	}
	if (colon < 0) return null;
	const [name, ...rawParams] = line.slice(0, colon).split(";");
	const params: Record<string, string> = {};
	for (const p of rawParams) {
		const eq = p.indexOf("=");
		if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
	}
	return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

function unescapeText(v: string): string {
	return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** Outlook and Exchange write Windows zone names; the common ones, as IANA zones. */
const WINDOWS_ZONES: Record<string, string> = {
	"Dateline Standard Time": "Etc/GMT+12",
	"Hawaiian Standard Time": "Pacific/Honolulu",
	"Alaskan Standard Time": "America/Anchorage",
	"Pacific Standard Time": "America/Los_Angeles",
	"US Mountain Standard Time": "America/Phoenix",
	"Mountain Standard Time": "America/Denver",
	"Central Standard Time": "America/Chicago",
	"Central America Standard Time": "America/Guatemala",
	"Eastern Standard Time": "America/New_York",
	"US Eastern Standard Time": "America/Indiana/Indianapolis",
	"Atlantic Standard Time": "America/Halifax",
	"Newfoundland Standard Time": "America/St_Johns",
	"SA Eastern Standard Time": "America/Cayenne",
	"E. South America Standard Time": "America/Sao_Paulo",
	"Argentina Standard Time": "America/Buenos_Aires",
	"Mexico Standard Time": "America/Mexico_City",
	"Central Standard Time (Mexico)": "America/Mexico_City",
	"UTC": "UTC",
	"GMT Standard Time": "Europe/London",
	"Greenwich Standard Time": "Atlantic/Reykjavik",
	"W. Europe Standard Time": "Europe/Berlin",
	"Central Europe Standard Time": "Europe/Budapest",
	"Central European Standard Time": "Europe/Warsaw",
	"Romance Standard Time": "Europe/Paris",
	"E. Europe Standard Time": "Europe/Chisinau",
	"FLE Standard Time": "Europe/Kiev",
	"GTB Standard Time": "Europe/Bucharest",
	"Russian Standard Time": "Europe/Moscow",
	"Turkey Standard Time": "Europe/Istanbul",
	"Israel Standard Time": "Asia/Jerusalem",
	"South Africa Standard Time": "Africa/Johannesburg",
	"Egypt Standard Time": "Africa/Cairo",
	"Arabian Standard Time": "Asia/Dubai",
	"Arab Standard Time": "Asia/Riyadh",
	"Iran Standard Time": "Asia/Tehran",
	"Pakistan Standard Time": "Asia/Karachi",
	"India Standard Time": "Asia/Kolkata",
	"Nepal Standard Time": "Asia/Kathmandu",
	"Bangladesh Standard Time": "Asia/Dhaka",
	"SE Asia Standard Time": "Asia/Bangkok",
	"China Standard Time": "Asia/Shanghai",
	"Singapore Standard Time": "Asia/Singapore",
	"Taipei Standard Time": "Asia/Taipei",
	"W. Australia Standard Time": "Australia/Perth",
	"Tokyo Standard Time": "Asia/Tokyo",
	"Korea Standard Time": "Asia/Seoul",
	"Cen. Australia Standard Time": "Australia/Adelaide",
	"AUS Central Standard Time": "Australia/Darwin",
	"E. Australia Standard Time": "Australia/Brisbane",
	"AUS Eastern Standard Time": "Australia/Sydney",
	"New Zealand Standard Time": "Pacific/Auckland",
};

/**
 * The IANA zone for a TZID: as written, a Windows name, or the tail of a
 * "/vendor/.../Europe/London" path; otherwise the importer's own zone.
 */
function resolveZone(tzid: string | undefined, fallback: string): string {
	return zoneOf(tzid) ?? fallback;
}

/** The IANA zone a TZID names, or null if it names none this runtime knows. */
function zoneOf(tzid: string | undefined): string | null {
	if (!tzid) return null;
	const name = tzid.replace(/^"|"$/g, "").trim();
	if (isTimeZone(name)) return name;
	if (WINDOWS_ZONES[name]) return WINDOWS_ZONES[name];
	const tail = name.split("/").filter(Boolean).slice(-2).join("/");
	return tail && isTimeZone(tail) ? tail : null;
}

/** Day of month (1–31) and month (1–12) of an instant on `timeZone`'s clock. */
function dayIn(ms: number, timeZone: string): { day: number; month: number } {
	try {
		const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "numeric" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
		return { day: Number(p.day), month: Number(p.month) };
	} catch {
		const d = new Date(ms);
		return { day: d.getUTCDate(), month: d.getUTCMonth() + 1 };
	}
}

/** A DTSTART/DTEND/EXDATE value as ms, and whether it was a bare date. */
function parseTime(value: string, params: Record<string, string>, fallbackZone: string): { ms: number; date: boolean } | null {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
	if (!m) return null;
	const [y, mo, d] = [+m[1], +m[2], +m[3]];
	if (params.VALUE === "DATE" || !m[4]) return { ms: Date.UTC(y, mo - 1, d), date: true };
	const [h, mi, s] = [+m[4], +m[5], +m[6]];
	if (m[7]) return { ms: Date.UTC(y, mo - 1, d, h, mi, s), date: false };
	return { ms: zonedToUtc(y, mo, d, h, mi, s, resolveZone(params.TZID, fallbackZone)), date: false };
}

/** ISO 8601 duration (P1D, PT1H30M) in ms. */
function parseDuration(v: string): number | null {
	const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
	if (!m) return null;
	const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 * 3600 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
	return m[1] === "-" ? -ms : ms;
}

/**
 * Read the VEVENTs of an .ics file. Times with a TZID are converted with the
 * browser-supplied `timeZone` only as a fallback for floating times.
 */
export function parseIcs(text: string, timeZone = "UTC"): IcsParseResult {
	const result: IcsParseResult = { events: [], name: null, skipped: 0, simplified: 0 };
	let cur: Prop[] | null = null;
	let depth = 0;
	for (const line of unfold(text)) {
		if (!line.trim()) continue;
		const p = parseLine(line);
		if (!p) continue;
		if (p.name === "BEGIN") {
			if (p.value.toUpperCase() === "VEVENT" && depth === 0) cur = [];
			else if (cur) depth++;
			continue;
		}
		if (p.name === "END") {
			if (cur && depth > 0) depth--;
			else if (cur && p.value.toUpperCase() === "VEVENT") {
				const ev = toEvent(cur, timeZone, result);
				if (ev) result.events.push(ev);
				else result.skipped++;
				cur = null;
			}
			continue;
		}
		if (cur) {
			if (depth === 0) cur.push(p);
		} else if (p.name === "X-WR-CALNAME" && !result.name) result.name = unescapeText(p.value).trim().slice(0, 100) || null;
	}
	return result;
}

function toEvent(props: Prop[], zone: string, result: IcsParseResult): IcsEvent | null {
	const get = (n: string) => props.find((p) => p.name === n);
	// An override of one occurrence of a series: kept as its own event, linked by UID.
	const rid = get("RECURRENCE-ID");
	const recurrence = rid ? parseTime(rid.value, rid.params, zone) : null;
	if (rid && !recurrence) return null;
	const cancelled = get("STATUS")?.value.toUpperCase() === "CANCELLED";
	if (cancelled && !recurrence) return null;
	const dtstart = get("DTSTART");
	const start = dtstart && parseTime(dtstart.value, dtstart.params, zone);
	if (!start) return null;
	const allDay = start.date;
	// A timed series keeps its own zone, so it repeats at the same time there.
	// A series written in UTC ("...Z") keeps its UTC time, as RFC 5545 says.
	const tz = allDay ? null : (zoneOf(dtstart.params.TZID) ?? (get("RRULE") && /Z$/i.test(dtstart.value.trim()) ? "UTC" : null));
	const ruleZone = tz ?? zone;
	let end: number;
	const dtend = get("DTEND");
	const parsedEnd = dtend ? parseTime(dtend.value, dtend.params, zone) : null;
	const dur = get("DURATION");
	if (parsedEnd) end = parsedEnd.ms;
	else if (dur && parseDuration(dur.value) !== null) end = start.ms + (parseDuration(dur.value) as number);
	else end = allDay ? start.ms + DAY_MS : start.ms;
	if (end < start.ms) end = start.ms;
	if (allDay && end <= start.ms) end = start.ms + DAY_MS;

	let rrule: string | null = null;
	const rr = get("RRULE");
	if (rr) {
		// Timed series repeat on their zone's clock (or the browser's), all-day ones in UTC.
		const { day, month } = dayIn(start.ms, allDay ? "UTC" : ruleZone);
		let value = rr.value.replace(/^RRULE:/i, "");
		// A date-only UNTIL on a timed series means the end of that day where the person is.
		if (!allDay)
			value = value.replace(/UNTIL=(\d{4})(\d{2})(\d{2})(?=;|$)/i, (_, y: string, m: string, d: string) => `UNTIL=${new Date(zonedToUtc(+y, +m, +d, 23, 59, 59, ruleZone)).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}`);
		if (parseRule(value, day, month)) rrule = value.replace(/;?BYMONTHDAY=\d+|;?BYMONTH=\d+/gi, "").replace(/^;/, "");
		else result.simplified++;
	}
	const exdates: number[] = [];
	for (const p of props.filter((x) => x.name === "EXDATE")) {
		for (const v of p.value.split(",")) {
			const t = parseTime(v, p.params, zone);
			if (t) exdates.push(t.ms);
		}
	}
	const text = (n: string, max: number) => unescapeText(get(n)?.value ?? "").slice(0, max);
	return {
		uid: (get("UID")?.value ?? "").replace(/[\u0000-\u001f\u007f]+/g, "").slice(0, 255) || crypto.randomUUID(),
		title: text("SUMMARY", MAX_TITLE).trim() || "(No title)",
		description: text("DESCRIPTION", MAX_TEXT),
		location: text("LOCATION", MAX_TITLE),
		all_day: allDay ? 1 : 0,
		start: start.ms,
		end,
		rrule: recurrence ? null : rrule,
		exdates: rrule && !recurrence ? exdates.slice(0, 1000) : [],
		tz,
		recurrence_id: recurrence ? recurrence.ms : null,
		...(cancelled ? { cancelled: true } : {}),
	};
}

// ── writing ─────────────────────────────────────────────────────────

function escapeText(v: string): string {
	return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Lines longer than 75 octets continue on the next line after a space. */
function fold(line: string): string {
	const bytes = new TextEncoder();
	if (bytes.encode(line).length <= 75) return line;
	const out: string[] = [];
	let cur = "";
	let size = 0;
	for (const ch of line) {
		const n = bytes.encode(ch).length;
		if (size + n > (out.length ? 74 : 75)) {
			out.push(cur);
			cur = "";
			size = 0;
		}
		cur += ch;
		size += n;
	}
	out.push(cur);
	return out.join("\r\n ");
}

function stamp(ms: number): string {
	return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function dateValue(ms: number): string {
	return stamp(ms).slice(0, 8);
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** Local time on `tz`'s clock as 20270104T090000. */
function localValue(ms: number, tz: string): string {
	const w = wallTime(ms, tz);
	return `${String(w.y).padStart(4, "0")}${p2(w.m)}${p2(w.d)}T${p2(w.h)}${p2(w.mi)}${p2(w.s)}`;
}

function offsetValue(ms: number): string {
	const m = Math.round(ms / 60_000);
	const a = Math.abs(m);
	return `${m < 0 ? "-" : "+"}${p2(Math.floor(a / 60))}${p2(a % 60)}`;
}

/**
 * A VTIMEZONE for `tz` from `fromYear` to `toYear`: each offset change as its
 * own observance, found by checking month by month and narrowing to the
 * minute. Other apps need it to read TZID times the same way.
 */
export function vtimezone(tz: string, fromYear: number, toYear: number): string[] {
	const out = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
	const begin = Date.UTC(fromYear, 0, 1);
	const first = zoneOffset(begin, tz);
	out.push("BEGIN:STANDARD", `DTSTART:${String(fromYear).padStart(4, "0")}0101T000000`, `TZOFFSETFROM:${offsetValue(first)}`, `TZOFFSETTO:${offsetValue(first)}`, "END:STANDARD");
	let prev = first;
	const stop = Date.UTC(toYear + 1, 0, 1);
	// Weekly samples, so a change and its reversal in one month (Morocco's Ramadan) both show.
	for (let at = begin; at < stop; at += 7 * DAY_MS) {
		let lo = at;
		let hi = at + 7 * DAY_MS;
		const next = zoneOffset(hi, tz);
		if (next === prev) continue;
		// The change is in (lo, hi]: narrow it down to the minute.
		while (hi - lo > 60_000) {
			const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
			if (zoneOffset(mid, tz) === prev) lo = mid;
			else hi = mid;
		}
		const kind = next > prev ? "DAYLIGHT" : "STANDARD";
		// DTSTART is the local time just before the change, on the old offset.
		const local = new Date(hi + prev).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");
		out.push(`BEGIN:${kind}`, `DTSTART:${local}`, `TZOFFSETFROM:${offsetValue(prev)}`, `TZOFFSETTO:${offsetValue(next)}`, `END:${kind}`);
		prev = next;
	}
	out.push("END:VTIMEZONE");
	return out;
}

/** Text that goes into a property as it is (UIDs, rules): no line breaks or other controls. */
function bare(v: string): string {
	return v.replace(/[\u0000-\u001f\u007f]+/g, "");
}

export function toIcs(name: string, events: Array<IcsEvent & { updated_at?: number }>, now = Date.now()): string {
	const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//agentic-workspace//Calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeText(name)}`];
	// Timed events with a zone are written in it, with that zone's VTIMEZONE.
	const zoned = (e: IcsEvent) => !e.all_day && !!e.tz && isTimeZone(e.tz);
	const years = new Map<string, [number, number]>();
	for (const e of events) {
		if (!zoned(e)) continue;
		const tz = e.tz as string;
		const y = new Date(Math.min(e.start, e.recurrence_id ?? e.start)).getUTCFullYear() - 1;
		const [lo, hi] = years.get(tz) ?? [y, new Date(now).getUTCFullYear() + 30];
		years.set(tz, [Math.max(1900, Math.min(lo, y)), Math.max(hi, new Date(e.end).getUTCFullYear() + 1)]);
	}
	for (const [tz, [lo, hi]] of years) lines.push(...vtimezone(tz, lo, Math.min(hi, 2200)));
	const time = (prop: string, ms: number, e: IcsEvent) => {
		if (e.all_day) return `${prop};VALUE=DATE:${dateValue(ms)}`;
		if (zoned(e)) return `${prop};TZID=${e.tz}:${localValue(ms, e.tz as string)}`;
		return `${prop}:${stamp(ms)}`;
	};
	for (const e of events) {
		lines.push("BEGIN:VEVENT", `UID:${bare(e.uid)}`, `DTSTAMP:${stamp(e.updated_at ?? now)}`);
		if (e.recurrence_id !== null && e.recurrence_id !== undefined) lines.push(time("RECURRENCE-ID", e.recurrence_id, e));
		lines.push(time("DTSTART", e.start, e), time("DTEND", e.end, e));
		lines.push(`SUMMARY:${escapeText(e.title)}`);
		if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
		if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
		if (e.rrule) {
			lines.push(`RRULE:${bare(e.rrule)}`);
			for (const x of e.exdates) lines.push(time("EXDATE", x, e));
		}
		lines.push("END:VEVENT");
	}
	lines.push("END:VCALENDAR");
	return `${lines.map(fold).join("\r\n")}\r\n`;
}
