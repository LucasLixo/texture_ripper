// Splitting the UV regions into separate files, each with its own picture and coordinates.
import { clipRegion } from './uv.js';

// Names that are safe in an archive and in every metadata format.
export const fileName = (name) =>
  name
    .trim()
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '');

// Regions grouped by the file they belong to: Map from file name to regions.
export function fileGroups(regions) {
  const groups = new Map();
  for (const region of regions) {
    if (!region.file) continue;
    if (!groups.has(region.file)) groups.set(region.file, []);
    groups.get(region.file).push(region);
  }
  return groups;
}

// The picture of one file: the area its regions cover, keeping the arrangement they have in
// the atlas. Returns { width, height, regions: [{ name, x, y, w, h, from }] } where `from` is
// the atlas area each one copies, or null when there is nothing to export.
export function layoutFile(regions, atlas) {
  const parts = regions.flatMap((region) => {
    const from = clipRegion(region, atlas);
    return from ? [{ name: region.name, from }] : [];
  });
  if (!parts.length) return null;
  const left = Math.min(...parts.map(({ from }) => from.x));
  const top = Math.min(...parts.map(({ from }) => from.y));
  return {
    width: Math.max(...parts.map(({ from }) => from.x + from.w)) - left,
    height: Math.max(...parts.map(({ from }) => from.y + from.h)) - top,
    regions: parts.map(({ name, from }) => ({
      name,
      from,
      x: from.x - left,
      y: from.y - top,
      w: from.w,
      h: from.h,
    })),
  };
}
