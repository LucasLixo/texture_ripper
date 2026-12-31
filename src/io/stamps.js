// Pixels copied by the clone stamp. Each stroke keeps its own picture, taken from the whole
// atlas when the stroke started, so that later changes to other layers do not alter it.
// Like source images, they live outside the document: strokes only hold their ids.
import { extractTexture } from '../core/warp.js';
import { add, sub } from '../core/geometry.js';
import { isParallelogram } from '../core/quad.js';
import { canvasFromPixels, createCanvas } from './decode.js';

const stamps = new Map();

export const getStamp = (id) => stamps.get(id);
export const setStamp = (id, canvas) => stamps.set(id, canvas);
export function addStamp(canvas) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  stamps.set(id, canvas);
  return id;
}

// What the atlas shows under `quad` shifted by `offset`, as a width x height texture of it.
export function sampleAtlas(atlas, quad, offset, width, height) {
  const corners = quad.map((p) => add(p, offset));
  if (isParallelogram(corners)) {
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    const x = sub(corners[1], corners[0]);
    const y = sub(corners[3], corners[0]);
    const matrix = [x.x / width, x.y / width, y.x / height, y.y / height];
    context.setTransform(new DOMMatrix([...matrix, corners[0].x, corners[0].y]).inverse());
    context.drawImage(atlas, 0, 0);
    return canvas;
  }
  // A transparent border, so that sampling outside the atlas gives nothing.
  const padded = createCanvas(atlas.width + 2, atlas.height + 2);
  const context = padded.getContext('2d');
  context.drawImage(atlas, 1, 1);
  const source = context.getImageData(0, 0, padded.width, padded.height);
  const shifted = corners.map((p) => add(p, { x: 1, y: 1 }));
  const bends = corners.map(() => ({ x: 0, y: 0 }));
  return canvasFromPixels(extractTexture(source, shifted, bends, width, height));
}

// Cuts a full texture stamp down to what its stroke covers. Returns the new `clone` value.
export function cropStamp({ clone, points, ru, rv }) {
  const full = stamps.get(clone.stamp);
  const range = (key, radius, size) => {
    const values = points.map((p) => p[key]);
    const from = Math.max(0, Math.floor((Math.min(...values) - radius) * size) - 1);
    const to = Math.min(size, Math.ceil((Math.max(...values) + radius) * size) + 1);
    return [from, Math.max(1, to - from)];
  };
  const [x, width] = range('u', ru, full.width);
  const [y, height] = range('v', rv, full.height);
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').drawImage(full, -x, -y);
  stamps.delete(clone.stamp);
  return {
    stamp: addStamp(canvas),
    u: x / full.width,
    v: y / full.height,
    w: width / full.width,
    h: height / full.height,
  };
}
