// Application entry point: wires the toolbar, shortcuts and file input to the two views.
import { evaluate } from './core/expression.js';
import { bounds, clamp } from './core/geometry.js';
import {
  MAX_TEXTURE,
  addImage,
  allOutputs,
  createDocument,
  findOutput,
  removeImage,
  setOutputCount,
  textureSize,
} from './core/model.js';
import { pack } from './core/pack.js';
import { angleOf, center, flipX, flipY, rectify, rotate, scale, sizeOf } from './core/quad.js';
import { createStore } from './core/store.js';
import { createCanvas, decodeFile } from './io/decode.js';
import { download, downloadOutputs, renderAtlas, renderOutput, toPng } from './io/render.js';
import { createTextures } from './io/textures.js';
import { createAtlasView } from './ui/atlas_view.js';
import { icons } from './ui/icons.js';
import { createSourceView } from './ui/source_view.js';

const $ = (id) => document.getElementById(id);

function checkerboardTile() {
  const tile = createCanvas(32, 32);
  const context = tile.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 32, 32);
  context.fillStyle = '#cccccc';
  context.fillRect(0, 0, 16, 16);
  context.fillRect(16, 16, 16, 16);
  return tile;
}

const store = createStore(createDocument());
const ui = {
  imageId: null,
  selectionId: null,
  outputIds: new Set(),
  drawing: false,
  draft: null,
  distort: false,
};
const app = {
  store,
  ui,
  textures: createTextures(),
  checkerboard: checkerboardTile(),
  pane: 'source',
  dragging: false,
};

const currentSelection = () => store.doc.selections.find((s) => s.id === ui.selectionId);
const singleOutput = () =>
  ui.outputIds.size === 1 ? findOutput(store.doc, [...ui.outputIds][0]) : undefined;

let toastTimer = 0;
app.notify = (message) => {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 5000);
};

const guard =
  (action) =>
  async (...args) => {
    try {
      await action(...args);
    } catch (error) {
      console.error(error);
      app.notify(`Operation failed: ${error.message}`);
    }
  };

const sourceView = createSourceView($('source'), app);
const atlasView = createAtlasView($('atlas'), app);

// Writes a value into an input, unless the user is typing in it.
const show = (id, value) => {
  if (document.activeElement !== $(id)) $(id).value = value;
};

// Undo, redo or a lower output count can remove what was selected.
function dropStaleSelection() {
  const { doc } = store;
  const alive = new Set(allOutputs(doc).map((item) => item.output.id));
  ui.outputIds = new Set([...ui.outputIds].filter((id) => alive.has(id)));
  if (!currentSelection()) ui.selectionId = null;
  if (!doc.images.some((image) => image.id === ui.imageId)) ui.imageId = null;
  if (!doc.images.some((image) => image.id === ui.draft?.imageId)) ui.draft = null;
}

app.refresh = () => {
  const { doc } = store;
  dropStaleSelection();
  $('hint').hidden = doc.images.length > 0;

  const selection = currentSelection();
  $('selection-panel').disabled = !selection;
  const size = selection ? textureSize(selection) : null;
  show('count', selection?.outputs.length ?? '');
  show('texture-width', size?.w ?? '');
  show('texture-height', size?.h ?? '');

  const item = singleOutput();
  $('output-panel').disabled = ui.outputIds.size === 0;
  const box = item ? sizeOf(item.output.quad) : null;
  show('output-width', box ? Math.round(box.w) : '');
  show('output-height', box ? Math.round(box.h) : '');
  show('output-angle', item ? Math.round((angleOf(item.output.quad) * 180) / Math.PI) : '');

  show('atlas-width', doc.atlas.width);
  show('atlas-height', doc.atlas.height);
  show('padding', doc.atlas.padding);
  show('background', doc.atlas.background);
  $('transparent').checked = doc.atlas.transparent;
  $('draw').classList.toggle('active', ui.drawing);
  $('distort').classList.toggle('active', ui.distort);
  sourceView.invalidate();
  atlasView.invalidate();
};
store.subscribe(app.refresh);

app.showMenu = (x, y, entries) => {
  const menu = $('menu');
  menu.replaceChildren(
    ...entries.map(([icon, label, action]) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.innerHTML = icons[icon];
      button.append(label);
      button.addEventListener('click', () => {
        menu.hidden = true;
        guard(action)();
      });
      item.append(button);
      return item;
    }),
  );
  menu.hidden = false;
  menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth)}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight)}px`;
};
window.addEventListener('pointerdown', (event) => {
  if (!$('menu').contains(event.target)) $('menu').hidden = true;
});

app.copyOutput = async ({ selection, output }) => {
  const blob = await toPng(renderOutput(selection, output, app.textures));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  app.notify('Copied to the clipboard.');
};
app.saveOutput = async ({ selection, output }) => {
  const blob = await toPng(renderOutput(selection, output, app.textures));
  download(blob, `texture-${output.id}.png`);
};

// Files are decoded one by one so that a broken one does not stop the others.
async function loadFiles(files) {
  const failed = [];
  for (const file of files) {
    try {
      const canvas = await decodeFile(file);
      store.change((doc) => {
        const image = addImage(doc, file.name, canvas.width, canvas.height);
        app.textures.addSource(image.id, canvas);
        ui.imageId = image.id;
      });
      sourceView.fit();
    } catch (error) {
      console.error(error);
      failed.push(`${file.name}: ${error.message ?? 'cannot be decoded'}`);
    }
  }
  if (failed.length) app.notify(`Could not load:\n${failed.join('\n')}`);
}

function removeSelected() {
  if (app.pane === 'atlas') {
    if (!ui.outputIds.size) return;
    store.change((doc) => {
      for (const selection of doc.selections) {
        selection.outputs = selection.outputs.filter((o) => !ui.outputIds.has(o.id));
      }
    });
    ui.outputIds = new Set();
  } else if (ui.selectionId) {
    store.change((doc) => {
      doc.selections = doc.selections.filter((s) => s.id !== ui.selectionId);
    });
    ui.selectionId = null;
  } else if (ui.imageId) {
    store.change((doc) => removeImage(doc, ui.imageId));
    ui.imageId = null;
    sourceView.fit();
  }
  app.refresh();
}

function autoPack() {
  store.change((doc) => {
    const items = allOutputs(doc);
    const boxes = items.map((item) => bounds(item.output.quad));
    const spots = pack(boxes, doc.atlas, doc.atlas.padding);
    if (!spots) return app.notify('The outputs do not fit. Lower the padding.');
    items.forEach(({ output }, i) => {
      const box = boxes[i];
      const factor = spots[i].w / box.w;
      output.quad = output.quad.map((p) => ({
        x: spots[i].x + (p.x - box.x) * factor,
        y: spots[i].y + (p.y - box.y) * factor,
      }));
    });
  });
}

// On narrow screens only one panel is visible, picked by these tabs.
function showTab(name) {
  app.pane = name;
  document.body.dataset.tab = name;
  for (const tab of document.querySelectorAll('[data-tab-button]')) {
    tab.classList.toggle('active', tab.dataset.tabButton === name);
  }
  requestAnimationFrame(() => (name === 'atlas' ? atlasView : sourceView).fit());
}

const toggle = (key) => () => {
  ui[key] = !ui[key];
  ui.draft = null;
  app.refresh();
};

const actions = {
  open: () => $('files').click(),
  rectangle: () => sourceView.addRectangle(),
  draw: toggle('drawing'),
  delete: removeSelected,
  undo: () => store.undo(),
  redo: () => store.redo(),
  fit: () => {
    sourceView.fit();
    atlasView.fit();
  },
  pack: autoPack,
  distort: toggle('distort'),
  'flip-x': () => atlasView.apply(flipX),
  'flip-y': () => atlasView.apply(flipY),
  rectify: () => atlasView.apply(rectify),
  'auto-size': () => store.change(() => (currentSelection().size = null)),
  'tab-source': () => showTab('source'),
  'tab-atlas': () => showTab('atlas'),
  'copy-output': async () => {
    const item = singleOutput();
    if (!item) return app.notify('Select a single output first.');
    await app.copyOutput(item);
  },
  'save-output': async () => {
    const item = singleOutput();
    if (!item) return app.notify('Select a single output first.');
    await app.saveOutput(item);
  },
  'export-atlas': async () => {
    download(await toPng(renderAtlas(store.doc, app.textures)), 'atlas.png');
  },
  'export-textures': async () => {
    if (!allOutputs(store.doc).length) return app.notify('There are no outputs to save.');
    await downloadOutputs(store.doc, app.textures);
  },
};

for (const button of document.querySelectorAll('button[data-icon]')) {
  button.insertAdjacentHTML('afterbegin', icons[button.dataset.icon]);
  button.addEventListener('click', guard(actions[button.id]));
}

// Number fields accept arithmetic; arrow keys step the value by one (ten with Shift).
const onNumber = (id, apply) => {
  const input = $(id);
  const commit = () => {
    if (input.value.trim() !== '') {
      const value = evaluate(input.value);
      if (Number.isNaN(value)) app.notify(`Invalid expression: ${input.value}`);
      else store.change((doc) => apply(doc, value));
    }
    input.blur();
    app.refresh();
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    const value = evaluate(input.value);
    if (!direction || Number.isNaN(value)) return;
    event.preventDefault();
    input.value = value + direction * (event.shiftKey ? 10 : 1);
    store.change((doc) => apply(doc, Number(input.value)));
  });
};

onNumber('count', (doc, value) => setOutputCount(doc, currentSelection(), value));
for (const [id, key] of [
  ['texture-width', 'w'],
  ['texture-height', 'h'],
]) {
  onNumber(id, (_, value) => {
    const selection = currentSelection();
    selection.size = { ...textureSize(selection), [key]: clamp(value, 1, MAX_TEXTURE) };
  });
}
// Output fields apply to every selected output.
const onOutputs = (id, transform) =>
  onNumber(id, (doc, value) => {
    for (const outputId of ui.outputIds) {
      const { output } = findOutput(doc, outputId);
      output.quad = transform(output.quad, value);
    }
  });

for (const [id, key] of [
  ['output-width', 'w'],
  ['output-height', 'h'],
]) {
  onOutputs(id, (quad, value) => {
    const factor = Math.max(1, value) / sizeOf(quad)[key];
    const [sx, sy] = key === 'w' ? [factor, 1] : [1, factor];
    return scale(quad, quad[0], sx, sy, angleOf(quad));
  });
}
onOutputs('output-angle', (quad, value) =>
  rotate(quad, center(quad), (value * Math.PI) / 180 - angleOf(quad)),
);
for (const [id, key, min, max] of [
  ['atlas-width', 'width', 1, 8192],
  ['atlas-height', 'height', 1, 8192],
  ['padding', 'padding', 0, 512],
]) {
  onNumber(id, (doc, value) => (doc.atlas[key] = clamp(Math.round(value), min, max)));
}
$('transparent').addEventListener('change', (event) => {
  store.change((doc) => (doc.atlas.transparent = event.target.checked));
});
$('background').addEventListener('change', (event) => {
  store.change((doc) => (doc.atlas.background = event.target.value));
});

$('files').addEventListener('change', async (event) => {
  await loadFiles([...event.target.files]);
  event.target.value = '';
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  loadFiles([...event.dataTransfer.files]);
});
window.addEventListener('paste', (event) => loadFiles([...event.clipboardData.files]));

const shortcuts = {
  KeyQ: 'open',
  KeyS: 'rectangle',
  KeyA: 'draw',
  KeyX: 'delete',
  Delete: 'delete',
  KeyP: 'pack',
  KeyT: 'distort',
  KeyD: 'export-textures',
  KeyF: 'export-atlas',
  Digit0: 'fit',
};
window.addEventListener('keydown', (event) => {
  if (event.target.matches('input:not([type=checkbox])')) return;
  if (event.ctrlKey || event.metaKey) {
    if (event.code !== 'KeyZ' && event.code !== 'KeyY') return;
    event.preventDefault();
    if (event.code === 'KeyY' || event.shiftKey) store.redo();
    else store.undo();
  } else if (event.code === 'Escape') {
    ui.drawing = false;
    ui.draft = null;
    ui.selectionId = null;
    ui.imageId = null;
    ui.outputIds = new Set();
    $('menu').hidden = true;
    app.refresh();
  } else if (shortcuts[event.code]) {
    event.preventDefault();
    guard(actions[shortcuts[event.code]])();
  }
});

app.refresh();
requestAnimationFrame(() => atlasView.fit());
