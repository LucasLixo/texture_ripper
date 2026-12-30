import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLOR_FORMATS, formatColor, hexToHsv, hsvToHex, parseColor } from '../src/core/color.js';
import { createStroke } from '../src/core/eraser.js';
import { evaluate } from '../src/core/expression.js';
import { encodeBmp } from '../src/io/bmp.js';
import { detectLanguage, messages } from '../src/ui/i18n.js';
import {
  applyMatrix,
  bounds,
  homography,
  invertMatrix,
  orderQuad,
  rectFrom,
  surfaceMapper,
} from '../src/core/geometry.js';
import { gridLayout } from '../src/core/layout.js';
import { addImage, addSelection, createDocument, setOutputCount } from '../src/core/model.js';
import { pack } from '../src/core/pack.js';
import { flipX, rectQuad, rectify, scale } from '../src/core/quad.js';
import { createStore } from '../src/core/store.js';
import { extractTexture, warpToQuad } from '../src/core/warp.js';
import { sniff } from '../src/io/sniff.js';
import { crc32 } from '../src/io/zip.js';

const near = (actual, expected) => {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-6, `x ${actual.x} != ${expected.x}`);
  assert.ok(Math.abs(actual.y - expected.y) < 1e-6, `y ${actual.y} != ${expected.y}`);
};
const trapezoid = [
  { x: 25, y: 0 },
  { x: 75, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];
const noBends = [0, 1, 2, 3].map(() => ({ x: 0, y: 0 }));

test('homography is a true perspective mapping', () => {
  const m = homography(trapezoid);
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].forEach(([u, v], i) => near(applyMatrix(m, u, v), trapezoid[i]));
  // The center of the texture lands on the crossing of the diagonals, not on the average.
  near(applyMatrix(m, 0.5, 0.5), { x: 50, y: 100 / 3 });
  near(applyMatrix(invertMatrix(m), 50, 100 / 3), { x: 0.5, y: 0.5 });
});

test('bent edges pass through their handles', () => {
  const bends = [{ x: 0, y: -10 }, ...noBends.slice(1)];
  const map = surfaceMapper(rectQuad(0, 0, 100, 100), bends);
  near(map(0.5, 0), { x: 50, y: -10 });
  near(map(0, 0), { x: 0, y: 0 });
  near(map(0.5, 1), { x: 50, y: 100 });
});

test('orderQuad normalizes the click order', () => {
  const [a, b, c, d] = rectQuad(0, 0, 10, 10);
  assert.deepEqual(orderQuad([c, a, d, b]), [a, b, c, d]);
});

test('extraction and projection keep the pixels', () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
  const src = { data, width: 2, height: 1 };
  const flat = extractTexture(src, rectQuad(0, 0, 2, 1), noBends, 2, 1);
  assert.deepEqual([...flat.data], [...data]);
  const mirrored = warpToQuad(flat, flipX(rectQuad(5, 5, 2, 1)));
  assert.deepEqual([mirrored.x, mirrored.y, ...mirrored.data.slice(0, 4)], [5, 5, 0, 255, 0, 255]);
});

test('the grid is derived from the image list and does not overlap', () => {
  const images = [1, 2, 3, 4, 5].map((id) => ({ id, width: 100 * id, height: 300 }));
  const cells = gridLayout(images);
  for (const a of cells) {
    for (const b of cells) {
      if (a === b) continue;
      const apart =
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x ||
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y;
      assert.ok(apart);
    }
  }
});

test('packing respects padding and shrinks when needed', () => {
  const atlas = { width: 100, height: 100 };
  const spots = pack(
    Array.from({ length: 5 }, () => ({ w: 80, h: 80 })),
    atlas,
    4,
  );
  for (const [i, a] of spots.entries()) {
    assert.ok(a.x >= 4 && a.y >= 4 && a.x + a.w <= 96 && a.y + a.h <= 96);
    for (const b of spots.slice(i + 1)) {
      assert.ok(
        a.x + a.w + 4 <= b.x + 1e-6 ||
          b.x + b.w + 4 <= a.x + 1e-6 ||
          a.y + a.h + 4 <= b.y + 1e-6 ||
          b.y + b.h + 4 <= a.y + 1e-6,
      );
    }
  }
});

test('the output count drives the number of identical outputs', () => {
  const doc = createDocument();
  const image = addImage(doc, 'a.png', 200, 200);
  const selection = addSelection(doc, image.id, rectQuad(0, 0, 64, 32));
  setOutputCount(doc, selection, 4);
  assert.equal(selection.outputs.length, 4);
  const sizes = selection.outputs.map((o) => [bounds(o.quad).w, bounds(o.quad).h]);
  assert.deepEqual(sizes, Array(4).fill([64, 32]));
  assert.equal(new Set(selection.outputs.map((o) => JSON.stringify(o.quad))).size, 4);
  setOutputCount(doc, selection, 1);
  assert.equal(selection.outputs.length, 1);
});

test('transforms and distortion reset', () => {
  const quad = rectQuad(0, 0, 10, 20);
  assert.deepEqual(bounds(scale(quad, quad[0], 2, 1)), { x: 0, y: 0, w: 20, h: 20 });
  const distorted = [{ x: -2, y: 0 }, ...quad.slice(1)];
  const fixed = rectify(distorted);
  assert.ok(Math.abs(fixed[1].x - fixed[0].x - 11) < 1e-6);
});

test('undo and redo restore the document', () => {
  const store = createStore(createDocument());
  store.change((doc) => (doc.atlas.width = 64));
  store.change(() => {});
  store.undo();
  assert.equal(store.doc.atlas.width, 1024);
  store.redo();
  assert.equal(store.doc.atlas.width, 64);
});

test('types are detected from the content', () => {
  const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  assert.equal(sniff(bytes('\x89PNG\r\n')), 'png');
  assert.equal(sniff(bytes('\0\0\0\x18ftypheic\0\0\0\0mif1heic')), 'heic');
  assert.equal(sniff(bytes('\0\0\0\x1cftypmif1\0\0\0\0mif1avif')), 'avif');
  assert.equal(sniff(bytes('<?xml?><svg/>')), 'svg');
  assert.equal(sniff(bytes('hello')), null);
});

test('crc32 matches the reference value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('ids are never reused after an undo', () => {
  const store = createStore(createDocument());
  store.change((doc) => addImage(doc, 'a.png', 1, 1));
  const first = store.doc.images[0].id;
  store.undo();
  store.change((doc) => addImage(doc, 'b.png', 1, 1));
  assert.notEqual(store.doc.images[0].id, first);
});

test('number fields evaluate arithmetic only', () => {
  assert.equal(evaluate('512 * 2'), 1024);
  assert.equal(evaluate('(64 + 8) / 3'), 24);
  assert.equal(evaluate('-2 + 10,5'), 8.5);
  for (const bad of ['', '2 *', '1 / 0', 'alert(1)', '(1', '1 2']) {
    assert.ok(Number.isNaN(evaluate(bad)), bad);
  }
});

test('language is detected, English being the default', () => {
  assert.equal(detectLanguage(['pt-BR', 'en']), 'pt');
  assert.equal(detectLanguage(['de-DE', 'es-AR']), 'es');
  assert.equal(detectLanguage(['ja']), 'en');
  assert.equal(detectLanguage(), 'en');
  for (const texts of Object.values(messages)) {
    assert.deepEqual(Object.keys(texts), Object.keys(messages.en));
  }
});

test('colors survive the round trip', () => {
  for (const hex of ['#000000', '#ffffff', '#e0e0e0', '#1a73e8', '#ff8800']) {
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  assert.equal(hexToHsv('red'), null);
});

test('eraser strokes are stored in texture coordinates', () => {
  const stroke = createStroke(rectQuad(10, 10, 100, 50), { x: 60, y: 35 }, 10);
  assert.deepEqual([stroke.ru, stroke.rv], [0.05, 0.1]);
  assert.equal(stroke.color, null);
  assert.equal(createStroke(rectQuad(0, 0, 1, 1), { x: 0, y: 0 }, 1, '#0000ff').color, '#0000ff');
  assert.ok(Math.abs(stroke.points[0].u - 0.5) < 1e-9);
  assert.ok(Math.abs(stroke.points[0].v - 0.5) < 1e-9);
});

test('BMP rows are bottom up, BGR and padded', () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]);
  const bytes = encodeBmp({ data, width: 1, height: 2 });
  assert.equal(bytes.length, 62);
  assert.deepEqual([...bytes.subarray(54)], [255, 0, 0, 0, 0, 0, 255, 0]);
});

test('quick steps of one field are a single undo step', () => {
  const store = createStore(createDocument());
  for (const width of [2, 3, 4]) store.change((doc) => (doc.atlas.width = width), 'width');
  store.undo();
  assert.equal(store.doc.atlas.width, 1024);
});

test('a straight rectangle is built from any two opposite points', () => {
  assert.deepEqual(rectFrom({ x: 10, y: 8 }, { x: 2, y: 4 }), rectQuad(2, 4, 8, 4));
  assert.equal(rectFrom({ x: 1, y: 1 }, { x: 1, y: 9 }), null);
});

test('color codes are written and read back in every format', () => {
  assert.equal(formatColor('#ff8800', 'RGB'), 'rgb(255, 136, 0)');
  assert.equal(formatColor('#ff8800', 'RGBA'), 'rgba(255, 136, 0, 1)');
  assert.equal(formatColor('#ff8800', 'HSL'), 'hsl(32, 100%, 50%)');
  assert.equal(formatColor('#ff8800', 'HEX8'), '#ff8800ff');
  for (const hex of ['#000000', '#ffffff', '#ff0000', '#0000ff', '#808080']) {
    for (const format of COLOR_FORMATS) {
      assert.equal(parseColor(formatColor(hex, format)), hex, `${hex} ${format}`);
    }
  }
  assert.equal(parseColor('#f80'), '#ff8800');
  for (const bad of ['red', 'rgb(1, 2)', 'rgb(300, 0, 0)', '#12345']) {
    assert.equal(parseColor(bad), null, bad);
  }
});
