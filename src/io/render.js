// Draws outputs at full quality and saves the results.
import { CUSTOM_MODES, blendPixels } from '../core/blend.js';
import { applyMatrix, bounds, clamp, homography } from '../core/geometry.js';
import { visibleLayers } from '../core/layers.js';
import { isParallelogram, translate } from '../core/quad.js';
import { warpToQuad } from '../core/warp.js';
import { canvasFromPixels, createCanvas } from './decode.js';
import { FORMATS, encode } from './encode.js';
import { zip } from './zip.js';

// Warped canvases by quad. A quad is replaced, never mutated, when an output changes.
const warps = new WeakMap();

function warpedCanvas(texture, quad) {
  let hit = warps.get(quad);
  if (hit?.texture !== texture) {
    const warped = warpToQuad(texture.pixels, quad);
    hit = { texture, canvas: canvasFromPixels(warped), x: warped.x, y: warped.y };
    warps.set(quad, hit);
  }
  return hit;
}

export function drawOutput(context, texture, quad) {
  if (isParallelogram(quad)) {
    const [a, b, , d] = quad;
    const { width, height } = texture.canvas;
    context.save();
    context.transform(
      (b.x - a.x) / width,
      (b.y - a.y) / width,
      (d.x - a.x) / height,
      (d.y - a.y) / height,
      a.x,
      a.y,
    );
    context.drawImage(texture.canvas, 0, 0);
    context.restore();
  } else {
    const warped = warpedCanvas(texture, quad);
    context.drawImage(warped.canvas, warped.x, warped.y);
  }
}

// Draws one layer with its blend mode and opacity.
export function drawLayer(context, texture, output) {
  if (output.blend in CUSTOM_MODES) return drawCustomLayer(context, texture, output);
  context.save();
  context.globalAlpha = output.opacity;
  context.globalCompositeOperation = output.blend;
  drawOutput(context, texture, output.quad);
  context.restore();
}

// `canvas` is reused by the on screen preview.
// Corners of the region the strokes of an empty layer can reach.
function paintedArea({ quad, strokes }) {
  const map = homography(quad);
  return strokes.flatMap(({ ru, rv, points }) => {
    const us = points.map((p) => p.u);
    const vs = points.map((p) => p.v);
    const [u0, u1] = [clamp(Math.min(...us) - ru, 0, 1), clamp(Math.max(...us) + ru, 0, 1)];
    const [v0, v1] = [clamp(Math.min(...vs) - rv, 0, 1), clamp(Math.max(...vs) + rv, 0, 1)];
    return [
      applyMatrix(map, u0, v0),
      applyMatrix(map, u1, v0),
      applyMatrix(map, u1, v1),
      applyMatrix(map, u0, v1),
    ];
  });
}

// Only the area under the layer is read back and mixed. The context must not be transformed.
function drawCustomLayer(context, texture, output) {
  const { width, height } = context.canvas;
  const sparse = output.size && !output.content && !output.filters?.length;
  if (sparse && !output.strokes) return;
  const box = bounds(sparse ? paintedArea(output) : output.quad);
  const left = Math.max(0, Math.floor(box.x));
  const top = Math.max(0, Math.floor(box.y));
  const w = Math.min(width, Math.ceil(box.x + box.w)) - left;
  const h = Math.min(height, Math.ceil(box.y + box.h)) - top;
  if (w <= 0 || h <= 0) return;
  const apart = createCanvas(w, h).getContext('2d');
  drawOutput(apart, texture, translate(output.quad, -left, -top));
  const base = context.getImageData(left, top, w, h);
  blendPixels(base.data, apart.getImageData(0, 0, w, h).data, output.blend, output.opacity);
  context.putImageData(base, left, top);
}

export function renderAtlas(doc, textures, canvas = createCanvas(1, 1), options = {}) {
  const { width, height, transparent, background } = doc.atlas;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!transparent) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  for (const item of visibleLayers(doc)) {
    const texture = textures.layer(item, doc, options);
    drawLayer(context, texture, item.output);
  }
  return canvas;
}

export function renderOutput(item, textures, doc) {
  const { output } = item;
  const box = bounds(output.quad);
  const canvas = createCanvas(Math.max(1, Math.round(box.w)), Math.max(1, Math.round(box.h)));
  const context = canvas.getContext('2d');
  context.globalAlpha = output.opacity;
  drawOutput(context, textures.layer(item, doc), translate(output.quad, -box.x, -box.y));
  return canvas;
}

export function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// `options` is { format, quality, background }.
export async function downloadOutputs(doc, textures, options) {
  const { extension } = FORMATS[options.format];
  // Every texture of a selection, then the cutouts and merged layers.
  const items = [
    ...doc.selections.flatMap((selection, index) =>
      selection.outputs.map((output, copy) => ({
        selection,
        output,
        name: `texture-${index + 1}-${copy + 1}`,
      })),
    ),
    ...doc.blank
      .filter((output) => output.content?.type === 'image')
      .map((output, index) => ({ selection: null, output, name: `layer-${index + 1}` })),
  ];
  await textures.prepare(items, doc);
  const files = [];
  for (const { selection, output, name } of items) {
    const canvas = renderOutput({ selection, output }, textures, doc);
    const blob = await encode(canvas, options.format, options);
    files.push({ name: `${name}.${extension}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
  }
  download(new Blob(zip(files), { type: 'application/zip' }), 'textures.zip');
}
