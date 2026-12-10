/**
 * Who a verified Cloudflare Access JWT belongs to, and what it may reach.
 *
 * A person who logs in gets a token with an `email` claim. An Access
 * service token (CF-Access-Client-Id / CF-Access-Client-Secret headers, used
 * by MCP clients that can't do a browser login, plan B5) gets a token with
 * `common_name` = the client id and no email. Service tokens may only use the
 * MCP endpoint, not the web app or its REST API.
 */
import type { JWTPayload } from "jose";

export type AccessIdentity = { kind: "user"; email: string } | { kind: "service"; clientId: string } | { kind: "unknown" };

export function identify(payload: JWTPayload): AccessIdentity {
	const email = typeof payload.email === "string" ? payload.email : "";
	if (email) return { kind: "user", email };
	const cn = typeof payload.common_name === "string" ? payload.common_name : "";
	if (cn) return { kind: "service", clientId: cn };
	return { kind: "unknown" };
}

export function isMcpPath(path: string): boolean {
	return path === "/mcp" || path.startsWith("/mcp/");
}

/**
 * Optional MCP_SERVICE_TOKEN_IDS (comma-separated client ids) pins which
 * service tokens may use /mcp; when unset, any token the Access policy
 * admits is accepted.
 */
export function isAllowed(identity: AccessIdentity, path: string, allowedServiceIds?: string): boolean {
	if (identity.kind === "user") return true;
	if (identity.kind === "service") {
		if (!isMcpPath(path)) return false;
		const ids = (allowedServiceIds ?? "").split(",").map((s) => s.trim()).filter(Boolean);
		return ids.length === 0 || ids.includes(identity.clientId);
	}
	return false;
}

/**
 * Which mailboxes a service token may reach over MCP.
 *
 * Service tokens carry no `email` claim, so the per-mailbox members rule
 * (lib/mailbox-access.ts) has nothing to match on. Without an explicit scope a
 * token would reach every mailbox, so deployments that provision MCP service
 * tokens should pin them with MCP_SERVICE_TOKEN_MAILBOXES: comma-separated
 * entries, each either a bare mailbox address (allowed for every service
 * token) or `clientId:mailbox` (allowed only for that token's client id).
 *
 * Returns `null` when the variable is unset/empty — unscoped, every mailbox,
 * the original behaviour — or a lowercased allowlist (possibly empty, meaning
 * this token was not granted any mailbox) once any entry is configured.
 */
export function serviceTokenMailboxes(clientId: string, config?: string): string[] | null {
	const entries = (config ?? "").split(",").map((s) => s.trim()).filter(Boolean);
	if (!entries.length) return null;
	const allow = new Set<string>();
	for (const entry of entries) {
		const sep = entry.indexOf(":");
		if (sep === -1) {
			allow.add(entry.toLowerCase());
			continue;
		}
		const id = entry.slice(0, sep).trim();
		const mailbox = entry.slice(sep + 1).trim().toLowerCase();
		if (id === clientId && mailbox) allow.add(mailbox);
	}
	return [...allow];
}
