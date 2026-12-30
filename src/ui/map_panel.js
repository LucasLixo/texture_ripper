// The UV map panel: region list and the fields of the selected region.
export function createMapPanel(root, app) {
  const { store, ui } = app;
  const list = root.querySelector('ol');
  let signature = '';

  return {
    refresh() {
      root.hidden = ui.panel !== 'map';
      if (root.hidden) return;
      const { regions } = store.doc;
      const next = JSON.stringify([ui.regionId, regions.map((r) => [r.id, r.name])]);
      if (next === signature) return;
      signature = next;
      list.replaceChildren(
        ...regions.map((region) => {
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
          line.append(button);
          return line;
        }),
      );
    },
  };
}
