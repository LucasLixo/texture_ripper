// Document model: images -> selections -> outputs. Everything here is plain cloneable data.
import { bounds, clamp, naturalSize } from './geometry.js';
import { findSpot } from './pack.js';
import { fitRegion } from './uv.js';
import { rectQuad } from './quad.js';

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

export function removeImage(doc, imageId) {
  doc.images = doc.images.filter((image) => image.id !== imageId);
  doc.selections = doc.selections.filter((selection) => selection.imageId !== imageId);
}
