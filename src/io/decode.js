// Turns an image file into an upright canvas.
import libheif from 'libheif-js/wasm-bundle';
import UTIF from 'utif2';
import { developDng, findPreview, findRaw } from '../core/dng.js';
import { sniff } from './sniff.js';

const MAX_SIDE = 8192;

export function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// "#rrggbb" of one pixel, or null outside the canvas and where it is fully transparent.
export function pixelColor(canvas, x, y) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return null;
  const one = createCanvas(1, 1).getContext('2d');
  one.drawImage(canvas, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
  const [r, g, b, a] = one.getImageData(0, 0, 1, 1).data;
  if (!a) return null;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function canvasFromPixels({ data, width, height }) {
  const canvas = createCanvas(width, height);
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  return canvas;
}

function canvasFromSource(source, width, height) {
  const fit = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = createCanvas(Math.round(width * fit), Math.round(height * fit));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function decodeNative(blob) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const canvas = canvasFromSource(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return canvas;
}

// libheif applies the rotation and mirror boxes of the container by itself.
async function decodeHeic(bytes) {
  const [image] = new libheif.HeifDecoder().decode(bytes);
  if (!image) throw new Error('errorHeic');
  const pixels = new ImageData(image.get_width(), image.get_height());
  await new Promise((resolve, reject) => {
    image.display(pixels, (result) => (result ? resolve() : reject(new Error('errorHeic'))));
  });
  image.free?.();
  return canvasFromSource(canvasFromPixels(pixels), pixels.width, pixels.height);
}

// TIFF orientation tag (274) values 2..8 as canvas transforms for a w x h source.
const ORIENT = {
  2: (w) => [-1, 0, 0, 1, w, 0],
  3: (w, h) => [-1, 0, 0, -1, w, h],
  4: (w, h) => [1, 0, 0, -1, 0, h],
  5: () => [0, 1, 1, 0, 0, 0],
  6: (w, h) => [0, 1, -1, 0, h, 0],
  7: (w, h) => [0, -1, -1, 0, h, w],
  8: (w) => [0, -1, 1, 0, 0, w],
};

// A canvas with the given TIFF orientation applied, fitted to the size limit.
function oriented(source, width, height, orientation) {
  if (!ORIENT[orientation]) return canvasFromSource(source, width, height);
  const swap = orientation >= 5;
  const canvas = createCanvas(swap ? height : width, swap ? width : height);
  const context = canvas.getContext('2d');
  context.setTransform(...ORIENT[orientation](width, height));
  context.drawImage(source, 0, 0);
  return canvasFromSource(canvas, canvas.width, canvas.height);
}

function decodeTiff(bytes) {
  const pages = UTIF.decode(bytes);
  const [page] = pages;
  // DNG files are TIFF files whose first directory is often only a thumbnail.
  if (page.t50706) return decodeDng(bytes, pages);
  UTIF.decodeImage(bytes, page);
  const rgba = new Uint8ClampedArray(UTIF.toRGBA8(page));
  const { width, height } = page;
  const flat = canvasFromPixels({ data: rgba, width, height });
  return oriented(flat, width, height, page.t274?.[0] ?? 1);
}

// The camera raw data, developed here; the embedded JPEG preview for the kinds of DNG that
// are not supported.
async function decodeDng(bytes, pages) {
  const orientation = pages[0].t274?.[0] ?? 1;
  const raw = findRaw(pages);
  if (raw) {
    UTIF.decodeImage(bytes, raw);
    const { buffer, byteOffset, length } = raw.data;
    const view = new DataView(buffer, byteOffset, length);
    // Uncompressed samples keep the byte order of the file.
    const little = raw.t259?.[0] === 7 || raw.isLE !== false;
    const samples = new Uint16Array(length / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = view.getUint16(i * 2, little);
    const pixels = developDng(raw, pages[0], samples);
    return oriented(canvasFromPixels(pixels), pixels.width, pixels.height, orientation);
  }
  const preview = findPreview(pages);
  if (!preview) throw new Error('errorDecode');
  const jpeg = bytes.subarray(preview.t273[0], preview.t273[0] + preview.t279[0]);
  const canvas = await decodeNative(new Blob([jpeg], { type: 'image/jpeg' }));
  // A preview with its own EXIF data has already been rotated by the browser.
  const exif = new TextDecoder('latin1').decode(jpeg.subarray(0, 64)).includes('Exif');
  return exif ? canvas : oriented(canvas, canvas.width, canvas.height, orientation);
}

// SVG has to go through an <img> element. Files without a size fall back to the viewBox.
async function decodeSvg(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const root = new DOMParser().parseFromString(
      new TextDecoder().decode(bytes),
      'image/svg+xml',
    ).documentElement;
    const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    const width = image.naturalWidth || box[2] || 1024;
    const height = image.naturalHeight || box[3] || 1024;
    return canvasFromSource(image, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decodeFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniff(bytes);
  if (!type) throw new Error('errorType');
  if (type === 'svg') return decodeSvg(bytes);
  if (type === 'tiff') return decodeTiff(bytes);
  const blob = new Blob([bytes], { type: `image/${type}` });
  if (type === 'heic') return decodeNative(blob).catch(() => decodeHeic(bytes));
  return decodeNative(blob);
}
