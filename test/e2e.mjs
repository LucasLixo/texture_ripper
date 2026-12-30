// Drives the built file over file:// with the network blocked.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const fixture = async (name) => ({
  name,
  mimeType: '',
  buffer: await readFile(resolve('test/fixtures', name)),
});
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 800 } });
await context.setOffline(true);
const page = await context.newPage();
const errors = [];
const requests = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
page.on('request', (request) => requests.push(request.url()));

await page.goto(pathToFileURL(resolve('dist/texture_ripper.html')).href);

// One valid PNG, one HEIC and one broken file in the same batch.
await page.setInputFiles('#files', [
  await fixture('quadrants.png'),
  { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') },
  await fixture('quadrants.heic'),
]);
await page.waitForSelector('#toast:not([hidden])', { timeout: 30000 });
assert.match(await page.textContent('#toast'), /broken\.png/);
assert.equal(errors.length, 1, errors.join('\n'));
errors.length = 0;

const fill = async (id, value) => {
  await page.fill(id, String(value));
  await page.press(id, 'Enter');
};
const save = async (button) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
};
const inspect = (png, points) =>
  page.evaluate(
    async ([data, at]) => {
      const blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]);
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context2d = canvas.getContext('2d');
      context2d.drawImage(bitmap, 0, 0);
      return {
        size: [bitmap.width, bitmap.height],
        pixels: at.map(([x, y]) => [...context2d.getImageData(x, y, 1, 1).data]),
      };
    },
    [png.toString('base64'), points],
  );
const isColor = (pixel, rgba) =>
  assert.ok(
    pixel.every((v, i) => Math.abs(v - rgba[i]) < 12),
    `${pixel} != ${rgba}`,
  );

// The HEIC image is the selected one (loaded last): extract its center region.
await page.click('#rectangle');
assert.equal(await page.inputValue('#count'), '1');
assert.equal(await page.inputValue('#texture-width'), '64');
await fill('#count', 3);
await fill('#atlas-width', '128 * 2');
await fill('#atlas-height', 256);
const corners = [
  [16, 16],
  [48, 16],
  [16, 48],
  [48, 48],
];
const colors = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
  [255, 255, 0, 255],
];
const checkAtlas = async () => {
  const atlas = await inspect(await save('#export-atlas'), [...corners, [250, 250]]);
  assert.deepEqual(atlas.size, [256, 256]);
  colors.forEach((color, i) => isColor(atlas.pixels[i], color));
  isColor(atlas.pixels[4], [0, 0, 0, 0]);
};
await checkAtlas();

// Adding an image reflows the grid; the selection must stay on its texture.
await page.setInputFiles('#files', [await fixture('quadrants.png')]);
await page.waitForTimeout(300);
await checkAtlas();

const archive = await save('#export-textures');
assert.equal(archive.readUInt32LE(0), 0x04034b50);
assert.equal(archive.readUInt16LE(archive.length - 12), 3);

// Resize one output, then distort it by dragging a corner with Ctrl.
const atlasBox = await page.locator('#atlas').boundingBox();
const scale = (Math.min(atlasBox.width, atlasBox.height) / 256) * 0.92;
const at = (x, y) => [
  atlasBox.x + atlasBox.width / 2 + (x - 128) * scale,
  atlasBox.y + atlasBox.height / 2 + (y - 128) * scale,
];
await page.click('#fit');
await page.mouse.click(...at(32, 32));
await fill('#output-width', 100);
assert.equal(await page.inputValue('#output-width'), '100');
await page.mouse.move(...at(100, 64));
await page.keyboard.down('Control');
await page.mouse.down();
await page.mouse.move(...at(160, 120), { steps: 5 });
await page.mouse.up();
await page.keyboard.up('Control');
const distorted = await inspect(await save('#export-atlas'), [[125, 85]]);
isColor(distorted.pixels[0], colors[3]);

// Expressions are evaluated, and invalid ones leave the value alone.
await fill('#atlas-height', '(100 + 28) * 2');
assert.equal(await page.inputValue('#atlas-height'), '256');
await fill('#atlas-height', '2 *');
assert.equal(await page.inputValue('#atlas-height'), '256');

// Every other supported type loads without errors (the broken file was tested above).
const formats = ['jpg', 'webp', 'gif', 'bmp', 'ico', 'avif', 'svg', 'tif'];
await page.click('#delete');
await page.evaluate(() => (document.querySelector('#toast').hidden = true));
await page.setInputFiles(
  '#files',
  await Promise.all(formats.map((type) => fixture(`quadrants.${type}`))),
);
await page.waitForTimeout(1500);
assert.equal(await page.isVisible('#toast'), false, await page.textContent('#toast'));

// Draw mode creates a selection from four clicks; pack and undo keep working.
await page.keyboard.press('Escape');
await page.click('#fit');
await page.click('#draw');
const sourceBox = await page.locator('#source').boundingBox();
const grid = await page.evaluate(() => {
  const canvas = document.querySelector('#source');
  return [canvas.clientWidth, canvas.clientHeight];
});
// Ten images: four columns and three rows of 1000 unit cells with a gap of 40.
const zoom = Math.min(grid[0] / 4120, grid[1] / 3080) * 0.92;
const onGrid = (x, y) => [
  sourceBox.x + grid[0] / 2 + (x - 2060) * zoom,
  sourceBox.y + grid[1] / 2 + (y - 1540) * zoom,
];
for (const [x, y] of [
  [200, 200],
  [800, 250],
  [750, 800],
  [150, 700],
]) {
  await page.mouse.click(...onGrid(x, y));
}
await page.click('#draw');
assert.equal(await page.inputValue('#count'), '1');
await page.click('#pack');
await page.click('#undo');
await page.click('#undo');
assert.ok(await page.evaluate(() => document.querySelector('#selection-panel').disabled));
await page.click('#redo');

// Regression: after an undo, a new selection must never show the texture of the undone one.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png'), await fixture('blue.png')]);
await page.waitForTimeout(500);
await page.click('#rectangle'); // on the last image (blue)
await page.click('#undo');
const view = await page.locator('#source').boundingBox();
const fitted = Math.min(view.width / 2040, view.height / 1000) * 0.92;
await page.mouse.click(view.x + view.width / 2 - 520 * fitted, view.y + view.height / 2);
await page.click('#rectangle');
const red = await inspect(await save('#export-atlas'), [[8, 8]]);
isColor(red.pixels[0], colors[0]);

// Several outputs selected: typing a width applies to all, lowering the count is safe.
await fill('#count', 2);
const pane = await page.locator('#atlas').boundingBox();
await page.mouse.move(pane.x + 2, pane.y + 2);
await page.mouse.down();
await page.mouse.move(pane.x + pane.width - 2, pane.y + pane.height - 2, { steps: 3 });
await page.mouse.up();
await fill('#output-width', 20);
await fill('#count', 1);
await fill('#output-width', 30);
assert.equal(await page.inputValue('#output-width'), '30');

// Orientation is applied exactly once: stored 128x64, displayed 64x128.
for (const name of ['rotated.jpg', 'rotated.heic']) {
  await page.reload();
  await page.setInputFiles('#files', [await fixture(name)]);
  await page.waitForTimeout(500);
  await page.click('#rectangle');
  assert.equal(await page.inputValue('#texture-width'), '32', name);
  assert.equal(await page.inputValue('#texture-height'), '64', name);
  const turned = await inspect(await save('#export-atlas'), [[4, 4]]);
  isColor(turned.pixels[0], colors[2]);
}

// Phone sized screen: one panel at a time, switched by tabs, with no horizontal overflow.
assert.equal(await page.isVisible('#tab-atlas'), false);
await page.setViewportSize({ width: 390, height: 780 });
assert.equal(await page.isVisible('#source'), true);
assert.equal(await page.isVisible('#atlas'), false);
await page.screenshot({ path: 'dist/screenshot_mobile_source.png' });
await page.click('#tab-atlas');
assert.equal(await page.isVisible('#atlas'), true);
assert.equal(await page.isVisible('#source'), false);
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await page.screenshot({ path: 'dist/screenshot_mobile_atlas.png' });
await page.setViewportSize({ width: 1400, height: 800 });

await mkdir('dist', { recursive: true });
await page.screenshot({ path: 'dist/screenshot.png' });
assert.deepEqual(errors, []);
assert.deepEqual(
  requests.filter((url) => !/^(file|data|blob):/.test(url)),
  [],
);
await browser.close();
console.log('e2e passed');
