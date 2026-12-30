// The two pages of a game under way: the menu, and the result with both sides' tallies.

import { TICK_RATE } from '../sim/constants.js';
import { FOES, SIZES, STARTS, nameOf } from './options.js';
import { PLAYER_TEAM } from './selection.js';
import { button, el } from './pages.js';
import { whole } from './topbar.js';

const THEM = 1 - PLAYER_TEAM;

/** Ticks as 4:05, or 1:04:05. */
export function clockText(ticks) {
  const s = Math.floor(ticks / TICK_RATE), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** What to call the other side: "Normal opponent", or just "the other side". */
const foeName = (foe) => (foe === 'none' ? 'The other side' : `${nameOf(FOES, foe)} opponent`);

/** This game in a line: who against, on what map. */
export const gameLine = ({ foe, size, start, seed, fog }) => `${foeName(foe)}  ·  ${nameOf(SIZES, size)} map ${seed}  ·  ${nameOf(STARTS, start)}${fog === 'off' ? '  ·  No fog' : ''}`;

/**
 * The game menu. does: { carryOn, saves, controls, sound: (button) => void, giveUp (null if there's nothing to give up),
 * startOver, newMap, leave }. Returns the page, and the button to begin on.
 */
export function gameMenu(game, does) {
  const page = el('section', 'page over');
  page.setAttribute('aria-label', 'Game menu');
  const card = el('div', 'card menu', page);
  el('h2', '', card, 'Paused');
  el('p', 'what', card, gameLine(game));
  const list = el('div', 'list-of-buttons', card);
  const first = button(list, 'main', 'Carry on', does.carryOn);
  button(list, '', 'Save or load', does.saves);
  button(list, '', 'Controls', does.controls);
  const sound = button(list, '', '', () => does.sound(sound));
  does.sound(sound, true);
  button(list, '', 'Start over', does.startOver, 'The same map again, from the beginning');
  button(list, '', 'New map', does.newMap, 'The same kind of game on another map');
  button(list, '', 'Leave for the start page', does.leave, 'Choose another opponent, size or start');
  if (does.giveUp) button(list, 'danger', 'Give up', does.giveUp, 'Lose this game now, and see how it went');
  return { el: page, first };
}

const ROWS = [
  ['made', 'Units made'],
  ['lost', 'Units lost'],
  ['built', 'Buildings finished'],
  ['fallen', 'Buildings lost'],
  ['alloy', 'Alloy brought in'],
  ['reclaimed', 'of it from wrecks'],
  ['isotope', 'Isotope brought in'],
  ['marks', 'Better guns from wrecks'],
];

const WORDS = {
  win: ['Victory', { prime: 'Their Prime is gone, and the rest of them with it.', resigned: 'They gave up.' }],
  loss: ['Defeat', { prime: 'Your Prime was destroyed, and everything went with it.', resigned: 'You gave up.' }],
  draw: ['Draw', { prime: 'Both Primes went in the same moment. Nobody is left to win.', resigned: 'Both sides gave up.' }],
};

/** 'win', 'loss' or 'draw', for the player. */
export const outcome = (over) => (over.winner === PLAYER_TEAM ? 'win' : over.winner === THEM ? 'loss' : 'draw');

/** The opponent it would be fair to try next: one up after a win, one down after a defeat. Null if there's none, or for a draw. */
function nextFoe(foe, how) {
  const levels = FOES.filter((f) => f.key !== 'none'), at = levels.findIndex((f) => f.key === foe);
  return at < 0 || how === 'draw' ? null : levels[at + (how === 'win' ? 1 : -1)] ?? null;
}

/** One line of the table, with a bar either side of its name: the longer one is whoever did more. */
function tallyRow(table, name, mine, theirs) {
  const row = el('tr', '', table), most = Math.max(mine, theirs, 1);
  const side = (n, who) => {
    const cell = el('td', who, row);
    el('span', 'bar', cell).style.width = `${Math.round((n / most) * 1000) / 10}%`;
    el('span', 'n', cell, whole(n));
  };
  side(mine, 'mine');
  const head = el('th', '', row, name);
  head.scope = 'row';
  side(theirs, 'theirs');
}

/** The result. does: { again, newMap, versus(foe), saves, leave, look, replay (or null) }. */
export function resultPage(world, game, does) {
  const { over, tally } = world, how = outcome(over), [title, why] = WORDS[how];
  const page = el('section', `page over result ${how}`);
  page.setAttribute('aria-label', title);
  const card = el('div', 'card', page);
  el('h2', 'verdict', card, title);
  el('p', 'why', card, why[over.why]);
  el('p', 'what', card, `${clockText(over.tick)}  ·  ${gameLine(game)}`);
  const table = el('table', 'tally', card), head = el('tr', '', el('thead', '', table));
  for (const [name, who] of [['You', 'mine'], ['', ''], [foeName(game.foe), 'theirs']]) {
    const cell = el(name ? 'th' : 'td', who, head, name);
    if (name) cell.scope = 'col';
  }
  const body = el('tbody', '', table);
  for (const [key, name] of ROWS) tallyRow(body, name, ...[PLAYER_TEAM, THEM].map((team) => Math.floor(tally[team][key])));
  const go = el('div', 'go', card), next = nextFoe(game.foe, how);
  button(go, 'main', 'Again on this map', does.again);
  button(go, '', 'New map', does.newMap);
  if (next) button(go, '', how === 'win' ? `Take on ${next.name}` : `Try ${next.name}`, () => does.versus(next.key), `A new map, against the ${next.name} opponent`);
  button(go, '', 'Load', does.saves, 'Go back to a saved game');
  button(go, '', 'Start page', does.leave);
  button(go, '', 'Look round', does.look, 'Close this, and see what is left. The Result button brings it back');
  if (does.replay) {
    const keep = el('div', 'keep', card);
    el('p', '', keep, 'Want to keep this game? A replay is a small file with all of it, from first order to last.');
    button(keep, '', 'Download replay', does.replay);
  }
  return page;
}
