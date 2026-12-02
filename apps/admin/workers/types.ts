import type { DriveAdminRpc, MailAdminRpc } from "@agentic/contracts/admin";

export interface Env extends Cloudflare.Env {
	MAIL: Fetcher & MailAdminRpc;
	DRIVE: Fetcher & DriveAdminRpc;
	/** Optional secret: comma-separated emails allowed in (on top of the Access policy). */
	ADMIN_EMAILS?: string;
}

export interface Vars {
	identity: { email: string; name: string | null };
}

/** Errors from Mail and Drive cross RPC as "[404] Not found": read the status back. */
export function rpcError(e: unknown): { status: 400 | 403 | 404 | 409 | 413 | 500; message: string } {
	const m = /^\[(400|403|404|409|413)\] ([\s\S]*)$/.exec(e instanceof Error ? e.message : String(e));
	if (m) return { status: Number(m[1]) as 400 | 403 | 404 | 409 | 413, message: m[2] };
	return { status: 500, message: "Something went wrong" };
}
