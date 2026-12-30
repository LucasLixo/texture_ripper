// Source bitmaps and the cache of extracted textures. None of this is part of the document.
import { textureSize } from '../core/model.js';
import { extractTexture } from '../core/warp.js';
import { canvasFromPixels } from './decode.js';

export function createTextures() {
  const sources = new Map();
  const cache = new Map();

  const pixelsOf = (source) => {
    source.pixels ??= source.canvas
      .getContext('2d')
      .getImageData(0, 0, source.canvas.width, source.canvas.height);
    return source.pixels;
  };

  return {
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
