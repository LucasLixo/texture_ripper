// Rulers around the atlas and the guide lines dragged out of them.
import { t } from './i18n.js';

export const RULER = 20;
const HIT = 6;
// Share of the pointer movement that a guide follows in precision mode.
const PRECISE = 0.1;

// Distance between labelled ticks: 1, 2 or 5 times a power of ten, at least 50 pixels apart.
export function tickStep(scale) {
  const least = 50 / scale;
  const power = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((n) => n * power).find((step) => step >= least);
}

export function createRulers(app) {
  const { store, ui } = app;

  // Guides as zero sized boxes, for the snapping of layers.
  const boxes = () =>
    ui.rulers
      ? store.doc.guides.map(({ axis, pos }) =>
          axis === 'x' ? { x: pos, w: 0, y: NaN, h: 0 } : { x: NaN, w: 0, y: pos, h: 0 },
        )
      : [];

  // `start` is where an existing guide was grabbed; a new one has none until it leaves its ruler.
  function drag(id, view, before = store.snapshot(), start = null) {
    let overRuler = true;
    let origin = start;
    return {
      move(world, screen, event) {
        const guide = store.doc.guides.find((g) => g.id === id);
        const pointer = guide.axis === 'x' ? world.x : world.y;
        overRuler = (guide.axis === 'x' ? screen.x : screen.y) < RULER;
        const precise = ui.precise || event?.shiftKey;
        if (precise && !overRuler) {
          origin ??= { pointer, pos: pointer };
          guide.pos = Math.round(origin.pos + (pointer - origin.pointer) * PRECISE);
        } else {
          guide.pos = Math.round(pointer);
          origin = overRuler ? null : { pointer, pos: guide.pos };
        }
        view.invalidate();
      },
      // Dropping a guide back on its ruler removes it.
      up() {
        if (overRuler) store.doc.guides = store.doc.guides.filter((g) => g.id !== id);
        store.commit(before);
      },
      cancel: () => store.restore(before),
    };
  }

  // Returns a drag when the press is on a ruler or a guide, else null.
  function press(world, screen, view, addGuide) {
    if (!ui.rulers) return null;
    if (screen.x < RULER && screen.y < RULER) {
      return { up: () => store.change((doc) => (doc.guides = [])) };
    }
    if (screen.x < RULER || screen.y < RULER) {
      const before = store.snapshot();
      const axis = screen.x < RULER ? 'x' : 'y';
      const id = addGuide(store.doc, axis, Math.round(axis === 'x' ? world.x : world.y)).id;
      return drag(id, view, before);
    }
    const near = store.doc.guides.find((guide) => {
      const at = view.toScreen({ x: guide.pos, y: guide.pos });
      return Math.abs(guide.axis === 'x' ? at.x - screen.x : at.y - screen.y) <= HIT;
    });
    if (!near) return null;
    const pointer = near.axis === 'x' ? world.x : world.y;
    const move = drag(near.id, view, store.snapshot(), { pointer, pos: near.pos });
    // A click on a guide without moving it must not remove it.
    let moved = false;
    return {
      ...move,
      move(next, position, event) {
        moved = true;
        move.move(next, position, event);
      },
      up() {
        if (moved) move.up();
      },
    };
  }

  function draw(context, viewport) {
    if (!ui.rulers) return;
    const { clientWidth: width, clientHeight: height } = viewport.canvas;
    context.lineWidth = 1;
    context.strokeStyle = '#00e5ff';
    context.font = '10px system-ui, sans-serif';
    for (const { axis, pos } of store.doc.guides) {
      const exact = viewport.toScreen({ x: pos, y: pos });
      // Half pixel positions keep one pixel lines sharp.
      const at = { x: Math.floor(exact.x) + 0.5, y: Math.floor(exact.y) + 0.5 };
      context.beginPath();
      if (axis === 'x') {
        context.moveTo(at.x, 0);
        context.lineTo(at.x, height);
      } else {
        context.moveTo(0, at.y);
        context.lineTo(width, at.y);
      }
      context.stroke();
      context.fillStyle = '#00e5ff';
      context.fillText(
        String(pos),
        axis === 'x' ? at.x + 3 : RULER + 3,
        axis === 'x' ? RULER + 11 : at.y - 3,
      );
    }

    context.fillStyle = '#2b2c2f';
    context.fillRect(0, 0, width, RULER);
    context.fillRect(0, 0, RULER, height);
    const step = tickStep(viewport.scale);
    const from = viewport.toWorld({ x: 0, y: 0 });
    const to = viewport.toWorld({ x: width, y: height });
    context.strokeStyle = '#9aa0a6';
    context.fillStyle = '#e8eaed';
    context.beginPath();
    for (const axis of ['x', 'y']) {
      for (let i = Math.floor((from[axis] / step) * 5); (i * step) / 5 <= to[axis]; i++) {
        const value = (i * step) / 5;
        const at = viewport.toScreen({ x: value, y: value })[axis];
        if (at < RULER) continue;
        const major = i % 5 === 0;
        const length = major ? RULER : 5;
        if (axis === 'x') {
          context.moveTo(at, RULER);
          context.lineTo(at, RULER - length);
          if (major) context.fillText(String(Math.round(value)), at + 3, 9);
        } else {
          context.moveTo(RULER, at);
          context.lineTo(RULER - length, at);
          if (major) {
            context.save();
            context.translate(9, at + 3);
            context.rotate(Math.PI / 2);
            context.fillText(String(Math.round(value)), 0, 0);
            context.restore();
          }
        }
      }
    }
    context.stroke();
    context.fillStyle = '#5f6368';
    context.fillRect(0, 0, RULER, RULER);
    context.canvas.setAttribute('aria-label', t('rulers'));
  }

  return { boxes, draw, press };
}
