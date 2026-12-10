/**
 * RPC entrypoint for the admin console (agentic-admin), bound as a service
 * binding. Service bindings never leave Cloudflare and can't be called from
 * the internet, so there is no Access check here; the admin Worker checks
 * Access itself. Nothing in Mail binds this entrypoint.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { neuronsFor } from "../shared/ai-models";
import { listMailboxes } from "./lib/email-helpers";
import { audit, createMailboxRecord, deleteMailboxData, listAudit, MailboxAdminError, policyFor } from "./lib/mailbox-admin";
import { membersOf, membersRequired } from "./lib/mailbox-access";
import { z } from "zod";
import { MailboxSettingsSchema } from "./index";
import type { MailAdminRpc } from "@agentic/contracts/admin";
import type { Env } from "./types";

type Settings = Record<string, unknown>;

/** Errors cross RPC as plain Errors: the status rides in the message as "[404] …". */
function rethrow(e: unknown): never {
	if (e instanceof MailboxAdminError) throw new Error(`[${e.status}] ${e.message}`);
	throw e;
}

export class MailAdmin extends WorkerEntrypoint<Env> implements MailAdminRpc {
	#stub(id: string) {
		return this.env.MAILBOX.get(this.env.MAILBOX.idFromName(id));
	}

	async #settings(id: string): Promise<Settings | null> {
		const obj = await this.env.BUCKET.get(`mailboxes/${id}.json`);
		return obj ? ((await obj.json()) as Settings) : null;
	}

	/** The deployment's mailbox rules (wrangler.jsonc vars), and where Mail lives. */
	async config() {
		const p = policyFor(this.env);
		return {
			domains: p.domains,
			emailAddresses: p.fixed,
			mailboxCreation: p.mode,
			maxMailboxes: p.max,
			reserved: p.reserved,
			plusAddressing: p.plusAddressing,
			requireMembers: membersRequired(this.env),
			url: (this.env as { MAIL_URL?: string }).MAIL_URL ?? "",
		};
	}

	/** Recent admin actions, newest first. */
	async auditLog(limit = 100) {
		return listAudit(this.env, limit);
	}

	/** Every mailbox with its numbers: storage, today's AI and sending, unread, devices. */
	async overview() {
		const boxes = await listMailboxes(this.env.BUCKET);
		const rows = await Promise.all(
			boxes.map(async (m) => {
				const stub = this.#stub(m.id);
				const [settings, storage, ai, quota, folders, push, labels, contacts] = await Promise.all([
					this.#settings(m.id),
					stub.getStorageStats(),
					stub.getAiUsage(),
					stub.getSendQuota(),
					stub.getFolders() as Promise<Array<{ id: string; unreadCount?: number }>>,
					stub.listPushSubscriptions(),
					stub.listLabels(),
					stub.getContacts(),
				]);
				return {
					id: m.id,
					name: (settings?.fromName as string) || m.id,
					storage,
					ai: { neurons: ai.neurons, limit: ai.limit },
					sending: quota,
					inboxUnread: folders.find((f) => f.id === "inbox")?.unreadCount ?? 0,
					spamUnread: folders.find((f) => f.id === "spam")?.unreadCount ?? 0,
					devices: push.length,
					labels: labels.length,
					savedContacts: contacts.filter((c) => c.saved).length,
					autoReply: !!(settings?.autoReply as { enabled?: boolean } | undefined)?.enabled,
					forwarding: !!(settings?.forwarding as { enabled?: boolean } | undefined)?.enabled,
					autoDraft: !!(settings?.agent as { autoDraft?: boolean } | undefined)?.autoDraft,
					members: membersOf(settings),
				};
			}),
		);
		return { mailboxes: rows, config: await this.config() };
	}

	/** One mailbox in detail: settings, numbers, AI by model, notification devices. */
	async mailbox(id: string) {
		const settings = await this.#settings(id);
		if (!settings) throw new Error("[404] Mailbox not found");
		const stub = this.#stub(id);
		const [storage, ai, quota, devices, folders] = await Promise.all([
			stub.getStorageStats(),
			stub.getAiUsage(),
			stub.getSendQuota(),
			stub.listPushDevices(),
			stub.getFolders() as Promise<Array<{ id: string; name: string; unreadCount?: number }>>,
		]);
		const { access: _access, ...rest } = settings;
		return {
			id,
			settings: rest,
			members: membersOf(settings),
			storage,
			ai: { ...ai, models: ai.models.map((m) => ({ ...m, neurons: m.neurons || neuronsFor(m.model, m.input_tokens, m.output_tokens) })) },
			aiHistory: await stub.getAiUsageHistory(14),
			sending: quota,
			devices,
			folders,
		};
	}

	/** Replaces a mailbox's settings (validated like the web API); who may open it is kept. */
	async updateSettings(id: string, settings: unknown, actor = "admin") {
		const parsed = MailboxSettingsSchema.safeParse(settings);
		if (!parsed.success) throw new Error(`[400] ${parsed.error.issues[0]?.message ?? "Invalid settings"}`);
		const stored = await this.#settings(id);
		if (!stored) throw new Error("[404] Mailbox not found");
		await this.env.BUCKET.put(`mailboxes/${id}.json`, JSON.stringify(stored.access ? { ...parsed.data, access: stored.access } : parsed.data));
		await audit(this.env, { actor, action: "mailbox.settings", target: id });
		return parsed.data;
	}

	/** Who may open the mailbox (Access sign-in emails); empty: no one (or, with REQUIRE_MAILBOX_MEMBERS "false", anyone Access lets in). */
	async setMembers(id: string, members: string[], actor = "admin") {
		const list = z.array(z.email().max(254)).max(50).safeParse(members.map((m) => m.trim().toLowerCase()).filter(Boolean));
		if (!list.success) throw new Error("[400] Members must be email addresses");
		const stored = await this.#settings(id);
		if (!stored) throw new Error("[404] Mailbox not found");
		const unique = [...new Set(list.data)];
		await this.env.BUCKET.put(`mailboxes/${id}.json`, JSON.stringify({ ...stored, access: { members: unique } }));
		await audit(this.env, { actor, action: "mailbox.members", target: id, detail: unique.length ? `${unique.length} member${unique.length === 1 ? "" : "s"}` : membersRequired(this.env) ? "no members: closed to everyone" : "open to everyone Access allows" });
		return unique;
	}

	async createMailbox(email: string, name: string, actor = "admin") {
		try {
			return await createMailboxRecord(this.env, email, name, {}, { via: "admin", actor });
		} catch (e) {
			rethrow(e);
		}
	}

	async deleteMailbox(id: string, actor = "admin") {
		try {
			await deleteMailboxData(this.env, id, actor);
			return true;
		} catch (e) {
			rethrow(e);
		}
	}

	/** Signs a device out of new-mail notifications. */
	async removeDevice(id: string, endpoint: string, actor = "admin") {
		await this.#stub(id).deletePushSubscription(endpoint);
		await audit(this.env, { actor, action: "device.remove", target: id });
		return true;
	}
}
