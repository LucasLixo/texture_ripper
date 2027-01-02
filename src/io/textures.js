// Source bitmaps and the cache of extracted textures. None of this is part of the document.
import { MAX_TEXTURE, textureSize } from '../core/model.js';
import { sizeOf } from '../core/quad.js';
import { extractTexture } from '../core/warp.js';
import { drawContent } from './content.js';
import { canvasFromPixels, createCanvas } from './decode.js';
import { createEffects } from './effects.js';
import { paintedTexture } from './paint.js';

export function createTextures(handlers) {
  const effects = createEffects(handlers);
  const sources = new Map();
  const cache = new Map();
  const blanks = new Map();

  const pixelsOf = (source) => {
    source.pixels ??= source.canvas
      .getContext('2d')
      .getImageData(0, 0, source.canvas.width, source.canvas.height);
    return source.pixels;
  };

  // Texture of a layer without a selection: transparent, or with its text or shape. Painting
  // is added on top like on any other.
  const blankTexture = ({ id, size, quad, content }) => {
    // Content is drawn at the size it is shown, so it stays sharp when the layer is resized.
    let { w, h } = size;
    if (content) {
      const shown = sizeOf(quad);
      w = Math.min(MAX_TEXTURE, Math.max(1, Math.round(shown.w)));
      h = Math.min(MAX_TEXTURE, Math.max(1, Math.round(shown.h)));
    }
    const key = JSON.stringify([w, h, content]);
    let entry = blanks.get(id);
    if (entry?.key !== key) {
      const canvas = createCanvas(w, h);
      if (content) drawContent(canvas, content);
      let pixels = null;
      entry = {
        key,
        canvas,
        // Only needed when the layer is distorted, and large: made on demand.
        get pixels() {
          pixels ??= content
            ? canvas.getContext('2d').getImageData(0, 0, w, h)
            : new ImageData(w, h);
          return pixels;
        },
      };
      blanks.set(id, entry);
    }
    return entry;
  };

  return {
    of({ selection, output }, options) {
      return selection ? this.get(selection, options) : blankTexture(output);
    },

    // What a layer shows: its texture, then painting, then filters.
    layer(item, doc, options) {
      const painted = paintedTexture(this.of(item, options), item.output);
      return effects.apply(painted, item.output, doc.shaders);
    },

    // Resolves when the shader filters of `items` are computed.
    prepare(items, doc) {
      const list = items.map((item) => ({
        base: paintedTexture(this.of(item), item.output),
        output: item.output,
      }));
      return effects.settle(list, doc.shaders);
    },
    // `original` is the loaded file, kept for saving projects.
    addSource: (imageId, canvas, original) => sources.set(imageId, { canvas, original }),
    originalOf: (imageId) => sources.get(imageId).original,
    sourceCanvas: (imageId) => sources.get(imageId).canvas,

    // What the input panel draws: the source, reduced to `limit` pixels on its longest side
    // when that is set. Extraction and color picking always read the full picture.
    previewCanvas(imageId, limit) {
      const source = sources.get(imageId);
      const { width, height } = source.canvas;
      const fit = limit / Math.max(width, height);
      if (!limit || fit >= 1) {
        source.preview = null;
        return source.canvas;
      }
      if (source.preview?.limit !== limit) {
        const canvas = createCanvas(
          Math.max(1, Math.round(width * fit)),
          Math.max(1, Math.round(height * fit)),
        );
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(source.canvas, 0, 0, canvas.width, canvas.height);
        source.preview = { limit, canvas };
      }
      return source.preview.canvas;
    },

    // With `stale`, a previous result is reused (cheap redraws while dragging).
    get(selection, { stale = false } = {}) {
      const hit = cache.get(selection.id);
      if (hit && stale && hit.imageId === selection.imageId) return hit;
      const { w, h } = textureSize(selection);
      const key = JSON.stringify([selection.imageId, selection.corners, selection.bends, w, h]);
      if (hit?.key === key) return hit;
      const source = pixelsOf(sources.get(selection.imageId));
      const pixels = extractTexture(source, selection.corners, selection.bends, w, h);
      const { imageId } = selection;
      const entry = { key, imageId, pixels, canvas: canvasFromPixels(pixels) };
      cache.set(selection.id, entry);
      return entry;
    },
  };
}
