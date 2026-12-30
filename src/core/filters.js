// Standard layer filters on RGBA buffers. Each one has a single amount and a neutral default.

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

// Applies `map(r, g, b) -> [r, g, b]` to every pixel, keeping alpha.
function colors({ data }, map) {
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = map(data[i], data[i + 1], data[i + 2]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

// One box blur pass along rows or columns, on alpha weighted colors.
function boxPass(from, to, width, height, radius, horizontal) {
  const [lines, length] = horizontal ? [height, width] : [width, height];
  const step = horizontal ? 4 : width * 4;
  for (let line = 0; line < lines; line++) {
    const start = horizontal ? line * width * 4 : line * 4;
    const at = (i) => start + Math.min(length - 1, Math.max(0, i)) * step;
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += from[at(i) + c];
      for (let i = 0; i < length; i++) {
        to[at(i) + c] = sum / (radius * 2 + 1);
        sum += from[at(i + radius + 1) + c] - from[at(i - radius) + c];
      }
    }
  }
}

// Three box passes approximate a gaussian blur.
function blur(image, radius) {
  const r = Math.round(radius);
  if (r < 1) return;
  const { data, width, height } = image;
  const first = new Float32Array(data.length);
  const second = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255;
    first.set([data[i] * alpha, data[i + 1] * alpha, data[i + 2] * alpha, data[i + 3]], i);
  }
  for (let pass = 0; pass < 3; pass++) {
    boxPass(first, second, width, height, r, true);
    boxPass(second, first, width, height, r, false);
  }
  for (let i = 0; i < data.length; i += 4) {
    const alpha = first[i + 3] / 255;
    for (let c = 0; c < 3; c++) data[i + c] = alpha ? first[i + c] / alpha : 0;
    data[i + 3] = first[i + 3];
  }
}

function sharpen({ data, width, height }, amount) {
  const source = data.slice();
  const k = amount / 100;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const left = x ? i - 4 : i;
      const right = x < width - 1 ? i + 4 : i;
      const up = y ? i - width * 4 : i;
      const down = y < height - 1 ? i + width * 4 : i;
      for (let c = 0; c < 3; c++) {
        const around = source[left + c] + source[right + c] + source[up + c] + source[down + c];
        data[i + c] = source[i + c] * (1 + 4 * k) - around * k;
      }
    }
  }
}

// Every block of `size` pixels takes the color of its center.
function pixelate({ data, width, height }, size) {
  const block = Math.round(size);
  if (block < 2) return;
  const source = data.slice();
  const center = (v, max) => Math.min(max - 1, v - (v % block) + (block >> 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (center(y, height) * width + center(x, width)) * 4;
      data.set(source.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
}

const percent = { min: 0, max: 200, value: 100 };
const amount = { min: 0, max: 100, value: 100 };

export const FILTERS = {
  brightness: {
    ...percent,
    apply: (image, v) => colors(image, (r, g, b) => [(r * v) / 100, (g * v) / 100, (b * v) / 100]),
  },
  contrast: {
    ...percent,
    apply: (image, v) => {
      const f = (c) => (c - 127.5) * (v / 100) + 127.5;
      colors(image, (r, g, b) => [f(r), f(g), f(b)]);
    },
  },
  saturation: {
    ...percent,
    apply: (image, v) =>
      colors(image, (r, g, b) => {
        const gray = luma(r, g, b);
        return [r, g, b].map((c) => gray + (c - gray) * (v / 100));
      }),
  },
  hue: {
    min: -180,
    max: 180,
    value: 90,
    apply: (image, degrees) => {
      // Rotation around the gray axis, as in the CSS hue-rotate filter.
      const cos = Math.cos((degrees * Math.PI) / 180);
      const sin = Math.sin((degrees * Math.PI) / 180);
      const row = (a, b, c) => (r, g, bl) =>
        (a[0] + cos * a[1] + sin * a[2]) * r +
        (b[0] + cos * b[1] + sin * b[2]) * g +
        (c[0] + cos * c[1] + sin * c[2]) * bl;
      const red = row([0.213, 0.787, -0.213], [0.715, -0.715, -0.715], [0.072, -0.072, 0.928]);
      const green = row([0.213, -0.213, 0.143], [0.715, 0.285, 0.14], [0.072, -0.072, -0.283]);
      const blue = row([0.213, -0.213, -0.787], [0.715, -0.715, 0.715], [0.072, 0.928, 0.072]);
      colors(image, (r, g, b) => [red(r, g, b), green(r, g, b), blue(r, g, b)]);
    },
  },
  grayscale: {
    ...amount,
    apply: (image, v) =>
      colors(image, (r, g, b) => {
        const gray = luma(r, g, b);
        return [r, g, b].map((c) => c + (gray - c) * (v / 100));
      }),
  },
  sepia: {
    ...amount,
    apply: (image, v) =>
      colors(image, (r, g, b) => {
        const tone = [
          0.393 * r + 0.769 * g + 0.189 * b,
          0.349 * r + 0.686 * g + 0.168 * b,
          0.272 * r + 0.534 * g + 0.131 * b,
        ];
        return [r, g, b].map((c, i) => c + (tone[i] - c) * (v / 100));
      }),
  },
  invert: {
    ...amount,
    apply: (image, v) =>
      colors(image, (r, g, b) => [r, g, b].map((c) => c + (255 - 2 * c) * (v / 100))),
  },
  posterize: {
    min: 2,
    max: 32,
    value: 4,
    apply: (image, levels) => {
      const step = 255 / (Math.max(2, Math.round(levels)) - 1);
      colors(image, (r, g, b) => [r, g, b].map((c) => Math.round(c / step) * step));
    },
  },
  threshold: {
    min: 0,
    max: 255,
    value: 128,
    apply: (image, level) =>
      colors(image, (r, g, b) => {
        const v = luma(r, g, b) >= level ? 255 : 0;
        return [v, v, v];
      }),
  },
  noise: {
    min: 0,
    max: 100,
    value: 20,
    // Deterministic, so that the preview and the export are identical.
    apply: (image, v) => {
      let seed = 1;
      colors(image, (r, g, b) => {
        seed = (Math.imul(seed, 48271) >>> 0) % 2147483647;
        const delta = (seed / 2147483647 - 0.5) * v * 2.55;
        return [r + delta, g + delta, b + delta];
      });
    },
  },
  blur: { min: 0, max: 50, value: 4, apply: blur },
  sharpen: { min: 0, max: 100, value: 30, apply: sharpen },
  pixelate: { min: 1, max: 128, value: 8, apply: pixelate },
};
