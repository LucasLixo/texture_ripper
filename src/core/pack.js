// Shelf packing of rectangles into the atlas, shrinking everything evenly when it does not fit.

function shelves(sizes, order, atlas, padding, scale) {
  const spots = new Array(sizes.length);
  let x = padding;
  let y = padding;
  let shelf = 0;
  for (const i of order) {
    const w = sizes[i].w * scale;
    const h = sizes[i].h * scale;
    if (x + w + padding > atlas.width && x > padding) {
      x = padding;
      y += shelf + padding;
      shelf = 0;
    }
    if (x + w + padding > atlas.width || y + h + padding > atlas.height) return null;
    spots[i] = { x, y, w, h };
    x += w + padding;
    shelf = Math.max(shelf, h);
  }
  return spots;
}

export function pack(sizes, atlas, padding) {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h);
  const full = shelves(sizes, order, atlas, padding, 1);
  if (full) return full;
  let low = 0;
  let high = 1;
  let best = null;
  for (let step = 0; step < 30; step++) {
    const scale = (low + high) / 2;
    const spots = shelves(sizes, order, atlas, padding, scale);
    if (spots) {
      best = spots;
      low = scale;
    } else {
      high = scale;
    }
  }
  return best;
}

const overlaps = (a, b, gap) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

// First free position (top to bottom, left to right) for a new rectangle.
export function findSpot(size, boxes, atlas, padding) {
  const xs = [padding, ...boxes.map((b) => b.x + b.w + padding)];
  const ys = [padding, ...boxes.map((b) => b.y + b.h + padding)];
  ys.sort((a, b) => a - b);
  xs.sort((a, b) => a - b);
  for (const y of ys) {
    for (const x of xs) {
      const rect = { x, y, w: size.w, h: size.h };
      if (x + size.w > atlas.width || y + size.h > atlas.height) continue;
      if (!boxes.some((b) => overlaps(rect, b, padding - 1e-6))) return { x, y };
    }
  }
  const shift = (boxes.length % 10) * 16;
  return { x: shift, y: shift };
}

// Places the boxes at their own size and returns the smallest, most square atlas that holds
// them: { width, height, spots }, or null when it would pass `limit`.
export function packTight(sizes, padding, limit = 8192) {
  if (!sizes.length) return null;
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].h - sizes[a].h);
  // Widths where one more box fits in the first row, and never less than the widest box.
  const widest = Math.max(...sizes.map((s) => s.w)) + 2 * padding;
  let row = padding;
  const widths = [widest, ...order.map((i) => (row += sizes[i].w + padding))];
  let best = null;
  for (const candidate of widths) {
    const room = { width: Math.ceil(Math.max(widest, candidate)), height: Infinity };
    const spots = shelves(sizes, order, room, padding, 1);
    if (!spots) continue;
    const width = Math.ceil(Math.max(...spots.map((s) => s.x + s.w)) + padding);
    const height = Math.ceil(Math.max(...spots.map((s) => s.y + s.h)) + padding);
    const side = Math.max(width, height);
    if (side > limit) continue;
    const better =
      !best ||
      side < best.side ||
      (side === best.side && width * height < best.width * best.height);
    if (better) best = { width, height, side, spots };
  }
  return best && { width: best.width, height: best.height, spots: best.spots };
}
