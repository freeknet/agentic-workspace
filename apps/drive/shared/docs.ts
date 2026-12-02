/**
 * Files Drive can edit in the browser, and files it indexes for full-text
 * search. Shared by the Worker and the browser.
 */

/** A Drive document (Google Docs style): rich text kept as HTML. */
export const DOC_MIME = "application/vnd.drive.document+html";

/** The editor's largest file, and the most text kept in the search index per file. */
export const MAX_EDIT_BYTES = 5 * 1024 * 1024;
export const MAX_INDEX_BYTES = 2 * 1024 * 1024;
export const MAX_INDEX_CHARS = 200_000;
/** Older versions kept per file (each save makes one). */
export const MAX_VERSIONS = 25;

export type EditorKind = "doc" | "sheet" | "text";

const TEXT_EXT = /\.(txt|md|markdown|json|js|mjs|ts|tsx|jsx|css|scss|html?|xml|ya?ml|toml|ini|cfg|conf|log|sh|bash|ps1|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sql|svg|env|gitignore|csv|tsv)$/i;
const TEXT_MIME = /^(text\/|application\/(json|xml|javascript|x-sh|x-yaml|yaml|toml|sql))/;

const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/** Which editor opens this file, or null when it can't be edited here. */
export function editorFor(item: { mime: string | null; name: string; size: number; kind?: string }): EditorKind | null {
	if (item.kind === "folder" || item.size > MAX_EDIT_BYTES) return null;
	if (item.mime === DOC_MIME) return "doc";
	const e = ext(item.name);
	if (e === "csv" || e === "tsv" || item.mime === "text/csv") return "sheet";
	if (TEXT_EXT.test(item.name) || TEXT_MIME.test(item.mime ?? "")) return "text";
	return null;
}

/** Whether a file's text goes in the search index. */
export function indexable(item: { mime: string | null; name: string; size: number }): boolean {
	if (item.size > MAX_INDEX_BYTES) return false;
	return item.mime === DOC_MIME || TEXT_EXT.test(item.name) || TEXT_MIME.test(item.mime ?? "");
}

/** Readable text from HTML (documents, .html files): tags out, entities decoded, whitespace tidied. */
export function htmlToText(html: string): string {
	return html
		.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
		.replace(/<\/(p|div|h[1-6]|li|tr|br|blockquote|pre)>|<br\s*\/?>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/[ \t]+/g, " ")
		.replace(/ *\n */g, "\n")
		.replace(/\n\s*\n+/g, "\n")
		.trim();
}

/** Search text for a file's contents. */
export function searchText(item: { mime: string | null; name: string }, raw: string): string {
	const text = item.mime === DOC_MIME || /\.html?$/i.test(item.name) ? htmlToText(raw) : raw;
	return text.slice(0, MAX_INDEX_CHARS);
}

/** Starting content and name for a new file of each kind. */
export const NEW_FILES: Record<EditorKind, { name: string; mime: string; content: string }> = {
	doc: { name: "Untitled document", mime: DOC_MIME, content: "<p></p>" },
	sheet: { name: "Untitled spreadsheet.csv", mime: "text/csv", content: `${",".repeat(5)}\n`.repeat(20) },
	text: { name: "Untitled.txt", mime: "text/plain", content: "" },
};

/** Download name: documents get ".html" so they open anywhere. */
export function downloadName(item: { mime: string | null; name: string }): string {
	return item.mime === DOC_MIME && !/\.html?$/i.test(item.name) ? `${item.name}.html` : item.name;
}
