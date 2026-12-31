// Applies the brush and eraser strokes of one output to the texture it shares with its siblings.
import { createCanvas } from './decode.js';

// One working canvas per output. While a stroke grows only its new part is painted; anything
// else (undo, another texture) rebuilds the canvas from all strokes.
const cache = new Map();

function paint(context, { color, clone, ru, rv, points }, from, snapshot) {
  const { width, height } = context.canvas;
  // In this scaled space the brush is a circle of radius 1.
  context.save();
  context.globalCompositeOperation = color || clone ? 'source-over' : 'destination-out';
  if (clone) {
    // The layer as it was before this stroke, shifted by the clone offset.
    const pattern = context.createPattern(snapshot, 'no-repeat');
    pattern.setTransform(
      new DOMMatrix()
        .scale(1 / (ru * width), 1 / (rv * height))
        .translate(-clone.du * width, -clone.dv * height),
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
  // Snapshots taken at the start of each clone stroke, by stroke index.
  const snapshots = [];
  return { base: texture, canvas, context, snapshots, painted: [], strokes: null, result: null };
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
    if (done?.stroke === stroke) return;
    if (!done && stroke.clone) {
      const copy = createCanvas(entry.canvas.width, entry.canvas.height);
      copy.getContext('2d').drawImage(entry.canvas, 0, 0);
      entry.snapshots[i] = copy;
    }
    paint(context, stroke, done?.count ?? 0, entry.snapshots[i]);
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
