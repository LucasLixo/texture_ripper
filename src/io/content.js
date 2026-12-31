// Draws the text or shape of a content layer, filling its whole canvas.

import { getStamp } from './stamps.js';

const FONTS = { sans: 'sans-serif', serif: 'serif', mono: 'monospace' };
const LINE_HEIGHT = 1.2;

// Text is as tall as the layer allows, and squeezed when it is too wide.
function text(context, content, width, height) {
  const lines = String(content.text ?? '').split('\n');
  const size = height / (lines.length * LINE_HEIGHT);
  const style = `${content.italic ? 'italic ' : ''}${content.bold ? 'bold ' : ''}`;
  context.font = `${style}${size}px ${FONTS[content.font] ?? FONTS.sans}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const room = width - content.outline;
  lines.forEach((line, i) => {
    const y = (i + 0.5) * size * LINE_HEIGHT;
    if (content.outline) context.strokeText(line, width / 2, y, room);
    else context.fillText(line, width / 2, y, room);
  });
}

// Outlines of the shapes inside a w x h box.
const SHAPES = {
  rect: (path, w, h) => path.rect(0, 0, w, h),
  rounded: (path, w, h) => path.roundRect(0, 0, w, h, Math.min(w, h) / 5),
  ellipse: (path, w, h) => path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2),
  triangle: (path, w, h) => {
    path.moveTo(w / 2, 0);
    path.lineTo(w, h);
    path.lineTo(0, h);
    path.closePath();
  },
  star: (path, w, h) => {
    for (let i = 0; i < 10; i++) {
      const angle = (i * Math.PI) / 5 - Math.PI / 2;
      const radius = i % 2 ? 0.2 : 0.5;
      path.lineTo(w * (0.5 + Math.cos(angle) * radius), h * (0.5 + Math.sin(angle) * radius));
    }
    path.closePath();
  },
  line: (path, w, h) => {
    path.moveTo(0, h / 2);
    path.lineTo(w, h / 2);
  },
};

export const SHAPE_TYPES = Object.keys(SHAPES);

export function drawContent(canvas, content) {
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  // A cutout or a merged layer: its stored picture.
  if (content.type === 'image') {
    const picture = getStamp(content.stamp);
    if (picture) context.drawImage(picture, 0, 0, width, height);
    return;
  }
  context.fillStyle = content.color;
  context.strokeStyle = content.color;
  context.lineJoin = 'round';
  context.lineWidth = content.outline;
  if (content.type === 'text') return text(context, content, width, height);
  const path = new Path2D();
  // An outline is drawn inside the box, so that it is not cut at the edges.
  const inset = content.type === 'line' ? 0 : content.outline / 2;
  context.translate(inset, inset);
  SHAPES[content.type]?.(path, Math.max(0, width - 2 * inset), Math.max(0, height - 2 * inset));
  if (content.type === 'line') {
    context.lineWidth = content.outline || Math.max(1, height / 4);
    context.stroke(path);
  } else if (content.outline) context.stroke(path);
  else context.fill(path);
  context.setTransform(1, 0, 0, 1, 0, 0);
}
