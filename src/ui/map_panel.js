// The UV map panel: region list, with the check marks used to split them into files.
import { t } from './i18n.js';

export function createMapPanel(root, app) {
  const { store, ui } = app;
  const list = root.querySelector('ol');
  let signature = '';

  function row(region) {
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = ui.checked.has(region.id);
    check.setAttribute('aria-label', `${t('checkRegion')}: ${region.name}`);
    check.addEventListener('change', () => {
      if (check.checked) ui.checked.add(region.id);
      else ui.checked.delete(region.id);
      app.refresh();
    });
    const button = document.createElement('button');
    button.className = 'name';
    button.textContent = region.name;
    button.classList.toggle('active', region.id === ui.regionId);
    button.addEventListener('click', () => {
      ui.regionId = region.id;
      app.pane = 'atlas';
      app.refresh();
    });
    const line = document.createElement('li');
    line.append(check, button);
    // The file this region is exported to.
    if (region.file) {
      const file = document.createElement('small');
      file.textContent = region.file;
      line.append(file);
    }
    return line;
  }

  return {
    refresh() {
      root.hidden = ui.panel !== 'map';
      if (root.hidden) return;
      const { regions } = store.doc;
      const next = JSON.stringify([
        document.documentElement.lang,
        ui.regionId,
        [...ui.checked],
        regions.map((r) => [r.id, r.name, r.file]),
      ]);
      if (next === signature) return;
      signature = next;
      list.replaceChildren(...regions.map(row));
    },
  };
}
