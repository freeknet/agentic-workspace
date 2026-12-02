/**
 * Spreadsheet basics for the CSV editor: reading and writing CSV (RFC 4180),
 * A1 cell names, and formulas: =A1+B2*2, =SUM(A1:A9), AVERAGE, MIN, MAX,
 * COUNT, ROUND, ABS, IF. Formulas are kept as text in the file and worked
 * out for display.
 */

export type Grid = string[][];

/** Rows of cells; quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text: string, sep = ","): Grid {
	const rows: Grid = [];
	let row: string[] = [];
	let cell = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += c;
		} else if (c === '"' && cell === "") quoted = true;
		else if (c === sep) {
			row.push(cell);
			cell = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = "";
		} else cell += c;
	}
	if (cell !== "" || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows;
}

export function toCsv(grid: Grid, sep = ","): string {
	return `${grid.map((r) => r.map((c) => (/[",\r\n]/.test(c) || (sep !== "," && c.includes(sep)) ? `"${c.replace(/"/g, '""')}"` : c)).join(sep)).join("\n")}\n`;
}

/** Same width for every row, at least rows × cols. */
export function normalize(grid: Grid, minRows = 0, minCols = 0): Grid {
	const width = Math.max(minCols, ...grid.map((r) => r.length), 1);
	const out = grid.map((r) => [...r, ...Array(width - r.length).fill("")]);
	while (out.length < minRows) out.push(Array(width).fill(""));
	return out;
}

/** 0 → A, 25 → Z, 26 → AA. */
export function colName(i: number): string {
	let s = "";
	let n = i + 1;
	while (n > 0) {
		const r = (n - 1) % 26;
		s = String.fromCharCode(65 + r) + s;
		n = Math.floor((n - 1) / 26);
	}
	return s;
}

/** "B3" → { col: 1, row: 2 }, or null. */
export function parseRef(ref: string): { col: number; row: number } | null {
	const m = /^\$?([A-Z]{1,3})\$?(\d{1,6})$/i.exec(ref.trim());
	if (!m) return null;
	let col = 0;
	for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
	return { col: col - 1, row: Number(m[2]) - 1 };
}

class FormulaError extends Error {}

const num = (v: unknown): number => {
	if (typeof v === "number") return v;
	if (v === "" || v == null) return 0;
	const n = Number(String(v).replace(/[, ]/g, ""));
	if (Number.isNaN(n)) throw new FormulaError("#VALUE!");
	return n;
};

type Value = number | string | Value[];

/** Works out every cell: formulas become results ("#REF!" for loops, "#ERR" for bad formulas). */
export function evaluate(grid: Grid): string[][] {
	const memo = new Map<string, Value>();
	const visiting = new Set<string>();

	const cellValue = (row: number, col: number): Value => {
		const key = `${row},${col}`;
		if (memo.has(key)) return memo.get(key)!;
		const raw = grid[row]?.[col] ?? "";
		if (!raw.startsWith("=")) {
			const trimmed = raw.trim();
			const n = trimmed !== "" && !Number.isNaN(Number(trimmed.replace(/,/g, ""))) ? Number(trimmed.replace(/,/g, "")) : raw;
			memo.set(key, n);
			return n;
		}
		if (visiting.has(key)) throw new FormulaError("#REF!");
		visiting.add(key);
		try {
			const v = run(raw.slice(1));
			memo.set(key, v);
			return v;
		} finally {
			visiting.delete(key);
		}
	};

	const range = (a: string, b: string): Value[] => {
		const s = parseRef(a);
		const e = parseRef(b);
		if (!s || !e) throw new FormulaError("#REF!");
		const out: Value[] = [];
		for (let r = Math.min(s.row, e.row); r <= Math.max(s.row, e.row); r++) for (let c = Math.min(s.col, e.col); c <= Math.max(s.col, e.col); c++) out.push(cellValue(r, c));
		return out;
	};

	const flat = (args: Value[]): Value[] => args.flatMap((a) => (Array.isArray(a) ? flat(a) : [a]));
	const nums = (args: Value[]) => flat(args).filter((v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)))).map(num);

	const FUNCS: Record<string, (args: Value[]) => Value> = {
		SUM: (a) => nums(a).reduce((x, y) => x + y, 0),
		AVERAGE: (a) => {
			const n = nums(a);
			if (!n.length) throw new FormulaError("#DIV/0!");
			return n.reduce((x, y) => x + y, 0) / n.length;
		},
		MIN: (a) => (nums(a).length ? Math.min(...nums(a)) : 0),
		MAX: (a) => (nums(a).length ? Math.max(...nums(a)) : 0),
		COUNT: (a) => nums(a).length,
		COUNTA: (a) => flat(a).filter((v) => v !== "").length,
		ROUND: (a) => {
			const d = a[1] === undefined ? 0 : num(a[1]);
			const f = 10 ** d;
			return Math.round(num(a[0]) * f) / f;
		},
		ABS: (a) => Math.abs(num(a[0])),
		IF: (a) => (num(a[0]) !== 0 ? (a[1] ?? "") : (a[2] ?? "")),
	};
	FUNCS.AVG = FUNCS.AVERAGE;

	// Recursive-descent over: comparisons, + -, * /, unary -, numbers, "text", refs, ranges, FUNC(args).
	function run(src: string): Value {
		const tokens = src.match(/\s*(\d+(?:\.\d+)?|"[^"]*"|\$?[A-Za-z]{1,3}\$?\d{1,6}(?::\$?[A-Za-z]{1,3}\$?\d{1,6})?|[A-Za-z]+(?=\()|<=|>=|<>|[-+*/(),<>=&])/g);
		if (!tokens || tokens.join("").replace(/\s/g, "") !== src.replace(/\s/g, "")) throw new FormulaError("#ERR");
		let i = 0;
		const peek = () => tokens[i]?.trim();
		const next = () => tokens[i++]?.trim();
		const compare = (): Value => {
			let left = additive();
			while (["<", ">", "<=", ">=", "=", "<>"].includes(peek() ?? "")) {
				const op = next();
				const r = additive();
				const a = num(left);
				const b = num(r);
				left = op === "<" ? +(a < b) : op === ">" ? +(a > b) : op === "<=" ? +(a <= b) : op === ">=" ? +(a >= b) : op === "=" ? +(a === b) : +(a !== b);
			}
			return left;
		};
		const additive = (): Value => {
			let left = term();
			while (peek() === "+" || peek() === "-" || peek() === "&") {
				const op = next();
				const r = term();
				left = op === "&" ? `${left}${r}` : op === "+" ? num(left) + num(r) : num(left) - num(r);
			}
			return left;
		};
		const term = (): Value => {
			let left = unary();
			while (peek() === "*" || peek() === "/") {
				const op = next();
				const r = num(unary());
				if (op === "/" && r === 0) throw new FormulaError("#DIV/0!");
				left = op === "*" ? num(left) * r : num(left) / r;
			}
			return left;
		};
		const unary = (): Value => (peek() === "-" ? (next(), -num(unary())) : peek() === "+" ? (next(), num(unary())) : primary());
		const primary = (): Value => {
			const t = next();
			if (t === undefined) throw new FormulaError("#ERR");
			if (t === "(") {
				const v = compare();
				if (next() !== ")") throw new FormulaError("#ERR");
				return v;
			}
			if (/^\d/.test(t)) return Number(t);
			if (t.startsWith('"')) return t.slice(1, -1);
			if (t.includes(":")) {
				const [a, b] = t.split(":");
				return range(a, b);
			}
			if (peek() === "(" && /^[A-Za-z]+$/.test(t)) {
				const fn = FUNCS[t.toUpperCase()];
				if (!fn) throw new FormulaError("#NAME?");
				next();
				const args: Value[] = [];
				if (peek() !== ")") {
					args.push(compare());
					while (peek() === ",") {
						next();
						args.push(compare());
					}
				}
				if (next() !== ")") throw new FormulaError("#ERR");
				return fn(args);
			}
			const ref = parseRef(t);
			if (ref) return cellValue(ref.row, ref.col);
			throw new FormulaError("#NAME?");
		};
		const v = compare();
		if (i < tokens.length) throw new FormulaError("#ERR");
		return v;
	}

	const show = (v: Value): string => {
		if (Array.isArray(v)) return "#VALUE!";
		if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
		return v;
	};
	return grid.map((r, ri) =>
		r.map((raw, ci) => {
			if (!raw.startsWith("=")) return raw;
			try {
				return show(cellValue(ri, ci));
			} catch (e) {
				return e instanceof FormulaError ? e.message : "#ERR";
			}
		}),
	);
}
