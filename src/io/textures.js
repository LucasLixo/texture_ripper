// Source bitmaps and the cache of extracted textures. None of this is part of the document.
import { textureSize } from '../core/model.js';
import { extractTexture } from '../core/warp.js';
import { canvasFromPixels, createCanvas } from './decode.js';

export function createTextures() {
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
    addSource: (imageId, canvas) => sources.set(imageId, { canvas }),
    sourceCanvas: (imageId) => sources.get(imageId).canvas,

    // With `stale`, a previous result is reused (cheap redraws while dragging).
    get(selection, { stale = false } = {}) {
      const hit = cache.get(selection.id);
      if (hit && stale) return hit;
      const { w, h } = textureSize(selection);
      const key = JSON.stringify([selection.corners, selection.bends, w, h]);
      if (hit?.key === key) return hit;
      const source = pixelsOf(sources.get(selection.imageId));
      const pixels = extractTexture(source, selection.corners, selection.bends, w, h);
      const entry = { key, pixels, canvas: canvasFromPixels(pixels) };
      cache.set(selection.id, entry);
      return entry;
    },
  };
}
