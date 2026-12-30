// Number fields: arithmetic when typed, steps with the arrow keys and the mouse wheel.
import { evaluate } from '../core/expression.js';
import { t } from './i18n.js';

// `apply(doc, value)` stores the value; `key` merges quick steps into one undo entry.
export function bindNumber(input, app, apply, key) {
  const commit = () => {
    if (input.value.trim() !== '') {
      const value = evaluate(input.value);
      if (Number.isNaN(value)) app.notify(t('badExpression', { value: input.value }));
      else app.store.change((doc) => apply(doc, value));
    }
    input.blur();
    app.refresh();
  };
  const step = (direction, big) => {
    const value = evaluate(input.value);
    if (Number.isNaN(value) || input.matches(':disabled')) return;
    input.value = value + direction * (big ? 10 : 1);
    // While stepping, the field is rewritten with the limited value even though focused.
    input.dataset.stepping = 'true';
    app.store.change((doc) => apply(doc, Number(input.value)), key);
    app.refresh();
    delete input.dataset.stepping;
  };
  let scrolled = 0;
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    step(direction, event.shiftKey);
  });
  input.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      // Shift turns a vertical wheel into a horizontal one in most browsers.
      scrolled += event.deltaY || event.deltaX;
      if (Math.abs(scrolled) < 40) return;
      step(scrolled < 0 ? 1 : -1, event.shiftKey);
      scrolled = 0;
    },
    { passive: false },
  );
}

// Writes a value into a field, unless the user is typing in it.
export function showValue(input, value) {
  if (document.activeElement !== input || input.dataset.stepping) input.value = value;
}
