// The page of saved games: save this one, take one up again, throw one away.

import { STAMP } from '../save/stamp.js';
import { QUICK } from '../save/shelf.js';
import { FOES, SIZES, STARTS, nameOf } from './options.js';
import { clockText } from './gamePages.js';
import { button, el } from './pages.js';

const WHEN = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

/** A save's two lines: how far it had got against whom, and which game it is. */
export function linesOf({ id, tick, game, at, size }) {
  const { foe, size: map, start, seed, fog } = game, against = foe === 'none' ? 'Nobody to fight' : `Against ${nameOf(FOES, foe)}`;
  return [
    `${clockText(tick)}  ·  ${against}${id === QUICK ? '  ·  Quick save' : ''}`,
    `${nameOf(SIZES, map)} map ${seed}  ·  ${nameOf(STARTS, start)}${fog === 'off' ? '  ·  No fog' : ''}  ·  ${new Date(at).toLocaleString([], WHEN)}  ·  ${(size / 1e6).toFixed(1)} MB`,
  ];
}

export class SavesPage {
  /**
   * does: { save: promises to have saved the game, or null if there's none to save; all: promises the list; load(entry), promises
   * to have begun, or throws; drop(entry), drops it, once the player is sure; replay, or null; back }.
   */
  constructor(does) {
    this.does = does;
    const page = this.el = el('section', 'page over');
    page.setAttribute('aria-label', 'Saved games');
    const card = el('div', 'card saves', page), head = el('div', 'head', card);
    el('h2', '', head, 'Saved games');
    this.back = button(head, '', 'Back', does.back);
    if (does.save) {
      const now = el('div', 'now', card);
      this.save = button(now, 'main', 'Save this game', () => this.busy('Saving', does.save));
      el('p', 'what', now, 'Or press Ctrl+S at any time while you play: that keeps one quick save, always the latest.');
    }
    this.word = el('p', 'word', card);
    this.word.setAttribute('role', 'status');
    this.list = el('ul', 'kept', card);
    const foot = el('div', 'foot', card);
    el('p', 'what', foot, "They're kept in this browser, on this computer. Clearing the browser's data for this site deletes them.");
    if (does.replay) button(foot, '', 'Download replay', does.replay, 'A small file with every order both sides have given, to play the game over again');
    this.first = this.save ?? this.back;
  }

  say(text, bad = false) {
    this.word.textContent = text;
    this.word.classList.toggle('bad', bad);
  }

  /** Do something that takes a moment, with the buttons off so that it isn't done twice; and show the list as it is then. */
  async busy(what, work) {
    if (this.working) return;
    this.working = true;
    this.card(true);
    this.say(`${what}…`);
    try {
      this.say((await work()) ?? '');
    } catch (e) {
      this.say(String(e?.message ?? e), true);
    }
    this.working = false;
    this.card(false);
    await this.show();
  }

  card(off) {
    for (const b of this.el.querySelectorAll('button')) b.disabled = off;
  }

  async show() {
    let kept;
    try {
      kept = await this.does.all();
    } catch {
      this.say("This browser won't let the game keep anything here, so there are no saves. Private windows often don't allow it.", true);
      if (this.save) this.save.disabled = true;
      return;
    }
    if (this.working) return;
    const had = this.list.contains(document.activeElement);
    this.list.replaceChildren(...kept.map((entry) => this.line(entry)));
    if (!kept.length) el('li', 'none', this.list, 'Nothing saved yet.');
    if (had) this.first.focus({ preventScroll: true });
  }

  line(entry) {
    const li = el('li', ''), [title, more] = linesOf(entry);
    if (entry.picture) Object.assign(el('img', '', li), { src: entry.picture, alt: '' });
    const text = el('div', 'text', li);
    el('b', '', text, title);
    el('span', '', text, more);
    if (entry.stamp !== STAMP) el('span', 'old', text, 'From another version of the game: it may not play quite the same');
    const load = button(li, '', 'Load', () => this.does.load(entry));
    load.setAttribute('aria-label', `Load ${title}`);
    const drop = button(li, 'danger', 'Delete', () => this.does.drop(entry));
    drop.setAttribute('aria-label', `Delete ${title}`);
    return li;
  }
}
