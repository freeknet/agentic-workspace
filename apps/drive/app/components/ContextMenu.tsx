import Divider from "@mui/material/Divider";
import CreateNewFolderOutlinedIcon from "@mui/icons-material/CreateNewFolderOutlined";
import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import DriveFileMoveOutlinedIcon from "@mui/icons-material/DriveFileMoveOutlined";
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LinkIcon from "@mui/icons-material/Link";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PersonAddAltOutlinedIcon from "@mui/icons-material/PersonAddAltOutlined";
import RestoreIcon from "@mui/icons-material/Restore";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import StarOutlineIcon from "@mui/icons-material/Star";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import type { ReactNode } from "react";
import type { Item } from "~/lib/api";
import { MenuEntry, PositionedMenu } from "@agentic/shell/View";
import { useDrive } from "./DriveProvider";
import FileCopyOutlinedIcon from "@mui/icons-material/FileCopyOutlined";
import PaletteOutlinedIcon from "@mui/icons-material/PaletteOutlined";
import Box from "@mui/material/Box";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { FOLDER_COLORS } from "~/lib/format";
import DriveFolderUploadOutlinedIcon from "@mui/icons-material/DriveFolderUploadOutlined";
import ShareOutlinedIcon from "@mui/icons-material/ShareOutlined";
import { canShare } from "@agentic/shell/device";
import EditNoteOutlinedIcon from "@mui/icons-material/EditNoteOutlined";
import { editorFor } from "../../shared/docs";

export type MenuTarget =
	| { kind: "items"; items: Item[]; siblings: Item[]; trash?: boolean }
	| { kind: "background"; parentId: string | null };

/** Right-click menu, positioned at the pointer. */
export function ContextMenu({ x, y, target, onClose }: { x: number; y: number; target: MenuTarget; onClose: () => void }) {
	const d = useDrive();
	const run = (fn: () => unknown) => () => {
		onClose();
		void fn();
	};

	let entries: ReactNode[] = [];
	if (target.kind === "background") {
		entries = [
			<MenuEntry key="folder" icon={<CreateNewFolderOutlinedIcon fontSize="small" />} label="New folder" hint="Alt+C" onClick={run(() => d.newFolder(target.parentId))} />,
			<MenuEntry key="upload" icon={<UploadFileOutlinedIcon fontSize="small" />} label="File upload" hint="Alt+U" onClick={run(() => d.uploadFiles(target.parentId))} />,
			<MenuEntry key="upload-folder" icon={<DriveFolderUploadOutlinedIcon fontSize="small" />} label="Folder upload" hint="Alt+I" onClick={run(() => d.uploadFolder(target.parentId))} />,
		];
	} else if (target.trash) {
		const { items } = target;
		entries = [
			<MenuEntry key="restore" icon={<RestoreIcon fontSize="small" />} label="Restore" onClick={run(() => d.restore(items))} />,
			<MenuEntry key="purge" icon={<DeleteForeverOutlinedIcon fontSize="small" />} label="Delete forever" danger onClick={run(() => d.purge(items))} />,
		];
	} else {
		const { items, siblings } = target;
		const one = items.length === 1 ? items[0] : null;
		const allStarred = items.every((i) => i.starred);
		const hasFiles = items.some((i) => i.kind === "file");
		const folders = items.filter((i) => i.kind === "folder");
		const current = folders.length === 1 ? (folders[0].color ?? null) : undefined;
		entries = [
			one &&
				(one.kind === "folder" ? (
					<MenuEntry key="open" icon={<OpenInNewIcon fontSize="small" />} label="Open" hint="Enter" onClick={run(() => d.open(one))} />
				) : (
					<MenuEntry key="preview" icon={<VisibilityOutlinedIcon fontSize="small" />} label="Preview" hint="Enter" onClick={run(() => d.preview(one, siblings))} />
				)),
			one?.kind === "file" && editorFor(one) && !target.trash && (
				<MenuEntry key="edit" icon={<EditNoteOutlinedIcon fontSize="small" />} label="Open in editor" onClick={run(() => d.edit(one))} />
			),
			<MenuEntry key="download" icon={<DownloadOutlinedIcon fontSize="small" />} label={hasFiles ? "Download" : "Download as .zip"} onClick={run(() => d.download(items))} />,
			items.every((i) => i.kind === "file") && (
				<MenuEntry key="copy" icon={<FileCopyOutlinedIcon fontSize="small" />} label="Make a copy" onClick={run(() => d.copy(items))} />
			),
			one && <MenuEntry key="rename" icon={<DriveFileRenameOutlineIcon fontSize="small" />} label="Rename" hint="F2" onClick={run(() => d.rename(one))} />,
			one?.kind === "file" && <Divider key="d1" />,
			one?.kind === "file" && <MenuEntry key="link" icon={<LinkIcon fontSize="small" />} label="Copy link" onClick={run(() => d.copyLink(one))} />,
			one?.kind === "file" && <MenuEntry key="share" icon={<PersonAddAltOutlinedIcon fontSize="small" />} label="Share" onClick={run(() => d.share(one))} />,
			// Phones: the file itself to WhatsApp, Messages, Photos… (the system share sheet).
			hasFiles && items.every((i) => i.kind === "file") && canShare() && (
				<MenuEntry key="send-copy" icon={<ShareOutlinedIcon fontSize="small" />} label="Send a copy" onClick={run(() => void d.sendCopy(items))} />
			),
			folders.length > 0 && folders.length === items.length && <Divider key="dc" />,
			folders.length > 0 && folders.length === items.length && (
				<Box key="color" role="group" aria-label="Folder colour" sx={{ px: 2, py: 1, maxWidth: 260 }}>
					<Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1, color: "text.secondary" }}>
						<PaletteOutlinedIcon fontSize="small" />
						<Typography variant="body2">Folder colour</Typography>
					</Box>
					<Box sx={{ display: "grid", gridTemplateColumns: "repeat(7, 26px)", gap: 0.75 }}>
						<Tooltip title="Default">
							<Box
								component="button"
								type="button"
								aria-label="Default colour"
								aria-pressed={current === null}
								onClick={run(() => d.setColor(folders, null))}
								sx={{ width: 26, height: 26, borderRadius: "50%", cursor: "pointer", border: 2, borderColor: current === null ? "text.primary" : "divider", bgcolor: "transparent", backgroundImage: "linear-gradient(135deg, transparent 45%, var(--mui-palette-error-main) 45%, var(--mui-palette-error-main) 55%, transparent 55%)" }}
							/>
						</Tooltip>
						{FOLDER_COLORS.map((c) => (
							<Tooltip key={c.color} title={c.name}>
								<Box
									component="button"
									type="button"
									aria-label={c.name}
									aria-pressed={current === c.color}
									onClick={run(() => d.setColor(folders, c.color))}
									sx={{ width: 26, height: 26, borderRadius: "50%", cursor: "pointer", bgcolor: c.color, border: 2, borderColor: current === c.color ? "text.primary" : "transparent", outlineOffset: 2, "&:hover": { transform: "scale(1.12)" }, transition: "transform .1s" }}
								/>
							</Tooltip>
						))}
					</Box>
				</Box>
			),
			<Divider key="d2" />,
			<MenuEntry key="move" icon={<DriveFileMoveOutlinedIcon fontSize="small" />} label="Move" onClick={run(() => d.move(items))} />,
			<MenuEntry
				key="star"
				icon={allStarred ? <StarOutlineIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
				label={allStarred ? "Remove from Starred" : "Add to Starred"}
				onClick={run(() => d.star(items, !allStarred))}
			/>,
			one && (
				<MenuEntry
					key="details"
					icon={<InfoOutlinedIcon fontSize="small" />}
					label="File information"
					onClick={run(() => {
						d.setSelected(new Set([one.id]));
						d.setDetailsOpen(true);
					})}
				/>
			),
			<Divider key="d3" />,
			<MenuEntry key="trash" icon={<DeleteOutlineIcon fontSize="small" />} label="Move to trash" hint="Delete" onClick={run(() => d.trash(items))} />,
		].filter(Boolean);
	}

	return (
		<PositionedMenu x={x} y={y} onClose={onClose}>
			{entries}
		</PositionedMenu>
	);
}
