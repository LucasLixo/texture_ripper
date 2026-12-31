// Brush and eraser strokes live in texture coordinates (0..1), so they follow their output when it is
// moved, resized, flipped or distorted.
import { applyMatrix, homography, invertMatrix } from './geometry.js';
import { sizeOf } from './quad.js';

export function toTexture(quad, point) {
  const uv = applyMatrix(invertMatrix(homography(quad)), point.x, point.y);
  return { u: uv.x, v: uv.y };
}

// `diameter` is in atlas pixels. A stroke with a color paints it, one with `clone` copies the
// layer from that offset (texture coordinates), and one with neither erases.
export function createStroke(quad, point, diameter, color = null, clone = null) {
  const { w, h } = sizeOf(quad);
  return {
    color,
    ...(clone && { clone }),
    ru: diameter / 2 / Math.max(1, w),
    rv: diameter / 2 / Math.max(1, h),
    points: [toTexture(quad, point)],
  };
}
