import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

/** Just enough zip for Ren'Py's engine (play.ts): take files out of a download, also when only parts of it were
 *  downloaded, and pack what the browser gets. */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const DEFLATED = 8;
/** Names are UTF-8. */
const UTF8 = 0x0800;

/** `at`: where the file starts in the zip. `end`: where the next one does. */
type ZipEntry = { name: string; at: number; end: number; size: number; deflated: boolean };

/** What's in a zip of `total` bytes, in the order it's stored, from its last bytes (all of its index must be in them). */
export function zipIndex(tail: Buffer, total: number): ZipEntry[] {
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error("not a zip file");
  const index = tail.readUInt32LE(end + 16);
  let at = index - (total - tail.length);
  if (at < 0) throw new Error("the zip's index is longer than what was read of it");
  const files: ZipEntry[] = [];
  for (let i = tail.readUInt16LE(end + 10); i > 0; i--) {
    const nameSize = tail.readUInt16LE(at + 28);
    files.push({
      name: tail.toString("utf8", at + 46, at + 46 + nameSize),
      at: tail.readUInt32LE(at + 42),
      end: 0,
      size: tail.readUInt32LE(at + 20),
      deflated: tail.readUInt16LE(at + 10) === DEFLATED,
    });
    at += 46 + nameSize + tail.readUInt16LE(at + 30) + tail.readUInt16LE(at + 32);
  }
  files.sort((a, b) => a.at - b.at);
  for (const [i, f] of files.entries()) f.end = files[i + 1]?.at ?? index;
  return files;
}

/** A file's bytes from a piece of the zip that starts at `from`. */
export function unzip(piece: Buffer, from: number, file: ZipEntry) {
  const at = file.at - from;
  const start = at + 30 + piece.readUInt16LE(at + 26) + piece.readUInt16LE(at + 28);
  const data = piece.subarray(start, start + file.size);
  return file.deflated ? inflateRawSync(data) : data;
}

export function writeZip(files: { name: string; data: Buffer }[]) {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const { name, data } of files) {
    const path = Buffer.from(name);
    const packed = deflateRawSync(data, { level: 9 });
    // what the local and the central header share: version, flags, method, time, date, crc, sizes, name length, extra
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(UTF8, 2);
    about.writeUInt16LE(DEFLATED, 4);
    about.writeUInt16LE(0x21, 8); // 1980-01-01, the first day a zip can say
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(packed.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(path.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    parts.push(local, about, path, packed);
    const head = Buffer.alloc(6);
    head.writeUInt32LE(CENTRAL);
    head.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    index.push(head, about, tail, path);
    at += 30 + path.length + packed.length;
  }
  const central = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, central, end]);
}
