# Texture Ripper

Extract flat textures from angled photos and arrange them in a texture atlas. The whole app
is a single HTML file that works offline, on desktop and mobile.

## Use

Build it (below) and open `dist/texture_ripper.html` in a browser.

1. Add images (button, drag and drop, or paste). They are placed in a grid that stays fixed.
2. Select a region: add a rectangle, or draw its four corners. Drag corners to match the
   perspective and drag the edge handles to follow curved edges (double click resets one).
3. Set how many outputs each selection produces, and its texture size.
4. In the atlas, move, resize, rotate, flip or distort each output. Corners resize (hold
   Shift for free resize); the Distort button or Ctrl+drag moves a single corner.
5. Save the atlas as PNG, or every output as a ZIP of PNG files.

Number fields accept arithmetic, such as `512 * 2`.

Formats: PNG, JPEG, WebP, GIF, BMP, ICO, AVIF, SVG, TIFF (first page) and HEIC/HEIF.
AVIF depends on browser support.

| Key                  | Action                |
| -------------------- | --------------------- |
| Q                    | Add images            |
| S / A                | Add rectangle / draw  |
| X or Delete          | Delete selected       |
| T                    | Distort corners       |
| P                    | Auto pack             |
| F / D                | Save atlas / textures |
| 0                    | Fit views             |
| Esc                  | Clear selection       |
| Ctrl+Z / Ctrl+Y      | Undo / redo           |
| Space or middle drag | Pan (wheel zooms)     |

## Develop

Requires [mise](https://mise.jdx.dev).

```sh
mise install       # pinned Node.js
mise run install   # dependencies
mise run build     # dist/texture_ripper.html
mise run dev       # rebuild on change
mise run check     # lint, unit tests, build, ASCII check
mise run e2e-setup # once: download the headless browser
mise run e2e       # test the built file, offline
```

Layout: `src/core` (math and document model, no DOM), `src/io` (decoding and export),
`src/ui` (views), `test`, `scripts`.

Conventions: ES2024 (ECMAScript 15) modules, lower_case file names, ASCII only, English code
and comments, ESLint and Prettier.

## Third party

The built file inlines libheif-js (LGPL-3.0), utif2 (MIT) and Google Material Design Icons
(Apache-2.0).

Inspired by Raycastly Texture Ripper and the Shoebox texture ripper.
