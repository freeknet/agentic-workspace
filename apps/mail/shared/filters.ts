/**
 * Gmail-style filters: criteria a new message is matched against, and what
 * to do with it. Kept in the mailbox settings; applied when mail arrives
 * (and, on request, to mail already in the inbox).
 *
 * Matching is case-insensitive. Every criterion that is filled in must
 * match; a filter with no criteria matches nothing.
 */
export interface MailFilter {
	id: string;
	/** Part of the sender's name or address. */
	from?: string;
	/** Part of any To or Cc address. */
	to?: string;
	/** Part of the subject. */
	subject?: string;
	/** Every word appears in the subject or the text. */
	hasWords?: string;
	/** Only messages with (non-inline) attachments. */
	hasAttachment?: boolean;
	actions: {
		/** Skip the inbox (to Archive). */
		archive?: boolean;
		markRead?: boolean;
		star?: boolean;
		/** Folder id to file it in instead of the inbox. */
		moveTo?: string;
		/** Delete it (to Trash). */
		trash?: boolean;
		/** Label id to apply. */
		label?: string;
	};
}

export interface FilterSubject {
	sender: string;
	recipient: string;
	cc?: string | null;
	subject: string;
	text: string;
	hasAttachment: boolean;
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase();

export function hasCriteria(f: MailFilter): boolean {
	return !!(f.from?.trim() || f.to?.trim() || f.subject?.trim() || f.hasWords?.trim() || f.hasAttachment);
}

export function matchesFilter(f: MailFilter, m: FilterSubject): boolean {
	if (!hasCriteria(f)) return false;
	if (f.from?.trim() && !norm(m.sender).includes(norm(f.from.trim()))) return false;
	if (f.to?.trim()) {
		const want = norm(f.to.trim());
		if (!norm(m.recipient).includes(want) && !norm(m.cc).includes(want)) return false;
	}
	if (f.subject?.trim() && !norm(m.subject).includes(norm(f.subject.trim()))) return false;
	if (f.hasWords?.trim()) {
		const hay = `${norm(m.subject)} ${norm(m.text)}`;
		for (const w of norm(f.hasWords).split(/\s+/).filter(Boolean)) if (!hay.includes(w)) return false;
	}
	if (f.hasAttachment && !m.hasAttachment) return false;
	return true;
}

export interface FilterOutcome {
	/** Where it goes: "inbox", "archive", "trash" or a folder id. */
	folder: string;
	read: boolean;
	starred: boolean;
	/** Label ids to apply (every matching filter's). */
	labels: string[];
	/** Ids of the filters that matched. */
	matched: string[];
}

/**
 * What all matching filters add up to. Trash wins, then a folder (the first
 * matching filter that names one), then skipping the inbox.
 */
export function applyFilters(filters: MailFilter[] | undefined, m: FilterSubject, folderExists: (id: string) => boolean = () => true): FilterOutcome {
	const out: FilterOutcome = { folder: "inbox", read: false, starred: false, labels: [], matched: [] };
	let trash = false;
	let moveTo: string | undefined;
	let archive = false;
	for (const f of filters ?? []) {
		if (!matchesFilter(f, m)) continue;
		out.matched.push(f.id);
		if (f.actions.trash) trash = true;
		if (f.actions.moveTo && !moveTo && folderExists(f.actions.moveTo)) moveTo = f.actions.moveTo;
		if (f.actions.archive) archive = true;
		if (f.actions.markRead) out.read = true;
		if (f.actions.star) out.starred = true;
		if (f.actions.label && !out.labels.includes(f.actions.label)) out.labels.push(f.actions.label);
	}
	out.folder = trash ? "trash" : moveTo ?? (archive ? "archive" : "inbox");
	return out;
}

/** A short description, e.g. "From: news@shop.test · Skip inbox, Star". */
export function describeFilter(f: MailFilter, folderName: (id: string) => string = (id) => id, labelName: (id: string) => string = (id) => id): { criteria: string; actions: string } {
	const c: string[] = [];
	if (f.from?.trim()) c.push(`From: ${f.from.trim()}`);
	if (f.to?.trim()) c.push(`To: ${f.to.trim()}`);
	if (f.subject?.trim()) c.push(`Subject: ${f.subject.trim()}`);
	if (f.hasWords?.trim()) c.push(`Has the words: ${f.hasWords.trim()}`);
	if (f.hasAttachment) c.push("Has attachment");
	const a: string[] = [];
	if (f.actions.trash) a.push("Delete it");
	if (f.actions.moveTo) a.push(`Move to ${folderName(f.actions.moveTo)}`);
	if (f.actions.archive) a.push("Skip the inbox");
	if (f.actions.markRead) a.push("Mark as read");
	if (f.actions.star) a.push("Star it");
	if (f.actions.label) a.push(`Label "${labelName(f.actions.label)}"`);
	return { criteria: c.join(" · "), actions: a.join(", ") || "Do nothing" };
}
