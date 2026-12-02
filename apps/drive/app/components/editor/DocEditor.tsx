import AddLinkIcon from "@mui/icons-material/AddLink";
import ChecklistIcon from "@mui/icons-material/Checklist";
import CodeIcon from "@mui/icons-material/Code";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FormatAlignCenterIcon from "@mui/icons-material/FormatAlignCenter";
import FormatAlignJustifyIcon from "@mui/icons-material/FormatAlignJustify";
import FormatAlignLeftIcon from "@mui/icons-material/FormatAlignLeft";
import FormatAlignRightIcon from "@mui/icons-material/FormatAlignRight";
import FormatBoldIcon from "@mui/icons-material/FormatBold";
import FormatClearIcon from "@mui/icons-material/FormatClear";
import FormatColorTextIcon from "@mui/icons-material/FormatColorText";
import FormatIndentDecreaseIcon from "@mui/icons-material/FormatIndentDecrease";
import FormatIndentIncreaseIcon from "@mui/icons-material/FormatIndentIncrease";
import FormatItalicIcon from "@mui/icons-material/FormatItalic";
import FormatListBulletedIcon from "@mui/icons-material/FormatListBulleted";
import FormatListNumberedIcon from "@mui/icons-material/FormatListNumbered";
import FormatQuoteIcon from "@mui/icons-material/FormatQuote";
import FormatStrikethroughIcon from "@mui/icons-material/FormatStrikethrough";
import FormatUnderlinedIcon from "@mui/icons-material/FormatUnderlined";
import HorizontalRuleIcon from "@mui/icons-material/HorizontalRule";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import BorderColorIcon from "@mui/icons-material/BorderColor";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import RedoIcon from "@mui/icons-material/Redo";
import TableChartOutlinedIcon from "@mui/icons-material/TableChartOutlined";
import TocIcon from "@mui/icons-material/Toc";
import UndoIcon from "@mui/icons-material/Undo";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Popover from "@mui/material/Popover";
import Select from "@mui/material/Select";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import { EditorContent, type Editor, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type ReactNode, useRef, useState } from "react";
import type { Item } from "~/lib/api";
import { htmlToMarkdown } from "~/lib/markdown";

const TEXT_COLORS = ["#000000", "#5f6368", "#d93025", "#e8710a", "#f9ab00", "#188038", "#1a73e8", "#9334e6", "#c5221f", "#ffffff"];
const HIGHLIGHTS = ["#fef08a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#fed7aa", "#e9d5ff"];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function download(text: string, name: string, type: string) {
	const url = URL.createObjectURL(new Blob([text], { type }));
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A standalone page around the document, for export and printing. */
function standalone(title: string, html: string): string {
	const esc = title.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
	return `<!doctype html><html><head><meta charset="utf-8"><title>${esc}</title><style>body{font:16px/1.6 Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 24px;color:#222}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:12px;color:#555}pre{background:#f4f4f4;padding:12px;overflow:auto}ul[data-type=taskList]{list-style:none;padding-left:0}</style></head><body>${html}</body></html>`;
}

function printHtml(title: string, html: string) {
	const frame = document.createElement("iframe");
	frame.setAttribute("sandbox", "allow-same-origin allow-modals");
	frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
	frame.srcdoc = standalone(title, html).replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:;">`);
	frame.onload = () => {
		const win = frame.contentWindow;
		if (!win) return frame.remove();
		win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 500), { once: true });
		win.focus();
		win.print();
		setTimeout(() => frame.remove(), 60_000);
	};
	document.body.appendChild(frame);
}

function Btn({ title, active, disabled, onClick, children }: { title: string; active?: boolean; disabled?: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void; children: ReactNode }) {
	return (
		<Tooltip title={title}>
			<span>
				<IconButton
					size="small"
					aria-label={title}
					aria-pressed={active}
					disabled={disabled}
					onMouseDown={(e) => e.preventDefault()}
					onClick={onClick}
					sx={{ borderRadius: 1.5, color: active ? "primary.main" : "text.secondary", bgcolor: active ? "action.selected" : "transparent" }}
				>
					{children}
				</IconButton>
			</span>
		</Tooltip>
	);
}

const Sep = () => <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />;

function Swatches({ colors, onPick, onClear, clearLabel }: { colors: string[]; onPick: (c: string) => void; onClear: () => void; clearLabel: string }) {
	return (
		<Box sx={{ p: 1.5, width: 196 }}>
			<Box sx={{ display: "grid", gridTemplateColumns: "repeat(5, 28px)", gap: 1, mb: 1 }}>
				{colors.map((c) => (
					<Box key={c} component="button" type="button" aria-label={c} onClick={() => onPick(c)} sx={{ width: 28, height: 28, borderRadius: "50%", border: 1, borderColor: "divider", bgcolor: c, cursor: "pointer" }} />
				))}
			</Box>
			<Button size="small" fullWidth onClick={onClear}>
				{clearLabel}
			</Button>
		</Box>
	);
}

function Toolbar({ editor, title, outline, onToggleOutline }: { editor: Editor; title: string; outline: boolean; onToggleOutline: () => void }) {
	const s = useEditorState({
		editor,
		selector: ({ editor: e }) => ({
			bold: e.isActive("bold"),
			italic: e.isActive("italic"),
			underline: e.isActive("underline"),
			strike: e.isActive("strike"),
			code: e.isActive("code"),
			link: e.isActive("link"),
			bullet: e.isActive("bulletList"),
			ordered: e.isActive("orderedList"),
			task: e.isActive("taskList"),
			quote: e.isActive("blockquote"),
			codeBlock: e.isActive("codeBlock"),
			table: e.isActive("table"),
			align: (["left", "center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
			block: e.isActive("heading", { level: 1 }) ? "h1" : e.isActive("heading", { level: 2 }) ? "h2" : e.isActive("heading", { level: 3 }) ? "h3" : e.isActive("heading", { level: 4 }) ? "h4" : "p",
			canUndo: e.can().undo(),
			canRedo: e.can().redo(),
			canSink: e.can().sinkListItem("listItem") || e.can().sinkListItem("taskItem"),
			canLift: e.can().liftListItem("listItem") || e.can().liftListItem("taskItem"),
		}),
	});
	const [colorAt, setColorAt] = useState<HTMLElement | null>(null);
	const [markAt, setMarkAt] = useState<HTMLElement | null>(null);
	const [linkAt, setLinkAt] = useState<HTMLElement | null>(null);
	const [linkUrl, setLinkUrl] = useState("");
	const [tableAt, setTableAt] = useState<HTMLElement | null>(null);
	const [exportAt, setExportAt] = useState<HTMLElement | null>(null);
	const imageInput = useRef<HTMLInputElement>(null);
	const c = () => editor.chain().focus();

	const setBlock = (v: string) => {
		if (v === "p") c().setParagraph().run();
		else c().toggleHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 | 4 }).run();
	};
	const applyLink = () => {
		const url = linkUrl.trim();
		if (!url) c().extendMarkRange("link").unsetLink().run();
		else c().extendMarkRange("link").setLink({ href: /^[a-z]+:/i.test(url) ? url : `https://${url}` }).run();
		setLinkAt(null);
	};
	const name = title.replace(/\.[^.]+$/, "") || "document";

	return (
		<Box
			role="toolbar"
			aria-label="Formatting"
			sx={{ display: "flex", alignItems: "center", gap: 0.25, px: 1, py: 0.5, mx: { xs: 0, sm: 2 }, mb: 1, borderRadius: { sm: 999 }, bgcolor: "action.hover", overflowX: "auto", flexShrink: 0, "&::-webkit-scrollbar": { display: "none" } }}
		>
			<Btn title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => c().undo().run()}>
				<UndoIcon fontSize="small" />
			</Btn>
			<Btn title="Redo (Ctrl+Y)" disabled={!s.canRedo} onClick={() => c().redo().run()}>
				<RedoIcon fontSize="small" />
			</Btn>
			<Btn title="Print (Ctrl+P)" onClick={() => printHtml(name, editor.getHTML())}>
				<PrintOutlinedIcon fontSize="small" />
			</Btn>
			<Sep />
			<Select
				size="small"
				variant="standard"
				disableUnderline
				value={s.block}
				onChange={(e) => setBlock(e.target.value)}
				inputProps={{ "aria-label": "Text style" }}
				sx={{ minWidth: 118, fontSize: 14, px: 1 }}
			>
				<MenuItem value="p">Normal text</MenuItem>
				<MenuItem value="h1" sx={{ fontSize: 24 }}>
					Heading 1
				</MenuItem>
				<MenuItem value="h2" sx={{ fontSize: 20 }}>
					Heading 2
				</MenuItem>
				<MenuItem value="h3" sx={{ fontSize: 17 }}>
					Heading 3
				</MenuItem>
				<MenuItem value="h4" sx={{ fontSize: 15, fontWeight: 600 }}>
					Heading 4
				</MenuItem>
			</Select>
			<Sep />
			<Btn title="Bold (Ctrl+B)" active={s.bold} onClick={() => c().toggleBold().run()}>
				<FormatBoldIcon fontSize="small" />
			</Btn>
			<Btn title="Italic (Ctrl+I)" active={s.italic} onClick={() => c().toggleItalic().run()}>
				<FormatItalicIcon fontSize="small" />
			</Btn>
			<Btn title="Underline (Ctrl+U)" active={s.underline} onClick={() => c().toggleUnderline().run()}>
				<FormatUnderlinedIcon fontSize="small" />
			</Btn>
			<Btn title="Strikethrough" active={s.strike} onClick={() => c().toggleStrike().run()}>
				<FormatStrikethroughIcon fontSize="small" />
			</Btn>
			<Btn title="Text colour" onClick={(e) => setColorAt(e.currentTarget)}>
				<FormatColorTextIcon fontSize="small" />
			</Btn>
			<Btn title="Highlight" onClick={(e) => setMarkAt(e.currentTarget)}>
				<BorderColorIcon fontSize="small" />
			</Btn>
			<Sep />
			<Btn
				title="Link (Ctrl+K)"
				active={s.link}
				onClick={(e) => {
					setLinkUrl((editor.getAttributes("link").href as string) ?? "");
					setLinkAt(e.currentTarget);
				}}
			>
				<AddLinkIcon fontSize="small" />
			</Btn>
			<Btn title="Insert image" onClick={() => imageInput.current?.click()}>
				<ImageOutlinedIcon fontSize="small" />
			</Btn>
			<Btn title="Table" active={s.table} onClick={(e) => setTableAt(e.currentTarget)}>
				<TableChartOutlinedIcon fontSize="small" />
			</Btn>
			<Sep />
			{(
				[
					["left", "Align left", FormatAlignLeftIcon],
					["center", "Centre", FormatAlignCenterIcon],
					["right", "Align right", FormatAlignRightIcon],
					["justify", "Justify", FormatAlignJustifyIcon],
				] as const
			).map(([a, label, Icon]) => (
				<Btn key={a} title={label} active={s.align === a} onClick={() => c().setTextAlign(a).run()}>
					<Icon fontSize="small" />
				</Btn>
			))}
			<Sep />
			<Btn title="Checklist" active={s.task} onClick={() => c().toggleTaskList().run()}>
				<ChecklistIcon fontSize="small" />
			</Btn>
			<Btn title="Bulleted list" active={s.bullet} onClick={() => c().toggleBulletList().run()}>
				<FormatListBulletedIcon fontSize="small" />
			</Btn>
			<Btn title="Numbered list" active={s.ordered} onClick={() => c().toggleOrderedList().run()}>
				<FormatListNumberedIcon fontSize="small" />
			</Btn>
			<Btn title="Decrease indent" disabled={!s.canLift} onClick={() => (editor.can().liftListItem("taskItem") ? c().liftListItem("taskItem").run() : c().liftListItem("listItem").run())}>
				<FormatIndentDecreaseIcon fontSize="small" />
			</Btn>
			<Btn title="Increase indent" disabled={!s.canSink} onClick={() => (editor.can().sinkListItem("taskItem") ? c().sinkListItem("taskItem").run() : c().sinkListItem("listItem").run())}>
				<FormatIndentIncreaseIcon fontSize="small" />
			</Btn>
			<Sep />
			<Btn title="Quote" active={s.quote} onClick={() => c().toggleBlockquote().run()}>
				<FormatQuoteIcon fontSize="small" />
			</Btn>
			<Btn title="Code block" active={s.codeBlock} onClick={() => c().toggleCodeBlock().run()}>
				<CodeIcon fontSize="small" />
			</Btn>
			<Btn title="Horizontal line" onClick={() => c().setHorizontalRule().run()}>
				<HorizontalRuleIcon fontSize="small" />
			</Btn>
			<Btn title="Clear formatting" onClick={() => c().unsetAllMarks().clearNodes().run()}>
				<FormatClearIcon fontSize="small" />
			</Btn>
			<Sep />
			<Btn title="Outline" active={outline} onClick={onToggleOutline}>
				<TocIcon fontSize="small" />
			</Btn>
			<Btn title="Export" onClick={(e) => setExportAt(e.currentTarget)}>
				<FileDownloadOutlinedIcon fontSize="small" />
			</Btn>

			<input
				ref={imageInput}
				type="file"
				accept="image/*"
				hidden
				onChange={(e) => {
					const f = e.target.files?.[0];
					e.target.value = "";
					if (!f) return;
					if (f.size > MAX_IMAGE_BYTES) return void alert("Images in documents can be up to 2 MB. Upload larger ones to Drive and link them.");
					const r = new FileReader();
					r.onload = () => c().setImage({ src: String(r.result), alt: f.name }).run();
					r.readAsDataURL(f);
				}}
			/>
			<Popover open={!!colorAt} anchorEl={colorAt} onClose={() => setColorAt(null)} anchorOrigin={{ vertical: "bottom", horizontal: "left" }}>
				<Swatches colors={TEXT_COLORS} onPick={(col) => (c().setColor(col).run(), setColorAt(null))} onClear={() => (c().unsetColor().run(), setColorAt(null))} clearLabel="Default colour" />
			</Popover>
			<Popover open={!!markAt} anchorEl={markAt} onClose={() => setMarkAt(null)} anchorOrigin={{ vertical: "bottom", horizontal: "left" }}>
				<Swatches colors={HIGHLIGHTS} onPick={(col) => (c().setHighlight({ color: col }).run(), setMarkAt(null))} onClear={() => (c().unsetHighlight().run(), setMarkAt(null))} clearLabel="No highlight" />
			</Popover>
			<Popover open={!!linkAt} anchorEl={linkAt} onClose={() => setLinkAt(null)} anchorOrigin={{ vertical: "bottom", horizontal: "left" }}>
				<Box
					component="form"
					onSubmit={(e) => {
						e.preventDefault();
						applyLink();
					}}
					sx={{ p: 1.5, display: "flex", gap: 1, width: 340, maxWidth: "90vw" }}
				>
					<TextField autoFocus size="small" fullWidth placeholder="Paste or type a link" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
					<Button type="submit" variant="contained">
						{linkUrl.trim() ? "Apply" : "Remove"}
					</Button>
				</Box>
			</Popover>
			<Menu anchorEl={tableAt} open={!!tableAt} onClose={() => setTableAt(null)} slotProps={{ list: { dense: true } }}>
				{!s.table ? (
					[
						[3, 3],
						[2, 4],
						[5, 5],
					].map(([r, col]) => (
						<MenuItem key={`${r}x${col}`} onClick={() => (c().insertTable({ rows: r, cols: col, withHeaderRow: true }).run(), setTableAt(null))}>
							Insert {r} × {col} table
						</MenuItem>
					))
				) : (
					[
						["Add row above", () => c().addRowBefore().run()],
						["Add row below", () => c().addRowAfter().run()],
						["Add column left", () => c().addColumnBefore().run()],
						["Add column right", () => c().addColumnAfter().run()],
						["Delete row", () => c().deleteRow().run()],
						["Delete column", () => c().deleteColumn().run()],
						["Header row on/off", () => c().toggleHeaderRow().run()],
						["Merge or split cells", () => c().mergeOrSplit().run()],
						["Delete table", () => c().deleteTable().run()],
					] as const
				).map(([label, run]) => (
					<MenuItem key={label} onClick={() => (run(), setTableAt(null))}>
						{label}
					</MenuItem>
				))}
			</Menu>
			<Menu anchorEl={exportAt} open={!!exportAt} onClose={() => setExportAt(null)}>
				{(
					[
						["Web page (.html)", () => download(standalone(name, editor.getHTML()), `${name}.html`, "text/html")],
						["Markdown (.md)", () => download(htmlToMarkdown(editor.getHTML()), `${name}.md`, "text/markdown")],
						["Plain text (.txt)", () => download(editor.getText({ blockSeparator: "\n\n" }), `${name}.txt`, "text/plain")],
						["PDF (print to PDF)", () => printHtml(name, editor.getHTML())],
					] as const
				).map(([label, run]) => (
					<MenuItem key={label} onClick={() => (run(), setExportAt(null))}>
						<ListItemText primary={label} />
					</MenuItem>
				))}
			</Menu>
		</Box>
	);
}

/** The document's headings, to jump around a long document. */
function Outline({ editor }: { editor: Editor }) {
	const headings = useEditorState({
		editor,
		selector: ({ editor: e }) => {
			const out: { level: number; text: string; pos: number }[] = [];
			e.state.doc.descendants((node, pos) => {
				if (node.type.name === "heading" && node.textContent.trim()) out.push({ level: node.attrs.level as number, text: node.textContent, pos });
			});
			return out;
		},
	});
	return (
		<Box component="nav" aria-label="Outline" sx={{ width: 220, flexShrink: 0, pl: 2, pr: 1, overflowY: "auto", display: { xs: "none", md: "block" } }}>
			<Typography variant="overline" color="text.secondary">
				Outline
			</Typography>
			{headings.length === 0 ? (
				<Typography variant="body2" color="text.secondary">
					Headings you add appear here.
				</Typography>
			) : (
				headings.map((h) => (
					<Box
						key={h.pos}
						component="button"
						type="button"
						onClick={() => {
							editor.chain().focus().setTextSelection(h.pos + 1).scrollIntoView().run();
						}}
						sx={{ display: "block", width: "100%", textAlign: "left", border: 0, bgcolor: "transparent", color: "text.primary", cursor: "pointer", py: 0.5, pl: (h.level - 1) * 1.5, fontSize: h.level === 1 ? 14 : 13, fontWeight: h.level === 1 ? 600 : 400, borderRadius: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", "&:hover": { bgcolor: "action.hover" } }}
					>
						{h.text}
					</Box>
				))
			)}
		</Box>
	);
}

/** Rich-text documents, laid out like a page in Google Docs. */
export default function DocEditor({ initial, onChange, title }: { initial: string; onChange: (text: string) => void; item: Item; title: string }) {
	const [outline, setOutline] = useState(true);
	const editor = useEditor({
		immediatelyRender: false,
		extensions: [
			StarterKit.configure({ heading: { levels: [1, 2, 3, 4] }, link: { openOnClick: false, autolink: true, defaultProtocol: "https" } }),
			TextStyle,
			Color,
			Highlight.configure({ multicolor: true }),
			TextAlign.configure({ types: ["heading", "paragraph"] }),
			Image.configure({ allowBase64: true }),
			Table.configure({ resizable: true }),
			TableRow,
			TableHeader,
			TableCell,
			TaskList,
			TaskItem.configure({ nested: true }),
			Placeholder.configure({ placeholder: "Start typing…" }),
			CharacterCount,
		],
		content: initial || "<p></p>",
		onUpdate: ({ editor: e }) => onChange(e.getHTML()),
		editorProps: { attributes: { "aria-label": "Document", spellcheck: "true" } },
	});
	const counts = useEditorState({ editor, selector: ({ editor: e }) => (e ? { words: e.storage.characterCount.words() as number, chars: e.storage.characterCount.characters() as number } : { words: 0, chars: 0 }) });

	if (!editor) return null;
	return (
		<Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
			<Toolbar editor={editor} title={title} outline={outline} onToggleOutline={() => setOutline(!outline)} />
			<Box sx={{ flex: 1, minHeight: 0, display: "flex" }}>
				{outline && <Outline editor={editor} />}
				<Box sx={{ flex: 1, minWidth: 0, overflowY: "auto", px: { xs: 0, sm: 2 }, pb: 4 }} onClick={(e) => e.target === e.currentTarget && editor.chain().focus("end").run()}>
					<Box
						sx={{
							maxWidth: 816,
							mx: "auto",
							minHeight: "calc(100% - 16px)",
							bgcolor: "background.paper",
							borderRadius: { sm: 1 },
							boxShadow: { sm: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)" },
							px: { xs: 2, sm: 9 },
							py: { xs: 2, sm: 6 },
							fontSize: 16,
							lineHeight: 1.6,
							"& .ProseMirror": { outline: "none", minHeight: 400 },
							"& .ProseMirror p.is-editor-empty:first-of-type::before": { content: "attr(data-placeholder)", color: "text.disabled", float: "left", height: 0, pointerEvents: "none" },
							"& h1": { fontSize: 30, fontWeight: 400, m: "24px 0 8px" },
							"& h2": { fontSize: 24, fontWeight: 400, m: "20px 0 6px" },
							"& h3": { fontSize: 19, fontWeight: 500, m: "16px 0 4px" },
							"& h4": { fontSize: 16, fontWeight: 600, m: "14px 0 4px" },
							"& p": { m: "0 0 8px" },
							"& a": { color: "primary.main" },
							"& blockquote": { borderLeft: "3px solid", borderColor: "divider", m: "8px 0", pl: 2, color: "text.secondary" },
							"& pre": { bgcolor: "action.hover", p: 1.5, borderRadius: 1, fontFamily: "ui-monospace, monospace", fontSize: 14, overflowX: "auto" },
							"& code": { fontFamily: "ui-monospace, monospace", fontSize: "0.9em", bgcolor: "action.hover", px: 0.5, borderRadius: 0.5 },
							"& img": { maxWidth: "100%", height: "auto", borderRadius: 1 },
							"& img.ProseMirror-selectednode": { outline: "2px solid", outlineColor: "primary.main" },
							"& hr": { border: 0, borderTop: "1px solid", borderColor: "divider", my: 2 },
							"& ul[data-type='taskList']": { listStyle: "none", pl: 0.5 },
							"& ul[data-type='taskList'] li": { display: "flex", gap: 1, alignItems: "flex-start" },
							"& ul[data-type='taskList'] li > label": { mt: "3px" },
							"& ul[data-type='taskList'] li[data-checked='true'] > div": { textDecoration: "line-through", color: "text.secondary" },
							"& table": { borderCollapse: "collapse", width: "100%", my: 1.5, tableLayout: "fixed" },
							"& td, & th": { border: "1px solid", borderColor: "divider", p: "6px 8px", verticalAlign: "top", position: "relative" },
							"& th": { bgcolor: "action.hover", fontWeight: 600, textAlign: "left" },
							"& .selectedCell": { bgcolor: "action.selected" },
							"& .column-resize-handle": { position: "absolute", right: -2, top: 0, bottom: 0, width: 4, bgcolor: "primary.main", pointerEvents: "none" },
						}}
					>
						<EditorContent editor={editor} />
					</Box>
				</Box>
			</Box>
			<Typography variant="caption" color="text.secondary" sx={{ px: 2, py: 0.5, textAlign: "right", flexShrink: 0 }}>
				{(counts?.words ?? 0).toLocaleString()} word{counts?.words === 1 ? "" : "s"} · {(counts?.chars ?? 0).toLocaleString()} characters
			</Typography>
		</Box>
	);
}
