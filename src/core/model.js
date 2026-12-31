// Document model: images -> selections -> outputs. Everything here is plain cloneable data.
import { bounds, clamp, naturalSize } from './geometry.js';
import { findSpot } from './pack.js';
import { fitRegion } from './uv.js';
import { rectQuad } from './quad.js';
import { isParallelogram } from './quad.js';
import { add, mul, sub } from './geometry.js';

export const MAX_OUTPUTS = 256;
export const MAX_TEXTURE = 4096;

// Ids live outside the undoable document: an id that was undone must never come back,
// because bitmaps and textures are cached by id.
let lastId = 0;
const newId = () => ++lastId;

export const createDocument = () => ({
  images: [],
  selections: [],
  // Empty layers to paint on. They belong to no selection.
  blank: [],
  // Custom WGSL filters and the UV regions of the atlas.
  shaders: [],
  regions: [],
  // While on, one region per layer is kept up to date (`region.auto` is the layer id).
  autoMap: false,
  // Ruler guide lines: { id, axis: 'x' | 'y', pos } in atlas pixels.
  guides: [],
  atlas: { width: 1024, height: 1024, padding: 0, transparent: true, background: '#e0e0e0' },
});

export const addImage = (doc, name, width, height) => {
  const image = { id: newId(), name, width, height };
  doc.images.push(image);
  return image;
};

export const textureSize = (selection) => {
  const size = selection.size ?? naturalSize(selection.corners);
  return {
    w: clamp(Math.round(size.w), 1, MAX_TEXTURE),
    h: clamp(Math.round(size.h), 1, MAX_TEXTURE),
  };
};

// Every layer of the atlas. `selection` is null for empty layers.
export const allOutputs = (doc) => [
  ...doc.selections.flatMap((selection) =>
    selection.outputs.map((output) => ({ selection, output })),
  ),
  ...doc.blank.map((output) => ({ selection: null, output })),
];

export const findOutput = (doc, id) => allOutputs(doc).find((item) => item.output.id === id);

// Grows or shrinks the output list. New outputs copy the shape of the first one.
export function setOutputCount(doc, selection, count) {
  const wanted = clamp(Math.round(count) || 0, 0, MAX_OUTPUTS);
  selection.outputs.length = Math.min(selection.outputs.length, wanted);
  const { atlas } = doc;
  while (selection.outputs.length < wanted) {
    // Empty layers are canvases, not items that take up room.
    const boxes = allOutputs(doc)
      .filter((item) => item.selection)
      .map((item) => bounds(item.output.quad));
    const model = selection.outputs[0]?.quad;
    let quad;
    if (model) {
      const box = bounds(model);
      const spot = findSpot(box, boxes, atlas, atlas.padding);
      quad = model.map((p) => ({ x: p.x - box.x + spot.x, y: p.y - box.y + spot.y }));
    } else {
      const { w, h } = textureSize(selection);
      const fit = Math.min(1, atlas.width / 2 / w, atlas.height / 2 / h);
      const size = { w: w * fit, h: h * fit };
      const spot = findSpot(size, boxes, atlas, atlas.padding);
      quad = rectQuad(spot.x, spot.y, size.w, size.h);
    }
    // New outputs go on top and look like the first one of the selection.
    const { blend = 'source-over', opacity = 1, filters = [] } = selection.outputs[0] ?? {};
    selection.outputs.push({
      id: newId(),
      quad,
      z: newId(),
      blend,
      opacity,
      hidden: false,
      filters: structuredClone(filters),
    });
  }
}

// A straight selection stays an axis aligned rectangle when it is edited.
// An empty, transparent layer covering the whole atlas.
export function addBlankLayer(doc) {
  const { width, height } = doc.atlas;
  const number = 1 + Math.max(0, ...doc.blank.map((layer) => layer.number));
  const layer = {
    id: newId(),
    number,
    size: { w: Math.min(width, MAX_TEXTURE), h: Math.min(height, MAX_TEXTURE) },
    quad: rectQuad(0, 0, width, height),
    z: newId(),
    blend: 'source-over',
    opacity: 1,
    hidden: false,
  };
  doc.blank.push(layer);
  return layer;
}

// A layer with a text or a shape, centered on the atlas.
export function addContentLayer(doc, content) {
  const layer = addBlankLayer(doc);
  const { width, height } = doc.atlas;
  const side = Math.min(width, height) / 2;
  const wide = content.type === 'text' || content.type === 'line';
  const w = Math.max(1, Math.round(wide ? width * 0.6 : side));
  const h = Math.max(1, Math.round(wide ? w / 4 : side));
  layer.quad = rectQuad(Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
  layer.size = { w: Math.min(w, MAX_TEXTURE), h: Math.min(h, MAX_TEXTURE) };
  layer.content = { color: '#000000', outline: 0, ...content };
  return layer;
}

// A layer showing a stored picture at `box` of the atlas.
export function addRasterLayer(doc, box, stamp) {
  const layer = addBlankLayer(doc);
  layer.quad = rectQuad(box.x, box.y, box.w, box.h);
  layer.size = { w: Math.min(box.w, MAX_TEXTURE), h: Math.min(box.h, MAX_TEXTURE) };
  layer.content = { type: 'image', stamp, color: '#000000', outline: 0 };
  return layer;
}

// Replaces two layers by their merged picture, which takes the place, name and blend mode of
// the lower one. Regions linked to either now follow the result.
export function mergedLayer(doc, lowerId, upperId, box, stamp, name) {
  const { output: lower } = findOutput(doc, lowerId);
  const { z, blend } = lower;
  const merged = addRasterLayer(doc, box, stamp);
  Object.assign(merged, { z, blend, name });
  removeLayers(doc, new Set([lowerId, upperId]));
  for (const region of doc.regions) {
    for (const [field, id] of Object.entries(region.links ?? {})) {
      if (id === lowerId || id === upperId) region.links[field] = merged.id;
    }
  }
  return merged;
}

const FIELDS = ['x', 'y', 'w', 'h'];

// The layers that automatic mapping covers: the visible ones that show something.
export const mappable = (doc) =>
  allOutputs(doc)
    .filter(
      ({ selection, output }) =>
        !output.hidden && (selection || output.content || output.strokes?.length),
    )
    .sort((a, b) => a.output.z - b.output.z);

// Turns automatic mapping on. Regions already linked to a whole layer are taken over, so that
// mapping again replaces them instead of adding more.
export function startAutoMap(doc) {
  doc.autoMap = true;
  const taken = new Set(doc.regions.map((region) => region.auto));
  doc.regions = doc.regions.filter((region) => {
    const id = region.links?.x;
    const whole = id !== undefined && FIELDS.every((field) => region.links[field] === id);
    if (region.auto !== undefined || !whole) return true;
    if (taken.has(id)) return false;
    taken.add(id);
    region.auto = id;
    return true;
  });
}

// One region per layer, linked on every field and named like the layer.
export function syncAutoMap(doc, nameOf) {
  if (!doc.autoMap) return;
  const items = mappable(doc);
  const wanted = new Set(items.map((item) => item.output.id));
  doc.regions = doc.regions.filter(
    (region) => region.auto === undefined || wanted.has(region.auto),
  );
  for (const item of items) {
    const { id, quad } = item.output;
    let region = doc.regions.find((r) => r.auto === id);
    if (!region) {
      region = addRegion(doc, bounds(quad));
      region.auto = id;
    }
    region.links = Object.fromEntries(FIELDS.map((field) => [field, id]));
    region.name = uniqueName(doc, nameOf(doc, item), region.id);
  }
}

// Copies layers on top, painting included. A copy of an output counts as one more output of
// its selection, so the output count always matches the layers. Returns the new ids.
export function duplicateLayers(doc, ids) {
  const copies = [];
  const chosen = allOutputs(doc)
    .filter((item) => ids.has(item.output.id))
    .sort((a, b) => a.output.z - b.output.z);
  for (const { selection, output } of chosen) {
    const list = selection ? selection.outputs : doc.blank;
    if (selection && list.length >= MAX_OUTPUTS) continue;
    const copy = { ...structuredClone(output), id: newId(), z: newId() };
    if (selection) copy.quad = copy.quad.map((p) => ({ x: p.x + 16, y: p.y + 16 }));
    else copy.number = 1 + Math.max(0, ...doc.blank.map((layer) => layer.number));
    list.push(copy);
    copies.push(copy.id);
  }
  return copies;
}

export function removeLayers(doc, ids) {
  for (const selection of doc.selections) {
    selection.outputs = selection.outputs.filter((output) => !ids.has(output.id));
  }
  doc.blank = doc.blank.filter((layer) => !ids.has(layer.id));
}

export function addSelection(doc, imageId, corners, straight = false) {
  const selection = {
    id: newId(),
    imageId,
    corners,
    straight,
    bends: corners.map(() => ({ x: 0, y: 0 })),
    size: null,
    outputs: [],
  };
  selection.fitted = textureSize(selection);
  doc.selections.push(selection);
  setOutputCount(doc, selection, 1);
  return selection;
}

// Empty layers that cover the whole atlas keep covering it when it is resized. Their strokes
// are rescaled so that the painting stays where it was.
export function setAtlasSize(doc, key, value) {
  const { width, height } = doc.atlas;
  const full = JSON.stringify(rectQuad(0, 0, width, height));
  doc.atlas[key] = value;
  const { atlas } = doc;
  const [kx, ky] = [width / atlas.width, height / atlas.height];
  for (const layer of doc.blank) {
    if (JSON.stringify(layer.quad) !== full) continue;
    layer.quad = rectQuad(0, 0, atlas.width, atlas.height);
    layer.size = { w: Math.min(atlas.width, MAX_TEXTURE), h: Math.min(atlas.height, MAX_TEXTURE) };
    if (!layer.strokes) continue;
    layer.strokes = layer.strokes.map((stroke) => ({
      ...stroke,
      ...(stroke.clone && {
        clone: {
          stamp: stroke.clone.stamp,
          u: stroke.clone.u * kx,
          v: stroke.clone.v * ky,
          w: stroke.clone.w * kx,
          h: stroke.clone.h * ky,
        },
      }),
      ru: stroke.ru * kx,
      rv: stroke.rv * ky,
      points: stroke.points.map((p) => ({ u: p.u * kx, v: p.v * ky })),
    }));
  }
}

export function addFilter(doc, ids, filter) {
  for (const { output } of allOutputs(doc)) {
    if (!ids.has(output.id)) continue;
    output.filters = [...(output.filters ?? []), { id: newId(), ...filter }];
  }
}

export function addShader(doc, name, code) {
  const shader = { id: newId(), name, code };
  doc.shaders.push(shader);
  return shader;
}

export function removeShader(doc, shaderId) {
  doc.shaders = doc.shaders.filter((shader) => shader.id !== shaderId);
  for (const { output } of allOutputs(doc)) {
    output.filters = output.filters?.filter((filter) => filter.shader !== shaderId);
  }
}

// Region names are unique, because most metadata formats use them as keys.
export function uniqueName(doc, wanted, ownId) {
  const taken = new Set(doc.regions.filter((r) => r.id !== ownId).map((r) => r.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
  return name;
}

export function addRegion(doc, rect, name = `region_${doc.regions.length + 1}`) {
  const region = { id: newId(), name: uniqueName(doc, name), ...fitRegion(rect, doc.atlas) };
  doc.regions.push(region);
  return region;
}

export function addGuide(doc, axis, pos) {
  const guide = { id: newId(), axis, pos };
  doc.guides.push(guide);
  return guide;
}

// Swaps the picture of an image, keeping its selections. The image gets a new id, so that
// undo brings the old picture back. Selections scale with the picture size.
export function replaceImage(doc, imageId, name, width, height) {
  const index = doc.images.findIndex((image) => image.id === imageId);
  const old = doc.images[index];
  const image = { id: newId(), name, width, height };
  doc.images[index] = image;
  for (const selection of doc.selections) {
    if (selection.imageId !== imageId) continue;
    selection.imageId = image.id;
    scaleSelection(selection, width / old.width, height / old.height);
  }
  return image;
}

export function scaleSelection(selection, kx, ky) {
  const scaled = (p) => ({ x: p.x * kx, y: p.y * ky });
  selection.corners = selection.corners.map(scaled);
  selection.bends = selection.bends.map(scaled);
  selection.fitted = textureSize(selection);
}

// Takes in a saved document: missing parts get defaults and every id is moved above the ones
// of this session, so that caches and undo history never mix two projects.
export function adoptDocument(saved) {
  const empty = createDocument();
  const doc = { ...empty, ...saved, atlas: { ...empty.atlas, ...saved.atlas } };
  const base = lastId;
  let top = 0;
  const moved = (id) => {
    top = Math.max(top, Math.ceil(id));
    return id + base;
  };
  for (const list of [doc.images, doc.shaders, doc.regions, doc.guides, doc.selections]) {
    for (const item of list) item.id = moved(item.id);
  }
  for (const selection of doc.selections) selection.imageId = moved(selection.imageId);
  for (const { output } of allOutputs(doc)) {
    output.id = moved(output.id);
    output.z = moved(output.z);
    for (const filter of output.filters ?? []) {
      filter.id = moved(filter.id);
      if (filter.shader !== undefined) filter.shader = moved(filter.shader);
    }
  }
  for (const region of doc.regions) {
    for (const [field, id] of Object.entries(region.links ?? {})) region.links[field] = moved(id);
    if (region.auto !== undefined) region.auto = moved(region.auto);
  }
  lastId = base + top;
  return { doc, idOf: (savedId) => savedId + base };
}

// An output that shows its selection with the right proportions keeps doing so when the
// selection changes shape, at the same scale and place. Stretched or distorted ones are kept.
function followShape(quad, old, size) {
  const [origin, across, , down] = quad;
  const ex = sub(across, origin);
  const ey = sub(down, origin);
  const width = Math.hypot(ex.x, ex.y);
  const height = Math.hypot(ey.x, ey.y);
  const scale = width / old.w;
  const square = Math.abs(ex.x * ey.x + ex.y * ey.y) <= 0.01 * width * height;
  if (!square || !isParallelogram(quad)) return quad;
  if (Math.abs(height - scale * old.h) > Math.max(1, height * 0.01)) return quad;
  const x = mul(ex, (size.w * scale) / width);
  const y = mul(ey, (size.h * scale) / height);
  return [origin, add(origin, x), add(add(origin, x), y), add(origin, y)];
}

export function syncOutputs(doc) {
  for (const selection of doc.selections) {
    const size = textureSize(selection);
    const old = selection.fitted;
    selection.fitted = size;
    if (!old || (old.w === size.w && old.h === size.h)) continue;
    // A locked output keeps its size and distortion.
    for (const output of selection.outputs) {
      if (!output.locked) output.quad = followShape(output.quad, old, size);
    }
  }
}

// A region field linked to a layer takes the value of its bounding box. `links` holds one
// layer id per field: { x, y, w, h }, each optional.
export function syncRegions(doc) {
  const boxes = new Map(allOutputs(doc).map(({ output }) => [output.id, bounds(output.quad)]));
  for (const region of doc.regions) {
    if (!region.links) continue;
    for (const [field, id] of Object.entries(region.links)) {
      const box = boxes.get(id);
      // The link goes away with its layer; the value stays.
      if (box) region[field] = Math.round(box[field]);
      else delete region.links[field];
    }
  }
}

// Keeps everything that follows something else up to date.
export function syncDocument(doc, nameOf) {
  syncOutputs(doc);
  syncAutoMap(doc, nameOf);
  syncRegions(doc);
}

export function removeImage(doc, imageId) {
  doc.images = doc.images.filter((image) => image.id !== imageId);
  doc.selections = doc.selections.filter((selection) => selection.imageId !== imageId);
}
