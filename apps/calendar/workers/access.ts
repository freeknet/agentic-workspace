/**
 * Who a verified Cloudflare Access JWT belongs to. A person who logs in gets a
 * token with an `email` claim; an Access service token gets `common_name` and
 * no email. Only people may use Calendar.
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
