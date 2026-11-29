import { describe, expect, it } from "vitest";
import { crc32, makeZip } from "../app/lib/zip";

describe("zip", () => {
	it("computes CRC-32 like everyone else", () => {
		expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
		expect(crc32(new Uint8Array(0))).toBe(0);
	});

	it("writes a readable stored archive with folders and UTF-8 names", async () => {
		const blob = await makeZip([
			{ path: "Trip/", modified: new Date(2026, 0, 2) },
			{ path: "Trip/notes ✓.txt", data: new Blob(["hello"]), modified: new Date(2026, 0, 2) },
		]);
		const b = new DataView(await blob.arrayBuffer());
		expect(b.getUint32(0, true)).toBe(0x04034b50);
		// End record: 2 entries, central directory right after the data.
		const end = b.byteLength - 22;
		expect(b.getUint32(end, true)).toBe(0x06054b50);
		expect(b.getUint16(end + 10, true)).toBe(2);
		const cdOffset = b.getUint32(end + 16, true);
		expect(b.getUint32(cdOffset, true)).toBe(0x02014b50);
		// Second central record points at the file and carries its CRC and size.
		const nameLen = b.getUint16(cdOffset + 28, true);
		const second = cdOffset + 46 + nameLen;
		expect(b.getUint32(second + 16, true)).toBe(crc32(new TextEncoder().encode("hello")));
		expect(b.getUint32(second + 24, true)).toBe(5);
		const fileHeader = b.getUint32(second + 42, true);
		const fileName = new TextDecoder().decode(new Uint8Array(b.buffer, fileHeader + 30, b.getUint16(fileHeader + 26, true)));
		expect(fileName).toBe("Trip/notes ✓.txt");
	});
});
