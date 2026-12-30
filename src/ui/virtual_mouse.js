// Mouse mode for touch screens: an analog stick moves a cursor, buttons click with it.
const SPEED = 900; // pixels per second at full deflection and 100% sensitivity
const POINTER = 9999;
const DOUBLE_CLICK = 400;

export function createVirtualMouse({ pad, stick, knob, cursor, click, hold, menu, sensitivity }) {
  const position = { x: innerWidth / 2, y: innerHeight / 3 };
  const tilt = { x: 0, y: 0 };
  let held = null;
  let frame = 0;
  let last = 0;
  let lastClick = { at: 0, target: null };

  const under = () => document.elementFromPoint(position.x, position.y);
  const send = (target, type, Type = PointerEvent, extra = {}) =>
    target.dispatchEvent(
      new Type(type, {
        bubbles: true,
        cancelable: true,
        pointerId: POINTER,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: position.x,
        clientY: position.y,
        ...extra,
      }),
    );

  const place = () => {
    position.x = Math.min(innerWidth - 1, Math.max(0, position.x));
    position.y = Math.min(innerHeight - 1, Math.max(0, position.y));
    cursor.style.translate = `${position.x}px ${position.y}px`;
  };

  const step = (now) => {
    const seconds = Math.min(0.05, (now - last) / 1000);
    last = now;
    // Squared response: fine control near the center, fast at the rim.
    const force = Math.hypot(tilt.x, tilt.y);
    const distance = force * SPEED * sensitivity() * seconds;
    position.x += tilt.x * distance;
    position.y += tilt.y * distance;
    place();
    // Hovering matters too: the eraser outline follows the cursor.
    const target = held ?? under();
    if (target && !pad.contains(target)) {
      send(target, 'pointermove', PointerEvent, { buttons: held ? 1 : 0 });
    }
    frame = requestAnimationFrame(step);
  };

  const lean = (event) => {
    const box = stick.getBoundingClientRect();
    const radius = box.width / 2;
    const x = (event.clientX - box.left - radius) / radius;
    const y = (event.clientY - box.top - radius) / radius;
    const length = Math.max(1, Math.hypot(x, y));
    tilt.x = x / length;
    tilt.y = y / length;
    knob.style.translate = `${tilt.x * radius * 0.6}px ${tilt.y * radius * 0.6}px`;
  };

  let finger = null;
  const rest = (event) => {
    if (event.pointerId !== finger) return;
    finger = null;
    tilt.x = 0;
    tilt.y = 0;
    knob.style.translate = '0px';
    cancelAnimationFrame(frame);
  };
  stick.addEventListener('pointerdown', (event) => {
    if (finger !== null) return;
    event.preventDefault();
    finger = event.pointerId;
    stick.setPointerCapture(finger);
    lean(event);
    last = performance.now();
    frame = requestAnimationFrame(step);
  });
  stick.addEventListener('pointermove', (event) => event.pointerId === finger && lean(event));
  stick.addEventListener('pointerup', rest);
  stick.addEventListener('pointercancel', rest);

  const release = () => {
    if (!held) return;
    send(held, 'pointerup');
    held = null;
    hold.classList.remove('active');
  };

  // "click" is not fired for a second finger, so the buttons act on release: one thumb can
  // stay on the stick. Preventing the default keeps the focus where the cursor put it.
  const onPress = (button, action) => {
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('pointerup', action);
  };

  onPress(click, () => {
    if (held) return release();
    const target = under();
    if (!target || pad.contains(target)) return;
    send(target, 'pointerdown', PointerEvent, { buttons: 1 });
    send(target, 'pointerup');
    if (target instanceof HTMLCanvasElement) {
      const now = performance.now();
      if (lastClick.target === target && now - lastClick.at < DOUBLE_CLICK) {
        send(target, 'dblclick', MouseEvent);
      }
      lastClick = { at: now, target };
      return;
    }
    const control = target.closest('button, input, label, textarea');
    if (control?.matches('textarea, input:not([type=checkbox])')) control.focus();
    else control?.click();
  });
  onPress(hold, () => {
    if (held) return release();
    const target = under();
    if (!target || pad.contains(target)) return;
    held = target;
    hold.classList.add('active');
    send(held, 'pointerdown', PointerEvent, { buttons: 1 });
  });
  onPress(menu, () => {
    const target = under();
    if (target && !pad.contains(target)) send(target, 'contextmenu', MouseEvent, { button: 2 });
  });
  window.addEventListener('resize', place);

  return {
    toggle() {
      const active = document.body.classList.toggle('mouse-mode');
      pad.hidden = !active;
      cursor.hidden = !active;
      if (!active) release();
      place();
      return active;
    },
  };
}
