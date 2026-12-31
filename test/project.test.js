import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
  addGuide,
  addImage,
  addSelection,
  addShader,
  addBlankLayer,
  adoptDocument,
  createDocument,
  replaceImage,
  startAutoMap,
  syncDocument,
  addRegion,
  removeLayers,
  syncRegions,
  setOutputCount,
  syncOutputs,
} from '../src/core/model.js';
import { rectQuad } from '../src/core/quad.js';
import { clipRegion } from '../src/core/uv.js';
import { packTight } from '../src/core/pack.js';
import { snapBox } from '../src/core/snap.js';
import { fileGroups, fileName, layoutFile } from '../src/core/uv_files.js';
import { unzip, zip } from '../src/io/zip.js';

test('replacing an image keeps its selections, scaled to the new size', () => {
  const doc = createDocument();
  const old = addImage(doc, 'a.png', 100, 50);
  const selection = addSelection(doc, old.id, rectQuad(10, 10, 20, 20));
  selection.bends[0] = { x: 2, y: 4 };
  const image = replaceImage(doc, old.id, 'b.png', 200, 200);
  assert.notEqual(image.id, old.id);
  assert.equal(selection.imageId, image.id);
  assert.deepEqual(selection.corners[2], { x: 60, y: 120 });
  assert.deepEqual(selection.bends[0], { x: 4, y: 16 });
  assert.equal(doc.images.length, 1);
});

test('an opened project gets new ids, keeps its links and stays below new layers', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 10, 10);
  const selection = addSelection(doc, image.id, rectQuad(0, 0, 4, 4));
  const shader = addShader(doc, 's', 'code');
  selection.outputs[0].filters = [{ id: 1, type: 'shader', shader: shader.id, value: 1 }];
  const saved = JSON.parse(JSON.stringify(doc));
  const { doc: opened, idOf } = adoptDocument(saved);
  assert.equal(opened.images[0].id, idOf(image.id));
  assert.ok(opened.images[0].id > shader.id);
  assert.equal(opened.selections[0].imageId, opened.images[0].id);
  const [output] = opened.selections[0].outputs;
  assert.equal(output.filters[0].shader, opened.shaders[0].id);
  assert.ok(addBlankLayer(opened).z > output.z);
});

test('documents saved without newer parts still open', () => {
  const { doc } = adoptDocument({ images: [], selections: [] });
  assert.deepEqual([doc.guides, doc.regions, doc.atlas.width], [[], [], 1024]);
});

test('guides snap a box on their own axis only', () => {
  const doc = createDocument();
  const { pos } = addGuide(doc, 'x', 100);
  const guide = { x: pos, w: 0, y: NaN, h: 0 };
  const snap = snapBox({ x: 97, y: 50, w: 10, h: 10 }, [guide], 5);
  assert.deepEqual([snap.dx, snap.dy], [-2, 0]); // its center is the closest
});

test('ZIP entries read back, stored or deflated', async () => {
  const text = new TextEncoder().encode('hello '.repeat(100));
  const stored = new Uint8Array(
    await new Blob(zip([{ name: 'a.txt', bytes: text }])).arrayBuffer(),
  );
  assert.deepEqual((await unzip(stored)).get('a.txt'), text);

  // The same archive with its entry compressed, as other tools write it.
  const packed = deflateRawSync(text);
  const header = stored.slice(0, 35);
  const central = stored.slice(35 + text.length, -22);
  const end = stored.slice(-22);
  for (const [bytes, method, size] of [
    [header, 8, 18],
    [central, 10, 20],
  ]) {
    const view = new DataView(bytes.buffer);
    view.setUint16(method, 8, true);
    view.setUint32(size, packed.length, true);
  }
  new DataView(end.buffer).setUint32(16, header.length + packed.length, true);
  const deflated = Buffer.concat([header, packed, central, end]);
  assert.deepEqual((await unzip(new Uint8Array(deflated))).get('a.txt'), text);
  await assert.rejects(unzip(new Uint8Array(40)), /errorProject/);
});

test('outputs follow the shape of their selection unless they were stretched', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 100, 100);
  const selection = addSelection(doc, image.id, rectQuad(0, 0, 20, 20));
  setOutputCount(doc, selection, 2);
  const [follows, stretched] = selection.outputs;
  follows.quad = rectQuad(5, 5, 40, 40);
  stretched.quad = rectQuad(50, 5, 40, 10);
  selection.corners = rectQuad(0, 0, 40, 10);
  syncOutputs(doc);
  assert.deepEqual(follows.quad, rectQuad(5, 5, 80, 20));
  assert.deepEqual(stretched.quad, rectQuad(50, 5, 40, 10));
});

test('region fields follow their linked layers, one by one', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 100, 100);
  const a = addSelection(doc, image.id, rectQuad(0, 0, 20, 30)).outputs[0];
  const b = addSelection(doc, image.id, rectQuad(0, 0, 50, 60)).outputs[0];
  a.quad = rectQuad(100, 200, 20, 30);
  b.quad = rectQuad(300, 400, 50, 60);
  const region = addRegion(doc, { x: 1, y: 2, w: 3, h: 4 });
  region.links = { w: a.id, y: b.id };
  syncRegions(doc);
  assert.deepEqual([region.x, region.y, region.w, region.h], [1, 400, 20, 4]);
  removeLayers(doc, new Set([b.id]));
  syncRegions(doc);
  assert.deepEqual([region.y, region.links], [400, { w: a.id }]);
});

test('packing without scaling grows the atlas around the boxes', () => {
  const sizes = [
    { w: 100, h: 50 },
    { w: 100, h: 50 },
    { w: 40, h: 40 },
  ];
  const { width, height, spots } = packTight(sizes, 2);
  assert.deepEqual(
    spots.map((s) => [s.w, s.h]),
    sizes.map((s) => [s.w, s.h]),
  );
  assert.ok(width < 210 && height < 160, `${width}x${height}`);
  assert.ok(spots.every((s) => s.x + s.w + 2 <= width && s.y + s.h + 2 <= height));
  assert.equal(packTight([{ w: 9000, h: 1 }], 0), null);
});

test('a single link leaves the other fields alone, even outside the atlas', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 100, 100);
  const output = addSelection(doc, image.id, rectQuad(0, 0, 50, 50)).outputs[0];
  const region = addRegion(doc, { x: 0, y: 0, w: 100, h: 10 });
  region.links = { x: output.id };
  output.quad = rectQuad(1000, 0, 50, 50);
  syncRegions(doc);
  assert.deepEqual([region.x, region.w], [1000, 100]);
  assert.deepEqual(clipRegion(region, doc.atlas), { x: 1000, y: 0, w: 24, h: 10 });
  assert.equal(clipRegion({ x: -20, y: 0, w: 10, h: 10 }, doc.atlas), null);
  output.quad = rectQuad(0, 0, 50, 50);
  syncRegions(doc);
  assert.deepEqual([region.x, region.w], [0, 100]);
});

test('automatic mapping follows the layers and never doubles a region', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 100, 100);
  const output = addSelection(doc, image.id, rectQuad(0, 0, 20, 30)).outputs[0];
  const manual = addRegion(doc, { x: 1, y: 1, w: 5, h: 5 }, 'mine');
  const nameOf = (_, item) => item.output.name ?? 'layer';
  startAutoMap(doc);
  syncDocument(doc, nameOf);
  startAutoMap(doc);
  syncDocument(doc, nameOf);
  assert.deepEqual(
    doc.regions.map((r) => r.name),
    ['mine', 'layer'],
  );
  output.name = 'door';
  output.quad = rectQuad(10, 10, 40, 40);
  const extra = addBlankLayer(doc);
  extra.content = { type: 'rect' };
  syncDocument(doc, nameOf);
  assert.deepEqual(
    doc.regions.map((r) => [r.name, r.x, r.w]),
    [
      ['mine', 1, 5],
      ['door', 10, 40],
      ['layer', 0, 1024],
    ],
  );
  removeLayers(doc, new Set([output.id, extra.id]));
  syncDocument(doc, nameOf);
  assert.deepEqual(doc.regions, [manual]);
});

test('a locked output is not reshaped by its selection', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 100, 100);
  const selection = addSelection(doc, image.id, rectQuad(0, 0, 20, 20));
  const [output] = selection.outputs;
  output.locked = true;
  const before = structuredClone(output.quad);
  selection.corners = rectQuad(0, 0, 40, 10);
  syncOutputs(doc);
  assert.deepEqual(output.quad, before);
  output.locked = false;
  syncOutputs(doc);
  assert.deepEqual(output.quad, before, 'unlocking later does not reshape it either');
});

test('regions split into files are cropped on their own with new coordinates', () => {
  const atlas = { width: 100, height: 100 };
  const regions = [
    { name: 'a', x: 0, y: 0, w: 20, h: 10, file: 'box' },
    { name: 'b', x: 80, y: 80, w: 40, h: 10, file: 'box' },
    { name: 'c', x: 50, y: 0, w: 5, h: 5 },
  ];
  const groups = fileGroups(regions);
  assert.deepEqual([...groups.keys()], ['box']);
  const layout = layoutFile(groups.get('box'), atlas);
  assert.deepEqual([layout.width, layout.height], [100, 90]);
  assert.deepEqual(layout.regions[1].from, { x: 80, y: 80, w: 20, h: 10 });
  assert.deepEqual([layout.regions[1].x, layout.regions[1].y], [80, 80]);
  const alone = layoutFile([regions[1]], atlas);
  assert.deepEqual([alone.width, alone.height, alone.regions[0].x], [20, 10, 0]);
  assert.equal(layoutFile([{ name: 'o', x: 200, y: 0, w: 5, h: 5 }], atlas), null);
  assert.equal(fileName(' ../Caixa 1: fosforo '), '_Caixa_1_fosforo');
});
