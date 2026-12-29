// The Controls page: how to win, and every key and click. It's the one place they're all
// written down, so a new key goes in here too.

import { button, el } from './pages.js';

const HOW = [
  ['To win', 'Destroy their Prime. Lose yours, and you have lost.'],
  ['To build', 'Extractors on deposits dig Alloy. Solar Arrays, Wind Turbines and Geothermal Taps make Power. Everything you make uses both, bit by bit, and slows down when either runs short.'],
  ['To see, with fog', 'Where none of yours can see is dark, and hills are in the way. A Radar Mast marks whoever is near it, but not who they are. Artillery shoots at marks too, but less well.'],
  ['To make giants', 'They take Isotope as well. Units of yours alone beside a violet Rift vent for 10 seconds take it, and it pays you from then on, until the enemy takes it back. An Isotope Tap on it pays five times as much. Then an Advanced Builder can put up a Crucible.'],
  ['To build well', 'Buildings that touch help each other. Pick one to place, and lines show what it would do there.'],
];

const KEYS = [
  ['Orders', [
    ['Right-click', 'Go there. On an enemy, or a mark on the radar: attack. On your own: help build it or repair it. On a wreck: take its Alloy'],
    ['F, then click', 'Go there, and fight whatever is on the way'],
    ['X', 'Stop, and stay put. Turrets drop the target or the spot you gave them'],
    ['L', 'Launch a Sunfall, once a silo has one ready: then click where, on the map or the minimap'],
    ['Y', 'Turrets hold their fire: they shoot only what you right-click. Again: they pick for themselves'],
    ['Y, with no turret', 'Synthesizers off, or on again: the ones selected, or else all you have'],
    ['C, then click', "Surge Shot, your Prime's one huge shot"],
    ['Shift', 'With any order: do it after the others'],
    ['Right-click, with a turret', 'Shoot that one first. A gun that lobs shells: shell that spot, on the minimap too'],
  ]],
  ['Select', [
    ['Click, or drag', 'One, or all the units in a box'],
    ['Shift+click', 'One more, or one less'],
    ['Double-click', 'All of that kind in view'],
    ['Q', 'Your Prime'],
    ['E', 'The next builder with nothing to do'],
    ['Z', 'Every fighting unit, but not your Prime. Again: go to them'],
  ]],
  ['Build', [
    ['1 to 9, 0, B, T', 'With a builder or a factory selected: what to make'],
    ['Tab', 'With an Advanced Builder: tech level 1, 2, or Isotope'],
    ['Shift+click', 'Place several, one after another'],
    ['Drag', 'Barricades, in a line'],
    ['Right-click', 'With a factory selected: where its units gather'],
    ['Delete, twice', 'Scrap a building, for some of its Alloy'],
  ]],
  ['Wrecks', [
    ['R', 'Reclaim: builders take the Alloy out'],
    ['V', 'Salvage: a unit strips one for a better gun'],
    ['Click, or drag', 'One wreck, or all in a circle'],
  ]],
  ['Look', [
    ['W A S D, arrows', 'Move the view. So does the edge of the window, or dragging with the middle button'],
    ['Wheel, + and −', 'Zoom'],
    ['Space', 'Go to the last warning'],
    ['H', 'Back to your base'],
    ['G', 'Grid'],
  ]],
  ['Game', [
    ['P', 'Pause. You can still look round and give orders'],
    ['[ and ]', 'Slow time down, or speed it up: from ¼× to 3×'],
    ['Esc', 'Cancel, then select nothing, then the menu'],
    ['Ctrl+S', 'Quick save. The menu has more: Save or load'],
    ['M', 'Sound on or off'],
    ['N', 'New map'],
    ['F1', 'This page'],
  ]],
];

export function controlsPage(onBack) {
  const page = el('section', 'page over');
  page.setAttribute('aria-label', 'Controls');
  const card = el('div', 'card controls', page);
  const head = el('div', 'head', card);
  el('h2', '', head, 'Controls');
  const back = button(head, '', 'Back', onBack);
  const how = el('dl', 'how', card);
  for (const [name, text] of HOW) {
    const line = el('div', '', how);
    el('dt', '', line, name);
    el('dd', '', line, text);
  }
  const groups = el('div', 'groups', card);
  for (const [name, rows] of KEYS) {
    const group = el('section', '', groups);
    el('h3', '', group, name);
    const list = el('dl', '', group);
    for (const [key, what] of rows) {
      const line = el('div', '', list);
      el('dt', '', line, key);
      el('dd', '', line, what);
    }
  }
  return { el: page, back };
}
