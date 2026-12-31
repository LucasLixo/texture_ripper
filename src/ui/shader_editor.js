// Full screen text editor for custom WGSL filters, with import and export.
import { tokenize } from '../core/highlight.js';
import { addShader, removeShader } from '../core/model.js';
import { SHADER_TEMPLATE } from '../core/shader.js';
import { compile } from '../io/gpu.js';
import { download } from '../io/render.js';
import { t } from './i18n.js';

export function createShaderEditor(root, app) {
  const { store } = app;
  const $ = (selector) => root.querySelector(selector);
  const name = $('#shader-name');
  const code = $('#shader-code');
  const status = $('#shader-status');
  const file = $('#shader-file');
  let shaderId = null;
  const colored = $('#shader-highlight');

  // The colored copy sits behind the transparent text of the textarea.
  function scroll() {
    colored.style.transform = `translate(${-code.scrollLeft}px, ${-code.scrollTop}px)`;
  }

  function highlight() {
    colored.replaceChildren(
      ...tokenize(code.value).map(({ type, text }) => {
        if (!type) return text;
        const span = document.createElement('span');
        span.className = `token-${type}`;
        span.textContent = text;
        return span;
      }),
    );
    scroll();
  }
  code.addEventListener('input', highlight);
  code.addEventListener('scroll', scroll);

  const find = () => store.doc.shaders.find((shader) => shader.id === shaderId);

  function open(id) {
    shaderId = id;
    const shader = find();
    name.value = shader.name;
    code.value = shader.code;
    highlight();
    status.textContent = '';
    root.hidden = false;
    check(shader.code);
  }

  // Shows compile errors. The source is kept even when it does not compile.
  async function check(source) {
    try {
      await compile(source);
      status.textContent = t('shaderOk');
      status.classList.remove('error');
    } catch (error) {
      status.textContent = t(error.message);
      status.classList.add('error');
    }
  }

  function save() {
    store.change(() => {
      const shader = find();
      if (!shader) return;
      shader.name = name.value.trim() || shader.name;
      shader.code = code.value;
    });
  }

  const actions = {
    'shader-apply': async () => {
      save();
      await check(code.value);
    },
    'shader-import': () => {
      onImport = null;
      file.click();
    },
    'shader-export': () => {
      const safe = (name.value.trim() || 'filter').replace(/[^\w.-]+/g, '_');
      download(new Blob([code.value], { type: 'text/plain' }), `${safe}.wgsl`);
    },
    'shader-delete': () => {
      root.hidden = true;
      store.change((doc) => removeShader(doc, shaderId));
    },
    'shader-close': () => {
      save();
      root.hidden = true;
    },
  };
  for (const [id, action] of Object.entries(actions)) $(`#${id}`).addEventListener('click', action);

  // Tab indents instead of leaving the editor.
  code.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey) return;
    event.preventDefault();
    code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end');
    highlight();
  });

  // Importing fills the open editor, or creates a shader when the editor is closed.
  let onImport = null;
  file.addEventListener('change', async () => {
    const [chosen] = file.files;
    file.value = '';
    if (!chosen) return;
    const source = await chosen.text();
    const title = chosen.name.replace(/\.[^.]*$/, '');
    if (onImport) onImport(title, source);
    else {
      name.value = title;
      code.value = source;
      highlight();
      await actions['shader-apply']();
    }
    onImport = null;
  });

  return {
    open,
    get isOpen() {
      return !root.hidden;
    },
    close: actions['shader-close'],
    // A new shader from the template; returns it.
    create(
      title = `${t('customFilter')} ${store.doc.shaders.length + 1}`,
      source = SHADER_TEMPLATE,
    ) {
      let shader = null;
      store.change((doc) => (shader = addShader(doc, title, source)));
      return shader;
    },
    importFile(done) {
      onImport = done;
      file.click();
    },
  };
}
