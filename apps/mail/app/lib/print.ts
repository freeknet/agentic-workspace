import DOMPurify from "dompurify";
import { isHtmlBody, plainTextToHtml } from "~/lib/plainText";
import { escapeHtml } from "~/lib/utils";
import type { Email } from "~/types";

/**
 * Gmail's "Print all": the subject, then every message with its sender,
 * recipients and date, printed from a hidden frame. Bodies are sanitised and
 * the frame's policy blocks scripts and remote loads (images included).
 */
export function printConversation(subject: string, messages: Email[], mailbox?: string) {
	const parts = messages.map((m) => {
		const raw = m.body ?? "";
		const html = isHtmlBody(raw) ? raw : plainTextToHtml(raw);
		const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, ADD_TAGS: ["style"], FORCE_BODY: true });
		const date = new Date(m.date);
		return `<section>
	<div class="meta">
		<div><b>${escapeHtml(m.sender || "")}</b></div>
		<div class="date">${Number.isNaN(date.getTime()) ? "" : escapeHtml(date.toLocaleString())}</div>
	</div>
	<div class="to">To: ${escapeHtml(m.recipient || "")}${m.cc ? `<br>Cc: ${escapeHtml(m.cc)}` : ""}</div>
	<div class="body">${clean}</div>
</section>`;
	});
	const doc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
<title>${escapeHtml(subject || "(no subject)")}</title>
<style>
	body { font: 13px/1.5 Arial, sans-serif; color: #222; margin: 24px; }
	header { display: flex; justify-content: space-between; border-bottom: 2px solid #444; padding-bottom: 8px; margin-bottom: 8px; }
	h1 { font-size: 18px; margin: 16px 0 4px; }
	.count { color: #666; font-size: 12px; margin-bottom: 8px; }
	section { border-top: 1px solid #bbb; padding: 12px 0; break-inside: avoid-page; }
	.meta { display: flex; justify-content: space-between; gap: 16px; }
	.date, .to { color: #555; font-size: 12px; }
	.body { margin-top: 12px; overflow-wrap: anywhere; }
	.body img { max-width: 100%; }
	blockquote { margin: 8px 0 8px 8px; padding-left: 8px; border-left: 2px solid #ccc; color: #555; }
</style></head><body>
<header><b>Mail</b><span>${escapeHtml(mailbox ?? "")}</span></header>
<h1>${escapeHtml(subject || "(no subject)")}</h1>
<div class="count">${messages.length} message${messages.length === 1 ? "" : "s"}</div>
${parts.join("\n")}
</body></html>`;

	const frame = document.createElement("iframe");
	// Same-origin so this page can call print() on it; no scripts inside.
	frame.setAttribute("sandbox", "allow-same-origin allow-modals");
	frame.setAttribute("aria-hidden", "true");
	frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
	frame.srcdoc = doc;
	frame.onload = () => {
		const win = frame.contentWindow;
		if (!win) return frame.remove();
		const done = () => setTimeout(() => frame.remove(), 500);
		win.addEventListener("afterprint", done, { once: true });
		win.focus();
		win.print();
		// Some browsers don't fire afterprint; tidy up eventually.
		setTimeout(() => frame.isConnected && frame.remove(), 60_000);
	};
	document.body.appendChild(frame);
}
