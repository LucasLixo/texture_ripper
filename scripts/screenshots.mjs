// Renders the README screenshots. The demo photos and project are generated here, so that no
// real picture is needed. Run after a build: `mise run screenshots`.
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { gridLayout } from '../src/core/layout.js';
import {
  addContentLayer,
  addImage,
  addSelection,
  addShader,
  createDocument,
  startAutoMap,
  textureSize,
} from '../src/core/model.js';
import { pack } from '../src/core/pack.js';
import { rectQuad } from '../src/core/quad.js';
import { SHADER_TEMPLATE } from '../src/core/shader.js';
import { warpToQuad } from '../src/core/warp.js';
import { zip } from '../src/io/zip.js';

const OUT = 'docs/screenshots';
const APP = pathToFileURL(resolve('dist/texture_ripper.html')).href;
const PHOTO = { width: 1200, height: 900 };

const points = (list) => list.map(([x, y]) => ({ x, y }));
// Faces of the demo photos: where each flat texture sits in its picture.
const CRATE = [
  {
    name: 'front',
    quad: points([
      [250, 330],
      [720, 390],
      [700, 790],
      [268, 690],
    ]),
  },
  {
    name: 'side',
    quad: points([
      [720, 390],
      [975, 255],
      [940, 610],
      [700, 790],
    ]),
  },
  {
    name: 'lid',
    quad: points([
      [250, 330],
      [540, 205],
      [975, 255],
      [720, 390],
    ]),
  },
];
const WALL = [
  {
    name: 'wall',
    quad: points([
      [90, 110],
      [1110, 210],
      [1090, 720],
      [110, 830],
    ]),
  },
];
const POSTER = {
  name: 'poster',
  quad: points([
    [430, 290],
    [760, 320],
    [752, 610],
    [436, 625],
  ]),
};

// Flat textures drawn with canvas calls, returned as raw pixels.
const drawTextures = (page) =>
  page.evaluate(() => {
    const make = (w, h, draw) => {
      const canvas = new OffscreenCanvas(w, h);
      const c = canvas.getContext('2d');
      draw(c, w, h);
      return { width: w, height: h, data: Array.from(c.getImageData(0, 0, w, h).data) };
    };
    const planks = (base, dark) => (c, w, h) => {
      c.fillStyle = base;
      c.fillRect(0, 0, w, h);
      c.strokeStyle = dark;
      for (let y = 0; y < h; y += h / 5) {
        c.lineWidth = 5;
        c.strokeRect(0, y, w, h / 5);
        c.lineWidth = 1.5;
        for (let k = 1; k < 4; k++) {
          c.beginPath();
          c.moveTo(0, y + (k * h) / 20);
          c.bezierCurveTo(
            w / 3,
            y + (k * h) / 20 - 6,
            (2 * w) / 3,
            y + (k * h) / 20 + 6,
            w,
            y + (k * h) / 20,
          );
          c.stroke();
        }
      }
      c.lineWidth = 26;
      c.strokeRect(13, 13, w - 26, h - 26);
    };
    const label = (text) => (c, w, h) => {
      planks('#b8834a', '#6d4522')(c, w, h);
      c.fillStyle = '#2d1c0c';
      c.font = `bold ${w / 8}px sans-serif`;
      c.textAlign = 'center';
      c.fillText(text, w / 2, h / 2);
      c.font = `${w / 16}px sans-serif`;
      c.fillText('HANDLE WITH CARE', w / 2, h * 0.68);
    };
    const bricks = (c, w, h) => {
      c.fillStyle = '#c9b294';
      c.fillRect(0, 0, w, h);
      const bh = h / 10;
      const bw = w / 7;
      for (let row = 0; row < 10; row++) {
        for (let i = -1; i < 8; i++) {
          c.fillStyle = ['#8c4433', '#7d3b2c', '#96503a'][(row * 3 + i + 9) % 3];
          c.fillRect((i + (row % 2) / 2) * bw + 4, row * bh + 4, bw - 8, bh - 8);
        }
      }
    };
    const poster = (c, w, h) => {
      c.fillStyle = '#f2e8d5';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#1a5fb4';
      c.fillRect(20, 20, w - 40, h * 0.55);
      c.fillStyle = '#ffd33d';
      c.beginPath();
      c.arc(w / 2, h * 0.32, h * 0.17, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#c0392b';
      c.font = `bold ${h / 7}px sans-serif`;
      c.textAlign = 'center';
      c.fillText('SUMMER', w / 2, h * 0.76);
      c.fillText('FAIR', w / 2, h * 0.9);
    };
    return {
      front: make(480, 420, label('CRATE 01')),
      side: make(360, 420, planks('#9a6a3a', '#5a3819')),
      lid: make(480, 300, planks('#c99a62', '#7a5128')),
      wall: make(900, 500, bricks),
      poster: make(330, 310, poster),
    };
  });

// Projects the textures into a picture and returns it as PNG bytes.
async function photo(page, textures, faces, background) {
  const layers = faces.map((face) => {
    const texture = { ...textures[face.name], data: textures[face.name].data };
    const image = warpToQuad(texture, face.quad);
    return { ...image, data: Array.from(image.data) };
  });
  const url = await page.evaluate(
    ([size, colors, parts]) => {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, size);
      const c = canvas.getContext('2d');
      const gradient = c.createLinearGradient(0, 0, 0, size.height);
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(1, colors[1]);
      c.fillStyle = gradient;
      c.fillRect(0, 0, size.width, size.height);
      for (const { x, y, width, height, data } of parts) {
        const part = new OffscreenCanvas(width, height);
        part
          .getContext('2d')
          .putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
        c.drawImage(part, x, y);
      }
      return canvas.toDataURL('image/png');
    },
    [PHOTO, background, layers],
  );
  return Buffer.from(url.split(',')[1], 'base64');
}

// The demo project: selections on both photos, outputs packed, text, a shape and filters.
function project(pictures) {
  const doc = createDocument();
  const scenes = [
    ['crate.png', CRATE],
    ['wall.png', [...WALL, POSTER]],
  ];
  const outputs = [];
  for (const [name, faces] of scenes) {
    const image = addImage(doc, name, PHOTO.width, PHOTO.height);
    for (const face of faces) {
      const selection = addSelection(
        doc,
        image.id,
        face.quad.map((p) => ({ ...p })),
      );
      Object.assign(selection.outputs[0], { name: face.name });
      outputs.push({ selection, output: selection.outputs[0] });
    }
  }
  const sizes = outputs.map(({ selection }) => textureSize(selection));
  pack(sizes, doc.atlas, 12).forEach((spot, i) => {
    outputs[i].output.quad = rectQuad(spot.x, spot.y, spot.w, spot.h);
  });
  const text = addContentLayer(doc, {
    type: 'text',
    text: 'TEXTURE ATLAS',
    color: '#ffd33d',
    bold: true,
  });
  text.quad = rectQuad(40, 880, 560, 100);
  const star = addContentLayer(doc, { type: 'star', color: '#14fca9' });
  star.quad = rectQuad(700, 780, 220, 220);
  const shader = addShader(doc, 'Grayscale mix', SHADER_TEMPLATE);
  outputs[1].output.filters = [{ id: 9001, type: 'shader', shader: shader.id, value: 60 }];
  outputs[4].output.filters = [
    { id: 9002, type: 'sepia', value: 80 },
    { id: 9003, type: 'contrast', value: 120 },
  ];
  startAutoMap(doc);

  const images = doc.images.map((image, i) => ({ ...image, file: `images/${i + 1}.png` }));
  const data = { format: 'texture_ripper', version: 1, settings: {}, document: { ...doc, images } };
  const files = [
    { name: 'project.json', bytes: new TextEncoder().encode(JSON.stringify(data)) },
    ...pictures.map((bytes, i) => ({ name: images[i].file, bytes: new Uint8Array(bytes) })),
  ];
  return { archive: Buffer.concat(zip(files)), doc };
}

const browser = await chromium.launch({
  args: [
    '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader',
    '--use-webgpu-adapter=swiftshader',
    '--enable-features=Vulkan',
  ],
});
await mkdir(OUT, { recursive: true });

const studio = await browser.newPage();
const textures = await drawTextures(studio);
const pictures = [
  await photo(studio, textures, CRATE, ['#cfd8dc', '#78909c']),
  await photo(studio, { ...textures }, [...WALL, POSTER], ['#90caf9', '#5d6d7e']),
];
await studio.close();
const { archive, doc } = project(pictures);

async function open(options) {
  const context = await browser.newContext({ locale: 'en-US', ...options });
  const page = await context.newPage();
  await page.goto(APP);
  await page.setInputFiles('#project-file', {
    name: 'demo.zip',
    mimeType: 'application/zip',
    buffer: archive,
  });
  await page.waitForTimeout(2500);
  return page;
}

// Screen position of a point of a source photo, with the view as fitted.
async function onSource(page, index, point) {
  const cells = gridLayout(doc.images);
  const right = Math.max(...cells.map((c) => c.x + c.width));
  const left = Math.min(...cells.map((c) => c.x));
  const top = Math.min(...cells.map((c) => c.y));
  const bottom = Math.max(...cells.map((c) => c.y + c.height));
  const box = await page.locator('#source').boundingBox();
  const scale = Math.min(box.width / (right - left), box.height / (bottom - top)) * 0.92;
  const cell = cells[index];
  return [
    box.x + box.width / 2 + (cell.x + point[0] * cell.scale - (left + right) / 2) * scale,
    box.y + box.height / 2 + (cell.y + point[1] * cell.scale - (top + bottom) / 2) * scale,
  ];
}

const shot = async (page, name) => {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`${OUT}/${name}.png`);
};
const rowOf = (page, label) => page.locator('#layers-panel li .name', { hasText: label });

const desktop = await open({ viewport: { width: 1440, height: 820 } });
await desktop.click('#fit');
await desktop.mouse.click(...(await onSource(desktop, 0, [480, 540])));
await shot(desktop, 'desktop_workspace');

await desktop.click('#layers');
await rowOf(desktop, 'poster').click();
await shot(desktop, 'desktop_layers');

await desktop.click('#map');
await desktop.click('#rulers');
// Group the faces of the crate and the pictures of the wall into two export files.
for (const [file, names] of [
  ['crate', ['front', 'side', 'lid']],
  ['wall', ['wall', 'poster']],
]) {
  for (const name of names) {
    await desktop.locator('#map-panel li', { hasText: name }).first().locator('input').check();
  }
  await desktop.fill('#file-name', file);
  await desktop.click('#file-group');
}
await desktop.locator('#map-panel li button', { hasText: 'front' }).click();
await shot(desktop, 'desktop_uv_map');
await desktop.click('#rulers');
await desktop.click('#layers');
await rowOf(desktop, 'side').click();
await desktop.locator('#filters .code').click();
await desktop.waitForSelector('#shader-status:not(:empty)', { timeout: 30000 });
await shot(desktop, 'desktop_shader');
await desktop.close();

const phone = {
  viewport: { width: 390, height: 780 },
  deviceScaleFactor: 2,
  hasTouch: true,
  isMobile: true,
};
const mobile = await open(phone);
await shot(mobile, 'mobile_source');
await mobile.tap('#tab-atlas');
await mobile.tap('#layers');
await rowOf(mobile, 'TEXTURE ATLAS').tap();
await shot(mobile, 'mobile_layers');
await mobile.tap('#layers');

// Mouse mode: the stick moves the cursor over the atlas.
await mobile.tap('#mouse');
await mobile.waitForTimeout(300);
await mobile.tap('#atlas-reset');
const stick = await mobile.locator('#stick').boundingBox();
const center = [stick.x + stick.width / 2, stick.y + stick.height / 2];
await mobile.mouse.move(...center);
await mobile.mouse.down();
await mobile.mouse.move(center[0] + stick.width * 0.2, center[1] + stick.height * 0.12);
await mobile.waitForTimeout(500);
await mobile.mouse.up();
await shot(mobile, 'mobile_mouse_mode');
await browser.close();
