// Document model: images -> selections -> outputs. Everything here is plain cloneable data.
import { bounds, clamp, naturalSize } from './geometry.js';
import { findSpot } from './pack.js';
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

export const allOutputs = (doc) =>
  doc.selections.flatMap((selection) => selection.outputs.map((output) => ({ selection, output })));

export const findOutput = (doc, id) => allOutputs(doc).find((item) => item.output.id === id);

// Grows or shrinks the output list. New outputs copy the shape of the first one.
export function setOutputCount(doc, selection, count) {
  const wanted = clamp(Math.round(count) || 0, 0, MAX_OUTPUTS);
  selection.outputs.length = Math.min(selection.outputs.length, wanted);
  const { atlas } = doc;
  while (selection.outputs.length < wanted) {
    const boxes = allOutputs(doc).map((item) => bounds(item.output.quad));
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
    selection.outputs.push({ id: newId(), quad });
  }
}

// A straight selection stays an axis aligned rectangle when it is edited.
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

export function removeImage(doc, imageId) {
  doc.images = doc.images.filter((image) => image.id !== imageId);
  doc.selections = doc.selections.filter((selection) => selection.imageId !== imageId);
}
