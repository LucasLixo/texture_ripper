// Draws outputs at full quality and saves the results.
import { bounds } from '../core/geometry.js';
import { allOutputs } from '../core/model.js';
import { isParallelogram, translate } from '../core/quad.js';
import { warpToQuad } from '../core/warp.js';
import { canvasFromPixels, createCanvas } from './decode.js';
import { FORMATS, encode } from './encode.js';
import { paintedTexture } from './paint.js';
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

export function renderAtlas(doc, textures) {
  const { width, height, transparent, background } = doc.atlas;
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!transparent) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  for (const { selection, output } of allOutputs(doc)) {
    drawOutput(context, paintedTexture(textures.get(selection), output), output.quad);
  }
  return canvas;
}

export function renderOutput(selection, output, textures) {
  const box = bounds(output.quad);
  const canvas = createCanvas(Math.max(1, Math.round(box.w)), Math.max(1, Math.round(box.h)));
  drawOutput(
    canvas.getContext('2d'),
    paintedTexture(textures.get(selection), output),
    translate(output.quad, -box.x, -box.y),
  );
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
  const files = [];
  for (const [index, selection] of doc.selections.entries()) {
    for (const [copy, output] of selection.outputs.entries()) {
      const canvas = renderOutput(selection, output, textures);
      const blob = await encode(canvas, options.format, options);
      files.push({
        name: `texture-${index + 1}-${copy + 1}.${extension}`,
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    }
  }
  download(new Blob(zip(files), { type: 'application/zip' }), 'textures.zip');
}
