/**
 * Where a mailing list's List-Unsubscribe header points: a web page
 * (preferred) or an address to email. Null when there is no usable link.
 * `raw_headers` is the stored JSON: an array of { key, value } or an object.
 */
export type UnsubscribeTarget = { kind: "url"; href: string } | { kind: "mailto"; to: string; subject: string; body: string };

function headerValue(raw: string | null | undefined, name: string): string | null {
	if (!raw) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	const want = name.toLowerCase();
	if (Array.isArray(parsed)) {
		for (const h of parsed as Array<{ key?: string; name?: string; value?: unknown }>) {
			if ((h.key ?? h.name ?? "").toLowerCase() === want) return String(h.value ?? "");
		}
		return null;
	}
	if (parsed && typeof parsed === "object") {
		for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (k.toLowerCase() === want) return String(v ?? "");
	}
	return null;
}

export function unsubscribeTarget(raw: string | null | undefined): UnsubscribeTarget | null {
	const value = headerValue(raw, "list-unsubscribe");
	if (!value) return null;
	const links = [...value.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
	const web = links.find((l) => /^https:\/\//i.test(l));
	if (web) {
		try {
			return { kind: "url", href: new URL(web).toString() };
		} catch {
			// fall through to mailto
		}
	}
	const mail = links.find((l) => /^mailto:/i.test(l));
	if (!mail) return null;
	try {
		const u = new URL(mail);
		const to = decodeURIComponent(u.pathname);
		if (!/^[^@\s]+@[^@\s]+$/.test(to)) return null;
		return { kind: "mailto", to, subject: u.searchParams.get("subject") ?? "unsubscribe", body: u.searchParams.get("body") ?? "" };
	} catch {
		return null;
	}
}
