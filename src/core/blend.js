// Blend modes the canvas lacks, computed per pixel on RGBA buffers of the same size.
export const CUSTOM_MODES = {
  subtract: (base, top) => Math.max(0, base - top),
  divide: (base, top) => (top === 0 ? 255 : Math.min(255, (base * 255) / top)),
};

// Composites `top` over `base` in place, with the usual alpha rules of blend modes.
export function blendPixels(base, top, mode, opacity) {
  const mix = CUSTOM_MODES[mode];
  for (let i = 0; i < base.length; i += 4) {
    const as = (top[i + 3] / 255) * opacity;
    if (as === 0) continue;
    const ab = base[i + 3] / 255;
    const ao = as + ab * (1 - as);
    for (let c = i; c < i + 3; c++) {
      const color =
        (1 - as) * ab * base[c] + (1 - ab) * as * top[c] + as * ab * mix(base[c], top[c]);
      base[c] = color / ao;
    }
    base[i + 3] = ao * 255;
  }
}
