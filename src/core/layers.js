// Every output is a layer of the atlas. `z` gives the stacking order (higher is on top).
import { allOutputs } from './model.js';

// Canvas composite operations ("source-over" is the normal mode), plus "subtract" and
// "divide", which are computed in blend.js.
export const BLEND_MODES = [
  'source-over',
  'lighter',
  'subtract',
  'divide',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];

// All outputs from the bottom layer to the top one.
export const layers = (doc) => allOutputs(doc).sort((a, b) => a.output.z - b.output.z);

export const visibleLayers = (doc) => layers(doc).filter(({ output }) => !output.hidden);

export const isPlain = ({ blend, opacity }) => blend === 'source-over' && opacity === 1;

// Moves the outputs in `ids` as a group. `action` is front, forward, backward or back.
export function reorder(doc, ids, action) {
  const order = layers(doc).map((item) => item.output);
  const slots = order.map((output) => output.z);
  const moving = (output) => ids.has(output.id);
  let next = [...order];
  if (action === 'front') next = [...order.filter((o) => !moving(o)), ...order.filter(moving)];
  else if (action === 'back') next = [...order.filter(moving), ...order.filter((o) => !moving(o))];
  else {
    const up = action === 'forward';
    // Walk from the destination side so that neighbors in the group do not swap each other.
    for (let k = 0; k < next.length; k++) {
      const i = up ? next.length - 1 - k : k;
      const j = up ? i + 1 : i - 1;
      if (moving(next[i]) && next[j] && !moving(next[j])) [next[i], next[j]] = [next[j], next[i]];
    }
  }
  next.forEach((output, i) => (output.z = slots[i]));
}

// Puts the outputs in `ids` at `position` of the list shown to the user, which starts with the
// top layer: 0 is above all, the number of layers is below all.
export function moveLayers(doc, ids, position) {
  const list = layers(doc)
    .map((item) => item.output)
    .reverse();
  const slots = list.map((output) => output.z);
  const moving = list.filter((output) => ids.has(output.id));
  const rest = list.filter((output) => !ids.has(output.id));
  const at = position - list.slice(0, position).filter((output) => ids.has(output.id)).length;
  rest.splice(at, 0, ...moving);
  rest.forEach((output, i) => (output.z = slots[i]));
}
