// The layer list on the atlas: order, visibility, blend mode and opacity.
import { BLEND_MODES, layers } from '../core/layers.js';
import { findOutput } from '../core/model.js';
import { paintedTexture } from '../io/paint.js';
import { icons } from './icons.js';
import { t } from './i18n.js';

export const blendName = (mode) => t(`blend_${mode}`);

export function createLayersPanel(root, app) {
  const { store, ui, textures } = app;
  const list = root.querySelector('ol');
  let signature = '';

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
    const { selection, output } = item;
    const eye = document.createElement('button');
    eye.className = 'eye';
    eye.innerHTML = icons[output.hidden ? 'visibility_off' : 'visibility'];
    eye.title = t('visibility');
    eye.addEventListener('click', () => toggleHidden(output.id));

    const name = document.createElement('button');
    name.className = 'name';
    name.classList.toggle('active', ui.outputIds.has(output.id));
    const thumb = document.createElement('canvas');
    thumb.width = 28;
    thumb.height = 28;
    const source = textures.of(item, { stale: true }).canvas;
    const fit = 28 / Math.max(source.width, source.height);
    thumb.getContext('2d').drawImage(source, 0, 0, source.width * fit, source.height * fit);
    let label = `${t('blankLayer')} ${output.number}`;
    if (selection) {
      const image = doc.images.find((i) => i.id === selection.imageId);
      const number = doc.selections.findIndex((s) => s.id === selection.id) + 1;
      const copy = selection.outputs.findIndex((o) => o.id === output.id) + 1;
      label = `${number}.${copy} ${image.name}`;
    } else {
      const painted = paintedTexture(textures.of(item), output).canvas;
      thumb.getContext('2d').drawImage(painted, 0, 0, painted.width * fit, painted.height * fit);
    }
    name.append(thumb, label);
    name.addEventListener('click', (event) => select(item, event.shiftKey || event.ctrlKey));

    const line = document.createElement('li');
    line.append(eye, name);
    return line;
  }

  return {
    refresh() {
      root.hidden = !ui.layers;
      if (root.hidden) return;
      const items = layers(store.doc).reverse();
      // Rebuilding on every redraw would break clicks while something is being dragged.
      const next = JSON.stringify([
        document.documentElement.lang,
        items.map(({ selection, output }) => [
          output.id,
          Boolean(output.hidden),
          ui.outputIds.has(output.id),
          textures.of({ selection, output }, { stale: true }).key,
          output.strokes?.length,
        ]),
      ]);
      if (next === signature) return;
      signature = next;
      list.replaceChildren(...items.map(row));
    },
    modes: () => Object.fromEntries(BLEND_MODES.map((mode) => [mode, blendName(mode)])),
  };
}
