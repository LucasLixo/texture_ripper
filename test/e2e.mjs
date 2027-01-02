// Drives the built file over file:// with the network blocked.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, devices } from 'playwright';
import { unzip } from '../src/io/zip.js';
import { makeDng } from './dng_fixture.js';

const fixture = async (name) => ({
  name,
  mimeType: '',
  buffer: await readFile(resolve('test/fixtures', name)),
});
// Software WebGPU, so that custom shaders can run without a graphics card.
const browser = await chromium.launch({
  args: [
    '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader',
    '--use-webgpu-adapter=swiftshader',
    '--enable-features=Vulkan',
  ],
});
const context = await browser.newContext({
  viewport: { width: 1400, height: 800 },
  locale: 'en-US',
});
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

// Eraser: the erased pixel becomes transparent, one undo brings it back.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#fit');
const erasePane = await page.locator('#atlas').boundingBox();
const zoomed = (Math.min(erasePane.width, erasePane.height) / 64) * 0.92;
await page.click('#erase');
await fill('#brush', 8);
await page.mouse.click(
  erasePane.x + erasePane.width / 2 - 16 * zoomed,
  erasePane.y + erasePane.height / 2 - 16 * zoomed,
);
const erased = await inspect(await save('#export-atlas'), [
  [16, 16],
  [8, 8],
]);
isColor(erased.pixels[0], [0, 0, 0, 0]);
isColor(erased.pixels[1], colors[0]);
await page.click('#undo');
isColor((await inspect(await save('#export-atlas'), [[16, 16]])).pixels[0], colors[0]);
await page.click('#erase');

// Every output format is written with the right signature and can be read back.
const signatures = {
  jpeg: 'ffd8ff',
  webp: '52494646',
  tiff: '4d4d002a',
  bmp: '424d',
  png: '89504e47',
};
for (const [format, signature] of Object.entries(signatures)) {
  await page.click('#format');
  await page.click(`#menu button >> text=${format === 'webp' ? 'WebP' : format.toUpperCase()}`);
  const bytes = await save('#export-atlas');
  assert.equal(bytes.subarray(0, signature.length / 2).toString('hex'), signature, format);
  await page.setInputFiles('#files', [{ name: `out.${format}`, mimeType: '', buffer: bytes }]);
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#toast'), false, format);
  await page.click('#undo');
}

// The wheel steps number fields, and one undo reverts the whole gesture.
await page.hover('#atlas-width');
for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
await page.waitForTimeout(100);
assert.equal(await page.inputValue('#atlas-width'), '67');
await page.click('#undo');
assert.equal(await page.inputValue('#atlas-width'), '64');

// Menus and the color picker stay inside the window, even in a small one.
const inside = async (selector) => {
  const box = await page.locator(selector).boundingBox();
  const size = page.viewportSize();
  assert.ok(box.x >= 0 && box.y >= 0, `${selector} ${JSON.stringify(box)}`);
  assert.ok(box.x + box.width <= size.width && box.y + box.height <= size.height, selector);
};
for (const size of [
  { width: 900, height: 320 },
  { width: 360, height: 640 },
]) {
  await page.setViewportSize(size);
  if (await page.isVisible('#tab-atlas')) await page.click('#tab-atlas');
  for (const [button, popup] of [
    ['#background', '#picker'],
    ['#format', '#menu'],
    ['#language', '#menu'],
  ]) {
    await page.click(button);
    await inside(popup);
    await page.keyboard.press('Escape');
  }
}
await page.click('#background');
await page.screenshot({ path: 'dist/screenshot_picker.png' });
await page.click('#picker .swatches button >> nth=4');
assert.equal(
  await page.locator('#background').evaluate((b) => b.style.background),
  'rgb(255, 0, 0)',
);
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1400, height: 800 });

// Language: chosen by hand here; the automatic choice is tested with a Portuguese browser.
await page.click('#language');
await page.click('#menu button >> text=Espa');
assert.equal(await page.getAttribute('#pack', 'title'), 'Empaquetar (P)');
await page.click('#language');
await page.click('#menu button >> nth=0');
assert.equal(await page.getAttribute('#pack', 'title'), 'Auto pack (P)');
const brazil = await browser.newPage({ locale: 'pt-BR' });
await brazil.goto(page.url());
assert.equal(await brazil.getAttribute('#pack', 'title'), 'Organizar (P)');
await brazil.close();

// Mouse mode on a touch phone: the stick moves the cursor and the buttons click with it.
const phone = await browser.newContext({ ...devices['Pixel 7'], locale: 'en-US' });
const mobile = await phone.newPage();
mobile.on('pageerror', (error) => errors.push(error.message));
await mobile.goto(page.url());
await mobile.setInputFiles('#files', [await fixture('red.png')]);
await mobile.waitForTimeout(400);
await mobile.tap('#mouse');
await mobile.waitForTimeout(200);
await mobile.tap('#fit');
await mobile.waitForTimeout(200);
const touch = await phone.newCDPSession(mobile);
const finger = (type, points) =>
  touch.send('Input.dispatchTouchEvent', { type, touchPoints: points });
const cursorAt = () =>
  mobile.evaluate(() =>
    document.querySelector('#cursor').style.translate.split(' ').map(parseFloat),
  );
const stickBox = await mobile.locator('#stick').boundingBox();
const middle = { x: stickBox.x + stickBox.width / 2, y: stickBox.y + stickBox.height / 2 };
// Tilts the stick towards the target until the cursor is close to it.
const moveTo = async (x, y) => {
  await finger('touchStart', [middle]);
  for (let i = 0; i < 200; i++) {
    const [cx, cy] = await cursorAt();
    const distance = Math.hypot(x - cx, y - cy);
    if (distance < 6) break;
    const tilt = Math.min(1, Math.max(0.2, distance / 300)) * (stickBox.width / 2);
    await finger('touchMove', [
      { x: middle.x + ((x - cx) / distance) * tilt, y: middle.y + ((y - cy) / distance) * tilt },
    ]);
    await mobile.waitForTimeout(20);
  }
  await finger('touchEnd', []);
};
const centerOf = async (selector) => {
  const box = await mobile.locator(selector).boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
await moveTo(...(await centerOf('#rectangle')));
await mobile.tap('#pad-click');
assert.equal(await mobile.inputValue('#count'), '1');
const before = await mobile.inputValue('#texture-width');
const stage = await mobile.locator('#source').boundingBox();
const cell = (Math.min(stage.width, stage.height) / 1000) * 0.92;
const corner = [stage.x + stage.width / 2 - 250 * cell, stage.y + stage.height / 2 - 250 * cell];
await moveTo(...corner);
await mobile.tap('#pad-hold');
await moveTo(corner[0] - 40, corner[1] - 40);
await mobile.tap('#pad-hold');
assert.ok(Number(await mobile.inputValue('#texture-width')) > Number(before));
await mobile.screenshot({ path: 'dist/screenshot_mouse.png' });
await phone.close();

// Narrow phones, portrait and landscape, with long texts: the whole pad stays on screen and the
// canvas keeps a usable height. One thumb stays on the stick while the other one clicks.
for (const [width, height, share] of [
  [360, 640, 0.4],
  [800, 360, 0.4],
]) {
  const small = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    isMobile: true,
    locale: 'pt-BR',
  });
  const tiny = await small.newPage();
  tiny.on('pageerror', (error) => errors.push(error.message));
  await tiny.goto(page.url());
  await tiny.setInputFiles('#files', [await fixture('red.png')]);
  await tiny.waitForTimeout(400);
  await tiny.tap('#mouse');
  const check = async (stage) => {
    for (const selector of ['#stick', '#pad-click', '#pad-hold', '#pad-menu', stage]) {
      const box = await tiny.locator(selector).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${selector} ${width}x${height}`);
      assert.ok(box.y >= 0 && box.y + box.height <= height, `${selector} ${width}x${height}`);
    }
    if (stage === '#atlas') {
      for (const selector of ['#format', '#export-atlas']) {
        const box = await tiny.locator(selector).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width, `${selector} ${width}x${height}`);
      }
    }
    const canvas = await tiny.locator(stage).boundingBox();
    assert.ok(canvas.height >= height * share, `${stage} ${canvas.height} of ${height}`);
  };
  await check('#source');
  assert.ok(
    await tiny.evaluate(() => {
      const nav = document.querySelector('nav');
      return nav.scrollWidth <= nav.clientWidth;
    }),
    'top bar fits without scrolling',
  );

  // The cursor starts at (width / 2, height / 3), over the source canvas.
  const cdp = await small.newCDPSession(tiny);
  const thumbs = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const point = async (selector, id) => {
    const box = await tiny.locator(selector).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
  };
  await tiny.tap('#rectangle');
  await tiny.tap('#undo');
  const stickAt = await point('#stick', 0);
  const clickAt = await point('#pad-hold', 1);
  await thumbs('touchStart', [stickAt]);
  await thumbs('touchStart', [stickAt, clickAt]);
  await thumbs('touchEnd', []);
  assert.ok(await tiny.locator('#pad-hold.active').count(), 'second finger must act');
  await tiny.tap('#pad-hold');

  await tiny.tap('#tab-atlas');
  await tiny.tap('#erase');
  await tiny.waitForTimeout(200);
  await check('#atlas');
  assert.ok(await tiny.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await tiny.screenshot({ path: `dist/screenshot_pad_${width}.png` });
  await small.close();
}

// Zoom indicator: bottom right of the atlas; the button restores zoom and camera position.
const level = () => page.textContent('#atlas-zoom');
await page.click('#atlas-reset');
await page.waitForTimeout(100);
const initial = await level();
const atlasArea = await page.locator('#atlas').boundingBox();
const badge = await page.locator('#atlas-section .zoom').boundingBox();
assert.ok(atlasArea.x + atlasArea.width - (badge.x + badge.width) < 16);
assert.ok(atlasArea.y + atlasArea.height - (badge.y + badge.height) < 16);
const shot = () => page.evaluate(() => document.querySelector('#atlas').toDataURL());
const framed = await shot();
await page.mouse.move(atlasArea.x + 100, atlasArea.y + 100);
await page.mouse.wheel(0, -400);
await page.mouse.down({ button: 'middle' });
await page.mouse.move(atlasArea.x + 200, atlasArea.y + 160);
await page.mouse.up({ button: 'middle' });
await page.waitForTimeout(100);
assert.notEqual(await level(), initial);
await page.click('#atlas-reset');
await page.waitForTimeout(100);
assert.equal(await level(), initial);
assert.equal(await shot(), framed, 'camera position restored');

// Erasing in one drag gives the same pixels as rebuilding from the stored strokes.
await page.click('#erase');
await page.click('#atlas-reset');
await page.mouse.move(atlasArea.x + atlasArea.width / 2, atlasArea.y + atlasArea.height / 2);
const untouched = await save('#export-atlas');
const first = await page.locator('#atlas').boundingBox();
await page.click('#atlas-reset');
await page.mouse.move(first.x + first.width / 2 - 100, first.y + first.height / 2 - 100);
await page.mouse.down();
await page.mouse.move(first.x + first.width / 2 + 40, first.y + first.height / 2 + 40, {
  steps: 8,
});
await page.mouse.up();
const dragged = await save('#export-atlas');
await page.click('#undo');
assert.ok(untouched.equals(await save('#export-atlas')), 'undo rebuilds the texture');
await page.click('#redo');
const spot = [[Math.round(32), Math.round(32)]];
assert.deepEqual(
  (await inspect(dragged, spot)).pixels,
  (await inspect(await save('#export-atlas'), spot)).pixels,
);
await page.click('#erase');
await page.click('#atlas-reset');
await page.waitForTimeout(100);
await page.screenshot({ path: 'dist/screenshot_zoom.png' });

// Phone without mouse mode: every toolbar control is on screen without any scrolling, and
// switching tabs keeps the zoom.
{
  const small = await browser.newContext({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    isMobile: true,
    locale: 'pt-BR',
  });
  const tiny = await small.newPage();
  tiny.on('pageerror', (error) => errors.push(error.message));
  await tiny.goto(page.url());
  await tiny.setInputFiles('#files', [await fixture('red.png')]);
  await tiny.waitForTimeout(400);
  await tiny.tap('#rectangle');
  for (const tab of ['source', 'atlas']) {
    await tiny.tap(`#tab-${tab}`);
    await tiny.waitForTimeout(200);
    if (tab === 'atlas') await tiny.tap('#erase');
    const outside = await tiny.evaluate(() =>
      [...document.querySelectorAll('nav button, header button, header input, header label')]
        .concat([...document.querySelectorAll('footer button, footer input, footer label')])
        .filter((element) => {
          const box = element.getBoundingClientRect();
          if (!box.width) return false;
          return box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
        })
        .map((element) => element.id || element.textContent.trim()),
    );
    assert.deepEqual(outside, [], tab);
    const canvas = await tiny.locator(`#${tab}`).boundingBox();
    assert.ok(canvas.height >= 640 * 0.35, `${tab} canvas ${canvas.height}`);
    await tiny.screenshot({ path: `dist/screenshot_phone_${tab}.png` });
  }
  await tiny.locator('#atlas').dispatchEvent('wheel', { deltaY: -300 });
  await tiny.waitForTimeout(100);
  const zoom = await tiny.textContent('#atlas-zoom');
  await tiny.tap('#tab-source');
  await tiny.tap('#tab-atlas');
  await tiny.waitForTimeout(200);
  assert.equal(await tiny.textContent('#atlas-zoom'), zoom, 'zoom kept across tabs');
  await small.close();
}

// Camera: the pan button and right button drag move the view without editing anything.
await page.click('#atlas-reset');
await page.waitForTimeout(100);
const image = () => page.evaluate(() => document.querySelector('#atlas').toDataURL());
const home = await image();
const pane2 = await page.locator('#atlas').boundingBox();
const [px, py] = [pane2.x + pane2.width / 2, pane2.y + pane2.height / 2];
const dragBy = async (button) => {
  await page.mouse.move(px, py);
  await page.mouse.down({ button });
  await page.mouse.move(px + 80, py + 60, { steps: 3 });
  await page.mouse.up({ button });
  await page.waitForTimeout(100);
};
await page.keyboard.press('Escape');
await dragBy('right');
assert.equal(await page.isVisible('#menu'), false, 'a right drag opens no menu');
assert.notEqual(await image(), home);
await page.click('#atlas-reset');
await page.click('#atlas-pan');
await dragBy('left');
await page.click('#atlas-pan');
assert.notEqual(await image(), home);
await page.click('#atlas-reset');

// Brush: paints a color on one output; the eyedropper picks colors from the source images.
await page.click('#paint');
await page.click('#paint-color');
await page.click('#picker .swatches button >> nth=6');
await page.keyboard.press('Escape');
await fill('#brush', 10);
const zoom2 = (Math.min(pane2.width, pane2.height) / 64) * 0.92;
await page.mouse.click(px - 16 * zoom2, py - 16 * zoom2);
const painted = await inspect(await save('#export-atlas'), [[16, 16]]);
isColor(painted.pixels[0], [0, 0, 255, 255]);
await page.click('#source-reset');
await page.click('#paint-color');
await page.click('#picker .eyedropper');
const sourcePane = await page.locator('#source').boundingBox();
await page.mouse.click(sourcePane.x + sourcePane.width / 2, sourcePane.y + sourcePane.height / 2);
assert.equal(
  await page.locator('#paint-color').evaluate((b) => b.style.background),
  'rgb(255, 0, 0)',
);
await page.click('#undo');
await page.click('#paint');

// A right click without movement still opens the menu of an output.
await page.mouse.click(px - 16 * zoom2, py - 16 * zoom2, { button: 'right' });
assert.equal(await page.isVisible('#menu'), true);
await page.keyboard.press('Escape');

// Source badge: center one imported image, then go back to the whole grid.
await page.setInputFiles('#files', [await fixture('blue.png')]);
await page.waitForTimeout(300);
await page.click('#source-reset');
await page.waitForTimeout(100);
const whole = await page.textContent('#source-zoom');
const view2 = () => page.evaluate(() => document.querySelector('#source').toDataURL());
await page.click('#focus');
await page.click('#menu button >> text=red.png');
await page.waitForTimeout(100);
assert.notEqual(await page.textContent('#source-zoom'), whole);
const centerColor = await page.evaluate(() => {
  const canvas = document.querySelector('#source');
  const pixel = canvas
    .getContext('2d')
    .getImageData(canvas.width / 2 + 3, canvas.height / 2 + 3, 1, 1);
  return [...pixel.data];
});
isColor(centerColor, colors[0]);
const focusedView = await view2();
await page.mouse.move(sourcePane.x + 60, sourcePane.y + 60);
await page.mouse.down({ button: 'right' });
await page.mouse.move(sourcePane.x + 160, sourcePane.y + 120, { steps: 3 });
await page.mouse.up({ button: 'right' });
await page.waitForTimeout(100);
assert.notEqual(await view2(), focusedView);
await page.click('#source-reset');
await page.screenshot({ path: 'dist/screenshot_tools.png' });

// Eyedropper states: it works with the camera tool on, and an empty spot leaves it.
await page.keyboard.press('Escape');
const brushColor = () => page.locator('#paint-color').evaluate((b) => b.style.background);
const pickWith = async (x, y) => {
  await page.click('#paint-color');
  await page.click('#picker .eyedropper');
  await page.mouse.click(x, y);
};
await page.click('#source-reset');
await page.click('#paint');
await page.click('#paint-color');
await page.click('#picker .swatches button >> nth=5');
await page.keyboard.press('Escape');
await page.click('#source-pan');
const sourceArea = await page.locator('#source').boundingBox();
await pickWith(sourceArea.x + sourceArea.width / 4, sourceArea.y + sourceArea.height / 2);
assert.equal(await brushColor(), 'rgb(255, 0, 0)');
await page.click('#source-pan');
await pickWith(sourceArea.x + 5, sourceArea.y + 5);
assert.equal(await page.isVisible('#cancel-pick'), false);
await page.mouse.click(sourceArea.x + sourceArea.width / 4, sourceArea.y + sourceArea.height / 2);
assert.equal(await page.inputValue('#count'), '1', 'next click selects again');
await page.click('#paint');

// The same on a phone, across tabs.
{
  const small = await browser.newContext({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    isMobile: true,
    locale: 'pt-BR',
  });
  const tiny = await small.newPage();
  tiny.on('pageerror', (error) => errors.push(error.message));
  await tiny.goto(page.url());
  await tiny.setInputFiles('#files', [await fixture('blue.png')]);
  await tiny.waitForTimeout(400);
  await tiny.tap('#tab-atlas');
  await tiny.tap('#paint');
  await tiny.tap('#paint-color');
  await tiny.tap('#picker .eyedropper');
  assert.equal(await tiny.isVisible('#cancel-pick'), true);
  await tiny.tap('#tab-source');
  await tiny.waitForTimeout(200);
  await tiny.locator('#source').tap();
  assert.equal(
    await tiny.locator('#paint-color').evaluate((b) => b.style.background),
    'rgb(0, 0, 255)',
  );
  await small.close();
}

// Straight rectangle: dragged, stays rectangular when edited, and the tools turn off by themselves.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
const active = (id) => page.locator(id).evaluate((b) => b.classList.contains('active'));
const area = await page.locator('#source').boundingBox();
const unit = (Math.min(area.width, area.height) / 1000) * 0.92;
// Position of an image pixel (the image is 64 x 64 in a 1000 unit cell).
const pixel = (x, y) => [
  area.x + area.width / 2 + (x - 32) * (1000 / 64) * unit,
  area.y + area.height / 2 + (y - 32) * (1000 / 64) * unit,
];
const drag = async (from, to) => {
  await page.mouse.move(...pixel(...from));
  await page.mouse.down();
  await page.mouse.move(...pixel(...to), { steps: 4 });
  await page.mouse.up();
};
const size = async () =>
  [await page.inputValue('#texture-width'), await page.inputValue('#texture-height')].map(Number);
const about = async (w, h) => {
  const [gw, gh] = await size();
  assert.ok(Math.abs(gw - w) <= 1 && Math.abs(gh - h) <= 1, `${gw}x${gh} != ${w}x${h}`);
};
await page.click('#straight');
assert.equal(await active('#straight'), true);
await drag([8, 8], [40, 24]);
assert.equal(await active('#straight'), false);
await about(32, 16);
await drag([40, 24], [56, 48]); // a corner keeps the shape rectangular
await about(48, 40);
await drag([32, 8], [32, 16]); // the top handle moves that side
await about(48, 32);

// Draw mode turns off after the fourth point, and the two tools exclude each other.
await page.click('#draw');
await page.click('#straight');
assert.equal(await active('#draw'), false);
await page.click('#draw');
assert.equal(await active('#straight'), false);
await page.keyboard.press('Escape');
await page.click('#draw');
for (const point of [
  [2, 50],
  [20, 52],
  [20, 62],
  [2, 60],
]) {
  await page.mouse.click(...pixel(...point));
}
assert.equal(await active('#draw'), false);
assert.equal(await page.inputValue('#count'), '1');
await page.click('#draw');
await page.click('#rectangle');
assert.equal(await active('#draw'), false);

// Color codes: every format can be shown, typed and copied; the picker stays on screen.
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
await page.keyboard.press('Escape');
await page.click('#background');
const code = () => page.inputValue('#picker .code input');
await page.fill('#picker .code input', 'rgb(0, 0, 255)');
await page.press('#picker .code input', 'Enter');
for (const [name, expected] of [
  ['HEX', '#0000ff'],
  ['HEX8', '#0000ffff'],
  ['RGB', 'rgb(0, 0, 255)'],
  ['RGBA', 'rgba(0, 0, 255, 1)'],
  ['HSL', 'hsl(240, 100%, 50%)'],
  ['HSLA', 'hsla(240, 100%, 50%, 1)'],
]) {
  await page.click(`#picker .formats button >> text="${name}"`);
  assert.equal(await code(), expected);
  await page.click('#picker .copy');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
}
for (const size of [
  { width: 360, height: 640 },
  { width: 800, height: 360 },
]) {
  await page.keyboard.press('Escape');
  await page.setViewportSize(size);
  if (await page.isVisible('#tab-atlas')) await page.click('#tab-atlas');
  await page.click('#background');
  await inside('#picker');
  await page.screenshot({ path: `dist/screenshot_color_${size.width}.png` });
}
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1400, height: 800 });

// Layers: stacking order, blend modes, opacity and visibility change the exported pixels.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png'), await fixture('blue.png')]);
await page.waitForTimeout(400);
await page.keyboard.press('Escape');
await page.click('#rectangle'); // on the first image (red)
await page.keyboard.press('Escape');
const grid2 = await page.locator('#source').boundingBox();
const k = Math.min(grid2.width / 2040, grid2.height / 1000) * 0.92;
await page.mouse.click(grid2.x + grid2.width / 2 + 520 * k, grid2.y + grid2.height / 2);
await page.click('#rectangle'); // on the second one (blue)
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
await page.click('#layers');
const rows = page.locator('#layers-panel li .name');
assert.equal(await rows.count(), 2);
// Both outputs on the same spot: blue (newer) is on top.
for (const row of [0, 1]) {
  await rows.nth(row).click();
  await page.keyboard.press('Escape');
}
await rows.nth(0).click();
await rows.nth(1).click({ modifiers: ['Shift'] });
await page.click('#pack');
const spot0 = async () => (await inspect(await save('#export-atlas'), [[8, 8]])).pixels[0];
await rows.nth(0).click();
assert.match(await rows.nth(0).textContent(), /blue/);
// Move the top layer over the other one with the output fields' pane: drag it in the atlas.
const atlas3 = await page.locator('#atlas').boundingBox();
const z3 = (Math.min(atlas3.width, atlas3.height) / 64) * 0.92;
const on = (x, y) => [
  atlas3.x + atlas3.width / 2 + (x - 32) * z3,
  atlas3.y + atlas3.height / 2 + (y - 32) * z3,
];
await page.click('#layers');
await page.mouse.move(...on(48, 16));
await page.mouse.down();
await page.mouse.move(...on(16, 16), { steps: 4 });
await page.mouse.up();
await page.click('#layers');
isColor(await spot0(), [0, 0, 255, 255]);
await page.click('#backward');
isColor(await spot0(), [255, 0, 0, 255]);
await page.click('#to-front');
isColor(await spot0(), [0, 0, 255, 255]);
await fill('#opacity', 50);
isColor(await spot0(), [127, 0, 128, 255]);
await fill('#opacity', 100);
await page.click('#blend');
await inside('#menu');
await page.click('#menu button >> text="Screen"');
isColor(await spot0(), [255, 0, 255, 255]);
await page.click('#blend');
await page.click('#menu button >> text="Multiply"');
isColor(await spot0(), [0, 0, 0, 255]);
await page.locator('#layers-panel li .eye').nth(0).click();
isColor(await spot0(), [255, 0, 0, 255]);
await page.click('#undo');
isColor(await spot0(), [0, 0, 0, 255]);
await page.screenshot({ path: 'dist/screenshot_layers.png' });
await inside('#layers-panel');
for (const size of [
  { width: 360, height: 640 },
  { width: 800, height: 360 },
]) {
  await page.setViewportSize(size);
  if (await page.isVisible('#tab-atlas')) await page.click('#tab-atlas');
  await inside('#layers-panel');
  await page.screenshot({ path: `dist/screenshot_layers_${size.width}.png` });
}
await page.setViewportSize({ width: 1400, height: 800 });
await page.click('#layers');

// Empty layers, duplicates and the output count; the subtract mode.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
await page.click('#layers');
const count = () => page.inputValue('#count');
const layerRows = page.locator('#layers-panel li .name');
await layerRows.nth(0).click();
const rowBox = await layerRows.nth(0).boundingBox();
const thumbBox = await layerRows.nth(0).locator('canvas').boundingBox();
assert.ok(thumbBox.y >= rowBox.y && thumbBox.y + thumbBox.height <= rowBox.y + rowBox.height + 1);
await page.click('#layer-duplicate');
assert.equal(await count(), '2');
assert.equal(await layerRows.count(), 2);
await fill('#count', 1);
assert.equal(await layerRows.count(), 1);
await fill('#count', 3);
assert.equal(await layerRows.count(), 3);
await layerRows.nth(0).click();
await page.click('#delete');
assert.equal(await layerRows.count(), 2);
await layerRows.nth(1).click();
assert.equal(await count(), '2');
await fill('#count', 1);

// Paint white on an empty layer, outside and over the image, then subtract it.
await page.click('#layer-new');
assert.equal(await layerRows.count(), 2);
assert.match(await layerRows.nth(0).textContent(), /^Layer 1$/);
await page.click('#paint');
await page.click('#paint-color');
await page.click('#picker .swatches button >> nth=1');
await page.keyboard.press('Escape');
await fill('#brush', 12);
await page.click('#layers');
const paper = await page.locator('#atlas').boundingBox();
const z4 = (Math.min(paper.width, paper.height) / 64) * 0.92;
const spotOn = (x, y) => [
  paper.x + paper.width / 2 + (x - 32) * z4,
  paper.y + paper.height / 2 + (y - 32) * z4,
];
await page.mouse.click(...spotOn(48, 48));
await page.mouse.click(...spotOn(8, 8));
await page.click('#paint');
const two = async () =>
  (
    await inspect(await save('#export-atlas'), [
      [8, 8],
      [48, 48],
      [56, 8],
    ])
  ).pixels;
let pixels = await two();
isColor(pixels[0], [255, 255, 255, 255]);
isColor(pixels[1], [255, 255, 255, 255]);
isColor(pixels[2], [0, 0, 0, 0]);
await page.click('#layers');
await page.click('#blend');
await page.click('#menu button >> text="Subtract"');
pixels = await two();
isColor(pixels[0], [0, 0, 0, 255]); // red - white
isColor(pixels[1], [255, 255, 255, 255]); // nothing below
await page.click('#blend');
await page.click('#menu button >> text="Add"');
isColor((await two())[0], [255, 255, 255, 255]);

// Going back to the empty layer through the list, then painting on it.
await layerRows.filter({ hasText: 'red.png' }).click();
const emptyRow = layerRows.filter({ hasText: 'Layer 1' });
await emptyRow.click();
assert.ok(await emptyRow.evaluate((b) => b.classList.contains('active')));
await page.click('#layers');
await page.click('#paint');
await page.mouse.click(...spotOn(56, 8));
await page.click('#paint');
isColor((await two())[2], [255, 255, 255, 255]);
// Enlarging the atlas keeps the painting in place, and the new area can be painted.
await fill('#atlas-width', 128);
await page.click('#atlas-reset');
const wide = await page.locator('#atlas').boundingBox();
const z5 = Math.min(wide.width / 128, wide.height / 64) * 0.92;
await page.click('#layers');
await emptyRow.click();
await page.click('#layers');
await page.click('#paint');
await page.mouse.click(wide.x + wide.width / 2 + 40 * z5, wide.y + wide.height / 2);
await page.click('#paint');
const stretched = await inspect(await save('#export-atlas'), [
  [56, 8],
  [104, 32],
]);
isColor(stretched.pixels[0], [255, 255, 255, 255]);
isColor(stretched.pixels[1], [255, 255, 255, 255]);
// Brackets move the layer whatever physical key they are on.
await page.evaluate(() =>
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: '[', code: 'BracketRight', bubbles: true }),
  ),
);
await page.click('#layers');
assert.match(await layerRows.nth(1).textContent(), /Layer 1/);
await page.click('#forward');
await fill('#atlas-width', 64);
await page.click('#atlas-reset');
await page.click('#layers');

// The empty layer does not get in the way of the image below, and packing ignores it.
await page.click('#layers');
await page.keyboard.press('Escape');
await page.mouse.click(...spotOn(24, 24));
assert.equal(await count(), '1', 'the image under the empty layer is selected');
await page.click('#pack');
await page.click('#layers');
assert.equal(await page.inputValue('#output-width'), '32');
await page.screenshot({ path: 'dist/screenshot_blank.png' });
await page.click('#layers');

// Standard filters and custom WGSL filters change the exported pixels of one layer.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
await page.click('#layers');
await page.locator('#layers-panel li .name').nth(0).click();
// The selected row is outlined: no blue fill behind the thumbnail.
assert.notEqual(
  await page
    .locator('#layers-panel li .name.active')
    .evaluate((b) => getComputedStyle(b).backgroundColor),
  'rgb(26, 95, 180)',
);
const probe = async () => (await inspect(await save('#export-atlas'), [[8, 8]])).pixels[0];
const addNamed = async (label) => {
  await page.click('#add-filter');
  await inside('#menu');
  await page.click(`#menu button >> text="${label}"`);
};
await addNamed('Invert');
isColor(await probe(), [0, 255, 255, 255]);
await page.locator('#filters input[type="text"]').fill('25 * 2');
await page.locator('#filters input[type="text"]').press('Enter');
isColor(await probe(), [128, 128, 128, 255]);
await page.click('#undo');
await page.click('#undo');
isColor(await probe(), [255, 0, 0, 255]);

await addNamed('New custom shader');
assert.equal(await page.isVisible('#editor'), true);
await page.waitForSelector('#shader-status:has-text("Shader compiled.")', { timeout: 20000 });
await inside('#editor');
// A broken shader reports the line, and keys typed in the editor are not shortcuts.
await page.fill('#shader-code', 'fn effect(uv: vec2f, color: vec4f) -> vec4f {\n  return oops;\n}');
await page.press('#shader-code', 'End');
await page.keyboard.type(' xs');
await page.click('#shader-apply');
await page.waitForSelector('#shader-status.error');
assert.match(await page.textContent('#shader-status'), /^3:3 /); // the typed text is on line 3
assert.equal(await page.locator('#layers-panel ol li').count(), 1);
await page.fill(
  '#shader-code',
  'fn effect(uv: vec2f, color: vec4f) -> vec4f {\n  return vec4f(color.b, color.r, color.g, color.a);\n}',
);
await page.fill('#shader-name', 'Swap');
await page.click('#shader-apply');
await page.waitForSelector('#shader-status:has-text("Shader compiled.")');
// Syntax colors follow the text.
assert.equal(await page.locator('#shader-highlight .token-keyword').first().textContent(), 'fn');
assert.equal(
  await page.locator('#shader-highlight').textContent(),
  await page.inputValue('#shader-code'),
);
const exported = await save('#shader-export');
assert.match(exported.toString(), /color\.b, color\.r/);
await page.screenshot({ path: 'dist/screenshot_shader.png' });
await page.setViewportSize({ width: 360, height: 640 });
await inside('#editor');
await inside('#shader-apply');
assert.ok((await page.locator('#shader-code').boundingBox()).height > 300);
await page.screenshot({ path: 'dist/screenshot_shader_phone.png' });
await page.setViewportSize({ width: 1400, height: 800 });
await page.click('#shader-close');
await page.waitForTimeout(500);
isColor(await probe(), [0, 255, 0, 255]);

// An imported shader file becomes a new filter, applied after the previous one.
await page.click('#add-filter');
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.click('#menu button >> text="Import shader file"'),
]);
await chooser.setFiles({
  name: 'blue.wgsl',
  mimeType: 'text/plain',
  buffer: Buffer.from(
    'fn effect(uv: vec2f, color: vec4f) -> vec4f {\n  return vec4f(0.0, 0.0, color.g, 1.0);\n}\n',
  ),
});
await page.waitForSelector('#shader-status:has-text("Shader compiled.")');
assert.equal(await page.inputValue('#shader-name'), 'blue');
await page.click('#shader-close');
await page.waitForTimeout(500);
isColor(await probe(), [0, 0, 255, 255]);
// A selected layer can be deleted from the panel, without a keyboard.
await page.click('#layer-duplicate');
const rowCount = () => page.locator('#layers-panel ol li').count();
const both = await rowCount();
await page.click('#layer-delete');
assert.equal(await rowCount(), both - 1);
assert.equal(await page.isDisabled('#layer-delete'), true);
await page.click('#undo'); // deletion
await page.click('#undo'); // duplication
assert.equal(await rowCount(), 1);
await page.locator('#layers-panel li .name').nth(0).click();
// The layer thumbnail shows the filtered result.
const thumb = await page
  .locator('#layers-panel li .name canvas')
  .evaluate((c) => [...c.getContext('2d').getImageData(14, 14, 1, 1).data]);
isColor(thumb, [0, 0, 255, 255]);
await page.screenshot({ path: 'dist/screenshot_filters.png' });
await page.click('#layers');

// UV map: regions from layers, drawn by hand, renamed, exported in several formats, imported.
await page.click('#map');
await page.click('#region-auto');
assert.equal(await page.locator('#map-panel li').count(), 1);
await page.locator('#map-panel li button').click();
assert.equal(await page.inputValue('#region-name'), 'red');
assert.equal(await page.inputValue('#region-w'), '32');
await page.fill('#region-name', 'wall');
await page.press('#region-name', 'Enter');
await fill('#region-x', '4 * 2');
const paperMap = await page.locator('#atlas').boundingBox();
const z6 = (Math.min(paperMap.width, paperMap.height) / 64) * 0.92;
const onMap = (x, y) => [
  paperMap.x + paperMap.width / 2 + (x - 32) * z6,
  paperMap.y + paperMap.height / 2 + (y - 32) * z6,
];
await page.mouse.move(...onMap(8, 44));
await page.mouse.down();
await page.mouse.move(...onMap(28, 60), { steps: 4 });
await page.mouse.up();
assert.equal(await page.locator('#map-panel li').count(), 2);
assert.equal(await page.inputValue('#region-w'), '20');
await page.screenshot({ path: 'dist/screenshot_map.png' });
const exportAs = async (label) => {
  await page.click('#uv-format');
  await page.click(`#menu button >> text="${label}"`);
  return (await save('#uv-export')).toString();
};
const uv = JSON.parse(await exportAs('JSON (UV)'));
assert.deepEqual(uv.regions[0].uv, { u0: 0.125, v0: 0, u1: 0.625, v1: 0.5 });
assert.match(await exportAs('Sparrow / Starling (XML)'), /<SubTexture name="wall" x="8"/);
assert.match(await exportAs('libGDX (.atlas)'), /wall\n {2}rotate: false\n {2}xy: 8, 0/);
const csv = await exportAs('CSV');
await page.click('#region-delete');
assert.equal(await page.locator('#map-panel li').count(), 1);
await page.setInputFiles('#uv-file', {
  name: 'atlas.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(csv),
});
await page.waitForTimeout(200);
assert.equal(await page.locator('#map-panel li').count(), 3);
for (const size of [
  { width: 360, height: 640 },
  { width: 800, height: 360 },
]) {
  await page.setViewportSize(size);
  if (await page.isVisible('#tab-atlas')) await page.click('#tab-atlas');
  await inside('#map-panel');
  await page.screenshot({ path: `dist/screenshot_map_${size.width}.png` });
}
await page.setViewportSize({ width: 1400, height: 800 });
await page.click('#map');

// Outside the atlas, rotation anchor, rulers with guides and the full screen preview.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
const desk = await page.locator('#atlas').boundingBox();
const z7 = (Math.min(desk.width, desk.height) / 64) * 0.92;
const on7 = (x, y) => [
  desk.x + desk.width / 2 + (x - 32) * z7,
  desk.y + desk.height / 2 + (y - 32) * z7,
];
const screen7 = (x, y) =>
  page.evaluate(
    ([px, py]) => {
      const canvas = document.querySelector('#atlas');
      const box = canvas.getBoundingClientRect();
      const r = window.devicePixelRatio;
      return [
        ...canvas.getContext('2d').getImageData((px - box.left) * r, (py - box.top) * r, 1, 1).data,
      ];
    },
    on7(x, y),
  );
await page.mouse.click(...on7(16, 16));
await page.mouse.move(...on7(16, 16));
await page.mouse.down();
await page.mouse.move(...on7(56, 16), { steps: 4 });
await page.mouse.up();
await page.keyboard.press('Escape');
const inner = await screen7(52, 24);
const outer = await screen7(68, 24);
isColor(inner, [255, 0, 0, 255]);
assert.ok(outer[3] > 40 && outer[3] < 120, `faded outside the atlas: ${outer}`);
const cut = await inspect(await save('#export-atlas'), [[52, 24]]);
assert.deepEqual(cut.size, [64, 64]);

// Rotating about the top left anchor moves the layer around that corner.
await page.mouse.click(...on7(52, 8));
await fill('#output-width', 16);
await fill('#output-height', 8);
const boxOf = async () => {
  await page.click('#map');
  await page.click('#region-auto');
  await page.locator('#map-panel li button').last().click();
  const values = [];
  for (const key of ['x', 'y', 'w', 'h'])
    values.push(Number(await page.inputValue(`#region-${key}`)));
  await page.click('#undo'); // drops the helper region, keeping history clean
  await page.click('#map');
  return values;
};
await page.mouse.click(...on7(45, 4));
const start = await boxOf();
await page.mouse.click(...on7(start[0] + 4, start[1] + 4));
await page.click('#anchor');
await inside('#anchor-grid');
await page.click('[data-anchor="0,0"]');
await page.click('#rotate-right');
const turned = await boxOf();
assert.deepEqual(turned, [start[0] - 8, start[1], 8, 16]);
await page.click('#undo');

// A free anchor can be placed anywhere.
await page.mouse.click(...on7(start[0] + 4, start[1] + 4));
await page.click('#anchor');
await page.click('#anchor-free');
await page.mouse.click(...on7(32, 32));
await page.click('#rotate-right');
assert.notDeepEqual(await boxOf(), start);
await page.click('#undo');

// Guides are dragged out of the rulers, snap layers and are removed by dragging back.
await page.click('#rulers');
const guides = async () => {
  const lines = await page.evaluate(() => {
    const canvas = document.querySelector('#atlas');
    return canvas.getContext('2d').getImageData(canvas.width - 3, 0, 1, canvas.height).data;
  });
  return Object.values(lines).filter((v, i, all) => i % 4 === 0 && v === 0 && all[i + 1] === 229)
    .length;
};
const before7 = await guides();
await page.mouse.move(desk.x + desk.width / 2, desk.y + 5);
await page.mouse.down();
await page.mouse.move(...on7(20, 40), { steps: 4 });
await page.mouse.up();
assert.ok((await guides()) > before7, 'guide drawn');
await page.screenshot({ path: 'dist/screenshot_rulers.png' });
await page.mouse.move(...on7(4, 40));
await page.mouse.down();
await page.mouse.move(desk.x + desk.width / 2, desk.y + 5, { steps: 4 });
await page.mouse.up();
assert.equal(await guides(), before7, 'guide removed');
await page.click('#rulers');

await page.click('#preview-open');
await page.waitForTimeout(400);
assert.equal(await page.isVisible('#preview'), true);
await inside('#preview button');
await page.screenshot({ path: 'dist/screenshot_preview.png' });
await page.click('#preview button');
assert.equal(await page.isVisible('#preview'), false);

// The divider resizes the panels, snaps back to the center and is remembered.
const widths = () =>
  page.evaluate(() =>
    ['#source-section', '#atlas-section'].map((s) => document.querySelector(s).offsetWidth),
  );
const centered = await widths();
assert.ok(Math.abs(centered[0] - centered[1]) <= 1);
assert.equal(await page.isVisible('#split-center'), false);
const bar = await page.locator('#splitter').boundingBox();
await page.mouse.move(bar.x + 4, bar.y + 100);
await page.mouse.down();
await page.mouse.move(400, bar.y + 100, { steps: 4 });
await page.mouse.up();
const moved = await widths();
assert.ok(moved[0] < 410 && moved[1] > 980, `resized: ${moved}`);
await page.reload();
assert.deepEqual(await widths(), moved);
await page.click('#split-center');
assert.deepEqual(await widths(), centered);
await page.focus('#splitter');
await page.keyboard.press('ArrowRight');
assert.ok((await widths())[0] > centered[0]);
await page.keyboard.press('Home');
assert.deepEqual(await widths(), centered);

// The mouse mode cursor speed is adjustable.
await page.click('#mouse');
const travel = async (percent) => {
  await page.fill('#pad-speed', String(percent));
  const at = () => page.locator('#cursor').evaluate((c) => c.getBoundingClientRect().x);
  const stick = await page.locator('#stick').boundingBox();
  const from = await at();
  await page.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2);
  await page.mouse.down();
  await page.mouse.move(stick.x + (percent > 50 ? 4 : stick.width - 4), stick.y + stick.height / 2);
  await page.waitForTimeout(250);
  await page.mouse.up();
  return Math.abs((await at()) - from);
};
const slow = await travel(20);
const fast = await travel(100);
assert.ok(fast > slow * 2, `slow ${slow}, fast ${fast}`);
assert.equal(await page.textContent('#pad-speed-value'), '100%');
await page.screenshot({ path: 'dist/screenshot_pad.png' });
await page.click('#mouse');

// Clone stamp, guides with precision, image replacement and the project archive.
await page.reload();
await page.setInputFiles('#files', [await fixture('quadrants.heic')]);
await page.waitForTimeout(500);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await fill('#texture-width', 64);
await fill('#texture-height', 64);
await page.click('#atlas-reset');
const at8 = async (x, y) => {
  const box = await page.locator('#atlas').boundingBox();
  const zoom = (Math.min(box.width, box.height) / 64) * 0.92;
  return [box.x + box.width / 2 + (x - 32) * zoom, box.y + box.height / 2 + (y - 32) * zoom];
};
const tap = async (x, y) => page.mouse.click(...(await at8(x, y)));
await page.click('#map');
await page.click('#map');
await tap(32, 32);
await fill('#output-width', 64);
await fill('#output-height', 64);
const sample = async () =>
  (
    await inspect(await save('#export-atlas'), [
      [48, 16],
      [52, 16],
      [16, 16],
    ])
  ).pixels;
isColor((await sample())[0], colors[1]);
await page.click('#clone');
await fill('#brush', 16);
await tap(16, 16); // source
await page.mouse.move(...(await at8(48, 16)));
await page.mouse.down();
await page.mouse.move(...(await at8(52, 16)), { steps: 3 });
await page.mouse.up();
let stamped = await sample();
isColor(stamped[0], colors[0]);
isColor(stamped[1], colors[0]);
await page.screenshot({ path: 'dist/screenshot_clone.png' });
await page.click('#undo');
isColor((await sample())[0], colors[1]);
await page.click('#redo');
stamped = await sample();
isColor(stamped[0], colors[0]);
isColor(stamped[1], colors[0]);
await page.click('#clone');

// The source can be another layer: a new empty layer is filled with what is visible.
await page.click('#layers');
await page.click('#layer-new');
await page.click('#layers');
await page.click('#clone');
await tap(16, 48); // blue, on the image below
await page.mouse.click(...(await at8(48, 48)));
assert.deepEqual(
  (await inspect(await save('#export-atlas'), [[48, 48]])).pixels[0].map((v) => v > 128),
  [false, false, true, true],
);
await page.click('#layers');
await page.locator('#layers-panel li button[title]').first().click(); // hide the empty layer
isColor((await inspect(await save('#export-atlas'), [[48, 48]])).pixels[0], colors[3]);
await page.click('#undo'); // visibility
await page.click('#undo'); // stroke
await page.click('#undo'); // new layer
await page.click('#layers');
await page.click('#clone');
await tap(32, 32);

// Guides: one undo step each, slower in precision mode, and layers snap to them.
await page.click('#rulers');
const guidePixels = () =>
  page.evaluate(async () => {
    // Let the pending redraw happen first.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const canvas = document.querySelector('#atlas');
    const { data } = canvas.getContext('2d').getImageData(0, canvas.height - 3, canvas.width, 1);
    const found = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 0 && data[i + 1] === 229) found.push(i / 4);
    }
    return found;
  });
const dragFromLeft = async (x) => {
  const box = await page.locator('#atlas').boundingBox();
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(...(await at8(x, 32)), { steps: 3 });
  await page.mouse.up();
};
await dragFromLeft(20);
assert.equal((await guidePixels()).length, 1);
await page.click('#undo');
assert.equal((await guidePixels()).length, 0, 'one undo removes the guide, no ghost left');
await page.click('#redo');
const [placed] = await guidePixels();
await page.click('#ruler-precision');
await page.mouse.move(...(await at8(20, 32)));
await page.mouse.down();
await page.mouse.move(...(await at8(50, 32)), { steps: 5 });
await page.mouse.up();
const [nudged] = await guidePixels();
const oneUnit = (await at8(1, 0))[0] - (await at8(0, 0))[0];
assert.ok(Math.abs((nudged - placed) / oneUnit - 3) < 0.6, `moved ${(nudged - placed) / oneUnit}`);
await page.click('#undo');
await page.click('#ruler-precision');
await tap(8, 40);
await fill('#output-width', 16);
await fill('#output-height', 16);
await tap(4, 4);
await page.mouse.move(...(await at8(8, 8)));
await page.mouse.down();
await page.mouse.move(...(await at8(29, 40)), { steps: 5 });
await page.mouse.up();
await page.click('#map');
await page.click('#region-auto');
await page.locator('#map-panel li button').first().click();
const snappedX = Number(await page.inputValue('#region-x'));
assert.ok([4, 12, 20].includes(snappedX), `snapped to the guide at 20: ${snappedX}`);
await page.click('#undo');
await page.click('#map');
await page.click('#undo'); // move
await page.click('#undo'); // height
await page.click('#undo'); // width
await page.click('#rulers');
stamped = await sample();
isColor(stamped[0], colors[0]);

// The project archive restores images (HEIC included), layers, strokes, filters and regions.
await page.click('#layers');
await page.locator('#layers-panel li .name').first().click();
await page.click('#add-filter');
await page.click('#menu button >> text="Invert"');
await page.click('#layers');
await page.click('#map');
await page.click('#region-add');
await page.click('#map');
const before8 = await save('#export-atlas');
await page.click('#project');
await page.click('#menu button >> text="Export project (ZIP)"').then(() => {});
const projectArchive = await page.waitForEvent('download').then(async (download) => {
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
});
assert.ok(projectArchive.includes('project.json') && projectArchive.includes('images/1.heic'));
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(300);
await page.setInputFiles('#project-file', {
  name: 'project.zip',
  mimeType: 'application/zip',
  buffer: projectArchive,
});
await page.waitForTimeout(800);
assert.deepEqual(await save('#export-atlas'), before8);
await page.click('#map');
assert.equal(await page.locator('#map-panel li').count(), 1);
await page.click('#map');
await page.click('#undo'); // back to the project that was open before
assert.notDeepEqual(await save('#export-atlas'), before8);
await page.click('#redo');

// Replacing the input picture keeps selections, painting and filters.
await page.click('#atlas-reset');
await tap(32, 32);
const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.click('#replace')]);
await picker.setFiles(await fixture('blue.png'));
await page.waitForTimeout(500);
const swapped = await sample();
isColor(swapped[2], [255, 255, 0, 255]); // blue, inverted by the filter
await page.click('#undo');
assert.deepEqual(await save('#export-atlas'), before8);

// The rectangle button uses the visible part of the image; outputs take the shape of their
// selection; a whole side can be dragged.
await page.reload();
await page.setInputFiles('#files', [await fixture('quadrants.png')]);
await page.waitForTimeout(500);
const paneA = await page.locator('#source').boundingBox();
await page.mouse.move(paneA.x + paneA.width * 0.25, paneA.y + paneA.height * 0.25);
await page.mouse.wheel(0, -900);
await page.click('#rectangle');
assert.ok(Number(await page.inputValue('#texture-width')) < 30, 'sized to the zoomed view');
await page.click('#atlas-reset');
await fill('#texture-width', 40);
await fill('#texture-height', 10);
const boxOf9 = async () => {
  await page.click('#map');
  await page.click('#region-auto');
  await page.locator('#map-panel li button').last().click();
  const values = [];
  for (const key of ['w', 'h']) values.push(Number(await page.inputValue(`#region-${key}`)));
  await page.click('#undo');
  await page.click('#map');
  return values;
};
assert.deepEqual(await boxOf9(), [40, 10]);
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
const at9 = async (x, y) => {
  const box = await page.locator('#atlas').boundingBox();
  const zoom = (Math.min(box.width, box.height) / 64) * 0.92;
  return [box.x + box.width / 2 + (x - 32) * zoom, box.y + box.height / 2 + (y - 32) * zoom];
};
await page.mouse.click(...(await at9(20, 5)));
await page.click('#distort');
await page.mouse.move(...(await at9(20, 10))); // middle of the bottom side
await page.mouse.down();
await page.mouse.move(...(await at9(20.5, 30)), { steps: 4 });
await page.mouse.up();
assert.equal(await page.inputValue('#output-width'), '40');
assert.equal(await page.inputValue('#output-height'), '30');
await page.screenshot({ path: 'dist/screenshot_sides.png' });
await page.click('#distort');

// Text and shape layers, with color, outline and editing.
await page.reload();
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
await page.click('#layers');
const addShape = async (label) => {
  await page.click('#layer-shape');
  await inside('#menu');
  await page.click(`#menu button >> text="${label}"`);
};
await addShape('Ellipse');
assert.equal(await page.isVisible('#content-settings'), true);
assert.equal(await page.isVisible('#content-text'), false);
const shape = async () =>
  (
    await inspect(await save('#export-atlas'), [
      [32, 32],
      [18, 18],
      [17, 32],
    ])
  ).pixels;
let dots = await shape();
assert.equal(dots[0][3], 255, 'center of the ellipse');
assert.equal(dots[1][3], 0, 'corner of its box stays empty');
await page.click('#content-color');
await inside('#picker');
await page.fill('#picker .code input', '#00ff00');
await page.press('#picker .code input', 'Enter');
isColor((await shape())[0], [0, 255, 0, 255]);
await fill('#content-outline', 4);
dots = await shape();
assert.equal(dots[0][3], 0, 'only the outline');
isColor(dots[2], [0, 255, 0, 255]);
await page.click('#layer-delete');
await addShape('Text');
await page.fill('#content-text', 'IIII');
await page.click('#content-bold');
await page.click('#content-font');
await page.click('#menu button >> text="Mono"');
const inked = async () => {
  const png = await save('#export-atlas');
  const all = [];
  for (let x = 14; x < 50; x++) all.push([x, 32]);
  return (await inspect(png, all)).pixels.filter((p) => p[3] > 128).length;
};
assert.ok((await inked()) > 3, 'text drawn');
await page.fill('#content-text', '');
assert.equal(await inked(), 0);
await page.click('#undo');
assert.ok((await inked()) > 3, 'typing is undoable');
assert.equal(await page.locator('#layers-panel li .name').first().textContent(), 'IIII');
await page.screenshot({ path: 'dist/screenshot_text.png' });
await page.click('#layers');

// With the lock on, one side of an output follows the other.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#texture-width', 40);
await fill('#texture-height', 10);
await page.click('#atlas-reset');
const paper11 = await page.locator('#atlas').boundingBox();
await page.mouse.move(paper11.x + 2, paper11.y + 2);
await page.mouse.down();
await page.mouse.move(paper11.x + paper11.width - 2, paper11.y + paper11.height - 2, { steps: 3 });
await page.mouse.up();
const outputSize = async () => [
  await page.inputValue('#output-width'),
  await page.inputValue('#output-height'),
];
await page.click('#lock-size');
await fill('#output-width', 80);
assert.deepEqual(await outputSize(), ['80', '20']);
await fill('#output-height', 40);
assert.deepEqual(await outputSize(), ['160', '40']);
// Locked, it also keeps its size when the input selection changes.
await fill('#texture-width', 20);
assert.deepEqual(await outputSize(), ['160', '40']);
await page.click('#lock-size');
await fill('#output-width', 50);
assert.deepEqual(await outputSize(), ['50', '40']);

// A name being typed stays with its layer when the canvas is pressed.
const layerName = page.locator('#layers-panel ol input');
const editName = async () => {
  await page.waitForTimeout(450);
  await page.locator('#layers-panel li .name').first().dblclick();
};
await page.click('#layers');
await editName();
await layerName.fill('Kept');
await page.mouse.click(paper11.x + paper11.width / 2, paper11.y + paper11.height - 3);
assert.equal(await page.locator('#layers-panel li .name').first().textContent(), 'Kept');
await page.click('#undo');
await page.click('#layers');
await page.click('#map');
await page.click('#region-add');
await page.fill('#region-name', 'typed');
await page.mouse.click(paper11.x + 3, paper11.y + paper11.height - 3);
assert.equal(await page.locator('#map-panel li button').last().textContent(), 'typed');
await page.click('#undo');
await page.click('#undo');
await page.click('#map');
await page.mouse.move(paper11.x + 2, paper11.y + 2);
await page.mouse.down();
await page.mouse.move(paper11.x + paper11.width - 2, paper11.y + paper11.height - 2, { steps: 3 });
await page.mouse.up();

// Layers can be renamed; an empty name brings the automatic one back.
await page.click('#layers');
await editName();
assert.equal(await layerName.getAttribute('placeholder'), '1.1 red.png');
await layerName.fill('Door');
await layerName.press('Enter');
assert.equal(await page.locator('#layers-panel li .name').first().textContent(), 'Door');
await page.click('#undo');
assert.equal(await page.locator('#layers-panel li .name').first().textContent(), '1.1 red.png');
await page.click('#layers');

// Region fields can each be linked to a layer.
await page.click('#map');
await page.click('#region-add');
await page.click('#region-link-w');
await inside('#menu');
await page.click('#menu button >> text="1.1 red.png"');
assert.equal(await page.inputValue('#region-w'), '50');
assert.equal(await page.isDisabled('#region-w'), true);
assert.equal(await page.isDisabled('#region-h'), false);
await page.click('#region-link-all');
await page.click('#menu button >> text="1.1 red.png"');
assert.equal(await page.inputValue('#region-h'), '40');
await page.click('#map');
await page.mouse.click(paper11.x + 2, paper11.y + 2);
await page.mouse.move(paper11.x + 2, paper11.y + 2);
await page.mouse.down();
await page.mouse.move(paper11.x + paper11.width - 2, paper11.y + paper11.height - 2, { steps: 3 });
await page.mouse.up();
await fill('#output-width', 70);
await page.click('#map');
await page.locator('#map-panel li button').first().click();
assert.equal(await page.inputValue('#region-w'), '70', 'follows the layer');
await page.click('#region-link-x');
await page.click('#menu button >> text="No link"');
assert.equal(await page.isDisabled('#region-x'), false);
await inside('#map-panel');
await page.screenshot({ path: 'dist/screenshot_links.png' });
await page.click('#map');

// Packing that resizes the atlas leaves the layers at their size.
await page.click('#pack-resize');
assert.equal(await page.inputValue('#atlas-width'), '70');
assert.equal(await page.inputValue('#atlas-height'), '40');

// One to one mapping, rectangle and automatic cuts, and merging down with effects.
await page.reload();
await page.setInputFiles('#files', [await fixture('quadrants.png')]);
await page.waitForTimeout(500);
await page.click('#rectangle');
await fill('#atlas-width', 128);
await fill('#atlas-height', 64);
await fill('#texture-width', 64);
await fill('#texture-height', 64);
await page.click('#atlas-reset');
const at12 = async (x, y) => {
  const box = await page.locator('#atlas').boundingBox();
  const zoom = Math.min(box.width / 128, box.height / 64) * 0.92;
  return [box.x + box.width / 2 + (x - 64) * zoom, box.y + box.height / 2 + (y - 32) * zoom];
};
await page.click('#map');
await page.click('#map');
await page.mouse.click(...(await at12(10, 10)));
await fill('#output-width', 64);
await fill('#output-height', 64);
const probe12 = async () =>
  (
    await inspect(await save('#export-atlas'), [
      [16, 16],
      [80, 16],
      [112, 16],
      [80, 48],
    ])
  ).pixels;
// Automatic selection of the red quadrant, then a rectangle cut moved to the free half.
await page.click('#wand');
await fill('#tolerance', 10);
await page.mouse.click(...(await at12(16, 16)));
assert.deepEqual(
  [await page.inputValue('#output-width'), await page.inputValue('#output-height')],
  ['32', '32'],
);
assert.equal(await page.locator('#wand.active').count(), 0, 'the tool is left after a cut');
await page.click('#undo');
await page.click('#cut-rect');
await page.mouse.move(...(await at12(0, 0)));
await page.mouse.down();
await page.mouse.move(...(await at12(64, 32)), { steps: 4 });
await page.mouse.up();
assert.deepEqual(
  [await page.inputValue('#output-width'), await page.inputValue('#output-height')],
  ['64', '32'],
);
await page.mouse.move(...(await at12(32, 16)));
await page.mouse.down();
await page.mouse.move(...(await at12(96, 16)), { steps: 6 });
await page.mouse.up();
const seen = await probe12();
isColor(seen[1], colors[0]);
isColor(seen[2], colors[1]);
assert.equal(seen[3][3], 0);

// Automatic mapping: one region per layer, with its name, kept up to date.
await page.click('#map');
await page.click('#region-map');
const regionNames = () => page.locator('#map-panel li button').allTextContents();
assert.deepEqual(await regionNames(), ['1.1 quadrants.png', 'Cutout']);
await page.click('#region-map');
assert.equal(await page.locator('#map-panel li').count(), 2, 'mapping again replaces');
await page.locator('#map-panel li button').last().click();
assert.equal(await page.inputValue('#region-h'), '32');
assert.equal(await page.isDisabled('#region-x'), true);
assert.equal(await page.isDisabled('#region-name'), true);
await page.click('#map');
await page.click('#layers');
await page.locator('#layers-panel li .name').first().click();
await page.locator('#layers-panel li .name').first().dblclick();
await page.locator('#layers-panel ol input').fill('Stairs');
await page.locator('#layers-panel ol input').press('Enter');
await page.click('#layer-duplicate');
await page.click('#map');
assert.deepEqual(await regionNames(), ['1.1 quadrants.png', 'Stairs', 'Stairs_2']);
await page.click('#layers');
await page.locator('#layers-panel li .name').first().click(); // the copy, on top
await page.click('#layer-delete');
await page.click('#map');
assert.deepEqual(await regionNames(), ['1.1 quadrants.png', 'Stairs']);
for (let i = 0; i < 3; i++) await page.click('#undo'); // deletion, duplication, name
await page.click('#map');

// Merging bakes the filter of the upper layer and keeps the picture.
await page.click('#layers');
await page.locator('#layers-panel li .name').first().click();
await page.click('#add-filter');
await page.click('#menu button >> text="Invert"');
const beforeMerge = await probe12();
await page.click('#layer-merge');
assert.equal(await page.locator('#layers-panel ol li').count(), 1);
assert.equal(await page.locator('#filters li').count(), 0);
const afterMerge = await probe12();
afterMerge.forEach((pixel, i) => isColor(pixel, beforeMerge[i]));
assert.equal(await page.isDisabled('#layer-merge'), true);
await page.screenshot({ path: 'dist/screenshot_merge.png' });
assert.ok((await save('#export-textures')).includes('layer-1.png'), 'merged layers are exported');
await page.click('#undo');
assert.equal(await page.locator('#layers-panel ol li').count(), 2);
await page.click('#redo');
(await probe12()).forEach((pixel, i) => isColor(pixel, beforeMerge[i]));
await page.click('#layers');

// Erasing the border of the selected layer never moves on to the layer below.
await page.reload();
await page.setInputFiles('#files', [await fixture('red.png')]);
await page.waitForTimeout(400);
await page.click('#rectangle');
await fill('#atlas-width', 64);
await fill('#atlas-height', 64);
await page.click('#atlas-reset');
const at13 = async (x, y) => {
  const box = await page.locator('#atlas').boundingBox();
  const zoom = (Math.min(box.width, box.height) / 64) * 0.92;
  return [box.x + box.width / 2 + (x - 32) * zoom, box.y + box.height / 2 + (y - 32) * zoom];
};
await page.click('#layers');
await page.click('#layer-new'); // covers the whole atlas, below after reordering
await page.click('#layers');
await page.click('#paint');
await page.click('#paint-color');
await page.fill('#picker .code input', '#0000ff');
await page.press('#picker .code input', 'Enter');
await fill('#brush', 80);
await page.mouse.click(...(await at13(32, 32)));
await page.click('#paint');
await page.click('#layers');
await page.click('#to-back');
await page.locator('#layers-panel li .name').first().click(); // the red square, on top
await page.click('#layers');
const colorAt = async (x, y) => (await inspect(await save('#export-atlas'), [[x, y]])).pixels[0];
const under13 = await colorAt(48, 16);
isColor(under13, [0, 0, 255, 255]);
isColor(await colorAt(31, 16), [255, 0, 0, 255]);
await page.click('#erase');
await fill('#brush', 8);
await page.mouse.click(...(await at13(34, 16))); // just right of the 32 px square
isColor(await colorAt(31, 16), [0, 0, 255, 255]); // erased: the blue below shows
isColor(await colorAt(48, 16), under13); // the layer below is untouched
await page.click('#erase');

// Rows are reordered by dragging them.
{
  await page.reload();
  await page.click('#layers');
  await page.click('#layer-new');
  await page.click('#layer-new');
  await page.click('#layer-new');
  const order = () => page.locator('#layers-panel li .name').allTextContents();
  const startOrder = await order();
  const rowBox = (i) => page.locator('#layers-panel ol li').nth(i).boundingBox();
  const [top, bottom] = [await rowBox(0), await rowBox(2)];
  await page.mouse.move(top.x + 80, top.y + top.height / 2);
  await page.mouse.down();
  await page.mouse.move(bottom.x + 80, bottom.y + bottom.height - 2, { steps: 5 });
  await page.mouse.up();
  assert.deepEqual(await order(), [startOrder[1], startOrder[2], startOrder[0]]);
  await page.click('#undo');
  assert.deepEqual(await order(), startOrder);
  await page.click('#layers');
}

// A focused field shows the limited value while it is stepped.
await page.focus('#padding');
await page.hover('#padding');
await page.mouse.wheel(0, 100);
await page.waitForTimeout(100);
assert.equal(await page.inputValue('#padding'), '0');

// Phone sized screen: one panel at a time, switched by tabs, with no horizontal overflow.
assert.equal(await page.isVisible('#tab-atlas'), false);
await page.setViewportSize({ width: 390, height: 780 });
await page.click('#tab-source');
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
// Regions grouped into files: one cropped picture and one metadata file per group.
{
  await page.click('#map');
  const boxes = page.locator('#map-panel li input[type=checkbox]');
  while ((await boxes.count()) < 2) await page.click('#region-add');
  await boxes.nth(0).check();
  await page.fill('#file-name', 'box one');
  await page.click('#file-group');
  await boxes.nth(1).check();
  await page.click('#file-group');
  assert.deepEqual(await page.locator('#map-panel li small').allTextContents(), [
    'box_one',
    'file_2',
  ]);
  await page.click('#uv-format');
  await page.click('#menu button >> text="JSON (UV)"');
  await page.click('#image-format');
  await page.click('#menu button >> text="PNG"');
  const archive = await save('#export-files');
  const entries = await unzip(new Uint8Array(archive));
  const names = [...entries.keys()];
  assert.equal(names.length, 4, String(names));
  assert.deepEqual(names.slice(2), ['file_2.png', 'file_2.json']);
  const [picture, metadata] = entries.values();
  const { image, size, regions } = JSON.parse(new TextDecoder().decode(metadata));
  assert.equal(image, 'box_one.png');
  assert.deepEqual([regions[0].x, regions[0].y], [0, 0]);
  // PNG header: width and height of the cropped picture.
  const header = Buffer.from(picture);
  assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], [size.w, size.h]);
  await page.screenshot({ path: 'dist/files.png' });
  await page.click('#map');
}

// A DNG is developed from its raw data, rotated, and saved in projects byte for byte.
{
  const dng = Buffer.from(makeDng(48, 32, () => [850, 850, 850], 6));
  await page.setInputFiles('#files', { name: 'shot.dng', mimeType: '', buffer: dng });
  await page.waitForTimeout(500);
  await page.click('#project');
  const archive = await save('#menu button >> text="Export project (ZIP)"');
  const entries = await unzip(new Uint8Array(archive));
  const { document: saved } = JSON.parse(new TextDecoder().decode(entries.get('project.json')));
  const image = saved.images.at(-1);
  assert.deepEqual([image.name, image.width, image.height], ['shot.dng', 32, 48]);
  assert.ok(dng.equals(Buffer.from(entries.get(image.file))));
}

// A lower preview resolution only changes what the input panel draws.
{
  await page.setInputFiles('#files', {
    name: 'wide.dng',
    mimeType: '',
    buffer: Buffer.from(makeDng(1200, 800, () => [850, 850, 850])),
  });
  await page.waitForTimeout(500);
  await page.click('#preview-limit');
  await page.click('#menu button >> text="512 px"');
  assert.equal(await page.textContent('#preview-limit'), '512 px');
  await page.click('#project');
  const archive = await save('#menu button >> text="Export project (ZIP)"');
  const entries = await unzip(new Uint8Array(archive));
  const { document: saved } = JSON.parse(new TextDecoder().decode(entries.get('project.json')));
  assert.deepEqual([saved.images.at(-1).width, saved.images.at(-1).height], [1200, 800]);
  await page.click('#preview-limit');
  await page.click('#menu button >> text="Full"');
}

await page.screenshot({ path: 'dist/screenshot.png' });
assert.deepEqual(errors, []);
assert.deepEqual(
  requests.filter((url) => !/^(file|data|blob):/.test(url)),
  [],
);
await browser.close();
console.log('e2e passed');
