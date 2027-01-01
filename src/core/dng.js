// Develops the Bayer mosaic of a DNG file into 8 bit sRGB pixels. Works on the tags of a
// decoded TIFF directory, named t<number> as utif2 gives them.

// XYZ with a D50 white (what the forward matrix produces) to linear sRGB, and linear sRGB to
// XYZ with a D65 white (what the color matrix expects).
const SRGB_FROM_XYZ50 = [
  3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914,
  1.4052427,
];
const XYZ65_FROM_SRGB = [
  0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041,
];
const GAIN_MAP = 9;

// TIFF rationals arrive as [numerator, denominator] pairs, other values as numbers.
const number = (value) => (Array.isArray(value) ? value[0] / value[1] : value);
const numbers = (values, fallback) => (values ? Array.from(values, number) : fallback);

const allPages = (pages) => pages.flatMap((p) => [p, ...allPages(p.subIFD ?? [])]);

// The largest directory holding a mosaic that `developDng` understands, or null.
export function findRaw(pages) {
  const readable = allPages(pages).filter(
    (p) =>
      p.t262?.[0] === 32803 &&
      p.t258?.[0] === 16 &&
      [1, 7].includes(p.t259?.[0] ?? 1) &&
      String(numbers(p.t33421, [2, 2])) === '2,2' &&
      p.t33422?.length === 4,
  );
  return readable.sort((a, b) => b.t256[0] * b.t257[0] - a.t256[0] * a.t257[0])[0] ?? null;
}

// The largest JPEG preview, for files whose mosaic cannot be developed.
export function findPreview(pages) {
  const previews = allPages(pages).filter(
    (p) => p.t262?.[0] === 6 && [6, 7].includes(p.t259?.[0]) && p.t273?.length === 1,
  );
  return previews.sort((a, b) => b.t256[0] * b.t257[0] - a.t256[0] * a.t257[0])[0] ?? null;
}

// Lens shading correction: the GainMap opcodes of OpcodeList2, which are always big endian.
function gainMaps(bytes) {
  if (!bytes) return [];
  const view = new DataView(Uint8Array.from(bytes).buffer);
  const maps = [];
  let at = 4;
  for (let i = view.getUint32(0); i > 0; i--) {
    const id = view.getUint32(at);
    const size = view.getUint32(at + 12);
    const data = at + 16;
    at = data + size;
    if (id !== GAIN_MAP) continue;
    const long = (offset) => view.getUint32(data + offset);
    const double = (offset) => view.getFloat64(data + offset);
    const map = {
      top: long(0),
      left: long(4),
      bottom: long(8),
      right: long(12),
      rowPitch: long(24),
      colPitch: long(28),
      rows: long(32),
      cols: long(36),
      spacing: [double(40), double(48)],
      origin: [double(56), double(64)],
    };
    const planes = long(72);
    map.gains = Float32Array.from({ length: map.rows * map.cols }, (_, n) =>
      view.getFloat32(data + 76 + n * planes * 4),
    );
    maps.push(map);
  }
  return maps;
}

// Position in a map axis: the two nearest points and the weight of the second.
function axis(pixel, size, origin, spacing, points) {
  const at = Math.min(points - 1, Math.max(0, ((pixel + 0.5) / size - origin) / spacing || 0));
  const low = Math.floor(at);
  return [low, Math.min(points - 1, low + 1), at - low];
}

function applyGainMap(mosaic, width, height, map) {
  const columns = [];
  for (let x = map.left; x < Math.min(width, map.right); x += map.colPitch) {
    columns.push([x, ...axis(x, width, map.origin[1], map.spacing[1], map.cols)]);
  }
  for (let y = map.top; y < Math.min(height, map.bottom); y += map.rowPitch) {
    const [r0, r1, fy] = axis(y, height, map.origin[0], map.spacing[0], map.rows);
    for (const [x, c0, c1, fx] of columns) {
      const top = map.gains[r0 * map.cols + c0] * (1 - fx) + map.gains[r0 * map.cols + c1] * fx;
      const low = map.gains[r1 * map.cols + c0] * (1 - fx) + map.gains[r1 * map.cols + c1] * fx;
      mosaic[y * width + x] *= top * (1 - fy) + low * fy;
    }
  }
}

const multiply = (a, b) =>
  a.map((_, i) => {
    const row = i - (i % 3);
    return a[row] * b[i % 3] + a[row + 1] * b[3 + (i % 3)] + a[row + 2] * b[6 + (i % 3)];
  });

function invert([a, b, c, d, e, f, g, h, i]) {
  const cofactors = [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
  const determinant = a * cofactors[0] + b * cofactors[3] + c * cofactors[6];
  return cofactors.map((value) => value / determinant);
}

// White balanced camera color to linear sRGB.
function colorMatrix(tags) {
  const forward = numbers(tags.t50965 ?? tags.t50964);
  if (forward) return multiply(SRGB_FROM_XYZ50, forward);
  const matrix = numbers(tags.t50722 ?? tags.t50721);
  if (!matrix) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const camera = multiply(matrix, XYZ65_FROM_SRGB);
  // White stays white: every row of the camera matrix adds up to one.
  return invert(
    camera.map(
      (v, i) => v / (camera[i - (i % 3)] + camera[i - (i % 3) + 1] + camera[i - (i % 3) + 2]),
    ),
  );
}

// Brings the brightest values close to white, as the camera does for its own previews.
function exposureOf(mosaic, baseline) {
  const histogram = new Uint32Array(1024);
  let count = 0;
  for (let i = 0; i < mosaic.length; i += 7) {
    histogram[Math.min(1023, Math.floor(mosaic[i] * 1023))]++;
    count++;
  }
  let level = 1023;
  for (let above = 0; level > 0 && above + histogram[level] <= count * 0.005; level--) {
    above += histogram[level];
  }
  return Math.min(4, Math.max(1, 0.85 / Math.max(level / 1023, 0.01))) * 2 ** baseline;
}

// Raw files carry colored speckles that the camera would remove. Only the color is averaged,
// so the detail, which is in the luma, stays as it is. Luma is (r + 2g + b) / 4.
export function smoothChroma(data, width, height, radius = 3) {
  const size = width * height;
  const line = new Float32Array(Math.max(width, height));
  const blur = (plane, start, step, count) => {
    for (let i = 0; i < count; i++) line[i] = plane[start + i * step];
    let sum = 0;
    let n = 0;
    for (let i = 0; i < Math.min(radius, count); i++, n++) sum += line[i];
    for (let i = 0; i < count; i++) {
      if (i + radius < count) {
        sum += line[i + radius];
        n++;
      }
      if (i > radius) {
        sum -= line[i - radius - 1];
        n--;
      }
      plane[start + i * step] = sum / n;
    }
  };
  // One channel at a time, to spare memory.
  const smoothed = [0, 2].map((channel) => {
    const plane = new Int16Array(size);
    for (let i = 0; i < size; i++) {
      const o = i * 4;
      plane[i] = data[o + channel] * 4 - data[o] - 2 * data[o + 1] - data[o + 2];
    }
    for (let y = 0; y < height; y++) blur(plane, y * width, 1, width);
    for (let x = 0; x < width; x++) blur(plane, x, width, height);
    return plane;
  });
  for (let i = 0; i < size; i++) {
    const o = i * 4;
    const luma = (data[o] + 2 * data[o + 1] + data[o + 2]) / 4;
    const red = luma + smoothed[0][i] / 4;
    const blue = luma + smoothed[1][i] / 4;
    data[o] = red;
    data[o + 1] = (4 * luma - red - blue) / 2;
    data[o + 2] = blue;
  }
}

const encodeSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// `samples` is the Uint16Array of the whole mosaic in `raw`; `tags` is the first directory,
// which holds the color description. Returns { data, width, height }, not yet rotated.
export function developDng(raw, tags, samples) {
  const fullWidth = raw.t256[0];
  const [top, left, bottom, right] = numbers(raw.t50829, [0, 0, raw.t257[0], fullWidth]);
  const width = right - left;
  const height = bottom - top;
  const pattern = Array.from(raw.t33422);
  const colorAt = (x, y) => pattern[(y & 1) * 2 + (x & 1)];

  const [blackRows, blackCols] = numbers(raw.t50713, [1, 1]);
  const black = numbers(raw.t50714, [0]);
  const white = number(raw.t50717?.[0] ?? 65535);
  const mosaic = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const floor = black[(y % blackRows) * blackCols + (x % blackCols)] ?? black[0];
      const value = samples[(top + y) * fullWidth + left + x];
      mosaic[y * width + x] = Math.max(0, value - floor) / (white - floor);
    }
  }
  for (const map of gainMaps(raw.t51009)) applyGainMap(mosaic, width, height, map);

  const neutral = numbers(tags.t50728, [1, 1, 1]);
  const balance = neutral.map((v) => neutral[1] / v);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) mosaic[y * width + x] *= balance[colorAt(x, y)];
  }
  const exposure = exposureOf(mosaic, number(tags.t50730?.[0] ?? 0));
  // Clipping after the balance keeps blown highlights white instead of magenta.
  for (let i = 0; i < mosaic.length; i++) mosaic[i] = Math.min(1, mosaic[i] * exposure);

  const [cropX, cropY] = numbers(raw.t50719, [0, 0]).map(Math.round);
  const [cropW, cropH] = numbers(raw.t50720, [width, height]).map(Math.round);
  const outWidth = Math.min(cropW, width - cropX);
  const outHeight = Math.min(cropH, height - cropY);
  const matrix = colorMatrix(tags);
  const gamma = Uint8Array.from({ length: 4096 }, (_, i) => Math.round(encodeSrgb(i / 4095) * 255));
  const toByte = (v) => gamma[v <= 0 ? 0 : v >= 1 ? 4095 : (v * 4095) | 0];
  const data = new Uint8ClampedArray(outWidth * outHeight * 4);

  // Mirroring at the borders keeps the color of the pattern.
  const mirror = (v, size) => (v < 0 ? -v : v >= size ? 2 * size - 2 - v : v);
  const at = (x, y) => mosaic[mirror(y, height) * width + mirror(x, width)];
  const color = [0, 0, 0];

  // Demosaic after Malvar, He and Cutler: bilinear, corrected by the known channel.
  for (let y = 0; y < outHeight; y++) {
    const row = y + cropY;
    for (let x = 0; x < outWidth; x++) {
      const column = x + cropX;
      const here = colorAt(column, row);
      const c = at(column, row);
      const ew = at(column - 1, row) + at(column + 1, row);
      const ns = at(column, row - 1) + at(column, row + 1);
      const ew2 = at(column - 2, row) + at(column + 2, row);
      const ns2 = at(column, row - 2) + at(column, row + 2);
      const corners =
        at(column - 1, row - 1) +
        at(column + 1, row - 1) +
        at(column - 1, row + 1) +
        at(column + 1, row + 1);
      color[here] = c;
      if (here === 1) {
        const beside = colorAt(column + 1, row);
        color[beside] = (5 * c + 4 * ew - ew2 - corners + ns2 / 2) / 8;
        color[2 - beside] = (5 * c + 4 * ns - ns2 - corners + ew2 / 2) / 8;
      } else {
        color[1] = (4 * c + 2 * (ew + ns) - ew2 - ns2) / 8;
        color[2 - here] = (6 * c + 2 * corners - 1.5 * (ew2 + ns2)) / 8;
      }
      const [r, g, b] = color;
      const o = (y * outWidth + x) * 4;
      data[o] = toByte(matrix[0] * r + matrix[1] * g + matrix[2] * b);
      data[o + 1] = toByte(matrix[3] * r + matrix[4] * g + matrix[5] * b);
      data[o + 2] = toByte(matrix[6] * r + matrix[7] * g + matrix[8] * b);
      data[o + 3] = 255;
    }
  }
  smoothChroma(data, outWidth, outHeight);
  return { data, width: outWidth, height: outHeight };
}
