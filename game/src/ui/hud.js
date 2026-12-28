// What's round the edges of a game apart from the top bar and the panel: the menu, pause,
// speed and clock at the top left; the Prime, idle builders and the army at the bottom left;
// and under the top bar what the player has to be told, "Paused" and warnings.
//
// Every button has a key as well, so none of them can hold the focus: keys go on reaching the game.

import { UNIT_DEFS } from '../sim/defs.js';
import { idle } from '../sim/common.js';
import { typePicture } from './icons.js';
import { button, el } from './pages.js';
import { PLAYER_TEAM } from './selection.js';
import { setText, whole } from './topbar.js';
import { clockText } from './gamePages.js';

const PIC = 32;

/** How fast time can go. The slow ones are for giving a lot of orders at once. */
export const SPEEDS = [0.25, 0.5, 1, 2, 3];
export const speedText = (speed) => `${{ 0.25: '¼', 0.5: '½' }[speed] ?? speed}×`;

const fighting = (type) => !!UNIT_DEFS[type].weapon && !UNIT_DEFS[type].builds;
export const primeOf = (world, team = PLAYER_TEAM) => world.entities.find((u) => u.team === team && u.type === 'prime') ?? null;
/** The player's builders with nothing to do, the Prime among them. */
export const idleBuilders = (world) => world.entities.filter((u) => u.team === PLAYER_TEAM && UNIT_DEFS[u.type].builds && idle(u));
/** Everybody whose job is fighting. Not the Prime: sending it along by mistake loses games. */
export const army = (world) => world.entities.filter((u) => u.team === PLAYER_TEAM && fighting(u.type));

export class Hud {
  /** Elements: bar, finders, notices. does: { menu, pause, speed, prime, idle, army, goThere, toLanding } */
  constructor({ bar, finders, notices }, color, does) {
    const press = (parent, className, text, onClick, title) => {
      const b = button(parent, className, text, onClick, title);
      b.tabIndex = -1;
      return b;
    };
    this.menu = press(bar, 'menuButton', 'Menu', does.menu, 'The game menu (Esc)');
    this.pause = press(bar, 'pauseButton', '', does.pause);
    el('span', 'sign', this.pause);
    this.speed = press(bar, 'speedButton', '1×', does.speed, 'How fast time goes, from ¼× to 3×. [ slows it down, ] speeds it up');
    this.clock = el('span', 'clock', bar, '0:00');
    this.clock.title = 'How long this game has been going';

    const finder = (className, type, key, onClick, title) => {
      const b = press(finders, `finder ${className}`, undefined, onClick, title);
      el('span', 'pic', b).append(typePicture(type, color, PIC));
      const text = el('span', 'text', b);
      const out = { button: b, name: el('span', 'name', text), more: el('span', 'more', text) };
      el('kbd', '', b, key);
      return out;
    };
    this.prime = finder('prime', 'prime', 'Q', does.prime, 'Select your Prime, and go to it (Q). Lose it and you lose the game');
    const meter = el('span', 'meter');
    this.fill = el('span', '', meter);
    this.prime.more.before(meter);
    this.idle = finder('idle', 'builderBot', 'E', does.idle, 'The next builder with nothing to do (E)');
    this.army = finder('army', 'trooper', 'Z', does.army, 'Select every fighting unit, but not your Prime (Z). Again: go to them');

    this.paused = el('div', 'notice paused', notices);
    el('b', '', this.paused, 'Paused');
    this.pausedText = el('span', '', this.paused, 'Look round, give orders: they start when you go on');
    el('kbd', '', this.paused, 'P');
    this.incoming = press(notices, 'notice warning grave incoming', undefined, does.toLanding, 'Go there');
    this.incomingText = el('span', '', this.incoming);
    el('span', 'goThere', this.incoming, 'Go there');
    this.warning = press(notices, 'notice warning', undefined, does.goThere, 'Go there (Space)');
    this.warningText = el('span', '', this.warning);
    el('span', 'goThere', this.warning, 'Go there');
    el('kbd', '', this.warning, 'Space');
    // Read out by screen readers, which a button that comes and goes wouldn't be.
    this.aloud = el('div', 'aloud', notices);
    this.aloud.setAttribute('role', 'alert');
    this.reset();
  }

  reset() {
    this.warning.hidden = true;
    this.incoming.hidden = true;
    this.paused.hidden = true;
    this.aloud.textContent = '';
  }

  /** paused, speed; warning: { text, prime } or null; incoming: { text, safe }, the Sunfall that's coming, or null; underFire: the Prime is being hit; beaten: the player has lost; over. */
  update(world, { paused, speed, warning, incoming, underFire, beaten, over }) {
    setText(this.clock, clockText(over ? over.tick : world.tick));
    setText(this.speed, speedText(speed));
    this.speed.classList.toggle('on', speed > 1);
    this.speed.classList.toggle('slow', speed < 1);
    setText(this.menu, over ? 'Result' : 'Menu');
    if (this.pause.classList.contains('on') !== paused || !this.pause.title) {
      this.pause.classList.toggle('on', paused);
      this.pause.title = paused ? 'Go on (P)' : 'Pause (P)';
      this.pause.setAttribute('aria-label', this.pause.title);
    }
    this.paused.hidden = !paused;
    setText(this.pausedText, over ? 'Look round as long as you like' : 'Look round, give orders: they start when you go on');

    if (incoming && this.incoming.hidden) setText(this.aloud, incoming.text); // once, not every second
    this.incoming.hidden = !incoming;
    if (incoming) {
      setText(this.incomingText, incoming.text);
      this.incoming.classList.toggle('safe', incoming.safe);
    }
    this.warning.hidden = !warning;
    if (warning) {
      setText(this.warningText, warning.text);
      setText(this.aloud, warning.text);
      this.warning.classList.toggle('grave', !!warning.prime);
    }

    const u = primeOf(world), share = u ? u.hp / UNIT_DEFS.prime.hp : 0, bad = share < 0.35;
    setText(this.prime.name, !u ? 'Prime lost' : bad ? 'Prime badly hurt' : underFire ? 'Prime under attack' : 'Prime');
    setText(this.prime.more, u ? `${whole(Math.ceil(u.hp))} / ${whole(UNIT_DEFS.prime.hp)}` : '');
    const width = `${Math.round(share * 1000) / 10}%`;
    if (this.fill.style.width !== width) this.fill.style.width = width;
    this.prime.button.classList.toggle('hit', !!u && underFire);
    this.prime.button.classList.toggle('bad', !!u && bad);
    const n = beaten ? 0 : idleBuilders(world).length, m = beaten ? 0 : army(world).length;
    setText(this.idle.name, 'Idle builders');
    setText(this.idle.more, n ? String(n) : 'none');
    this.idle.button.classList.toggle('some', n > 0);
    setText(this.army.name, 'Army');
    setText(this.army.more, m ? String(m) : 'none');
    for (const [f, on] of [[this.prime, !!u], [this.idle, n > 0], [this.army, m > 0]]) f.button.classList.toggle('off', !on);
  }
}
