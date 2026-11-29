import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CloudDoneOutlinedIcon from "@mui/icons-material/CloudDoneOutlined";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import DescriptionIcon from "@mui/icons-material/Description";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import GridOnIcon from "@mui/icons-material/GridOn";
import HistoryIcon from "@mui/icons-material/History";
import NotesIcon from "@mui/icons-material/Notes";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import SyncIcon from "@mui/icons-material/Sync";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import InputBase from "@mui/material/InputBase";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import DocEditor from "~/components/editor/DocEditor";
import SheetEditor from "~/components/editor/SheetEditor";
import TextEditor from "~/components/editor/TextEditor";
import VersionsPanel from "~/components/editor/VersionsPanel";
import { api, ApiError, contentUrl, type Item } from "~/lib/api";
import { editorFor } from "../../shared/docs";

export function meta() {
	return [{ title: "Drive" }];
}

type SaveState = "saved" | "dirty" | "saving" | "offline" | "error";

const KIND_LOOK = {
	doc: { icon: DescriptionIcon, color: "#4285f4", label: "Document" },
	sheet: { icon: GridOnIcon, color: "#0f9d58", label: "Spreadsheet" },
	text: { icon: NotesIcon, color: "#5f6368", label: "Text file" },
} as const;

/**
 * Google Docs-style editing for Drive files: documents (rich text),
 * spreadsheets (CSV with formulas) and text files. Saves on its own a moment
 * after you stop typing (and on Ctrl+S); every save keeps the previous
 * contents as a version you can restore.
 */
export default function EditorRoute() {
	const { id = "" } = useParams<{ id: string }>();
	const navigate = useNavigate();
	const qc = useQueryClient();
	const item = useQuery({ queryKey: ["item", id], queryFn: () => api.getItem(id), retry: false });
	const content = useQuery({ queryKey: ["content", id], queryFn: () => api.readText(id), retry: false, staleTime: Number.POSITIVE_INFINITY, gcTime: 0 });
	const [state, setState] = useState<SaveState>("saved");
	const [error, setError] = useState("");
	const [title, setTitle] = useState("");
	const [starred, setStarred] = useState(false);
	const [versionsOpen, setVersionsOpen] = useState(false);
	// Bumped after a restore so the editor reloads with the restored text.
	const [generation, setGeneration] = useState(0);
	const latest = useRef<string | null>(null);
	const saving = useRef(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		if (item.data) {
			setTitle(item.data.name);
			setStarred(!!item.data.starred);
			document.title = `${item.data.name} – Drive`;
		}
	}, [item.data]);

	const save = useCallback(async () => {
		clearTimeout(timer.current);
		const text = latest.current;
		if (text === null || saving.current) return;
		if (!navigator.onLine) return setState("offline");
		saving.current = true;
		setState("saving");
		try {
			await api.saveText(id, text);
			// Typing while it saved: save again.
			if (latest.current !== text) {
				saving.current = false;
				return void save();
			}
			latest.current = null;
			setState("saved");
			void qc.invalidateQueries({ queryKey: ["versions", id] });
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "Couldn't save");
			setState(navigator.onLine ? "error" : "offline");
		} finally {
			saving.current = false;
		}
	}, [id, qc]);

	const onChange = useCallback(
		(text: string) => {
			latest.current = text;
			setState("dirty");
			clearTimeout(timer.current);
			timer.current = setTimeout(() => void save(), 1200);
		},
		[save],
	);

	// Ctrl+S saves now; leaving with unsaved changes asks first; back online retries.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				void save();
			}
		};
		const onLeave = (e: BeforeUnloadEvent) => {
			if (latest.current !== null) e.preventDefault();
		};
		const onOnline = () => latest.current !== null && void save();
		window.addEventListener("keydown", onKey);
		window.addEventListener("beforeunload", onLeave);
		window.addEventListener("online", onOnline);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("beforeunload", onLeave);
			window.removeEventListener("online", onOnline);
		};
	}, [save]);

	const rename = async () => {
		const name = title.trim();
		if (!item.data || !name || name === item.data.name) return setTitle(item.data?.name ?? "");
		try {
			const updated = await api.rename(id, name);
			setTitle(updated.name);
			void qc.invalidateQueries({ queryKey: ["item", id] });
			document.title = `${updated.name} – Drive`;
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "Couldn't rename");
			setTitle(item.data.name);
		}
	};

	const back = async () => {
		if (latest.current !== null) await save();
		const parent = item.data?.parent_id;
		navigate(parent ? `/folder/${parent}` : "/");
	};

	if (item.isError || content.isError) {
		return (
			<Stack spacing={2} sx={{ height: "100dvh", alignItems: "center", justifyContent: "center", p: 3, textAlign: "center" }}>
				<ErrorOutlineIcon sx={{ fontSize: 56, color: "text.secondary" }} />
				<Typography variant="h6">This file couldn't be opened</Typography>
				<Button variant="contained" onClick={() => navigate("/")}>
					Back to Drive
				</Button>
			</Stack>
		);
	}
	if (!item.data || content.data === undefined) {
		return (
			<Stack sx={{ height: "100dvh", alignItems: "center", justifyContent: "center" }}>
				<CircularProgress />
			</Stack>
		);
	}
	const kind = editorFor(item.data);
	if (!kind) {
		return (
			<Stack spacing={2} sx={{ height: "100dvh", alignItems: "center", justifyContent: "center", p: 3, textAlign: "center" }}>
				<Typography variant="h6">This kind of file can't be edited here</Typography>
				<Button variant="contained" href={contentUrl(id, true)}>
					Download
				</Button>
			</Stack>
		);
	}
	const look = KIND_LOOK[kind];
	const Icon = look.icon;
	const status: Record<SaveState, { icon: React.ReactNode; text: string }> = {
		saved: { icon: <CloudDoneOutlinedIcon fontSize="small" />, text: "Saved to Drive" },
		dirty: { icon: <SyncIcon fontSize="small" />, text: "Unsaved changes" },
		saving: { icon: <SyncIcon fontSize="small" sx={{ animation: "spin 1s linear infinite", "@keyframes spin": { to: { transform: "rotate(-360deg)" } } }} />, text: "Saving…" },
		offline: { icon: <CloudOffOutlinedIcon fontSize="small" />, text: "Offline: will save when you reconnect" },
		error: { icon: <ErrorOutlineIcon fontSize="small" color="error" />, text: error || "Couldn't save" },
	};

	const editorProps = { key: `${id}:${generation}`, initial: content.data, onChange, item: item.data as Item, title };
	return (
		<Box sx={{ height: "100dvh", display: "flex", flexDirection: "column", bgcolor: "background.default" }}>
			<Box component="header" sx={{ display: "flex", alignItems: "center", gap: 1, px: { xs: 1, sm: 2 }, pt: "calc(6px + env(safe-area-inset-top, 0px))", pb: 0.75, minHeight: 56, flexShrink: 0 }}>
				<Tooltip title="Back to Drive">
					<IconButton aria-label="Back to Drive" onClick={() => void back()}>
						<ArrowBackIcon />
					</IconButton>
				</Tooltip>
				<Icon sx={{ color: look.color, fontSize: 28, display: { xs: "none", sm: "block" } }} />
				<Box sx={{ minWidth: 0, flex: 1 }}>
					<InputBase
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						onBlur={() => void rename()}
						onKeyDown={(e) => {
							if (e.key === "Enter") (e.target as HTMLInputElement).blur();
							if (e.key === "Escape") {
								setTitle(item.data?.name ?? "");
								(e.target as HTMLInputElement).blur();
							}
						}}
						inputProps={{ "aria-label": `${look.label} name`, maxLength: 255 }}
						sx={{ fontSize: 18, px: 0.75, borderRadius: 1, maxWidth: "100%", width: `${Math.min(Math.max(title.length, 8), 60) + 2}ch`, "&:hover, &.Mui-focused": { outline: "1px solid", outlineColor: "divider" } }}
					/>
					<Typography role="status" variant="caption" sx={{ display: "flex", alignItems: "center", gap: 0.5, px: 0.75, color: state === "error" ? "error.main" : "text.secondary" }}>
						{status[state].icon}
						<Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
							{status[state].text}
						</Box>
						{(state === "error" || state === "offline") && (
							<Button size="small" onClick={() => void save()} sx={{ minWidth: 0, py: 0, ml: 0.5 }}>
								Retry
							</Button>
						)}
					</Typography>
				</Box>
				<Tooltip title={starred ? "Remove from Starred" : "Star"}>
					<IconButton
						aria-label={starred ? "Remove from Starred" : "Star"}
						onClick={async () => {
							setStarred(!starred);
							await api.setStarred(id, !starred).catch(() => setStarred(starred));
						}}
						sx={{ color: starred ? "warning.main" : undefined }}
					>
						{starred ? <StarIcon /> : <StarBorderIcon />}
					</IconButton>
				</Tooltip>
				<Tooltip title="Version history">
					<IconButton aria-label="Version history" onClick={() => setVersionsOpen(true)}>
						<HistoryIcon />
					</IconButton>
				</Tooltip>
				<Tooltip title="Download">
					<IconButton aria-label="Download" href={contentUrl(id, true)} onClick={() => void save()}>
						<DownloadOutlinedIcon />
					</IconButton>
				</Tooltip>
			</Box>

			<Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
				{kind === "doc" && <DocEditor {...editorProps} />}
				{kind === "sheet" && <SheetEditor {...editorProps} />}
				{kind === "text" && <TextEditor {...editorProps} />}
			</Box>

			<VersionsPanel
				open={versionsOpen}
				item={item.data}
				kind={kind}
				onClose={() => setVersionsOpen(false)}
				onRestore={async (versionId) => {
					if (latest.current !== null) await save();
					await api.restoreVersion(id, versionId);
					latest.current = null;
					await qc.invalidateQueries({ queryKey: ["content", id] });
					await content.refetch();
					setGeneration((g) => g + 1);
					setState("saved");
					setVersionsOpen(false);
				}}
			/>
		</Box>
	);
}
