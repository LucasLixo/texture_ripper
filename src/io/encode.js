// Encodes a canvas into the chosen output format.
import UTIF from 'utif2';
import { encodeBmp } from './bmp.js';
import { createCanvas } from './decode.js';

export const FORMATS = {
  png: { label: 'PNG', mime: 'image/png', extension: 'png', alpha: true },
  jpeg: { label: 'JPEG', mime: 'image/jpeg', extension: 'jpg', alpha: false, lossy: true },
  webp: { label: 'WebP', mime: 'image/webp', extension: 'webp', alpha: true, lossy: true },
  tiff: { label: 'TIFF', mime: 'image/tiff', extension: 'tif', alpha: true },
  bmp: { label: 'BMP', mime: 'image/bmp', extension: 'bmp', alpha: false },
};

const toBlob = (canvas, mime, quality) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('errorTooLarge'));
        // Browsers silently fall back to PNG for types they cannot write.
        else if (blob.type !== mime) reject(new Error('errorFormat'));
        else resolve(blob);
      },
      mime,
      quality,
    );
  });

// Formats without transparency are painted over `background`. `quality` goes from 1 to 100.
export async function encode(canvas, format, { quality, background }) {
  const { mime, alpha } = FORMATS[format];
  let source = canvas;
  if (!alpha) {
    source = createCanvas(canvas.width, canvas.height);
    const context = source.getContext('2d');
    context.fillStyle = background;
    context.fillRect(0, 0, source.width, source.height);
    context.drawImage(canvas, 0, 0);
  }
  if (format !== 'tiff' && format !== 'bmp') return toBlob(source, mime, quality / 100);
  const pixels = source.getContext('2d').getImageData(0, 0, source.width, source.height);
  const bytes =
    format === 'bmp'
      ? encodeBmp(pixels)
      : UTIF.encodeImage(pixels.data, pixels.width, pixels.height);
  return new Blob([bytes], { type: mime });
}
