// The layer list on the atlas: order, visibility, blend mode and opacity.
import { BLEND_MODES, layers } from '../core/layers.js';
import { findOutput } from '../core/model.js';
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

export function createLayersPanel(root, app) {
  const { store, ui, textures } = app;
  const list = root.querySelector('ol');
  let signature = [];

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

  function row(item) {
    const { doc } = store;
    const { output } = item;
    const eye = document.createElement('button');
    eye.className = 'eye';
    eye.innerHTML = icons[output.hidden ? 'visibility_off' : 'visibility'];
    eye.title = t('visibility');
    eye.addEventListener('click', () => toggleHidden(output.id));

    const name = document.createElement('button');
    name.className = 'name';
    name.classList.toggle('active', ui.outputIds.has(output.id));
    // The thumbnail shows the layer as drawn: painted and filtered.
    const thumb = document.createElement('canvas');
    thumb.width = 28;
    thumb.height = 28;
    const shown = textures.layer(item, doc, { stale: true }).canvas;
    const fit = 28 / Math.max(shown.width, shown.height);
    thumb.getContext('2d').drawImage(shown, 0, 0, shown.width * fit, shown.height * fit);
    const label = layerLabel(doc, item);
    name.append(thumb, label);
    name.addEventListener('click', (event) => select(item, event.shiftKey || event.ctrlKey));

    const line = document.createElement('li');
    line.append(eye, name);
    return line;
  }

  return {
    refresh() {
      if (ui.panel !== 'layers') return;
      const items = layers(store.doc).reverse();
      // Rebuilding on every redraw would break clicks while something is being dragged.
      // A layer canvas is a new object (or gets a new entry) whenever its content changes.
      const next = [
        document.documentElement.lang,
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
      signature = next;
      list.replaceChildren(...items.map(row));
    },
    modes: () => Object.fromEntries(BLEND_MODES.map((mode) => [mode, blendName(mode)])),
  };
}
