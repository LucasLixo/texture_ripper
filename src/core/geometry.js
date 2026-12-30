// Plane geometry. A quad is [topLeft, topRight, bottomRight, bottomLeft].

export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function bounds(points) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// Axis aligned quad spanning two opposite points, or null when it has no area.
export function rectFrom(a, b) {
  const [left, right] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
  const [top, bottom] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
  if (right - left < 1 || bottom - top < 1) return null;
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

export function isConvex(quad) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = sub(quad[(i + 1) % 4], quad[i]);
    const b = sub(quad[(i + 2) % 4], quad[(i + 1) % 4]);
    const cross = a.x * b.y - a.y * b.x;
    if (Math.abs(cross) < 1e-6) return false;
    if (sign !== 0 && Math.sign(cross) !== sign) return false;
    sign = Math.sign(cross);
  }
  return true;
}

export function pointInPolygon(p, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

// Sorts four arbitrary points clockwise (screen space), starting at the top left one.
export function orderQuad(points) {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let first = 0;
  sorted.forEach((p, i) => {
    if (p.x + p.y < sorted[first].x + sorted[first].y) first = i;
  });
  return sorted.map((_, i) => sorted[(first + i) % sorted.length]);
}

// 3x3 matrix (row major) mapping the unit square onto the quad.
export function homography([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dx2 = p3.x - p2.x;
  const dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
    1,
  ];
}

export function applyMatrix(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

export function invertMatrix([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A,
    c * h - b * i,
    b * f - c * e,
    B,
    a * i - c * g,
    c * d - a * f,
    C,
    b * g - a * h,
    a * e - b * d,
  ].map((v) => v / det);
}

// Edges are top, right, bottom, left. Each one is stored as the corner pair it joins.
export const EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
];

// Point of a bent edge: the chord plus a parabolic offset that equals `bend` at t = 0.5.
export function curvePoint(a, b, bend, t) {
  return add(lerp(a, b, t), mul(bend, 4 * t * (1 - t)));
}

// Maps (u, v) of the flat texture to the source: perspective plus the blended edge bends.
export function surfaceMapper(corners, bends) {
  const m = homography(corners);
  const offset = (edge, u, v) => {
    const [i, j] = EDGES[edge];
    const chord = sub(corners[j], corners[i]);
    const p = sub(applyMatrix(m, u, v), corners[i]);
    const t = (p.x * chord.x + p.y * chord.y) / (chord.x * chord.x + chord.y * chord.y);
    return mul(bends[edge], 4 * t * (1 - t));
  };
  return (u, v) => {
    const top = offset(0, u, 0);
    const right = offset(1, 1, v);
    const bottom = offset(2, u, 1);
    const left = offset(3, 0, v);
    const base = applyMatrix(m, u, v);
    return {
      x: base.x + (1 - v) * top.x + v * bottom.x + (1 - u) * left.x + u * right.x,
      y: base.y + (1 - v) * top.y + v * bottom.y + (1 - u) * left.y + u * right.y,
    };
  };
}

export function naturalSize([p0, p1, p2, p3]) {
  return {
    w: Math.max(1, Math.round((dist(p0, p1) + dist(p3, p2)) / 2)),
    h: Math.max(1, Math.round((dist(p0, p3) + dist(p1, p2)) / 2)),
  };
}
