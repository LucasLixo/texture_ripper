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
  setOutputCount,
  syncOutputs,
} from '../src/core/model.js';
import { rectQuad } from '../src/core/quad.js';
import { snapBox } from '../src/core/snap.js';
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
