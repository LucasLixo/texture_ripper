// Transforms of atlas outputs. Every output is a free quad, so move, resize, rotate,
// flip and distortion are all expressed as new corner positions.
import { add, dist, mul, sub } from './geometry.js';

export const rectQuad = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

export const translate = (quad, dx, dy) => quad.map((p) => ({ x: p.x + dx, y: p.y + dy }));

export function rotate(quad, center, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return quad.map((p) => {
    const d = sub(p, center);
    return { x: center.x + d.x * cos - d.y * sin, y: center.y + d.x * sin + d.y * cos };
  });
}

// Scales along axes rotated by `angle`, keeping `anchor` fixed.
export function scale(quad, anchor, sx, sy, angle = 0) {
  const scaled = rotate(quad, anchor, -angle).map((p) => ({
    x: anchor.x + (p.x - anchor.x) * sx,
    y: anchor.y + (p.y - anchor.y) * sy,
  }));
  return rotate(scaled, anchor, angle);
}

export const angleOf = (quad) => Math.atan2(quad[1].y - quad[0].y, quad[1].x - quad[0].x);

export const center = (quad) => mul(quad.reduce(add, { x: 0, y: 0 }), 1 / quad.length);

export const sizeOf = (quad) => ({
  w: (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2,
  h: (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2,
});

export const flipX = ([a, b, c, d]) => [b, a, d, c];
export const flipY = ([a, b, c, d]) => [d, c, b, a];

// Removes distortion, keeping center, size, angle and mirroring.
export function rectify(quad) {
  const c = center(quad);
  const { w, h } = sizeOf(quad);
  const angle = angleOf(quad);
  const top = sub(quad[1], quad[0]);
  const side = sub(quad[3], quad[0]);
  const mirrored = top.x * side.y - top.y * side.x < 0;
  const y = mirrored ? c.y + h / 2 : c.y - h / 2;
  return rotate(rectQuad(c.x - w / 2, y, w, mirrored ? -h : h), c, angle);
}

export function isParallelogram(quad) {
  const [a, b, c, d] = quad;
  return Math.abs(a.x + c.x - b.x - d.x) < 0.01 && Math.abs(a.y + c.y - b.y - d.y) < 0.01;
}

// Point of a quad at relative position (x, y) in its own frame: (0, 0) is the first corner,
// (0.5, 0.5) the middle and (1, 1) the opposite corner.
export function pointAt(quad, { x, y }) {
  const top = add(quad[0], mul(sub(quad[1], quad[0]), x));
  const bottom = add(quad[3], mul(sub(quad[2], quad[3]), x));
  return add(top, mul(sub(bottom, top), y));
}
