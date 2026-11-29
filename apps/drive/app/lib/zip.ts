/**
 * A minimal .zip writer for "Download folder": files are stored as they are
 * (no compression, so it's quick and light on the CPU), with UTF-8 names.
 * The result is a Blob made of the original file Blobs plus small headers,
 * so file bytes are never copied. Up to 4 GB and 65,535 entries (no ZIP64).
 */

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

export function crc32(data: Uint8Array, crc = 0): number {
	let c = ~crc >>> 0;
	for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
	return ~c >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
	const year = Math.max(1980, d.getFullYear());
	return {
		time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
		date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
	};
}

export interface ZipEntry {
	/** Path inside the archive, "/" separated; folders end with "/". */
	path: string;
	/** File contents (omit for a folder). */
	data?: Blob;
	modified?: Date;
}

/** One piece of a Blob (the Worker and browser type libraries name it differently). */
type Part = NonNullable<ConstructorParameters<typeof Blob>[0]>[number];

export const MAX_ZIP_BYTES = 0xffffffff;

/** Build the archive. `onProgress` gets bytes read so far. */
export async function makeZip(entries: ZipEntry[], onProgress?: (done: number) => void): Promise<Blob> {
	if (entries.length > 0xffff) throw new Error("Too many files for one .zip");
	const enc = new TextEncoder();
	const parts: Part[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	let read = 0;
	for (const e of entries) {
		const name = enc.encode(e.path);
		const size = e.data?.size ?? 0;
		let crc = 0;
		if (e.data) {
			// One file at a time, in slices, so memory stays small.
			const SLICE = 8 * 1024 * 1024;
			for (let at = 0; at < size; at += SLICE) {
				crc = crc32(new Uint8Array(await e.data.slice(at, at + SLICE).arrayBuffer()), crc);
				read += Math.min(SLICE, size - at);
				onProgress?.(read);
			}
		}
		const { time, date } = dosTime(e.modified ?? new Date());
		const local = new DataView(new ArrayBuffer(30));
		local.setUint32(0, 0x04034b50, true);
		local.setUint16(4, 20, true); // version needed
		local.setUint16(6, 0x0800, true); // UTF-8 names
		local.setUint16(8, 0, true); // stored
		local.setUint16(10, time, true);
		local.setUint16(12, date, true);
		local.setUint32(14, crc, true);
		local.setUint32(18, size, true);
		local.setUint32(22, size, true);
		local.setUint16(26, name.length, true);
		local.setUint16(28, 0, true);
		parts.push(local.buffer, name);
		if (e.data) parts.push(e.data);

		const cd = new DataView(new ArrayBuffer(46));
		cd.setUint32(0, 0x02014b50, true);
		cd.setUint16(4, 20, true);
		cd.setUint16(6, 20, true);
		cd.setUint16(8, 0x0800, true);
		cd.setUint16(10, 0, true);
		cd.setUint16(12, time, true);
		cd.setUint16(14, date, true);
		cd.setUint32(16, crc, true);
		cd.setUint32(20, size, true);
		cd.setUint32(24, size, true);
		cd.setUint16(28, name.length, true);
		cd.setUint32(38, e.path.endsWith("/") ? 0x10 : 0, true); // directory attribute
		cd.setUint32(42, offset, true);
		const rec = new Uint8Array(46 + name.length);
		rec.set(new Uint8Array(cd.buffer), 0);
		rec.set(name, 46);
		central.push(rec);
		offset += 30 + name.length + size;
		if (offset > MAX_ZIP_BYTES) throw new Error("The folder is too big for one .zip (4 GB)");
	}
	const cdSize = central.reduce((n, c) => n + c.length, 0);
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, entries.length, true);
	end.setUint16(10, entries.length, true);
	end.setUint32(12, cdSize, true);
	end.setUint32(16, offset, true);
	return new Blob([...parts, ...central, end.buffer] as Part[], { type: "application/zip" });
}
