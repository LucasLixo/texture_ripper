// New pictures made from what the layers show: cutouts and merged layers.
import { floodSelect } from '../core/wand.js';
import { bounds } from '../core/geometry.js';
import { MAX_TEXTURE } from '../core/model.js';
import { translate } from '../core/quad.js';
import { createCanvas } from './decode.js';
import { drawLayer, renderAtlas } from './render.js';

// The layers as one picture without the atlas background, which is not part of any layer.
const flat = (doc, textures) =>
  renderAtlas({ ...doc, atlas: { ...doc.atlas, transparent: true } }, textures);

const crop = (source, { x, y, w, h }) => {
  const canvas = createCanvas(w, h);
  canvas.getContext('2d').drawImage(source, -x, -y);
  return canvas;
};

const isEmpty = (canvas) => {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]) return false;
  return true;
};

// The part of the atlas inside `area`. Returns { canvas, box }, or null when it shows nothing.
export function cutRectangle(doc, textures, area) {
  const x = Math.max(0, Math.round(area.x));
  const y = Math.max(0, Math.round(area.y));
  const w = Math.min(doc.atlas.width, Math.round(area.x + area.w)) - x;
  const h = Math.min(doc.atlas.height, Math.round(area.y + area.h)) - y;
  if (w < 1 || h < 1) return null;
  const canvas = crop(flat(doc, textures), { x, y, w, h });
  return isEmpty(canvas) ? null : { canvas, box: { x, y, w, h } };
}

// The object or color area under `point`. Returns { canvas, box } or null.
export function cutSimilar(doc, textures, point, tolerance) {
  const atlas = flat(doc, textures);
  const context = atlas.getContext('2d');
  const image = context.getImageData(0, 0, atlas.width, atlas.height);
  const found = floodSelect(image, Math.floor(point.x), Math.floor(point.y), tolerance);
  if (!found) return null;
  const { mask, ...box } = found;
  const canvas = crop(atlas, box);
  const target = canvas.getContext('2d');
  const pixels = target.getImageData(0, 0, box.w, box.h);
  mask.forEach((keep, i) => keep || (pixels.data[i * 4 + 3] = 0));
  target.putImageData(pixels, 0, 0);
  return { canvas, box };
}

// `upper` drawn over `lower` with their filters, painting, opacity and blend modes. The
// blend of `lower` is left to the merged layer. Returns { canvas, box }.
export function mergeLayers(doc, textures, lower, upper) {
  const around = bounds([...lower.output.quad, ...upper.output.quad]);
  const box = {
    x: Math.floor(around.x),
    y: Math.floor(around.y),
    w: Math.min(MAX_TEXTURE, Math.ceil(around.x + around.w) - Math.floor(around.x)),
    h: Math.min(MAX_TEXTURE, Math.ceil(around.y + around.h) - Math.floor(around.y)),
  };
  const canvas = createCanvas(box.w, box.h);
  const context = canvas.getContext('2d');
  for (const [item, blend] of [
    [lower, 'source-over'],
    [upper, upper.output.blend],
  ]) {
    const { output } = item;
    const moved = { ...output, blend, quad: translate(output.quad, -box.x, -box.y) };
    drawLayer(context, textures.layer(item, doc), moved);
  }
  return { canvas, box };
}
