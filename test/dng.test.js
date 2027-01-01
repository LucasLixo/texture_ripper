import assert from 'node:assert/strict';
import { test } from 'node:test';
import UTIF from 'utif2';
import { developDng, findRaw, smoothChroma } from '../src/core/dng.js';
import { makeDng } from './dng_fixture.js';

const develop = (bytes) => {
  const pages = UTIF.decode(bytes);
  const raw = findRaw(pages);
  UTIF.decodeImage(bytes, raw);
  const samples = new Uint16Array(Uint8Array.from(raw.data).buffer);
  return developDng(raw, pages[0], samples);
};
const pixel = ({ data, width }, x, y) => [...data.subarray((y * width + x) * 4).subarray(0, 3)];

test('a neutral mosaic develops to grey and colors stay apart', () => {
  const grey = develop(makeDng(16, 16, () => [850, 850, 850]));
  assert.deepEqual([grey.width, grey.height], [16, 16]);
  const [r, g, b] = pixel(grey, 5, 5);
  assert.ok(r === g && g === b && r > 230, `${r} ${g} ${b}`);
  const halves = develop(makeDng(32, 16, (x) => (x < 16 ? [850, 0, 0] : [0, 0, 850])));
  const [red, blue] = [pixel(halves, 5, 8), pixel(halves, 27, 8)];
  assert.ok(red[0] > 200 && red[2] < 30, String(red));
  assert.ok(blue[2] > 200 && blue[0] < 30, String(blue));
});

test('chroma smoothing removes a colored speckle and keeps its brightness', () => {
  const data = new Uint8ClampedArray(9 * 9 * 4).fill(100);
  data.set([160, 100, 40], (4 * 9 + 4) * 4);
  smoothChroma(data, 9, 9);
  const [r, g, b] = data.subarray((4 * 9 + 4) * 4);
  assert.ok(Math.abs(r - b) < 6, `${r} ${b}`);
  assert.ok(Math.abs((r + 2 * g + b) / 4 - 100) <= 1);
});
