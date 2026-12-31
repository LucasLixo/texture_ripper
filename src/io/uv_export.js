// Writes a ZIP with one picture and one metadata file for each group of UV regions.
import { UV_FORMATS } from '../core/uv.js';
import { fileName, layoutFile } from '../core/uv_files.js';
import { createCanvas } from './decode.js';
import { FORMATS, encode } from './encode.js';
import { renderAtlas } from './render.js';
import { zip } from './zip.js';

// `groups` is a Map from file name to regions. `options` has format, quality, background and
// uvFormat. Returns a Blob, or null when no group has anything inside the atlas.
export async function exportFiles(doc, textures, groups, options) {
  const atlas = renderAtlas(doc, textures);
  const { extension } = FORMATS[options.format];
  const metadata = UV_FORMATS[options.uvFormat];
  const suffix = metadata.file.slice(metadata.file.lastIndexOf('.'));
  const files = [];
  for (const [group, regions] of groups) {
    // Opened projects may carry any text here; it becomes a path inside the archive.
    const name = fileName(group) || `file_${files.length / 2 + 1}`;
    const layout = layoutFile(regions, doc.atlas);
    if (!layout) continue;
    const canvas = createCanvas(layout.width, layout.height);
    const context = canvas.getContext('2d');
    for (const { from, x, y, w, h } of layout.regions) {
      context.drawImage(atlas, from.x, from.y, from.w, from.h, x, y, w, h);
    }
    const picture = `${name}.${extension}`;
    const blob = await encode(canvas, options.format, options);
    const text = metadata.write(layout.regions, layout, picture);
    files.push(
      { name: picture, bytes: new Uint8Array(await blob.arrayBuffer()) },
      { name: `${name}${suffix}`, bytes: new TextEncoder().encode(text) },
    );
  }
  return files.length ? new Blob(zip(files), { type: 'application/zip' }) : null;
}
