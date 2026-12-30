// The source grid is derived from the image list only, so images can never be moved by hand.
export const CELL = 1000;
export const GAP = 40;

export function gridLayout(images) {
  const columns = Math.max(1, Math.ceil(Math.sqrt(images.length)));
  return images.map((image, index) => {
    const scale = CELL / Math.max(image.width, image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    return {
      id: image.id,
      scale,
      width,
      height,
      x: (index % columns) * (CELL + GAP) + (CELL - width) / 2,
      y: Math.floor(index / columns) * (CELL + GAP) + (CELL - height) / 2,
    };
  });
}
