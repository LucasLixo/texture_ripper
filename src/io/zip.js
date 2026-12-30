// Minimal ZIP writer without compression (PNG data is already compressed).
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function record(length, fields) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  for (const [offset, value, size] of fields) {
    if (size === 4) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
  }
  return bytes;
}

// files: [{ name, bytes }] with ASCII names. Returns the archive as a list of chunks.
export function zip(files) {
  const chunks = [];
  const directory = [];
  let offset = 0;
  for (const { name, bytes } of files) {
    const label = new TextEncoder().encode(name);
    const meta = [crc32(bytes), bytes.length, bytes.length, label.length];
    const local = record(30, [
      [0, 0x04034b50, 4],
      [4, 20, 2],
      [12, 0x21, 2],
      [14, meta[0], 4],
      [18, meta[1], 4],
      [22, meta[2], 4],
      [26, meta[3], 2],
    ]);
    const central = record(46, [
      [0, 0x02014b50, 4],
      [4, 20, 2],
      [6, 20, 2],
      [14, 0x21, 2],
      [16, meta[0], 4],
      [20, meta[1], 4],
      [24, meta[2], 4],
      [28, meta[3], 2],
      [42, offset, 4],
    ]);
    chunks.push(local, label, bytes);
    directory.push(central, label);
    offset += local.length + label.length + bytes.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [
    [0, 0x06054b50, 4],
    [8, files.length, 2],
    [10, files.length, 2],
    [12, size, 4],
    [16, offset, 4],
  ]);
  return [...chunks, ...directory, end];
}
