// Full window preview of the atlas exactly as exported: everything outside is cut off.
import { visibleLayers } from '../core/layers.js';
import { createCanvas } from '../io/decode.js';
import { renderAtlas } from '../io/render.js';
import { t } from './i18n.js';
import { createViewport } from './viewport.js';

export function createPreview(root, app) {
  const { store, textures } = app;
  const atlasImage = createCanvas(1, 1);

  const view = createViewport(root.querySelector('canvas'), {
    draw(context, viewport) {
      viewport.useWorld();
      context.fillStyle = context.createPattern(app.checkerboard, 'repeat');
      context.fillRect(0, 0, atlasImage.width, atlasImage.height);
      context.drawImage(atlasImage, 0, 0);
    },
    press: () => null,
  });

  const close = () => {
    if (root.hidden) return;
    root.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen();
  };
  root.querySelector('button').addEventListener('click', close);
  // Leaving the browser full screen also leaves the preview.
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) close();
  });

  return {
    close,
    get isOpen() {
      return !root.hidden;
    },
    async open() {
      root.hidden = false;
      // Refused in some contexts; the overlay still fills the window.
      root.requestFullscreen?.().catch(() => {});
      const message = root.querySelector('p');
      message.textContent = '';
      try {
        await textures.prepare(visibleLayers(store.doc), store.doc);
      } catch (error) {
        // The layer is shown without its shader; the reason is told over the picture.
        message.textContent = t('shaderFailed', { reason: t(error.message) });
      }
      renderAtlas(store.doc, textures, atlasImage);
      view.fit({ x: 0, y: 0, w: atlasImage.width, h: atlasImage.height });
    },
  };
}
