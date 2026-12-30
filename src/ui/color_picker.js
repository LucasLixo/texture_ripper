// A small color picker drawn inside the page, instead of the native popup.
import { COLOR_FORMATS, formatColor, hexToHsv, hsvToHex, parseColor } from '../core/color.js';
import { capture } from './viewport.js';
import { hidePopups, showPopup } from './popup.js';

const SWATCHES = ['#000000', '#ffffff', '#808080', '#e0e0e0', '#ff0000', '#00ff00', '#0000ff'];

// open() takes `start`, which returns an edit session: { preview(hex), end() }.
export function createColorPicker(root, { eyedropper, copy }) {
  let start = null;
  const area = root.querySelector('.sv');
  const strip = root.querySelector('.hue');
  const field = root.querySelector('input');
  let color = { h: 0, s: 0, v: 1 };
  let format = COLOR_FORMATS[0];
  const formats = COLOR_FORMATS.map((name) => {
    const button = document.createElement('button');
    button.textContent = name;
    button.addEventListener('click', () => {
      format = name;
      paint();
    });
    return button;
  });
  root.querySelector('.formats').append(...formats);

  function paint() {
    const hex = hsvToHex(color);
    if (document.activeElement !== field) field.value = formatColor(hex, format);
    formats.forEach((b) => b.classList.toggle('active', b.textContent === format));
    const sv = area.getContext('2d');
    const { width, height } = area;
    sv.fillStyle = hsvToHex({ h: color.h, s: 1, v: 1 });
    sv.fillRect(0, 0, width, height);
    for (const [x, y, from, to] of [
      [width, 0, '#ffff', '#fff0'],
      [0, height, '#0000', '#000f'],
    ]) {
      const fade = sv.createLinearGradient(0, 0, x, y);
      fade.addColorStop(0, from);
      fade.addColorStop(1, to);
      sv.fillStyle = fade;
      sv.fillRect(0, 0, width, height);
    }
    sv.lineWidth = 2;
    sv.strokeStyle = color.v > 0.5 ? '#000' : '#fff';
    sv.beginPath();
    sv.arc(color.s * width, (1 - color.v) * height, 6, 0, Math.PI * 2);
    sv.stroke();

    const hue = strip.getContext('2d');
    const rainbow = hue.createLinearGradient(0, 0, strip.width, 0);
    for (let i = 0; i <= 6; i++) rainbow.addColorStop(i / 6, hsvToHex({ h: i * 60, s: 1, v: 1 }));
    hue.fillStyle = rainbow;
    hue.fillRect(0, 0, strip.width, strip.height);
    hue.strokeStyle = '#000';
    hue.lineWidth = 3;
    hue.strokeRect((color.h / 360) * strip.width - 3, 0, 6, strip.height);
  }

  const choose = (hex) => {
    const edit = start();
    color = hexToHsv(hex);
    edit.preview(hex);
    edit.end();
    paint();
  };

  function draggable(canvas, apply) {
    let edit = null;
    const update = (event) => {
      const box = canvas.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
      apply(x, y);
      edit.preview(hsvToHex(color));
      paint();
    };
    canvas.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      capture(canvas, event.pointerId);
      edit = start();
      update(event);
    });
    canvas.addEventListener('pointermove', (event) => edit && update(event));
    for (const type of ['pointerup', 'pointercancel']) {
      canvas.addEventListener(type, () => {
        edit?.end();
        edit = null;
      });
    }
  }

  draggable(area, (x, y) => (color = { h: color.h, s: x, v: 1 - y }));
  draggable(strip, (x) => (color = { ...color, h: Math.min(359.9, x * 360) }));
  field.addEventListener('change', () => {
    const hex = parseColor(field.value);
    field.blur();
    if (hex) choose(hex);
    else paint();
  });
  root.querySelector('.copy').addEventListener('click', () => copy(field));
  root.querySelector('.swatches').append(
    ...SWATCHES.map((hex) => {
      const button = document.createElement('button');
      button.style.background = hex;
      button.title = hex;
      button.addEventListener('click', () => choose(hex));
      return button;
    }),
  );

  root.querySelector('.eyedropper').addEventListener('click', () => {
    const session = start;
    hidePopups();
    eyedropper((hex) => {
      const edit = session();
      edit.preview(hex);
      edit.end();
    });
  });

  return {
    open(hex, x, y, target) {
      start = target;
      color = hexToHsv(hex);
      showPopup(root, x, y);
      paint();
    },
  };
}
