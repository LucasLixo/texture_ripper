// Applies the brush and eraser strokes of one output to the texture it shares with its siblings.
import { createCanvas } from './decode.js';
import { getStamp } from './stamps.js';

// One working canvas per output. While a stroke grows only its new part is painted; anything
// else (undo, another texture) rebuilds the canvas from all strokes.
const cache = new Map();

function paint(context, { color, clone, ru, rv, points }, from) {
  const { width, height } = context.canvas;
  // In this scaled space the brush is a circle of radius 1.
  context.save();
  context.globalCompositeOperation = color || clone ? 'source-over' : 'destination-out';
  if (clone) {
    const stamp = getStamp(clone.stamp);
    if (!stamp) return context.restore();
    // The stamp covers the part u, v, w, h of the texture.
    const pattern = context.createPattern(stamp, 'no-repeat');
    pattern.setTransform(
      new DOMMatrix()
        .scale(1 / (ru * width), 1 / (rv * height))
        .translate(clone.u * width, clone.v * height)
        .scale((clone.w * width) / stamp.width, (clone.h * height) / stamp.height),
    );
    context.fillStyle = pattern;
    context.strokeStyle = pattern;
  } else if (color) {
    context.fillStyle = color;
    context.strokeStyle = color;
  }
  context.scale(ru * width, rv * height);
  context.beginPath();
  if (points.length === 1) {
    context.arc(points[0].u / ru, points[0].v / rv, 1, 0, Math.PI * 2);
    context.fill();
  } else {
    for (let i = Math.max(0, from - 1); i < points.length; i++) {
      context.lineTo(points[i].u / ru, points[i].v / rv);
    }
    context.stroke();
  }
  context.restore();
}

// True when `strokes` only adds points or strokes to what the entry already shows.
function extendsEntry(entry, strokes) {
  const { painted } = entry;
  if (strokes.length < painted.length) return false;
  return painted.every(({ stroke, count, last }, i) => {
    if (stroke === strokes[i]) return true;
    return i === painted.length - 1 && strokes[i].points[count - 1] === last;
  });
}

function build(texture) {
  const { width, height } = texture.canvas;
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.drawImage(texture.canvas, 0, 0);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = 2;
  return { base: texture, canvas, context, painted: [], strokes: null, result: null };
}

export function paintedTexture(texture, output) {
  const { id, strokes } = output;
  if (!strokes?.length) return texture;
  let entry = cache.get(id);
  if (entry?.base === texture && entry.strokes === strokes) return entry.result;
  if (entry?.base !== texture || !extendsEntry(entry, strokes)) {
    entry = build(texture);
    cache.set(id, entry);
  }

  const { context, painted } = entry;
  strokes.forEach((stroke, i) => {
    const done = painted[i];
    if (done?.stroke !== stroke) paint(context, stroke, done?.count ?? 0);
  });
  entry.painted = strokes.map((stroke) => ({
    stroke,
    count: stroke.points.length,
    last: stroke.points.at(-1),
  }));
  entry.strokes = strokes;

  // A new object on every change, so that warped copies of the old content are dropped.
  let pixels = null;
  entry.result = {
    canvas: entry.canvas,
    get pixels() {
      pixels ??= context.getImageData(0, 0, entry.canvas.width, entry.canvas.height);
      return pixels;
    },
  };
  return entry.result;
}
