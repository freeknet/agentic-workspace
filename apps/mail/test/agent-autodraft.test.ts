import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createAutoDraftTools } from "../workers/agent";
import type { Env } from "../workers/types";

// The auto-draft run acts on an untrusted inbound email with no operator in
// the loop, so it must get a strictly narrower tool set than interactive chat.
describe("auto-draft tool surface", () => {
	const tools = createAutoDraftTools(env as unknown as Env, "me@example.com", { emailId: "e1", sender: "attacker@evil.test" });

	it("exposes only read + a pinned draft_reply (no search/move/mark/discard/draft_email)", () => {
		expect(Object.keys(tools).sort()).toEqual(["draft_reply", "get_email", "get_thread"]);
	});

	it("pins draft_reply to the triggering message: the model supplies only subject and body", () => {
		const shape = (tools.draft_reply.inputSchema as unknown as { shape: Record<string, unknown> }).shape;
		expect(Object.keys(shape).sort()).toEqual(["body", "subject"]);
		// The recipient ("to") and the email replied to ("originalEmailId") are
		// NOT model-controllable, so a prompt injection can't redirect the draft.
		expect(Object.keys(shape)).not.toContain("to");
		expect(Object.keys(shape)).not.toContain("originalEmailId");
	});
});
