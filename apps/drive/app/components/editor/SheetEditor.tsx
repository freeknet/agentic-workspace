import AddIcon from "@mui/icons-material/Add";
import DeleteSweepOutlinedIcon from "@mui/icons-material/DeleteSweepOutlined";
import FunctionsIcon from "@mui/icons-material/Functions";
import RedoIcon from "@mui/icons-material/Redo";
import SortIcon from "@mui/icons-material/Sort";
import UndoIcon from "@mui/icons-material/Undo";
import ViewWeekOutlinedIcon from "@mui/icons-material/ViewWeekOutlined";
import TableRowsOutlinedIcon from "@mui/icons-material/TableRowsOutlined";
import Box from "@mui/material/Box";
import Divider from "@mui/material/Divider";
import FormControlLabel from "@mui/material/FormControlLabel";
import IconButton from "@mui/material/IconButton";
import InputBase from "@mui/material/InputBase";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Switch from "@mui/material/Switch";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "~/lib/api";
import { colName, evaluate, type Grid, normalize, parseCsv, toCsv } from "../../../shared/sheet";

const MIN_ROWS = 40;
const MIN_COLS = 12;

/** The file without the empty rows and columns the grid adds for room. */
function trimmed(grid: Grid): Grid {
	let rows = grid.length;
	while (rows > 0 && grid[rows - 1].every((c) => c === "")) rows--;
	let cols = 0;
	for (const r of grid.slice(0, rows)) for (let c = r.length - 1; c >= cols; c--) if (r[c] !== "") cols = c + 1;
	return grid.slice(0, rows).map((r) => r.slice(0, Math.max(cols, 1)));
}

function Btn({ title, onClick, disabled, children }: { title: string; onClick: (e: React.MouseEvent<HTMLElement>) => void; disabled?: boolean; children: ReactNode }) {
	return (
		<Tooltip title={title}>
			<span>
				<IconButton size="small" aria-label={title} disabled={disabled} onClick={onClick} sx={{ borderRadius: 1.5, color: "text.secondary" }}>
					{children}
				</IconButton>
			</span>
		</Tooltip>
	);
}

/**
 * CSV files as a spreadsheet: click a cell to select it, type to replace it,
 * Enter or double-click to edit, arrows and Tab to move. Formulas start with
 * "=" (=SUM(B2:B9), =A1*2) and the file keeps them as written.
 */
export default function SheetEditor({ initial, onChange, item }: { initial: string; onChange: (text: string) => void; item: Item; title: string }) {
	const sep = /\.tsv$/i.test(item.name) ? "\t" : ",";
	const [grid, setGrid] = useState<Grid>(() => normalize(parseCsv(initial, sep), MIN_ROWS, MIN_COLS));
	const [sel, setSel] = useState({ r: 0, c: 0 });
	const [editing, setEditing] = useState<string | null>(null);
	const [header, setHeader] = useState(true);
	const [sortAt, setSortAt] = useState<HTMLElement | null>(null);
	const history = useRef<{ past: Grid[]; future: Grid[] }>({ past: [], future: [] });
	const gridRef = useRef<HTMLDivElement>(null);
	// Typing goes to a hidden input (as in Google Sheets), so phone keyboards and IMEs work too.
	const keys = useRef<HTMLInputElement>(null);
	const focusKeys = () => keys.current?.focus({ preventScroll: true });
	const shown = useMemo(() => evaluate(grid), [grid]);

	const commit = (next: Grid) => {
		history.current.past.push(grid);
		if (history.current.past.length > 100) history.current.past.shift();
		history.current.future = [];
		setGrid(next);
		onChange(toCsv(trimmed(next), sep));
	};
	const setCell = (r: number, c: number, v: string) => {
		if ((grid[r]?.[c] ?? "") === v) return;
		const next = normalize(grid.map((row) => [...row]), Math.max(MIN_ROWS, r + 2), Math.max(MIN_COLS, c + 2));
		next[r][c] = v;
		commit(next);
	};
	const undo = () => {
		const prev = history.current.past.pop();
		if (!prev) return;
		history.current.future.push(grid);
		setGrid(prev);
		onChange(toCsv(trimmed(prev), sep));
	};
	const redo = () => {
		const next = history.current.future.pop();
		if (!next) return;
		history.current.past.push(grid);
		setGrid(next);
		onChange(toCsv(trimmed(next), sep));
	};
	const move = (dr: number, dc: number) => setSel((s) => ({ r: Math.max(0, Math.min(grid.length - 1, s.r + dr)), c: Math.max(0, Math.min(grid[0].length - 1, s.c + dc)) }));
	const finishEdit = (dr = 0, dc = 0) => {
		if (editing !== null) setCell(sel.r, sel.c, editing);
		setEditing(null);
		move(dr, dc);
		focusKeys();
	};

	useEffect(() => void focusKeys(), []);

	// Keep the selected cell in view.
	useEffect(() => {
		gridRef.current?.querySelector(`[data-cell="${sel.r}-${sel.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [sel]);

	const insertRow = (at: number) => commit([...grid.slice(0, at), Array(grid[0].length).fill(""), ...grid.slice(at)]);
	const insertCol = (at: number) => commit(grid.map((r) => [...r.slice(0, at), "", ...r.slice(at)]));
	const deleteRow = (at: number) => commit(normalize(grid.filter((_, i) => i !== at), MIN_ROWS, MIN_COLS));
	const deleteCol = (at: number) => commit(normalize(grid.map((r) => r.filter((_, i) => i !== at)), MIN_ROWS, MIN_COLS));
	const sortBy = (col: number, dir: 1 | -1) => {
		const body = trimmed(grid);
		const head = header ? body.slice(0, 1) : [];
		const rows = (header ? body.slice(1) : body).map((r) => normalize([r], 0, grid[0].length)[0]);
		const evald = evaluate(rows);
		const order = rows.map((_, i) => i).sort((a, b) => {
			const x = evald[a][col] ?? "";
			const y = evald[b][col] ?? "";
			const nx = Number(x);
			const ny = Number(y);
			if (x === "" && y !== "") return 1;
			if (y === "" && x !== "") return -1;
			return (!Number.isNaN(nx) && !Number.isNaN(ny) && x !== "" && y !== "" ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" })) * dir;
		});
		commit(normalize([...head, ...order.map((i) => rows[i])], MIN_ROWS, MIN_COLS));
	};

	const onKey = (e: React.KeyboardEvent) => {
		if (editing !== null) return;
		const k = e.key;
		const mod = e.ctrlKey || e.metaKey;
		if (mod && k.toLowerCase() === "z") return (e.preventDefault(), e.shiftKey ? redo() : undo());
		if (mod && k.toLowerCase() === "y") return (e.preventDefault(), redo());
		if (mod && k.toLowerCase() === "c") return void navigator.clipboard?.writeText(grid[sel.r][sel.c]).catch(() => {});
		if (mod) return;
		const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, e.shiftKey ? -1 : 1] };
		if (moves[k]) return (e.preventDefault(), move(...moves[k]));
		if (k === "Enter" || k === "F2") return (e.preventDefault(), setEditing(grid[sel.r][sel.c]));
		if (k === "Delete" || k === "Backspace") return (e.preventDefault(), setCell(sel.r, sel.c, ""));
		// Other characters arrive as input on the hidden field and start editing there.
	};

	// Pasting from Excel or Google Sheets (tab-separated) fills a block of cells.
	const onPaste = (e: React.ClipboardEvent) => {
		if (editing !== null) return;
		const text = e.clipboardData.getData("text/plain");
		if (!text) return;
		e.preventDefault();
		const block = parseCsv(text.replace(/\r?\n$/, ""), text.includes("\t") ? "\t" : ",");
		const next = normalize(grid.map((r) => [...r]), Math.max(MIN_ROWS, sel.r + block.length + 1), Math.max(MIN_COLS, sel.c + Math.max(...block.map((b) => b.length)) + 1));
		block.forEach((row, i) => row.forEach((v, j) => (next[sel.r + i][sel.c + j] = v)));
		commit(next);
	};

	const raw = grid[sel.r]?.[sel.c] ?? "";
	const isNum = (v: string) => v !== "" && !Number.isNaN(Number(v.replace(/,/g, "")));
	return (
		<Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
			<Box role="toolbar" aria-label="Spreadsheet" sx={{ display: "flex", alignItems: "center", gap: 0.25, px: 1, py: 0.5, mx: { xs: 0, sm: 2 }, mb: 0.5, borderRadius: { sm: 999 }, bgcolor: "action.hover", overflowX: "auto", flexShrink: 0 }}>
				<Btn title="Undo (Ctrl+Z)" onClick={undo}>
					<UndoIcon fontSize="small" />
				</Btn>
				<Btn title="Redo (Ctrl+Y)" onClick={redo}>
					<RedoIcon fontSize="small" />
				</Btn>
				<Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />
				<Btn title="Insert row above" onClick={() => insertRow(sel.r)}>
					<TableRowsOutlinedIcon fontSize="small" />
				</Btn>
				<Btn title="Insert row below" onClick={() => insertRow(sel.r + 1)}>
					<AddIcon fontSize="small" />
				</Btn>
				<Btn title="Insert column left" onClick={() => insertCol(sel.c)}>
					<ViewWeekOutlinedIcon fontSize="small" />
				</Btn>
				<Btn title={`Delete row ${sel.r + 1}`} onClick={() => deleteRow(sel.r)}>
					<DeleteSweepOutlinedIcon fontSize="small" />
				</Btn>
				<Btn title={`Delete column ${colName(sel.c)}`} onClick={() => deleteCol(sel.c)}>
					<DeleteSweepOutlinedIcon fontSize="small" sx={{ transform: "rotate(90deg)" }} />
				</Btn>
				<Btn title={`Sort by column ${colName(sel.c)}`} onClick={(e) => setSortAt(e.currentTarget)}>
					<SortIcon fontSize="small" />
				</Btn>
				<Btn title="Sum this column below the selection" onClick={() => {
					// Like Sheets' Σ: the total of the numbers above, in the selected cell.
					const start = header ? 2 : 1;
					setCell(sel.r, sel.c, `=SUM(${colName(sel.c)}${start}:${colName(sel.c)}${Math.max(start, sel.r)})`);
				}}>
					<FunctionsIcon fontSize="small" />
				</Btn>
				<Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75 }} />
				<FormControlLabel control={<Switch size="small" checked={header} onChange={(e) => setHeader(e.target.checked)} />} label={<Typography variant="body2">Header row</Typography>} sx={{ ml: 0.5, mr: 1, whiteSpace: "nowrap" }} />
				<Menu anchorEl={sortAt} open={!!sortAt} onClose={() => setSortAt(null)}>
					<MenuItem onClick={() => (sortBy(sel.c, 1), setSortAt(null))}>Sort {colName(sel.c)} A → Z</MenuItem>
					<MenuItem onClick={() => (sortBy(sel.c, -1), setSortAt(null))}>Sort {colName(sel.c)} Z → A</MenuItem>
				</Menu>
			</Box>

			{/* Formula bar: the selected cell's name and what's really in it. */}
			<Box sx={{ display: "flex", alignItems: "center", gap: 1, px: { xs: 1, sm: 2 }, pb: 0.75, flexShrink: 0 }}>
				<Typography variant="body2" sx={{ width: 56, textAlign: "center", fontWeight: 600, color: "text.secondary", border: 1, borderColor: "divider", borderRadius: 1, py: 0.25 }}>
					{colName(sel.c)}
					{sel.r + 1}
				</Typography>
				<Box component="span" sx={{ color: "text.disabled", fontStyle: "italic", fontFamily: "serif" }}>
					fx
				</Box>
				<InputBase
					value={editing ?? raw}
					onFocus={() => editing === null && setEditing(raw)}
					onChange={(e) => setEditing(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") (e.preventDefault(), finishEdit(1, 0));
						if (e.key === "Escape") (setEditing(null), focusKeys());
					}}
					onBlur={() => editing !== null && finishEdit()}
					inputProps={{ "aria-label": "Cell contents" }}
					sx={{ flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 14, px: 1, borderRadius: 1, border: 1, borderColor: "divider" }}
				/>
			</Box>

			<input
				ref={keys}
				aria-label={`Cell ${colName(sel.c)}${sel.r + 1}: type to replace`}
				autoComplete="off"
				autoCapitalize="off"
				onKeyDown={onKey}
				onPaste={onPaste}
				onChange={(e) => {
					const v = e.target.value;
					e.target.value = "";
					// Characters typed while the cell's own input takes focus add on, not replace.
					if (v) setEditing((cur) => (cur ?? "") + v);
				}}
				style={{ position: "fixed", opacity: 0, width: 1, height: 1, left: -10, top: 0, border: 0, padding: 0 }}
			/>
			<Box ref={gridRef} role="grid" aria-label="Cells" aria-rowcount={grid.length} aria-colcount={grid[0].length} sx={{ flex: 1, minHeight: 0, overflow: "auto", outline: "none", borderTop: 1, borderColor: "divider", bgcolor: "background.paper" }}>
				<Box component="table" sx={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 13, tableLayout: "fixed" }}>
					<thead>
						<tr>
							<Box component="th" sx={{ position: "sticky", top: 0, left: 0, zIndex: 3, width: 44, minWidth: 44, bgcolor: "action.hover", backgroundColor: "var(--mui-palette-background-default)", borderRight: 1, borderBottom: 1, borderColor: "divider" }} />
							{grid[0].map((_, c) => (
								<Box component="th" key={c} scope="col" onClick={() => setSel((s) => ({ ...s, c }))} sx={{ position: "sticky", top: 0, zIndex: 2, minWidth: 104, width: 104, py: 0.5, fontWeight: 500, color: sel.c === c ? "primary.main" : "text.secondary", backgroundColor: sel.c === c ? "color-mix(in srgb, var(--mui-palette-primary-main) 14%, var(--mui-palette-background-default))" : "var(--mui-palette-background-default)", borderRight: 1, borderBottom: 1, borderColor: "divider", cursor: "pointer", userSelect: "none" }}>
									{colName(c)}
								</Box>
							))}
						</tr>
					</thead>
					<tbody>
						{grid.map((row, r) => (
							<tr key={r}>
								<Box component="th" scope="row" onClick={() => setSel((s) => ({ ...s, r }))} sx={{ position: "sticky", left: 0, zIndex: 1, fontWeight: 500, color: sel.r === r ? "primary.main" : "text.secondary", backgroundColor: sel.r === r ? "color-mix(in srgb, var(--mui-palette-primary-main) 14%, var(--mui-palette-background-default))" : "var(--mui-palette-background-default)", borderRight: 1, borderBottom: 1, borderColor: "divider", cursor: "pointer", userSelect: "none", ...(header && r === 0 ? { top: 25, zIndex: 2 } : {}) }}>
									{r + 1}
								</Box>
								{row.map((_, c) => {
									const active = sel.r === r && sel.c === c;
									const value = shown[r]?.[c] ?? "";
									const err = value.startsWith("#") && grid[r][c].startsWith("=");
									return (
										<Box
											component="td"
											key={c}
											data-cell={`${r}-${c}`}
											role="gridcell"
											aria-selected={active}
											onMouseDown={(e) => {
												if (active && editing !== null) return;
												e.preventDefault();
												if (editing !== null) finishEdit();
												setSel({ r, c });
												focusKeys();
											}}
											onDoubleClick={() => setEditing(grid[r][c])}
											title={grid[r][c].startsWith("=") ? grid[r][c] : undefined}
											sx={{
												height: 25,
												px: 0.75,
												borderRight: 1,
												borderBottom: 1,
												borderColor: "divider",
												whiteSpace: "nowrap",
												overflow: "hidden",
												textOverflow: "ellipsis",
												textAlign: isNum(value) ? "right" : "left",
												fontWeight: header && r === 0 ? 600 : 400,
												color: err ? "error.main" : "text.primary",
												outline: active ? "2px solid var(--mui-palette-primary-main)" : "none",
												outlineOffset: -2,
												cursor: "cell",
												...(header && r === 0 ? { position: "sticky", top: 25, zIndex: 1, backgroundColor: "var(--mui-palette-background-paper)" } : {}),
											}}
										>
											{active && editing !== null ? (
												<InputBase
													autoFocus
													value={editing}
													onChange={(e) => setEditing(e.target.value)}
													onKeyDown={(e) => {
														if (e.key === "Enter") (e.preventDefault(), finishEdit(1, 0));
														else if (e.key === "Tab") (e.preventDefault(), finishEdit(0, e.shiftKey ? -1 : 1));
														else if (e.key === "Escape") (setEditing(null), focusKeys());
													}}
													// Leaving for the hidden input means finishEdit already ran.
													onBlur={(e) => e.relatedTarget !== keys.current && finishEdit()}
													inputProps={{ "aria-label": `Edit ${colName(c)}${r + 1}` }}
													sx={{ width: "100%", fontSize: 13, p: 0, "& input": { p: 0 } }}
												/>
											) : (
												value
											)}
										</Box>
									);
								})}
							</tr>
						))}
					</tbody>
				</Box>
			</Box>
		</Box>
	);
}
