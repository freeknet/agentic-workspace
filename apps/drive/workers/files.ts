/**
 * File bytes: R2 multipart uploads in, Range-aware streaming out.
 *
 * Everything here streams; no file is ever held in memory. A part is piped
 * through a FixedLengthStream because R2 needs to know a body's length.
 *
 * Every helper takes the caller's `owner` (an Access email) and passes it to
 * the Durable Object, so uploads, copies, edits and quota checks only ever see
 * that one account's files.
 */
import { FREE_STORAGE_BYTES, MAX_FILE_BYTES, MAX_PARTS, PART_SIZE, partCount, partLength } from "../shared/limits";
import { DriveError, type Item } from "./drive-do";
import { driveStub, type Env } from "./types";
import { downloadName, type EditorKind, indexable, MAX_EDIT_BYTES, MAX_VERSIONS, NEW_FILES, searchText } from "../shared/docs";

export interface BeginUpload {
	parentId: string | null;
	name: string;
	size: number;
	mime?: string;
	source?: string;
}

export type BeginResult =
	| { uploadId: string; partSize: number; partCount: number }
	| { file: Item };

const fileKey = (id: string) => `files/${id}`;

function cleanMime(mime?: string): string {
	const m = (mime ?? "").trim().toLowerCase();
	return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(m) ? m : "application/octet-stream";
}

export async function beginUpload(env: Env, b: BeginUpload, owner: string): Promise<BeginResult> {
	if (!Number.isSafeInteger(b.size) || b.size < 0) throw new DriveError("Invalid size");
	if (b.size > MAX_FILE_BYTES) throw new DriveError(`Files can be up to ${MAX_FILE_BYTES / 1024 ** 3} GB`, 413);
	const drive = driveStub(env);
	// Enforce the storage cap before starting the upload (copy and the editor
	// already do; direct uploads must too, or the drive can be grown without
	// limit). Per-owner, best-effort against concurrent uploads like the others.
	const stats = await drive.stats(owner);
	if (stats.bytes + b.size > FREE_STORAGE_BYTES) throw new DriveError("Not enough storage left", 413);
	const mime = cleanMime(b.mime);
	const id = crypto.randomUUID();
	const key = fileKey(id);
	if (b.size === 0) {
		await env.BUCKET.put(key, new Uint8Array(0), { httpMetadata: { contentType: mime } });
		return { file: await drive.addFile({ parentId: b.parentId, name: b.name, size: 0, mime, key, source: b.source }, owner) };
	}
	const mpu = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: mime } });
	try {
		await drive.recordUpload({ id, parent_id: b.parentId, name: b.name, size: b.size, mime, r2_key: key, mpu_id: mpu.uploadId }, owner);
	} catch (e) {
		await mpu.abort().catch(() => {});
		throw e;
	}
	return { uploadId: id, partSize: PART_SIZE, partCount: partCount(b.size) };
}

export async function uploadPart(
	env: Env,
	uploadId: string,
	partNumber: number,
	body: ReadableStream<Uint8Array> | null,
	contentLength: number,
	owner: string,
): Promise<{ partNumber: number; etag: string }> {
	const u = await driveStub(env).getUpload(uploadId, owner);
	if (!u) throw new DriveError("Upload not found", 404);
	if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > Math.min(MAX_PARTS, partCount(u.size))) {
		throw new DriveError("Invalid part number");
	}
	const expected = partLength(u.size, partNumber);
	if (!body || contentLength !== expected) throw new DriveError(`Part ${partNumber} must be ${expected} bytes`);
	const mpu = env.BUCKET.resumeMultipartUpload(u.r2_key, u.mpu_id);
	const { readable, writable } = new FixedLengthStream(expected);
	const [, part] = await Promise.all([body.pipeTo(writable), mpu.uploadPart(partNumber, readable)]);
	return { partNumber: part.partNumber, etag: part.etag };
}

export async function completeUpload(
	env: Env,
	uploadId: string,
	parts: Array<{ partNumber: number; etag: string }>,
	owner: string,
	source?: string,
): Promise<Item> {
	const drive = driveStub(env);
	const u = await drive.getUpload(uploadId, owner);
	if (!u) throw new DriveError("Upload not found", 404);
	const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
	if (sorted.length !== partCount(u.size) || sorted.some((p, i) => p.partNumber !== i + 1)) {
		throw new DriveError("Some parts are missing");
	}
	const mpu = env.BUCKET.resumeMultipartUpload(u.r2_key, u.mpu_id);
	const obj = await mpu.complete(sorted);
	if (obj.size !== u.size) {
		await env.BUCKET.delete(u.r2_key);
		await drive.removeUpload(uploadId);
		throw new DriveError("The uploaded size doesn't match");
	}
	return drive.finishUpload(uploadId, owner, source);
}

export async function abortUpload(env: Env, uploadId: string, owner: string): Promise<void> {
	const drive = driveStub(env);
	const u = await drive.getUpload(uploadId, owner);
	if (!u) return;
	await env.BUCKET.resumeMultipartUpload(u.r2_key, u.mpu_id).abort().catch(() => {});
	await drive.removeUpload(uploadId);
}

/** Store a whole stream of known size as one object (used for email attachments, well under 100 MB). */
export async function putFile(
	env: Env,
	f: { parentId: string | null; name: string; size: number; mime?: string; body: ReadableStream<Uint8Array>; source?: string },
	owner: string,
): Promise<Item> {
	if (f.size > PART_SIZE) throw new DriveError("Too large for a single upload; use a multipart upload");
	const stats = await driveStub(env).stats(owner);
	if (stats.bytes + f.size > FREE_STORAGE_BYTES) throw new DriveError("Not enough storage left", 413);
	const mime = cleanMime(f.mime);
	const key = fileKey(crypto.randomUUID());
	const { readable, writable } = new FixedLengthStream(f.size);
	await Promise.all([f.body.pipeTo(writable), env.BUCKET.put(key, readable, { httpMetadata: { contentType: mime } })]);
	try {
		return await driveStub(env).addFile({ parentId: f.parentId, name: f.name, size: f.size, mime, key, source: f.source }, owner);
	} catch (e) {
		await env.BUCKET.delete(key);
		throw e;
	}
}

/**
 * Make a copy of a file next to the original ("Copy of …"). Bytes are copied
 * inside R2: in one go when small, otherwise part by part (each part is a
 * ranged read piped into a multipart upload), so nothing is held in memory.
 */
export async function copyFile(env: Env, itemId: string, owner: string): Promise<Item> {
	const drive = driveStub(env);
	const item = await drive.getItem(itemId, owner);
	if (!item || item.trashed_at || item.kind !== "file" || !item.r2_key) throw new DriveError("File not found", 404);
	const stats = await drive.stats(owner);
	if (stats.bytes + item.size > FREE_STORAGE_BYTES) throw new DriveError("Not enough storage left for a copy", 413);
	const mime = item.mime ?? "application/octet-stream";
	const key = fileKey(crypto.randomUUID());
	if (item.size <= PART_SIZE) {
		const obj = await env.BUCKET.get(item.r2_key);
		if (!obj) throw new DriveError("File not found", 404);
		const { readable, writable } = new FixedLengthStream(item.size);
		await Promise.all([obj.body.pipeTo(writable), env.BUCKET.put(key, readable, { httpMetadata: { contentType: mime } })]);
	} else {
		const mpu = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: mime } });
		try {
			const parts: R2UploadedPart[] = [];
			for (let n = 1; n <= partCount(item.size); n++) {
				const length = partLength(item.size, n);
				const obj = await env.BUCKET.get(item.r2_key, { range: { offset: (n - 1) * PART_SIZE, length } });
				if (!obj) throw new DriveError("File not found", 404);
				const { readable, writable } = new FixedLengthStream(length);
				const [, part] = await Promise.all([obj.body.pipeTo(writable), mpu.uploadPart(n, readable)]);
				parts.push(part);
			}
			await mpu.complete(parts);
		} catch (e) {
			await mpu.abort().catch(() => {});
			throw e;
		}
	}
	try {
		const name = await drive.freeName(item.parent_id, `Copy of ${item.name}`, owner);
		return await drive.addFile({ parentId: item.parent_id, name, size: item.size, mime, key, source: item.source ?? undefined }, owner);
	} catch (e) {
		await env.BUCKET.delete(key);
		throw e;
	}
}

/**
 * Types safe to show inline on this origin. Everything else — including
 * HTML/XHTML, SVG, XML and XSL, and any unknown `application/*+xml` the
 * uploader might label a file with — is served as a download. An allowlist is
 * used rather than a denylist of "active" types so a novel scriptable type
 * can't slip through by not being on the list. The uploader chooses the MIME
 * type (including outside senders via Mail's "Save to Drive"), so this must
 * not be trusted to be safe.
 */
const INLINE_OK = /^(image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|audio\/|video\/|application\/pdf|text\/plain)\s*(;|$)/i;

function contentDisposition(kind: "inline" | "attachment", filename: string): string {
	const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * Stream a file's bytes, honouring Range (video seeking, PDF viewers) and
 * If-None-Match. Inline responses get a sandbox CSP so a file can't script
 * this origin; active types are always downloads. The caller supplies the
 * already owner-scoped (or share-resolved) item, so no owner is needed here.
 */
export async function serveFile(env: Env, item: Item, request: Request, opts: { download: boolean }): Promise<Response> {
	if (!item.r2_key) return new Response("Not found", { status: 404 });
	const obj = await env.BUCKET.get(item.r2_key, { range: request.headers, onlyIf: request.headers });
	if (!obj) return new Response("Not found", { status: 404 });
	const mime = item.mime ?? "application/octet-stream";
	const inline = !opts.download && INLINE_OK.test(mime);
	const headers = new Headers({
		"Content-Type": inline ? mime : mime.startsWith("text/") ? "text/plain; charset=utf-8" : mime,
		"Content-Disposition": contentDisposition(inline ? "inline" : "attachment", downloadName(item)),
		"Accept-Ranges": "bytes",
		ETag: obj.httpEtag,
		"X-Content-Type-Options": "nosniff",
		// The browser's PDF viewer doesn't run under a sandbox CSP; PDFs are shown by
		// that viewer, never as a page on this origin.
		"Content-Security-Policy":
			mime === "application/pdf" ? "default-src 'none'; object-src 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
		"Cache-Control": "private, max-age=0, must-revalidate",
	});
	if (!("body" in obj)) return new Response(null, { status: 304, headers });
	const range = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
	if (range && request.headers.has("range")) {
		const offset = range.offset ?? (range.suffix !== undefined ? obj.size - range.suffix : 0);
		const length = range.length ?? obj.size - offset;
		headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
		headers.set("Content-Length", String(length));
		return new Response(obj.body, { status: 206, headers });
	}
	headers.set("Content-Length", String(obj.size));
	return new Response(obj.body, { status: 200, headers });
}


// ── editing and search ────────────────────────────────────────────

/** Reads a small text file's contents into the search index (or marks it as not text). The item is already owner-scoped by the caller. */
export async function indexItem(env: Env, item: Item): Promise<void> {
	const drive = driveStub(env);
	if (item.kind !== "file" || !item.r2_key || !indexable(item)) return void (await drive.markIndexed([item.id]));
	const obj = await env.BUCKET.get(item.r2_key);
	if (!obj) return;
	await drive.indexContent(item.id, searchText(item, await obj.text()));
}

/** Indexes up to `limit` files not yet indexed; returns how many it looked at. Scoped to `owner`, or all owners for the admin reindex. */
export async function indexBatch(env: Env, limit = 25, owner?: string): Promise<number> {
	const batch = await driveStub(env).unindexed(limit, owner);
	for (const item of batch) await indexItem(env, item).catch((e) => console.error("Index failed:", (e as Error).message));
	return batch.length;
}

/** While editing, a new version is kept at most this often (autosave runs every few seconds). */
const VERSION_EVERY_MS = 10 * 60_000;

/**
 * Saves new contents for an edited file. The current contents become a
 * version first, unless one was kept in the last ten minutes (`force` always
 * keeps one, e.g. before a restore). The newest MAX_VERSIONS are kept; then
 * the search index is updated.
 */
export async function saveContent(env: Env, id: string, text: string, owner: string, force = false): Promise<Item> {
	const drive = driveStub(env);
	const item = await drive.getItem(id, owner);
	if (!item || item.trashed_at || item.kind !== "file" || !item.r2_key) throw new DriveError("File not found", 404);
	const bytes = new TextEncoder().encode(text);
	if (bytes.byteLength > MAX_EDIT_BYTES) throw new DriveError("Too big to save from the editor (5 MB)", 413);
	const stats = await drive.stats(owner);
	if (stats.bytes - item.size + bytes.byteLength + item.size > FREE_STORAGE_BYTES) throw new DriveError("Not enough storage left", 413);
	const mime = item.mime ?? "text/plain";
	const last = force ? null : await drive.lastVersionAt(id);
	const current = last !== null && Date.now() - last < VERSION_EVERY_MS ? null : await env.BUCKET.get(item.r2_key);
	if (current) {
		const versionKey = `versions/${id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
		await env.BUCKET.put(versionKey, await current.arrayBuffer(), { httpMetadata: { contentType: mime } });
		const drop = await drive.addVersion(id, versionKey, current.size, MAX_VERSIONS);
		if (drop.length) await env.BUCKET.delete(drop);
	}
	await env.BUCKET.put(item.r2_key, bytes, { httpMetadata: { contentType: mime } });
	const saved = await drive.contentSaved(id, bytes.byteLength, owner);
	if (indexable(saved)) await drive.indexContent(id, searchText(saved, text));
	return saved;
}

/** A new document, spreadsheet or text file, ready to edit. */
export async function createDocument(env: Env, parentId: string | null, kind: EditorKind, owner: string, name?: string): Promise<Item> {
	const spec = NEW_FILES[kind];
	const drive = driveStub(env);
	const wanted = name?.trim() || spec.name;
	const bytes = new TextEncoder().encode(spec.content);
	const finalName = await drive.freeName(parentId, wanted, owner);
	const item = await putFile(env, {
		parentId,
		name: finalName,
		size: bytes.byteLength,
		mime: spec.mime,
		body: new Blob([bytes]).stream(),
	}, owner);
	await drive.indexContent(item.id, searchText(item, spec.content));
	return item;
}

/** Puts an earlier version back (the current contents become a version too). */
export async function restoreVersion(env: Env, id: string, versionId: string, owner: string): Promise<Item> {
	const v = await driveStub(env).getVersion(id, versionId, owner);
	if (!v) throw new DriveError("Version not found", 404);
	const obj = await env.BUCKET.get(v.r2_key);
	if (!obj) throw new DriveError("Version not found", 404);
	return saveContent(env, id, await obj.text(), owner, true);
}
