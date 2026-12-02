// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { MailFilter } from "shared/filters";

export interface SignatureSettings {
	enabled: boolean;
	text: string;
	html?: string;
}

export interface MailboxSettings {
	fromName?: string;
	forwarding?: { enabled: boolean; email: string };
	signature?: SignatureSettings;
	autoReply?: { enabled: boolean; subject: string; message: string; startsAt?: string; endsAt?: string };
	agentSystemPrompt?: string;
	agent?: { autoDraft: boolean; model: string };
	/** Canned replies for compose (plain text). */
	templates?: MailTemplate[];
	/** Rules for arriving mail (shared/filters.ts). */
	filters?: MailFilter[];
}

export interface MailTemplate {
	id: string;
	name: string;
	subject: string;
	text: string;
}

export interface Mailbox {
	id: string;
	email: string;
	name: string;
	settings?: MailboxSettings;
}

/** Someone you email or saved: details are what you saved; count/last come from mail. */
export interface Contact {
	address: string;
	name: string | null;
	phone: string | null;
	company: string | null;
	title: string | null;
	notes: string | null;
	starred: boolean;
	/** You saved details about them (not just someone you've emailed). */
	saved: boolean;
	/** Messages with them, and the latest one's date. */
	count: number;
	last: string | null;
	/** Ids of their contact groups. */
	groups: string[];
}

export interface ContactPatch {
	name?: string;
	phone?: string;
	company?: string;
	title?: string;
	notes?: string;
	starred?: boolean;
}

/** A follow-up reminder on a conversation. */
export interface Followup {
	thread_id: string;
	email_id: string;
	due_at: number;
	created_at: number;
	subject: string;
	recipient: string;
	/** When the reminded message was sent. */
	date: string;
	due: boolean;
}

export interface ContactGroup {
	id: string;
	name: string;
	members: string[];
}

/** A label (any number per conversation). Counts are conversations outside Spam and Trash. */
export interface Label {
	id: string;
	name: string;
	color: string | null;
	total: number;
	unread: number;
}

export interface Email {
	id: string;
	/** Ids of the labels on this conversation. */
	labels?: string[];
	thread_id?: string | null;
	folder_id?: string | null;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string;
	bcc?: string;
	date: string;
	read: boolean;
	starred: boolean;
	body?: string | null;
	in_reply_to?: string | null;
	email_references?: string | null;
	message_id?: string | null;
	raw_headers?: string | null;
	/** Outbound only: queued | sent | delayed | delivered | bounced | complained | failed | suppressed */
	delivery_status?: string | null;
	attachments?: Attachment[];
	snippet?: string | null;
	// Thread aggregate fields (only present in threaded list view)
	thread_count?: number;
	thread_unread_count?: number;
	participants?: string;
	needs_reply?: boolean;
	has_draft?: boolean;
	/** List rows: the conversation has a (non-inline) attachment. */
	has_attachments?: boolean;
	/** Single email: its conversation is muted (replies skip the inbox). */
	muted?: boolean;
	/** Scheduled view: when it will be sent (ISO time). */
	send_at?: string | null;
	/** In Snoozed: when it comes back to the inbox (ISO time). */
	snoozed_until?: string | null;
}

export interface Attachment {
	id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string;
	disposition?: string;
}

export interface Folder {
	id: string;
	name: string;
	unreadCount: number;
}

/** Response of the send, reply and forward endpoints. */
export interface QueuedSend {
	id: string;
	status: "queued";
	/** Epoch ms when the undo window closes. */
	send_at: number;
}
