/**
 * vCard (RFC 6350, and the 2.1/3.0 files phones and Google Contacts export):
 * just the fields the address book keeps. One person per email address.
 */

export interface VCardPerson {
	email: string;
	name?: string;
	phone?: string;
	company?: string;
	title?: string;
	notes?: string;
}

const unescape = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** Every person with an email address in a .vcf file (a person with two addresses appears twice). */
export function parseVCards(text: string): VCardPerson[] {
	const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
	const out: VCardPerson[] = [];
	let card: { emails: string[]; name?: string; given?: string; phone?: string; company?: string; title?: string; notes?: string } | null = null;
	for (const line of lines) {
		const colon = line.indexOf(":");
		if (colon < 0) continue;
		const head = line.slice(0, colon).toUpperCase();
		const value = line.slice(colon + 1);
		const prop = head.split(";")[0].replace(/^ITEM\d+\./, "");
		if (prop === "BEGIN" && value.trim().toUpperCase() === "VCARD") card = { emails: [] };
		else if (!card) continue;
		else if (prop === "END") {
			const name = card.name || card.given;
			for (const email of card.emails) out.push({ email, ...(name ? { name } : {}), ...(card.phone ? { phone: card.phone } : {}), ...(card.company ? { company: card.company } : {}), ...(card.title ? { title: card.title } : {}), ...(card.notes ? { notes: card.notes } : {}) });
			card = null;
		} else if (prop === "EMAIL") {
			const e = unescape(value).toLowerCase();
			if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !card.emails.includes(e)) card.emails.push(e);
		} else if (prop === "FN") card.name = unescape(value);
		else if (prop === "N" && !card.given) {
			// Family;Given;Middle;Prefix;Suffix → "Given Family"
			const [family = "", given = ""] = value.split(/(?<!\\);/).map(unescape);
			card.given = [given, family].filter(Boolean).join(" ") || undefined;
		} else if (prop === "TEL" && !card.phone) card.phone = unescape(value).replace(/^tel:/i, "");
		else if (prop === "ORG" && !card.company) card.company = unescape(value.split(/(?<!\\);/)[0]);
		else if (prop === "TITLE" && !card.title) card.title = unescape(value);
		else if (prop === "NOTE" && !card.notes) card.notes = unescape(value);
	}
	return out;
}

/** A .vcf file (vCard 3.0, which every phone and Google Contacts reads). */
export function buildVCards(people: VCardPerson[]): string {
	return people
		.map((p) => {
			const name = p.name?.trim() || p.email;
			const parts = name.split(/\s+/);
			const family = parts.length > 1 ? parts[parts.length - 1] : "";
			const given = parts.length > 1 ? parts.slice(0, -1).join(" ") : name;
			return [
				"BEGIN:VCARD",
				"VERSION:3.0",
				`FN:${escape(name)}`,
				`N:${escape(family)};${escape(given)};;;`,
				`EMAIL;TYPE=INTERNET:${p.email}`,
				...(p.phone ? [`TEL:${escape(p.phone)}`] : []),
				...(p.company ? [`ORG:${escape(p.company)}`] : []),
				...(p.title ? [`TITLE:${escape(p.title)}`] : []),
				...(p.notes ? [`NOTE:${escape(p.notes)}`] : []),
				"END:VCARD",
			].join("\r\n");
		})
		.join("\r\n")
		.concat("\r\n");
}
