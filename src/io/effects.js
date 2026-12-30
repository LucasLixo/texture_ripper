// Applies the filter stack of a layer to its texture. Standard filters run at once; custom
// shaders run on the GPU, so their result appears on a later redraw.
import { FILTERS } from '../core/filters.js';
import { createCanvas } from './decode.js';
import { runShader } from './gpu.js';

const wrap = (image) => {
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  return { canvas, pixels: image };
};

const copyOf = ({ data, width, height }) => ({ data: data.slice(), width, height });

export function createEffects({ onReady, onError }) {
  // By output id: the last finished result and the job that is running.
  const cache = new Map();

  // The filters of a layer with the shader sources they use.
  const stack = (output, shaders) =>
    (output.filters ?? []).flatMap((filter) => {
      if (filter.type !== 'shader') return FILTERS[filter.type] ? [filter] : [];
      const shader = shaders.find((s) => s.id === filter.shader);
      return shader ? [{ ...filter, code: shader.code }] : [];
    });

  const standard = (image, { type, value }) => {
    FILTERS[type].apply(image, value);
    return image;
  };

  async function runAll(image, filters) {
    let current = image;
    for (const filter of filters) {
      current =
        filter.type === 'shader'
          ? await runShader(filter.code, current, filter.value / 100)
          : standard(current, filter);
    }
    return current;
  }

  function apply(base, output, shaders) {
    const filters = stack(output, shaders);
    if (!filters.length) return base;
    const key = JSON.stringify(filters.map((f) => [f.type, f.value, f.code]));
    let entry = cache.get(output.id);
    if (!entry) cache.set(output.id, (entry = {}));
    if (entry.base === base && entry.key === key) return entry.result;

    if (!filters.some((f) => f.type === 'shader')) {
      const image = filters.reduce(standard, copyOf(base.pixels));
      Object.assign(entry, { base, key, result: wrap(image), error: null });
      return entry.result;
    }
    // One job at a time per layer: a newer state is picked up by the redraw that follows.
    entry.job ??= runAll(copyOf(base.pixels), filters)
      .then((image) => Object.assign(entry, { base, key, result: wrap(image), error: null }))
      .catch((error) => {
        if (entry.error?.message !== error.message) onError(error);
        Object.assign(entry, { base, key, result: base, error });
      })
      .finally(() => {
        entry.job = null;
        onReady();
      });
    return entry.result ?? base;
  }

  // Waits until every layer in `list` ([{ base, output }]) is up to date, for exporting.
  async function settle(list, shaders) {
    for (const { base, output } of list) {
      apply(base, output, shaders);
      let entry = cache.get(output.id);
      while (entry?.job) {
        await entry.job;
        apply(base, output, shaders);
        entry = cache.get(output.id);
      }
      if (entry?.error && stack(output, shaders).length) throw entry.error;
    }
  }

  return { apply, settle };
}
