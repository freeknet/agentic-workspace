/**
 * What Mail's MailAdmin and Drive's DriveAdmin entrypoints return (see
 * agentic-inbox/workers/admin.ts and agentic-drive/workers/service.ts).
 * Shared by the Worker (to type the service bindings) and the browser.
 */

export interface MailboxSummary {
	id: string;
	name: string;
	storage: { databaseBytes: number; databaseLimitBytes: number; emails: number; attachments: number; attachmentBytes: number };
	ai: { neurons: number; limit: number };
	sending: { day: string; used: number; limit: number; pausedUntil: number | null };
	inboxUnread: number;
	spamUnread: number;
	devices: number;
	labels: number;
	savedContacts: number;
	autoReply: boolean;
	forwarding: boolean;
	autoDraft: boolean;
	/** Access sign-in emails allowed to open it; empty: anyone Access lets in (unless requireMembers). */
	members: string[];
}

export interface MailConfig {
	domains: string[];
	emailAddresses: string[];
	/** MAILBOX_CREATION: "fixed" (only emailAddresses), "admin" (this console adds any valid address), "open". */
	mailboxCreation: "fixed" | "admin" | "open";
	maxMailboxes: number;
	reserved: string[];
	plusAddressing: boolean;
	requireMembers: boolean;
	url: string;
}

export interface AuditEntry {
	at: number;
	actor: string;
	action: string;
	target: string;
	detail?: string;
}

export interface MailOverview {
	mailboxes: MailboxSummary[];
	config: MailConfig;
}

export interface MailboxSettings {
	fromName?: string;
	forwarding?: { enabled: boolean; email: string };
	signature?: { enabled: boolean; text: string; html?: string };
	autoReply?: { enabled: boolean; subject: string; message: string; startsAt?: string; endsAt?: string };
	agentSystemPrompt?: string;
	agent?: { autoDraft: boolean; model: string };
	filters?: unknown[];
	templates?: unknown[];
}

export interface MailboxDetail {
	id: string;
	settings: MailboxSettings;
	members: string[];
	storage: MailboxSummary["storage"];
	ai: { day: string; neurons: number; limit: number; models: Array<{ model: string; calls: number; input_tokens: number; output_tokens: number; neurons: number }> };
	aiHistory: Array<{ day: string; neurons: number; calls: number }>;
	sending: MailboxSummary["sending"];
	devices: Array<{ endpoint: string; service: string; created_at: number }>;
	folders: Array<{ id: string; name: string; unreadCount?: number }>;
}

export interface DriveOverview {
	url: string;
	bytes: number;
	files: number;
	trashBytes: number;
	limit: number;
	byMime?: Array<{ mime: string | null; name: string; bytes: number; files: number }>;
	shares: number;
	index: { files: number; indexed: number };
	trashItems: number;
}

export interface DriveShare {
	token: string;
	item_id: string;
	created_at: number;
	expires_at: number | null;
	downloads: number;
	name: string;
	size: number;
	mime: string | null;
	url: string;
}

export interface MailAdminRpc {
	config(): Promise<MailConfig>;
	overview(): Promise<MailOverview>;
	mailbox(id: string): Promise<MailboxDetail>;
	updateSettings(id: string, settings: unknown, actor: string): Promise<MailboxSettings>;
	setMembers(id: string, members: string[], actor: string): Promise<string[]>;
	createMailbox(email: string, name: string, actor: string): Promise<{ id: string; email: string; name: string }>;
	deleteMailbox(id: string, actor: string): Promise<boolean>;
	removeDevice(id: string, endpoint: string, actor: string): Promise<boolean>;
	auditLog(limit?: number): Promise<AuditEntry[]>;
	/** Append an audit entry on behalf of another admin surface (e.g. Drive actions from the console). */
	record(entry: { action: string; target: string; detail?: string }, actor: string): Promise<void>;
}

export interface DriveAdminRpc {
	overview(): Promise<DriveOverview>;
	shares(): Promise<DriveShare[]>;
	revokeShare(token: string): Promise<boolean>;
	emptyTrash(): Promise<number>;
	reindex(): Promise<{ indexed: number; done: boolean }>;
}
