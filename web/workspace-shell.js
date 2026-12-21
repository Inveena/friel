/* Shared navigation artwork and settings destination for standalone workspaces. */
(() => {
  'use strict';
  const shapes = {
    library: ['M3 3h4v18H3Z', 'M10 3h4v18h-4Z', 'm17 4 4-1 2 17-4 1Z'],
    composition: ['M4 6h6v5H4Z', 'M14 13h6v5h-6Z', 'M7 11v5h7'],
    components: ['M12 3 3 8l9 5 9-5-9-5Z', 'm3 12 9 5 9-5M3 16l9 5 9-5'],
    mapping: ['M10 13a5 5 0 0 0 7.1 0l3-3a5 5 0 0 0-7.1-7.1l-1.7 1.7', 'M14 11a5 5 0 0 0-7.1 0l-3 3a5 5 0 0 0 7.1 7.1l1.7-1.7'],
    test: ['M9 3h6M10 3v7l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3', 'M8 15h8'],
    export: ['M6 3h8l5 5v13H6Z', 'M13 3v6h6M9 13h7M9 17h7'],
    translation: ['m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16'],
    chevron: ['m6 9 6 6 6-6'],
    settings: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'm9 3-.5 3-2 1-2.8-1-2 3 2.3 2v2L1.7 15l2 3 2.8-1 2 1 .5 3h4l.5-3 2-1 2.8 1 2-3-2.3-2v-2L20.3 9l-2-3-2.8 1-2-1L13 3Z']
  };
  function iconPaths(paths) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'}))
      svg.setAttribute(key, value);
    svg.classList.add('composer-icon');
    for (const data of paths) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', data); svg.append(path);
    }
    return svg;
  }
  function icon(name) {
    return iconPaths(shapes[name]);
  }
  function collapseNavigation() {
    for (const section of document.querySelectorAll('#contract-nav details.composer-structure')) section.open = false;
  }
  function currentContract(name) {
    let label = document.getElementById('current-smart-contract');
    if (!label) {
      label = document.createElement('div'); label.id = 'current-smart-contract'; label.className = 'current-smart-contract';
      const prefix = document.createElement('span'); prefix.className = 'current-smart-contract-prefix'; prefix.textContent = 'Contract · ';
      const value = document.createElement('span'); value.id = 'current-smart-contract-name'; value.className = 'current-smart-contract-name';
      label.append(prefix, value); document.querySelector('header.bar').append(label);
    }
    const value = label.querySelector('#current-smart-contract-name, #composer-contract-name');
    value.textContent = name || ''; label.hidden = !name; label.title = name || '';
  }
  window.FrielWorkspaceShell=Object.freeze({icon,iconPaths,collapseNavigation,currentContract});
})();
