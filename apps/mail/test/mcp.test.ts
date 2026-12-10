import { env, createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { serveMcp } from "../workers/mcp";
import { setMcpIdentity } from "../workers/lib/mailbox-access";
import type { AccessIdentity } from "../workers/lib/access";
import { MAILBOX, createMailbox, deliver, mime } from "./helpers";

// The /mcp endpoint as workers/app.ts serves it: stateless, MCP SDK v2.
// `as` sets the verified Access identity the middleware would have attached
// (null = local dev, no Access: full access, the default in these tests).
async function rpc(method: string, params: Record<string, unknown> = {}, id = 1, origin?: string, as: AccessIdentity | null = null) {
	const req = new Request("http://localhost/mcp", {
		method: "POST",
		headers: { Host: "localhost", "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18", ...(origin ? { Origin: origin } : {}) },
		body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
	});
	if (as) setMcpIdentity(req, as);
	const res = await serveMcp(req, env as never, createExecutionContext());
	const text = await res.text();
	// The response is either JSON or a single SSE event.
	const json = text.trimStart().startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5);
	return { status: res.status, body: JSON.parse(json) as { result?: any; error?: any } };
}

const user = (email: string): AccessIdentity => ({ kind: "user", email });

describe("MCP endpoint", () => {
	it("answers initialize from a 2025-protocol client", async () => {
		const { status, body } = await rpc("initialize", {
			protocolVersion: "2025-06-18",
			capabilities: {},
			clientInfo: { name: "test", version: "1" },
		});
		expect(status).toBe(200);
		expect(body.result.serverInfo.name).toBe("agentic-inbox");
	});

	it("lists all 13 email tools with their input schemas", async () => {
		const { body } = await rpc("tools/list");
		const tools = body.result.tools as Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>;
		expect(tools.map((t) => t.name).sort()).toEqual([
			"create_draft", "delete_email", "draft_reply", "get_email", "get_thread", "list_emails", "list_mailboxes",
			"mark_email_read", "move_email", "search_emails", "send_email", "send_reply", "update_draft",
		]);
		expect(Object.keys(tools.find((t) => t.name === "list_emails")!.inputSchema.properties ?? {})).toEqual(["mailboxId", "folder", "limit", "page"]);
	});

	it("runs a tool against the mailbox", async () => {
		await createMailbox();
		await deliver(mime({ subject: "Hello over MCP" }));
		const { body } = await rpc("tools/call", { name: "list_emails", arguments: { mailboxId: MAILBOX } });
		expect(body.result.isError).toBeFalsy();
		expect(body.result.content[0].text).toContain("Hello over MCP");
	});

	it("accepts the site's own browser origin and blocks other sites", async () => {
		expect((await rpc("tools/list", {}, 1, "http://localhost")).status).toBe(200);
		expect((await rpc("tools/list", {}, 1, "https://evil.example")).status).toBe(403);
	});

	it("rejects invalid arguments", async () => {
		const { body } = await rpc("tools/call", { name: "send_email", arguments: { mailboxId: MAILBOX, to: "not-an-email", subject: "x", bodyHtml: "x" } });
		expect(body.error ?? body.result?.isError).toBeTruthy();
	});
});

describe("MCP per-mailbox authorization", () => {
	// Give MAILBOX an explicit member so membership (not the open default) decides.
	async function mailboxWithMember(member: string) {
		await createMailbox();
		await deliver(mime({ subject: "Secret board deck" }));
		const stored = (await (await env.BUCKET.get(`mailboxes/${MAILBOX}.json`))!.json()) as Record<string, unknown>;
		await env.BUCKET.put(`mailboxes/${MAILBOX}.json`, JSON.stringify({ ...stored, access: { members: [member] } }));
	}

	it("hides a mailbox the caller may not open from list_mailboxes", async () => {
		await mailboxWithMember("owner@example.com");
		const mine = await rpc("tools/call", { name: "list_mailboxes" }, 1, undefined, user("owner@example.com"));
		expect(mine.body.result.content[0].text).toContain(MAILBOX);
		const stranger = await rpc("tools/call", { name: "list_mailboxes" }, 1, undefined, user("stranger@example.com"));
		expect(stranger.body.result.content[0].text).not.toContain(MAILBOX);
	});

	it("refuses reads on a mailbox the caller may not open, as 'not found'", async () => {
		await mailboxWithMember("owner@example.com");
		const denied = await rpc("tools/call", { name: "list_emails", arguments: { mailboxId: MAILBOX } }, 1, undefined, user("stranger@example.com"));
		expect(denied.body.result.isError).toBe(true);
		expect(denied.body.result.content[0].text).toContain("not found");
		expect(denied.body.result.content[0].text).not.toContain("Secret board deck");
	});

	it("refuses send_email from a mailbox the caller may not open", async () => {
		await mailboxWithMember("owner@example.com");
		const denied = await rpc(
			"tools/call",
			{ name: "send_email", arguments: { mailboxId: MAILBOX, to: "x@example.com", subject: "hi", bodyHtml: "hi" } },
			1,
			undefined,
			user("stranger@example.com"),
		);
		expect(denied.body.result.isError).toBe(true);
		expect(denied.body.result.content[0].text).toContain("not found");
	});

	it("lets a member read their own mailbox", async () => {
		await mailboxWithMember("owner@example.com");
		const ok = await rpc("tools/call", { name: "list_emails", arguments: { mailboxId: MAILBOX } }, 1, undefined, user("owner@example.com"));
		expect(ok.body.result.isError).toBeFalsy();
		expect(ok.body.result.content[0].text).toContain("Secret board deck");
	});
});
