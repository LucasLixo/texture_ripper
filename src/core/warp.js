// Pixel resampling on plain { data, width, height } RGBA buffers.
import { EDGES, applyMatrix, bounds, homography, invertMatrix, sub } from './geometry.js';

// Bilinear sample at pixel-center coordinates. Colors are weighted by alpha to avoid dark fringes.
// Written without loops or allocations: it runs once for every exported pixel.
function sample(src, x, y, out, at) {
  const { data, width, height } = src;
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  let x1 = x0 + 1;
  let y1 = y0 + 1;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 >= width) x1 = width - 1;
  if (y1 >= height) y1 = height - 1;
  const i = (y0 * width + x0) * 4;
  const j = (y0 * width + x1) * 4;
  const k = (y1 * width + x0) * 4;
  const l = (y1 * width + x1) * 4;
  const wi = (1 - fx) * (1 - fy) * data[i + 3];
  const wj = fx * (1 - fy) * data[j + 3];
  const wk = (1 - fx) * fy * data[k + 3];
  const wl = fx * fy * data[l + 3];
  const a = wi + wj + wk + wl;
  if (a === 0) return;
  out[at] = (data[i] * wi + data[j] * wj + data[k] * wk + data[l] * wl) / a;
  out[at + 1] = (data[i + 1] * wi + data[j + 1] * wj + data[k + 1] * wk + data[l + 1] * wl) / a;
  out[at + 2] = (data[i + 2] * wi + data[j + 2] * wj + data[k + 2] * wk + data[l + 2] * wl) / a;
  out[at + 3] = a;
}

// Offsets of one bent edge at `count` pixel centers along it. `at` gives the (u, v) of a position.
function edgeOffsets(m, corners, bends, edge, count, at) {
  const [i, j] = EDGES[edge];
  const chord = sub(corners[j], corners[i]);
  const length = chord.x * chord.x + chord.y * chord.y;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const p = sub(applyMatrix(m, ...at((k + 0.5) / count)), corners[i]);
    const t = (p.x * chord.x + p.y * chord.y) / length;
    x[k] = bends[edge].x * 4 * t * (1 - t);
    y[k] = bends[edge].y * 4 * t * (1 - t);
  }
  return { x, y };
}

// Flattens the selected region of `src` into a width x height texture. Same mapping as
// surfaceMapper(), unrolled so that large photos do not allocate per pixel.
export function extractTexture(src, corners, bends, width, height) {
  const m = homography(corners);
  const top = edgeOffsets(m, corners, bends, 0, width, (u) => [u, 0]);
  const bottom = edgeOffsets(m, corners, bends, 2, width, (u) => [u, 1]);
  const right = edgeOffsets(m, corners, bends, 1, height, (v) => [1, v]);
  const left = edgeOffsets(m, corners, bends, 3, height, (v) => [0, v]);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const w = m[6] * u + m[7] * v + 1;
      const px =
        (m[0] * u + m[1] * v + m[2]) / w +
        (1 - v) * top.x[x] +
        v * bottom.x[x] +
        (1 - u) * left.x[y] +
        u * right.x[y];
      const py =
        (m[3] * u + m[4] * v + m[5]) / w +
        (1 - v) * top.y[x] +
        v * bottom.y[x] +
        (1 - u) * left.y[y] +
        u * right.y[y];
      if (px < 0 || py < 0 || px > src.width || py > src.height) continue;
      sample(src, px - 0.5, py - 0.5, data, (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

// Projects a texture onto a quad. Returns the pixels of the quad bounding box and its origin.
export function warpToQuad(texture, quad) {
  const box = bounds(quad);
  const left = Math.floor(box.x);
  const top = Math.floor(box.y);
  const width = Math.max(1, Math.ceil(box.x + box.w - 1e-6) - left);
  const height = Math.max(1, Math.ceil(box.y + box.h - 1e-6) - top);
  const inverse = invertMatrix(homography(quad));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const uv = applyMatrix(inverse, left + x + 0.5, top + y + 0.5);
      if (uv.x < 0 || uv.y < 0 || uv.x > 1 || uv.y > 1) continue;
      const sx = uv.x * texture.width - 0.5;
      const sy = uv.y * texture.height - 0.5;
      sample(texture, sx, sy, data, (y * width + x) * 4);
    }
  }
  return { data, width, height, x: left, y: top };
}
