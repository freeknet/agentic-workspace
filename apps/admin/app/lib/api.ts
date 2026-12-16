/** Browser client for the admin console's API. */
import type { AuditEntry, DriveOverview, DriveShare, MailboxDetail, MailboxSettings, MailOverview } from "@agentic/contracts/admin";

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method,
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (res.status === 204) return undefined as T;
	const data = (await res.json().catch(() => ({}))) as { error?: string };
	if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
	return data as T;
}

export type Me = { email: string; name: string | null; teamDomain: string | null; domain: string; apps: { mail: string; drive: string; calendar: string | null } };
export type Overview = { mail: MailOverview | { error: string }; drive: DriveOverview | { error: string } };

export const api = {
	me: () => request<Me>("GET", "/api/me"),
	overview: () => request<Overview>("GET", "/api/overview"),
	mailbox: (id: string) => request<MailboxDetail>("GET", `/api/mailboxes/${encodeURIComponent(id)}`),
	saveSettings: (id: string, settings: MailboxSettings) => request<MailboxSettings>("PUT", `/api/mailboxes/${encodeURIComponent(id)}/settings`, settings),
	createMailbox: (email: string, name: string) => request<{ id: string }>("POST", "/api/mailboxes", { email, name }),
	deleteMailbox: (id: string, confirm: string) => request<void>("DELETE", `/api/mailboxes/${encodeURIComponent(id)}`, { confirm }),
	setMembers: (id: string, members: string[]) => request<{ members: string[] }>("PUT", `/api/mailboxes/${encodeURIComponent(id)}/members`, { members }),
	audit: () => request<{ entries: AuditEntry[] }>("GET", "/api/audit"),
	removeDevice: (id: string, endpoint: string) => request<void>("DELETE", `/api/mailboxes/${encodeURIComponent(id)}/devices`, { endpoint }),
	shares: () => request<{ shares: DriveShare[] }>("GET", "/api/drive/shares"),
	revokeShare: (token: string) => request<{ revoked: boolean }>("DELETE", `/api/drive/shares/${encodeURIComponent(token)}`),
	emptyTrash: () => request<{ deleted: number }>("POST", "/api/drive/empty-trash"),
	reindex: () => request<{ indexed: number; done: boolean }>("POST", "/api/drive/reindex"),
};

export const isError = <T extends object>(v: T | { error: string } | undefined): v is { error: string } => !!v && "error" in v;
