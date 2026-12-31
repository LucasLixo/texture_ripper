// UV regions: named rectangles of the atlas, and their metadata in common formats.
// Regions are in atlas pixels with the origin at the top left corner.

const round = (n) => Math.round(n * 1e6) / 1e6;

const xmlEscape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const xmlUnescape = (text) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

// Keeps a region inside the atlas, in whole pixels.
export function fitRegion({ x, y, w, h }, atlas) {
  const left = Math.min(atlas.width - 1, Math.max(0, Math.round(x)));
  const top = Math.min(atlas.height - 1, Math.max(0, Math.round(y)));
  return {
    x: left,
    y: top,
    w: Math.min(atlas.width - left, Math.max(1, Math.round(w))),
    h: Math.min(atlas.height - top, Math.max(1, Math.round(h))),
  };
}

// The part of a region inside the atlas, or null. Linked regions may reach outside it.
export function clipRegion({ x, y, w, h }, atlas) {
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const width = Math.min(atlas.width, x + w) - left;
  const height = Math.min(atlas.height, y + h) - top;
  return width >= 1 && height >= 1 ? { x: left, y: top, w: width, h: height } : null;
}

const uvOf = ({ x, y, w, h }, atlas) => ({
  u0: round(x / atlas.width),
  v0: round(y / atlas.height),
  u1: round((x + w) / atlas.width),
  v1: round((y + h) / atlas.height),
});

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const frame = ({ x, y, w, h }) => ({
  frame: { x, y, w, h },
  rotated: false,
  trimmed: false,
  spriteSourceSize: { x: 0, y: 0, w, h },
  sourceSize: { w, h },
});

const cssName = (name) => name.replace(/[^\w-]/g, '-');
const csvCell = (text) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

// Each writer receives (regions, atlas, imageName).
export const UV_FORMATS = {
  json: {
    label: 'JSON (UV)',
    file: 'atlas_uv.json',
    write: (regions, atlas, image) =>
      json({
        image,
        size: { w: atlas.width, h: atlas.height },
        // "uv" starts at the top left, "uvGl" at the bottom left (OpenGL, Blender).
        regions: regions.map(({ name, x, y, w, h }) => {
          const uv = uvOf({ x, y, w, h }, atlas);
          return {
            name,
            x,
            y,
            w,
            h,
            uv,
            uvGl: { u0: uv.u0, v0: round(1 - uv.v1), u1: uv.u1, v1: round(1 - uv.v0) },
          };
        }),
      }),
  },
  hash: {
    label: 'TexturePacker (JSON)',
    file: 'atlas.json',
    write: (regions, atlas, image) =>
      json({
        frames: Object.fromEntries(regions.map((r) => [r.name, frame(r)])),
        meta: { image, size: { w: atlas.width, h: atlas.height }, scale: '1' },
      }),
  },
  xml: {
    label: 'Sparrow / Starling (XML)',
    file: 'atlas.xml',
    write: (regions, atlas, image) =>
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<TextureAtlas imagePath="${xmlEscape(image)}">`,
        ...regions.map(
          (r) =>
            `  <SubTexture name="${xmlEscape(r.name)}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`,
        ),
        '</TextureAtlas>',
        '',
      ].join('\n'),
  },
  libgdx: {
    label: 'libGDX (.atlas)',
    file: 'texture.atlas',
    write: (regions, atlas, image) =>
      [
        image,
        `size: ${atlas.width},${atlas.height}`,
        'format: RGBA8888',
        'filter: Linear,Linear',
        'repeat: none',
        ...regions.flatMap((r) => [
          r.name,
          '  rotate: false',
          `  xy: ${r.x}, ${r.y}`,
          `  size: ${r.w}, ${r.h}`,
          `  orig: ${r.w}, ${r.h}`,
          '  offset: 0, 0',
          '  index: -1',
        ]),
        '',
      ].join('\n'),
  },
  csv: {
    label: 'CSV',
    file: 'atlas.csv',
    write: (regions, atlas) =>
      [
        'name,x,y,width,height,u0,v0,u1,v1',
        ...regions.map((r) => {
          const { u0, v0, u1, v1 } = uvOf(r, atlas);
          return [csvCell(r.name), r.x, r.y, r.w, r.h, u0, v0, u1, v1].join(',');
        }),
        '',
      ].join('\n'),
  },
  css: {
    label: 'CSS sprites',
    file: 'atlas.css',
    write: (regions, atlas, image) =>
      regions
        .map(
          (r) =>
            `.sprite-${cssName(r.name)} {\n  width: ${r.w}px;\n  height: ${r.h}px;\n` +
            `  background: url('${image}') -${r.x}px -${r.y}px;\n}\n`,
        )
        .join('\n'),
  },
};

function csvRows(text) {
  const rows = [[]];
  const cells = /("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/g;
  for (const [, raw, end] of text.trimEnd().matchAll(cells)) {
    rows.at(-1).push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    if (end === '') break;
    if (end !== ',') rows.push([]);
  }
  return rows;
}

// Reads the JSON, XML and CSV formats written above. Returns [{ name, x, y, w, h }].
export function readRegions(text) {
  const source = text.trim();
  let found = [];
  if (source.startsWith('{')) {
    const data = JSON.parse(source);
    if (Array.isArray(data.regions)) found = data.regions;
    else if (Array.isArray(data.frames)) {
      found = data.frames.map((f) => ({ name: f.filename, ...f.frame }));
    } else if (data.frames) {
      found = Object.entries(data.frames).map(([name, f]) => ({ name, ...f.frame }));
    }
  } else if (source.startsWith('<')) {
    found = [...source.matchAll(/<SubTexture\b([^>]*)\/?>/g)].map(([, attributes]) => {
      const values = Object.fromEntries(
        [...attributes.matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, xmlUnescape(v)]),
      );
      return {
        name: values.name,
        x: Number(values.x),
        y: Number(values.y),
        w: Number(values.width),
        h: Number(values.height),
      };
    });
  } else {
    const [head, ...rows] = csvRows(source);
    const column = (row, name) => row[head.indexOf(name)];
    found = rows.map((row) => ({
      name: column(row, 'name'),
      x: Number(column(row, 'x') ?? NaN),
      y: Number(column(row, 'y') ?? NaN),
      w: Number(column(row, 'width') ?? NaN),
      h: Number(column(row, 'height') ?? NaN),
    }));
  }
  const valid = found.filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite));
  if (!valid.length) throw new Error('errorRegions');
  return valid.map(({ name, x, y, w, h }, i) => ({ name: String(name ?? i + 1), x, y, w, h }));
}
