import { DurableObject } from "cloudflare:workers";
import { MAX_NAME_LENGTH, TRASH_RETENTION_MS } from "../shared/limits";
import type { Env } from "./types";

export type ItemKind = "file" | "folder";

export type Item = {
	id: string;
	parent_id: string | null;
	kind: ItemKind;
	name: string;
	size: number;
	mime: string | null;
	r2_key: string | null;
	created_at: number;
	updated_at: number;
	trashed_at: number | null;
	trash_root: string | null;
	source: string | null;
	/** 1 when starred. */
	starred: number;
	/** Folder colour (#rrggbb), chosen by the user; null for the default. */
	color: string | null;
	/** The Access email this item belongs to; null only for un-backfilled legacy rows. */
	owner: string | null;
};

export type Upload = {
	id: string;
	parent_id: string | null;
	name: string;
	size: number;
	mime: string;
	r2_key: string;
	mpu_id: string;
	created_at: number;
	owner: string | null;
};

export type Share = {
	token: string;
	item_id: string;
	created_at: number;
	expires_at: number | null;
	downloads: number;
};

/**
 * A user-facing error. Errors cross Durable Object RPC as plain Errors (the
 * class and extra fields are lost), so the HTTP status rides in the message
 * as "[404] Not found"; `errorStatus` reads it back.
 */
export class DriveError extends Error {
	constructor(message: string, status: 400 | 404 | 409 | 413 = 400) {
		super(`[${status}] ${message}`);
	}
}

export function errorStatus(e: unknown): { status: 400 | 404 | 409 | 413 | 500; message: string } {
	const m = /^\[(400|404|409|413)\] ([\s\S]*)$/.exec(e instanceof Error ? e.message : String(e));
	if (m) return { status: Number(m[1]) as 400 | 404 | 409 | 413, message: m[2] };
	return { status: 500, message: "Something went wrong" };
}

const MIGRATIONS = [
	`CREATE TABLE IF NOT EXISTS items (
		id TEXT PRIMARY KEY,
		parent_id TEXT,
		kind TEXT NOT NULL CHECK (kind IN ('file', 'folder')),
		name TEXT NOT NULL,
		size INTEGER NOT NULL DEFAULT 0,
		mime TEXT,
		r2_key TEXT,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		trashed_at INTEGER,
		trash_root TEXT,
		source TEXT
	);
	CREATE INDEX IF NOT EXISTS items_parent ON items (parent_id, trashed_at);
	CREATE INDEX IF NOT EXISTS items_trash_root ON items (trash_root);
	CREATE TABLE IF NOT EXISTS uploads (
		id TEXT PRIMARY KEY,
		parent_id TEXT,
		name TEXT NOT NULL,
		size INTEGER NOT NULL,
		mime TEXT NOT NULL,
		r2_key TEXT NOT NULL,
		mpu_id TEXT NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE IF NOT EXISTS shares (
		token TEXT PRIMARY KEY,
		item_id TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		expires_at INTEGER,
		downloads INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX IF NOT EXISTS shares_item ON shares (item_id);`,
	// Starred items and the Recent view.
	`ALTER TABLE items ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
	CREATE INDEX IF NOT EXISTS items_updated ON items (updated_at);`,
	// Folder colours.
	`ALTER TABLE items ADD COLUMN color TEXT;`,
	// Full-text search over file contents, and earlier versions of edited files.
	`CREATE VIRTUAL TABLE IF NOT EXISTS content_fts USING fts5(item_id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2');
	CREATE TABLE IF NOT EXISTS indexed_items (item_id TEXT PRIMARY KEY, indexed_at INTEGER NOT NULL);
	CREATE TABLE IF NOT EXISTS versions (
		id TEXT PRIMARY KEY,
		item_id TEXT NOT NULL,
		r2_key TEXT NOT NULL,
		size INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS versions_item ON versions (item_id, created_at);`,
	// Per-user ownership: each item/upload belongs to one Access email. Every
	// user-facing query filters on it so no one sees or touches another's files.
	// Legacy rows (created before this column) have owner NULL and are claimed
	// for DRIVE_PRIMARY_OWNER by a one-time backfill in the constructor.
	`ALTER TABLE items ADD COLUMN owner TEXT;
	ALTER TABLE uploads ADD COLUMN owner TEXT;
	CREATE INDEX IF NOT EXISTS items_owner_parent ON items (owner, parent_id, trashed_at);
	CREATE INDEX IF NOT EXISTS items_owner_updated ON items (owner, updated_at);`,
];

/** Marker row in _migrations recording that the legacy-owner backfill has run. */
const BACKFILL_DONE = 1000;

/** FTS5 query from what was typed: each word must appear (as a prefix). */
function ftsQuery(text: string): string {
	return text
		.split(/\s+/)
		.map((w) => w.replace(/["*^():]/g, "").trim())
		.filter(Boolean)
		.slice(0, 12)
		.map((w) => `"${w}"*`)
		.join(" AND ");
}

const DAY_MS = 86_400_000;
/** Unfinished uploads older than this are forgotten (R2 aborts them after 7 days). */
const STALE_UPLOAD_MS = 7 * DAY_MS;

/** Trim, drop control characters and path separators, and cap the length. */
export function cleanName(raw: string): string {
	const name = raw
		.replace(/[\u0000-\u001f\u007f/\\]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_NAME_LENGTH);
	if (!name || name === "." || name === "..") throw new DriveError("Enter a name");
	return name;
}

/** An owner key is a lowercased Access email; reject an empty one so a missing identity can never run an unscoped query. */
function requireOwner(owner: string): string {
	const o = (owner ?? "").trim().toLowerCase();
	if (!o) throw new DriveError("Not signed in", 400);
	return o;
}

function randomToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * One Durable Object holds every user's drive metadata in SQLite, each row
 * tagged with its owner (an Access email). File bytes live in R2 under
 * `files/<uuid>`; this object never reads them, it only deletes them when
 * items are purged. Every method that a signed-in person can reach takes the
 * caller's `owner` and scopes its queries to it, so one account can never see
 * or change another's files; the admin/public methods (`listAllShares`,
 * `resolveShare`, the no-owner `stats`) are the only ones that span owners.
 */
export class DriveDO extends DurableObject<Env> {
	private sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		ctx.blockConcurrencyWhile(async () => {
			this.sql.exec("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY)");
			const done = new Set([...this.sql.exec<{ version: number }>("SELECT version FROM _migrations")].map((r) => r.version));
			MIGRATIONS.forEach((m, i) => {
				if (done.has(i)) return;
				this.sql.exec(m);
				this.sql.exec("INSERT INTO _migrations (version) VALUES (?)", i);
			});
			this.backfillOwner(done.has(BACKFILL_DONE));
			if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + DAY_MS);
		});
	}

	/**
	 * Claim pre-ownership rows (owner NULL) for the configured primary owner, so
	 * a single-user drive keeps its files after the upgrade. Runs once, the
	 * first boot after DRIVE_PRIMARY_OWNER is set; new rows always carry an
	 * owner, so only legacy rows are ever touched. Without the var, legacy rows
	 * stay unowned (invisible) until it is set and the object next starts.
	 */
	private backfillOwner(alreadyDone: boolean): void {
		if (alreadyDone) return;
		const primary = (this.env.DRIVE_PRIMARY_OWNER ?? "").trim().toLowerCase();
		if (!primary) return;
		this.sql.exec("UPDATE items SET owner = ? WHERE owner IS NULL", primary);
		this.sql.exec("UPDATE uploads SET owner = ? WHERE owner IS NULL", primary);
		this.sql.exec("INSERT OR IGNORE INTO _migrations (version) VALUES (?)", BACKFILL_DONE);
	}

	// ── reading ─────────────────────────────────────────────────────

	/** An item owned by `owner`, or null. All single-item reads go through here so ownership is never bypassed. */
	private row(id: string, owner: string): Item | null {
		return ([...this.sql.exec<Item>("SELECT * FROM items WHERE id = ? AND owner IS ?", id, owner)][0] as Item | undefined) ?? null;
	}

	getItem(id: string, owner: string): Item | null {
		return this.row(id, requireOwner(owner));
	}

	/** A live (not trashed) folder owned by `owner`, or null for the root. Throws if missing. */
	private folder(id: string | null, owner: string): Item | null {
		if (!id) return null;
		const f = this.row(id, owner);
		if (!f || f.kind !== "folder" || f.trashed_at) throw new DriveError("Folder not found", 404);
		return f;
	}

	private breadcrumbs(folder: Item | null, owner: string): Array<{ id: string; name: string }> {
		const out: Array<{ id: string; name: string }> = [];
		let cur = folder;
		for (let guard = 0; cur && guard < 100; guard++) {
			out.unshift({ id: cur.id, name: cur.name });
			cur = cur.parent_id ? this.row(cur.parent_id, owner) : null;
		}
		return out;
	}

	list(parentId: string | null, owner: string) {
		owner = requireOwner(owner);
		const folder = this.folder(parentId, owner);
		const items = [
			...this.sql.exec<Item>(
				`SELECT * FROM items WHERE parent_id IS ? AND owner IS ? AND trashed_at IS NULL
				 ORDER BY kind = 'file', name COLLATE NOCASE`,
				parentId,
				owner,
			),
		] as Item[];
		return { folder, breadcrumbs: this.breadcrumbs(folder, owner), items };
	}

	/** Files changed most recently, newest first. */
	listRecent(owner: string, limit = 50): Item[] {
		owner = requireOwner(owner);
		return [
			...this.sql.exec<Item>(
				`SELECT i.*, p.name AS parent_name FROM items i LEFT JOIN items p ON p.id = i.parent_id
				 WHERE i.kind = 'file' AND i.owner IS ? AND i.trashed_at IS NULL ORDER BY i.updated_at DESC, i.rowid DESC LIMIT ?`,
				owner,
				Math.min(Math.max(limit, 1), 200),
			),
		] as Item[];
	}

	listStarred(owner: string): Item[] {
		owner = requireOwner(owner);
		return [
			...this.sql.exec<Item>(
				`SELECT i.*, p.name AS parent_name FROM items i LEFT JOIN items p ON p.id = i.parent_id
				 WHERE i.starred = 1 AND i.owner IS ? AND i.trashed_at IS NULL ORDER BY i.kind = 'file', i.name COLLATE NOCASE`,
				owner,
			),
		] as Item[];
	}

	/** Star or unstar without touching the modified time. */
	setStarred(id: string, starred: boolean, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.trashed_at) throw new DriveError("Not found", 404);
		this.sql.exec("UPDATE items SET starred = ? WHERE id = ? AND owner IS ?", starred ? 1 : 0, id, owner);
		return this.row(id, owner)!;
	}

	/** Set or clear a folder's colour, without touching the modified time. */
	setColor(id: string, color: string | null, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.trashed_at) throw new DriveError("Not found", 404);
		if (item.kind !== "folder") throw new DriveError("Only folders have a colour");
		this.sql.exec("UPDATE items SET color = ? WHERE id = ? AND owner IS ?", color, id, owner);
		return this.row(id, owner)!;
	}

	/** A name not yet used in this folder: "Copy of x.pdf", then "Copy of x (2).pdf"… */
	freeName(parentId: string | null, wanted: string, owner: string): string {
		owner = requireOwner(owner);
		const taken = new Set(
			[...this.sql.exec<{ name: string }>("SELECT name FROM items WHERE parent_id IS ? AND owner IS ? AND trashed_at IS NULL", parentId, owner)].map((r) => r.name.toLowerCase()),
		);
		if (!taken.has(wanted.toLowerCase())) return wanted;
		const dot = wanted.lastIndexOf(".");
		const [stem, ext] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ""];
		for (let n = 2; n < 1000; n++) {
			const name = `${stem} (${n})${ext}`;
			if (!taken.has(name.toLowerCase())) return name;
		}
		return `${stem} (${Date.now()})${ext}`;
	}

	/** Trashed items (trash roots). Scoped to `owner`, or every owner for the admin console. */
	listTrash(owner?: string): Item[] {
		if (owner === undefined) return [...this.sql.exec<Item>("SELECT * FROM items WHERE trash_root = id ORDER BY trashed_at DESC")] as Item[];
		const o = requireOwner(owner);
		return [...this.sql.exec<Item>("SELECT * FROM items WHERE trash_root = id AND owner IS ? ORDER BY trashed_at DESC", o)] as Item[];
	}

	search(query: string, owner: string): Array<Item & { parent_name: string | null; snippet?: string }> {
		owner = requireOwner(owner);
		const q = query.trim();
		if (!q) return [];
		const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const byName = [
			...this.sql.exec(
				`SELECT i.*, p.name AS parent_name FROM items i LEFT JOIN items p ON p.id = i.parent_id
				 WHERE i.owner IS ? AND i.trashed_at IS NULL AND i.name LIKE ? ESCAPE '\\'
				 ORDER BY i.kind = 'file', i.name COLLATE NOCASE LIMIT 100`,
				owner,
				like,
			),
		] as unknown as Array<Item & { parent_name: string | null; snippet?: string }>;
		// Then files whose contents match, with the matching words marked (\u0001 … \u0002).
		const match = ftsQuery(q);
		if (!match) return byName;
		const seen = new Set(byName.map((i) => i.id));
		let inside: Array<Item & { parent_name: string | null; snippet: string }> = [];
		try {
			inside = [
				...this.sql.exec(
					`SELECT i.*, p.name AS parent_name, snippet(content_fts, 1, char(1), char(2), '…', 16) AS snippet
					 FROM content_fts f JOIN items i ON i.id = f.item_id LEFT JOIN items p ON p.id = i.parent_id
					 WHERE content_fts MATCH ? AND i.owner IS ? AND i.trashed_at IS NULL
					 ORDER BY rank LIMIT 50`,
					match,
					owner,
				),
			] as unknown as Array<Item & { parent_name: string | null; snippet: string }>;
		} catch {
			// A query FTS can't parse: names only.
		}
		const snippets = new Map(inside.map((i) => [i.id, i.snippet]));
		return [...byName.map((i) => (snippets.has(i.id) ? { ...i, snippet: snippets.get(i.id) } : i)), ...inside.filter((i) => !seen.has(i.id))];
	}

	// ── contents: search index and versions ─────────────────────────

	/** Puts (or replaces) a file's text in the search index. Internal: callers scope the item to its owner first. */
	indexContent(itemId: string, text: string): void {
		this.sql.exec("DELETE FROM content_fts WHERE item_id = ?", itemId);
		if (text.trim()) this.sql.exec("INSERT INTO content_fts (item_id, body) VALUES (?, ?)", itemId, text);
		this.sql.exec("INSERT OR REPLACE INTO indexed_items (item_id, indexed_at) VALUES (?, ?)", itemId, Date.now());
	}

	/** Files not yet in the search index (the browser asks for them in batches). Scoped to `owner`, or all owners for the admin reindex. */
	unindexed(limit = 25, owner?: string): Item[] {
		const scope = owner === undefined ? "" : "AND i.owner IS ?";
		const args: unknown[] = [2 * 1024 * 1024];
		if (owner !== undefined) args.push(requireOwner(owner));
		args.push(limit);
		return [
			...this.sql.exec(
				`SELECT i.* FROM items i WHERE i.kind = 'file' AND i.trashed_at IS NULL AND i.size <= ? ${scope}
				 AND NOT EXISTS (SELECT 1 FROM indexed_items x WHERE x.item_id = i.id) ORDER BY i.updated_at DESC LIMIT ?`,
				...args,
			),
		] as unknown as Item[];
	}

	/** Marks files that aren't text as checked, so they aren't offered again. */
	markIndexed(ids: string[]): void {
		for (const id of ids) this.sql.exec("INSERT OR IGNORE INTO indexed_items (item_id, indexed_at) VALUES (?, ?)", id, Date.now());
	}

	/** After an edit: the new size and time. Returns the updated file. */
	contentSaved(id: string, size: number, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.kind !== "file" || item.trashed_at) throw new DriveError("File not found", 404);
		this.sql.exec("UPDATE items SET size = ?, updated_at = ? WHERE id = ? AND owner IS ?", size, Date.now(), id, owner);
		return this.row(id, owner)!;
	}

	/** Records a saved earlier version; returns the R2 keys of versions to delete (over the limit). Internal: caller scopes the item first. */
	addVersion(itemId: string, key: string, size: number, max: number): string[] {
		this.sql.exec("INSERT INTO versions (id, item_id, r2_key, size, created_at) VALUES (?, ?, ?, ?, ?)", crypto.randomUUID(), itemId, key, size, Date.now());
		const old = [
			...this.sql.exec<{ id: string; r2_key: string }>(
				"SELECT id, r2_key FROM versions WHERE item_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?",
				itemId,
				max,
			),
		];
		for (const v of old) this.sql.exec("DELETE FROM versions WHERE id = ?", v.id);
		return old.map((v) => v.r2_key);
	}

	/** When the newest version was kept, or null. Internal: caller scopes the item first. */
	lastVersionAt(itemId: string): number | null {
		return ([...this.sql.exec<{ t: number | null }>("SELECT MAX(created_at) AS t FROM versions WHERE item_id = ?", itemId)][0]?.t ?? null) as number | null;
	}

	listVersions(itemId: string, owner: string): Array<{ id: string; size: number; created_at: number }> {
		owner = requireOwner(owner);
		if (!this.row(itemId, owner)) throw new DriveError("File not found", 404);
		return [...this.sql.exec<{ id: string; size: number; created_at: number }>("SELECT id, size, created_at FROM versions WHERE item_id = ? ORDER BY created_at DESC", itemId)];
	}

	getVersion(itemId: string, versionId: string, owner: string): { id: string; r2_key: string; size: number; created_at: number } | null {
		owner = requireOwner(owner);
		if (!this.row(itemId, owner)) return null;
		return ([...this.sql.exec("SELECT id, r2_key, size, created_at FROM versions WHERE item_id = ? AND id = ?", itemId, versionId)] as unknown as Array<{ id: string; r2_key: string; size: number; created_at: number }>)[0] ?? null;
	}

	/** Storage use. Scoped to `owner`, or the whole drive when no owner is given (the admin console). */
	stats(owner?: string) {
		const scope = owner === undefined ? "" : "AND owner IS ?";
		const ownerArg = owner === undefined ? [] : [requireOwner(owner)];
		const r = [
			...this.sql.exec<{ bytes: number; files: number; trash: number }>(
				`SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files,
				 COALESCE(SUM(CASE WHEN trashed_at IS NOT NULL THEN size END), 0) AS trash
				 FROM items WHERE kind = 'file' ${scope}`,
				...ownerArg,
			),
		][0];
		// What the space is used by, per media type (the app groups them into kinds).
		const byMime = [
			...this.sql.exec<{ mime: string | null; name: string; bytes: number; files: number }>(
				`SELECT mime, MIN(name) AS name, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files
				 FROM items WHERE kind = 'file' AND trashed_at IS NULL ${scope} GROUP BY mime`,
				...ownerArg,
			),
		].map((x) => ({ mime: x.mime, name: x.name, bytes: x.bytes, files: x.files }));
		return { bytes: r.bytes, files: r.files, trashBytes: r.trash, byMime };
	}

	// ── changing ────────────────────────────────────────────────────

	createFolder(parentId: string | null, rawName: string, owner: string): Item {
		owner = requireOwner(owner);
		this.folder(parentId, owner);
		const now = Date.now();
		const id = crypto.randomUUID();
		this.sql.exec(
			"INSERT INTO items (id, parent_id, kind, name, created_at, updated_at, owner) VALUES (?, ?, 'folder', ?, ?, ?, ?)",
			id,
			parentId,
			cleanName(rawName),
			now,
			now,
			owner,
		);
		return this.row(id, owner)!;
	}

	/** The folder at `path` under the owner's root (e.g. ["From email"]), created as needed. */
	ensureFolderPath(path: string[], owner: string): string | null {
		owner = requireOwner(owner);
		let parent: string | null = null;
		for (const raw of path) {
			const name = cleanName(raw);
			const existing: { id: string } | undefined = [
				...this.sql.exec<{ id: string }>(
					"SELECT id FROM items WHERE parent_id IS ? AND owner IS ? AND kind = 'folder' AND trashed_at IS NULL AND name = ? LIMIT 1",
					parent,
					owner,
					name,
				),
			][0];
			parent = existing ? existing.id : this.createFolder(parent, name, owner).id;
		}
		return parent;
	}

	update(id: string, changes: { name?: string; parentId?: string | null }, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.trashed_at) throw new DriveError("Not found", 404);
		const name = changes.name === undefined ? item.name : cleanName(changes.name);
		let parentId = item.parent_id;
		if (changes.parentId !== undefined) {
			parentId = changes.parentId;
			this.folder(parentId, owner);
			// A folder can't move into itself or one of its own subfolders.
			for (let cur: string | null = parentId, guard = 0; cur && guard < 100; guard++) {
				if (cur === id) throw new DriveError("A folder can't be moved into itself", 409);
				cur = this.row(cur, owner)?.parent_id ?? null;
			}
		}
		this.sql.exec("UPDATE items SET name = ?, parent_id = ?, updated_at = ? WHERE id = ? AND owner IS ?", name, parentId, Date.now(), id, owner);
		return this.row(id, owner)!;
	}

	/** Ids of `id` and everything under it, within the owner's tree. */
	private subtree(id: string, owner: string): string[] {
		return [
			...this.sql.exec<{ id: string }>(
				`WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT i.id FROM items i JOIN t ON i.parent_id = t.id WHERE i.owner IS ?)
				 SELECT id FROM t`,
				id,
				owner,
			),
		].map((r) => r.id);
	}

	trash(id: string, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.trashed_at) throw new DriveError("Not found", 404);
		const now = Date.now();
		for (const sub of this.subtree(id, owner)) {
			this.sql.exec("UPDATE items SET trashed_at = ?, trash_root = ? WHERE id = ? AND trashed_at IS NULL", now, id, sub);
			// Revoke public links when a file goes to the trash. Otherwise the
			// rows survive and restoring the file silently brings every old
			// link back to life, defeating someone who trashed it to kill them.
			this.sql.exec("DELETE FROM shares WHERE item_id = ?", sub);
		}
		return this.row(id, owner)!;
	}

	restore(id: string, owner: string): Item {
		owner = requireOwner(owner);
		const item = this.row(id, owner);
		if (!item || item.trash_root !== id) throw new DriveError("Not in the trash", 404);
		this.sql.exec("UPDATE items SET trashed_at = NULL, trash_root = NULL WHERE trash_root = ? AND owner IS ?", id, owner);
		// If the folder it came from is gone or trashed, put it back at the top.
		const parent = item.parent_id ? this.row(item.parent_id, owner) : null;
		if (item.parent_id && (!parent || parent.trashed_at)) {
			this.sql.exec("UPDATE items SET parent_id = NULL WHERE id = ? AND owner IS ?", id, owner);
		}
		return this.row(id, owner)!;
	}

	/** Delete a trashed item and everything under it, including the R2 objects. Scoped to `owner`, or any owner for the admin/housekeeping path. */
	async purge(id: string, owner?: string): Promise<number> {
		const item = owner === undefined ? this.rowAnyOwner(id) : this.row(id, requireOwner(owner));
		if (!item || item.trash_root !== id) throw new DriveError("Only items in the trash can be deleted for good", 409);
		const ids = owner === undefined ? this.subtreeAnyOwner(id) : this.subtree(id, item.owner ?? "");
		const keys: string[] = [];
		for (const sub of ids) {
			const row = this.rowAnyOwner(sub);
			if (row?.r2_key) keys.push(row.r2_key);
			for (const v of this.sql.exec<{ r2_key: string }>("SELECT r2_key FROM versions WHERE item_id = ?", sub)) keys.push(v.r2_key);
			this.sql.exec("DELETE FROM items WHERE id = ?", sub);
			this.sql.exec("DELETE FROM shares WHERE item_id = ?", sub);
			this.sql.exec("DELETE FROM versions WHERE item_id = ?", sub);
			this.sql.exec("DELETE FROM content_fts WHERE item_id = ?", sub);
			this.sql.exec("DELETE FROM indexed_items WHERE item_id = ?", sub);
		}
		for (let i = 0; i < keys.length; i += 1000) await this.env.BUCKET.delete(keys.slice(i, i + 1000));
		return ids.length;
	}

	/** Empty the owner's trash, or every owner's trash for the admin console. */
	async emptyTrash(owner?: string): Promise<number> {
		let n = 0;
		for (const item of this.listTrash(owner)) n += await this.purge(item.id, owner);
		return n;
	}

	// Admin/housekeeping helpers that deliberately span owners.
	private rowAnyOwner(id: string): Item | null {
		return ([...this.sql.exec<Item>("SELECT * FROM items WHERE id = ?", id)][0] as Item | undefined) ?? null;
	}
	private subtreeAnyOwner(id: string): string[] {
		return [
			...this.sql.exec<{ id: string }>(
				`WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT i.id FROM items i JOIN t ON i.parent_id = t.id) SELECT id FROM t`,
				id,
			),
		].map((r) => r.id);
	}

	// ── uploads ─────────────────────────────────────────────────────

	recordUpload(u: Omit<Upload, "created_at" | "owner">, owner: string): Upload {
		owner = requireOwner(owner);
		this.folder(u.parent_id, owner);
		const name = cleanName(u.name);
		const now = Date.now();
		this.sql.exec(
			"INSERT INTO uploads (id, parent_id, name, size, mime, r2_key, mpu_id, created_at, owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
			u.id,
			u.parent_id,
			name,
			u.size,
			u.mime,
			u.r2_key,
			u.mpu_id,
			now,
			owner,
		);
		return { ...u, name, created_at: now, owner };
	}

	getUpload(id: string, owner: string): Upload | null {
		owner = requireOwner(owner);
		return ([...this.sql.exec<Upload>("SELECT * FROM uploads WHERE id = ? AND owner IS ?", id, owner)][0] as Upload | undefined) ?? null;
	}

	/** Internal: remove an upload row (the caller has already scoped it to its owner). */
	removeUpload(id: string): void {
		this.sql.exec("DELETE FROM uploads WHERE id = ?", id);
	}

	/** Turn a finished upload into a file. If its folder was trashed meanwhile, it lands at the top. */
	finishUpload(id: string, owner: string, source?: string): Item {
		owner = requireOwner(owner);
		const u = this.getUpload(id, owner);
		if (!u) throw new DriveError("Upload not found", 404);
		let parent = u.parent_id;
		try {
			this.folder(parent, owner);
		} catch {
			parent = null;
		}
		this.insertFile({ id: u.id, parentId: parent, name: u.name, size: u.size, mime: u.mime, key: u.r2_key, source, owner });
		this.removeUpload(id);
		return this.row(u.id, owner)!;
	}

	/** Record a file whose bytes are already in R2. */
	addFile(f: { parentId: string | null; name: string; size: number; mime: string; key: string; source?: string }, owner: string): Item {
		owner = requireOwner(owner);
		this.folder(f.parentId, owner);
		const id = crypto.randomUUID();
		this.insertFile({ id, ...f, owner });
		return this.row(id, owner)!;
	}

	private insertFile(f: { id: string; parentId: string | null; name: string; size: number; mime: string; key: string; source?: string; owner: string }) {
		const now = Date.now();
		this.sql.exec(
			`INSERT INTO items (id, parent_id, kind, name, size, mime, r2_key, created_at, updated_at, source, owner)
			 VALUES (?, ?, 'file', ?, ?, ?, ?, ?, ?, ?, ?)`,
			f.id,
			f.parentId,
			cleanName(f.name),
			f.size,
			f.mime,
			f.key,
			now,
			now,
			f.source ?? null,
			f.owner,
		);
	}

	// ── share links ─────────────────────────────────────────────────

	createShare(itemId: string, expiresAt: number | null, owner: string): Share {
		owner = requireOwner(owner);
		const item = this.row(itemId, owner);
		if (!item || item.trashed_at) throw new DriveError("Not found", 404);
		if (item.kind !== "file") throw new DriveError("Only files can be shared");
		const share: Share = { token: randomToken(), item_id: itemId, created_at: Date.now(), expires_at: expiresAt, downloads: 0 };
		this.sql.exec(
			"INSERT INTO shares (token, item_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
			share.token,
			itemId,
			share.created_at,
			expiresAt,
		);
		return share;
	}

	listShares(itemId: string, owner: string): Share[] {
		owner = requireOwner(owner);
		if (!this.row(itemId, owner)) throw new DriveError("Not found", 404);
		return [
			...this.sql.exec<Share>(
				"SELECT * FROM shares WHERE item_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC",
				itemId,
				Date.now(),
			),
		] as Share[];
	}

	/** Every live share link with its file (for the admin console). Spans all owners. */
	listAllShares(): Array<Share & { name: string; size: number; mime: string | null; owner: string | null }> {
		return [
			...this.sql.exec(
				`SELECT s.*, i.name, i.size, i.mime, i.owner FROM shares s JOIN items i ON i.id = s.item_id
				 WHERE (s.expires_at IS NULL OR s.expires_at > ?) AND i.trashed_at IS NULL ORDER BY s.created_at DESC`,
				Date.now(),
			),
		] as unknown as Array<Share & { name: string; size: number; mime: string | null; owner: string | null }>;
	}

	/** How much of the drive the search index covers (files over 2 MB are never indexed, so they don't count). Admin: spans all owners. */
	indexStatus(): { files: number; indexed: number } {
		const files = [...this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE kind = 'file' AND trashed_at IS NULL AND size <= ?", 2 * 1024 * 1024)][0]?.n ?? 0;
		const indexed = [...this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM indexed_items x JOIN items i ON i.id = x.item_id WHERE i.trashed_at IS NULL AND i.size <= ?", 2 * 1024 * 1024)][0]?.n ?? 0;
		return { files, indexed };
	}

	/** Revoke a share. Scoped to `owner` (only their files' links), or any owner for the admin console. */
	revokeShare(token: string, owner?: string): boolean {
		if (owner === undefined) return this.sql.exec("DELETE FROM shares WHERE token = ?", token).rowsWritten > 0;
		const o = requireOwner(owner);
		return this.sql.exec("DELETE FROM shares WHERE token = ? AND item_id IN (SELECT id FROM items WHERE owner IS ?)", token, o).rowsWritten > 0;
	}

	/** The file behind a live share link, or null. Public: the token is the credential, so this spans all owners by design. `countDownload` adds one to its counter. */
	resolveShare(token: string, countDownload = false): { share: Share; item: Item } | null {
		const share = [...this.sql.exec<Share>("SELECT * FROM shares WHERE token = ?", token)][0] as Share | undefined;
		if (!share || (share.expires_at !== null && share.expires_at <= Date.now())) return null;
		const item = this.rowAnyOwner(share.item_id);
		if (!item || item.trashed_at || item.kind !== "file") return null;
		if (countDownload) this.sql.exec("UPDATE shares SET downloads = downloads + 1 WHERE token = ?", token);
		return { share, item };
	}

	// ── housekeeping ────────────────────────────────────────────────

	async alarm() {
		const cutoff = Date.now() - TRASH_RETENTION_MS;
		for (const item of this.listTrash()) {
			if (item.trashed_at !== null && item.trashed_at < cutoff) await this.purge(item.id);
		}
		this.sql.exec("DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at <= ?", Date.now());
		this.sql.exec("DELETE FROM uploads WHERE created_at < ?", Date.now() - STALE_UPLOAD_MS);
		await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
	}
}
