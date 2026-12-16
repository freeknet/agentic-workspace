/**
 * iCalendar (.ics, RFC 5545) import and export for events: enough to move a
 * calendar in from Google Calendar or Outlook and back out again.
 */

import { DAY_MS, zonedToUtc } from "./dates";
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
};

export type IcsParseResult = {
	events: IcsEvent[];
	/** Calendar name from X-WR-CALNAME, if any. */
	name: string | null;
	/** Events skipped (no start, cancelled, or an occurrence override). */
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

/** A DTSTART/DTEND/EXDATE value as ms, and whether it was a bare date. */
function parseTime(value: string, params: Record<string, string>, fallbackZone: string): { ms: number; date: boolean } | null {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
	if (!m) return null;
	const [y, mo, d] = [+m[1], +m[2], +m[3]];
	if (params.VALUE === "DATE" || !m[4]) return { ms: Date.UTC(y, mo - 1, d), date: true };
	const [h, mi, s] = [+m[4], +m[5], +m[6]];
	if (m[7]) return { ms: Date.UTC(y, mo - 1, d, h, mi, s), date: false };
	return { ms: zonedToUtc(y, mo, d, h, mi, s, params.TZID || fallbackZone), date: false };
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
	// An override of one occurrence of a series: this app doesn't keep those.
	if (get("RECURRENCE-ID")) return null;
	if (get("STATUS")?.value.toUpperCase() === "CANCELLED") return null;
	const dtstart = get("DTSTART");
	const start = dtstart && parseTime(dtstart.value, dtstart.params, zone);
	if (!start) return null;
	const allDay = start.date;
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
		const startDay = new Date(start.ms)[allDay ? "getUTCDate" : "getDate"]();
		if (parseRule(rr.value, startDay)) rrule = rr.value.replace(/;?BYMONTHDAY=\d+|;?BYMONTH=\d+|;?WKST=\w+/gi, "").replace(/^;/, "");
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
		uid: (get("UID")?.value ?? "").slice(0, 255) || crypto.randomUUID(),
		title: text("SUMMARY", MAX_TITLE).trim() || "(No title)",
		description: text("DESCRIPTION", MAX_TEXT),
		location: text("LOCATION", MAX_TITLE),
		all_day: allDay ? 1 : 0,
		start: start.ms,
		end,
		rrule,
		exdates: rrule ? exdates.slice(0, 1000) : [],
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

export function toIcs(name: string, events: Array<IcsEvent & { updated_at?: number }>, now = Date.now()): string {
	const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//agentic-workspace//Calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeText(name)}`];
	for (const e of events) {
		lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp(e.updated_at ?? now)}`);
		if (e.all_day) lines.push(`DTSTART;VALUE=DATE:${dateValue(e.start)}`, `DTEND;VALUE=DATE:${dateValue(e.end)}`);
		else lines.push(`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end)}`);
		lines.push(`SUMMARY:${escapeText(e.title)}`);
		if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
		if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
		if (e.rrule) {
			lines.push(`RRULE:${e.rrule}`);
			for (const x of e.exdates) lines.push(e.all_day ? `EXDATE;VALUE=DATE:${dateValue(x)}` : `EXDATE:${stamp(x)}`);
		}
		lines.push("END:VEVENT");
	}
	lines.push("END:VCALENDAR");
	return `${lines.map(fold).join("\r\n")}\r\n`;
}
