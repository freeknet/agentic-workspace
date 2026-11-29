import { api, contentUrl, type Item } from "~/lib/api";
import { formatBytes } from "~/lib/format";
import { MAX_ZIP_BYTES, makeZip, type ZipEntry } from "~/lib/zip";

type Notify = (message: string, opts?: { severity?: "success" | "info" | "error" }) => void;

/** Above this, ask before pulling everything into the browser. */
const WARN_BYTES = 1024 ** 3;

/** Every file and subfolder under `folder`, with paths relative to it. */
async function walk(folder: Item, prefix: string, out: { path: string; item: Item }[], depth = 0): Promise<void> {
	if (depth > 50) return;
	const { items } = await api.list(folder.id);
	for (const i of items) {
		const path = `${prefix}${i.name}`;
		if (i.kind === "folder") {
			out.push({ path: `${path}/`, item: i });
			await walk(i, `${path}/`, out, depth + 1);
		} else out.push({ path, item: i });
	}
}

/**
 * "Download" on a folder: fetch its files and save them as "<folder>.zip".
 * Files are stored uncompressed, so this is quick; the browser holds them
 * until the save starts, so very large folders ask first.
 */
export async function downloadFolderZip(folder: Item, notify: Notify) {
	try {
		notify(`Preparing "${folder.name}.zip"…`, { severity: "info" });
		const list: { path: string; item: Item }[] = [];
		await walk(folder, `${folder.name}/`, list);
		const total = list.reduce((n, e) => n + (e.item.kind === "file" ? e.item.size : 0), 0);
		if (total > MAX_ZIP_BYTES) {
			notify(`"${folder.name}" is ${formatBytes(total)}; a .zip can hold up to 4 GB. Download its subfolders instead.`, { severity: "error" });
			return;
		}
		if (total > WARN_BYTES && !window.confirm(`"${folder.name}" is ${formatBytes(total)}. Download it as one .zip?`)) return;
		const entries: ZipEntry[] = [{ path: `${folder.name}/`, modified: new Date(folder.updated_at) }];
		for (const e of list) {
			if (e.item.kind === "folder") {
				entries.push({ path: e.path, modified: new Date(e.item.updated_at) });
				continue;
			}
			const res = await fetch(contentUrl(e.item.id, true));
			if (!res.ok) throw new Error(`Couldn't read "${e.item.name}"`);
			entries.push({ path: e.path, data: await res.blob(), modified: new Date(e.item.updated_at) });
		}
		const zip = await makeZip(entries);
		const url = URL.createObjectURL(zip);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${folder.name}.zip`;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
		const files = list.filter((e) => e.item.kind === "file").length;
		notify(`Downloaded "${folder.name}.zip" (${files} file${files === 1 ? "" : "s"}, ${formatBytes(total)})`, { severity: "success" });
	} catch (e) {
		notify(e instanceof Error ? e.message : "Couldn't download the folder", { severity: "error" });
	}
}
