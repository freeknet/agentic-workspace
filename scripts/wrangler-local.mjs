// Merges an app's git-ignored wrangler.local.jsonc over its wrangler.jsonc at
// build time, so a deployment's domain, URLs and Access settings stay out of
// the repo. `vars` are merged key by key; `routes` replace the placeholders.
// Used by each app's vite.config.ts through the Cloudflare plugin's `config`.
import { existsSync, readFileSync } from "node:fs";

/**
 * Strips // and /* *\/ comments and trailing commas outside strings.
 * @param {string} text
 */
function parseJsonc(text) {
	let out = "";
	for (let i = 0, inStr = false; i < text.length; i++) {
		const c = text[i];
		if (inStr) {
			out += c;
			if (c === "\\") out += text[++i];
			else if (c === '"') inStr = false;
		} else if (c === '"') {
			inStr = true;
			out += c;
		} else if (c === "/" && text[i + 1] === "/") {
			while (i < text.length && text[i] !== "\n") i++;
			out += "\n";
		} else if (c === "/" && text[i + 1] === "*") {
			i = text.indexOf("*/", i + 2) + 1 || text.length;
		} else out += c;
	}
	return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** @param {string} [file] */
export function localConfig(file = "wrangler.local.jsonc") {
	if (!existsSync(file)) return undefined;
	const local = parseJsonc(readFileSync(file, "utf8"));
	// The plugin deep-merges a returned object (arrays are concatenated), so
	// replace in place instead: placeholder routes and lists must not survive.
	return (/** @type {{ vars?: Record<string, unknown>, routes?: unknown }} */ config) => {
		config.vars = { ...config.vars, ...local.vars };
		if (local.routes) config.routes = local.routes;
	};
}
