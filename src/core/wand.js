// Automatic selection: the connected pixels that look like the clicked one.

// `tolerance` is 0..100. Transparent pixels are never selected, so 100 takes the whole
// connected object. Returns { x, y, w, h, mask } with one byte per pixel of the box, or null.
export function floodSelect({ data, width, height }, x, y, tolerance) {
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const start = (y * width + x) * 4;
  if (!data[start + 3]) return null;
  const limit = (tolerance / 100) * 255;
  const alike = (i) =>
    data[i + 3] > 0 && [0, 1, 2, 3].every((c) => Math.abs(data[i + c] - data[start + c]) <= limit);

  const seen = new Uint8Array(width * height);
  const stack = [y * width + x];
  seen[stack[0]] = 1;
  let [left, top, right, bottom] = [x, y, x, y];
  const picked = [];
  while (stack.length) {
    const p = stack.pop();
    picked.push(p);
    const px = p % width;
    const py = (p - px) / width;
    left = Math.min(left, px);
    right = Math.max(right, px);
    top = Math.min(top, py);
    bottom = Math.max(bottom, py);
    const around = [
      px > 0 ? p - 1 : -1,
      px < width - 1 ? p + 1 : -1,
      py > 0 ? p - width : -1,
      py < height - 1 ? p + width : -1,
    ];
    for (const next of around) {
      if (next < 0 || seen[next] || !alike(next * 4)) continue;
      seen[next] = 1;
      stack.push(next);
    }
  }
  const [w, h] = [right - left + 1, bottom - top + 1];
  const mask = new Uint8Array(w * h);
  for (const p of picked) {
    const px = p % width;
    mask[((p - px) / width - top) * w + px - left] = 1;
  }
  return { x: left, y: top, w, h, mask };
}
