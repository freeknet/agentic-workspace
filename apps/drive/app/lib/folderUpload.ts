/**
 * Folder upload: a folder picked with the folder chooser, or dropped from
 * the computer, goes up with its subfolders. Folders are created first
 * (each once, in order), then every file joins the normal upload queue in
 * its own folder.
 */
import { api } from "./api";
import { enqueue } from "./uploads";

export interface PathFile {
	file: File;
	/** "Trip/photos/beach.jpg": folders, then the file name. */
	path: string;
}

/** Files from a folder <input webkitdirectory>, with their relative paths. */
export function fromFolderInput(list: FileList): PathFile[] {
	return [...list].map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));
}

type Entry = FileSystemEntry;

function readAll(dir: FileSystemDirectoryEntry): Promise<Entry[]> {
	const reader = dir.createReader();
	const out: Entry[] = [];
	return new Promise((resolve, reject) => {
		// readEntries returns at most ~100 at a time; keep asking until empty.
		const next = () =>
			reader.readEntries((batch) => {
				if (!batch.length) return resolve(out);
				out.push(...batch);
				next();
			}, reject);
		next();
	});
}

async function walk(entry: Entry, prefix: string, out: PathFile[], dirs: Set<string>): Promise<void> {
	if (entry.isFile) {
		const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
		out.push({ file, path: `${prefix}${entry.name}` });
	} else if (entry.isDirectory) {
		const path = `${prefix}${entry.name}/`;
		dirs.add(path);
		for (const child of await readAll(entry as FileSystemDirectoryEntry)) await walk(child, path, out, dirs);
	}
}

/**
 * What was dropped, folders included. Call it straight from the drop event
 * (the entries are only readable then). Returns null when no folder was
 * dropped, so plain file drops keep their simple path.
 */
export function entriesFromDrop(dt: DataTransfer): Entry[] | null {
	const entries = [...dt.items]
		.filter((i) => i.kind === "file")
		.map((i) => i.webkitGetAsEntry?.())
		.filter((e): e is Entry => !!e);
	return entries.some((e) => e.isDirectory) ? entries : null;
}

export async function readEntries(entries: Entry[]): Promise<{ files: PathFile[]; dirs: string[] }> {
	const files: PathFile[] = [];
	const dirs = new Set<string>();
	for (const e of entries) await walk(e, "", files, dirs);
	return { files, dirs: [...dirs] };
}

/**
 * Create the folders (including empty ones) under `parentId`, then queue
 * every file into its folder. Returns how many folders and files.
 */
export async function uploadTree(files: PathFile[], parentId: string | null, extraDirs: string[] = []): Promise<{ folders: number; files: number }> {
	const ids = new Map<string, string | null>([["", parentId]]);
	const dirsOf = (path: string) => {
		const parts = path.split("/").slice(0, -1);
		return parts.map((_, i) => `${parts.slice(0, i + 1).join("/")}/`);
	};
	const allDirs = new Set<string>(extraDirs);
	for (const f of files) for (const d of dirsOf(f.path)) allDirs.add(d);
	// Parents before children.
	const ordered = [...allDirs].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
	for (const dir of ordered) {
		const parts = dir.slice(0, -1).split("/");
		const parentPath = parts.length > 1 ? `${parts.slice(0, -1).join("/")}/` : "";
		const created = await api.createFolder(ids.get(parentPath) ?? parentId, parts.at(-1)!);
		ids.set(dir, created.id);
	}
	const byFolder = new Map<string | null, File[]>();
	for (const f of files) {
		const dirs = dirsOf(f.path);
		const target = dirs.length ? (ids.get(dirs.at(-1)!) ?? parentId) : parentId;
		const list = byFolder.get(target) ?? [];
		list.push(f.file);
		byFolder.set(target, list);
	}
	for (const [folder, list] of byFolder) enqueue(list, folder);
	return { folders: ordered.length, files: files.length };
}
