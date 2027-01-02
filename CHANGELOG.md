# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1.0] - 2027-01-01

### Added

- DNG input: the camera raw data is developed (lens shading, white balance, color and
  exposure), and projects keep the original file.
- Input preview resolution setting: large pictures can be drawn with fewer pixels, while
  textures and exports still use every pixel.

## [1.0.0] - 2026-12-30

First release of the rewrite, built as a single offline HTML file.

### Added

- Source images in a fixed, automatic grid; PNG, JPEG, WebP, GIF, BMP, ICO, AVIF, SVG, TIFF and
  HEIC / HEIF input.
- Perspective selections with curved edges, straight rectangles and four point drawing.
- Several outputs per selection, with move, resize, rotate, flip and corner distortion.
- Atlas layers: order, visibility, opacity, blend modes (including add, subtract and divide),
  duplicates, deletion and empty paint layers.
- Color brush and eraser; color picker with eyedropper and color codes (HEX, RGB, RGBA, HSL).
- Standard filters per layer and custom WGSL filters (WebGPU) with a syntax highlighted editor,
  import and export.
- UV region map with metadata export (JSON, TexturePacker, Sparrow XML, libGDX, CSV, CSS) and
  import (JSON, XML, CSV).
- Full screen preview, rulers with guides, rotation anchors and faded display of what falls
  outside the atlas.
- Draggable divider between input and output, and adjustable mouse mode speed.
- Clone stamp that samples all visible layers, and precision mode for dragging guides.
- Project export and import as a ZIP with the input images, and replacement of an input image
  that keeps its selections.
- Side handles to distort an output, rectangles added in the visible area, and outputs that
  keep the proportions of their selection.
- Text and shape layers (rectangle, rounded, ellipse, triangle, star, line) with color and
  outline.
- Lock per layer to keep the proportions of an output, also when its selection changes.
- UV region fields can each be linked to a layer.
- Packing that resizes the atlas and keeps the layer sizes.
- Layers are renamed in place (double click or double tap) and reordered by dragging.
- Automatic UV mapping that follows the layers, merging with the layer below, and rectangle and
  automatic cuts that make new layers.
- Brush, eraser and stamp keep to the selected layer, also when pressed just outside it.
- Export of the atlas or a ZIP of textures as PNG, JPEG, WebP, TIFF or BMP.
- Zoom indicator, camera tools, image focus and right button panning.
- Mobile layout with tabs, pinch zoom and mouse mode with an analog stick.
- English, Portuguese and Spanish interface, detected automatically.
- Undo and redo; arithmetic and mouse wheel on number fields.
- MIT license, mise tasks, unit and browser tests.
- UV map: group regions into files and export one picture and one metadata file per group,
  with coordinates relative to that picture.
- README screenshots and release files with license notices and checksums.
