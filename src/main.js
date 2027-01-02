// Application entry point: wires the toolbar, shortcuts and file input to the two views.
import { FILTERS } from './core/filters.js';
import { bounds, clamp } from './core/geometry.js';
import {
  MAX_TEXTURE,
  addBlankLayer,
  addContentLayer,
  addRasterLayer,
  startAutoMap,
  mappable,
  mergedLayer,
  addFilter,
  addRegion,
  adoptDocument,
  replaceImage,
  syncDocument,
  scaleSelection,
  addImage,
  allOutputs,
  createDocument,
  duplicateLayers,
  findOutput,
  removeImage,
  removeLayers,
  uniqueName,
  setAtlasSize,
  setOutputCount,
  textureSize,
} from './core/model.js';
import { visibleLayers, layers, reorder } from './core/layers.js';
import { pack, packTight } from './core/pack.js';
import { angleOf, flipX, flipY, rectify, scale, sizeOf } from './core/quad.js';
import { createStore } from './core/store.js';
import { fileGroups, fileName } from './core/uv_files.js';
import { exportFiles } from './io/uv_export.js';
import { readProject, writeProject } from './io/project.js';
import { addStamp, setStamp } from './io/stamps.js';
import { mergeLayers } from './io/raster.js';
import { SHAPE_TYPES } from './io/content.js';
import { UV_FORMATS, clipRegion, fitRegion, readRegions } from './core/uv.js';
import { FORMATS, encode } from './io/encode.js';
import { createCanvas, decodeFile } from './io/decode.js';
import { download, downloadOutputs, renderAtlas, renderOutput } from './io/render.js';
import { createTextures } from './io/textures.js';
import { createAtlasView } from './ui/atlas_view.js';
import { createColorPicker } from './ui/color_picker.js';
import { layerLabel, blendName, createLayersPanel } from './ui/layers_panel.js';
import { LANGUAGES, setLanguage, t } from './ui/i18n.js';
import { hidePopups, showPopup } from './ui/popup.js';
import { createVirtualMouse } from './ui/virtual_mouse.js';
import { createSplitter } from './ui/splitter.js';
import { icons } from './ui/icons.js';
import { createSourceView } from './ui/source_view.js';
import { createFilterList } from './ui/filter_list.js';
import { createMapPanel } from './ui/map_panel.js';
import { bindNumber, showValue } from './ui/number_field.js';
import { createShaderEditor } from './ui/shader_editor.js';
import { createPreview } from './ui/preview.js';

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

const store = createStore(createDocument(), (doc) => syncDocument(doc, layerLabel));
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
  // Clone stamp: the source point on a layer and the offset used by its strokes.
  clone: false,
  // Cut tools: a rectangle or the automatic selection make a new layer of what they take.
  cutRect: false,
  wand: false,
  tolerance: 32,
  cloneSource: null,
  cloneOffset: null,
  cloneSetting: false,
  color: prefs.get('color', '#ff0000'),
  // Set while the eyedropper waits for a click: receives the picked color.
  picking: null,
  // Camera tool of each panel: dragging moves the view.
  pan: { source: false, atlas: false },
  brush: 32,
  // Side panel of the atlas: null, 'layers' or 'map' (UV regions).
  panel: null,
  regionId: null,
  // Regions ticked in the list, to be grouped into one export file.
  checked: new Set(),
  rulers: false,
  // Guides follow the pointer slowly, for exact positions.
  precise: false,
  // Pivot of rotations: relative position { x, y } or { free: point }.
  anchor: { x: 0.5, y: 0.5 },
  placingAnchor: false,
  uvFormat: 'json',
  format: 'png',
  quality: 92,
  language: prefs.get('language', 'auto'),
  // Longest side of the pictures drawn in the input panel, 0 for their own size.
  previewLimit: 0,
};
const PREVIEW_LIMITS = [0, 4096, 2048, 1024, 512];
if (PREVIEW_LIMITS.includes(Number(prefs.get('preview')))) {
  ui.previewLimit = Number(prefs.get('preview'));
}
if (prefs.get('format') in FORMATS) ui.format = prefs.get('format');
const app = {
  store,
  ui,
  textures: createTextures({
    // A shader finished: draw again.
    onReady: () => app.refresh(),
    // The open editor already shows the error.
    onError: (error) => {
      if ($('editor').hidden) app.notify(t('shaderFailed', { reason: t(error.message) }));
    },
  }),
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
const filterList = createFilterList($('filters'), app);
const mapPanel = createMapPanel($('map-panel'), app);
const editor = createShaderEditor($('editor'), app);
const preview = createPreview($('preview'), app);
for (const y of [0, 0.5, 1]) {
  for (const x of [0, 0.5, 1]) {
    const point = document.createElement('button');
    point.dataset.anchor = `${x},${y}`;
    point.addEventListener('click', () => {
      ui.anchor = { x, y };
      ui.placingAnchor = false;
      hidePopups();
      app.refresh();
    });
    $('anchor-grid').querySelector('.points').append(point);
  }
}
app.editShader = (id) => editor.open(id);

// Applies `change` to every selected output.
const eachOutput = (change, key) =>
  store.change((doc) => {
    for (const id of ui.outputIds) change(findOutput(doc, id).output);
  }, key);
app.reorder = (action) => store.change((doc) => reorder(doc, ui.outputIds, action));

const show = (id, value) => showValue($(id), value);

// Undo, redo or a lower output count can remove what was selected.
function dropStaleSelection() {
  const { doc } = store;
  const alive = new Set(allOutputs(doc).map((item) => item.output.id));
  ui.outputIds = new Set([...ui.outputIds].filter((id) => alive.has(id)));
  if (!currentSelection()) ui.selectionId = null;
  if (!doc.regions.some((region) => region.id === ui.regionId)) ui.regionId = null;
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
  $('brush-field').hidden = !ui.erase && !ui.paint && !ui.clone;
  $('clone').classList.toggle('active', ui.clone);
  $('cut-rect').classList.toggle('active', ui.cutRect);
  $('wand').classList.toggle('active', ui.wand);
  $('tolerance-field').hidden = !ui.wand;
  show('tolerance', ui.tolerance);
  $('layer-merge').disabled = !mergePair(doc);
  $('clone-source').hidden = !ui.clone;
  $('clone-source').classList.toggle('active', ui.cloneSetting);
  $('replace').disabled = !doc.images.length;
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
  $('rulers').classList.toggle('active', ui.rulers);
  // Lit when every selected output is locked.
  const locked =
    ui.outputIds.size > 0 && [...ui.outputIds].every((id) => findOutput(doc, id).output.locked);
  $('lock-size').classList.toggle('active', locked);
  const lockIcon = locked ? 'lock' : 'lock_open';
  if ($('lock-size').dataset.icon !== lockIcon) {
    $('lock-size').dataset.icon = lockIcon;
    $('lock-size').innerHTML = icons[lockIcon];
  }
  $('ruler-precision').hidden = !ui.rulers;
  $('ruler-precision').classList.toggle('active', ui.precise);
  $('anchor').classList.toggle('active', ui.placingAnchor);
  for (const point of document.querySelectorAll('[data-anchor]')) {
    point.classList.toggle('active', point.dataset.anchor === `${ui.anchor.x},${ui.anchor.y}`);
  }
  $('straight').classList.toggle('active', ui.boxing);
  $('distort').classList.toggle('active', ui.distort);
  const selected = [...ui.outputIds].map((id) => findOutput(doc, id).output);
  $('layers').classList.toggle('active', ui.panel === 'layers');
  $('map').classList.toggle('active', ui.panel === 'map');
  $('layers-panel').hidden = ui.panel !== 'layers';
  $('add-filter').disabled = !selected.length;
  const region = doc.regions.find((r) => r.id === ui.regionId);
  $('region-settings').disabled = !region;
  $('region-map').classList.toggle('active', doc.autoMap);
  // The name of an automatic region is the one of its layer.
  $('region-name').disabled = doc.autoMap && region?.auto !== undefined;
  show('region-name', region?.name ?? '');
  for (const key of ['x', 'y', 'w', 'h']) {
    show(`region-${key}`, region?.[key] ?? '');
    const linked = region?.links?.[key];
    // A linked value belongs to its layer and is not typed.
    $(`region-${key}`).disabled = Boolean(linked);
    const button = $(`region-link-${key}`);
    button.classList.toggle('active', Boolean(linked));
    button.title = linked ? linkedName(doc, linked) : t('linkLayer');
  }
  $('uv-format').textContent = UV_FORMATS[ui.uvFormat].label;
  $('preview-limit').textContent = previewLabel(ui.previewLimit);
  $('image-format').textContent = FORMATS[ui.format].label;
  const ticked = doc.regions.filter((r) => ui.checked.has(r.id));
  $('file-group').disabled = !ticked.length;
  $('file-ungroup').disabled = !ticked.some((r) => r.file);
  $('export-files').disabled = !ticked.length && !doc.regions.some((r) => r.file);
  $('file-name').placeholder = nextFileName(doc);
  $('layer-settings').disabled = !selected.length;
  $('layer-duplicate').disabled = !selected.length;
  $('layer-delete').disabled = !selected.length;
  const content = contents(doc)[0]?.content;
  // A stored picture has nothing to set.
  $('content-settings').hidden = !content || content.type === 'image';
  if (content) {
    const isText = content.type === 'text';
    for (const id of ['content-text', 'content-font', 'content-bold', 'content-italic']) {
      $(id).hidden = !isText;
    }
    show('content-text', content.text ?? '');
    show('content-outline', content.outline);
    $('content-color').style.background = content.color;
    $('content-font').textContent = FONT_LABELS[content.font ?? 'sans'];
    $('content-bold').classList.toggle('active', Boolean(content.bold));
    $('content-italic').classList.toggle('active', Boolean(content.italic));
  }
  $('blend').textContent = blendName(selected[0]?.blend ?? 'source-over');
  const opacity = selected.length ? Math.round(selected[0].opacity * 100) : '';
  show('opacity', opacity);
  $('opacity-range').value = opacity === '' ? 100 : opacity;
  layersPanel.refresh();
  filterList.refresh();
  mapPanel.refresh();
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
function chooseFormat(anchor) {
  const labels = Object.fromEntries(Object.entries(FORMATS).map(([k, f]) => [k, f.label]));
  showChoices(anchor, labels, ui.format, (format) => {
    ui.format = format;
    prefs.set('format', format);
    app.refresh();
  });
}

const previewLabel = (limit) => (limit ? `${limit} px` : t('fullSize'));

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

// The selected layers that have a text or a shape.
const contents = (doc) =>
  allOutputs(doc)
    .map((item) => item.output)
    .filter((output) => output.content && ui.outputIds.has(output.id));
const setContent = (doc, change) => {
  for (const output of contents(doc)) output.content = { ...output.content, ...change };
};
const FONT_LABELS = { sans: 'Sans', serif: 'Serif', mono: 'Mono' };

const contentColorEdit = () => {
  const before = store.snapshot();
  return {
    preview(hex) {
      setContent(store.doc, { color: hex });
      app.refresh();
    },
    end: () => store.commit(before),
  };
};

function chooseShape() {
  const add = (content) => {
    store.change((doc) => {
      ui.outputIds = new Set([addContentLayer(doc, { ...content, color: ui.color }).id]);
    });
    ui.selectionId = null;
    app.refresh();
  };
  const box = $('layer-shape').getBoundingClientRect();
  app.showMenu(box.left, box.bottom + 4, [
    [null, t('shape_text'), () => add({ type: 'text', text: t('shape_text'), font: 'sans' })],
    ...SHAPE_TYPES.map((type) => [null, t(`shape_${type}`), () => add({ type })]),
  ]);
}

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

createSplitter(document.querySelector('main'), $('splitter'), $('split-center'), {
  initial: prefs.get('split', 0.5),
  save: (share) => prefs.set('split', share),
});
// Sensitivity of the mouse mode stick, in percent.
const speed = $('pad-speed');
speed.value = prefs.get('mouseSpeed', 100);
const showSpeed = () => ($('pad-speed-value').textContent = `${speed.value}%`);
speed.addEventListener('input', () => {
  prefs.set('mouseSpeed', speed.value);
  showSpeed();
});
showSpeed();
const mouse = createVirtualMouse({
  sensitivity: () => speed.value / 100,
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
  await app.textures.prepare([item], store.doc);
  const canvas = renderOutput(item, app.textures, store.doc);
  const blob = await encode(canvas, 'png', exportOptions());
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  app.notify(t('copied'));
};
app.saveOutput = async (item) => {
  const { output } = item;
  await app.textures.prepare([item], store.doc);
  const canvas = renderOutput(item, app.textures, store.doc);
  const blob = await encode(canvas, ui.format, exportOptions());
  download(blob, `texture-${output.id}.${FORMATS[ui.format].extension}`);
};

// The image to replace: the one of the selected selection, the only one, or picked by name.
let replacing = null;
function chooseReplacement() {
  const { images } = store.doc;
  const pick = (id) => {
    replacing = id;
    $('replace-file').click();
  };
  const selected = currentSelection();
  if (selected) return pick(selected.imageId);
  if (images.length === 1) return pick(images[0].id);
  const labels = Object.fromEntries(
    images.map((image, index) => [image.id, `${index + 1}. ${image.name}`]),
  );
  showChoices('replace', labels, String(ui.imageId), (id) => pick(Number(id)));
}

async function replaceWith(file) {
  const original = new Blob([await file.arrayBuffer()], { type: file.type });
  const canvas = await decodeFile(file);
  if (!store.doc.images.some((image) => image.id === replacing)) return;
  ui.draft = null;
  store.change((doc) => {
    const image = replaceImage(doc, replacing, file.name, canvas.width, canvas.height);
    app.textures.addSource(image.id, canvas, original);
    ui.imageId = image.id;
  });
  sourceView.fit();
}

const SETTINGS = ['format', 'quality', 'uvFormat', 'rulers', 'anchor', 'brush', 'color'];

async function saveProject() {
  const settings = Object.fromEntries(SETTINGS.map((key) => [key, ui[key]]));
  const blob = await writeProject(store.doc, settings, app.textures.originalOf);
  download(blob, 'texture_ripper_project.zip');
}

// Everything is decoded before the current project changes; opening can be undone.
async function openProject(file) {
  const { document: saved, settings, files, stamps } = await readProject(file);
  for (const [id, png] of stamps) setStamp(id, await decodeFile(png));
  const decoded = [];
  for (const [savedId, image] of files) {
    decoded.push({ savedId, original: image, canvas: await decodeFile(image) });
  }
  const { doc, idOf } = adoptDocument(saved);
  for (const { savedId, original, canvas } of decoded) {
    const image = doc.images.find((i) => i.id === idOf(savedId));
    app.textures.addSource(image.id, canvas, original);
    // A picture swapped by hand inside the archive may have another size.
    if (canvas.width !== image.width || canvas.height !== image.height) {
      for (const selection of doc.selections.filter((s) => s.imageId === image.id)) {
        scaleSelection(selection, canvas.width / image.width, canvas.height / image.height);
      }
      Object.assign(image, { width: canvas.width, height: canvas.height });
    }
  }
  for (const key of SETTINGS) if (key in settings) ui[key] = settings[key];
  if (!(ui.format in FORMATS)) ui.format = 'png';
  if (!(ui.uvFormat in UV_FORMATS)) ui.uvFormat = 'json';
  Object.assign(ui, { imageId: null, selectionId: null, regionId: null, draft: null });
  Object.assign(ui, { outputIds: new Set(), cloneSource: null, cloneOffset: null });
  store.change((current) => Object.assign(current, doc));
  sourceView.fit();
  atlasView.fit();
}

// Files are decoded one by one so that a broken one does not stop the others.
async function loadFiles(files) {
  const failed = [];
  for (const file of files) {
    try {
      if (/\.zip$/i.test(file.name)) {
        await openProject(file);
        continue;
      }
      // A copy of the bytes: the file on disk may change while the app is open.
      const original = new Blob([await file.arrayBuffer()], { type: file.type });
      const canvas = await decodeFile(file);
      store.change((doc) => {
        const image = addImage(doc, file.name, canvas.width, canvas.height);
        app.textures.addSource(image.id, canvas, original);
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
  if (app.pane === 'atlas' && ui.panel === 'map') {
    if (!ui.regionId) return;
    deleteRegion();
  } else if (app.pane === 'atlas') {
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

// Images, texts and shapes are arranged; paint layers stay where they are.
const packable = ({ selection, output }) => Boolean(selection || output.content);

const nextFileName = (doc) => {
  const taken = fileGroups(doc.regions);
  let n = taken.size + 1;
  while (taken.has(`file_${n}`)) n++;
  return `file_${n}`;
};

// Puts the ticked regions into one file (or takes them out of theirs when `name` is null).
function assignFile(name) {
  store.change((doc) => {
    for (const region of doc.regions) {
      if (!ui.checked.has(region.id)) continue;
      if (name) region.file = name;
      else delete region.file;
    }
  });
  ui.checked = new Set();
  app.refresh();
}

// Every grouped file; without groups, the ticked regions as a single one.
async function exportRegionFiles() {
  const { regions } = store.doc;
  let groups = fileGroups(regions);
  if (!groups.size) {
    const ticked = regions.filter((r) => ui.checked.has(r.id));
    if (!ticked.length) return;
    groups = new Map([[fileName($('file-name').value) || nextFileName(store.doc), ticked]]);
  }
  await app.textures.prepare(visibleLayers(store.doc), store.doc);
  const options = { ...exportOptions(), format: ui.format, uvFormat: ui.uvFormat };
  const blob = await exportFiles(store.doc, app.textures, groups, options);
  if (!blob) return app.notify(t('noRegions'));
  download(blob, 'texture_ripper_files.zip');
}

// Removing an automatic region would bring it back at once, so it also turns mapping off.
function deleteRegion() {
  const region = store.doc.regions.find((r) => r.id === ui.regionId);
  if (!region) return;
  if (store.doc.autoMap && region.auto !== undefined) app.notify(t('autoMapOff'));
  store.change((doc) => {
    if (region.auto !== undefined) doc.autoMap = false;
    doc.regions = doc.regions.filter((r) => r.id !== region.id);
  });
}

// The selected layer and the visible one right below it, or null.
function mergePair(doc) {
  if (ui.outputIds.size !== 1) return null;
  const stack = visibleLayers(doc);
  const index = stack.findIndex((item) => ui.outputIds.has(item.output.id));
  return index > 0 ? [stack[index - 1], stack[index]] : null;
}

async function mergeDown() {
  const pair = mergePair(store.doc);
  if (!pair) return;
  const [lower, upper] = pair;
  await app.textures.prepare(pair, store.doc);
  const { canvas, box } = mergeLayers(store.doc, app.textures, lower, upper);
  const name = lower.output.name || layerLabel(store.doc, lower);
  const stamp = addStamp(canvas);
  store.change((doc) => {
    const merged = mergedLayer(doc, lower.output.id, upper.output.id, box, stamp, name);
    ui.outputIds = new Set([merged.id]);
  });
  ui.selectionId = null;
  app.refresh();
}

// Makes a layer of what a cut tool took, and leaves the tool.
app.cut = guard(async (take) => {
  await app.textures.prepare(visibleLayers(store.doc), store.doc);
  const result = take(store.doc);
  if (!result) return app.notify(t('nothingToCut'));
  const stamp = addStamp(result.canvas);
  ui.cutRect = false;
  ui.wand = false;
  store.change((doc) => {
    ui.outputIds = new Set([addRasterLayer(doc, result.box, stamp).id]);
  });
  ui.selectionId = null;
  app.refresh();
});

// Keeps every layer at its size and changes the atlas to fit them.
function packResize() {
  const items = allOutputs(store.doc).filter(packable);
  if (!items.length) return;
  const boxes = items.map((item) => bounds(item.output.quad));
  const result = packTight(boxes, store.doc.atlas.padding);
  if (!result) return app.notify(t('noFit'));
  store.change((doc) => {
    setAtlasSize(doc, 'width', result.width);
    setAtlasSize(doc, 'height', result.height);
    for (const [i, { output }] of items.entries()) {
      const [dx, dy] = [result.spots[i].x - boxes[i].x, result.spots[i].y - boxes[i].y];
      findOutput(doc, output.id).output.quad = output.quad.map((p) => ({
        x: p.x + dx,
        y: p.y + dy,
      }));
    }
  });
  atlasView.fit();
}

function autoPack() {
  store.change((doc) => {
    const items = allOutputs(doc).filter(packable);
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

// The layer and UV map panels share one place; only one is open.
function openPanel(name) {
  ui.panel = ui.panel === name ? null : name;
  ui.picking = null;
  if (ui.panel === 'map') {
    ui.distort = false;
    ui.erase = false;
    ui.paint = false;
    ui.clone = false;
    ui.cutRect = false;
    ui.wand = false;
    ui.pan.atlas = false;
    ui.outputIds = new Set();
  }
  app.refresh();
}

function chooseFilter() {
  const add = (filter) => store.change((doc) => addFilter(doc, ui.outputIds, filter));
  const custom = (shader) => add({ type: 'shader', shader: shader.id, value: 100 });
  const create = (title, source) => {
    const shader = editor.create(title, source);
    custom(shader);
    editor.open(shader.id);
  };
  const box = $('add-filter').getBoundingClientRect();
  app.showMenu(box.left, box.bottom + 4, [
    ...Object.entries(FILTERS).map(([type, filter]) => [
      null,
      t(`filter_${type}`),
      () => add({ type, value: filter.value }),
    ]),
    ...store.doc.shaders.map((shader) => ['code', shader.name, () => custom(shader)]),
    ['add', t('newShader'), () => create()],
    ['upload_file', t('importShader'), () => editor.importFile(create)],
  ]);
}

const linkedName = (doc, outputId) => {
  const item = findOutput(doc, outputId);
  return item ? layerLabel(doc, item) : t('linkLayer');
};

// Menu that links the given fields of the selected region to a layer, or frees them.
function chooseLink(buttonId, fields) {
  const link = (outputId) => {
    store.change((doc) => {
      const region = doc.regions.find((r) => r.id === ui.regionId);
      region.links ??= {};
      for (const field of fields) {
        if (outputId === null) delete region.links[field];
        else region.links[field] = outputId;
      }
    });
  };
  const box = $(buttonId).getBoundingClientRect();
  app.showMenu(box.left, box.bottom + 4, [
    ['link_off', t('noLink'), () => link(null)],
    ...layers(store.doc).map((item) => [
      null,
      layerLabel(store.doc, item),
      () => link(item.output.id),
    ]),
  ]);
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
const TOOLS = ['distort', 'erase', 'paint', 'clone', 'cutRect', 'wand'];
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
  'pack-resize': () => packResize(),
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
    await app.textures.prepare(visibleLayers(store.doc), store.doc);
    const canvas = renderAtlas(store.doc, app.textures);
    const blob = await encode(canvas, ui.format, exportOptions());
    download(blob, `atlas.${FORMATS[ui.format].extension}`);
  },
  'export-textures': async () => {
    const exportable = ({ selection, output }) => selection || output.content?.type === 'image';
    if (!allOutputs(store.doc).some(exportable)) return app.notify(t('noOutputs'));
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
  format: () => chooseFormat('format'),
  'preview-limit': () => {
    const labels = Object.fromEntries(PREVIEW_LIMITS.map((n) => [n, previewLabel(n)]));
    showChoices('preview-limit', labels, String(ui.previewLimit), (limit) => {
      ui.previewLimit = Number(limit);
      prefs.set('preview', limit);
      app.refresh();
    });
  },
  background: () => openPicker('background', store.doc.atlas.background, backgroundEdit),
  'paint-color': () => openPicker('paint-color', ui.color, paintEdit),
  paint: toggle('paint'),
  clone: () => {
    toggle('clone')();
    if (!ui.clone) return;
    ui.cloneSource = null;
    app.notify(t('cloneHint'));
    app.refresh();
  },
  'clone-source': () => {
    ui.cloneSetting = !ui.cloneSetting;
    app.refresh();
  },
  replace: () => chooseReplacement(),
  project: () => {
    const box = $('project').getBoundingClientRect();
    app.showMenu(box.left, box.bottom + 4, [
      ['download', t('saveProject'), () => guard(saveProject)()],
      ['upload_file', t('openProject'), () => $('project-file').click()],
    ]);
  },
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
  layers: () => openPanel('layers'),
  map: () => openPanel('map'),
  'add-filter': () => chooseFilter(),
  rulers: () => {
    ui.rulers = !ui.rulers;
    app.refresh();
  },
  'lock-size': () => {
    const outputs = (doc) => [...ui.outputIds].map((id) => findOutput(doc, id).output);
    const locked = !outputs(store.doc).every((output) => output.locked);
    store.change((doc) => {
      for (const output of outputs(doc)) output.locked = locked;
    });
  },
  'ruler-precision': () => {
    ui.precise = !ui.precise;
    app.refresh();
  },
  'preview-open': () => preview.open(),
  anchor: () => {
    const box = $('anchor').getBoundingClientRect();
    showPopup($('anchor-grid'), box.left, box.top - 200);
  },
  'anchor-free': () => {
    ui.placingAnchor = true;
    hidePopups();
    app.refresh();
  },
  'rotate-left': () =>
    store.change((doc) => atlasView.rotateBy(doc, ui.outputIds, () => -Math.PI / 2)),
  'rotate-right': () =>
    store.change((doc) => atlasView.rotateBy(doc, ui.outputIds, () => Math.PI / 2)),
  'region-auto': () =>
    store.change((doc) => {
      // One region around each output of the atlas.
      for (const { selection, output } of allOutputs(doc)) {
        if (!selection || output.hidden) continue;
        const image = doc.images.find((i) => i.id === selection.imageId);
        const inside = clipRegion(bounds(output.quad), doc.atlas);
        if (!inside) continue;
        const box = fitRegion(inside, doc.atlas);
        const same = (r) => r.x === box.x && r.y === box.y && r.w === box.w && r.h === box.h;
        if (!doc.regions.some(same))
          addRegion(doc, box, output.name || image.name.replace(/\.[^.]*$/, ''));
      }
    }),
  'region-map': () => {
    if (!mappable(store.doc).length) return app.notify(t('addFirst'));
    store.change(startAutoMap);
  },
  'region-add': () => {
    store.change((doc) => {
      const { width, height } = doc.atlas;
      const box = { x: width / 4, y: height / 4, w: width / 2, h: height / 2 };
      ui.regionId = addRegion(doc, box).id;
    });
    app.pane = 'atlas';
    app.refresh();
  },
  'region-link-x': () => chooseLink('region-link-x', ['x']),
  'region-link-y': () => chooseLink('region-link-y', ['y']),
  'region-link-w': () => chooseLink('region-link-w', ['w']),
  'region-link-h': () => chooseLink('region-link-h', ['h']),
  'region-link-all': () => chooseLink('region-link-all', ['x', 'y', 'w', 'h']),
  'region-delete': () => deleteRegion(),
  'uv-format': () => {
    const labels = Object.fromEntries(Object.entries(UV_FORMATS).map(([k, f]) => [k, f.label]));
    showChoices('uv-format', labels, ui.uvFormat, (format) => {
      ui.uvFormat = format;
      app.refresh();
    });
  },
  'uv-export': () => {
    const { regions, atlas } = store.doc;
    const exported = regions.flatMap((region) => {
      const box = clipRegion(region, atlas);
      return box ? [{ ...region, ...box }] : [];
    });
    if (!exported.length) return app.notify(t('noRegions'));
    const format = UV_FORMATS[ui.uvFormat];
    const image = `atlas.${FORMATS[ui.format].extension}`;
    download(new Blob([format.write(exported, atlas, image)], { type: 'text/plain' }), format.file);
  },
  'uv-import': () => $('uv-file').click(),
  'check-all': () => {
    const { regions } = store.doc;
    const all = regions.every((r) => ui.checked.has(r.id));
    ui.checked = new Set(all ? [] : regions.map((r) => r.id));
    app.refresh();
  },
  'file-group': () => {
    assignFile(fileName($('file-name').value) || nextFileName(store.doc));
    $('file-name').value = '';
  },
  'file-ungroup': () => assignFile(null),
  'export-files': () => guard(exportRegionFiles)(),
  'image-format': () => chooseFormat('image-format'),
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
  'layer-shape': () => chooseShape(),
  'content-color': () => {
    const current = contents(store.doc)[0].content.color;
    openPicker('content-color', current, contentColorEdit);
  },
  'content-font': () => {
    const current = contents(store.doc)[0].content.font ?? 'sans';
    showChoices('content-font', FONT_LABELS, current, (font) =>
      store.change((doc) => setContent(doc, { font })),
    );
  },
  'content-bold': () => {
    const bold = !contents(store.doc)[0].content.bold;
    store.change((doc) => setContent(doc, { bold }));
  },
  'content-italic': () => {
    const italic = !contents(store.doc)[0].content.italic;
    store.change((doc) => setContent(doc, { italic }));
  },
  'layer-merge': () => guard(mergeDown)(),
  'cut-rect': toggle('cutRect'),
  wand: toggle('wand'),
  'layer-delete': () => {
    store.change((doc) => removeLayers(doc, ui.outputIds));
    ui.outputIds = new Set();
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

const onNumber = (id, apply) => bindNumber($(id), app, apply, id);

onNumber('quality', (_, value) => (ui.quality = clamp(Math.round(value), 1, 100)));
onNumber('tolerance', (_, value) => (ui.tolerance = clamp(Math.round(value), 0, 100)));
onNumber('brush', (_, value) => (ui.brush = clamp(Math.round(value), 1, 1024)));
const setOpacity = (value) =>
  eachOutput((output) => (output.opacity = clamp(Math.round(value), 0, 100) / 100), 'opacity');
onNumber('opacity', (_, value) => setOpacity(value));
$('opacity-range').addEventListener('input', (event) => setOpacity(Number(event.target.value)));
onNumber('content-outline', (doc, value) =>
  setContent(doc, { outline: clamp(Math.round(value), 0, 256) }),
);
$('content-text').addEventListener('input', (event) => {
  store.change((doc) => setContent(doc, { text: event.target.value }), 'content text');
});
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
      output.quad = transform(output.quad, value, output);
    }
  });

for (const [id, key] of [
  ['output-width', 'w'],
  ['output-height', 'h'],
]) {
  onOutputs(id, (quad, value, { locked }) => {
    const factor = Math.max(1, value) / sizeOf(quad)[key];
    // Locked, the other side follows by the same factor.
    const [sx, sy] = locked ? [factor, factor] : key === 'w' ? [factor, 1] : [1, factor];
    return scale(quad, quad[0], sx, sy, angleOf(quad));
  });
}
onNumber('output-angle', (doc, value) =>
  atlasView.rotateBy(doc, ui.outputIds, (quad) => (value * Math.PI) / 180 - angleOf(quad)),
);
for (const [id, key] of [
  ['atlas-width', 'width'],
  ['atlas-height', 'height'],
]) {
  onNumber(id, (doc, value) => setAtlasSize(doc, key, clamp(Math.round(value), 1, 8192)));
}
onNumber('padding', (doc, value) => (doc.atlas.padding = clamp(Math.round(value), 0, 512)));
$('region-name').addEventListener('change', () => {
  const wanted = $('region-name').value.trim();
  if (wanted) {
    store.change((doc) => {
      const region = doc.regions.find((r) => r.id === ui.regionId);
      region.name = uniqueName(doc, wanted, region.id);
    });
  }
  $('region-name').blur();
  app.refresh();
});
for (const key of ['x', 'y', 'w', 'h']) {
  onNumber(`region-${key}`, (doc, value) => {
    const region = doc.regions.find((r) => r.id === ui.regionId);
    Object.assign(region, fitRegion({ ...region, [key]: value }, doc.atlas));
  });
}
$('uv-file').addEventListener(
  'change',
  guard(async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    const found = readRegions(await file.text());
    store.change((doc) => {
      for (const { name, ...box } of found) addRegion(doc, box, name);
    });
  }),
);
$('transparent').addEventListener('change', (event) => {
  store.change((doc) => (doc.atlas.transparent = event.target.checked));
});
$('replace-file').addEventListener(
  'change',
  guard(async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) await replaceWith(file);
  }),
);
$('project-file').addEventListener(
  'change',
  guard(async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) await openProject(file);
  }),
);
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
  KeyC: 'clone',
  KeyW: 'wand',
  KeyL: 'layers',
  KeyU: 'map',
  KeyV: 'preview-open',
  KeyG: 'rulers',
  KeyM: 'mouse',
  KeyD: 'export-textures',
  KeyF: 'export-atlas',
  Digit0: 'fit',
};
window.addEventListener('keydown', (event) => {
  if (preview.isOpen) {
    if (event.code === 'Escape' || event.code === 'KeyV') preview.close();
    return;
  }
  if (editor.isOpen) {
    if (event.code === 'Escape') editor.close();
    return;
  }
  if (event.target.matches('textarea, input:not([type=checkbox]):not([type=range])')) return;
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
