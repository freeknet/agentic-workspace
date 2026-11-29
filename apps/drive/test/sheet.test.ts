import { describe, expect, it } from "vitest";
import { colName, evaluate, normalize, parseCsv, parseRef, toCsv } from "../shared/sheet";
import { editorFor, htmlToText } from "../shared/docs";

describe("CSV", () => {
	it("reads quotes, commas and line breaks inside cells, and writes them back", () => {
		const text = 'name,notes\n"Smith, Ann","said ""hi""\nthen left"\nBob,\r\n';
		const grid = parseCsv(text);
		expect(grid).toEqual([
			["name", "notes"],
			["Smith, Ann", 'said "hi"\nthen left'],
			["Bob", ""],
		]);
		expect(parseCsv(toCsv(grid))).toEqual(grid);
		expect(normalize([["a"], ["b", "c", "d"]], 3)).toEqual([
			["a", "", ""],
			["b", "c", "d"],
			["", "", ""],
		]);
	});
});

describe("formulas", () => {
	it("names cells", () => {
		expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(["A", "Z", "AA", "ZZ"]);
		expect(parseRef("B3")).toEqual({ col: 1, row: 2 });
		expect(parseRef("$AA$10")).toEqual({ col: 26, row: 9 });
		expect(parseRef("nope")).toBeNull();
	});

	it("works out arithmetic, ranges, functions and chains", () => {
		const grid = [
			["Item", "Price", "Qty", "Total"],
			["Tea", "3.50", "2", "=B2*C2"],
			["Cake", "4", "1", "=B3*C3"],
			["", "", "", "=SUM(D2:D3)"],
			["", "", "", "=ROUND(AVERAGE(B2:B3), 1)"],
			["", "", "", '=IF(D4>10, "big", "small")'],
			["", "", "", "=MAX(B2:C3) - MIN(B2:C3) + COUNT(A1:D3)"],
			["", "", "", "=-(1+2)*3/2"],
		];
		const out = evaluate(grid);
		expect(out[1][3]).toBe("7");
		expect(out[3][3]).toBe("11");
		expect(out[4][3]).toBe("3.8");
		expect(out[5][3]).toBe("big");
		expect(out[6][3]).toBe(String(4 - 1 + 6)); // COUNT sees six numbers in A1:D3
		expect(out[7][3]).toBe("-4.5");
		expect(out[1][0]).toBe("Tea"); // plain cells untouched
	});

	it("reports loops, bad formulas and unknown names", () => {
		const out = evaluate([["=B1", "=A1", "=1/0", "=SUM(", "=FOO(1)", "=1+"]]);
		expect(out[0]).toEqual(["#REF!", "#REF!", "#DIV/0!", "#ERR", "#NAME?", "#ERR"]);
	});
});

describe("editable files", () => {
	it("picks the editor", () => {
		expect(editorFor({ mime: "application/vnd.drive.document+html", name: "Plan", size: 10 })).toBe("doc");
		expect(editorFor({ mime: "text/csv", name: "a.csv", size: 10 })).toBe("sheet");
		expect(editorFor({ mime: "application/octet-stream", name: "notes.md", size: 10 })).toBe("text");
		expect(editorFor({ mime: "image/png", name: "a.png", size: 10 })).toBeNull();
		expect(editorFor({ mime: "text/plain", name: "big.txt", size: 6 * 1024 * 1024 })).toBeNull();
	});
	it("reads text out of HTML", () => {
		expect(htmlToText("<h1>Title</h1><p>Fish &amp; chips<br>today</p><script>x()</script>")).toBe("Title\nFish & chips\ntoday");
	});
});
