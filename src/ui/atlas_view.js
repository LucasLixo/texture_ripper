// Right panel: the atlas, where outputs are moved, resized, rotated and distorted.
import { createStroke, toTexture } from '../core/eraser.js';
import { isPlain, layers, visibleLayers } from '../core/layers.js';
import {
  add,
  applyMatrix,
  bounds,
  dist,
  homography,
  isConvex,
  lerp,
  pointInPolygon,
  sub,
} from '../core/geometry.js';
import { findOutput } from '../core/model.js';
import {
  angleOf,
  center,
  pointAt,
  flipX,
  flipY,
  isParallelogram,
  rectQuad,
  rectify,
  rotate,
  scale,
  translate,
} from '../core/quad.js';
import { snapBox } from '../core/snap.js';
import { createCanvas, pixelColor } from '../io/decode.js';
import { addStamp, cropStamp, sampleAtlas } from '../io/stamps.js';
import { paintedTexture } from '../io/paint.js';
import { drawLayer, renderAtlas } from '../io/render.js';
import { t } from './i18n.js';
import { createRegionsTool } from './regions_tool.js';
import { createRulers } from './rulers.js';
import { cutRectangle, cutSimilar } from '../io/raster.js';
import { addGuide } from '../core/model.js';
import { createViewport, drawHandle, hitRadius, tracePolygon } from './viewport.js';

const ROTATE_OFFSET = 26;
const SNAP_ANGLE = (5 * Math.PI) / 180;
const MESH = 12;

// Perspective preview made of affine triangles; exports use an exact per-pixel warp.
function drawMesh(context, texture, quad) {
  const { canvas } = texture;
  const matrix = homography(quad);
  const map = (u, v) => applyMatrix(matrix, u, v);
  for (let row = 0; row < MESH; row++) {
    for (let col = 0; col < MESH; col++) {
      const uv = [
        [col, row],
        [col + 1, row],
        [col + 1, row + 1],
        [col, row + 1],
      ].map(([u, v]) => ({ u: u / MESH, v: v / MESH }));
      for (const [i, j, k] of [
        [0, 1, 2],
        [0, 2, 3],
      ]) {
        drawTriangle(context, canvas, [uv[i], uv[j], uv[k]], map);
      }
    }
  }
}

function drawTriangle(context, image, uvs, map) {
  const src = uvs.map(({ u, v }) => ({ x: u * image.width, y: v * image.height }));
  const dst = uvs.map(({ u, v }) => map(u, v));
  const [s1, s2] = [sub(src[1], src[0]), sub(src[2], src[0])];
  const [d1, d2] = [sub(dst[1], dst[0]), sub(dst[2], dst[0])];
  const det = s1.x * s2.y - s2.x * s1.y;
  const a = (d1.x * s2.y - d2.x * s1.y) / det;
  const b = (d1.y * s2.y - d2.y * s1.y) / det;
  const c = (d2.x * s1.x - d1.x * s2.x) / det;
  const d = (d2.y * s1.x - d1.y * s2.x) / det;
  const middle = {
    x: (dst[0].x + dst[1].x + dst[2].x) / 3,
    y: (dst[0].y + dst[1].y + dst[2].y) / 3,
  };
  context.save();
  // Grow the clip a little to hide the seams between triangles.
  tracePolygon(
    context,
    dst.map((p) => lerp(middle, p, 1.04)),
  );
  context.clip();
  context.transform(
    a,
    b,
    c,
    d,
    dst[0].x - a * src[0].x - c * src[0].y,
    dst[0].y - b * src[0].x - d * src[0].y,
  );
  context.drawImage(image, 0, 0);
  context.restore();
}

export function createAtlasView(canvas, app) {
  const { store, textures, ui } = app;
  let guides = null;
  // True while outputs are being edited: the cheap preview is used then.
  let live = false;
  let marquee = null;
  // Offscreen atlas, only needed while a layer has a blend mode.
  let composed = null;
  let composedState = [];
  // Pointer position, to outline the eraser brush.
  let hover = null;

  const brushing = () => ui.erase || ui.paint || ui.clone;

  // Marks where the stamp is copying from.
  function drawCloneSource(context, viewport) {
    const { cloneSource: from, cloneOffset: offset } = ui;
    if (!from) return;
    const at = offset && hover ? add(hover, offset) : from;
    drawAnchor(context, viewport.toScreen(at));
  }

  // The picture a clone stroke on `id` copies: what the atlas shows at the offset.
  function takeStamp(id) {
    const doc = store.snapshot();
    const { output } = findOutput(doc, id);
    // The target is sampled plain: its filters and opacity apply again to what is painted.
    Object.assign(output, { filters: [], opacity: 1, blend: 'source-over' });
    const item = findOutput(store.doc, id);
    const { width, height } = textures.of(item).canvas;
    const atlas = renderAtlas(doc, textures);
    const stamp = sampleAtlas(atlas, item.output.quad, ui.cloneOffset, width, height);
    return { stamp: addStamp(stamp), u: 0, v: 0, w: 1, h: 1 };
  }
  const selected = () => layers(store.doc).filter((item) => ui.outputIds.has(item.output.id));

  // Handle positions: the quad itself for one output, the bounding box for several.
  const frameOf = (items) => {
    if (items.length === 1) return items[0].output.quad;
    const box = bounds(items.flatMap((item) => item.output.quad));
    return rectQuad(box.x, box.y, box.w, box.h);
  };

  const rotateHandle = (frame) => {
    const points = frame.map((p) => view.toScreen(p));
    const top = lerp(points[0], points[1], 0.5);
    const out = sub(top, center(points));
    const length = Math.hypot(out.x, out.y) || 1;
    return {
      x: top.x + (out.x / length) * ROTATE_OFFSET,
      y: top.y + (out.y / length) * ROTATE_OFFSET,
    };
  };

  // Blending is expensive, so the composed atlas is kept until something in it changes:
  // panning, zooming and hovering only draw it again.
  function compose(visible, stale) {
    const { width, height, transparent, background } = store.doc.atlas;
    const state = [width, height, transparent, background];
    for (const item of visible) {
      const { id, quad, blend, opacity } = item.output;
      state.push(id, blend, opacity, ...quad.flatMap((p) => [p.x, p.y]));
      // A texture is a new object whenever its content changes.
      state.push(textures.layer(item, store.doc, stale));
    }
    const same =
      state.length === composedState.length && state.every((v, i) => v === composedState[i]);
    if (!same) {
      composed ??= createCanvas(1, 1);
      renderAtlas(store.doc, textures, composed, stale);
      composedState = state;
    }
    return composed;
  }

  const regions = createRegionsTool(app);
  const rulers = createRulers(app);

  // Pivot of rotations: a place relative to the selection, or a free point of the atlas.
  const anchorOf = (frame) => (ui.anchor.free ? ui.anchor.free : pointAt(frame, ui.anchor));

  const exceeds = ({ output }) => {
    const box = bounds(output.quad);
    const { width, height } = store.doc.atlas;
    return (
      box.x < -0.5 || box.y < -0.5 || box.x + box.w > width + 0.5 || box.y + box.h > height + 0.5
    );
  };

  // The part of the layers outside the atlas, faded: it will not be exported.
  function drawOutside(context, items, options) {
    const { width, height } = store.doc.atlas;
    context.save();
    context.beginPath();
    context.rect(-1e6, -1e6, 2e6, 2e6);
    context.rect(0, 0, width, height);
    context.clip('evenodd');
    for (const item of items) {
      const { quad, opacity } = item.output;
      const faded = { quad, opacity: opacity * 0.3, blend: 'source-over' };
      drawLayer(context, textures.layer(item, store.doc, options), faded);
    }
    context.restore();
  }

  function drawAnchor(context, p) {
    context.lineWidth = 3;
    for (const color of ['#000', '#fff']) {
      context.strokeStyle = color;
      context.beginPath();
      context.arc(p.x, p.y, 6, 0, Math.PI * 2);
      context.moveTo(p.x - 11, p.y);
      context.lineTo(p.x + 11, p.y);
      context.moveTo(p.x, p.y - 11);
      context.lineTo(p.x, p.y + 11);
      context.stroke();
      context.lineWidth = 1;
    }
  }

  function draw(context, viewport) {
    app.showZoom('atlas', viewport.scale);
    const { atlas } = store.doc;
    viewport.useWorld();
    if (atlas.transparent) {
      context.fillStyle = context.createPattern(app.checkerboard, 'repeat');
    } else {
      context.fillStyle = atlas.background;
    }
    context.fillRect(0, 0, atlas.width, atlas.height);
    const stale = { stale: app.dragging };
    const visible = visibleLayers(store.doc);
    const outside = visible.filter(exceeds);
    if (outside.length) drawOutside(context, outside, stale);
    context.save();
    context.beginPath();
    context.rect(0, 0, atlas.width, atlas.height);
    context.clip();
    if (visible.some(({ output }) => output.blend !== 'source-over')) {
      // Blend modes must not see the checkerboard: compose the atlas apart, as exported.
      context.drawImage(compose(visible, stale), 0, 0);
    } else {
      for (const item of visible) {
        const { output } = item;
        const texture = textures.layer(item, store.doc, stale);
        // The mesh preview has overlapping triangles, so it is only used for opaque layers.
        if (live && isPlain(output) && !isParallelogram(output.quad)) {
          drawMesh(context, texture, output.quad);
        } else drawLayer(context, texture, output);
      }
    }
    context.restore();
    if (outside.length) {
      // Outline of the limit, visible even under the layers that cross it.
      context.lineWidth = 1 / viewport.scale;
      context.strokeStyle = '#f28b82';
      context.strokeRect(0, 0, atlas.width, atlas.height);
    }
    viewport.useScreen();
    if (ui.panel === 'map') {
      regions.draw(context, viewport);
      rulers.draw(context, viewport);
      return;
    }
    if (ui.clone) drawCloneSource(context, viewport);
    if (brushing() && hover) {
      const p = viewport.toScreen(hover);
      context.beginPath();
      context.arc(p.x, p.y, (ui.brush / 2) * viewport.scale, 0, Math.PI * 2);
      context.lineWidth = 3;
      context.strokeStyle = '#000';
      context.stroke();
      context.lineWidth = 1;
      context.strokeStyle = '#fff';
      context.stroke();
    }
    const items = brushing() ? [] : selected();
    context.lineWidth = 1;
    context.strokeStyle = '#3bbdff';
    for (const { output } of items) {
      tracePolygon(
        context,
        output.quad.map((p) => viewport.toScreen(p)),
      );
      context.stroke();
    }
    if (items.length) {
      const frame = frameOf(items);
      const points = frame.map((p) => viewport.toScreen(p));
      tracePolygon(context, points);
      context.stroke();
      points.forEach((p) => drawHandle(context, p, ui.distort ? '#ff8844' : '#3bbdff'));
      if (ui.distort && items.length === 1) {
        midpoints(points).forEach((p) => drawHandle(context, p, '#ff8844', true));
      }
      drawHandle(context, rotateHandle(frame), '#14fca9');
      drawAnchor(context, viewport.toScreen(anchorOf(frame)));
    }
    if (guides) {
      context.strokeStyle = '#00a1ff';
      context.setLineDash([4, 4]);
      context.beginPath();
      if (guides.guideX !== null) {
        const { x } = viewport.toScreen({ x: guides.guideX, y: 0 });
        context.moveTo(x, 0);
        context.lineTo(x, canvas.clientHeight);
      }
      if (guides.guideY !== null) {
        const { y } = viewport.toScreen({ x: 0, y: guides.guideY });
        context.moveTo(0, y);
        context.lineTo(canvas.clientWidth, y);
      }
      context.stroke();
      context.setLineDash([]);
    }
    rulers.draw(context, viewport);
    if (marquee) {
      const a = viewport.toScreen(marquee);
      context.fillStyle = 'rgba(0, 120, 255, 0.25)';
      context.fillRect(a.x, a.y, marquee.w * viewport.scale, marquee.h * viewport.scale);
    }
  }

  // Applies `transform(originalQuad, world, event)` to every selected output while dragging.
  function edit(transform) {
    const before = store.snapshot();
    const origin = new Map(selected().map((i) => [i.output.id, structuredClone(i.output.quad)]));
    return {
      move(world, _, event) {
        live = true;
        for (const [id, quad] of origin) {
          const next = transform(quad, world, event);
          if (next) findOutput(store.doc, id).output.quad = next;
        }
        app.refresh();
      },
      up() {
        guides = null;
        live = false;
        store.commit(before);
      },
      cancel() {
        guides = null;
        live = false;
        store.restore(before);
      },
    };
  }

  function moveDrag(start) {
    const items = selected();
    const box = bounds(items.flatMap((item) => item.output.quad));
    const { atlas } = store.doc;
    const others = [
      { x: 0, y: 0, w: atlas.width, h: atlas.height },
      ...visibleLayers(store.doc)
        .filter((item) => !ui.outputIds.has(item.output.id))
        .map((item) => bounds(item.output.quad)),
      ...rulers.boxes(),
    ];
    let shift = { x: 0, y: 0 };
    return edit((quad, world, event) => {
      const delta = sub(world, start);
      const moved = { ...box, x: box.x + delta.x, y: box.y + delta.y };
      guides = event.altKey ? null : snapBox(moved, others, 8 / view.scale);
      shift = { x: delta.x + (guides?.dx ?? 0), y: delta.y + (guides?.dy ?? 0) };
      return translate(quad, shift.x, shift.y);
    });
  }

  function rotateDrag(frame, start) {
    const pivot = anchorOf(frame);
    const base = angleOf(frame);
    const from = Math.atan2(start.y - pivot.y, start.x - pivot.x);
    return edit((quad, world) => {
      let turn = Math.atan2(world.y - pivot.y, world.x - pivot.x) - from;
      const quarter = Math.PI / 2;
      const snapped = Math.round((base + turn) / quarter) * quarter;
      if (Math.abs(base + turn - snapped) < SNAP_ANGLE) turn = snapped - base;
      return rotate(quad, pivot, turn);
    });
  }

  // Resize keeps the aspect ratio unless Shift is held.
  function resizeDrag(frame, corner) {
    const anchor = frame[(corner + 2) % 4];
    const angle = selected().length === 1 ? angleOf(frame) : 0;
    const local = (p) => sub(rotate([p], anchor, -angle)[0], anchor);
    const from = local(frame[corner]);
    return edit((quad, world, event) => {
      const to = local(world);
      let sx = Math.abs(from.x) > 1e-6 ? to.x / from.x : 1;
      let sy = Math.abs(from.y) > 1e-6 ? to.y / from.y : 1;
      // Shift stretches freely, unless the proportions are locked.
      if (!event.shiftKey || selected().some(({ output }) => output.locked)) {
        const uniform = (to.x * from.x + to.y * from.y) / (from.x * from.x + from.y * from.y);
        sx = uniform;
        sy = uniform;
      }
      if (sx < 0.01 || sy < 0.01) return null;
      return scale(quad, anchor, sx, sy, angle);
    });
  }

  // Distortion: one corner moves freely, the shape must stay convex.
  function distortDrag(corner) {
    return edit((quad, world) => {
      const next = quad.map((p, i) => (i === corner ? { x: world.x, y: world.y } : p));
      return isConvex(next) ? next : null;
    });
  }

  const midpoints = (quad) => quad.map((p, i) => lerp(p, quad[(i + 1) % 4], 0.5));

  // Moves a whole side: its two corners go together. A small movement along the side is
  // dropped, so that stretching it straight is easy.
  function sideDrag(side, start) {
    return edit((quad, world) => {
      const [i, j] = [side, (side + 1) % 4];
      const edge = sub(quad[j], quad[i]);
      const length = Math.hypot(edge.x, edge.y) || 1;
      const unit = { x: edge.x / length, y: edge.y / length };
      let move = sub(world, start);
      const along = move.x * unit.x + move.y * unit.y;
      if (Math.abs(along) * view.scale < 10) {
        move = { x: move.x - unit.x * along, y: move.y - unit.y * along };
      }
      const next = quad.map((p, k) => (k === i || k === j ? add(p, move) : p));
      return isConvex(next) ? next : null;
    });
  }

  // Free anchor: the next press places the pivot, which can be dragged until release.
  function anchorDrag(world) {
    ui.anchor = { free: world };
    app.refresh();
    return {
      move(next) {
        ui.anchor = { free: next };
      },
      up() {
        ui.placingAnchor = false;
        app.refresh();
      },
    };
  }

  // Drag of the rectangle cut tool.
  function cutDrag(start) {
    return {
      move(world) {
        marquee = bounds([start, world]);
        view.invalidate();
      },
      up() {
        const area = marquee;
        marquee = null;
        if (area) app.cut((doc) => cutRectangle(doc, textures, area));
        view.invalidate();
      },
      cancel() {
        marquee = null;
      },
    };
  }

  function marqueeDrag(start) {
    return {
      move(world) {
        marquee = bounds([start, world]);
        ui.outputIds = new Set(
          visibleLayers(store.doc)
            .filter(({ selection, output }) => {
              if (!selection) return false;
              const box = bounds(output.quad);
              return (
                box.x < marquee.x + marquee.w &&
                marquee.x < box.x + box.w &&
                box.y < marquee.y + marquee.h &&
                marquee.y < box.y + box.h
              );
            })
            .map((item) => item.output.id),
        );
        app.refresh();
      },
      up() {
        marquee = null;
      },
      cancel() {
        marquee = null;
      },
    };
  }

  // Strokes are replaced, never mutated, so that cached textures notice the change.
  function strokeDrag(id, world) {
    const before = store.snapshot();
    const start = findOutput(store.doc, id).output;
    const color = ui.paint ? ui.color : null;
    const stroke = createStroke(start.quad, world, ui.brush, color, ui.clone && takeStamp(id));
    const previous = start.strokes ?? [];
    const apply = () => {
      findOutput(store.doc, id).output.strokes = [...previous, { ...stroke }];
      view.invalidate();
    };
    apply();
    return {
      move(next) {
        hover = next;
        live = true;
        stroke.points = [...stroke.points, toTexture(start.quad, next)];
        apply();
      },
      up() {
        live = false;
        if (stroke.clone) {
          stroke.clone = cropStamp(stroke);
          apply();
        }
        store.commit(before);
      },
      cancel() {
        live = false;
        store.restore(before);
      },
    };
  }

  // An empty layer only catches the pointer where something was painted on it, so that it
  // does not hide the images below.
  function paintedAt({ output }, world) {
    const { u, v } = toTexture(output.quad, world);
    const { canvas } = paintedTexture(textures.of({ selection: null, output }), output);
    return pixelColor(canvas, u * canvas.width, v * canvas.height) !== null;
  }

  const under = (world) =>
    visibleLayers(store.doc)
      .reverse()
      .filter((item) => pointInPolygon(world, item.output.quad));

  const outputAt = (world) => {
    const found = under(world);
    return (
      found.find((item) => item.selection || item.output.content || paintedAt(item, world)) ??
      found.find((item) => ui.outputIds.has(item.output.id))
    );
  };

  // Brush tools keep to the selected layer, also when the press falls just outside it, as
  // happens when working on its border. Without a selection, the top layer under the press.
  const paintTarget = (world) => {
    const found = under(world);
    const chosen = selected();
    return found.find((item) => ui.outputIds.has(item.output.id)) ?? chosen[0] ?? found[0];
  };

  function press(world, screen, event) {
    app.pane = 'atlas';
    if (ui.picking) return { up: () => app.pickColor(pick(world)) };
    if (ui.placingAnchor) return anchorDrag(world);
    // Rulers and their corner come first, then the handles, guides and layers.
    if (ui.rulers && (screen.x < 20 || screen.y < 20)) {
      return rulers.press(world, screen, view, addGuide);
    }
    if (ui.panel === 'map') {
      return rulers.press(world, screen, view, addGuide) ?? regions.press(world, screen, view);
    }
    if (ui.clone && (event.altKey || ui.cloneSetting || !ui.cloneSource)) {
      // Any visible point of the atlas can be the source, also on another layer.
      Object.assign(ui, { cloneSource: world, cloneOffset: null, cloneSetting: false });
      hover = world;
      app.refresh();
      return {};
    }
    if (ui.cutRect) return cutDrag(world);
    if (ui.wand) {
      return { up: () => app.cut((doc) => cutSimilar(doc, textures, world, ui.tolerance)) };
    }
    if (brushing()) {
      hover = world;
      if (selected().some(({ output }) => output.hidden)) {
        app.notify(t('hiddenLayer'));
        return {};
      }
      const target = paintTarget(world);
      if (!target) return {};
      ui.outputIds = new Set([target.output.id]);
      ui.selectionId = target.selection?.id ?? null;
      app.refresh();
      // The offset stays between strokes, like an aligned clone stamp.
      if (ui.clone) ui.cloneOffset ??= sub(ui.cloneSource, world);
      return strokeDrag(target.output.id, world);
    }
    const items = selected();
    if (items.length) {
      const frame = frameOf(items);
      if (dist(rotateHandle(frame), screen) <= hitRadius()) return rotateDrag(frame, world);
      const corner = frame.findIndex((p) => dist(view.toScreen(p), screen) <= hitRadius());
      if (corner >= 0) {
        const distort = ui.distort || event.ctrlKey || event.metaKey;
        if (distort && items.length === 1) return distortDrag(corner);
        return resizeDrag(frame, corner);
      }
      if ((ui.distort || event.ctrlKey || event.metaKey) && items.length === 1) {
        const side = midpoints(frame).findIndex(
          (p) => dist(view.toScreen(p), screen) <= hitRadius(),
        );
        if (side >= 0) return sideDrag(side, world);
      }
    }
    const guide = rulers.press(world, screen, view, addGuide);
    if (guide) return guide;
    const hit = outputAt(world);
    if (!hit) {
      ui.outputIds = new Set();
      app.refresh();
      return marqueeDrag(world);
    }
    const id = hit.output.id;
    if (event.shiftKey) {
      if (!ui.outputIds.delete(id)) ui.outputIds.add(id);
    } else if (!ui.outputIds.has(id)) {
      ui.outputIds = new Set([id]);
    }
    ui.selectionId = hit.selection?.id ?? null;
    app.refresh();
    return ui.outputIds.has(id) ? moveDrag(world) : {};
  }

  // Eyedropper: the color the atlas will export at that point.
  const pick = (world) => pixelColor(renderAtlas(store.doc, textures), world.x, world.y);

  function menu(world, event) {
    // A long press while painting or picking is not a request for the menu.
    if (event.pointerType === 'touch' && (brushing() || ui.cutRect || ui.wand || ui.picking)) {
      return;
    }
    if (ui.panel === 'map') return;
    const hit = outputAt(world);
    if (!hit) return;
    if (!ui.outputIds.has(hit.output.id)) ui.outputIds = new Set([hit.output.id]);
    app.refresh();
    app.showMenu(event.clientX, event.clientY, [
      ['content_copy', t('copyImage'), () => app.copyOutput(hit)],
      ['download', t('saveImage'), () => app.saveOutput(hit)],
      ['flip', t('flipX'), () => api.apply(flipX)],
      ['flip', t('flipY'), () => api.apply(flipY)],
      ['crop_free', t('rectify'), () => api.apply(rectify)],
      ['flip_to_front', t('forward'), () => app.reorder('forward')],
      ['flip_to_back', t('backward'), () => app.reorder('backward')],
    ]);
  }

  const view = createViewport(canvas, {
    draw,
    press,
    menu,
    panning: () => ui.pan.atlas && !ui.picking,
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!brushing()) return;
    const rect = canvas.getBoundingClientRect();
    hover = view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    view.invalidate();
  });
  canvas.addEventListener('pointerleave', () => {
    hover = null;
    view.invalidate();
  });

  const api = {
    invalidate: view.invalidate,
    // Turns each selected output around its own anchor. `angle` gives the radians for a quad.
    rotateBy(doc, ids, angle) {
      for (const id of ids) {
        const { output } = findOutput(doc, id);
        output.quad = rotate(output.quad, anchorOf(output.quad), angle(output.quad));
      }
    },
    fit: () => view.fit({ x: 0, y: 0, w: store.doc.atlas.width, h: store.doc.atlas.height }),
    apply(transform) {
      store.change(() => {
        for (const { output } of selected()) output.quad = transform(output.quad);
      });
    },
  };
  return api;
}
