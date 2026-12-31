// The filter stack of the selected layer, inside the layers panel.
import { FILTERS } from '../core/filters.js';
import { clamp } from '../core/geometry.js';
import { findOutput } from '../core/model.js';
import { icons } from './icons.js';
import { t } from './i18n.js';
import { bindNumber, showValue } from './number_field.js';

export function createFilterList(list, app) {
  const { store, ui } = app;
  let signature = '';
  let rows = [];

  // Filters shown are those of the first selected layer; edits go to the same position in all.
  const current = () => findOutput(store.doc, [...ui.outputIds][0])?.output.filters ?? [];

  const each = (index, change) => (doc) => {
    const reference = current()[index];
    for (const id of ui.outputIds) {
      const { output } = findOutput(doc, id);
      const filter = output.filters?.[index];
      if (filter && filter.type === reference.type) change(output, filter);
    }
  };

  function row(filter, index) {
    const shader = store.doc.shaders.find((s) => s.id === filter.shader);
    const range = filter.type === 'shader' ? { min: 0, max: 100 } : FILTERS[filter.type];
    const label = document.createElement('span');
    label.textContent = shader ? shader.name : t(`filter_${filter.type}`);

    const set = (doc, value) =>
      each(index, (_, f) => (f.value = clamp(value, range.min, range.max)))(doc);
    const number = document.createElement('input');
    number.type = 'text';
    number.autocomplete = 'off';
    number.setAttribute('aria-label', label.textContent);
    bindNumber(number, app, set, `filter ${index}`);
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = range.min;
    slider.max = range.max;
    slider.addEventListener('input', () => {
      store.change((doc) => set(doc, Number(slider.value)), `filter ${index}`);
    });

    const button = (icon, title, action) => {
      const element = document.createElement('button');
      element.innerHTML = icons[icon];
      element.title = t(title);
      element.className = icon;
      element.addEventListener('click', action);
      return element;
    };
    const head = document.createElement('div');
    head.append(label, number);
    if (shader) head.append(button('code', 'editShader', () => app.editShader(shader.id)));
    head.append(
      button('close', 'removeFilter', () =>
        store.change(each(index, (output) => output.filters.splice(index, 1))),
      ),
    );
    const item = document.createElement('li');
    item.append(head, slider);
    return { item, number, slider };
  }

  return {
    refresh() {
      const filters = current();
      const next = JSON.stringify([
        document.documentElement.lang,
        [...ui.outputIds],
        filters.map((f) => [f.type, f.shader]),
        store.doc.shaders.map((s) => s.name),
      ]);
      if (next !== signature) {
        signature = next;
        rows = filters.map(row);
        list.replaceChildren(...rows.map((r) => r.item));
      }
      filters.forEach((filter, i) => {
        showValue(rows[i].number, Math.round(filter.value));
        rows[i].slider.value = filter.value;
      });
    },
  };
}
