<div align="center">

# Texture Ripper

<img src="docs/banner.png" alt="Texture Ripper: perspective photos turned into flat textures and atlases" width="100%">

**Extract flat textures from angled photos and arrange them in a texture atlas.**<br>
One HTML file that works offline, on desktop and mobile.

![License: MIT](https://img.shields.io/badge/license-MIT-green)
![JavaScript ES2024](https://img.shields.io/badge/JavaScript-ES2024-f7df1e?logo=javascript&logoColor=black)
![Standalone HTML](https://img.shields.io/badge/build-standalone%20HTML-e34f26?logo=html5&logoColor=white)
![Works offline](https://img.shields.io/badge/works-offline-blue)
![Desktop and mobile](https://img.shields.io/badge/desktop%20%2B%20mobile-supported-8a2be2)
![HEIC and TIFF](https://img.shields.io/badge/input-HEIC%20%7C%20TIFF%20%7C%20SVG%20%2B%20more-informational)
![Languages](https://img.shields.io/badge/languages-en%20%7C%20pt%20%7C%20es-lightgrey)
![Tasks by mise](https://img.shields.io/badge/tasks-mise-5b4bdb)

</div>

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [How to use](#how-to-use)
- [Shortcuts](#shortcuts)
- [Formats](#formats)
- [Develop](#develop)
- [License](#license)

## Features

- **Fixed image grid:** imported images arrange themselves and never move by accident.
- **Perspective correction** with optional curved edges, or straight rectangles without distortion.
- **Several outputs per selection**, each moved, resized, rotated, flipped or distorted on its own.
- **Layers:** stacking order, blend modes (including add and subtract), opacity, visibility,
  duplicates and empty layers for painting.
- **Painting:** color brush and eraser, color picker with eyedropper and color codes.
- **Export:** the atlas or every texture as PNG, JPEG, WebP, TIFF or BMP.
- **Mobile:** tabbed layout, pinch to zoom and a mouse mode driven by an analog stick.
- **Undo and redo**, arithmetic in number fields, automatic language detection.

## Quick start

Requires [mise](https://mise.jdx.dev).

```sh
mise install       # pinned Node.js
mise run install   # dependencies
mise run build     # dist/texture_ripper.html
```

Then open `dist/texture_ripper.html` in a browser. No server and no network are needed.

## How to use

### 1. Add images and select regions

Use the add button, drag and drop, or paste. Then pick a tool on the image grid:

- **Straight rectangle:** drag from one corner to the opposite one. It stays a rectangle.
- **Perspective rectangle:** drag its corners to match the photo, and its edge handles to follow
  curved edges (double click resets one).
- **Draw:** click the four corners.

Set how many **Outputs** each selection produces, and its texture size.

### 2. Arrange the atlas

Move, resize, rotate, flip or distort each output. Corners resize (hold Shift for free resize);
the Distort button or Ctrl+drag moves a single corner. Auto pack arranges the outputs.

### 3. Layers and painting

- The layers button lists every layer to change order, blend mode, opacity and visibility, to
  duplicate, or to add an empty layer that can be painted anywhere.
- A duplicated output counts in **Outputs** of its selection. Lowering that number removes the
  newest ones first.
- The brush and the eraser change the selected layer, or the top one under the pointer. "Clear
  painting and erasing" removes both.
- The color picker shows HEX, HEX8, RGB, RGBA, HSL or HSLA with a copy button.

### 4. Export

Pick the format and save the atlas, or every output as a ZIP. JPEG and BMP have no transparency
and use the background color instead. Blend modes apply to the atlas, not to single textures.

### View and input

- The badge at the bottom right of each panel shows the zoom, has a camera tool and resets zoom
  and position. On the image grid it can also center one image.
- Dragging with the right button always moves the camera.
- Number fields accept arithmetic, such as `512 * 2`, and step with the mouse wheel or arrow keys
  (Shift for steps of ten).
- **Mouse mode** (touch screens): an analog stick moves a cursor, with Click, Hold (to drag) and
  Menu buttons. Fingers on the canvas then only pan and zoom.

## Shortcuts

| Key                  | Action                |
| -------------------- | --------------------- |
| Q                    | Add images            |
| R                    | Straight rectangle    |
| S / A                | Add rectangle / draw  |
| X or Delete          | Delete selected       |
| T                    | Distort corners       |
| B / E                | Paint brush / eraser  |
| L                    | Layers                |
| ] / [                | Layer up / down       |
| P                    | Auto pack             |
| F / D                | Save atlas / textures |
| M                    | Mouse mode            |
| 0                    | Fit views             |
| Esc                  | Clear selection       |
| Ctrl+Z / Ctrl+Y      | Undo / redo           |
| Space or middle drag | Pan (wheel zooms)     |

## Formats

| Direction | Formats                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| Input     | PNG, JPEG, WebP, GIF, BMP, ICO, AVIF (browser support), SVG, TIFF (first page), |
|           | HEIC / HEIF                                                                     |
| Output    | PNG, JPEG, WebP, TIFF, BMP                                                      |

## Develop

```sh
mise run dev       # rebuild on change
mise run check     # lint, unit tests, build, ASCII check
mise run e2e-setup # once: download the headless browser
mise run e2e       # test the built file, offline
mise run banner    # render docs/banner.png (needs the headless browser)
```

Layout: `src/core` (math and document model, no DOM), `src/io` (decoding and export),
`src/ui` (views), `test`, `scripts`.

Conventions: ES2024 (ECMAScript 15) modules, lower_case file names, ASCII only, English code
and comments, ESLint and Prettier.

## License

[MIT](LICENSE) for the code of this project.

The built file also inlines libheif-js (**LGPL-3.0**), utif2 (MIT) and Google Material Design
Icons (Apache-2.0).

Inspired by Raycastly Texture Ripper and the Shoebox texture ripper.
