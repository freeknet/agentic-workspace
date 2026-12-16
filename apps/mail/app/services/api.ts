// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { Contact, ContactGroup, ContactPatch, Email, Folder, Followup, Label, Mailbox, QueuedSend } from "~/types";
import { canQueue, queueChange } from "~/lib/offline";

const REQUEST_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
	status: number;
	body: Record<string, unknown>;

	constructor(status: number, body: Record<string, unknown>) {
		super((body.error as string) || `Request failed: ${status}`);
		this.name = "ApiError";
		this.status = status;
		this.body = body;
	}
}

async function request<T>(
	url: string,
	options: RequestInit = {},
): Promise<T> {
	const method = (options.method ?? "GET").toUpperCase();
	// Offline: archive, delete, read, star… wait in a queue and show at once.
	const queueable = method !== "GET" && typeof window !== "undefined" && canQueue(url, method);
	if (queueable && !navigator.onLine) {
		queueChange(url, method, options.body as string | undefined);
		return undefined as T;
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	// Combine caller signal (e.g. TanStack Query abort) with our timeout signal
	const signal = options.signal
		? AbortSignal.any([options.signal, controller.signal])
		: controller.signal;

	try {
		let res: Response;
		try {
			res = await fetch(url, {
				...options,
				signal,
				headers: {
					"Content-Type": "application/json",
					...(options.headers as Record<string, string>),
				},
			});
		} catch (e) {
			// The connection dropped mid-request (not a timeout or cancel): queue it.
			if (queueable && e instanceof TypeError) {
				queueChange(url, method, options.body as string | undefined);
				return undefined as T;
			}
			throw e;
		}

		if (!res.ok) {
			const body = await res.json().catch(() => ({}));
			throw new ApiError(res.status, body as Record<string, unknown>);
		}

		if (res.status === 204) return undefined as T;

		const contentType = res.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			return res.json() as Promise<T>;
		}
		return res.blob() as unknown as T;
	} finally {
		clearTimeout(timeout);
	}
}

function get<T>(url: string, opts?: { params?: Record<string, string>; responseType?: string; signal?: AbortSignal }) {
	const query = opts?.params ? `?${new URLSearchParams(opts.params)}` : "";
	return request<T>(`${url}${query}`, {
		method: "GET",
		signal: opts?.signal,
		...(opts?.responseType === "blob" ? { headers: { Accept: "*/*" } } : {}),
	});
}

function post<T>(url: string, body?: unknown, opts?: { signal?: AbortSignal }) {
	return request<T>(url, {
		method: "POST",
		signal: opts?.signal,
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function put<T>(url: string, body?: unknown) {
	return request<T>(url, {
		method: "PUT",
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function del<T>(url: string) {
	return request<T>(url, { method: "DELETE" });
}

export type DriveStatus =
	| { available: false }
	| { available: true; url: string; bytes: number; files: number; trashBytes: number; limit: number };

export interface DriveItem {
	id: string;
	parent_id: string | null;
	kind: "file" | "folder";
	name: string;
	size: number;
	mime: string | null;
	created_at: number;
	updated_at: number;
}

export interface DriveLink {
	url: string;
	token: string;
	expiresAt: number | null;
}

export interface UploadedFile {
	upload_id: string;
	filename: string;
	type: string;
	size: number;
}

/**
 * Upload one file as a raw PUT body. The browser sets Content-Length from the
 * File, which the server requires so it can stream the body into R2. No
 * timeout: large files on slow links can take minutes.
 */
async function uploadFile(mailboxId: string, file: File, signal?: AbortSignal): Promise<UploadedFile> {
	const res = await fetch(`/api/v1/mailboxes/${mailboxId}/uploads?filename=${encodeURIComponent(file.name)}`, {
		method: "PUT",
		headers: { "Content-Type": file.type || "application/octet-stream" },
		body: file,
		signal,
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}));
		throw new ApiError(res.status, body as Record<string, unknown>);
	}
	return res.json() as Promise<UploadedFile>;
}

// ---------- Typed response shapes ----------

interface EmailListResponse {
	emails: Email[];
	totalCount: number;
}

// ---------- API client ----------

const api = {
	getContacts: (mailboxId: string) => get<Contact[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contacts`),
	saveContact: (mailboxId: string, email: string, patch: ContactPatch) =>
		put<void>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contacts/${encodeURIComponent(email)}`, patch),
	deleteContact: (mailboxId: string, email: string) => del<void>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contacts/${encodeURIComponent(email)}`),
	importContacts: (mailboxId: string, people: Array<ContactPatch & { email: string }>) =>
		post<{ count: number }>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contacts/import`, people),
	listContactGroups: (mailboxId: string) => get<ContactGroup[]>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contact-groups`),
	createContactGroup: (mailboxId: string, name: string, members: string[] = []) =>
		post<ContactGroup>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contact-groups`, { name, members }),
	updateContactGroup: (mailboxId: string, id: string, patch: { name?: string; add?: string[]; remove?: string[] }) =>
		request<void>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contact-groups/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
	deleteContactGroup: (mailboxId: string, id: string) => del<void>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/contact-groups/${id}`),
	// Push notifications (installed app)
	getPushConfig: () => get<{ publicKey: string | null }>("/api/v1/push"),
	savePushSubscription: (mailboxId: string, subscription: PushSubscriptionJSON) =>
		post<{ ok: true }>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/push-subscriptions`, subscription),
	deletePushSubscription: (mailboxId: string, endpoint: string) =>
		request<{ ok: true }>(`/api/v1/mailboxes/${encodeURIComponent(mailboxId)}/push-subscriptions`, {
			method: "DELETE",
			body: JSON.stringify({ endpoint }),
		}),

	// Config
	getConfig: () =>
		get<{ domains: string[]; emailAddresses: string[]; mailboxCreation?: "fixed" | "admin" | "open"; adminUrl?: string | null; calendarUrl?: string | null }>("/api/v1/config"),

	// Mailboxes
	listMailboxes: () => get<Mailbox[]>("/api/v1/mailboxes"),
	createMailbox: (email: string, name: string, settings?: unknown) =>
		post<Mailbox>("/api/v1/mailboxes", { email, name, settings }),
	getMailbox: (mailboxId: string) =>
		get<Mailbox>(`/api/v1/mailboxes/${mailboxId}`),
	updateMailbox: (mailboxId: string, settings: unknown) =>
		put<Mailbox>(`/api/v1/mailboxes/${mailboxId}`, { settings }),
	deleteMailbox: (mailboxId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}`),

	// Emails
	listEmails: (mailboxId: string, params: Record<string, string>, opts?: { signal?: AbortSignal }) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/emails`, { params, signal: opts?.signal }),
	sendEmail: (mailboxId: string, email: unknown) =>
		post<QueuedSend>(`/api/v1/mailboxes/${mailboxId}/emails`, email),
	cancelSend: (mailboxId: string, id: string) =>
		post<{ id: string; status: "draft" }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/cancel-send`),
	getOutboxEntry: (mailboxId: string, id: string) =>
		get<{ id: string; status: string; send_at: number; attempts: number; last_error?: string | null }>(`/api/v1/mailboxes/${mailboxId}/outbox/${id}`),
	getStats: (mailboxId: string) =>
		get<{
			storage: { databaseBytes: number; databaseLimitBytes: number; emails: number; attachments: number; attachmentBytes: number };
			quota: { day: string; used: number; limit: number; pausedUntil: number | null };
			ai: { day: string; neurons: number; limit: number; models: Array<{ model: string; calls: number; input_tokens: number; output_tokens: number; neurons: number }> };
		}>(`/api/v1/mailboxes/${mailboxId}/stats`),
	checkSuppressions: (mailboxId: string, emails: string[]) =>
		post<{ suppressed: Array<{ email: string; origin: string | null }> }>(`/api/v1/mailboxes/${mailboxId}/suppressions/check`, { emails }),
	getEmail: (mailboxId: string, id: string, opts?: { signal?: AbortSignal }) =>
		get<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, { signal: opts?.signal }),
	updateEmail: (mailboxId: string, id: string, data: unknown) =>
		put<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, data),
	deleteEmail: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`),
	moveEmail: (mailboxId: string, id: string, folderId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/move`, { folderId }),
	snoozeEmail: (mailboxId: string, id: string, until: Date) =>
		post<{ status: string; until: string; moved: number }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/snooze`, { until: until.toISOString() }),
	muteEmail: (mailboxId: string, id: string) => post<{ status: string }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/mute`),
	unmuteEmail: (mailboxId: string, id: string) => post<{ status: string }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/unmute`),
	applyFilter: (mailboxId: string, filter: unknown) => post<{ status: string; matched: number }>(`/api/v1/mailboxes/${mailboxId}/filters/apply`, filter),
	markFolderRead: (mailboxId: string, folderId: string) =>
		post<{ status: string; marked: number }>(`/api/v1/mailboxes/${mailboxId}/folders/${folderId}/read`),
	unsnoozeEmail: (mailboxId: string, id: string) =>
		post<{ status: string; moved: number }>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/unsnooze`),
	getThread: (mailboxId: string, threadId: string, opts?: { signal?: AbortSignal }) =>
		get<Email[]>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}`, { signal: opts?.signal }),
	markThreadRead: (mailboxId: string, threadId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}/read`),
	getAttachment: (mailboxId: string, emailId: string, attachmentId: string) =>
		get<Blob>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/attachments/${attachmentId}`, { responseType: "blob" }),
	uploadFile,
	deleteUpload: (mailboxId: string, uploadId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/uploads/${uploadId}`),

	// Drive (agentic-drive over a service binding)
	getDrive: () => get<DriveStatus>("/api/v1/drive"),
	listDrive: (parentId: string | null) =>
		get<{ breadcrumbs: Array<{ id: string; name: string }>; items: DriveItem[] }>("/api/v1/drive/files", parentId ? { params: { parent: parentId } } : undefined),
	searchDrive: (q: string) => get<{ items: DriveItem[] }>("/api/v1/drive/search", { params: { q } }),
	driveLink: (id: string) => post<DriveLink>(`/api/v1/drive/files/${id}/link`, {}),
	beginDriveUpload: (b: { name: string; size: number; mime: string }) =>
		post<{ uploadId: string; partSize: number; partCount: number } | { file: DriveItem; link: DriveLink }>("/api/v1/drive/uploads", b),
	completeDriveUpload: (uploadId: string, parts: Array<{ partNumber: number; etag: string }>) =>
		post<{ file: DriveItem; link: DriveLink }>(`/api/v1/drive/uploads/${uploadId}/complete`, { parts }),
	abortDriveUpload: (uploadId: string) => del<void>(`/api/v1/drive/uploads/${uploadId}`),
	saveAttachmentToDrive: (mailboxId: string, emailId: string, attachmentId: string) =>
		post<{ item: DriveItem; folder: string }>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/attachments/${attachmentId}/save-to-drive`),
	saveDraft: (
		mailboxId: string,
		draft: {
			to?: string;
			cc?: string;
			bcc?: string;
			subject?: string;
			body: string;
			in_reply_to?: string;
			thread_id?: string;
			draft_id?: string;
		},
	) => post<{ draft_id: string }>(`/api/v1/mailboxes/${mailboxId}/drafts`, draft),
	replyToEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<QueuedSend>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/reply`, email),
	forwardEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<QueuedSend>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/forward`, email),

	// Folders
	listFolders: (mailboxId: string) =>
		get<Folder[]>(`/api/v1/mailboxes/${mailboxId}/folders`),
	createFolder: (mailboxId: string, name: string) =>
		post<Folder>(`/api/v1/mailboxes/${mailboxId}/folders`, { name }),
	updateFolder: (mailboxId: string, id: string, name: string) =>
		put<Folder>(`/api/v1/mailboxes/${mailboxId}/folders/${id}`, { name }),
	deleteFolder: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/folders/${id}`),

	// Follow-up reminders
	listFollowups: (mailboxId: string) => get<Followup[]>(`/api/v1/mailboxes/${mailboxId}/followups`),
	setFollowup: (mailboxId: string, emailId: string, at: string) => post<{ due_at: number }>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/followup`, { at }),
	clearFollowup: (mailboxId: string, emailId: string) => del<void>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/followup`),

	// AI help
	summarize: (mailboxId: string, emailId: string) => post<{ summary: string[] }>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/summary`),
	smartReplies: (mailboxId: string, emailId: string) => post<{ replies: string[] }>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/smart-replies`),

	// Labels
	listLabels: (mailboxId: string) => get<Label[]>(`/api/v1/mailboxes/${mailboxId}/labels`),
	createLabel: (mailboxId: string, label: { name: string; color: string | null }) => post<Label>(`/api/v1/mailboxes/${mailboxId}/labels`, label),
	updateLabel: (mailboxId: string, id: string, patch: { name?: string; color?: string | null }) =>
		request<void>(`/api/v1/mailboxes/${mailboxId}/labels/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
	deleteLabel: (mailboxId: string, id: string) => del<void>(`/api/v1/mailboxes/${mailboxId}/labels/${id}`),
	applyLabels: (mailboxId: string, body: { ids: string[]; add?: string[]; remove?: string[] }) => post<{ messages: number }>(`/api/v1/mailboxes/${mailboxId}/labels/apply`, body),

	// Search
	searchEmails: (mailboxId: string, params: Record<string, string>) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/search`, { params }),
};

export default api;
