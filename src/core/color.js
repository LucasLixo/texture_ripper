// Conversions between "#rrggbb" and hue (0..360), saturation and value (0..1).
export function hsvToHex({ h, s, v }) {
  const channel = (n) => {
    const k = (n + h / 60) % 6;
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

export function hexToHsv(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(match[1].slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

export const COLOR_FORMATS = ['HEX', 'HEX8', 'RGB', 'RGBA', 'HSL', 'HSLA'];

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function toHsl(hex) {
  const { h, s, v } = hexToHsv(hex);
  const l = v * (1 - s / 2);
  const saturation = l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l);
  return [Math.round(h), Math.round(saturation * 100), Math.round(l * 100)];
}

// CSS text of a "#rrggbb" color. Colors in this app are opaque, so alpha is always 1.
export function formatColor(hex, format) {
  if (format === 'HEX8') return `${hex}ff`;
  if (format === 'RGB') return `rgb(${channels(hex).join(', ')})`;
  if (format === 'RGBA') return `rgba(${channels(hex).join(', ')}, 1)`;
  const [h, s, l] = toHsl(hex);
  if (format === 'HSL') return `hsl(${h}, ${s}%, ${l}%)`;
  if (format === 'HSLA') return `hsla(${h}, ${s}%, ${l}%, 1)`;
  return hex;
}

// Reads any of the formats above (and "#rgb") back into "#rrggbb"; alpha is dropped.
export function parseColor(text) {
  const value = text.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)?.[1];
  if (hex) {
    const long = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return `#${long.slice(0, 6)}`;
  }
  const call = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(value);
  if (!call) return null;
  const parts = call[2].split(/[\s,/]+/).filter(Boolean);
  const [a, b, c] = parts.map((part) => parseFloat(part));
  if (parts.length < 3 || [a, b, c].some(Number.isNaN)) return null;
  if (call[1] === 'rgb') {
    if ([a, b, c].some((n) => n < 0 || n > 255)) return null;
    return `#${[a, b, c].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  }
  if (b < 0 || b > 100 || c < 0 || c > 100) return null;
  const l = c / 100;
  const v = l + (b / 100) * Math.min(l, 1 - l);
  return hsvToHex({ h: ((a % 360) + 360) % 360, s: v ? 2 * (1 - l / v) : 0, v });
}
