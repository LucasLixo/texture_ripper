// Floating elements (menu, color picker) that never leave the window.
const MARGIN = 4;
// Open elements and the position each one asked for.
const open = new Map();

function place(element, { x, y }) {
  element.style.maxWidth = `${innerWidth - MARGIN * 2}px`;
  element.style.maxHeight = `${innerHeight - MARGIN * 2}px`;
  element.style.left = '0px';
  element.style.top = '0px';
  const { width, height } = element.getBoundingClientRect();
  element.style.left = `${Math.max(MARGIN, Math.min(x, innerWidth - width - MARGIN))}px`;
  element.style.top = `${Math.max(MARGIN, Math.min(y, innerHeight - height - MARGIN))}px`;
}

export function showPopup(element, x, y) {
  hidePopups();
  element.hidden = false;
  open.set(element, { x, y });
  place(element, { x, y });
}

export function hidePopups() {
  for (const element of open.keys()) element.hidden = true;
  open.clear();
}

// Touches on the virtual mouse pad must not close what its cursor is about to click.
window.addEventListener('pointerdown', (event) => {
  if (event.target.closest?.('#pad')) return;
  if (![...open.keys()].some((element) => element.contains(event.target))) hidePopups();
});
// The on screen keyboard resizes the page, so popups move instead of closing.
window.addEventListener('resize', () => open.forEach((at, element) => place(element, at)));
