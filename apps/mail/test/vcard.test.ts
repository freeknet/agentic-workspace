import { describe, expect, it } from "vitest";
import { buildVCards, parseVCards } from "../shared/vcard";

describe("vCard", () => {
	it("reads Google and iPhone exports", () => {
		const file = [
			"BEGIN:VCARD",
			"VERSION:3.0",
			"FN:Dana Reyes",
			"N:Reyes;Dana;;;",
			"EMAIL;TYPE=INTERNET;TYPE=WORK:Dana@Acme.test",
			"item1.EMAIL;type=INTERNET:dana.home@example.test",
			"TEL;TYPE=CELL:+1 555 0100",
			"ORG:Acme\\, Inc.;Engineering",
			"TITLE:Lead",
			"NOTE:Met at the conference.\\nLikes tea.",
			"END:VCARD",
			"BEGIN:VCARD",
			"VERSION:2.1",
			"N:Lee;Sam",
			"EMAIL:sam@example.test",
			"END:VCARD",
			"BEGIN:VCARD",
			"FN:No Email",
			"TEL:123",
			"END:VCARD",
		].join("\r\n");
		expect(parseVCards(file)).toEqual([
			{ email: "dana@acme.test", name: "Dana Reyes", phone: "+1 555 0100", company: "Acme, Inc.", title: "Lead", notes: "Met at the conference.\nLikes tea." },
			{ email: "dana.home@example.test", name: "Dana Reyes", phone: "+1 555 0100", company: "Acme, Inc.", title: "Lead", notes: "Met at the conference.\nLikes tea." },
			{ email: "sam@example.test", name: "Sam Lee" },
		]);
	});

	it("writes files it can read back", () => {
		const people = [{ email: "a@example.test", name: "Ann Marie Smith", company: "Beta; Co", notes: "line 1\nline 2" }, { email: "b@example.test" }];
		const out = buildVCards(people);
		expect(out).toContain("N:Smith;Ann Marie;;;");
		expect(parseVCards(out)).toEqual([
			{ email: "a@example.test", name: "Ann Marie Smith", company: "Beta; Co", notes: "line 1\nline 2" },
			{ email: "b@example.test", name: "b@example.test" },
		]);
	});
});
