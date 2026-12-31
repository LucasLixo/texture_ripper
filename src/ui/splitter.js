// Draggable divider between the source and atlas panels, with an easy way back to the center.
import { clamp } from '../core/geometry.js';

const MIN = 0.2;
const SNAP = 16; // pixels around the center that stick to it

export function createSplitter(main, handle, centerButton, { initial, save }) {
  let share = 0.5;
  let dragging = null;

  function set(value) {
    share = clamp(value, MIN, 1 - MIN);
    // Equal shares keep the default columns of the stylesheet.
    main.style.setProperty('--left', `${share * 2}fr`);
    main.style.setProperty('--right', `${(1 - share) * 2}fr`);
    handle.setAttribute('aria-valuenow', Math.round(share * 100));
    centerButton.hidden = share === 0.5;
  }

  const store = (value) => {
    set(value);
    save(share);
  };

  handle.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    dragging = event.pointerId;
    handle.setPointerCapture(dragging);
  });
  handle.addEventListener('pointermove', (event) => {
    if (event.pointerId !== dragging) return;
    const box = main.getBoundingClientRect();
    const x = event.clientX - box.left;
    set(Math.abs(x - box.width / 2) < SNAP ? 0.5 : x / box.width);
  });
  const drop = (event) => {
    if (event.pointerId !== dragging) return;
    dragging = null;
    save(share);
  };
  handle.addEventListener('pointerup', drop);
  handle.addEventListener('pointercancel', drop);
  handle.addEventListener('dblclick', () => store(0.5));
  handle.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -0.05, ArrowRight: 0.05 }[event.key];
    if (step) store(Math.round((share + step) * 100) / 100);
    else if (event.key === 'Home') store(0.5);
    else return;
    event.preventDefault();
  });
  centerButton.addEventListener('click', () => store(0.5));

  set(Number(initial) || 0.5);
}
