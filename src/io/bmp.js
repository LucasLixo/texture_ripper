// Writes an opaque { data, width, height } RGBA buffer as a 24 bit BMP file.
export function encodeBmp({ data, width, height }) {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(54 + stride * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, stride * height, true);
  for (let y = 0; y < height; y++) {
    // Rows are stored bottom up, channels as BGR.
    let at = 54 + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      bytes[at++] = data[i + 2];
      bytes[at++] = data[i + 1];
      bytes[at++] = data[i];
    }
  }
  return bytes;
}
