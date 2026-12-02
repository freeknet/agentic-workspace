// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { DurableObject } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { eq, and, or, asc, desc, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import * as schema from "../db/schema";
import { Folders } from "../../shared/folders";
import { applyFilters, type MailFilter, matchesFilter } from "../../shared/filters";
import { notifyFollowup, notifyNewMail } from "../routes/push";
import type { Env } from "../types";
import { applyMigrations, mailboxMigrations } from "./migrations";
import { Outbox, type OutboxPayload, type WebhookEvent } from "./outbox";
import { createResendProvider } from "../lib/resend";
import { parseInbound, type ParsedInbound } from "./ingest";
import { autoReplySubject, decideAutoReply, safeDisplayName, textToHtml, type AutoReplySettings } from "./autoreply";
import { buildOutgoing } from "../lib/outgoing";
import { FREE_NEURONS_PER_DAY, neuronsFor } from "../../shared/ai-models";

/**
 * Turn free text into an FTS5 expression: every word must match, as a prefix,
 * optionally within one column. Words are quoted, so FTS5 syntax characters
 * typed by the user are searched for literally instead of parsed.
 */
interface SavedContact {
	email: string;
	name: string | null;
	phone: string | null;
	company: string | null;
	title: string | null;
	notes: string | null;
	starred: number;
	created_at: number;
	updated_at: number;
}

export interface ContactPatch {
	name?: string;
	phone?: string;
	company?: string;
	title?: string;
	notes?: string;
	starred?: boolean;
}

function contactRow(address: string, c: SavedContact | undefined, groups: string[] | undefined, count: number, last: string | null) {
	return {
		address,
		count,
		last,
		name: c?.name ?? null,
		phone: c?.phone ?? null,
		company: c?.company ?? null,
		title: c?.title ?? null,
		notes: c?.notes ?? null,
		starred: !!c?.starred,
		saved: !!c,
		groups: groups ?? [],
	};
}

export function ftsTerms(text: string | undefined, column?: string): string {
	if (!text) return "";
	const words = text
		.split(/[\s@.,;:<>()"'!?/\\]+/)
		.map((w) => w.replace(/[*^]/g, ""))
		.filter(Boolean)
		.slice(0, 16);
	if (words.length === 0) return "";
	const expr = words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(" ");
	return column ? `${column} : (${expr})` : `(${expr})`;
}

/** Rows per attachments INSERT: 7 columns × 14 = 98 of the 100 allowed parameters. */
const ATTACHMENT_ROWS_PER_INSERT = 14;

/**
 * SQL expression to normalize email subjects by stripping common
 * reply/forward prefixes (Re:, Fwd:, FW:, AW:, WG:, Réf:, SV:).
 * Used for conversation grouping. Hardcoded to the `subject` column.
 */
const NORMALIZED_SUBJECT_SQL = `LOWER(TRIM(
	REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
		LOWER(subject),
		'aw: ', ''), 'wg: ', ''), 'réf: ', ''), 'sv: ', ''),
		're: ', ''), 'fwd: ', ''), 'fw: ', '')
))`;

const ALLOWED_SORT_COLUMNS = [
	"id",
	"subject",
	"sender",
	"recipient",
	"date",
	"read",
	"starred",
] as const;

type SortColumn = (typeof ALLOWED_SORT_COLUMNS)[number];

/**
 * Map SortColumn string names to Drizzle column references for safe
 * ORDER BY construction (no string interpolation into SQL).
 */
const SORT_COLUMN_MAP = {
	id: schema.emails.id,
	subject: schema.emails.subject,
	sender: schema.emails.sender,
	recipient: schema.emails.recipient,
	date: schema.emails.date,
	read: schema.emails.read,
	starred: schema.emails.starred,
} satisfies Record<SortColumn, typeof schema.emails[keyof typeof schema.emails]>;

interface SearchFilterOptions {
	query: string;
	folder?: string;
	from?: string;
	to?: string;
	subject?: string;
	date_start?: string;
	date_end?: string;
	is_read?: boolean;
	is_starred?: boolean;
	has_attachment?: boolean;
	/** Leave these folders out (the Starred view skips Spam and Trash). */
	exclude_folders?: string[];
	/** Conversations carrying this label. */
	label_id?: string;
}

interface GetEmailsOptions {
	folder?: string;
	thread_id?: string;
	page?: number;
	limit?: number;
	sortColumn?: SortColumn;
	sortDirection?: "ASC" | "DESC";
}

interface EmailData {
	id: string;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string | null;
	bcc?: string | null;
	date: string;
	body: string;
	read?: boolean;
	starred?: boolean;
	in_reply_to?: string | null;
	email_references?: string | null;
	thread_id?: string | null;
	message_id?: string | null;
	raw_headers?: string | null;
	delivery_status?: string | null;
	body_text?: string | null;
	raw_key?: string | null;
}

interface AttachmentData {
	id: string;
	email_id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string | null;
	disposition?: string | null;
}

export class MailboxDO extends DurableObject<Env> {
	declare __DURABLE_OBJECT_BRAND: never;
	db: ReturnType<typeof drizzle>;

	constructor(state: DurableObjectState, env: Env) {
		super(state, env);
		this.db = drizzle(this.ctx.storage, { schema });
		applyMigrations(this.ctx.storage.sql, mailboxMigrations, this.ctx.storage);
		this.outbox = new Outbox(this.ctx.storage.sql, env.BUCKET, () =>
			env.RESEND_API_KEY ? createResendProvider(env.RESEND_API_KEY) : null,
		);
	}

	outbox: Outbox;

	// ── Email CRUD (Drizzle) ───────────────────────────────────────

	async getEmails(options: GetEmailsOptions = {}) {
		const {
			folder,
			thread_id,
			page = 1,
			limit: rawLimit = 25,
			sortColumn: rawSortColumn = "date",
			sortDirection = "DESC",
		} = options;

		// Cap pagination limit to prevent unbounded queries
		const limit = Math.min(Math.max(rawLimit, 1), 100);

		const sortColumn: SortColumn = ALLOWED_SORT_COLUMNS.includes(
			rawSortColumn as SortColumn,
		)
			? rawSortColumn
			: "date";

		const offset = (page - 1) * limit;

		const conditions: SQL[] = [];
		if (folder) {
			conditions.push(
				sql`${schema.emails.folder_id} = (SELECT id FROM folders WHERE name = ${folder} OR id = ${folder} LIMIT 1)`,
			);
		}
		if (thread_id) {
			conditions.push(eq(schema.emails.thread_id, thread_id));
		}

		const orderCol = SORT_COLUMN_MAP[sortColumn];
		const orderDir = sortDirection === "ASC" ? asc(orderCol) : desc(orderCol);

		const result = this.db
			.select({
				id: schema.emails.id,
				subject: schema.emails.subject,
				sender: schema.emails.sender,
				recipient: schema.emails.recipient,
				cc: schema.emails.cc,
				bcc: schema.emails.bcc,
				date: schema.emails.date,
				read: schema.emails.read,
				starred: schema.emails.starred,
				in_reply_to: schema.emails.in_reply_to,
				email_references: schema.emails.email_references,
				thread_id: schema.emails.thread_id,
				folder_id: schema.emails.folder_id,
				delivery_status: schema.emails.delivery_status,
				snippet: sql<string>`SUBSTR(COALESCE(${schema.emails.body_text}, ${schema.emails.body}), 1, 300)`,
			})
			.from(schema.emails)
			.where(conditions.length > 0 ? and(...conditions) : undefined)
			.orderBy(orderDir)
			.limit(limit)
			.offset(offset)
			.all();

		return result.map((email) => ({
			...email,
			read: !!email.read,
			starred: !!email.starred,
		}));
	}

	/**
	 * Count total emails matching the given filters (for pagination).
	 */
	async countEmails(options: { folder?: string; thread_id?: string } = {}) {
		const { folder, thread_id } = options;
		const conditions: string[] = [];
		const params: (string | number)[] = [];

		if (folder) {
			conditions.push(
				"folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)",
			);
			params.push(folder);
		}

		if (thread_id) {
			conditions.push(`thread_id = ?${params.length + 1}`);
			params.push(thread_id);
		}

		const where =
			conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
		const row = [
			...this.ctx.storage.sql.exec(
				`SELECT COUNT(*) as total FROM emails ${where}`,
				...params,
			),
		][0] as { total: number } | undefined;

		return row?.total ?? 0;
	}

	// ── Threaded queries (raw SQL — too complex for Drizzle's builder) ──

	async getThreadedEmails(options: GetEmailsOptions = {}) {
		const {
			folder,
			page = 1,
			limit: rawLimit = 25,
		} = options;
		const limit = Math.min(Math.max(rawLimit, 1), 100);

		if (!folder) {
			// Fallback to regular getEmails if no folder specified
			return this.getEmails(options);
		}

		const offset = (page - 1) * limit;

		// Thread grouping strategy:
		// For DRAFT folder: group by in_reply_to (the email being replied to).
		//   This ensures reply-drafts to different emails stay separate, even if
		//   they share a thread_id or subject. New drafts (no in_reply_to) each
		//   get their own group via their unique id.
		// For other folders:
		//   1. Primary: group by thread_id (from email threading headers)
		//   2. Fallback: group by normalized subject (strips Re:/Fwd:/FW: prefixes)
		//      for legacy emails that lack threading headers (thread_id IS NULL).
		const isDraftFolder = folder === Folders.DRAFT;

		if (isDraftFolder) {
			const result = this.ctx.storage.sql.exec(
				`WITH
				folder_emails AS (
					SELECT *,
						COALESCE(in_reply_to, id) as draft_group_key
					FROM emails
					WHERE folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)
				),
				draft_stats AS (
					SELECT
						draft_group_key,
						COUNT(*) as thread_count,
						SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END) as thread_unread_count,
						GROUP_CONCAT(DISTINCT sender) as participants
					FROM folder_emails
					GROUP BY draft_group_key
				),
				latest_per_group AS (
					SELECT
						fe.*,
						ROW_NUMBER() OVER (
							PARTITION BY fe.draft_group_key
							ORDER BY fe.date DESC
						) as rn
					FROM folder_emails fe
				)
				SELECT
					lp.id, lp.subject, lp.sender, lp.recipient, lp.date,
					lp.read, lp.starred, lp.thread_id, lp.folder_id,
					lp.in_reply_to, lp.email_references,
					SUBSTR(COALESCE(lp.body_text, lp.body), 1, 300) as snippet,
					ds.thread_count, ds.thread_unread_count, ds.participants,
					EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = lp.id AND COALESCE(a.disposition, '') != 'inline') as has_attachments
				FROM latest_per_group lp
				JOIN draft_stats ds ON lp.draft_group_key = ds.draft_group_key
				WHERE lp.rn = 1
				ORDER BY lp.date DESC
				LIMIT ?2 OFFSET ?3`,
				folder, limit, offset
			);

			const rows = [...result];
			return rows.map((row: any) => ({
				...row,
				read: !!row.read,
				starred: !!row.starred,
				thread_count: row.thread_count || 1,
				thread_unread_count: row.thread_unread_count || 0,
				participants: row.participants || row.sender,
				has_attachments: !!row.has_attachments,
			}));
		}

		// Non-draft folders: full threading logic
		const result = this.ctx.storage.sql.exec(
			`WITH
			folder_emails AS (
				SELECT *,
					COALESCE(thread_id, id) as raw_thread_id,
					${NORMALIZED_SUBJECT_SQL} as normalized_subject
				FROM emails
				WHERE folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)
			),
			thread_to_conversation AS (
				SELECT
					raw_thread_id,
					normalized_subject,
					CASE
						WHEN thread_id IS NOT NULL THEN raw_thread_id
						ELSE MIN(raw_thread_id) OVER (PARTITION BY normalized_subject)
					END as conversation_id
				FROM folder_emails
				GROUP BY raw_thread_id, normalized_subject, thread_id
			),
			all_emails_with_conversation AS (
				SELECT
					e.*,
					COALESCE(tc.conversation_id, COALESCE(e.thread_id, e.id)) as conversation_id
				FROM emails e
				LEFT JOIN thread_to_conversation tc
					ON COALESCE(e.thread_id, e.id) = tc.raw_thread_id
			),
			conversation_stats AS (
				SELECT
					conversation_id,
					COUNT(*) as thread_count,
					SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END) as thread_unread_count,
					SUM(CASE WHEN read = 1 THEN 1 ELSE 0 END) as thread_read_count,
					GROUP_CONCAT(DISTINCT sender) as participants,
					SUM(CASE WHEN folder_id = (SELECT id FROM folders WHERE name = 'draft' LIMIT 1) THEN 1 ELSE 0 END) as has_draft
				FROM all_emails_with_conversation
				WHERE conversation_id IN (
					SELECT DISTINCT conversation_id FROM all_emails_with_conversation
					WHERE folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)
				)
				GROUP BY conversation_id
			),
			latest_message_per_conversation AS (
				SELECT
					conversation_id,
					folder_id,
					ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY date DESC) as rn
				FROM all_emails_with_conversation
			),
			latest_in_folder AS (
				SELECT
					fe.*,
					COALESCE(tc.conversation_id, fe.raw_thread_id) as conversation_id,
					ROW_NUMBER() OVER (
						PARTITION BY COALESCE(tc.conversation_id, fe.raw_thread_id)
						ORDER BY fe.date DESC
					) as rn
				FROM folder_emails fe
				LEFT JOIN thread_to_conversation tc
					ON fe.raw_thread_id = tc.raw_thread_id
			)
			SELECT
				lif.id, lif.subject, lif.sender, lif.recipient, lif.date,
				lif.read, lif.starred, lif.thread_id, lif.folder_id,
				lif.in_reply_to, lif.email_references, lif.delivery_status, lif.snoozed_until,
				SUBSTR(COALESCE(lif.body_text, lif.body), 1, 300) as snippet,
				cs.thread_count, cs.thread_unread_count, cs.participants,
				CASE WHEN lmc.folder_id != (SELECT id FROM folders WHERE name = 'sent' LIMIT 1)
					AND lmc.folder_id != (SELECT id FROM folders WHERE name = 'draft' LIMIT 1)
					AND cs.thread_read_count > 0
					THEN 1 ELSE 0 END as needs_reply,
				CASE WHEN cs.has_draft > 0 THEN 1 ELSE 0 END as has_draft,
				EXISTS (
					SELECT 1 FROM attachments a
					JOIN all_emails_with_conversation c ON c.id = a.email_id
					WHERE c.conversation_id = lif.conversation_id AND COALESCE(a.disposition, '') != 'inline'
				) as has_attachments
			FROM latest_in_folder lif
			JOIN conversation_stats cs ON lif.conversation_id = cs.conversation_id
			LEFT JOIN latest_message_per_conversation lmc
				ON lmc.conversation_id = lif.conversation_id AND lmc.rn = 1
			WHERE lif.rn = 1
			ORDER BY lif.date DESC
			LIMIT ?2 OFFSET ?3`,
			folder, limit, offset
		);

		const rows = [...result];
		return rows.map((row: any) => ({
			...row,
			read: !!row.read,
			starred: !!row.starred,
			thread_count: row.thread_count || 1,
			thread_unread_count: row.thread_unread_count || 0,
			participants: row.participants || row.sender,
			needs_reply: !!row.needs_reply,
			has_draft: !!row.has_draft,
			has_attachments: !!row.has_attachments,
		}));
	}

	/**
	 * Count threaded conversations in a folder (for pagination).
	 * Returns the number of conversation groups, not individual emails.
	 */
	async countThreadedEmails(folder: string) {
		const isDraftFolder = folder === Folders.DRAFT;

		if (isDraftFolder) {
			const row = [
				...this.ctx.storage.sql.exec(
					`SELECT COUNT(DISTINCT COALESCE(in_reply_to, id)) as total
					 FROM emails
					 WHERE folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)`,
					folder,
				),
			][0] as { total: number } | undefined;
			return row?.total ?? 0;
		}

		const row = [
			...this.ctx.storage.sql.exec(
				`WITH
				folder_emails AS (
					SELECT
						COALESCE(thread_id, id) as raw_thread_id,
						thread_id,
					${NORMALIZED_SUBJECT_SQL} as normalized_subject
					FROM emails
					WHERE folder_id = (SELECT id FROM folders WHERE name = ?1 OR id = ?1 LIMIT 1)
				),
				thread_to_conversation AS (
					SELECT
						raw_thread_id,
						CASE
							WHEN thread_id IS NOT NULL THEN raw_thread_id
							WHEN normalized_subject != '' THEN MIN(raw_thread_id) OVER (PARTITION BY normalized_subject)
							ELSE raw_thread_id
						END as conversation_id
					FROM folder_emails
					GROUP BY raw_thread_id, normalized_subject, thread_id
				)
				SELECT COUNT(DISTINCT conversation_id) as total
				FROM thread_to_conversation`,
				folder,
			),
		][0] as { total: number } | undefined;
		return row?.total ?? 0;
	}

	// ── Single email operations (Drizzle) ──────────────────────────

	async getEmail(id: string) {
		const email = this.db
			.select()
			.from(schema.emails)
			.where(eq(schema.emails.id, id))
			.get();

		if (!email) return null;

		const emailAttachments = this.db
			.select()
			.from(schema.attachments)
			.where(eq(schema.attachments.email_id, id))
			.all();

		return {
			...email,
			read: !!email.read,
			starred: !!email.starred,
			muted: this.#isMuted(email.thread_id ?? email.id),
			attachments: emailAttachments,
		};
	}

	/**
	 * Fetch all emails in a thread with full bodies and attachments in
	 * two queries (one for emails, one for attachments) instead of
	 * N+1 individual getEmail calls.
	 */
	async getThreadEmails(threadId: string) {
		const emailRows = [
			...this.ctx.storage.sql.exec(
				`SELECT * FROM emails WHERE thread_id = ?1 ORDER BY date ASC`,
				threadId,
			),
		] as any[];

		if (emailRows.length === 0) return [];

		const emailIds = emailRows.map((e) => e.id as string);

		// Batch-fetch all attachments for the thread in a single query
		const placeholders = emailIds.map((_, i) => `?${i + 1}`).join(",");
		const attachmentRows = [
			...this.ctx.storage.sql.exec(
				`SELECT * FROM attachments WHERE email_id IN (${placeholders})`,
				...emailIds,
			),
		] as any[];

		// Group attachments by email_id
		const attachmentsByEmail = new Map<string, any[]>();
		for (const att of attachmentRows) {
			const list = attachmentsByEmail.get(att.email_id) || [];
			list.push(att);
			attachmentsByEmail.set(att.email_id, list);
		}

		return emailRows.map((email) => ({
			...email,
			read: !!email.read,
			starred: !!email.starred,
			attachments: attachmentsByEmail.get(email.id) || [],
		}));
	}

	async updateEmail(
		id: string,
		{ read, starred }: { read?: boolean; starred?: boolean },
	) {
		const data: { read?: number; starred?: number } = {};
		if (read !== undefined) {
			data.read = read ? 1 : 0;
		}
		if (starred !== undefined) {
			data.starred = starred ? 1 : 0;
		}

		if (Object.keys(data).length === 0) {
			return this.getEmail(id);
		}

		this.db
			.update(schema.emails)
			.set(data)
			.where(eq(schema.emails.id, id))
			.run();

		return this.getEmail(id);
	}

	// ── Mute ───────────────────────────────────────────────────────

	#isMuted(threadId: string | null | undefined): boolean {
		if (!threadId) return false;
		return [...this.ctx.storage.sql.exec(`SELECT 1 FROM muted_threads WHERE thread_id = ?1`, threadId)].length > 0;
	}

	#threadOf(id: string): string | null {
		const row = this.db.select({ thread_id: schema.emails.thread_id }).from(schema.emails).where(eq(schema.emails.id, id)).get();
		return row ? (row.thread_id ?? id) : null;
	}

	/**
	 * Mute a conversation, as in Gmail: it leaves the inbox (to Archive) and
	 * later replies go straight to Archive, read, with no notification.
	 */
	async mute(id: string): Promise<boolean> {
		const thread = this.#threadOf(id);
		if (!thread) return false;
		this.ctx.storage.sql.exec(`INSERT OR IGNORE INTO muted_threads (thread_id, created_at) VALUES (?1, ?2)`, thread, Date.now());
		this.ctx.storage.sql.exec(
			`UPDATE emails SET folder_id = ?1, snoozed_until = NULL WHERE (thread_id = ?2 OR id = ?2) AND folder_id IN (?3, ?4)`,
			Folders.ARCHIVE,
			thread,
			Folders.INBOX,
			Folders.SNOOZED,
		);
		return true;
	}

	async unmute(id: string): Promise<boolean> {
		const thread = this.#threadOf(id);
		if (!thread) return false;
		this.ctx.storage.sql.exec(`DELETE FROM muted_threads WHERE thread_id = ?1`, thread);
		return true;
	}

	#folderExists(id: string): boolean {
		return !!this.db.select({ id: schema.folders.id }).from(schema.folders).where(eq(schema.folders.id, id)).get();
	}

	/**
	 * Run one filter over mail already in the inbox (newest 2,000), as Gmail's
	 * "Also apply filter to matching conversations". Returns how many matched.
	 */
	async applyFilterToInbox(filter: MailFilter): Promise<number> {
		const rows = [
			...this.ctx.storage.sql.exec(
				`SELECT e.id, e.sender, e.recipient, e.cc, e.subject, COALESCE(e.body_text, '') AS text,
					EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = e.id AND COALESCE(a.disposition, '') != 'inline') AS has_att
				 FROM emails e WHERE e.folder_id = ?1 ORDER BY e.date DESC LIMIT 2000`,
				Folders.INBOX,
			),
		] as Array<{ id: string; sender: string; recipient: string; cc: string | null; subject: string; text: string; has_att: number }>;
		const target = filter.actions.trash
			? Folders.TRASH
			: filter.actions.moveTo && this.#folderExists(filter.actions.moveTo)
				? filter.actions.moveTo
				: filter.actions.archive
					? Folders.ARCHIVE
					: null;
		let n = 0;
		for (const r of rows) {
			if (!matchesFilter(filter, { sender: r.sender ?? "", recipient: r.recipient ?? "", cc: r.cc, subject: r.subject ?? "", text: r.text, hasAttachment: !!r.has_att })) continue;
			n++;
			const set: Record<string, unknown> = {};
			if (target) set.folder_id = target;
			if (filter.actions.markRead) set.read = 1;
			if (filter.actions.star) set.starred = 1;
			if (Object.keys(set).length) this.db.update(schema.emails).set(set).where(eq(schema.emails.id, r.id)).run();
			if (filter.actions.label && this.#labelExists(filter.actions.label)) await this.setLabels([r.id], [filter.actions.label]);
		}
		return n;
	}

	/** Mark everything in a folder read (the folder header's "Mark all as read"). */
	async markFolderRead(folderId: string): Promise<number> {
		const cur = this.ctx.storage.sql.exec(`UPDATE emails SET read = 1 WHERE folder_id = ?1 AND read = 0`, folderId);
		return cur.rowsWritten;
	}

	async markThreadRead(threadId: string) {
		this.ctx.storage.sql.exec(
			`UPDATE emails SET read = 1 WHERE thread_id = ? AND read = 0`,
			threadId,
		);
		return { threadId, markedRead: true };
	}

	async deleteEmail(id: string) {
		const email = this.db
			.select({ id: schema.emails.id })
			.from(schema.emails)
			.where(eq(schema.emails.id, id))
			.get();

		if (!email) return null;

		const emailAttachments = this.db
			.select({
				id: schema.attachments.id,
				filename: schema.attachments.filename,
			})
			.from(schema.attachments)
			.where(eq(schema.attachments.email_id, id))
			.all();

		this.db
			.delete(schema.emails)
			.where(eq(schema.emails.id, id))
			.run();
		this.ctx.storage.sql.exec("DELETE FROM email_labels WHERE email_id = ?1", id);

		return emailAttachments;
	}

	async getAttachment(id: string) {
		return (
			this.db
				.select()
				.from(schema.attachments)
				.where(eq(schema.attachments.id, id))
				.get() ?? null
		);
	}

	// ── Labels ─────────────────────────────────────────────────────
	// A label belongs to a conversation: applying one tags every message in
	// it, and a conversation shows the labels any of its messages carry.

	/** Every message in the same conversations as these. */
	#conversationMembers(ids: string[]): string[] {
		if (!ids.length) return [];
		const ph = ids.map((_, i) => `?${i + 1}`).join(",");
		const rows = [
			...this.ctx.storage.sql.exec(
				`SELECT id FROM emails WHERE COALESCE(thread_id, id) IN (SELECT COALESCE(thread_id, id) FROM emails WHERE id IN (${ph}))`,
				...ids,
			),
		] as Array<{ id: string }>;
		return rows.map((r) => r.id);
	}

	/** Labels with how many conversations carry each (all, and unread), outside Spam and Trash. */
	async listLabels() {
		return [
			...this.ctx.storage.sql.exec(
				`SELECT l.id, l.name, l.color,
					COUNT(DISTINCT CASE WHEN e.folder_id NOT IN ('spam', 'trash') THEN COALESCE(e.thread_id, e.id) END) AS total,
					COUNT(DISTINCT CASE WHEN e.read = 0 AND e.folder_id NOT IN ('spam', 'trash') THEN COALESCE(e.thread_id, e.id) END) AS unread
				 FROM labels l
				 LEFT JOIN email_labels el ON el.label_id = l.id
				 LEFT JOIN emails e ON e.id = el.email_id
				 GROUP BY l.id
				 ORDER BY l.name COLLATE NOCASE`,
			),
		] as Array<{ id: string; name: string; color: string | null; total: number; unread: number }>;
	}

	#labelExists(id: string): boolean {
		return [...this.ctx.storage.sql.exec("SELECT 1 FROM labels WHERE id = ?1", id)].length > 0;
	}

	/** null when a label of that name exists already. */
	async createLabel(name: string, color: string | null) {
		const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
		try {
			this.ctx.storage.sql.exec("INSERT INTO labels (id, name, color, created_at) VALUES (?1, ?2, ?3, ?4)", id, name, color, Date.now());
		} catch (e) {
			if (e instanceof Error && e.message.includes("UNIQUE")) return null;
			throw e;
		}
		return { id, name, color, total: 0, unread: 0 };
	}

	/** "missing" if there's no such label, "taken" if the new name is in use. */
	async updateLabel(id: string, patch: { name?: string; color?: string | null }): Promise<"ok" | "missing" | "taken"> {
		if (!this.#labelExists(id)) return "missing";
		try {
			if (patch.name !== undefined) this.ctx.storage.sql.exec("UPDATE labels SET name = ?2 WHERE id = ?1", id, patch.name);
			if (patch.color !== undefined) this.ctx.storage.sql.exec("UPDATE labels SET color = ?2 WHERE id = ?1", id, patch.color);
		} catch (e) {
			if (e instanceof Error && e.message.includes("UNIQUE")) return "taken";
			throw e;
		}
		return "ok";
	}

	async deleteLabel(id: string): Promise<boolean> {
		if (!this.#labelExists(id)) return false;
		this.ctx.storage.sql.exec("DELETE FROM email_labels WHERE label_id = ?1", id);
		this.ctx.storage.sql.exec("DELETE FROM labels WHERE id = ?1", id);
		return true;
	}

	/** Adds and removes labels on whole conversations; returns how many messages changed hands. */
	async setLabels(ids: string[], add: string[] = [], remove: string[] = []): Promise<number> {
		const members = this.#conversationMembers(ids.slice(0, 200));
		const adding = add.filter((l) => this.#labelExists(l));
		for (const m of members) {
			for (const l of adding) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO email_labels (email_id, label_id) VALUES (?1, ?2)", m, l);
			for (const l of remove) this.ctx.storage.sql.exec("DELETE FROM email_labels WHERE email_id = ?1 AND label_id = ?2", m, l);
		}
		return members.length;
	}

	/** List rows with `labels`: the ids of every label on their conversation. */
	async withLabels<T extends { id: string; thread_id?: string | null }>(rows: T[]): Promise<(T & { labels: string[] })[]> {
		const convs = [...new Set(rows.map((r) => r.thread_id || r.id))];
		const byConv = new Map<string, string[]>();
		for (let i = 0; i < convs.length; i += 90) {
			const chunk = convs.slice(i, i + 90);
			const ph = chunk.map((_, j) => `?${j + 1}`).join(",");
			const found = [
				...this.ctx.storage.sql.exec(
					`SELECT DISTINCT COALESCE(e.thread_id, e.id) AS conv, el.label_id
					 FROM email_labels el JOIN emails e ON e.id = el.email_id
					 WHERE COALESCE(e.thread_id, e.id) IN (${ph})`,
					...chunk,
				),
			] as Array<{ conv: string; label_id: string }>;
			for (const f of found) byConv.set(f.conv, [...(byConv.get(f.conv) ?? []), f.label_id]);
		}
		return rows.map((r) => ({ ...r, labels: byConv.get(r.thread_id || r.id) ?? [] }));
	}

	// ── Folders (Drizzle) ──────────────────────────────────────────

	async getFolders() {
		const result = this.db
			.select({
				id: schema.folders.id,
				name: schema.folders.name,
				unreadCount: sql<number>`COALESCE(SUM(CASE WHEN ${schema.emails.read} = 0 THEN 1 ELSE 0 END), 0)`.mapWith(Number),
			})
			.from(schema.folders)
			.leftJoin(schema.emails, eq(schema.emails.folder_id, schema.folders.id))
			.groupBy(schema.folders.id, schema.folders.name)
			.all();
		return result;
	}

	async createFolder(id: string, name: string, is_deletable: number = 1) {
		try {
			const result = this.db
				.insert(schema.folders)
				.values({ id, name, is_deletable })
				.returning({ id: schema.folders.id, name: schema.folders.name })
				.get();
			return { ...result, unreadCount: 0 };
		} catch (e: unknown) {
			if (e instanceof Error && e.message.includes("UNIQUE constraint failed")) {
				return null;
			}
			throw e;
		}
	}

	async updateFolder(id: string, name: string) {
		const result = this.db
			.update(schema.folders)
			.set({ name })
			.where(eq(schema.folders.id, id))
			.returning({ id: schema.folders.id, name: schema.folders.name })
			.get();
		return result;
	}

	async deleteFolder(id: string) {
		const folder = this.db
			.select({ is_deletable: schema.folders.is_deletable })
			.from(schema.folders)
			.where(eq(schema.folders.id, id))
			.get();

		if (!folder || folder.is_deletable === 0) {
			return false;
		}

		this.db
			.delete(schema.folders)
			.where(eq(schema.folders.id, id))
			.run();

		return true;
	}

	async moveEmail(id: string, folderId: string) {
		const folder = this.db
			.select({ id: schema.folders.id })
			.from(schema.folders)
			.where(eq(schema.folders.id, folderId))
			.get();

		if (!folder) return false;

		this.db
			.update(schema.emails)
			.set({ folder_id: folderId, snoozed_until: null })
			.where(eq(schema.emails.id, id))
			.run();

		return true;
	}

	// ── Snooze ─────────────────────────────────────────────────────

	/** The messages of this email's conversation that sit in `folderId` (default: the email's own folder). */
	#conversationInFolder(id: string, folderId?: string): string[] {
		const email = this.db
			.select({ thread_id: schema.emails.thread_id, folder_id: schema.emails.folder_id })
			.from(schema.emails)
			.where(eq(schema.emails.id, id))
			.get();
		if (!email) return [];
		const folder = folderId ?? email.folder_id;
		if (!email.thread_id) return email.folder_id === folder ? [id] : [];
		return [
			...this.ctx.storage.sql.exec(
				`SELECT id FROM emails WHERE folder_id = ?1 AND (thread_id = ?2 OR id = ?3)`,
				folder,
				email.thread_id,
				id,
			),
		].map((r: any) => r.id as string);
	}

	/**
	 * Snooze a conversation until `until` (ISO time): its messages in the
	 * email's folder move to Snoozed and come back to the inbox, unread, then.
	 */
	async snooze(id: string, until: string, mailboxId?: string): Promise<number> {
		// Remembered so the alarm can send the "it's back" notification for this mailbox.
		if (mailboxId) await this.ctx.storage.put("mailbox_id", mailboxId);
		const ids = this.#conversationInFolder(id);
		for (const msg of ids) {
			this.db.update(schema.emails).set({ folder_id: Folders.SNOOZED, snoozed_until: until }).where(eq(schema.emails.id, msg)).run();
		}
		if (ids.length) await this.armAlarm();
		return ids.length;
	}

	/** Bring a snoozed conversation back to the inbox now. */
	async unsnooze(id: string): Promise<number> {
		const ids = this.#conversationInFolder(id, Folders.SNOOZED);
		for (const msg of ids) {
			this.db.update(schema.emails).set({ folder_id: Folders.INBOX, snoozed_until: null }).where(eq(schema.emails.id, msg)).run();
		}
		await this.armAlarm();
		return ids.length;
	}

	/**
	 * Return everything whose snooze is over; the newest message of each
	 * conversation becomes unread. Returns those newest messages.
	 */
	#wakeSnoozed(now: number): { id: string; sender: string; subject: string }[] {
		const due = [
			...this.ctx.storage.sql.exec(
				`SELECT id, COALESCE(thread_id, id) AS conv, date, sender, subject FROM emails WHERE folder_id = ?1 AND snoozed_until <= ?2`,
				Folders.SNOOZED,
				new Date(now).toISOString(),
			),
		] as { id: string; conv: string; date: string; sender: string; subject: string }[];
		if (!due.length) return [];
		const newest = new Map<string, { id: string; date: string; sender: string; subject: string }>();
		for (const r of due) {
			const cur = newest.get(r.conv);
			if (!cur || (r.date ?? "") > (cur.date ?? "")) newest.set(r.conv, r);
		}
		for (const r of due) {
			const unread = newest.get(r.conv)?.id === r.id;
			this.db
				.update(schema.emails)
				.set({ folder_id: Folders.INBOX, snoozed_until: null, ...(unread ? { read: 0 } : {}) })
				.where(eq(schema.emails.id, r.id))
				.run();
		}
		return [...newest.values()].map((r) => ({ id: r.id, sender: r.sender ?? "", subject: r.subject ?? "" }));
	}

	#nextSnoozeAt(): number | null {
		const row = [
			...this.ctx.storage.sql.exec(`SELECT MIN(snoozed_until) AS next FROM emails WHERE folder_id = ?1`, Folders.SNOOZED),
		][0] as { next: string | null } | undefined;
		if (!row?.next) return null;
		const t = Date.parse(row.next);
		return Number.isNaN(t) ? null : t;
	}

	/** The earliest thing the alarm has to do: a queued send or a snooze ending. */
	// ── Follow-up reminders ────────────────────────────────────────

	/** Remind about this conversation if nobody replies by `dueAt` (ms). */
	async setFollowup(emailId: string, dueAt: number, mailboxId?: string): Promise<boolean> {
		const row = ([...this.ctx.storage.sql.exec("SELECT id, COALESCE(thread_id, id) AS thread FROM emails WHERE id = ?1", emailId)] as Array<{ id: string; thread: string }>)[0];
		if (!row) return false;
		if (mailboxId) await this.ctx.storage.put("mailbox_id", mailboxId);
		this.ctx.storage.sql.exec(
			"INSERT OR REPLACE INTO followups (thread_id, email_id, due_at, created_at, notified) VALUES (?1, ?2, ?3, ?4, 0)",
			row.thread,
			row.id,
			dueAt,
			Date.now(),
		);
		await this.armAlarm();
		return true;
	}

	/** Cancels the reminder on this message's conversation. */
	async clearFollowup(emailId: string): Promise<boolean> {
		const row = ([...this.ctx.storage.sql.exec("SELECT COALESCE(thread_id, id) AS thread FROM emails WHERE id = ?1", emailId)] as Array<{ thread: string }>)[0];
		const thread = row?.thread ?? emailId;
		const had = [...this.ctx.storage.sql.exec("SELECT 1 FROM followups WHERE thread_id = ?1", thread)].length > 0;
		this.ctx.storage.sql.exec("DELETE FROM followups WHERE thread_id = ?1", thread);
		return had;
	}

	/** Reminders, soonest first, with what was sent; `due` once the time has passed. */
	async listFollowups() {
		const now = Date.now();
		const rows = [
			...this.ctx.storage.sql.exec(
				`SELECT f.thread_id, f.email_id, f.due_at, f.created_at, e.subject, e.recipient, e.date
				 FROM followups f JOIN emails e ON e.id = f.email_id
				 ORDER BY f.due_at`,
			),
		] as Array<{ thread_id: string; email_id: string; due_at: number; created_at: number; subject: string; recipient: string; date: string }>;
		return rows.map((r) => ({ ...r, due: r.due_at <= now }));
	}

	#nextFollowupAt(): number | null {
		const row = ([...this.ctx.storage.sql.exec("SELECT MIN(due_at) AS t FROM followups WHERE notified = 0")] as Array<{ t: number | null }>)[0];
		return row?.t ?? null;
	}

	/** Reminders that just came due (marked, so each notifies once). */
	#dueFollowups(now: number) {
		const due = [
			...this.ctx.storage.sql.exec(
				`SELECT f.thread_id, f.email_id, e.subject, e.recipient FROM followups f JOIN emails e ON e.id = f.email_id
				 WHERE f.notified = 0 AND f.due_at <= ?1`,
				now,
			),
		] as Array<{ thread_id: string; email_id: string; subject: string; recipient: string }>;
		for (const d of due) this.ctx.storage.sql.exec("UPDATE followups SET notified = 1 WHERE thread_id = ?1", d.thread_id);
		return due;
	}

	#nextWake(): number | null {
		const times = [this.outbox.nextWakeAt(), this.#nextSnoozeAt(), this.#nextFollowupAt()].filter((t): t is number => t !== null);
		return times.length ? Math.min(...times) : null;
	}

	// ── Search (raw SQL — dynamic condition builder) ───────────────

	/**
	 * Build WHERE conditions and params for search queries.
	 * Shared between searchEmails and countSearchResults.
	 */
	#buildSearchConditions(
		options: SearchFilterOptions,
		tableAlias = "",
	): { conditions: string[]; params: (string | number)[] } {
		const { query, folder, from, to, subject, date_start, date_end, is_read, is_starred, has_attachment, exclude_folders, label_id } = options;
		const prefix = tableAlias ? `${tableAlias}.` : "";
		const conditions: string[] = [];
		const params: (string | number)[] = [];
		let paramIdx = 0;

		const addParam = (value: string | number) => {
			paramIdx++;
			params.push(value);
			return `?${paramIdx}`;
		};

		// Text filters go through the FTS5 index (migration 11), combined into one MATCH.
		const match = [
			ftsTerms(query),
			ftsTerms(from, "sender"),
			ftsTerms(to, "recipients"),
			ftsTerms(subject, "subject"),
		].filter(Boolean).join(" AND ");
		if (match) {
			const p = addParam(match);
			conditions.push(`${prefix}rowid IN (SELECT rowid FROM emails_fts WHERE emails_fts MATCH ${p})`);
		}
		if (folder) {
			const p = addParam(folder);
			conditions.push(`${prefix}folder_id = (SELECT id FROM folders WHERE name = ${p} OR id = ${p} LIMIT 1)`);
		}
		if (date_start) { const p = addParam(date_start); conditions.push(`${prefix}date >= ${p}`); }
		if (date_end) { const p = addParam(date_end); conditions.push(`${prefix}date <= ${p}`); }
		if (is_read !== undefined) { const p = addParam(is_read ? 1 : 0); conditions.push(`${prefix}read = ${p}`); }
		if (is_starred !== undefined) { const p = addParam(is_starred ? 1 : 0); conditions.push(`${prefix}starred = ${p}`); }
		if (has_attachment) { conditions.push(`${prefix}id IN (SELECT DISTINCT email_id FROM attachments)`); }
		for (const f of exclude_folders ?? []) { const p = addParam(f); conditions.push(`${prefix}folder_id != ${p}`); }
		if (label_id) { const p = addParam(label_id); conditions.push(`COALESCE(${prefix}thread_id, ${prefix}id) IN (SELECT COALESCE(le.thread_id, le.id) FROM email_labels el JOIN emails le ON le.id = el.email_id WHERE el.label_id = ${p})`); }

		return { conditions, params };
	}

	async searchEmails(options: SearchFilterOptions & { page?: number; limit?: number }) {
		const { page = 1, limit: rawLimit = 25 } = options;
		const limit = Math.min(Math.max(rawLimit, 1), 100);
		const { conditions, params } = this.#buildSearchConditions(options, "e");

		const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
		const offset = (page - 1) * limit;

		const query = `
			SELECT e.id, e.subject, e.sender, e.recipient, e.cc, e.bcc, e.date,
				e.read, e.starred, e.in_reply_to, e.email_references,
				e.thread_id, e.folder_id,
				SUBSTR(COALESCE(e.body_text, e.body), 1, 300) as snippet,
				f.name as folder_name,
				EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = e.id AND COALESCE(a.disposition, '') != 'inline') as has_attachments
			FROM emails e
			LEFT JOIN folders f ON e.folder_id = f.id
			${where}
			ORDER BY e.date DESC LIMIT ?${params.length + 1} OFFSET ?${params.length + 2}`;
		params.push(limit, offset);

		const result = this.ctx.storage.sql.exec(query, ...params);
		return [...result].map((row: any) => ({
			...row,
			read: !!row.read,
			starred: !!row.starred,
			has_attachments: !!row.has_attachments,
		}));
	}

	/**
	 * Count total search results matching the given filters (for pagination).
	 */
	async countSearchResults(options: SearchFilterOptions) {
		const { conditions, params } = this.#buildSearchConditions(options);

		const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
		const query = `SELECT COUNT(*) as total FROM emails ${where}`;

		const row = [...this.ctx.storage.sql.exec(query, ...params)][0] as
			| { total: number }
			| undefined;
		return row?.total ?? 0;
	}

	// ── Threading helpers (raw SQL) ────────────────────────────────

	async findThreadBySubject(subject: string, senderAddress?: string): Promise<string | null> {
		const normalized = subject
			.replace(/^(?:(?:re|fwd?|fw|aw|wg|r[eé]f|sv)\s*:\s*)+/i, "")
			.trim()
			.toLowerCase();

		if (!normalized) return null;

		const result = this.ctx.storage.sql.exec(
			`SELECT thread_id, subject,
			        GROUP_CONCAT(DISTINCT LOWER(sender)) as senders,
			        GROUP_CONCAT(DISTINCT LOWER(recipient)) as recipients
			 FROM emails
			 WHERE thread_id IS NOT NULL
			   AND date >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
			 GROUP BY thread_id
			 ORDER BY MAX(date) DESC
			 LIMIT 50`,
		);

		const normalizedSender = senderAddress?.toLowerCase().trim();

		for (const row of result) {
			const rowSubject = String((row as any).subject || "")
				.replace(/^(?:(?:re|fwd?|fw|aw|wg|r[eé]f|sv)\s*:\s*)+/i, "")
				.trim()
				.toLowerCase();
			if (rowSubject !== normalized) continue;

			if (normalizedSender) {
				const threadSenders = String((row as any).senders || "");
				const threadRecipients = String((row as any).recipients || "");
				const allParticipants = `${threadSenders},${threadRecipients}`;
				if (!allParticipants.includes(normalizedSender)) {
					continue;
				}
			}

			return String((row as any).thread_id);
		}
		return null;
	}

	// ── Inbound (see ./ingest.ts) ──────────────────────────────────

	/**
	 * Thread for an inbound message (B14): the thread of the newest stored
	 * message it references, else its References root / In-Reply-To (so
	 * siblings group), else a subject match, else a new thread.
	 */
	private resolveThread(p: { inReplyTo: string | null; references: string[]; subject: string; sender: string; fallback: string }): string {
		const candidates = [...new Set([p.inReplyTo, ...[...p.references].reverse()].filter(Boolean) as string[])];
		if (candidates.length > 0) {
			const placeholders = candidates.map((_, i) => `?${i + 1}`).join(", ");
			const row = [...this.ctx.storage.sql.exec(
				`SELECT thread_id FROM emails WHERE message_id IN (${placeholders}) AND thread_id IS NOT NULL
				 ORDER BY date DESC LIMIT 1`,
				...candidates,
			)][0] as { thread_id: string } | undefined;
			if (row) return row.thread_id;
			return p.references[0] || p.inReplyTo || p.fallback;
		}
		return p.fallback;
	}

	/**
	 * Parse a raw message the Worker stored in R2 and file it in the Inbox.
	 * Runs in the DO because parsing large mail exceeds a plain Worker's CPU on Free.
	 */
	async ingestRaw(input: { key: string; id: string; envelopeTo: string; envelopeFrom?: string; autoReply?: AutoReplySettings; fromName?: string; filters?: MailFilter[] }) {
		const obj = await this.env.BUCKET.get(input.key);
		if (!obj) throw new Error(`ingestRaw: raw message not found at ${input.key}`);
		const p = await parseInbound(await obj.arrayBuffer(), input.id, input.envelopeTo, this.env.BUCKET);

		let threadId = this.resolveThread({ inReplyTo: p.inReplyTo, references: p.references, subject: p.subject, sender: p.sender, fallback: input.id });
		if (threadId === input.id && !p.inReplyTo && p.references.length === 0) {
			threadId = (await this.findThreadBySubject(p.subject, p.sender || undefined)) ?? input.id;
		}

		const muted = this.#isMuted(threadId);
		// Filters (Settings) decide the folder, read and star; a muted conversation still goes to Archive, read.
		const filtered = applyFilters(
			input.filters,
			{ sender: p.sender, recipient: p.recipient, cc: p.cc, subject: p.subject, text: p.bodyText, hasAttachment: p.attachments.some((a) => a.disposition !== "inline") },
			(id) => this.#folderExists(id),
		);
		const folder = muted ? Folders.ARCHIVE : filtered.folder;
		this.insertEmail(folder, {
			read: muted || filtered.read,
			starred: filtered.starred,
			id: input.id,
			subject: p.subject,
			sender: p.sender,
			recipient: p.recipient,
			cc: p.cc,
			bcc: p.bcc,
			date: p.date,
			body: p.body,
			body_text: p.bodyText,
			in_reply_to: p.inReplyTo,
			email_references: p.references.length > 0 ? JSON.stringify(p.references) : null,
			thread_id: threadId,
			message_id: p.messageId,
			raw_headers: p.rawHeaders,
			raw_key: input.key,
		}, p.attachments);
		if (p.sender && p.sender.toLowerCase() !== input.envelopeTo.toLowerCase()) {
			this.ctx.storage.sql.exec("DELETE FROM followups WHERE thread_id = ?1", threadId);
		}
		for (const l of filtered.labels) {
			if (this.#labelExists(l)) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO email_labels (email_id, label_id) VALUES (?1, ?2)", input.id, l);
		}

		let autoReplied = false;
		try {
			if (!muted && folder !== Folders.TRASH) autoReplied = await this.maybeAutoReply(input, p, threadId);
		} catch (e) {
			console.error("Auto-reply failed:", (e as Error).message);
		}

		// Only mail that lands in the inbox, unread, notifies.
		const quiet = muted || folder !== Folders.INBOX || filtered.read;
		return { emailId: input.id, threadId, sender: p.sender, subject: p.subject, autoReplied, muted: quiet, folder };
	}

	/** Queue the vacation reply for an inbound message if the rules allow it. */
	private async maybeAutoReply(
		input: { envelopeTo: string; envelopeFrom?: string; autoReply?: AutoReplySettings; fromName?: string },
		p: ParsedInbound,
		threadId: string,
	): Promise<boolean> {
		if (!input.autoReply?.enabled) return false;
		const now = Date.now();
		const last = [...this.ctx.storage.sql.exec(`SELECT replied_at FROM auto_replied WHERE sender = ?`, p.sender)][0] as
			| { replied_at: number }
			| undefined;
		const decision = decideAutoReply({
			settings: input.autoReply,
			mailbox: input.envelopeTo,
			sender: p.sender,
			envelopeFrom: input.envelopeFrom ?? "",
			headers: JSON.parse(p.rawHeaders || "[]"),
			nowMs: now,
			lastRepliedAt: last?.replied_at ?? null,
		});
		if (!decision.reply) return false;

		const name = safeDisplayName(input.fromName);
		const message = input.autoReply.message ?? "";
		const { email, payload } = buildOutgoing({
			fromHeader: name ? `"${name}" <${input.envelopeTo}>` : input.envelopeTo,
			fromEmail: input.envelopeTo,
			to: [p.sender],
			cc: [],
			bcc: [],
			subject: autoReplySubject(input.autoReply, p.subject),
			html: textToHtml(message),
			text: message,
			inReplyTo: p.messageId,
			references: p.messageId ? [...p.references, p.messageId] : p.references,
			threadId,
			headers: { "Auto-Submitted": "auto-replied" },
		});
		const result = await this.enqueueOutgoing({ email, attachments: [], payload, delayMs: 0 });
		if (!result.ok) {
			console.warn("Auto-reply not queued:", result.error);
			return false;
		}
		this.ctx.storage.sql.exec(
			`INSERT INTO auto_replied (sender, replied_at) VALUES (?1, ?2)
			 ON CONFLICT(sender) DO UPDATE SET replied_at = excluded.replied_at`,
			p.sender,
			now,
		);
		return true;
	}

	/** Create or replace a draft in one transaction (the old delete-then-create could lose it). */
	async saveDraft(draft: EmailData, replaceId?: string | null) {
		this.ctx.storage.transactionSync(() => {
			if (replaceId) {
				this.db.delete(schema.emails)
					.where(and(eq(schema.emails.id, replaceId), eq(schema.emails.folder_id, Folders.DRAFT)))
					.run();
			}
			this.insertEmail(Folders.DRAFT, draft, []);
		});
	}

	/**
	 * Delete all of this mailbox's data. Returns the email ids so the caller
	 * can remove their R2 attachment blobs.
	 */
	async purge(): Promise<string[]> {
		const ids = [...this.ctx.storage.sql.exec(`SELECT id FROM emails`)].map((r) => String((r as { id: string }).id));
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
		// This instance may keep serving requests (e.g. the mailbox is recreated), so rebuild the schema.
		applyMigrations(this.ctx.storage.sql, mailboxMigrations, this.ctx.storage);
		return ids;
	}

	// ── Outbox (see ./outbox.ts) ───────────────────────────────────

	/**
	 * Queue an outgoing message: write the Sent row and the outbox row in one
	 * transaction (optionally consuming a draft, B9), then arm the alarm.
	 * Returns an error string when the recipient limits would be exceeded.
	 */
	async enqueueOutgoing(input: {
		email: EmailData;
		attachments: AttachmentData[];
		payload: OutboxPayload;
		delayMs: number;
		draftId?: string | null;
	}): Promise<{ ok: true; id: string; sendAt: number } | { ok: false; error: string; status: 400 | 429 }> {
		const now = Date.now();
		const count = input.payload.to.length + (input.payload.cc?.length ?? 0) + (input.payload.bcc?.length ?? 0);
		const sendAt = now + Math.max(0, input.delayMs);
		// A scheduled message counts against the UTC day it will be sent on.
		const quotaError = this.outbox.checkQuota(count, Math.max(now, sendAt));
		if (quotaError) {
			return { ok: false, error: quotaError, status: count > 0 && count <= 50 ? 429 : 400 };
		}

		this.ctx.storage.transactionSync(() => {
			if (input.draftId) {
				this.db.delete(schema.emails)
					.where(and(eq(schema.emails.id, input.draftId), eq(schema.emails.folder_id, Folders.DRAFT)))
					.run();
			}
			this.insertEmail(Folders.SENT, { ...input.email, delivery_status: "queued" }, input.attachments);
			this.outbox.insert(input.email.id, input.payload, sendAt, now);
		});

		await this.armAlarm();
		return { ok: true, id: input.email.id, sendAt };
	}

	/** Undo send: move a still-queued message back to Drafts. */
	async cancelOutgoing(id: string): Promise<"cancelled" | "not_found" | "too_late"> {
		const now = Date.now();
		const result = this.ctx.storage.transactionSync(() => {
			const r = this.outbox.cancel(id, now);
			if (r === "cancelled") {
				this.db.update(schema.emails)
					.set({ folder_id: Folders.DRAFT, delivery_status: null })
					.where(eq(schema.emails.id, id))
					.run();
			}
			return r;
		});
		await this.armAlarm();
		return result;
	}

	/**
	 * The Scheduled view: messages waiting in the outbox for a later send time
	 * (not the short undo window), soonest first, with when they'll go.
	 */
	async listScheduled(page = 1, limit = 25) {
		const now = Date.now();
		const lim = Math.min(Math.max(limit, 1), 100);
		const rows = [
			...this.ctx.storage.sql.exec(
				`SELECT e.id, e.subject, e.sender, e.recipient, e.cc, e.date, e.read, e.starred, e.thread_id, e.folder_id,
					SUBSTR(COALESCE(e.body_text, e.body), 1, 300) AS snippet, o.send_at,
					EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = e.id AND COALESCE(a.disposition, '') != 'inline') AS has_attachments
				 FROM outbox o JOIN emails e ON e.id = o.id
				 WHERE o.status = 'queued' AND o.attempts = 0 AND o.send_at > ?1 + 30000
				 ORDER BY o.send_at ASC LIMIT ?2 OFFSET ?3`,
				now,
				lim,
				(Math.max(page, 1) - 1) * lim,
			),
		].map((r: any) => ({ ...r, read: true, starred: !!r.starred, has_attachments: !!r.has_attachments, send_at: new Date(r.send_at).toISOString() }));
		const total = ([...this.ctx.storage.sql.exec(`SELECT COUNT(*) AS n FROM outbox WHERE status = 'queued' AND attempts = 0 AND send_at > ?1 + 30000`, now)][0] as { n: number }).n;
		return { emails: rows, totalCount: total };
	}

	async getOutboxEntry(id: string) {
		const row = this.outbox.get(id);
		if (!row) return null;
		const { payload: _payload, ...rest } = row;
		return rest;
	}

	async getSendQuota() {
		const now = Date.now();
		const day = new Date(now).toISOString().slice(0, 10);
		return { day, used: this.outbox.recipientsUsed(day), limit: 100, pausedUntil: this.outbox.pausedUntil() || null };
	}

	/** Storage use for the Settings meter. DO SQLite is capped at 1 GB per object on Free (plan §A6). */
	async getStorageStats() {
		const row = [...this.ctx.storage.sql.exec(
			`SELECT (SELECT COUNT(*) FROM emails) AS emails,
			        (SELECT COUNT(*) FROM attachments) AS attachments,
			        (SELECT COALESCE(SUM(size), 0) FROM attachments) AS attachment_bytes`,
		)][0] as { emails: number; attachments: number; attachment_bytes: number };
		return {
			databaseBytes: this.ctx.storage.sql.databaseSize,
			databaseLimitBytes: 1024 * 1024 * 1024,
			emails: row.emails,
			attachments: row.attachments,
			attachmentBytes: row.attachment_bytes,
		};
	}

	/** Add one AI call to today's (UTC) usage. */
	async recordAiUsage(model: string, inputTokens: number, outputTokens: number) {
		const day = new Date().toISOString().slice(0, 10);
		const input = Math.max(0, Math.round(inputTokens || 0));
		const output = Math.max(0, Math.round(outputTokens || 0));
		this.ctx.storage.sql.exec(
			`INSERT INTO ai_usage (day, model, calls, input_tokens, output_tokens, neurons) VALUES (?1, ?2, 1, ?3, ?4, ?5)
			 ON CONFLICT(day, model) DO UPDATE SET calls = calls + 1, input_tokens = input_tokens + ?3,
			   output_tokens = output_tokens + ?4, neurons = neurons + ?5`,
			day, model, input, output, neuronsFor(model, input, output),
		);
		// Keep 60 days.
		const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
		this.ctx.storage.sql.exec(`DELETE FROM ai_usage WHERE day < ?`, cutoff);
	}

	/** Today's AI usage (UTC day) by model, with the estimated Neuron total. */
	async getAiUsage() {
		const day = new Date().toISOString().slice(0, 10);
		const models = [...this.ctx.storage.sql.exec(
			`SELECT model, calls, input_tokens, output_tokens, neurons FROM ai_usage WHERE day = ? ORDER BY neurons DESC`,
			day,
		)] as Array<{ model: string; calls: number; input_tokens: number; output_tokens: number; neurons: number }>;
		const neurons = models.reduce((n, m) => n + m.neurons, 0);
		return { day, neurons, limit: FREE_NEURONS_PER_DAY, models };
	}

	/**
	 * People you correspond with, for recipient suggestions: who wrote to you
	 * and who you wrote to, most frequent and recent first. Bounded reads
	 * (latest 2,000 messages) to stay inside the Free plan's limits.
	 */
	async getContacts(limit = 300) {
		const rows = [...this.ctx.storage.sql.exec(
			`SELECT sender, recipient, cc, bcc, folder_id, date FROM emails
			 WHERE folder_id NOT IN ('draft', 'spam', 'trash') ORDER BY date DESC LIMIT 2000`,
		)] as Array<{ sender: string; recipient: string | null; cc: string | null; bcc: string | null; folder_id: string; date: string }>;
		const own = new Set<string>();
		const seen = new Map<string, { address: string; count: number; last: string; sent: number }>();
		const add = (raw: string, date: string, sent: boolean) => {
			const m = raw.match(/<([^>]+)>/);
			const address = (m ? m[1] : raw).trim().toLowerCase();
			if (!address.includes("@") || address.length > 254) return;
			const c = seen.get(address) ?? { address, count: 0, last: date, sent: 0 };
			c.count++;
			if (sent) c.sent++;
			if (date > c.last) c.last = date;
			seen.set(address, c);
		};
		for (const r of rows) {
			if (r.folder_id === "sent") {
				own.add(r.sender.toLowerCase());
				for (const list of [r.recipient, r.cc, r.bcc]) for (const a of (list ?? "").split(",")) if (a.trim()) add(a, r.date, true);
			} else if (r.sender) {
				add(r.sender, r.date, false);
			}
		}
		for (const a of own) seen.delete(a);
		// People you've written to count double; then recency breaks ties.
		const people = [...seen.values()]
			.sort((a, b) => b.sent * 2 + b.count - (a.sent * 2 + a.count) || b.last.localeCompare(a.last))
			.slice(0, limit);

		// Saved details (and saved people you haven't emailed yet), and groups.
		const saved = new Map(
			([...this.ctx.storage.sql.exec("SELECT * FROM contacts")] as unknown as SavedContact[]).map((c) => [c.email, c]),
		);
		const groupsOf = new Map<string, string[]>();
		for (const m of [...this.ctx.storage.sql.exec("SELECT group_id, email FROM contact_group_members")] as Array<{ group_id: string; email: string }>) {
			groupsOf.set(m.email, [...(groupsOf.get(m.email) ?? []), m.group_id]);
		}
		const out = people.map(({ address, count, last }) => contactRow(address, saved.get(address), groupsOf.get(address), count, last));
		const listed = new Set(people.map((p) => p.address));
		for (const [address, c] of saved) if (!listed.has(address)) out.push(contactRow(address, c, groupsOf.get(address), 0, null));
		return out;
	}

	/** Saves details about a person (creating them if new); empty strings clear a field. */
	async saveContact(email: string, patch: ContactPatch) {
		const now = Date.now();
		const prev = ([...this.ctx.storage.sql.exec("SELECT * FROM contacts WHERE email = ?1", email)] as unknown as SavedContact[])[0];
		const v = (k: keyof ContactPatch) => (patch[k] === undefined ? (prev?.[k] ?? null) : patch[k] === "" ? null : patch[k]);
		this.ctx.storage.sql.exec(
			`INSERT INTO contacts (email, name, phone, company, title, notes, starred, created_at, updated_at)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
			 ON CONFLICT(email) DO UPDATE SET name = ?2, phone = ?3, company = ?4, title = ?5, notes = ?6, starred = ?7, updated_at = ?8`,
			email,
			v("name"),
			v("phone"),
			v("company"),
			v("title"),
			v("notes"),
			patch.starred === undefined ? (prev?.starred ?? 0) : patch.starred ? 1 : 0,
			now,
		);
	}

	/** Forgets what you saved about someone (their mail stays). */
	async deleteContact(email: string): Promise<boolean> {
		const had = [...this.ctx.storage.sql.exec("SELECT 1 FROM contacts WHERE email = ?1", email)].length > 0;
		this.ctx.storage.sql.exec("DELETE FROM contacts WHERE email = ?1", email);
		this.ctx.storage.sql.exec("DELETE FROM contact_group_members WHERE email = ?1", email);
		return had;
	}

	async listContactGroups() {
		const groups = [...this.ctx.storage.sql.exec("SELECT id, name FROM contact_groups ORDER BY name COLLATE NOCASE")] as Array<{ id: string; name: string }>;
		const members = [...this.ctx.storage.sql.exec("SELECT group_id, email FROM contact_group_members ORDER BY email")] as Array<{ group_id: string; email: string }>;
		return groups.map((g) => ({ ...g, members: members.filter((m) => m.group_id === g.id).map((m) => m.email) }));
	}

	/** null when the name is taken. */
	async createContactGroup(name: string, members: string[] = []) {
		const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
		try {
			this.ctx.storage.sql.exec("INSERT INTO contact_groups (id, name, created_at) VALUES (?1, ?2, ?3)", id, name, Date.now());
		} catch (e) {
			if (e instanceof Error && e.message.includes("UNIQUE")) return null;
			throw e;
		}
		for (const m of members) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO contact_group_members (group_id, email) VALUES (?1, ?2)", id, m);
		return { id, name, members: [...new Set(members)] };
	}

	async updateContactGroup(id: string, patch: { name?: string; add?: string[]; remove?: string[] }): Promise<"ok" | "missing" | "taken"> {
		if (![...this.ctx.storage.sql.exec("SELECT 1 FROM contact_groups WHERE id = ?1", id)].length) return "missing";
		try {
			if (patch.name !== undefined) this.ctx.storage.sql.exec("UPDATE contact_groups SET name = ?2 WHERE id = ?1", id, patch.name);
		} catch (e) {
			if (e instanceof Error && e.message.includes("UNIQUE")) return "taken";
			throw e;
		}
		for (const m of patch.add ?? []) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO contact_group_members (group_id, email) VALUES (?1, ?2)", id, m);
		for (const m of patch.remove ?? []) this.ctx.storage.sql.exec("DELETE FROM contact_group_members WHERE group_id = ?1 AND email = ?2", id, m);
		return "ok";
	}

	// ── AI cache (summaries, smart replies) ────────────────────────

	async getAiCache(key: string): Promise<string | null> {
		const row = ([...this.ctx.storage.sql.exec("SELECT value FROM ai_cache WHERE key = ?1", key)] as Array<{ value: string }>)[0];
		return row?.value ?? null;
	}

	async setAiCache(key: string, value: string) {
		this.ctx.storage.sql.exec("INSERT OR REPLACE INTO ai_cache (key, value, created_at) VALUES (?1, ?2, ?3)", key, value, Date.now());
		// Keep the newest 1,000.
		this.ctx.storage.sql.exec("DELETE FROM ai_cache WHERE key NOT IN (SELECT key FROM ai_cache ORDER BY created_at DESC LIMIT 1000)");
	}

	async deleteContactGroup(id: string): Promise<boolean> {
		const had = [...this.ctx.storage.sql.exec("SELECT 1 FROM contact_groups WHERE id = ?1", id)].length > 0;
		this.ctx.storage.sql.exec("DELETE FROM contact_group_members WHERE group_id = ?1", id);
		this.ctx.storage.sql.exec("DELETE FROM contact_groups WHERE id = ?1", id);
		return had;
	}

	/** Saves (or refreshes) a browser's push subscription. */
	async savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }) {
		this.ctx.storage.sql.exec(
			`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?1, ?2, ?3, ?4)
			 ON CONFLICT(endpoint) DO UPDATE SET p256dh = ?2, auth = ?3
			 WHERE p256dh IS NOT ?2 OR auth IS NOT ?3`,
			sub.endpoint, sub.p256dh, sub.auth, Date.now(),
		);
	}

	async deletePushSubscription(endpoint: string) {
		this.ctx.storage.sql.exec(`DELETE FROM push_subscriptions WHERE endpoint = ?`, endpoint);
	}

	/** Devices signed up for notifications (for the admin console): where and since when. */
	async listPushDevices() {
		return ([...this.ctx.storage.sql.exec(`SELECT endpoint, created_at FROM push_subscriptions ORDER BY created_at DESC`)] as Array<{ endpoint: string; created_at: number }>).map((d) => ({
			endpoint: d.endpoint,
			service: (() => {
				try {
					return new URL(d.endpoint).host;
				} catch {
					return "unknown";
				}
			})(),
			created_at: d.created_at,
		}));
	}

	/** Neurons per day for the last `days` days (oldest first), for the admin chart. */
	async getAiUsageHistory(days = 14) {
		const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
		const rows = [...this.ctx.storage.sql.exec(`SELECT day, SUM(neurons) AS neurons, SUM(calls) AS calls FROM ai_usage WHERE day >= ? GROUP BY day ORDER BY day`, since)] as Array<{ day: string; neurons: number; calls: number }>;
		const byDay = new Map(rows.map((r) => [r.day, r]));
		return Array.from({ length: days }, (_, i) => {
			const day = new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
			return { day, neurons: byDay.get(day)?.neurons ?? 0, calls: byDay.get(day)?.calls ?? 0 };
		});
	}

	async listPushSubscriptions() {
		return [...this.ctx.storage.sql.exec(`SELECT endpoint, p256dh, auth FROM push_subscriptions`)] as Array<{ endpoint: string; p256dh: string; auth: string }>;
	}

	async checkSuppressed(emails: string[]) {
		return this.outbox.suppressed(emails);
	}

	/** Apply a verified Resend webhook. Returns "duplicate" for an already-seen svix-id. */
	async applyWebhook(svixId: string, event: WebhookEvent): Promise<"applied" | "duplicate" | "ignored"> {
		const now = Date.now();
		return this.ctx.storage.transactionSync(() => {
			if (!this.outbox.markWebhookSeen(svixId, now)) return "duplicate";
			if (event.type.startsWith("suppression.")) {
				this.outbox.applySuppression(event);
				return "applied";
			}
			const match = this.outbox.resolveEmailEvent(event, (id) => {
				const row = this.db.select({ s: schema.emails.delivery_status })
					.from(schema.emails).where(eq(schema.emails.id, id)).get();
				return row?.s ?? null;
			});
			if (!match) return "ignored";
			const set: { delivery_status?: string; message_id?: string } = {};
			if (match.status) set.delivery_status = match.status;
			if (match.messageId) set.message_id = match.messageId;
			if (Object.keys(set).length > 0) {
				this.db.update(schema.emails).set(set).where(eq(schema.emails.id, match.id)).run();
			}
			return "applied";
		});
	}

	private async armAlarm() {
		const next = this.#nextWake();
		if (next === null) {
			await this.ctx.storage.deleteAlarm();
			return;
		}
		const current = await this.ctx.storage.getAlarm();
		if (current === null || current > next || current < Date.now() - 60_000) {
			await this.ctx.storage.setAlarm(next);
		}
	}

	async alarm() {
		const now = Date.now();
		await this.outbox.processDue(now, (id, status) => {
			this.db.update(schema.emails).set({ delivery_status: status }).where(eq(schema.emails.id, id)).run();
		});
		const woken = this.#wakeSnoozed(now);
		const followups = this.#dueFollowups(now);
		// Snoozed mail that comes back notifies like new mail (a few at most); due reminders say so.
		const mailboxId = woken.length || followups.length ? await this.ctx.storage.get<string>("mailbox_id") : undefined;
		if (mailboxId) {
			const self = this as unknown as DurableObjectStub<MailboxDO>;
			for (const w of woken.slice(0, 3)) await notifyNewMail(this.env, self, mailboxId, { emailId: w.id, sender: w.sender, subject: w.subject });
			for (const f of followups.slice(0, 3)) await notifyFollowup(this.env, self, mailboxId, { emailId: f.email_id, recipient: f.recipient, subject: f.subject });
		}
		const next = this.#nextWake();
		if (next !== null) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1000));
	}

	// ── Email creation (Drizzle) ───────────────────────────────────

	async createEmail(
		folder: string,
		email: EmailData,
		attachments: AttachmentData[],
	) {
		this.insertEmail(folder, email, attachments);
	}

	/** Synchronous insert so it can run inside transactionSync. */
	private insertEmail(
		folder: string,
		email: EmailData,
		attachments: AttachmentData[],
	) {
		// Resolve folder name or ID to the actual folder ID.
		const folderRow = this.db
			.select({ id: schema.folders.id })
			.from(schema.folders)
			.where(or(eq(schema.folders.id, folder), eq(schema.folders.name, folder)))
			.limit(1)
			.get();

		if (!folderRow) {
			throw new Error(
				`createEmail: folder "${folder}" not found. ` +
					"Ensure the folder exists before inserting an email.",
			);
		}

		const folderId = folderRow.id;
		const isSent = folderId === Folders.SENT;

		// Sent emails are always read — the sender obviously knows what they wrote.
		// This prevents sent replies from inflating thread_unread_count.
		this.db
			.insert(schema.emails)
			.values({
				id: email.id,
				folder_id: folderId,
				subject: email.subject,
				sender: email.sender,
				recipient: email.recipient,
				cc: email.cc ?? null,
				bcc: email.bcc ?? null,
				date: email.date,
				read: isSent ? 1 : (email.read ? 1 : 0),
				starred: email.starred ? 1 : 0,
				body: email.body,
				in_reply_to: email.in_reply_to ?? null,
				email_references: email.email_references ?? null,
				thread_id: email.thread_id ?? null,
				message_id: email.message_id ?? null,
				raw_headers: email.raw_headers ?? null,
				delivery_status: email.delivery_status ?? null,
				body_text: email.body_text ?? null,
				raw_key: email.raw_key ?? null,
			})
			.run();

		// DO SQLite allows 100 bound parameters per statement (plan §A6); an
		// attachment row binds 7, so insert at most 14 rows at a time.
		for (let i = 0; i < attachments.length; i += ATTACHMENT_ROWS_PER_INSERT) {
			this.db.insert(schema.attachments).values(attachments.slice(i, i + ATTACHMENT_ROWS_PER_INSERT)).run();
		}
	}
}
