// A tiny DNG built in memory: an uncompressed 16 bit RGGB mosaic with the given color per
// position, little endian. `orientation` is the TIFF tag.
export function makeDng(width, height, colorAt, orientation = 1) {
  const tags = [
    [256, 3, [width]],
    [257, 3, [height]],
    [258, 3, [16]],
    [259, 3, [1]],
    [262, 3, [32803]],
    [273, 4, [0]],
    [274, 3, [orientation]],
    [277, 3, [1]],
    [278, 3, [height]],
    [279, 4, [width * height * 2]],
    [33421, 3, [2, 2]],
    [33422, 1, [0, 1, 1, 2]],
    [50706, 1, [1, 4, 0, 0]],
    [50714, 3, [0]],
    [50717, 4, [1000]],
  ];
  const sizes = { 1: 1, 3: 2, 4: 4 };
  const start = 8 + 2 + tags.length * 12 + 4;
  const bytes = new Uint8Array(start + width * height * 2);
  const view = new DataView(bytes.buffer);
  const set = (at, type, value) => {
    if (type === 1) view.setUint8(at, value);
    else if (type === 3) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
  };
  bytes.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  view.setUint16(8, tags.length, true);
  tags.forEach(([tag, type, values], i) => {
    const at = 10 + i * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, values.length, true);
    const list = tag === 273 ? [start] : values;
    list.forEach((value, n) => set(at + 8 + n * sizes[type], type, value));
  });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = colorAt(x, y)[(y & 1) + (x & 1)];
      view.setUint16(start + (y * width + x) * 2, value, true);
    }
  }
  return bytes;
}
