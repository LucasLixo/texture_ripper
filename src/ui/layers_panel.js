// The layer list on the atlas: order, visibility, blend mode and opacity.
import { BLEND_MODES, layers, moveLayers } from '../core/layers.js';
import { findOutput } from '../core/model.js';
import { createDragOrder } from './drag_order.js';
import { icons } from './icons.js';
import { t } from './i18n.js';

export const blendName = (mode) => t(`blend_${mode}`);

// How a layer is called in lists.
export function layerLabel(doc, { selection, output }) {
  if (output.name) return output.name;
  if (selection) {
    const image = doc.images.find((i) => i.id === selection.imageId);
    const number = doc.selections.findIndex((s) => s.id === selection.id) + 1;
    const copy = selection.outputs.findIndex((o) => o.id === output.id) + 1;
    return `${number}.${copy} ${image.name}`;
  }
  const { content } = output;
  if (!content) return `${t('blankLayer')} ${output.number}`;
  return content.type === 'text' ? content.text.split('\n')[0] : t(`shape_${content.type}`);
}

const DOUBLE_TAP = 400;

export function createLayersPanel(root, app) {
  const { store, ui, textures } = app;
  const list = root.querySelector('ol');
  let signature = [];
  // Id of the layer being renamed in its row, and the last tap on a name.
  let renaming = null;
  let tapped = { id: null, at: 0 };
  let items = [];

  createDragOrder(root, list, (index, position) => {
    const { id } = items[index].output;
    // Dragging one of several selected layers takes all of them.
    const ids = ui.outputIds.has(id) ? new Set(ui.outputIds) : new Set([id]);
    store.change((doc) => moveLayers(doc, ids, position));
  });

  const toggleHidden = (id) =>
    store.change((doc) => {
      const { output } = findOutput(doc, id);
      output.hidden = !output.hidden;
    });

  function select(item, extend) {
    const { id } = item.output;
    if (extend) {
      if (!ui.outputIds.delete(id)) ui.outputIds.add(id);
    } else ui.outputIds = new Set([id]);
    ui.selectionId = item.selection?.id ?? null;
    app.pane = 'atlas';
    app.refresh();
  }

  // A second tap soon after the first one on a name starts renaming.
  function tap(item, event) {
    const { id } = item.output;
    const twice = tapped.id === id && event.timeStamp - tapped.at < DOUBLE_TAP;
    tapped = { id, at: twice ? 0 : event.timeStamp };
    if (twice) renaming = id;
    select(item, event.shiftKey || event.ctrlKey);
  }

  // Text field in place of the name. An empty name brings the automatic one back.
  function nameField(item) {
    const { id, name } = item.output;
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.maxLength = 80;
    input.value = name ?? '';
    input.placeholder = layerLabel(store.doc, { ...item, output: { ...item.output, name: '' } });
    input.setAttribute('aria-label', t('layerName'));
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      renaming = null;
      const value = input.value.trim();
      if (save && value !== (name ?? '')) {
        store.change((doc) => (findOutput(doc, id).output.name = value));
      }
      app.refresh();
    };
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') finish(true);
      if (event.key === 'Escape') finish(false);
      event.stopPropagation();
    });
    return input;
  }

  function row(item) {
    const { doc } = store;
    const { output } = item;
    const eye = document.createElement('button');
    eye.className = 'eye';
    eye.innerHTML = icons[output.hidden ? 'visibility_off' : 'visibility'];
    eye.title = t('visibility');
    eye.addEventListener('click', () => toggleHidden(output.id));

    const editing = renaming === output.id;
    const name = document.createElement(editing ? 'div' : 'button');
    name.className = 'name';
    name.classList.toggle('active', ui.outputIds.has(output.id));
    // The thumbnail shows the layer as drawn: painted and filtered.
    const thumb = document.createElement('canvas');
    thumb.width = 28;
    thumb.height = 28;
    const shown = textures.layer(item, doc, { stale: true }).canvas;
    const fit = 28 / Math.max(shown.width, shown.height);
    thumb.getContext('2d').drawImage(shown, 0, 0, shown.width * fit, shown.height * fit);
    if (editing) {
      name.append(thumb, nameField(item));
      // A further click on the row, outside the text, keeps the field open.
      name.addEventListener('mousedown', (e) => e.target.matches('input') || e.preventDefault());
    } else {
      name.append(thumb, layerLabel(doc, item));
      name.addEventListener('click', (event) => tap(item, event));
    }

    const line = document.createElement('li');
    line.append(eye, name);
    return line;
  }

  return {
    refresh() {
      if (ui.panel !== 'layers') return;
      items = layers(store.doc).reverse();
      // Rebuilding on every redraw would break clicks while something is being dragged.
      // A layer canvas is a new object (or gets a new entry) whenever its content changes.
      const next = [
        document.documentElement.lang,
        renaming,
        ...items.flatMap(({ selection, output }) => [
          output.id,
          Boolean(output.hidden),
          output.name,
          output.content?.text,
          ui.outputIds.has(output.id),
          textures.layer({ selection, output }, store.doc, { stale: true }),
        ]),
      ];
      if (next.length === signature.length && next.every((v, i) => v === signature[i])) return;
      if (renaming !== null && list.querySelector('input') === document.activeElement) return;
      signature = next;
      list.replaceChildren(...items.map(row));
      const field = list.querySelector('input');
      field?.focus();
      field?.select();
    },
    modes: () => Object.fromEntries(BLEND_MODES.map((mode) => [mode, blendName(mode)])),
  };
}
