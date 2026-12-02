/**
 * Shared Drive state and actions: selection, view mode, details panel, the
 * right-click menu, the snackbar (with Undo), and every item action, for one
 * item or a selection. Dialogs are hosted here once and opened by actions.
 */
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, contentUrl, type Item } from "~/lib/api";
import { formatBytes } from "~/lib/format";
import { enqueue } from "~/lib/uploads";
import { ToastCard, ToastStack } from "@agentic/shell/Toast";
import { ContextMenu, type MenuTarget } from "./ContextMenu";
import { ConfirmDialog, MoveDialog, NameDialog, PreviewDialog, ShareDialog } from "./dialogs";

export type ViewMode = "grid" | "list";

type Dialog =
	| { kind: "new-folder"; parentId: string | null }
	| { kind: "rename"; item: Item }
	| { kind: "move"; items: Item[] }
	| { kind: "share"; item: Item }
	| { kind: "preview"; item: Item; siblings: Item[] }
	| { kind: "purge"; items: Item[] }
	| null;

/** The share sheet holds files in memory; past this, a link is the way. */
const MAX_SHARE_BYTES = 100 * 1024 * 1024;

type Toast = { key: number; message: string; severity?: "success" | "error" | "info"; undo?: () => Promise<unknown> };

export interface Drive {
	// selection
	selected: Set<string>;
	setSelected: (ids: Set<string>) => void;
	clearSelection: () => void;
	// view
	view: ViewMode;
	setView: (v: ViewMode) => void;
	detailsOpen: boolean;
	setDetailsOpen: (open: boolean) => void;
	// menus
	openMenu: (e: { clientX: number; clientY: number }, target: MenuTarget) => void;
	// actions
	notify: (message: string, opts?: Omit<Toast, "key" | "message">) => void;
	refresh: () => void;
	newFolder: (parentId: string | null) => void;
	/** A new document, spreadsheet or text file, opened in the editor. */
	newDoc: (parentId: string | null, kind: EditorKind) => Promise<void>;
	/** Open a file in the editor (documents, spreadsheets, text). */
	edit: (item: Item) => void;
	uploadFiles: (parentId: string | null) => void;
	/** Phones: open the camera and upload the photo or video. */
	takePhoto: (parentId: string | null) => void;
	/** Phones: hand the files themselves to another app through the share sheet. */
	sendCopy: (items: Item[]) => Promise<void>;
	/** Pick a folder on the computer and upload it with its subfolders. */
	uploadFolder: (parentId: string | null) => void;
	/** Upload a folder tree (from the picker or a drop). */
	uploadTree: (files: PathFile[], parentId: string | null, dirs?: string[]) => Promise<void>;
	rename: (item: Item) => void;
	move: (items: Item[]) => void;
	moveTo: (items: Item[], parentId: string | null) => Promise<void>;
	share: (item: Item) => void;
	copyLink: (item: Item) => Promise<void>;
	preview: (item: Item, siblings?: Item[]) => void;
	open: (item: Item, siblings?: Item[]) => void;
	download: (items: Item[]) => void;
	star: (items: Item[], on: boolean) => Promise<void>;
	/** "Make a copy" of files, next to each original. */
	copy: (items: Item[]) => Promise<void>;
	/** Set or clear the colour of folders. */
	setColor: (items: Item[], color: string | null) => Promise<void>;
	trash: (items: Item[]) => Promise<void>;
	restore: (items: Item[]) => Promise<void>;
	purge: (items: Item[]) => void;
}

const Ctx = createContext<Drive | null>(null);

export function useDrive(): Drive {
	const d = useContext(Ctx);
	if (!d) throw new Error("useDrive outside DriveProvider");
	return d;
}

import { usePrefs } from "~/lib/prefs";
import { confirmDialog } from "~/lib/confirm";
import { downloadFolderZip } from "~/lib/folderZip";
import { fromFolderInput, type PathFile, uploadTree } from "~/lib/folderUpload";
import { canShare } from "@agentic/shell/device";
import { editorFor, type EditorKind } from "../../shared/docs";

const VIEW_KEY = "drive-view";
const DETAILS_KEY = "drive-details-open";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const label = (items: Item[]) => (items.length === 1 ? `"${items[0].name}"` : plural(items.length, "item"));
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

export function DriveProvider({ children, navigateTo }: { children: ReactNode; navigateTo: (path: string) => void }) {
	const qc = useQueryClient();
	const [selected, setSelected] = useState<Set<string>>(new Set());
	// The saved view is read after the first render: the server can't see it,
	// and reading it earlier left the list/grid switch showing the wrong choice.
	const [view, setViewState] = useState<ViewMode>("list");
	const [detailsOpen, setDetailsOpenState] = useState(false);
	const [dialog, setDialogState] = useState<Dialog>(null);
	// Remembered across refreshes: the details panel (this browser) and an open
	// preview (?preview=<id> in the address, so the link reopens it too).
	const setDetailsOpen = useCallback((open: boolean) => {
		setDetailsOpenState(open);
		try {
			localStorage.setItem(DETAILS_KEY, open ? "1" : "0");
		} catch {
			// private mode
		}
	}, []);
	const setDialog = useCallback((next: Dialog) => {
		setDialogState(next);
		const url = new URL(window.location.href);
		if (next?.kind === "preview") url.searchParams.set("preview", next.item.id);
		else url.searchParams.delete("preview");
		if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
	}, []);
	useEffect(() => {
		try {
			if (localStorage.getItem(DETAILS_KEY) === "1") setDetailsOpenState(true);
			const stored = localStorage.getItem(VIEW_KEY) as ViewMode | null;
			setViewState(stored || usePrefs.getState().defaultView);
		} catch {}
		const id = new URLSearchParams(window.location.search).get("preview");
		if (id) {
			api.item(id)
				.then((item) => !item.trashed_at && item.kind === "file" && setDialogState({ kind: "preview", item, siblings: [item] }))
				.catch(() => setDialog(null));
		}
	}, [setDialog]);
	const [menu, setMenu] = useState<{ x: number; y: number; target: MenuTarget } | null>(null);
	const [toast, setToast] = useState<Toast | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const uploadParent = useRef<string | null>(null);
	const folderInput = useRef<HTMLInputElement>(null);
	const cameraInput = useRef<HTMLInputElement>(null);
	// Files fetched for the share sheet: a slow download can outlast the tap's
	// permission to open it, and the second tap then shares at once.
	const shareCache = useRef<{ key: string; files: Promise<File[]> } | null>(null);

	const refresh = useCallback(() => void qc.invalidateQueries(), [qc]);

	// Full-text search: index files uploaded before it existed, a batch at a time, once per visit.
	useEffect(() => {
		let stop = false;
		try {
			if (sessionStorage.getItem("drive-indexed")) return;
		} catch {
			// Storage blocked: index anyway.
		}
		(async () => {
			for (let i = 0; i < 40 && !stop; i++) {
				const r = await api.reindex().catch(() => null);
				if (!r || r.done) break;
			}
			try {
				sessionStorage.setItem("drive-indexed", "1");
			} catch {
				// Fine: it'll check again next visit.
			}
		})();
		return () => {
			stop = true;
		};
	}, []);
	const notify = useCallback((message: string, opts: Omit<Toast, "key" | "message"> = {}) => setToast({ key: Date.now(), message, ...opts }), []);
	const setView = useCallback((v: ViewMode) => {
		setViewState(v);
		try {
			localStorage.setItem(VIEW_KEY, v);
		} catch {
			// private mode
		}
	}, []);

	/** Run an action over items; report one message; offer Undo when given. */
	const batch = useCallback(
		async (items: Item[], fn: (i: Item) => Promise<unknown>, done: string, undo?: (i: Item) => Promise<unknown>) => {
			const results = await Promise.allSettled(items.map(fn));
			const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
			const ok = items.filter((_, i) => results[i].status === "fulfilled");
			refresh();
			if (failed.length) notify(failed.length === items.length ? errorText(failed[0].reason) : `${done}; ${failed.length} failed`, { severity: "error" });
			else
				notify(done, {
					undo: undo
						? async () => {
								await Promise.allSettled(ok.map(undo));
								refresh();
							}
						: undefined,
				});
		},
		[notify, refresh],
	);

	const drive = useMemo<Drive>(() => {
		const d: Drive = {
			selected,
			setSelected,
			clearSelection: () => setSelected(new Set()),
			view,
			setView,
			detailsOpen,
			setDetailsOpen,
			openMenu: (e, target) => setMenu({ x: e.clientX, y: e.clientY, target }),
			notify,
			refresh,
			newFolder: (parentId) => setDialog({ kind: "new-folder", parentId }),
			newDoc: async (parentId, kind) => {
				try {
					const item = await api.createDoc(parentId, kind);
					refresh();
					navigateTo(`/edit/${item.id}`);
				} catch (e) {
					notify(errorText(e), { severity: "error" });
				}
			},
			edit: (item) => navigateTo(`/edit/${item.id}`),
			uploadFiles: (parentId) => {
				uploadParent.current = parentId;
				fileInput.current?.click();
			},
			takePhoto: (parentId) => {
				uploadParent.current = parentId;
				cameraInput.current?.click();
			},
			sendCopy: async (items) => {
				const files = items.filter((i) => i.kind === "file");
				if (!files.length) return;
				const total = files.reduce((n, i) => n + i.size, 0);
				if (total > MAX_SHARE_BYTES) return notify(`Too big to send to another app (over ${formatBytes(MAX_SHARE_BYTES)}); use Share for a link`, { severity: "error" });
				const key = files.map((i) => i.id).join(",");
				if (shareCache.current?.key !== key) {
					shareCache.current = {
						key,
						files: Promise.all(
							files.map(async (i) => {
								const res = await fetch(contentUrl(i.id), { credentials: "same-origin" });
								if (!res.ok) throw new Error(`Couldn't fetch ${i.name}`);
								return new File([await res.blob()], i.name, { type: i.mime || "application/octet-stream" });
							}),
						),
					};
				}
				try {
					const ready = await shareCache.current.files;
					if (!canShare({ files: ready })) return notify("This browser can't send these files to other apps", { severity: "error" });
					await navigator.share({ files: ready, title: ready.length === 1 ? ready[0].name : `${ready.length} files` });
					shareCache.current = null;
				} catch (e) {
					const name = (e as DOMException)?.name;
					if (name === "AbortError") return;
					if (name === "NotAllowedError") return notify("Ready to send: tap Send a copy again", { severity: "info" });
					shareCache.current = null;
					notify(errorText(e), { severity: "error" });
				}
			},
			uploadFolder: (parentId) => {
				uploadParent.current = parentId;
				folderInput.current?.click();
			},
			uploadTree: async (files, parentId, dirs = []) => {
				if (!files.length && !dirs.length) return;
				try {
					const top = new Set([...files.map((f) => f.path.split("/")[0]), ...dirs.map((d) => d.split("/")[0])]);
					const n = await uploadTree(files, parentId, dirs);
					refresh();
					notify(
						top.size === 1
							? `Uploading "${[...top][0]}": ${plural(n.files, "file")} in ${plural(n.folders, "folder")}`
							: `Uploading ${plural(n.files, "file")} in ${plural(n.folders, "folder")}`,
						{ severity: "info" },
					);
				} catch (e) {
					notify(errorText(e), { severity: "error" });
				}
			},
			rename: (item) => setDialog({ kind: "rename", item }),
			move: (items) => setDialog({ kind: "move", items }),
			moveTo: async (items, parentId) => {
				const movable = items.filter((i) => i.id !== parentId && i.parent_id !== parentId);
				if (!movable.length) return;
				const from = new Map(movable.map((i) => [i.id, i.parent_id]));
				await batch(movable, (i) => api.move(i.id, parentId), `Moved ${label(movable)}`, (i) => api.move(i.id, from.get(i.id) ?? null));
			},
			share: (item) => setDialog({ kind: "share", item }),
			copyLink: async (item) => {
				try {
					const { shares } = await api.shares(item.id);
					const url = shares[0]?.url ?? (await api.share(item.id, 30)).url;
					await navigator.clipboard.writeText(url);
					notify("Link copied. Anyone with it can download the file.");
					refresh();
				} catch (e) {
					notify(e instanceof ApiError ? e.message : "Couldn't copy the link; open Share to copy it", { severity: "error" });
				}
			},
			preview: (item, siblings = [item]) => setDialog({ kind: "preview", item, siblings }),
			open: (item, siblings) => {
				if (item.trashed_at) return;
				if (item.kind === "folder") navigateTo(`/folder/${item.id}`);
				// Documents and spreadsheets open in their editor, as in Google Drive.
				else if (editorFor(item) === "doc" || editorFor(item) === "sheet") navigateTo(`/edit/${item.id}`);
				else d.preview(item, siblings);
			},
			download: (items) => {
				// Folders come down as one .zip each, built in the browser.
				for (const f of items.filter((i) => i.kind === "folder")) void downloadFolderZip(f, notify);
				const files = items.filter((i) => i.kind === "file");
				files.forEach((f, n) =>
					setTimeout(() => {
						const a = document.createElement("a");
						a.href = contentUrl(f.id, true);
						a.download = f.name;
						document.body.appendChild(a);
						a.click();
						a.remove();
					}, n * 400),
				);
			},
			star: (items, on) =>
				batch(items, (i) => api.setStarred(i.id, on), on ? `Starred ${label(items)}` : `Removed ${label(items)} from Starred`, (i) =>
					api.setStarred(i.id, !on),
				),
			copy: async (items) => {
				const files = items.filter((i) => i.kind === "file");
				if (!files.length) return;
				notify(files.length === 1 ? `Copying "${files[0].name}"…` : `Copying ${plural(files.length, "file")}…`, { severity: "info" });
				await batch(files, (i) => api.copy(i.id), files.length === 1 ? `Made a copy of "${files[0].name}"` : `Copied ${plural(files.length, "file")}`);
			},
			setColor: (items, color) =>
				batch(
					items.filter((i) => i.kind === "folder"),
					(i) => api.setColor(i.id, color),
					color ? "Folder colour changed" : "Folder colour reset",
				),
			trash: async (items) => {
				if (usePrefs.getState().confirmTrash) {
					const ok = await confirmDialog({
						title: items.length === 1 ? `Move "${items[0].name}" to the trash?` : `Move ${items.length} items to the trash?`,
						body: "Trashed items are deleted for good after 30 days. You can restore them from Trash.",
						confirmLabel: "Move to trash",
						destructive: true,
					});
					if (!ok) return;
				}
				await batch(items, (i) => api.trashItem(i.id), `Moved ${label(items)} to the trash`, (i) => api.restore(i.id));
				setSelected(new Set());
			},
			restore: async (items) => {
				await batch(items, (i) => api.restore(i.id), `Restored ${label(items)}`);
				setSelected(new Set());
			},
			purge: (items) => setDialog({ kind: "purge", items }),
		};
		return d;
	}, [selected, view, setView, detailsOpen, notify, refresh, batch, navigateTo]);

	const close = () => setDialog(null);

	return (
		<Ctx.Provider value={drive}>
			{children}
			<input
				ref={fileInput}
				type="file"
				multiple
				hidden
				onChange={(e) => {
					if (e.target.files?.length) enqueue(e.target.files, uploadParent.current);
					e.target.value = "";
				}}
			/>
			<input
				ref={cameraInput}
				type="file"
				hidden
				accept="image/*,video/*"
				// Straight to the back camera on phones; a file picker elsewhere.
				capture="environment"
				onChange={(e) => {
					if (e.target.files?.length) enqueue(e.target.files, uploadParent.current);
					e.target.value = "";
				}}
			/>
			<input
				ref={folderInput}
				type="file"
				hidden
				// Folder picker: every file comes with its path inside the folder.
				{...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
				onChange={(e) => {
					if (e.target.files?.length) void drive.uploadTree(fromFolderInput(e.target.files), uploadParent.current);
					e.target.value = "";
				}}
			/>
			{menu && <ContextMenu x={menu.x} y={menu.y} target={menu.target} onClose={() => setMenu(null)} />}
			{dialog?.kind === "new-folder" && (
				<NameDialog
					title="New folder"
					initial=""
					placeholder="Untitled folder"
					submitLabel="Create"
					onClose={close}
					onSubmit={async (name) => {
						await api.createFolder(dialog.parentId, name);
						refresh();
						notify(`Folder "${name}" created`);
					}}
				/>
			)}
			{dialog?.kind === "rename" && (
				<NameDialog
					title="Rename"
					initial={dialog.item.name}
					submitLabel="OK"
					selectStem={dialog.item.kind === "file"}
					onClose={close}
					onSubmit={async (name) => {
						await api.rename(dialog.item.id, name);
						refresh();
						notify(`Renamed to "${name}"`);
					}}
				/>
			)}
			{dialog?.kind === "move" && <MoveDialog items={dialog.items} onClose={close} onMove={(parentId) => drive.moveTo(dialog.items, parentId)} />}
			{dialog?.kind === "share" && <ShareDialog item={dialog.item} onClose={close} notify={notify} />}
			{dialog?.kind === "preview" && (
				<PreviewDialog
					item={dialog.item}
					siblings={dialog.siblings}
					onNavigate={(item) => setDialog({ ...dialog, item })}
					onClose={close}
					onShare={(item) => setDialog({ kind: "share", item })}
				/>
			)}
			{dialog?.kind === "purge" && (
				<ConfirmDialog
					title={`Delete ${label(dialog.items)} for good?`}
					body="They and everything inside will be deleted permanently, with their share links. This can't be undone."
					confirmLabel="Delete for good"
					onClose={close}
					onConfirm={async () => {
						await batch(dialog.items, (i) => api.purge(i.id), `Deleted ${label(dialog.items)} for good`);
						setSelected(new Set());
					}}
				/>
			)}
			{toast && (
				<ToastStack>
					<ToastCard
						key={toast.key}
						message={toast.message}
						variant={toast.severity ?? (toast.undo ? "info" : "success")}
						timeout={toast.undo ? 8000 : 5000}
						actions={toast.undo ? [{ label: "Undo", onClick: () => void toast.undo!() }] : undefined}
						onClose={() => setToast((t) => (t?.key === toast.key ? null : t))}
					/>
				</ToastStack>
			)}
		</Ctx.Provider>
	);
}
