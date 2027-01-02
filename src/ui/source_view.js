// Left panel: the fixed image grid and the selections drawn on it.
import {
  EDGES,
  add,
  clamp,
  curvePoint,
  dist,
  isConvex,
  mul,
  orderQuad,
  pointInPolygon,
  rectFrom,
  sub,
  surfaceMapper,
} from '../core/geometry.js';
import { gridLayout } from '../core/layout.js';
import { addSelection } from '../core/model.js';
import { t } from './i18n.js';
import { pixelColor } from '../io/decode.js';
import { createViewport, drawHandle, hitRadius, tracePolygon } from './viewport.js';

const STEPS = 24;

export function createSourceView(canvas, app) {
  const { store, textures, ui } = app;
  const layout = () => gridLayout(store.doc.images);
  const cellOf = (imageId) => layout().find((cell) => cell.id === imageId);
  const toGrid = (cell, p) => ({ x: cell.x + p.x * cell.scale, y: cell.y + p.y * cell.scale });
  const toImage = (cell, p) => ({ x: (p.x - cell.x) / cell.scale, y: (p.y - cell.y) / cell.scale });
  const cellAt = (p) =>
    layout().find((c) => p.x >= c.x && p.y >= c.y && p.x <= c.x + c.width && p.y <= c.y + c.height);
  const clampTo = (image, p) => ({
    x: clamp(p.x, 0, image.width),
    y: clamp(p.y, 0, image.height),
  });

  // Outline of a selection in grid coordinates, following the bent edges.
  const outline = (selection, cell) =>
    EDGES.flatMap(([i, j], edge) =>
      Array.from({ length: STEPS }, (_, step) =>
        toGrid(
          cell,
          curvePoint(
            selection.corners[i],
            selection.corners[j],
            selection.bends[edge],
            step / STEPS,
          ),
        ),
      ),
    );

  const edgeHandle = (selection, edge) => {
    const [i, j] = EDGES[edge];
    return curvePoint(selection.corners[i], selection.corners[j], selection.bends[edge], 0.5);
  };

  // The image zoom percentages refer to: the selected one, or the first.
  const focused = () => {
    const cells = layout();
    return cells.find((cell) => cell.id === ui.imageId) ?? cells[0];
  };

  function draw(context, viewport) {
    app.showZoom('source', viewport.scale * (focused()?.scale ?? 1));
    viewport.useWorld();
    for (const cell of layout()) {
      const picture = textures.previewCanvas(cell.id, ui.previewLimit);
      context.drawImage(picture, cell.x, cell.y, cell.width, cell.height);
      if (cell.id === ui.imageId) {
        context.strokeStyle = '#8ab4f8';
        context.lineWidth = 2 / viewport.scale;
        context.strokeRect(cell.x, cell.y, cell.width, cell.height);
      }
    }
    viewport.useScreen();
    for (const selection of store.doc.selections) {
      const cell = cellOf(selection.imageId);
      const screen = (p) => viewport.toScreen(toGrid(cell, p));
      const active = selection.id === ui.selectionId;
      tracePolygon(
        context,
        outline(selection, cell).map((p) => viewport.toScreen(p)),
      );
      context.lineWidth = active ? 2 : 1;
      context.strokeStyle = active ? '#3bbdff' : '#14fca9';
      context.stroke();
      if (!active) continue;
      const map = surfaceMapper(selection.corners, selection.bends);
      context.lineWidth = 1;
      context.strokeStyle = 'rgba(59, 189, 255, 0.5)';
      for (let line = 1; line < 4; line++) {
        for (const vertical of [true, false]) {
          context.beginPath();
          for (let step = 0; step <= STEPS; step++) {
            const t = step / STEPS;
            const p = screen(vertical ? map(line / 4, t) : map(t, line / 4));
            if (step) context.lineTo(p.x, p.y);
            else context.moveTo(p.x, p.y);
          }
          context.stroke();
        }
      }
      selection.corners.forEach((p) => drawHandle(context, screen(p), '#14fca9'));
      EDGES.forEach((_, edge) =>
        drawHandle(context, screen(edgeHandle(selection, edge)), '#ffee00', true),
      );
    }
    if (ui.draft?.box) {
      const cell = cellOf(ui.draft.imageId);
      tracePolygon(
        context,
        ui.draft.box.map((p) => viewport.toScreen(toGrid(cell, p))),
      );
      context.lineWidth = 2;
      context.strokeStyle = '#ffee00';
      context.stroke();
    }
    for (const p of ui.draft?.points ?? []) {
      drawHandle(context, viewport.toScreen(toGrid(cellOf(ui.draft.imageId), p)), '#ff5555');
    }
  }

  // Wraps a live edit so that the whole drag becomes a single undo step.
  const edit = (move) => {
    const before = store.snapshot();
    app.dragging = true;
    return {
      move,
      up() {
        app.dragging = false;
        store.commit(before);
      },
      cancel() {
        app.dragging = false;
        store.restore(before);
      },
    };
  };

  const find = (id) => store.doc.selections.find((s) => s.id === id);

  function handleDrag(selection, screen) {
    const cell = cellOf(selection.imageId);
    const image = store.doc.images.find((i) => i.id === selection.imageId);
    const near = (p) => dist(view.toScreen(toGrid(cell, p)), screen) <= hitRadius();
    const corner = selection.corners.findIndex(near);
    if (corner >= 0 && selection.straight) {
      // The opposite corner stays, the two neighbors follow.
      const anchor = selection.corners[(corner + 2) % 4];
      return edit((world) => {
        const corners = rectFrom(anchor, clampTo(image, toImage(cell, world)));
        if (corners) find(selection.id).corners = corners;
        app.refresh();
      });
    }
    if (corner >= 0) {
      return edit((world) => {
        const target = find(selection.id);
        const corners = [...target.corners];
        corners[corner] = clampTo(image, toImage(cell, world));
        if (isConvex(corners)) target.corners = corners;
        app.refresh();
      });
    }
    const edge = EDGES.findIndex((_, e) => near(edgeHandle(selection, e)));
    if (edge < 0) return null;
    if (selection.straight) {
      // Edge handles move their side (top, right, bottom, left) instead of bending it.
      const [first, , third] = selection.corners;
      return edit((world) => {
        const p = clampTo(image, toImage(cell, world));
        const a = { ...first };
        const b = { ...third };
        if (edge === 0) a.y = p.y;
        else if (edge === 1) b.x = p.x;
        else if (edge === 2) b.y = p.y;
        else a.x = p.x;
        const corners = rectFrom(a, b);
        if (corners) find(selection.id).corners = corners;
        app.refresh();
      });
    }
    return edit((world) => {
      const target = find(selection.id);
      const [i, j] = EDGES[edge];
      const middle = mul(add(target.corners[i], target.corners[j]), 0.5);
      target.bends[edge] = sub(toImage(cell, world), middle);
      app.refresh();
    });
  }

  function moveDrag(selection, world) {
    const cell = cellOf(selection.imageId);
    const image = store.doc.images.find((i) => i.id === selection.imageId);
    const start = toImage(cell, world);
    const origin = structuredClone(selection.corners);
    return edit((next) => {
      const delta = sub(toImage(cell, next), start);
      const limit = (axis, size) =>
        clamp(
          delta[axis],
          -Math.min(...origin.map((p) => p[axis])),
          size - Math.max(...origin.map((p) => p[axis])),
        );
      const shift = { x: limit('x', image.width), y: limit('y', image.height) };
      find(selection.id).corners = origin.map((p) => add(p, shift));
      app.refresh();
    });
  }

  function addPoint(world) {
    const cell = cellAt(world);
    if (!cell) return;
    if (ui.draft?.imageId !== cell.id) ui.draft = { imageId: cell.id, points: [] };
    ui.draft.points.push(toImage(cell, world));
    if (ui.draft.points.length < 4) return;
    const corners = orderQuad(ui.draft.points);
    ui.draft = null;
    if (!isConvex(corners)) {
      app.notify(t('convex'));
      return;
    }
    ui.drawing = false;
    store.change((doc) => {
      ui.selectionId = addSelection(doc, cell.id, corners).id;
      ui.imageId = cell.id;
    });
  }

  // Straight rectangle: drag from one corner to the opposite one, inside a single image.
  function boxDrag(world) {
    const cell = cellAt(world);
    if (!cell) return {};
    const image = store.doc.images.find((i) => i.id === cell.id);
    const start = clampTo(image, toImage(cell, world));
    return {
      move(next) {
        const box = rectFrom(start, clampTo(image, toImage(cell, next)));
        ui.draft = { imageId: cell.id, points: [], box };
      },
      up() {
        const box = ui.draft?.box;
        ui.draft = null;
        // A click without dragging keeps the tool active.
        if (box) {
          ui.boxing = false;
          store.change((doc) => {
            ui.selectionId = addSelection(doc, cell.id, box, true).id;
            ui.imageId = cell.id;
          });
        }
        app.refresh();
      },
      cancel() {
        ui.draft = null;
      },
    };
  }

  // Eyedropper: the color of the original image under the pointer.
  function pick(world) {
    const cell = cellAt(world);
    if (!cell) return null;
    const p = toImage(cell, world);
    const source = textures.sourceCanvas(cell.id);
    return pixelColor(source, p.x, p.y);
  }

  function press(world, screen) {
    app.pane = 'source';
    if (ui.picking) return { up: () => app.pickColor(pick(world)) };
    if (ui.boxing) return boxDrag(world);
    if (ui.drawing) {
      return {
        up() {
          addPoint(world);
          app.refresh();
        },
      };
    }
    const current = find(ui.selectionId);
    if (current) {
      const drag = handleDrag(current, screen);
      if (drag) return drag;
    }
    const hit = [...store.doc.selections]
      .reverse()
      .find((s) => pointInPolygon(world, outline(s, cellOf(s.imageId))));
    ui.selectionId = hit?.id ?? null;
    ui.imageId = hit?.imageId ?? cellAt(world)?.id ?? null;
    app.refresh();
    return hit ? moveDrag(hit, world) : null;
  }

  const view = createViewport(canvas, { draw, press, panning: () => ui.pan.source && !ui.picking });

  canvas.addEventListener('dblclick', (event) => {
    const selection = find(ui.selectionId);
    if (!selection || ui.drawing || ui.boxing) return;
    const rect = canvas.getBoundingClientRect();
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const cell = cellOf(selection.imageId);
    const edge = EDGES.findIndex(
      (_, e) => dist(view.toScreen(toGrid(cell, edgeHandle(selection, e))), screen) <= hitRadius(),
    );
    if (edge >= 0) store.change(() => (selection.bends[edge] = { x: 0, y: 0 }));
  });

  return {
    invalidate: view.invalidate,
    fit() {
      const cells = layout();
      if (!cells.length) return;
      view.fit({
        x: 0,
        y: 0,
        w: Math.max(...cells.map((c) => c.x + c.width)),
        h: Math.max(...cells.map((c) => c.y + c.height)),
      });
    },
    // Frames one imported image in the middle of the panel.
    focus(imageId) {
      const cell = cellOf(imageId);
      if (cell) view.fit({ x: cell.x, y: cell.y, w: cell.width, h: cell.height });
    },
    // Adds a rectangle in the middle of the selected (or first) image.
    // A new rectangle covers the middle of what is on screen.
    addRectangle() {
      app.pane = 'source';
      const { images } = store.doc;
      if (!images.length) return app.notify(t('addFirst'));
      const { clientWidth, clientHeight } = view.canvas;
      const from = view.toWorld({ x: 0, y: 0 });
      const to = view.toWorld({ x: clientWidth, y: clientHeight });
      const visibleOf = (cell) => ({
        left: Math.max(from.x, cell.x),
        top: Math.max(from.y, cell.y),
        right: Math.min(to.x, cell.x + cell.width),
        bottom: Math.min(to.y, cell.y + cell.height),
      });
      const area = (b) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
      // The last used image if it is on screen, else the one that takes most of it.
      const cells = layout().map((cell) => ({ cell, box: visibleOf(cell) }));
      const current = cells.find(({ cell }) => cell.id === ui.imageId);
      const half = area({ left: from.x, top: from.y, right: to.x, bottom: to.y }) / 2;
      const largest = cells.reduce((best, c) => (area(c.box) > area(best.box) ? c : best));
      const chosen =
        current && area(current.box) >= Math.min(half, area(largest.box)) ? current : largest;
      const image = images.find((i) => i.id === chosen.cell.id);
      let { left, top, right, bottom } = chosen.box;
      // Nothing of any image on screen: fall back to the whole picture.
      if (!area(chosen.box)) {
        const { x, y, width, height } = chosen.cell;
        [left, top, right, bottom] = [x, y, x + width, y + height];
      }
      const a = toImage(chosen.cell, { x: left, y: top });
      const b = toImage(chosen.cell, { x: right, y: bottom });
      const [w, h] = [b.x - a.x, b.y - a.y];
      store.change((doc) => {
        const corners = [
          { x: a.x + w * 0.25, y: a.y + h * 0.25 },
          { x: a.x + w * 0.75, y: a.y + h * 0.25 },
          { x: a.x + w * 0.75, y: a.y + h * 0.75 },
          { x: a.x + w * 0.25, y: a.y + h * 0.75 },
        ];
        ui.selectionId = addSelection(doc, image.id, corners).id;
        ui.imageId = image.id;
      });
    },
  };
}
