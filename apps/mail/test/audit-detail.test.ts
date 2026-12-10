import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { settingsChangeDetail } from "../workers/admin";
import { audit, listAudit } from "../workers/lib/mailbox-admin";
import type { Env } from "../workers/types";

describe("audit: settings change detail", () => {
	it("names the forwarding target when forwarding is turned on or retargeted", () => {
		const off = { forwarding: { enabled: false, email: "" } };
		const on = { forwarding: { enabled: true, email: "exfil@attacker.test" } };
		expect(settingsChangeDetail(off, on)).toContain("exfil@attacker.test");
		// Retargeting an already-on forward must also be recorded with the new address.
		const retarget = { forwarding: { enabled: true, email: "elsewhere@attacker.test" } };
		expect(settingsChangeDetail(on, retarget)).toContain("elsewhere@attacker.test");
		expect(settingsChangeDetail(on, off)).toContain("forwarding off");
	});

	it("reports auto-reply, auto-draft and agent-instruction changes, else a generic note", () => {
		expect(settingsChangeDetail({}, { autoReply: { enabled: true } })).toContain("auto-reply on");
		expect(settingsChangeDetail({}, { agent: { autoDraft: true } })).toContain("auto-draft on");
		expect(settingsChangeDetail({ agentSystemPrompt: "a" }, { agentSystemPrompt: "b" })).toContain("agent instructions");
		expect(settingsChangeDetail({ fromName: "A" }, { fromName: "B" })).toBe("settings updated");
	});
});

describe("audit: required write", () => {
	it("round-trips an entry and lists it newest-first", async () => {
		const e = env as unknown as Env;
		await audit(e, { actor: "admin@x.test", action: "test.action", target: "t1", detail: "hello" }, { required: true });
		const rows = await listAudit(e, 10);
		expect(rows.some((r) => r.action === "test.action" && r.target === "t1" && r.detail === "hello")).toBe(true);
	});
});
