/**
 * RPC entrypoint for other Workers on this account (the agentic-inbox Worker
 * binds it as a service binding). Service bindings never leave Cloudflare and
 * can't be called from the internet, so there is no Access check here.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { FREE_STORAGE_BYTES } from "../shared/limits";
import type { Item } from "./drive-do";
import { abortUpload, beginUpload, completeUpload, indexBatch, putFile, uploadPart, type BeginUpload } from "./files";
import { shareExpiry, shareUrl } from "./api";
import type { DriveAdminRpc } from "@agentic/contracts/admin";
import { driveStub, type Env } from "./types";

export type DriveItem = Pick<Item, "id" | "parent_id" | "kind" | "name" | "size" | "mime" | "created_at" | "updated_at">;

function slim(i: Item): DriveItem {
	return { id: i.id, parent_id: i.parent_id, kind: i.kind, name: i.name, size: i.size, mime: i.mime, created_at: i.created_at, updated_at: i.updated_at };
}

/**
 * Mail calls this on behalf of a signed-in person, so every method takes that
 * person's Access email as `owner` and scopes to their files — Mail can't reach
 * one user's Drive while acting for another. Mail passes the mailbox user's
 * email; see agentic-inbox/workers/routes/drive.ts.
 */
export class DriveService extends WorkerEntrypoint<Env> {
	/** Web address of the Drive app, and the owner's storage use. */
	async info(owner: string) {
		const stats = await driveStub(this.env).stats(owner);
		return { url: this.env.PUBLIC_URL, ...stats, limit: FREE_STORAGE_BYTES };
	}

	async list(owner: string, parentId: string | null) {
		const r = await driveStub(this.env).list(parentId, owner);
		return { breadcrumbs: r.breadcrumbs, items: r.items.map(slim) };
	}

	async search(owner: string, query: string) {
		return (await driveStub(this.env).search(query, owner)).map(slim);
	}

	async getItem(owner: string, id: string) {
		const i = await driveStub(this.env).getItem(id, owner);
		return i && !i.trashed_at ? slim(i) : null;
	}

	/** Save a stream (e.g. an email attachment) into a folder path such as ["From email"]. */
	async saveFile(owner: string, f: { name: string; size: number; mime?: string; body: ReadableStream<Uint8Array>; folder?: string[]; source?: string }) {
		const parentId = f.folder?.length ? await driveStub(this.env).ensureFolderPath(f.folder, owner) : null;
		return slim(await putFile(this.env, { parentId, name: f.name, size: f.size, mime: f.mime, body: f.body, source: f.source }, owner));
	}

	/** Start a multipart upload into a folder path; parts then go through uploadPart. */
	async beginUpload(owner: string, b: Omit<BeginUpload, "parentId"> & { folder?: string[] }) {
		const parentId = b.folder?.length ? await driveStub(this.env).ensureFolderPath(b.folder, owner) : null;
		const r = await beginUpload(this.env, { ...b, parentId }, owner);
		return "file" in r ? { file: slim(r.file) } : r;
	}

	async uploadPart(owner: string, uploadId: string, partNumber: number, body: ReadableStream<Uint8Array>, length: number) {
		return uploadPart(this.env, uploadId, partNumber, body, length, owner);
	}

	async completeUpload(owner: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>, source?: string) {
		return slim(await completeUpload(this.env, uploadId, parts, owner, source));
	}

	async abortUpload(owner: string, uploadId: string) {
		await abortUpload(this.env, uploadId, owner);
	}

	/** A public download link for a file. `days` null means it never expires. */
	async createShareLink(owner: string, itemId: string, days?: number | null) {
		const s = await driveStub(this.env).createShare(itemId, shareExpiry(days), owner);
		return { url: shareUrl(this.env, s.token), token: s.token, expiresAt: s.expires_at };
	}
}

/**
 * RPC entrypoint for the admin console (agentic-admin). Separate from
 * DriveService so Mail's binding can't reach admin actions.
 */
export class DriveAdmin extends WorkerEntrypoint<Env> implements DriveAdminRpc {
	async overview() {
		const drive = driveStub(this.env);
		const [stats, shares, index, trash] = await Promise.all([drive.stats(), drive.listAllShares(), drive.indexStatus(), drive.listTrash()]);
		return { url: this.env.PUBLIC_URL, ...stats, limit: FREE_STORAGE_BYTES, shares: shares.length, index, trashItems: trash.length };
	}

	async shares() {
		const list = await driveStub(this.env).listAllShares();
		return list.map((s) => ({ ...s, url: shareUrl(this.env, s.token) }));
	}

	async revokeShare(token: string) {
		return driveStub(this.env).revokeShare(token);
	}

	async emptyTrash() {
		return driveStub(this.env).emptyTrash();
	}

	/** Indexes a batch of files not yet searchable; `done` when there are none left. */
	async reindex() {
		const looked = await indexBatch(this.env, 25);
		return { indexed: looked, done: looked < 25 };
	}
}
