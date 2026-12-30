# Texture Ripper

Extract flat textures from angled photos and arrange them in a texture atlas. The whole app
is a single HTML file that works offline, on desktop and mobile.

## Use

Build it (below) and open `dist/texture_ripper.html` in a browser.

1. Add images (button, drag and drop, or paste). They are placed in a grid that stays fixed.
2. Select a region: drag a straight rectangle (no distortion), add a perspective rectangle, or
   draw its four corners. Drag corners to match the
   perspective and drag the edge handles to follow curved edges (double click resets one).
3. Set how many outputs each selection produces, and its texture size.
4. In the atlas, move, resize, rotate, flip or distort each output. Corners resize (hold
   Shift for free resize); the Distort button or Ctrl+drag moves a single corner.
5. Paint colors on an output with the brush, or erase parts of it. The color picker has an
   eyedropper that samples the images or the atlas, and shows the color as HEX, HEX8, RGB, RGBA,
   HSL or HSLA with a copy button. "Clear painting and erasing" undoes both.
6. Every output is a layer: the layers button (L) lists them to change the stacking order, blend
   mode (including subtract and divide), opacity and visibility, to duplicate them, or to add an
   empty layer to paint anywhere. A copy of an output counts in "Outputs" of its selection;
   lowering that number removes the newest copies first.
7. Pick the image format (PNG, JPEG, WebP, TIFF or BMP) and save the atlas, or every output
   as a ZIP. JPEG and BMP have no transparency and use the background color instead.

Number fields accept arithmetic, such as `512 * 2`, and step with the mouse wheel or the arrow
keys (Shift for steps of ten).

The badge at the bottom right of each panel shows the zoom level, has a camera tool (dragging
moves the view; dragging with the right button always does) and resets zoom and position. On the
image grid it can also center one imported image.

The interface follows the browser language (English, Portuguese or Spanish, English otherwise)
and can be changed with the language button.

On touch screens, mouse mode adds an analog stick that moves a cursor, with Click, Hold (to drag)
and Menu buttons. Fingers on the canvas then only pan and zoom.

Formats: PNG, JPEG, WebP, GIF, BMP, ICO, AVIF, SVG, TIFF (first page) and HEIC/HEIF.
AVIF depends on browser support.

| Key                  | Action                |
| -------------------- | --------------------- |
| Q                    | Add images            |
| R                    | Straight rectangle    |
| S / A                | Add rectangle / draw  |
| X or Delete          | Delete selected       |
| L                    | Layers                |
| ] / [                | Layer up / down       |
| T                    | Distort corners       |
| B                    | Paint brush           |
| E                    | Eraser                |
| M                    | Mouse mode            |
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

## License

[MIT](LICENSE).

## Third party

The built file inlines libheif-js (LGPL-3.0), utif2 (MIT) and Google Material Design Icons
(Apache-2.0).

Inspired by Raycastly Texture Ripper and the Shoebox texture ripper.
