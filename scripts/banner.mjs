// Renders the 1280x640 banner used by the README and as the GitHub social preview.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { applyMatrix, homography } from '../src/core/geometry.js';

const WIDTH = 1280;
const HEIGHT = 640;

// A photo of a wall seen at an angle: the outline and grid of the selection.
const quad = [
  [120, 278],
  [470, 330],
  [455, 530],
  [95, 575],
];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const line = (a, b, style) =>
  `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" ${style}/>`;
const grid = [0.25, 0.5, 0.75]
  .map((t) => {
    const style = 'stroke="#3bbdff" stroke-width="2" opacity="0.6"';
    return (
      line(mix(quad[0], quad[1], t), mix(quad[3], quad[2], t), style) +
      line(mix(quad[0], quad[3], t), mix(quad[1], quad[2], t), style)
    );
  })
  .join('');
const corners = quad
  .map(
    ([x, y]) =>
      `<circle cx="${x}" cy="${y}" r="10" fill="#111" stroke="#14fca9" stroke-width="4"/>`,
  )
  .join('');

// Brick joints laid out on the flat wall and projected into the outline.
const wall = homography(quad.map(([x, y]) => ({ x, y })));
const at = (u, v) => {
  const p = applyMatrix(wall, u, v);
  return [p.x, p.y];
};
const joint = 'stroke="#d9c3a5" stroke-width="3"';
const ROWS = 10;
const bricks = Array.from({ length: ROWS }, (_, row) => {
  const [top, bottom] = [row / ROWS, (row + 1) / ROWS];
  const heads = [0, 1, 2, 3, 4]
    .map((i) => (i + (row % 2 ? 0.5 : 0)) / 5)
    .filter((u) => u > 0 && u < 1)
    .map((u) => line(at(u, top), at(u, bottom), joint))
    .join('');
  return line(at(0, top), at(1, top), joint) + heads;
}).join('');

// Flat tiles packed in the atlas.
const tile = (x, y, w, h, fill) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${fill})" stroke="#5f6368" stroke-width="2"/>`;

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#17181b"/><stop offset="1" stop-color="#22344f"/>
    </linearGradient>
    <pattern id="brick" width="80" height="40" patternUnits="userSpaceOnUse">
      <rect width="80" height="40" fill="#7d3b2c"/>
      <path d="M0 1H80M0 21H80M20 0V20M60 20V40" stroke="#d9c3a5" stroke-width="4"/>
    </pattern>
    <pattern id="wood" width="36" height="160" patternUnits="userSpaceOnUse">
      <rect width="36" height="160" fill="#9a6a3a"/>
      <path d="M1 0V160M12 20q6 40 0 80M24 60q-5 30 0 70" stroke="#6d4522" stroke-width="3" fill="none"/>
    </pattern>
    <pattern id="stone" width="90" height="70" patternUnits="userSpaceOnUse">
      <rect width="90" height="70" fill="#6f7479"/>
      <path d="M0 35L30 28L55 40L90 35M30 28L38 0M55 40L48 70" stroke="#454a4f" stroke-width="4" fill="none"/>
    </pattern>
    <pattern id="metal" width="40" height="40" patternUnits="userSpaceOnUse">
      <rect width="40" height="40" fill="#4b6372"/>
      <circle cx="8" cy="8" r="4" fill="#9fb6c4"/>
    </pattern>
    <pattern id="checker" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M0 0H40V40H0Z" fill="#303236"/><path d="M0 0H20V20H0ZM20 20H40V40H20Z" fill="#3c3f44"/>
    </pattern>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
  <g font-family="Inter, 'Segoe UI', 'DejaVu Sans', sans-serif" text-anchor="middle">
    <text x="640" y="130" font-size="92" font-weight="800" fill="#f1f3f4">Texture Ripper</text>
    <text x="640" y="190" font-size="30" fill="#9fc3ff">Perspective photos to flat textures and atlases, in one offline HTML file</text>
  </g>
  <polygon points="${quad.join(' ')}" fill="#7d3b2c"/>
  ${bricks}
  <polygon points="${quad.join(' ')}" fill="none" stroke="#3bbdff" stroke-width="4"/>
  ${grid}${corners}
  <path d="M545 425H690M655 385L698 425L655 465" fill="none" stroke="#14fca9" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="770" y="250" width="410" height="340" rx="10" fill="url(#checker)" stroke="#8ab4f8" stroke-width="4"/>
  ${tile(790, 270, 200, 140, 'brick')}${tile(1005, 270, 155, 140, 'stone')}
  ${tile(790, 425, 110, 145, 'wood')}${tile(915, 425, 130, 145, 'metal')}${tile(1060, 425, 100, 100, 'brick')}
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
await page.setContent(`<style>body { margin: 0 }</style>${svg}`);
await mkdir('docs', { recursive: true });
await page.screenshot({ path: 'docs/banner.png' });
await browser.close();
console.log('docs/banner.png written');
