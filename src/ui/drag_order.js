// Reordering of list rows by holding and dragging them. A mouse drags at once; a finger has to
// hold first, so that swiping still scrolls the list.
const HOLD = 300;
const SLACK = 6; // pixels of movement that are still a press

// `onMove(index, position)` receives the dragged row and the gap (0..rows) where it was dropped.
export function createDragOrder(panel, list, onMove) {
  let drag = null;

  const rows = () => [...list.children];
  const mark = (position) => {
    rows().forEach((row, i) => {
      row.classList.toggle('drop-before', i === position);
      row.classList.toggle('drop-after', position === rows().length && i === position - 1);
    });
  };

  function start() {
    drag.active = true;
    drag.row.classList.add('dragging');
  }

  function end(commit) {
    if (!drag) return;
    const { active, index, position, row, timer } = drag;
    clearTimeout(timer);
    drag = null;
    if (!active) return;
    row.classList.remove('dragging');
    mark(-1);
    // The release that ends a drag is not a click on the row.
    const swallow = (event) => event.stopPropagation();
    list.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => list.removeEventListener('click', swallow, { capture: true }));
    if (commit && position !== null) onMove(index, position);
  }

  list.addEventListener('pointerdown', (event) => {
    const row = event.target.closest('li');
    if (!row || event.button !== 0 || event.target.closest('input, .eye')) return;
    const { pointerId, clientX, clientY, pointerType } = event;
    drag = { row, pointerId, x: clientX, y: clientY, pointerType, position: null };
    drag.index = rows().indexOf(row);
    if (pointerType === 'touch') drag.timer = setTimeout(start, HOLD);
  });

  window.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < SLACK) return;
      // A finger that moves before the hold ends is scrolling.
      if (drag.pointerType === 'touch') return end(false);
      start();
    }
    // Dragging past an edge of the panel scrolls it.
    const box = panel.getBoundingClientRect();
    if (event.clientY < box.top + 24) panel.scrollTop -= 12;
    if (event.clientY > box.bottom - 24) panel.scrollTop += 12;
    const above = rows().findIndex((row) => {
      const { top, height } = row.getBoundingClientRect();
      return event.clientY < top + height / 2;
    });
    drag.position = above < 0 ? rows().length : above;
    mark(drag.position);
  });
  window.addEventListener('pointerup', (event) => event.pointerId === drag?.pointerId && end(true));
  window.addEventListener(
    'pointercancel',
    (event) => event.pointerId === drag?.pointerId && end(false),
  );
  // Once a finger is dragging a row, the list must not scroll under it.
  list.addEventListener('touchmove', (event) => drag?.active && event.preventDefault(), {
    passive: false,
  });
  list.addEventListener('contextmenu', (event) => drag && event.preventDefault());
}
