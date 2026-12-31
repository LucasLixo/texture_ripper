// Source bitmaps and the cache of extracted textures. None of this is part of the document.
import { textureSize } from '../core/model.js';
import { extractTexture } from '../core/warp.js';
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

  // Transparent texture of an empty layer; painting is added on top like on any other.
  const blankTexture = ({ id, size }) => {
    const key = `blank ${size.w}x${size.h}`;
    let entry = blanks.get(id);
    if (entry?.key !== key) {
      let pixels = null;
      entry = {
        key,
        canvas: createCanvas(size.w, size.h),
        // Only needed when the layer is distorted, and large: made on demand.
        get pixels() {
          pixels ??= new ImageData(size.w, size.h);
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
