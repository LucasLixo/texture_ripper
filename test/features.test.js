import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILTERS } from '../src/core/filters.js';
import { tokenize } from '../src/core/highlight.js';
import {
  addFilter,
  addImage,
  addRegion,
  addSelection,
  addShader,
  createDocument,
  removeShader,
  setOutputCount,
} from '../src/core/model.js';
import { pointAt, rectQuad, rotate } from '../src/core/quad.js';
import { tickStep } from '../src/ui/rulers.js';
import { SHADER_TEMPLATE, userLine, wrapShader } from '../src/core/shader.js';
import { UV_FORMATS, fitRegion, readRegions } from '../src/core/uv.js';

const image = (...pixels) => ({
  data: new Uint8ClampedArray(pixels.flat()),
  width: pixels.length,
  height: 1,
});

test('every filter keeps the size and stays in range at both ends', () => {
  for (const [name, filter] of Object.entries(FILTERS)) {
    for (const value of [filter.min, filter.value, filter.max]) {
      const target = image([200, 100, 50, 255], [10, 20, 30, 128]);
      filter.apply(target, value);
      assert.equal(target.data.length, 8, name);
      assert.ok(target.data.every(Number.isFinite), name);
    }
  }
});

test('color filters give the expected pixels', () => {
  const run = (name, value, pixel) => {
    const target = image(pixel);
    FILTERS[name].apply(target, value);
    return [...target.data];
  };
  assert.deepEqual(run('invert', 100, [200, 100, 0, 9]), [55, 155, 255, 9]);
  assert.deepEqual(run('brightness', 50, [200, 100, 50, 255]), [100, 50, 25, 255]);
  assert.deepEqual(run('grayscale', 100, [255, 0, 0, 255]), [76, 76, 76, 255]);
  assert.deepEqual(run('threshold', 128, [255, 255, 0, 255]), [255, 255, 255, 255]);
});

test('blur does not darken the edge of transparent areas', () => {
  const target = image([255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]);
  FILTERS.blur.apply(target, 1);
  assert.equal(target.data[0], 255);
  assert.ok(target.data[3] < 255 && target.data[7] > 0);
});

test('filters are copied to new outputs and removed with their shader', () => {
  const doc = createDocument();
  const source = addImage(doc, 'a.png', 10, 10);
  const selection = addSelection(doc, source.id, rectQuad(0, 0, 4, 4));
  const shader = addShader(doc, 'mine', SHADER_TEMPLATE);
  const ids = new Set([selection.outputs[0].id]);
  addFilter(doc, ids, { type: 'shader', shader: shader.id, value: 100 });
  setOutputCount(doc, selection, 2);
  assert.equal(selection.outputs[1].filters.length, 1);
  removeShader(doc, shader.id);
  assert.deepEqual(
    selection.outputs.map((o) => o.filters.length),
    [0, 0],
  );
});

test('regions stay inside the atlas and have unique names', () => {
  const doc = createDocument();
  assert.deepEqual(fitRegion({ x: -5, y: 1000, w: 5000, h: 0 }, doc.atlas), {
    x: 0,
    y: 1000,
    w: 1024,
    h: 1,
  });
  const names = ['a', 'a', 'a'].map((n) => addRegion(doc, { x: 0, y: 0, w: 1, h: 1 }, n).name);
  assert.deepEqual(names, ['a', 'a_2', 'a_3']);
});

const atlas = { width: 200, height: 100 };
const regions = [
  { name: 'wall, "old"', x: 20, y: 10, w: 100, h: 50 },
  { name: 'door<1>', x: 0, y: 0, w: 10, h: 10 },
];

test('UV metadata has normalized coordinates in both origins', () => {
  const data = JSON.parse(UV_FORMATS.json.write(regions, atlas, 'atlas.png'));
  assert.deepEqual(data.regions[0].uv, { u0: 0.1, v0: 0.1, u1: 0.6, v1: 0.6 });
  assert.deepEqual(data.regions[0].uvGl, { u0: 0.1, v0: 0.4, u1: 0.6, v1: 0.9 });
});

test('every UV format writes all regions, and JSON, XML and CSV read back', () => {
  for (const [key, format] of Object.entries(UV_FORMATS)) {
    const text = format.write(regions, atlas, 'atlas.png');
    assert.ok(text.includes('100'), key);
  }
  for (const key of ['json', 'hash', 'xml', 'csv']) {
    const text = UV_FORMATS[key].write(regions, atlas, 'atlas.png');
    assert.deepEqual(readRegions(text), regions, key);
  }
  assert.throws(() => readRegions('nothing here'), /errorRegions/);
});

test('shader errors are reported with the line of the user code', () => {
  const code = 'fn effect() {}';
  const line = wrapShader(code).split('\n').indexOf(code) + 1;
  assert.equal(userLine(line), 1);
});

test('anchors follow the frame of the quad', () => {
  const turned = rotate(rectQuad(0, 0, 10, 4), { x: 0, y: 0 }, Math.PI / 2);
  const p = pointAt(turned, { x: 1, y: 1 });
  assert.ok(Math.abs(p.x + 4) < 1e-9 && Math.abs(p.y - 10) < 1e-9);
});

test('ruler ticks stay readable at any zoom', () => {
  assert.deepEqual([0.1, 1, 9, 50].map(tickStep), [500, 50, 10, 1]);
});

test('syntax tokens cover the whole source', () => {
  const tokens = tokenize(SHADER_TEMPLATE);
  assert.equal(tokens.map((t) => t.text).join(''), SHADER_TEMPLATE);
  const typeOf = (word) => tokens.find((t) => t.text.trim() === word)?.type;
  assert.deepEqual(['fn', 'vec4f', 'mix'].map(typeOf), ['keyword', 'type', 'call']);
  for (const source of ['a /* open', '@vertex 1.5e-3 .5 0xffu / x.y', '']) {
    assert.equal(
      tokenize(source)
        .map((t) => t.text)
        .join(''),
      source,
    );
  }
});
