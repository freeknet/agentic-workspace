import DOMPurify from "dompurify";
import { marked } from "marked";

/** Drop off-origin image sources so a crafted .md can't load tracking pixels or remote content. */
function stripRemoteImages(node: Element): void {
	if (typeof node.getAttribute !== "function") return;
	const src = node.getAttribute("src");
	if (src && /^\s*(?:https?:)?\/\//i.test(src)) node.removeAttribute("src");
	if (node.hasAttribute("srcset")) node.removeAttribute("srcset");
}

/**
 * Markdown to safe HTML for the preview. Beyond stripping scripts and event
 * handlers, this also removes inline styles and form controls (so a crafted
 * .md can't draw a convincing fake login form over the trusted Drive UI) and
 * neutralises remote image sources (tracking pixels). data: and relative
 * images are kept.
 */
export function markdownToHtml(md: string): string {
	const html = marked.parse(md, { async: false, gfm: true, breaks: false }) as string;
	DOMPurify.addHook("afterSanitizeAttributes", stripRemoteImages);
	try {
		return DOMPurify.sanitize(html, {
			USE_PROFILES: { html: true },
			FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select"],
			FORBID_ATTR: ["style"],
		});
	} finally {
		DOMPurify.removeHook("afterSanitizeAttributes");
	}
}

/** A document's HTML as Markdown (headings, emphasis, links, lists, checklists, quotes, code, tables, images). */
export function htmlToMarkdown(html: string): string {
	const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
	const inline = (n: Node): string => {
		if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? "").replace(/([\\*_`[\]])/g, "\\$1");
		if (!(n instanceof HTMLElement)) return "";
		const kids = [...n.childNodes].map(inline).join("");
		switch (n.tagName) {
			case "STRONG":
			case "B":
				return kids.trim() ? `**${kids}**` : kids;
			case "EM":
			case "I":
				return kids.trim() ? `*${kids}*` : kids;
			case "S":
			case "DEL":
				return kids.trim() ? `~~${kids}~~` : kids;
			case "CODE":
				return `\`${n.textContent ?? ""}\``;
			case "A":
				return `[${kids}](${n.getAttribute("href") ?? ""})`;
			case "IMG":
				return `![${n.getAttribute("alt") ?? ""}](${n.getAttribute("src")?.startsWith("data:") ? "" : (n.getAttribute("src") ?? "")})`;
			case "BR":
				return "  \n";
			default:
				return kids;
		}
	};
	const block = (n: Node, depth = 0): string => {
		if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? "").trim() ? `${n.textContent}\n\n` : "";
		if (!(n instanceof HTMLElement)) return "";
		const pad = "  ".repeat(depth);
		switch (n.tagName) {
			case "H1":
			case "H2":
			case "H3":
			case "H4":
			case "H5":
			case "H6":
				return `${"#".repeat(Number(n.tagName[1]))} ${inline(n).trim()}\n\n`;
			case "P":
				return `${inline(n).trim()}\n\n`;
			case "BLOCKQUOTE":
				return `${[...n.childNodes].map((c) => block(c)).join("").trim().split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
			case "PRE":
				return `\`\`\`\n${n.textContent ?? ""}\n\`\`\`\n\n`;
			case "HR":
				return "---\n\n";
			case "UL":
			case "OL": {
				const task = n.getAttribute("data-type") === "taskList";
				const items = [...n.children].map((li, i) => {
					const marker = task ? `- [${li.getAttribute("data-checked") === "true" ? "x" : " "}]` : n.tagName === "OL" ? `${i + 1}.` : "-";
					const parts = [...li.childNodes].filter((c) => !(c instanceof HTMLElement && c.tagName === "LABEL"));
					const text = parts.filter((c) => !(c instanceof HTMLElement && (c.tagName === "UL" || c.tagName === "OL"))).map((c) => (c instanceof HTMLElement && (c.tagName === "P" || c.tagName === "DIV") ? inline(c) : inline(c))).join(" ").trim();
					const nested = parts.filter((c) => c instanceof HTMLElement && (c.tagName === "UL" || c.tagName === "OL" || c.tagName === "DIV")).flatMap((c) => [...(c as HTMLElement).querySelectorAll(":scope > ul, :scope > ol"), ...((c as HTMLElement).tagName === "UL" || (c as HTMLElement).tagName === "OL" ? [c] : [])]);
					return `${pad}${marker} ${text}\n${nested.map((x) => block(x, depth + 1)).join("")}`;
				});
				return `${items.join("")}${depth ? "" : "\n"}`;
			}
			case "TABLE": {
				const rows = [...n.querySelectorAll("tr")].map((tr) => [...tr.children].map((td) => inline(td).trim().replace(/\|/g, "\\|")));
				if (!rows.length) return "";
				const width = Math.max(...rows.map((r) => r.length));
				const line = (r: string[]) => `| ${[...r, ...Array(width - r.length).fill("")].join(" | ")} |`;
				return `${line(rows[0])}\n| ${Array(width).fill("---").join(" | ")} |\n${rows.slice(1).map(line).join("\n")}\n\n`;
			}
			default:
				return [...n.childNodes].map((c) => block(c, depth)).join("");
		}
	};
	return `${[...doc.body.childNodes].map((c) => block(c)).join("").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}
