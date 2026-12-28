// The top bar: Alloy and Power, each with its stock, room, income and spending,
// and the wind once there's a turbine to turn; and Isotope in a smaller box, once there is any. Two states have to jump out: a
// stall (everything is slowed, and by how much) and a full store (income going to
// waste). Guns are paid first, so they have a strip of their own under Power: what
// they're drawing, and, in a colour nothing else uses, when they go short. What comes
// out of wrecks has one under Alloy. Isotope is nearly always what a giant waits for, so running
// short of that is no alarm.

import { resourceIcon } from './icons.js';

const EVERY_MS = 125;          // refresh rate; numbers any faster can't be read
const STALL_SHARE = 0.995;     // below this share of what's wanted, it's a stall
const STALL_WARN_MS = 700;     // how long it must last to be worth a warning
const WARN_GAP_MS = 25000;     // and how long before another of the same
const LINGER_MS = 1400;        // guns fire in fits and starts, and wrecks run out: keep a strip up between them

const WANTED = { isotope: "Wanted by what you're making, a second", alloy: "Wanted by what you're making, a second", power: "Wanted by your guns and what you're making, a second" };

export const whole = (n) => Math.floor(n + 1e-6).toLocaleString('en-GB');
/** A rate: one decimal while it's small, none once it isn't. */
export const rate = (n) => (n >= 100 ? whole(Math.round(n)) : (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, ''));

/** Change text only when it's different, so an idle bar costs nothing. */
export function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

export class TopBar {
  /** onStall(what): 'alloy', 'power', 'guns' (Power for them) or 'watch' (for radars and jammers) has just started to run short. */
  constructor(root, onStall = () => {}) {
    this.onStall = onStall;
    this.next = 0;
    this.rows = {};
    for (const [key, name] of [['alloy', 'Alloy'], ['power', 'Power'], ['isotope', 'Isotope']]) {
      const box = document.createElement('div');
      box.className = `res ${key}`;
      box.innerHTML = `
        <div class="line"><span class="icon"></span><span class="label">${name}</span><span class="flag"></span><span class="stock"></span><span class="room"></span></div>
        <div class="meter"><div></div></div>
        <div class="line"><span class="in" title="Coming in, a second"></span><span class="wind" hidden></span><span class="out" title="${WANTED[key]}"></span><span class="note"></span></div>`;
      box.querySelector('.icon').append(resourceIcon(key, 14));
      root.append(box);
      const find = (c) => box.querySelector(c);
      this.rows[key] = { box, fill: find('.meter div'), stock: find('.stock'), room: find('.room'), in: find('.in'), out: find('.out'), flag: find('.flag'), note: find('.note') };
    }
    const { box } = this.rows.power;
    this.wind = box.querySelector('.wind');
    this.wind.append(resourceIcon('wind', 13), document.createElement('span'));
    this.guns = document.createElement('div');
    this.guns.className = 'guns';
    this.guns.hidden = true;
    this.guns.append(resourceIcon('gun', 13), document.createElement('span'));
    box.append(this.guns);
    this.wrecks = document.createElement('div');
    this.wrecks.className = 'fromWrecks';
    this.wrecks.hidden = true;
    this.rows.alloy.box.append(this.wrecks);
    this.rows.isotope.box.hidden = true;
    this.reset();
  }

  reset() {
    this.next = 0;
    this.showIsotope(false);
    this.warnedAt = {};      // by what's short
    this.since = {};
    this.gunsAt = -1e9;      // when guns last drew any Power, and when they last went short
    this.shortAt = -1e9;
    this.gunShare = 1;
    this.gunOut = 0;         // smoothed, or it couldn't be read
    this.wrecksAt = -1e9;    // when any Alloy last came out of wrecks, or waited to
  }

  /** Room for a third box: the bar, and what stands beside it, moves over for it (style.css). */
  showIsotope(on) {
    this.rows.isotope.box.hidden = !on;
    document.documentElement.classList.toggle('three', on);
  }

  /** Is a resource holding up what's being made? Guns are a separate matter. */
  static stalled(econ, key) {
    const guns = key === 'power' ? econ.gunOut ?? 0 : 0;
    return econ[`${key}Share`] < STALL_SHARE && econ[`${key}Out`] - guns > 1e-6;
  }

  /** Are guns getting less Power than they're asking for? */
  static gunsShort(econ) {
    return econ.gunOut > 0 && econ.gunShare < STALL_SHARE;
  }

  /** Warn once something has been short for a moment, and not again for a while. */
  watch(what, short, now) {
    if (!short) this.since[what] = 0;
    else if (!this.since[what]) this.since[what] = now;
    else if (now - this.since[what] > STALL_WARN_MS && now - (this.warnedAt[what] ?? -1e9) > WARN_GAP_MS) {
      this.warnedAt[what] = now;
      this.onStall(what);
    }
  }

  showGuns(econ, now) {
    if (TopBar.gunsShort(econ)) {
      this.shortAt = now;
      this.gunShare = econ.gunShare;
    }
    if (econ.gunOut > 0) {
      this.gunOut = this.gunsAt < now - LINGER_MS ? econ.gunOut : this.gunOut + (econ.gunOut - this.gunOut) * 0.3;
      this.gunsAt = now;
    }
    const short = now - this.shortAt < LINGER_MS / 2, on = now - this.gunsAt < LINGER_MS;
    if (this.guns.hidden === on) this.guns.hidden = !on;
    this.watch('guns', short, now);
    if (!on) return;
    setText(this.guns.lastChild, short ? `GUNS SHORT: getting ${Math.floor(this.gunShare * 100)}% of ${rate(this.gunOut)}` : `${econ.domeOut <= 0 ? 'Guns' : econ.domeOut > econ.gunOut * 0.99 ? 'Domes' : 'Guns, domes'} draw ${rate(this.gunOut)} a second`);
    this.guns.classList.toggle('short', short);
  }

  /** How much of Alloy's income is out of wrecks. pace: how fast reclaiming goes, below 1 when the store has no room for it all. */
  showWrecks(econ, pace, now) {
    const some = econ.reclaimIn > 0 || pace < 1;
    if (some) {
      this.wrecksAt = now;
      setText(this.wrecks, pace < 0.01 ? 'Store full: wrecks wait for room' : pace < 0.995 ? `Store full: wrecks at ${Math.floor(pace * 100)}% speed` : `+${rate(econ.reclaimIn)} of it from wrecks`);
      this.wrecks.classList.toggle('wait', pace < 0.995);
    }
    const on = now - this.wrecksAt < LINGER_MS / 2;
    if (this.wrecks.hidden === on) this.wrecks.hidden = !on;
  }

  /** wind: { now, min, max } once there's a turbine to turn, or null. pace: see `showWrecks`. */
  update(econ, wind, now, pace = 1) {
    if (!econ || now < this.next) return;
    this.next = now + EVERY_MS;
    this.showGuns(econ, now);
    this.watch('watch', econ.blackout > 0, now);
    this.showWrecks(econ, pace, now);
    if (this.wind.hidden === !!wind) this.wind.hidden = !wind;
    if (wind) {
      setText(this.wind.lastChild, rate(wind.now));
      const title = `Wind: ${rate(wind.now)} now, between ${wind.min} and ${wind.max} on this map`;
      if (this.wind.title !== title) this.wind.title = title;
    }
    if (this.rows.isotope.box.hidden && (econ.isotope > 0 || econ.isotopeIn > 0)) this.showIsotope(true);
    for (const key in this.rows) {
      const r = this.rows[key], small = key === 'isotope'; // no room for the room but in the corner
      if (small && r.box.hidden) continue;
      const have = econ[key], room = econ[`${key}Max`], income = econ[`${key}In`], spend = econ[`${key}Out`];
      const stall = TopBar.stalled(econ, key), short = key === 'power' && TopBar.gunsShort(econ), full = !stall && !short && have >= room - 0.5 && income > spend;
      setText(r.stock, whole(have));
      setText(r.room, small ? '' : `/ ${whole(room)}`);
      setText(r.in, `+${rate(income)}`);
      setText(r.out, `−${rate(spend)}`);
      setText(r.flag, stall ? 'SHORT' : full ? 'FULL' : '');
      setText(r.note, stall ? `${small ? '' : 'building '}at ${Math.floor(econ[`${key}Share`] * 100)}%` : full ? `wasting ${rate(income - spend)}` : small ? `/ ${whole(room)}` : 'a second');
      const width = `${Math.round(Math.min(1, room > 0 ? have / room : 0) * 1000) / 10}%`;
      if (r.fill.style.width !== width) r.fill.style.width = width;
      r.box.classList.toggle('stall', stall);
      r.box.classList.toggle('full', full);
      this.watch(key, stall && !(small && income > 0), now);
    }
  }
}
