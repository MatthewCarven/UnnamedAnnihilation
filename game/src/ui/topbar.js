// The top bar: Alloy and Power, each with its stock, room, income and spending.
// Two states have to jump out: a stall (everything is slowed, and by how much)
// and a full store (income going to waste).

import { resourceIcon } from './icons.js';

const EVERY_MS = 125;          // refresh rate; numbers any faster can't be read
const STALL_SHARE = 0.995;     // below this share of what's wanted, it's a stall
const STALL_WARN_MS = 700;     // how long it must last to be worth a warning
const WARN_GAP_MS = 25000;     // and how long before another

export const whole = (n) => Math.floor(n + 1e-6).toLocaleString('en-GB');
/** A rate: one decimal while it's small, none once it isn't. */
export const rate = (n) => (n >= 100 ? whole(Math.round(n)) : (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''));

/** Change text only when it's different, so an idle bar costs nothing. */
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

export class TopBar {
  /** onStall(resource): something of the player's has just started to run short. */
  constructor(root, onStall = () => {}) {
    this.onStall = onStall;
    this.next = 0;
    this.warnedAt = -1e9;
    this.rows = {};
    for (const [key, name] of [['alloy', 'Alloy'], ['power', 'Power']]) {
      const box = document.createElement('div');
      box.className = `res ${key}`;
      box.innerHTML = `
        <div class="line"><span class="icon"></span><span class="label">${name}</span><span class="flag"></span><span class="stock"></span><span class="room"></span></div>
        <div class="meter"><div></div></div>
        <div class="line"><span class="in" title="Coming in, a second"></span><span class="out" title="Wanted by what you're building, a second"></span><span class="note"></span></div>`;
      box.querySelector('.icon').append(resourceIcon(key, 14));
      root.append(box);
      const find = (c) => box.querySelector(c);
      this.rows[key] = { box, fill: find('.meter div'), stock: find('.stock'), room: find('.room'), in: find('.in'), out: find('.out'), flag: find('.flag'), note: find('.note'), since: 0 };
    }
  }

  reset() {
    this.next = 0;
    this.warnedAt = -1e9;
    for (const key in this.rows) this.rows[key].since = 0;
  }

  /** Is a resource holding things up? */
  static stalled(econ, key) {
    return econ[`${key}Share`] < STALL_SHARE && econ[`${key}Out`] > 0;
  }

  update(econ, now, force = false) {
    if (!econ || (now < this.next && !force)) return;
    this.next = now + EVERY_MS;
    for (const key in this.rows) {
      const r = this.rows[key];
      const have = econ[key], room = econ[`${key}Max`], income = econ[`${key}In`], spend = econ[`${key}Out`];
      const stall = TopBar.stalled(econ, key), full = !stall && have >= room - 0.5 && income > spend;
      setText(r.stock, whole(have));
      setText(r.room, `/ ${whole(room)}`);
      setText(r.in, `+${rate(income)}`);
      setText(r.out, `−${rate(spend)}`);
      setText(r.flag, stall ? 'SHORT' : full ? 'FULL' : '');
      setText(r.note, stall ? `work at ${Math.floor(econ[`${key}Share`] * 100)}% speed` : full ? `wasting ${rate(income - spend)}` : 'a second');
      const width = `${Math.round(Math.min(1, room > 0 ? have / room : 0) * 1000) / 10}%`;
      if (r.fill.style.width !== width) r.fill.style.width = width;
      r.box.classList.toggle('stall', stall);
      r.box.classList.toggle('full', full);
      if (!stall) r.since = 0;
      else if (!r.since) r.since = now;
      else if (now - r.since > STALL_WARN_MS && now - this.warnedAt > WARN_GAP_MS) {
        this.warnedAt = now;
        this.onStall(key);
      }
    }
  }
}
