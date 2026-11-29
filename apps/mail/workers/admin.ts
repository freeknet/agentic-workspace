/**
 * RPC entrypoint for the admin console (agentic-admin), bound as a service
 * binding. Service bindings never leave Cloudflare and can't be called from
 * the internet, so there is no Access check here; the admin Worker checks
 * Access itself. Nothing in Mail binds this entrypoint.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { neuronsFor } from "../shared/ai-models";
import { listMailboxes } from "./lib/email-helpers";
import { createMailboxRecord, deleteMailboxData, MailboxAdminError } from "./lib/mailbox-admin";
import { MailboxSettingsSchema } from "./index";
import type { Env } from "./types";

type Settings = Record<string, unknown>;

/** Errors cross RPC as plain Errors: the status rides in the message as "[404] …". */
function rethrow(e: unknown): never {
	if (e instanceof MailboxAdminError) throw new Error(`[${e.status}] ${e.message}`);
	throw e;
}

export class MailAdmin extends WorkerEntrypoint<Env> {
	#stub(id: string) {
		return this.env.MAILBOX.get(this.env.MAILBOX.idFromName(id));
	}

	async #settings(id: string): Promise<Settings | null> {
		const obj = await this.env.BUCKET.get(`mailboxes/${id}.json`);
		return obj ? ((await obj.json()) as Settings) : null;
	}

	/** Domains and addresses this deployment may serve, and where it lives. */
	async config() {
		return {
			domains: (this.env.DOMAINS || "").split(",").map((d) => d.trim()).filter(Boolean),
			emailAddresses: (this.env.EMAIL_ADDRESSES ?? []) as string[],
			url: "https://mail.example.com",
		};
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
		return {
			id,
			settings,
			storage,
			ai: { ...ai, models: ai.models.map((m) => ({ ...m, neurons: m.neurons || neuronsFor(m.model, m.input_tokens, m.output_tokens) })) },
			aiHistory: await stub.getAiUsageHistory(14),
			sending: quota,
			devices,
			folders,
		};
	}

	/** Replaces a mailbox's settings (validated like the web API). */
	async updateSettings(id: string, settings: unknown) {
		const parsed = MailboxSettingsSchema.safeParse(settings);
		if (!parsed.success) throw new Error(`[400] ${parsed.error.issues[0]?.message ?? "Invalid settings"}`);
		if (!(await this.env.BUCKET.head(`mailboxes/${id}.json`))) throw new Error("[404] Mailbox not found");
		await this.env.BUCKET.put(`mailboxes/${id}.json`, JSON.stringify(parsed.data));
		return parsed.data;
	}

	async createMailbox(email: string, name: string) {
		try {
			return await createMailboxRecord(this.env, email, name);
		} catch (e) {
			rethrow(e);
		}
	}

	async deleteMailbox(id: string) {
		try {
			await deleteMailboxData(this.env, id);
			return true;
		} catch (e) {
			rethrow(e);
		}
	}

	/** Signs a device out of new-mail notifications. */
	async removeDevice(id: string, endpoint: string) {
		await this.#stub(id).deletePushSubscription(endpoint);
		return true;
	}
}
