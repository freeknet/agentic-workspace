// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
	toolListMailboxes,
	toolListEmails,
	toolGetEmail,
	toolGetThread,
	toolSearchEmails,
	toolDraftReply,
	toolDraftEmail,
	toolUpdateDraft,
	toolDeleteEmail,
	toolSendReply,
	toolSendEmail,
	toolMarkEmailRead,
	toolMoveEmail,
} from "../lib/tools";
import { Folders, FOLDER_TOOL_DESCRIPTION, MOVE_FOLDER_TOOL_DESCRIPTION } from "../../shared/folders";
import type { Env } from "../types";
import type { AccessIdentity } from "../lib/access";
import { serviceTokenMailboxes } from "../lib/access";
import { canOpen, mcpIdentityOf, readSettings } from "../lib/mailbox-access";

/**
 * Per-caller authorization for the MCP tools. The web app and REST API scope
 * every mailbox operation to the signed-in person (lib/mailbox-access.ts); the
 * MCP endpoint must do the same, or any Access identity could read, send from
 * and delete every mailbox. `canUse` gates a single mailbox; `filterMailboxes`
 * trims `list_mailboxes` to what the caller may see.
 */
export interface McpAuthz {
	canUse(mailboxId: string): Promise<boolean>;
	filterMailboxes<T extends { id: string }>(all: T[]): Promise<T[]>;
}

/**
 * Build the authorization for a verified Access identity.
 * - A user is limited to the mailboxes they may open (membership).
 * - A service token is limited to MCP_SERVICE_TOKEN_MAILBOXES, or every
 *   mailbox when that is unset (see lib/access.ts).
 * - No identity means local development (no Access layer): full access, which
 *   matches identityOf()/canOpen(null) elsewhere.
 */
export function mcpAuthzFor(env: Env, identity: AccessIdentity | null): McpAuthz {
	if (identity === null) {
		return { canUse: async () => true, filterMailboxes: async (all) => all };
	}
	if (identity.kind === "user") {
		const email = identity.email.trim().toLowerCase();
		const allowed = async (id: string) => canOpen(env, await readSettings(env, id), email);
		return {
			canUse: allowed,
			filterMailboxes: async (all) => {
				const checks = await Promise.all(all.map((m) => allowed(m.id)));
				return all.filter((_, i) => checks[i]);
			},
		};
	}
	if (identity.kind === "service") {
		const scope = serviceTokenMailboxes(identity.clientId, (env as { MCP_SERVICE_TOKEN_MAILBOXES?: string }).MCP_SERVICE_TOKEN_MAILBOXES);
		if (scope === null) {
			return { canUse: async () => true, filterMailboxes: async (all) => all };
		}
		const set = new Set(scope);
		return {
			canUse: async (id) => set.has(id.trim().toLowerCase()),
			filterMailboxes: async (all) => all.filter((m) => set.has(m.id.trim().toLowerCase())),
		};
	}
	// Unknown identity: deny everything (the Access middleware already blocks these).
	return { canUse: async () => false, filterMailboxes: async () => [] };
}

/** Wrap a plain result object into MCP content format. */
function mcpText(result: unknown) {
	return {
		content: [
			{ type: "text" as const, text: JSON.stringify(result, null, 2) },
		],
	};
}

/** Wrap an error string into MCP error format. */
function mcpError(message: string) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
		isError: true as const,
	};
}

/**
 * Wrap a result that may contain an `error` field into MCP format,
 * automatically setting isError when appropriate.
 */
function mcpResult(result: Record<string, unknown>) {
	if ("error" in result) {
		return {
			content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
			isError: true as const,
		};
	}
	return mcpText(result);
}

/**
 * Build the MCP server with the email tools.
 *
 * Clients (Claude Code, Cursor, etc.) connect to the `/mcp` endpoint and can
 * list mailboxes, read/search emails, draft replies, send messages, and
 * manage folders. The endpoint is stateless (MCP SDK v2, `createMcpHandler`):
 * a fresh server answers each request, so no Durable Object holds sessions.
 * Clients that still speak the 2025 protocol are served by the SDK's
 * stateless fallback.
 */
export function createEmailMcpServer(env: Env, authz: McpAuthz): McpServer {
	const server = new McpServer({
		name: "agentic-inbox",
		version: "1.0.0",
	});

	/**
	 * Verify the caller may operate on this mailbox: it must exist AND the
	 * caller must be allowed to open it. A mailbox the caller may not open is
	 * reported as "not found" (the same as a missing one) so the endpoint never
	 * reveals which other mailboxes exist.
	 */
	const verifyMailbox = async (mailboxId: string) => {
		const notFound = mcpError(`Mailbox "${mailboxId}" not found. Use list_mailboxes to see available mailboxes.`);
		const obj = await env.BUCKET.head(`mailboxes/${mailboxId}.json`);
		if (!obj) return notFound;
		if (!(await authz.canUse(mailboxId))) return notFound;
		return null;
	};

	// ── list_mailboxes ─────────────────────────────────────────
	server.registerTool(
		"list_mailboxes",
		{ description: "List all available mailboxes", inputSchema: z.object({}) },
		async () => {
			const result = await toolListMailboxes(env);
			return mcpText(await authz.filterMailboxes(result));
		},
	);

	// ── list_emails ────────────────────────────────────────────
	server.registerTool(
		"list_emails",
		{
			description: "List emails in a mailbox folder. Returns email metadata (id, subject, sender, recipient, date, read/starred status, thread_id).",
			inputSchema: z.object({
				mailboxId: z
					.string()
					.describe("The mailbox email address (e.g. user@example.com)"),
				folder: z
					.string()
					.default(Folders.INBOX)
					.describe(FOLDER_TOOL_DESCRIPTION),
				limit: z
					.number()
					.default(20)
					.describe("Maximum number of emails to return"),
				page: z
					.number()
					.default(1)
					.describe("Page number for pagination"),
			}),
		},
		async ({ mailboxId, folder, limit, page }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolListEmails(env, mailboxId, { folder, limit, page });
			return mcpText(result);
		},
	);

	// ── get_email ──────────────────────────────────────────────
	server.registerTool(
		"get_email",
		{
			description: "Get a single email with its full body content. Use this to read the actual content of an email.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				emailId: z.string().describe("The email ID to retrieve"),
			}),
		},
		async ({ mailboxId, emailId }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolGetEmail(env, mailboxId, emailId);
			if ("error" in result) {
				return {
					content: [{ type: "text" as const, text: "Email not found" }],
					isError: true,
				};
			}
			return mcpText(result);
		},
	);

	// ── get_thread ─────────────────────────────────────────────
	server.registerTool(
		"get_thread",
		{
			description: "Get all emails in a conversation thread. Returns all messages sorted chronologically.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				threadId: z
					.string()
					.describe("The thread_id to retrieve all messages for"),
			}),
		},
		async ({ mailboxId, threadId }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolGetThread(env, mailboxId, threadId);
			return mcpText(result);
		},
	);

	// ── search_emails ──────────────────────────────────────────
	server.registerTool(
		"search_emails",
		{
			description: "Search for emails matching a query across subject and body fields.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				query: z.string().describe("Search query to match against subject and body"),
				folder: z
					.string()
					.optional()
					.describe("Optional folder to restrict search to"),
			}),
		},
		async ({ mailboxId, query, folder }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolSearchEmails(env, mailboxId, { query, folder });
			return mcpText(result);
		},
	);

	// ── draft_reply ────────────────────────────────────────────
	server.registerTool(
		"draft_reply",
		{
			description: "Draft a reply to an email and save it to the Drafts folder. Does NOT send — saves a draft for review.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				originalEmailId: z
					.string()
					.describe("The ID of the email being replied to"),
				to: z.email().describe("Recipient email address"),
				subject: z.string().describe("Subject line (usually 'Re: ...')"),
				bodyHtml: z
					.string()
					.describe("The HTML body of the reply"),
			}),
		},
		async ({ mailboxId, originalEmailId, to, subject, bodyHtml }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolDraftReply(env, mailboxId, {
				originalEmailId,
				to,
				subject,
				body: bodyHtml,
				isPlainText: false,
				runVerifyDraft: true,
			});
			return mcpResult(result);
		},
	);

	// ── create_draft ───────────────────────────────────────────
	server.registerTool(
		"create_draft",
		{
			description: "Create a new draft email. Can be a new email or a reply draft.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				to: z
					.string()
					.optional()
					.describe("Recipient email address (optional for early drafts)"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the draft"),
				in_reply_to: z
					.string()
					.optional()
					.describe("The ID of the email this draft is replying to (optional)"),
				thread_id: z
					.string()
					.optional()
					.describe("Thread ID to attach this draft to (optional)"),
			}),
		},
		async ({ mailboxId, to, subject, bodyHtml, in_reply_to, thread_id }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolDraftEmail(env, mailboxId, {
				to: to || "",
				subject,
				body: bodyHtml,
				isPlainText: false,
				runVerifyDraft: true,
				in_reply_to,
				thread_id,
			});
			if ("error" in result) {
				return mcpResult(result);
			}
			// Map the response to match the original create_draft output shape
			return mcpText({
				status: "draft_created",
				draftId: result.draftId,
				threadId: result.threadId,
				message: "Draft created in Drafts folder.",
			});
		},
	);

	// ── update_draft ───────────────────────────────────────────
	server.registerTool(
		"update_draft",
		{
			description: "Update an existing draft email's content.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				draftId: z.string().describe("The ID of the draft to update"),
				to: z
					.string()
					.optional()
					.describe("Updated recipient email address"),
				subject: z.string().optional().describe("Updated subject line"),
				bodyHtml: z.string().optional().describe("Updated HTML body"),
			}),
		},
		async ({ mailboxId, draftId, to, subject, bodyHtml }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolUpdateDraft(env, mailboxId, {
				draftId,
				to,
				subject,
				bodyHtml,
			});
			if ("error" in result) {
				if (result.error === "Draft not found") {
					return {
						content: [{ type: "text" as const, text: "Draft not found" }],
						isError: true,
					};
				}
				return mcpResult(result);
			}
			return mcpText(result);
		},
	);

	// ── delete_email ───────────────────────────────────────────
	server.registerTool(
		"delete_email",
		{
			description: "Permanently delete an email by ID.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				emailId: z.string().describe("The email ID to delete"),
			}),
		},
		async ({ mailboxId, emailId }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolDeleteEmail(env, mailboxId, emailId);
			return mcpResult(result);
		},
	);

	// ── send_reply ─────────────────────────────────────────────
	server.registerTool(
		"send_reply",
		{
			description: "Send a reply to an email. Only call after drafting and getting confirmation.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address to send from"),
				originalEmailId: z
					.string()
					.describe("The ID of the email being replied to"),
				to: z.email().describe("Recipient email address"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the reply"),
			}),
		},
		async ({ mailboxId, originalEmailId, to, subject, bodyHtml }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolSendReply(env, mailboxId, {
				originalEmailId,
				to,
				subject,
				bodyHtml,
			});
			if ("error" in result) {
				// Preserve the original MCP error format for send failures
				if (typeof result.error === "string" && result.error.startsWith("Failed to send")) {
					return {
						content: [{ type: "text" as const, text: result.error }],
						isError: true,
					};
				}
				if (result.error === "Original email not found") {
					return {
						content: [{ type: "text" as const, text: "Original email not found" }],
						isError: true,
					};
				}
				return mcpResult(result);
			}
			return mcpText(result);
		},
	);

	// ── send_email ─────────────────────────────────────────────
	server.registerTool(
		"send_email",
		{
			description: "Send a new email (not a reply). Only call after getting confirmation.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address to send from"),
				to: z.email().describe("Recipient email address"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the email"),
			}),
		},
		async ({ mailboxId, to, subject, bodyHtml }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolSendEmail(env, mailboxId, {
				to,
				subject,
				bodyHtml,
			});
			if ("error" in result) {
				if (typeof result.error === "string" && result.error.startsWith("Failed to send")) {
					return {
						content: [{ type: "text" as const, text: result.error }],
						isError: true,
					};
				}
				return mcpResult(result);
			}
			return mcpText(result);
		},
	);

	// ── mark_email_read ────────────────────────────────────────
	server.registerTool(
		"mark_email_read",
		{
			description: "Mark an email as read or unread.",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				emailId: z.string().describe("The email ID"),
				read: z.boolean().describe("true to mark as read, false for unread"),
			}),
		},
		async ({ mailboxId, emailId, read }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolMarkEmailRead(env, mailboxId, emailId, read);
			return mcpText(result);
		},
	);

	// ── move_email ─────────────────────────────────────────────
	server.registerTool(
		"move_email",
		{
			description: "Move an email to a different folder (inbox, sent, draft, archive, trash).",
			inputSchema: z.object({
				mailboxId: z.string().describe("The mailbox email address"),
				emailId: z.string().describe("The email ID"),
				folderId: z
					.string()
					.describe(MOVE_FOLDER_TOOL_DESCRIPTION),
			}),
		},
		async ({ mailboxId, emailId, folderId }) => {
			const denied = await verifyMailbox(mailboxId);
			if (denied) return denied;
			const result = await toolMoveEmail(env, mailboxId, emailId, folderId);
			if ("error" in result) {
				return {
					content: [
						{
							type: "text" as const,
							text: JSON.stringify({ error: "Failed to move email" }),
						},
					],
					isError: true,
				};
			}
			return mcpText(result);
		},
	);

	return server;
}

/**
 * Answer one request to /mcp. Browsers send an Origin header; only this
 * site's own origin is allowed (other sites stay blocked). MCP clients such
 * as Claude Code send no Origin.
 */
export function serveMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	// Authorize from the identity the Access middleware verified for this
	// request (workers/app.ts). null means local dev, where there is no Access.
	const authz = mcpAuthzFor(env, mcpIdentityOf(request));
	const handler = createMcpHandler(() => createEmailMcpServer(env, authz), {
		route: "/mcp",
		allowedOriginHostnames: [new URL(request.url).hostname],
	});
	return handler(request, env, ctx);
}
