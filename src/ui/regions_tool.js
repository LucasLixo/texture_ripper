// Editing of the UV regions on the atlas: drag to create, move, or resize by a corner.
import { bounds, dist, rectFrom } from '../core/geometry.js';
import { layers } from '../core/layers.js';
import { addRegion } from '../core/model.js';
import { rectQuad } from '../core/quad.js';
import { fitRegion } from '../core/uv.js';
import { drawHandle, hitRadius } from './viewport.js';

export function createRegionsTool(app) {
  const { store, ui } = app;
  let draft = null;

  const find = (id) => store.doc.regions.find((region) => region.id === id);
  const corners = ({ x, y, w, h }) => rectQuad(x, y, w, h);

  // Pulls a point to the edges of the atlas and of the layers.
  function snap(p, scale) {
    const { atlas } = store.doc;
    const boxes = [
      { x: 0, y: 0, w: atlas.width, h: atlas.height },
      ...layers(store.doc)
        .filter((item) => item.selection)
        .map((item) => bounds(item.output.quad)),
    ];
    const near = (value, stops) =>
      stops.find((stop) => Math.abs(stop - value) <= 8 / scale) ?? value;
    return {
      x: near(
        p.x,
        boxes.flatMap((b) => [b.x, b.x + b.w]),
      ),
      y: near(
        p.y,
        boxes.flatMap((b) => [b.y, b.y + b.h]),
      ),
    };
  }

  const edit = (move) => {
    const before = store.snapshot();
    return {
      move,
      up: () => store.commit(before),
      cancel: () => store.restore(before),
    };
  };

  function create(start, view) {
    const from = snap(start, view.scale);
    return {
      move(world) {
        draft = rectFrom(from, snap(world, view.scale));
      },
      up() {
        const box = draft && bounds(draft);
        draft = null;
        if (box) store.change((doc) => (ui.regionId = addRegion(doc, box).id));
        app.refresh();
      },
      cancel() {
        draft = null;
      },
    };
  }

  return {
    press(world, screen, view) {
      const current = find(ui.regionId);
      if (current) {
        const points = corners(current);
        const corner = points.findIndex((p) => dist(view.toScreen(p), screen) <= hitRadius());
        if (corner >= 0) {
          const anchor = points[(corner + 2) % 4];
          return edit((next) => {
            const box = rectFrom(anchor, snap(next, view.scale));
            if (box) Object.assign(find(current.id), fitRegion(bounds(box), store.doc.atlas));
            app.refresh();
          });
        }
      }
      const inside = (r) =>
        world.x >= r.x && world.y >= r.y && world.x <= r.x + r.w && world.y <= r.y + r.h;
      const hit = [...store.doc.regions].reverse().find(inside);
      ui.regionId = hit?.id ?? null;
      app.refresh();
      if (!hit) return create(world, view);
      const origin = { x: hit.x, y: hit.y };
      return edit((next) => {
        const corner = snap(
          { x: origin.x + next.x - world.x, y: origin.y + next.y - world.y },
          view.scale,
        );
        const { atlas } = store.doc;
        const region = find(hit.id);
        region.x = Math.round(Math.min(atlas.width - region.w, Math.max(0, corner.x)));
        region.y = Math.round(Math.min(atlas.height - region.h, Math.max(0, corner.y)));
        app.refresh();
      });
    },

    draw(context, viewport) {
      const outline = (points, color) => {
        const [a, , c] = points.map((p) => viewport.toScreen(p));
        context.strokeStyle = color;
        context.fillStyle = `${color}33`;
        context.fillRect(a.x, a.y, c.x - a.x, c.y - a.y);
        context.strokeRect(a.x, a.y, c.x - a.x, c.y - a.y);
        return a;
      };
      context.lineWidth = 2;
      context.font = '12px system-ui, sans-serif';
      for (const region of store.doc.regions) {
        const active = region.id === ui.regionId;
        const at = outline(corners(region), active ? '#ffee00' : '#ff55cc');
        context.fillStyle = '#000';
        context.fillRect(at.x, at.y, context.measureText(region.name).width + 8, 16);
        context.fillStyle = '#fff';
        context.fillText(region.name, at.x + 4, at.y + 12);
        if (active) {
          corners(region).forEach((p) => drawHandle(context, viewport.toScreen(p), '#ffee00'));
        }
      }
      if (draft) outline(draft, '#ffee00');
    },
  };
}
