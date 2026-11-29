import VerticalSplitOutlinedIcon from "@mui/icons-material/VerticalSplitOutlined";
import WrapTextIcon from "@mui/icons-material/WrapText";
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useMemo, useRef, useState } from "react";
import type { Item } from "~/lib/api";
import { markdownToHtml } from "~/lib/markdown";

/**
 * Plain text and code: line numbers, wrap on or off, Tab indents, and for
 * Markdown a live preview beside the text.
 */
export default function TextEditor({ initial, onChange, item }: { initial: string; onChange: (text: string) => void; item: Item; title: string }) {
	const isMarkdown = /\.(md|markdown)$/i.test(item.name);
	const [text, setText] = useState(initial);
	const [wrap, setWrap] = useState(isMarkdown || /\.txt$/i.test(item.name));
	const [preview, setPreview] = useState(isMarkdown);
	const area = useRef<HTMLTextAreaElement>(null);
	const gutter = useRef<HTMLDivElement>(null);
	const lines = useMemo(() => text.split("\n").length, [text]);
	const html = useMemo(() => (isMarkdown && preview ? markdownToHtml(text) : ""), [isMarkdown, preview, text]);
	const update = (v: string) => {
		setText(v);
		onChange(v);
	};
	const words = text.trim() ? text.trim().split(/\s+/).length : 0;

	return (
		<Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
			<Box role="toolbar" aria-label="Text" sx={{ display: "flex", alignItems: "center", gap: 0.5, px: 2, pb: 0.5, flexShrink: 0 }}>
				<Tooltip title={wrap ? "Don't wrap lines" : "Wrap long lines"}>
					<IconButton size="small" aria-label="Wrap lines" aria-pressed={wrap} onClick={() => setWrap(!wrap)} sx={{ color: wrap ? "primary.main" : "text.secondary" }}>
						<WrapTextIcon fontSize="small" />
					</IconButton>
				</Tooltip>
				{isMarkdown && (
					<Tooltip title={preview ? "Hide preview" : "Show preview"}>
						<IconButton size="small" aria-label="Preview" aria-pressed={preview} onClick={() => setPreview(!preview)} sx={{ color: preview ? "primary.main" : "text.secondary" }}>
							<VerticalSplitOutlinedIcon fontSize="small" />
						</IconButton>
					</Tooltip>
				)}
				<Typography variant="caption" color="text.secondary" sx={{ ml: "auto" }}>
					{lines.toLocaleString()} line{lines === 1 ? "" : "s"} · {words.toLocaleString()} word{words === 1 ? "" : "s"}
				</Typography>
			</Box>
			<Box sx={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: preview && isMarkdown ? { xs: "1fr", md: "1fr 1fr" } : "1fr", gap: 0, borderTop: 1, borderColor: "divider" }}>
				<Box sx={{ display: "flex", minHeight: 0, bgcolor: "background.paper" }}>
					{!wrap && (
						<Box ref={gutter} aria-hidden sx={{ overflow: "hidden", py: 1.5, px: 1, minWidth: 48, textAlign: "right", color: "text.disabled", fontFamily: "ui-monospace, monospace", fontSize: 13, lineHeight: "20px", userSelect: "none", borderRight: 1, borderColor: "divider" }}>
							{Array.from({ length: lines }, (_, i) => (
								<div key={i}>{i + 1}</div>
							))}
						</Box>
					)}
					<Box
						component="textarea"
						ref={area}
						value={text}
						spellCheck={isMarkdown || /\.txt$/i.test(item.name)}
						aria-label={item.name}
						onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => update(e.target.value)}
						onScroll={(e: React.UIEvent<HTMLTextAreaElement>) => {
							if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
						}}
						onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
							// Tab indents instead of leaving the editor.
							if (e.key !== "Tab" || e.ctrlKey || e.metaKey) return;
							e.preventDefault();
							const t = e.currentTarget;
							const { selectionStart: s, selectionEnd: end } = t;
							const next = `${text.slice(0, s)}\t${text.slice(end)}`;
							update(next);
							requestAnimationFrame(() => t.setSelectionRange(s + 1, s + 1));
						}}
						sx={{
							flex: 1,
							minWidth: 0,
							resize: "none",
							border: 0,
							outline: "none",
							p: 1.5,
							m: 0,
							bgcolor: "transparent",
							color: "text.primary",
							fontFamily: isMarkdown || /\.txt$/i.test(item.name) ? "inherit" : "ui-monospace, monospace",
							fontSize: isMarkdown || /\.txt$/i.test(item.name) ? 15 : 13,
							lineHeight: "20px",
							tabSize: 4,
							whiteSpace: wrap ? "pre-wrap" : "pre",
							overflow: "auto",
						}}
					/>
				</Box>
				{preview && isMarkdown && (
					<Box
						aria-label="Preview"
						sx={{
							display: { xs: "none", md: "block" },
							overflow: "auto",
							px: 3,
							py: 2,
							borderLeft: 1,
							borderColor: "divider",
							bgcolor: "background.default",
							"& img": { maxWidth: "100%" },
							"& pre": { bgcolor: "action.hover", p: 1.5, borderRadius: 1, overflowX: "auto" },
							"& code": { fontFamily: "ui-monospace, monospace", fontSize: "0.9em" },
							"& table": { borderCollapse: "collapse" },
							"& td, & th": { border: "1px solid", borderColor: "divider", p: "4px 8px" },
							"& blockquote": { borderLeft: "3px solid", borderColor: "divider", ml: 0, pl: 2, color: "text.secondary" },
							"& a": { color: "primary.main" },
						}}
						// Sanitised by DOMPurify in markdownToHtml.
						dangerouslySetInnerHTML={{ __html: html }}
					/>
				)}
			</Box>
		</Box>
	);
}
