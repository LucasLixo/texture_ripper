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
- **Filters:** standard filters per layer, plus custom WGSL shaders (WebGPU) with a text editor
  and import / export of `.wgsl` files.
- **UV map:** name the regions of the atlas and export their metadata in several formats.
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

Outputs keep the proportions of their selection until you stretch them. With the lock between the
output width and height on, that layer keeps its proportions: changing one side changes the other,
and changes to the input selection do not resize it. In distort mode, the
square handles move a whole side. The rectangle button adds a selection in the part of the image
on screen.

Drag the divider between input and output to give one side more room; double click it or use its
button to center it again. In mouse mode the **Speed** slider slows the cursor down.

The part of a layer outside the atlas is shown faded, because it will not be exported. Rotate
with the top handle, the angle field or the 90 degree buttons, around the anchor chosen in the
anchor button: nine positions of the layer, or a free point.

The ruler button (G) shows rulers. Drag from a ruler to create a guide, drag it back to remove
it, or click the ruler corner to remove all; layers snap to guides. The preview button (V) shows
the atlas full screen, cut as it will be exported.

### 3. Layers and painting

- The layers button lists every layer to change order, blend mode, opacity and visibility, to
  duplicate, or to add an empty layer that can be painted anywhere.
- A duplicated output counts in **Outputs** of its selection. Lowering that number removes the
  newest ones first.
- The brush and the eraser change the selected layer, or the top one under the pointer. "Clear
  painting and erasing" removes both.
- The color picker shows HEX, HEX8, RGB, RGBA, HSL or HSLA with a copy button.

The stamp button (C) copies what is visible in the atlas, from any layer that is not hidden: tap
the point to copy from, then paint on the layer to fill; use Alt+click or the target button to pick a new source. With rulers on, the precision
button (or Shift) makes guides move ten times slower.

The shape button of the layers panel adds a text or a shape layer. Change its color, outline,
font and text in the same panel; move, resize, rotate and filter it like any layer.

In the layers panel, double click (or double tap) a name to rename it, and drag a row to reorder it
(on touch, hold first).

The layers panel can merge a layer with the one below it; filters, painting, opacity and blend
modes are baked into the result. Two tools make a new layer out of what the atlas shows: drag a
rectangle, or click with the automatic selection (W), which takes the connected pixels within the
tolerance (100 takes the whole object). In the UV map, the automatic mapping button keeps one linked region per
layer, named like it, as layers are added, moved, renamed or removed; deleting one of those regions
turns it off.

### 4. Filters and custom shaders

In the layers panel, **Filter** adds a filter to the selected layer: brightness, contrast,
saturation, hue, grayscale, sepia, invert, posterize, threshold, noise, blur, sharpen or pixelate.
Filters apply in the order listed.

**New custom shader** opens the editor with a WGSL template. Write an `effect()` function and
press Apply; compile errors show their line and column. Shaders can be imported from and exported
to `.wgsl` files. They need a browser with WebGPU. In Chrome or Brave on Linux it may have to be
enabled in `chrome://flags/#enable-unsafe-webgpu` and `#enable-vulkan`.

```wgsl
fn effect(uv: vec2f, color: vec4f) -> vec4f {
  return vec4f(1.0 - color.rgb, color.a);
}
```

### 5. UV map

The map button (U) switches the atlas to region editing: drag to create a region, drag it to move,
drag its corners to resize, or create one region per output. Regions snap to the edges of the
layers. Each of X, Y, width and height can be linked to a layer (the link button next to the
field), so the region follows it. Metadata can be exported as JSON (normalized UV), TexturePacker JSON, Sparrow / Starling
XML, libGDX atlas, CSV or CSS sprites, and imported from JSON, XML or CSV.

### 6. Export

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
| U                    | UV map                |
| V                    | Full screen preview   |
| G                    | Rulers and guides     |
| ] / [                | Layer up / down       |
| P                    | Auto pack             |
| F / D                | Save atlas / textures |
| M                    | Mouse mode            |
| 0                    | Fit views             |
| Esc                  | Clear selection       |
| Ctrl+Z / Ctrl+Y      | Undo / redo           |
| Space or middle drag | Pan (wheel zooms)     |

## Formats

| Direction | Formats                                                                                     |
| --------- | ------------------------------------------------------------------------------------------- |
| Input     | PNG, JPEG, WebP, GIF, BMP, ICO, AVIF (browser support), SVG, TIFF (first page), HEIC / HEIF |
| Output    | PNG, JPEG, WebP, TIFF, BMP                                                                  |

## Develop

```sh
mise run dev       # rebuild on change
mise run check     # lint, unit tests, build, ASCII check
mise run e2e-setup # once: download the headless browser
mise run e2e       # test the built file, offline
mise run banner    # render docs/banner.png (needs the headless browser)
```

The project button exports everything (input images, selections, layers, painting, filters,
shaders, regions, guides and settings) to one ZIP, and imports it back. The replace button swaps
an input picture for a newer version and keeps its selections.

See [CHANGELOG.md](CHANGELOG.md) for the history of changes.

Layout: `src/core` (math and document model, no DOM), `src/io` (decoding and export),
`src/ui` (views), `test`, `scripts`.

Conventions: ES2024 (ECMAScript 15) modules, lower_case file names, ASCII only, English code
and comments, ESLint and Prettier.

## License

[MIT](LICENSE) for the code of this project.

The built file also inlines libheif-js (**LGPL-3.0**), utif2 (MIT) and Google Material Design
Icons (Apache-2.0).

Inspired by Raycastly Texture Ripper and the Shoebox texture ripper.
