// A canvas with pan, zoom and pointer drags, shared by both panels.
import { clamp, dist, lerp } from '../core/geometry.js';

// Pointer hit radius, larger for fingers.
export const hitRadius = () => {
  const cursor = document.body.classList.contains('mouse-mode');
  return !cursor && matchMedia('(pointer: coarse)').matches ? 20 : 9;
};

// Pointer capture fails for the synthetic pointer of the mouse mode, which does not need it.
export function capture(element, pointerId) {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // Not an active hardware pointer.
  }
}

export function createViewport(canvas, { draw, press, menu, panning }) {
  const context = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };
  let frame = 0;
  let spaceDown = false;
  // A box to frame as soon as the canvas is visible (the other tab may be showing).
  let pending = null;

  const viewport = {
    canvas,
    get scale() {
      return view.scale;
    },
    toScreen: (p) => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y }),
    toWorld: (p) => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale }),
    invalidate() {
      frame ||= requestAnimationFrame(paint);
    },
    fit(box) {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!box.w || !box.h) return;
      pending = width && height ? null : box;
      if (pending) return;
      view.scale = Math.min(width / box.w, height / box.h) * 0.92;
      view.x = (width - box.w * view.scale) / 2 - box.x * view.scale;
      view.y = (height - box.h * view.scale) / 2 - box.y * view.scale;
      viewport.invalidate();
    },
    // Switches to world coordinates for the current frame.
    useWorld() {
      const ratio = window.devicePixelRatio;
      context.setTransform(
        ratio * view.scale,
        0,
        0,
        ratio * view.scale,
        ratio * view.x,
        ratio * view.y,
      );
    },
    useScreen() {
      const ratio = window.devicePixelRatio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    },
  };

  function paint() {
    frame = 0;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    draw(context, viewport);
  }

  const position = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const panDrag = (start, click) => {
    const origin = { x: view.x, y: view.y };
    let moved = false;
    return {
      move(_, screen) {
        moved ||= dist(start, screen) > 4;
        view.x = origin.x + screen.x - start.x;
        view.y = origin.y + screen.y - start.y;
      },
      up() {
        if (!moved) click?.();
      },
    };
  };
  // The right button pans; a click without movement opens the menu instead. The native
  // contextmenu event of that button comes before or after the release, depending on the OS.
  let ignoreMenu = false;

  // One pointer drags; a second finger cancels that edit and starts a pinch (zoom and pan).
  const pointers = new Map();
  let drag = null;
  let pinch = null;

  const zoomAt = (screen, factor) => {
    const world = viewport.toWorld(screen);
    view.scale = clamp(view.scale * factor, 0.01, 50);
    view.x = screen.x - world.x * view.scale;
    view.y = screen.y - world.y * view.scale;
  };
  const gesture = () => {
    const [a, b] = [...pointers.values()];
    return { middle: lerp(a, b, 0.5), span: dist(a, b) || 1 };
  };

  canvas.addEventListener('pointerdown', (event) => {
    // Leaving a field now applies it to what is still selected.
    const field = document.activeElement;
    if (field?.matches('input, textarea')) field.blur();
    ignoreMenu = event.button === 2;
    if (event.button === 2 && pointers.size) return;
    event.preventDefault();
    document.activeElement?.blur();
    const screen = position(event);
    pointers.set(event.pointerId, screen);
    capture(canvas, event.pointerId);
    if (pointers.size === 2) {
      drag?.cancel?.();
      drag = null;
      pinch = gesture();
    } else if (pointers.size === 1) {
      // In mouse mode fingers only move the view; editing is done with the cursor.
      const finger =
        event.pointerType === 'touch' && document.body.classList.contains('mouse-mode');
      const pan = event.button === 1 || spaceDown || finger || panning?.();
      if (event.button === 2) {
        const world = viewport.toWorld(screen);
        const { clientX, clientY, pointerType } = event;
        drag = panDrag(screen, () => menu?.(world, { clientX, clientY, pointerType }));
      } else {
        drag = (!pan && press(viewport.toWorld(screen), screen, event)) || panDrag(screen);
      }
    }
    viewport.invalidate();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const screen = position(event);
    pointers.set(event.pointerId, screen);
    if (pinch && pointers.size >= 2) {
      const next = gesture();
      view.x += next.middle.x - pinch.middle.x;
      view.y += next.middle.y - pinch.middle.y;
      zoomAt(next.middle, next.span / pinch.span);
      pinch = next;
    } else {
      drag?.move?.(viewport.toWorld(screen), screen, event);
    }
    viewport.invalidate();
  });
  const release = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    const done = drag;
    drag = null;
    if (pointers.size === 0) pinch = null;
    done?.up?.();
    viewport.invalidate();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoomAt(position(event), Math.exp(-event.deltaY * 0.0015));
      viewport.invalidate();
    },
    { passive: false },
  );
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // Long press, menu key and the virtual mouse arrive only as this event.
    if (!ignoreMenu) menu?.(viewport.toWorld(position(event)), event);
    ignoreMenu = false;
  });
  window.addEventListener('keydown', (event) => {
    if (event.code === 'Space') spaceDown = true;
  });
  window.addEventListener('keyup', (event) => {
    if (event.code === 'Space') spaceDown = false;
  });

  new ResizeObserver(() => {
    canvas.width = canvas.clientWidth * window.devicePixelRatio;
    canvas.height = canvas.clientHeight * window.devicePixelRatio;
    if (pending) viewport.fit(pending);
    viewport.invalidate();
  }).observe(canvas);

  return viewport;
}

export function drawHandle(context, p, color, square = false) {
  context.beginPath();
  if (square) context.rect(p.x - 4, p.y - 4, 8, 8);
  else context.arc(p.x, p.y, 5, 0, Math.PI * 2);
  context.fillStyle = '#111';
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = color;
  context.stroke();
}

export function tracePolygon(context, points) {
  context.beginPath();
  points.forEach((p, i) => (i ? context.lineTo(p.x, p.y) : context.moveTo(p.x, p.y)));
  context.closePath();
}
