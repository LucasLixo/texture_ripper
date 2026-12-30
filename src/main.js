// Application entry point: wires the toolbar, shortcuts and file input to the two views.
import { evaluate } from './core/expression.js';
import { bounds, clamp } from './core/geometry.js';
import {
  MAX_TEXTURE,
  addBlankLayer,
  addImage,
  allOutputs,
  createDocument,
  duplicateLayers,
  findOutput,
  removeImage,
  removeLayers,
  setAtlasSize,
  setOutputCount,
  textureSize,
} from './core/model.js';
import { reorder } from './core/layers.js';
import { pack } from './core/pack.js';
import { angleOf, center, flipX, flipY, rectify, rotate, scale, sizeOf } from './core/quad.js';
import { createStore } from './core/store.js';
import { FORMATS, encode } from './io/encode.js';
import { createCanvas, decodeFile } from './io/decode.js';
import { download, downloadOutputs, renderAtlas, renderOutput } from './io/render.js';
import { createTextures } from './io/textures.js';
import { createAtlasView } from './ui/atlas_view.js';
import { createColorPicker } from './ui/color_picker.js';
import { blendName, createLayersPanel } from './ui/layers_panel.js';
import { LANGUAGES, setLanguage, t } from './ui/i18n.js';
import { hidePopups, showPopup } from './ui/popup.js';
import { createVirtualMouse } from './ui/virtual_mouse.js';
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

// Preferences survive a reload when the browser allows storage.
const prefs = {
  get(key, fallback) {
    try {
      return localStorage.getItem(`texture_ripper.${key}`) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`texture_ripper.${key}`, value);
    } catch {
      // Storage is blocked; the choice lasts until the page is closed.
    }
  },
};

const store = createStore(createDocument());
const ui = {
  imageId: null,
  selectionId: null,
  outputIds: new Set(),
  drawing: false,
  boxing: false,
  draft: null,
  distort: false,
  erase: false,
  paint: false,
  color: prefs.get('color', '#ff0000'),
  // Set while the eyedropper waits for a click: receives the picked color.
  picking: null,
  // Camera tool of each panel: dragging moves the view.
  pan: { source: false, atlas: false },
  brush: 32,
  layers: false,
  format: 'png',
  quality: 92,
  language: prefs.get('language', 'auto'),
};
if (prefs.get('format') in FORMATS) ui.format = prefs.get('format');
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
      app.notify(t('failed', { reason: t(error.message) }));
    }
  };

const sourceView = createSourceView($('source'), app);
const atlasView = createAtlasView($('atlas'), app);
const layersPanel = createLayersPanel($('layers-panel'), app);

// Applies `change` to every selected output.
const eachOutput = (change, key) =>
  store.change((doc) => {
    for (const id of ui.outputIds) change(findOutput(doc, id).output);
  }, key);
app.reorder = (action) => store.change((doc) => reorder(doc, ui.outputIds, action));

// Writes a value into an input, unless the user is typing in it. While a field is being
// stepped it is written anyway, so that it shows the value after limits are applied.
let stepping = null;
const show = (id, value) => {
  if (document.activeElement !== $(id) || stepping === id) $(id).value = value;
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
  $('background').style.background = doc.atlas.background;
  $('format').textContent = FORMATS[ui.format].label;
  $('quality-field').hidden = !FORMATS[ui.format].lossy;
  show('quality', ui.quality);
  $('erase').classList.toggle('active', ui.erase);
  $('brush-field').hidden = !ui.erase && !ui.paint;
  $('paint').classList.toggle('active', ui.paint);
  $('paint-color').hidden = !ui.paint;
  $('paint-color').style.background = ui.color;
  $('source-pan').classList.toggle('active', ui.pan.source);
  $('atlas-pan').classList.toggle('active', ui.pan.atlas);
  document.body.classList.toggle('picking', Boolean(ui.picking));
  $('cancel-pick').hidden = !ui.picking;
  show('brush', ui.brush);
  $('transparent').checked = doc.atlas.transparent;
  $('draw').classList.toggle('active', ui.drawing);
  $('straight').classList.toggle('active', ui.boxing);
  $('distort').classList.toggle('active', ui.distort);
  const selected = [...ui.outputIds].map((id) => findOutput(doc, id).output);
  $('layers').classList.toggle('active', ui.layers);
  $('layer-settings').disabled = !selected.length;
  $('layer-duplicate').disabled = !selected.length;
  $('blend').textContent = blendName(selected[0]?.blend ?? 'source-over');
  const opacity = selected.length ? Math.round(selected[0].opacity * 100) : '';
  show('opacity', opacity);
  $('opacity-range').value = opacity === '' ? 100 : opacity;
  layersPanel.refresh();
  sourceView.invalidate();
  atlasView.invalidate();
};
store.subscribe(app.refresh);

// 100% means one atlas pixel per screen (CSS) pixel.
app.showZoom = (panel, scale) => {
  $(`${panel}-zoom`).textContent = `${Math.round(scale * 100)}%`;
};

app.pickColor = (hex) => {
  const use = ui.picking;
  ui.picking = null;
  // Tapping where there is no color leaves the eyedropper, so it never traps the user.
  if (hex) {
    $('toast').hidden = true;
    use(hex);
  } else app.notify(t('pickCancelled'));
  app.refresh();
};

const stopPicking = () => {
  ui.picking = null;
  app.refresh();
};

app.showMenu = (x, y, entries) => {
  const menu = $('menu');
  menu.replaceChildren(
    ...entries.map(([icon, label, action, active]) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      if (icon) button.innerHTML = icons[icon];
      button.append(label);
      button.classList.toggle('active', Boolean(active));
      button.addEventListener('click', () => {
        hidePopups();
        guard(action)();
      });
      item.append(button);
      return item;
    }),
  );
  showPopup(menu, x, y);
};

// A list of choices opened next to the button that owns it (never a native dropdown).
function showChoices(anchor, choices, current, choose) {
  const box = $(anchor).getBoundingClientRect();
  app.showMenu(
    box.left,
    box.bottom + 4,
    Object.entries(choices).map(([key, label]) => [
      null,
      label,
      () => choose(key),
      key === current,
    ]),
  );
}

const chooseLanguage = (choice) => {
  ui.language = choice;
  prefs.set('language', choice);
  setLanguage(choice);
  app.refresh();
};

const colorPicker = createColorPicker($('picker'), {
  // Some browsers refuse the clipboard API for local files: copy the selected text instead.
  async copy(field) {
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      field.select();
      const copied = document.execCommand('copy');
      field.blur();
      if (!copied) return app.notify(t('copyFailed'));
    }
    app.notify(t('copiedText', { value: field.value }));
  },
  eyedropper(use) {
    ui.picking = use;
    app.notify(t('pickHint'));
    app.refresh();
  },
});

const backgroundEdit = () => {
  const before = store.snapshot();
  return {
    preview(hex) {
      store.doc.atlas.background = hex;
      app.refresh();
    },
    end: () => store.commit(before),
  };
};
const paintEdit = () => ({
  preview(hex) {
    ui.color = hex;
    app.refresh();
  },
  end: () => prefs.set('color', ui.color),
});
const openPicker = (button, color, edit) => {
  stopPicking();
  const box = $(button).getBoundingClientRect();
  colorPicker.open(color, box.left, box.bottom + 4, edit);
};

const mouse = createVirtualMouse({
  pad: $('pad'),
  stick: $('stick'),
  knob: $('knob'),
  cursor: $('cursor'),
  click: $('pad-click'),
  hold: $('pad-hold'),
  menu: $('pad-menu'),
});
$('cursor').innerHTML = icons.near_me;

const exportOptions = () => ({
  format: ui.format,
  quality: ui.quality,
  background: store.doc.atlas.background,
});

// The clipboard only takes PNG, whatever the chosen file format is.
app.copyOutput = async (item) => {
  const canvas = renderOutput(item, app.textures);
  const blob = await encode(canvas, 'png', exportOptions());
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  app.notify(t('copied'));
};
app.saveOutput = async (item) => {
  const { output } = item;
  const canvas = renderOutput(item, app.textures);
  const blob = await encode(canvas, ui.format, exportOptions());
  download(blob, `texture-${output.id}.${FORMATS[ui.format].extension}`);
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
      failed.push(`${file.name}: ${t(error.message || 'errorDecode')}`);
    }
  }
  if (failed.length) app.notify(t('loadFailed', { files: failed.join('\n') }));
}

function removeSelected() {
  if (app.pane === 'atlas') {
    if (!ui.outputIds.size) return;
    store.change((doc) => removeLayers(doc, ui.outputIds));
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
    const items = allOutputs(doc).filter((item) => item.selection);
    const boxes = items.map((item) => bounds(item.output.quad));
    const spots = pack(boxes, doc.atlas, doc.atlas.padding);
    if (!spots) return app.notify(t('noFit'));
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
}

// The atlas tools exclude each other.
const TOOLS = ['distort', 'erase', 'paint'];
const toggle = (key) => () => {
  ui[key] = !ui[key];
  ui.picking = null;
  if (key === 'drawing' || key === 'boxing') {
    ui.pan.source = false;
    if (ui[key]) ui[key === 'drawing' ? 'boxing' : 'drawing'] = false;
  }
  if (ui[key] && TOOLS.includes(key)) {
    for (const other of TOOLS) ui[other] = other === key;
    ui.pan.atlas = false;
  }
  ui.draft = null;
  app.refresh();
};

const actions = {
  open: () => $('files').click(),
  straight: () => {
    if (!store.doc.images.length) return app.notify(t('addFirst'));
    toggle('boxing')();
  },
  rectangle: () => {
    ui.picking = null;
    ui.drawing = false;
    ui.boxing = false;
    ui.draft = null;
    sourceView.addRectangle();
  },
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
    if (!item) return app.notify(t('selectOne'));
    await app.copyOutput(item);
  },
  'save-output': async () => {
    const item = singleOutput();
    if (!item) return app.notify(t('selectOne'));
    await app.saveOutput(item);
  },
  'export-atlas': async () => {
    const canvas = renderAtlas(store.doc, app.textures);
    const blob = await encode(canvas, ui.format, exportOptions());
    download(blob, `atlas.${FORMATS[ui.format].extension}`);
  },
  'export-textures': async () => {
    if (!allOutputs(store.doc).some((item) => item.selection)) return app.notify(t('noOutputs'));
    await downloadOutputs(store.doc, app.textures, exportOptions());
  },
  'atlas-reset': () => atlasView.fit(),
  erase: toggle('erase'),
  restore: () =>
    store.change((doc) => {
      for (const id of ui.outputIds) delete findOutput(doc, id).output.strokes;
    }),
  mouse: () => $('mouse').classList.toggle('active', mouse.toggle()),
  language: () =>
    showChoices('language', { auto: t('auto'), ...LANGUAGES }, ui.language, chooseLanguage),
  format: () => {
    const labels = Object.fromEntries(Object.entries(FORMATS).map(([k, f]) => [k, f.label]));
    showChoices('format', labels, ui.format, (format) => {
      ui.format = format;
      prefs.set('format', format);
      app.refresh();
    });
  },
  background: () => openPicker('background', store.doc.atlas.background, backgroundEdit),
  'paint-color': () => openPicker('paint-color', ui.color, paintEdit),
  paint: toggle('paint'),
  'source-pan': () => {
    ui.pan.source = !ui.pan.source;
    ui.drawing = false;
    ui.boxing = false;
    ui.draft = null;
    ui.picking = null;
    app.refresh();
  },
  'atlas-pan': () => {
    ui.pan.atlas = !ui.pan.atlas;
    ui.picking = null;
    app.refresh();
  },
  'cancel-pick': stopPicking,
  layers: () => {
    ui.layers = !ui.layers;
    app.refresh();
  },
  blend: () =>
    showChoices(
      'blend',
      layersPanel.modes(),
      findOutput(store.doc, [...ui.outputIds][0])?.output.blend,
      (mode) => eachOutput((output) => (output.blend = mode)),
    ),
  'layer-new': () => {
    store.change((doc) => {
      ui.outputIds = new Set([addBlankLayer(doc).id]);
    });
    ui.selectionId = null;
    app.pane = 'atlas';
    app.refresh();
  },
  'layer-duplicate': () => {
    store.change((doc) => {
      ui.outputIds = new Set(duplicateLayers(doc, ui.outputIds));
    });
    app.pane = 'atlas';
  },
  'to-front': () => app.reorder('front'),
  forward: () => app.reorder('forward'),
  backward: () => app.reorder('backward'),
  'to-back': () => app.reorder('back'),
  'source-reset': () => sourceView.fit(),
  focus: () => {
    const { images } = store.doc;
    if (!images.length) return app.notify(t('addFirst'));
    const names = Object.fromEntries(
      images.map((image, index) => [image.id, `${index + 1}. ${image.name}`]),
    );
    showChoices('focus', names, String(ui.imageId), (id) => {
      ui.imageId = Number(id);
      ui.selectionId = null;
      sourceView.focus(ui.imageId);
      app.refresh();
    });
  },
};

for (const button of document.querySelectorAll('button[data-icon]')) {
  button.insertAdjacentHTML('afterbegin', icons[button.dataset.icon]);
}
for (const element of document.querySelectorAll('span[data-icon]')) {
  element.innerHTML = icons[element.dataset.icon];
}
for (const [id, action] of Object.entries(actions)) {
  $(id)?.addEventListener('click', guard(action));
}

// Number fields accept arithmetic. Arrow keys and the mouse wheel step by one (ten with Shift).
const onNumber = (id, apply) => {
  const input = $(id);
  const commit = () => {
    if (input.value.trim() !== '') {
      const value = evaluate(input.value);
      if (Number.isNaN(value)) app.notify(t('badExpression', { value: input.value }));
      else store.change((doc) => apply(doc, value));
    }
    input.blur();
    app.refresh();
  };
  const step = (direction, big) => {
    const value = evaluate(input.value);
    if (Number.isNaN(value) || input.matches(':disabled')) return;
    input.value = value + direction * (big ? 10 : 1);
    stepping = id;
    store.change((doc) => apply(doc, Number(input.value)), id);
    app.refresh();
    stepping = null;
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
};

onNumber('quality', (_, value) => (ui.quality = clamp(Math.round(value), 1, 100)));
onNumber('brush', (_, value) => (ui.brush = clamp(Math.round(value), 1, 1024)));
const setOpacity = (value) =>
  eachOutput((output) => (output.opacity = clamp(Math.round(value), 0, 100) / 100), 'opacity');
onNumber('opacity', (_, value) => setOpacity(value));
$('opacity-range').addEventListener('input', (event) => setOpacity(Number(event.target.value)));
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
for (const [id, key] of [
  ['atlas-width', 'width'],
  ['atlas-height', 'height'],
]) {
  onNumber(id, (doc, value) => setAtlasSize(doc, key, clamp(Math.round(value), 1, 8192)));
}
onNumber('padding', (doc, value) => (doc.atlas.padding = clamp(Math.round(value), 0, 512)));
$('transparent').addEventListener('change', (event) => {
  store.change((doc) => (doc.atlas.transparent = event.target.checked));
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
  KeyR: 'straight',
  KeyX: 'delete',
  Delete: 'delete',
  KeyP: 'pack',
  KeyT: 'distort',
  KeyE: 'erase',
  KeyB: 'paint',
  KeyL: 'layers',
  KeyM: 'mouse',
  KeyD: 'export-textures',
  KeyF: 'export-atlas',
  Digit0: 'fit',
};
window.addEventListener('keydown', (event) => {
  if (event.target.matches('input:not([type=checkbox]):not([type=range])')) return;
  if (event.ctrlKey || event.metaKey) {
    if (event.code !== 'KeyZ' && event.code !== 'KeyY') return;
    event.preventDefault();
    if (event.code === 'KeyY' || event.shiftKey) store.redo();
    else store.undo();
  } else if (event.code === 'Escape') {
    ui.drawing = false;
    ui.boxing = false;
    ui.draft = null;
    ui.selectionId = null;
    ui.imageId = null;
    ui.outputIds = new Set();
    hidePopups();
    ui.picking = null;
    app.refresh();
  } else {
    // Brackets sit on different keys across layouts, so they are matched by character.
    const action = { ']': 'forward', '[': 'backward' }[event.key] ?? shortcuts[event.code];
    if (!action) return;
    event.preventDefault();
    guard(actions[action])();
  }
});

setLanguage(ui.language);
app.refresh();
requestAnimationFrame(() => atlasView.fit());
