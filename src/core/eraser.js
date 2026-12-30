// Eraser strokes live in texture coordinates (0..1), so they follow their output when it is
// moved, resized, flipped or distorted.
import { applyMatrix, homography, invertMatrix } from './geometry.js';
import { sizeOf } from './quad.js';

export function toTexture(quad, point) {
  const uv = applyMatrix(invertMatrix(homography(quad)), point.x, point.y);
  return { u: uv.x, v: uv.y };
}

// `diameter` is the brush size in atlas pixels.
export function createStroke(quad, point, diameter) {
  const { w, h } = sizeOf(quad);
  return {
    ru: diameter / 2 / Math.max(1, w),
    rv: diameter / 2 / Math.max(1, h),
    points: [toTexture(quad, point)],
  };
}
