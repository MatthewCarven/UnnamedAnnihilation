// Sound, all synthesized with WebAudio: no files. Driven by the same sim events
// as the effects, and like them it never feeds back into the game.
//
// Browsers only allow audio after the player has clicked or pressed something,
// so nothing exists until unlock(). Volume falls with distance from the middle
// of the view, and with zooming out. Voices are limited: a big battle picks the
// loudest few of each kind each tick rather than playing hundreds.

import { BUILDING_DEFS, UNIT_DEFS, WEAPONS } from '../sim/defs.js';
import { held, reclaimPace } from '../render/bases.js';
import { PLAYER_TEAM } from './selection.js';

const MAX_VOICES = 28;        // one-shot sounds at a time
const PER_TICK = {
  crack: 3, thump: 2, mortar: 2, rocket: 2, boom: 3, surge: 1, hiss: 1, blast: 1, clank: 2, done: 1, ready: 1, crumble: 2, burst: 3,
  stomp: 2, zap: 3, lance: 2, siege: 2, fizz: 2, strip: 2, mend: 1, weld: 2, gnash: 2, ratchet: 2, emptied: 1, marked: 1, ward: 3, rise: 1, shatter: 1,
  lift: 2, fend: 2, doom: 2,
};
const GAP_MS = {
  crack: 28, thump: 45, mortar: 60, rocket: 60, boom: 55, surge: 0, hiss: 200, blast: 0,
  clank: 120, done: 150, ready: 150, crumble: 90, burst: 70, tick: 20, settle: 40, deny: 120, warn: 1000,
  zap: 40, lance: 60, siege: 90, fizz: 45, strip: 90, mend: 300, weld: 260, falter: 1000, gnash: 240, ratchet: 220, emptied: 180, marked: 220, ward: 55, rise: 500, shatter: 300,
  lift: 200, fend: 200, doom: 200, siren: 1500,
  stomp: 90, claimed: 600, bereft: 600, alarm: 1000, mayday: 1000, victory: 3000, defeat: 3000, standoff: 3000,
};
const WHINES = 5;             // rotary loops at a time
const QUIET = 0.02;           // don't bother below this
const FAR_OFF = 0.13;         // a Longreach going off is heard at least this loud, wherever you're looking
const MASTER = 0.55;

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.voices = 0;
    this.lastAt = {};
    this.whines = [];
    try {
      this.muted = localStorage.getItem('ua-muted') === '1';
    } catch {
      // Storage can be blocked: start with sound on.
    }
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend(); // or the whine would drone on with the game stopped
      else this.ctx.resume();
    });
  }

  /** Call from a real click or key press. Safe to call every time. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = this.ctx = new Ctx();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 8;
    this.master.connect(limit).connect(ctx.destination);
    // Two seconds of noise, shared by everything that needs some.
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    for (let k = 0; k < WHINES; k++) this.whines.push(this.makeWhine());
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER, this.ctx.currentTime, 0.03);
    try {
      localStorage.setItem('ua-muted', this.muted ? '1' : '0');
    } catch {
      // Not remembered, then.
    }
    return this.muted;
  }

  /** How loud and how far to the side something at (x, y) is, for this camera. */
  place(cam, x, y) {
    const dx = (x - cam.x) * cam.zoom / (cam.viewW / 2), dy = (y - cam.y) * cam.zoom / (cam.viewH / 2);
    const off = Math.sqrt(dx * dx + dy * dy); // 1 at the edge of the view
    const near = Math.min(1, 0.35 + cam.zoom * 0.7);
    return { gain: near / (1 + 1.6 * off * off * off), pan: Math.max(-0.85, Math.min(0.85, dx * 0.6)) };
  }

  /** The last tick's events, and where giants have put a foot down. */
  play(world, cam, footfalls = []) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const wanted = {};
    const want = (kind, x, y, size, least = 0) => {
      const p = this.place(cam, x, y);
      p.gain = Math.max(least, p.gain);
      const loud = p.gain * (0.5 + 0.5 * size);
      if (loud >= QUIET) (wanted[kind] ??= []).push({ ...p, loud, size });
    };
    // Big guns in the dark are heard, and from which side.
    for (const e of world.distant?.length ? [...world.events, ...world.distant] : world.events) {
      if (e.type === 'shot') {
        const wp = WEAPONS[e.weapon];
        const heavy = Math.min(1, wp.damage / 45);
        if (wp.arms && !wp.rotary) want('siege', e.x, e.y, 0.4);
        else if (wp.look === 'bullet') want('crack', e.x, e.y, heavy);
        else if (wp.look === 'shell') want('thump', e.x, e.y, heavy);
        else if (wp.look === 'mortar') want('mortar', e.x, e.y, wp.rotary ? 0.5 : 1);
        else if (wp.look === 'rocket' || wp.look === 'missile') want('rocket', e.x, e.y, heavy);
        else if (wp.look === 'pulse') want('zap', e.x, e.y, heavy);
        else if (wp.look === 'lance') want('lance', e.x, e.y, 0.8);
        else if (wp.look === 'siege') want('siege', e.x, e.y, wp.rotary ? (wp.range > 3000 ? 0.5 : 0.35) : wp.range > 3000 ? 1.35 : 1, wp.rotary ? FAR_OFF / 2 : FAR_OFF);
        else want('surge', e.x, e.y, 1);
      } else if (e.type === 'hit') {
        const { splash: s, look } = WEAPONS[e.weapon];
        if (e.what === 'dome') want('ward', e.x, e.y, Math.min(1, WEAPONS[e.weapon].damage / 500));
        else if (look === 'pulse' || look === 'lance') want('fizz', e.x, e.y, look === 'lance' ? 0.9 : 0.5);
        else if (s && e.what !== 'water') want('boom', e.x, e.y, look === 'bullet' ? 0.2 : Math.min(1, s / 60), look === 'siege' ? FAR_OFF / 2 : 0);
      } else if (e.type === 'death') {
        want(UNIT_DEFS[e.unit].blast ? 'blast' : 'boom', e.x, e.y, Math.min(1, UNIT_DEFS[e.unit].radius / 14));
      } else if (e.type === 'vent') {
        want('hiss', e.x, e.y, 1);
      } else if (e.type === 'domeUp') {
        want('rise', e.x, e.y, 1, e.team === PLAYER_TEAM ? 0.3 : 0);
      } else if (e.type === 'domeDown') {
        want('shatter', e.x, e.y, 1, e.team === PLAYER_TEAM ? 0.45 : 0);
      } else if (e.type === 'launch') { // nobody can help hearing these
        want('lift', e.x, e.y, 1, 0.34);
      } else if (e.type === 'guard') {
        want('lift', e.x, e.y, 0.3, e.team === PLAYER_TEAM ? 0.2 : 0);
      } else if (e.type === 'intercepted') {
        want('fend', e.x, e.y, 1, 0.4);
      } else if (e.type === 'landed') {
        want('doom', e.x, e.y, 1, 0.6);
      } else if (e.type === 'loaded') {
        if (e.team === PLAYER_TEAM) want('ready', e.x, e.y, 1, 0.4);
      } else if (e.type === 'site') {
        want('clank', e.x, e.y, 0.6);
      } else if (e.type === 'scrapped') {
        want('strip', e.x, e.y, Math.min(1, (e.w * e.h) / 8));
      } else if (e.type === 'repaired') {
        if (e.team === PLAYER_TEAM) want('mend', e.x, e.y, 0.6);
      } else if (e.type === 'reclaimed') {
        want('emptied', e.x, e.y, 0.5);
      } else if (e.type === 'salvaged') {
        if (e.team === PLAYER_TEAM) want('marked', e.x, e.y, 0.7);
      } else if (e.type === 'collapse') {
        const big = Math.min(1, (e.w * e.h) / 8) * Math.max(0.3, e.built);
        want(BUILDING_DEFS[e.building].blast && e.built >= 1 ? 'burst' : 'crumble', e.x, e.y, big);
      } else if (e.team === PLAYER_TEAM && (e.type === 'built' || e.type === 'produced')) {
        // Good news is worth hearing wherever you're looking, if more quietly.
        const p = this.place(cam, e.x, e.y);
        (wanted[e.type === 'built' ? 'done' : 'ready'] ??= []).push({ pan: p.pan, loud: Math.max(0.35, p.gain), size: 1 });
      }
    }
    for (const f of footfalls) want('stomp', f.x, f.y, 0.8);
    // Repairs and work on wrecks have no events of their own while they go on: a quiet noise now and then.
    if (world.tick % 7 === 0) {
      const pace = [];
      for (const u of world.entities) {
        if (u.task === 'repair' && u.building) want('weld', u.x, u.y, 0.3 + 0.4 * Math.random());
        else if (u.task === 'salvage') want('ratchet', u.x, u.y, 0.3 + 0.4 * Math.random());
        else if (u.task === 'reclaim' && !held(u, pace[u.team] ??= reclaimPace(world, u.team))) want('gnash', u.x, u.y, 0.3 + 0.4 * Math.random());
      }
    }
    const now = performance.now();
    for (const kind in wanted) {
      const list = wanted[kind].sort((a, b) => b.loud - a.loud).slice(0, PER_TICK[kind]);
      if (now - (this.lastAt[kind] ?? -1e9) < GAP_MS[kind]) continue;
      this.lastAt[kind] = now;
      list.forEach((s, k) => this[kind](this.ctx.currentTime + k * 0.014, s));
    }
  }

  /** A sound of the panels' and pages' own, from nowhere on the map: 'tick', 'settle', 'deny', 'warn', 'falter', 'claimed', 'bereft', 'alarm', 'mayday', 'siren', 'victory', 'defeat' or 'standoff'. */
  cue(kind) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.lastAt[kind] ?? -1e9) < GAP_MS[kind]) return;
    this.lastAt[kind] = now;
    this[kind](this.ctx.currentTime, { loud: 0.7, pan: 0, size: 0.5 });
  }

  // --- one-shot voices ---

  /** An envelope into a panner into the mix, or null if there are too many voices already. */
  voice(t, { loud, pan }, peak, attack, length) {
    if (this.voices >= MAX_VOICES) return null;
    this.voices++;
    const ctx = this.ctx, g = ctx.createGain(), p = ctx.createStereoPanner();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * loud), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    p.pan.value = pan;
    g.connect(p).connect(this.master);
    return g;
  }

  tone(t, out, type, from, to, length, last = false) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + length);
    o.connect(out);
    o.start(t);
    o.stop(t + length + 0.02);
    if (last) this.release(o, out);
  }

  hush(t, out, filter, from, to, q, length, level = 1, last = false) {
    const ctx = this.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.value = level;
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.2);
    src.stop(t + length + 0.02);
    if (last) this.release(src, out);
  }

  release(node, out) {
    node.onended = () => {
      this.voices--;
      out.disconnect();
    };
  }

  /** Small arms: a dry snap. */
  crack(t, s) {
    const out = this.voice(t, s, 0.3 + 0.25 * s.size, 0.002, 0.075);
    if (!out) return;
    const f = 1500 + 900 * Math.random();
    this.hush(t, out, 'bandpass', f * 1.6, f * 0.6, 0.9, 0.075, 1.6, true);
  }

  /** Cannon: a falling knock with a cough of noise on the front. */
  thump(t, s) {
    const out = this.voice(t, s, 0.5 + 0.3 * s.size, 0.004, 0.26);
    if (!out) return;
    const f = 150 - 40 * s.size + 14 * Math.random();
    this.tone(t, out, 'sine', f, 42, 0.24);
    this.hush(t, out, 'lowpass', 1500, 180, 0.6, 0.26, 0.55, true);
  }

  /** Artillery: deeper, hollow, with a ring to the tube. */
  mortar(t, s) {
    const out = this.voice(t, s, 0.5 + 0.35 * s.size, 0.006, 0.42);
    if (!out) return;
    this.tone(t, out, 'sine', 96 + 10 * Math.random(), 34, 0.38);
    this.tone(t, out, 'triangle', 236 - 40 * s.size, 150, 0.2);
    this.hush(t, out, 'bandpass', 420, 160, 1.1, 0.42, 0.8, true);
  }

  /** Rocket: a rush that climbs as it leaves. */
  rocket(t, s) {
    const out = this.voice(t, s, 0.32, 0.03, 0.5);
    if (!out) return;
    this.hush(t, out, 'bandpass', 520, 2300, 1.3, 0.5, 1.3, true);
  }

  /** Explosions: a body that rolls off, over a low push. Bigger ones are lower and longer. */
  boom(t, s) {
    const len = 0.35 + 0.65 * s.size;
    const out = this.voice(t, s, 0.4 + 0.4 * s.size, 0.005, len);
    if (!out) return;
    this.tone(t, out, 'sine', 86 - 26 * s.size, 28, len * 0.7);
    this.hush(t, out, 'lowpass', 1900 - 900 * s.size, 90, 0.4, len, 1, true);
  }

  /** The Prime going up: two pushes and a long rumble. */
  blast(t, s) {
    const out = this.voice(t, s, 1, 0.01, 3.2);
    if (!out) return;
    this.tone(t, out, 'sine', 70, 20, 1.6);
    this.tone(t + 0.22, out, 'triangle', 52, 22, 1.8);
    this.hush(t, out, 'lowpass', 2600, 50, 0.3, 3.2, 1.1, true);
  }

  /** Surge Shot: two notes sliding past each other, one up, one down, and a crackle between. */
  surge(t, s) {
    const out = this.voice(t, s, 0.5, 0.02, 0.8);
    if (!out) return;
    this.tone(t, out, 'triangle', 190, 760, 0.5);
    this.tone(t, out, 'triangle', 1140, 95, 0.75);
    this.hush(t, out, 'highpass', 3800, 900, 0.7, 0.8, 0.3, true);
  }

  /** Pulse Tower: a bright note that drops away in an instant, with a tick of static on the front. */
  zap(t, s) {
    const out = this.voice(t, s, 0.3 + 0.12 * s.size, 0.002, 0.2);
    if (!out) return;
    const f = 1500 + 260 * Math.random();
    this.tone(t, out, 'triangle', f, 210, 0.13);
    this.tone(t, out, 'sine', f * 0.5, 120, 0.18);
    this.hush(t, out, 'highpass', 5200, 2400, 0.8, 0.06, 0.45);
    this.hush(t + 0.05, out, 'bandpass', 1500, 500, 2, 0.13, 0.3, true);
  }

  /** Limelight: a hard buzz that sags, under a ringing top. */
  lance(t, s) {
    const out = this.voice(t, s, 0.34, 0.004, 0.42);
    if (!out) return;
    const f = 330 + 30 * Math.random();
    this.tone(t, out, 'sawtooth', f, 84, 0.3);
    this.tone(t, out, 'triangle', f * 6.5, f * 2.2, 0.24);
    this.hush(t, out, 'bandpass', 4200, 900, 1.6, 0.42, 0.4, true);
  }

  /** A giant's foot coming down: felt more than heard, with a clank of the ankle after it. */
  stomp(t, s) {
    const out = this.voice(t, s, 0.6, 0.008, 0.42);
    if (!out) return;
    this.tone(t, out, 'sine', 62 + 6 * Math.random(), 26, 0.34);
    this.hush(t, out, 'lowpass', 420, 90, 0.6, 0.3, 0.6);
    this.hush(t + 0.13, out, 'bandpass', 900 + 200 * Math.random(), 620, 5, 0.09, 0.5, true);
  }

  /** A big gun: a crack, a push in the chest, and the roll of it coming back off the hills. */
  siege(t, s) {
    const big = s.size, out = this.voice(t, s, 0.55 + 0.4 * big, 0.004, 0.7 + 1.2 * big);
    if (!out) return;
    this.hush(t, out, 'highpass', 1800, 700, 0.6, 0.07, 0.5);
    this.tone(t, out, 'sine', 92 - 30 * big, 24, 0.5 + 0.5 * big);
    this.tone(t + 0.02, out, 'triangle', 150 - 50 * big, 40, 0.24);
    if (big > 0.5) this.hush(t + 0.55, out, 'lowpass', 420, 90, 0.7, 1.2, 0.7);
    this.hush(t, out, 'lowpass', 1500, 70, 0.4, 0.7 + 1.2 * big, 1, true);
  }

  /** A shot stopped by a dome: a wet finger on the rim of a glass, and the harder the hit the bigger the glass. */
  ward(t, s) {
    const len = 0.28 + 0.9 * s.size, out = this.voice(t, s, 0.16 + 0.24 * s.size, 0.004, len);
    if (!out) return;
    const f = (1320 - 860 * s.size) * (0.97 + 0.06 * Math.random());
    this.tone(t, out, 'sine', f, f * 0.985, len);
    this.tone(t, out, 'sine', f * 2.76, f * 2.7, len * 0.5);
    if (s.size > 0.3) this.tone(t, out, 'sine', 74, 38, len * 0.6);
    this.hush(t, out, 'bandpass', 5200, 2600, 1.4, 0.06 + 0.1 * s.size, 0.35, true);
  }

  /** A dome going up: the glass sings, higher and higher. */
  rise(t, s) {
    const out = this.voice(t, s, 0.3, 0.25, 1.5);
    if (!out) return;
    this.tone(t, out, 'sine', 220, 587, 1.3);
    this.tone(t, out, 'sine', 330, 880, 1.4);
    this.tone(t, out, 'triangle', 110, 147, 1.4);
    this.hush(t, out, 'highpass', 2400, 6800, 0.8, 1.4, 0.12, true);
  }

  /** And breaking: a crack, and then all the pieces. */
  shatter(t, s) {
    const out = this.voice(t, s, 0.7, 0.003, 1.7);
    if (!out) return;
    this.hush(t, out, 'highpass', 2200, 1200, 0.7, 0.12, 1.1);
    this.tone(t, out, 'sine', 130, 34, 0.7);
    for (let k = 0; k < 9; k++) {
      const f = 1500 + 2900 * Math.random(), at = t + 0.03 + 0.1 * k * Math.random() + 0.04 * k;
      this.tone(at, out, 'sine', f, f * 0.97, 0.16 + 0.3 * Math.random());
    }
    this.hush(t + 0.05, out, 'bandpass', 5600, 2400, 0.9, 1.4, 0.5, true);
  }

  /** A missile going up: a roar that opens out, and climbs away. */
  lift(t, s) {
    const big = s.size, len = 1 + 2.4 * big, out = this.voice(t, s, 0.3 + 0.45 * big, 0.12, len);
    if (!out) return;
    this.hush(t, out, 'lowpass', 160, 1500, 0.5, len, 1);
    this.hush(t + 0.1, out, 'bandpass', 700, 3200, 0.8, len - 0.1, 0.35);
    this.tone(t, out, 'sawtooth', 44, 78, len * 0.8);
    this.tone(t, out, 'sine', 58, 30, len * 0.5, true);
  }

  /** Two of them meeting high up: a crack without an echo, and a bell a long way off. */
  fend(t, s) {
    const out = this.voice(t, s, 0.5, 0.003, 1.6);
    if (!out) return;
    this.hush(t, out, 'highpass', 1500, 500, 0.6, 0.16, 1);
    this.hush(t + 0.02, out, 'lowpass', 1300, 120, 0.5, 0.8, 0.8);
    this.tone(t + 0.04, out, 'sine', 784, 780, 1.4);
    this.tone(t + 0.04, out, 'sine', 1175, 1168, 1.1, true);
  }

  /** A Sunfall landing: a breath drawn in, and then the ground. */
  doom(t, s) {
    const out = this.voice(t, s, 1, 0.01, 5);
    if (!out) return;
    this.hush(t, out, 'highpass', 900, 260, 0.5, 0.3, 0.9);
    this.tone(t, out, 'sine', 88, 18, 3.2);
    this.tone(t + 0.04, out, 'triangle', 57, 22, 2.4);
    this.hush(t + 0.05, out, 'lowpass', 1100, 48, 0.4, 2.2, 1.4);
    this.hush(t + 0.9, out, 'lowpass', 260, 60, 0.6, 3.8, 1, true);
  }

  /** One is coming for you: up and down again, twice. */
  siren(t, s) {
    for (const at of [0, 1.05]) {
      const out = this.voice(t + at, s, 0.34, 0.14, 1);
      if (!out) return;
      this.tone(t + at, out, 'sawtooth', 233, 466, 0.5);
      this.tone(t + at, out, 'triangle', 235, 470, 0.5);
      this.tone(t + at + 0.5, out, 'sawtooth', 466, 262, 0.45);
      this.tone(t + at + 0.5, out, 'triangle', 470, 264, 0.45, true);
    }
  }

  /** A pulse landing: fat in a hot pan. */
  fizz(t, s) {
    const out = this.voice(t, s, 0.16, 0.003, 0.24);
    if (!out) return;
    this.hush(t, out, 'bandpass', 3400, 1300, 1.2, 0.24, 1.2, true);
  }

  /** A rotary venting. */
  hiss(t, s) {
    const out = this.voice(t, s, 0.12, 0.05, 1.1);
    if (!out) return;
    this.hush(t, out, 'highpass', 2600, 5200, 0.5, 1.1, 1, true);
  }

  // Building. Notes come from one small chord (D, A, D, F sharp), so they sit together.

  /** A button on the panel. */
  tick(t, s) {
    const out = this.voice(t, s, 0.13, 0.002, 0.05);
    if (!out) return;
    this.tone(t, out, 'triangle', 1175, 880, 0.045, true);
  }

  /** A building's place is settled: two wooden knocks. */
  settle(t, s) {
    const out = this.voice(t, s, 0.32, 0.003, 0.17);
    if (!out) return;
    this.tone(t, out, 'triangle', 294, 220, 0.07);
    this.tone(t + 0.07, out, 'triangle', 440, 330, 0.09, true);
  }

  /** It can't go there. */
  deny(t, s) {
    const out = this.voice(t, s, 0.26, 0.004, 0.16);
    if (!out) return;
    this.tone(t, out, 'triangle', 156, 104, 0.15, true);
  }

  /** Running short: two soft falling notes, easy to notice and easy to ignore. */
  warn(t, s) {
    for (const [at, f] of [[0, 440], [0.2, 349]]) {
      const out = this.voice(t + at, s, 0.2, 0.02, 0.32);
      if (!out) return;
      this.tone(t + at, out, 'sine', f, f * 0.97, 0.3);
      this.tone(t + at, out, 'triangle', f * 2, f * 1.94, 0.16, true);
    }
  }

  /** The guns are going short: a low note that stutters and sags. Not the makers' two falling ones. */
  falter(t, s) {
    for (const [at, f] of [[0, 196], [0.13, 185], [0.26, 147]]) {
      const out = this.voice(t + at, s, 0.24, 0.006, at > 0.2 ? 0.34 : 0.1);
      if (!out) return;
      this.tone(t + at, out, 'triangle', f, f * 0.94, at > 0.2 ? 0.32 : 0.09);
      this.tone(t + at, out, 'sawtooth', f * 3, f * 2.8, 0.05, true);
    }
  }

  /** Something is being hit out of sight: a knock on a pipe, twice, rising. The makers' warning falls. */
  alarm(t, s) {
    for (const [at, f] of [[0, 494], [0.13, 659], [0.34, 494], [0.47, 659]]) {
      const out = this.voice(t + at, s, 0.27, 0.004, 0.2);
      if (!out) return;
      this.tone(t + at, out, 'triangle', f, f * 0.99, 0.16);
      this.tone(t + at, out, 'square', f * 2, f * 1.98, 0.04, true);
    }
  }

  /** The Prime is being hit: the same knock, lower, harder and three times over. */
  mayday(t, s) {
    for (let k = 0; k < 3; k++) {
      for (const [at, f] of [[0, 330], [0.15, 494]]) {
        const when = t + k * 0.4 + at, out = this.voice(when, s, 0.36, 0.004, 0.24);
        if (!out) return;
        this.tone(when, out, 'triangle', f, f * 0.98, 0.2);
        this.tone(when, out, 'sawtooth', f / 2, f * 0.49, 0.18);
        this.tone(when, out, 'square', f * 2, f * 1.96, 0.05, true);
      }
    }
  }

  /** A Rift vent taken: a fifth, opening upwards, with a shimmer on it. */
  claimed(t, s) {
    this.sting(t, s, [[0, 294, 0.5, 'triangle'], [0.12, 440, 0.6, 'triangle'], [0.24, 660, 1.1, 'sine']], 0.22, 2.01);
  }

  /** One gone to the other side: the same, closing. */
  bereft(t, s) {
    this.sting(t, s, [[0, 440, 0.4, 'triangle'], [0.14, 311, 0.9, 'triangle']], 0.18, 0.5);
  }

  // How a game ends, in the building chord's key (D). Slow notes, each with an octave under or over it.

  /** Notes as [when, frequency, how long, wave], each with a partner at `ratio` times the pitch. */
  sting(t, s, notes, peak, ratio) {
    for (const [at, f, len, wave] of notes) {
      const out = this.voice(t + at, s, peak, 0.02, len);
      if (!out) return;
      this.tone(t + at, out, wave, f, f, len * 0.95);
      this.tone(t + at, out, 'sine', f * ratio, f * ratio, len * 0.7, true);
    }
  }

  /** Won: up the chord, and it stays up, over a drum. */
  victory(t, s) {
    this.thump(t, { ...s, loud: 0.5 });
    this.thump(t + 0.54, { ...s, loud: 0.7 });
    this.sting(t, s, [[0, 294, 0.5, 'triangle'], [0.18, 370, 0.5, 'triangle'], [0.36, 440, 0.5, 'triangle'],
      [0.54, 587, 2.2, 'triangle'], [0.54, 370, 2.2, 'triangle'], [0.54, 220, 2.2, 'triangle']], 0.3, 2);
  }

  /** Lost: down, in the minor, and the last note sinks into the ground. */
  defeat(t, s) {
    this.sting(t, s, [[0, 294, 0.7, 'triangle'], [0.34, 262, 0.7, 'triangle'], [0.68, 220, 0.7, 'triangle'],
      [1.02, 147, 2.4, 'triangle'], [1.02, 175, 2, 'triangle']], 0.3, 0.5);
    this.mortar(t + 1.02, { ...s, loud: 0.5 });
  }

  /** Neither: two open notes that don't settle. */
  standoff(t, s) {
    this.sting(t, s, [[0, 220, 1, 'triangle'], [0, 330, 1, 'triangle'], [0.5, 196, 2, 'triangle'], [0.5, 294, 2, 'triangle']], 0.28, 2);
  }

  /** Repairing: a moment's crackle from the torch. */
  weld(t, s) {
    const out = this.voice(t, s, 0.24, 0.01, 0.16);
    if (!out) return;
    this.hush(t, out, 'bandpass', 4200 + 900 * Math.random(), 3000, 3.5, 0.16, 1.3, true);
  }

  /** Good as new: two soft notes, a fifth apart. */
  mend(t, s) {
    const out = this.voice(t, s, 0.17, 0.01, 0.34);
    if (!out) return;
    this.tone(t, out, 'sine', 440, 440, 0.12);
    this.tone(t + 0.1, out, 'sine', 659, 659, 0.22, true);
  }

  /** Reclaiming: a mouthful of scrap going down a chute. */
  gnash(t, s) {
    const out = this.voice(t, s, 0.2, 0.012, 0.2);
    if (!out) return;
    const f = 620 + 260 * Math.random();
    this.hush(t, out, 'bandpass', f, f * 2.1, 2.6, 0.2, 1.4);
    this.tone(t, out, 'triangle', 96 + 24 * Math.random(), 150, 0.14, true);
  }

  /** Salvaging: a wrench on a stiff bolt, two clicks and a creak. */
  ratchet(t, s) {
    const out = this.voice(t, s, 0.17, 0.002, 0.18);
    if (!out) return;
    for (const at of [0, 0.055]) this.tone(t + at, out, 'square', 1240 + 200 * Math.random(), 700, 0.018);
    this.hush(t + 0.08, out, 'bandpass', 1500, 2100, 7, 0.09, 1.1, true);
  }

  /** The last of a wreck gone: a small hollow gulp. */
  emptied(t, s) {
    const out = this.voice(t, s, 0.24, 0.006, 0.22);
    if (!out) return;
    this.tone(t, out, 'sine', 300, 110, 0.12);
    this.tone(t + 0.09, out, 'triangle', 440, 415, 0.11, true);
  }

  /** A better gun: a bolt run home, then two notes ringing up a fourth. */
  marked(t, s) {
    const out = this.voice(t, s, 0.24, 0.003, 0.5);
    if (!out) return;
    this.hush(t, out, 'bandpass', 2600, 900, 2, 0.06, 0.8);
    this.tone(t + 0.05, out, 'triangle', 440, 440, 0.12);
    this.tone(t + 0.15, out, 'triangle', 587, 587, 0.32);
    this.tone(t + 0.15, out, 'sine', 1174, 1174, 0.2, true);
  }

  /** Taken apart: three bolts undone, each lower, then a sheet of metal let down. */
  strip(t, s) {
    [880, 660, 494].forEach((f, k) => {
      const out = this.voice(t + k * 0.075, s, 0.2, 0.002, 0.08);
      if (out) this.tone(t + k * 0.075, out, 'square', f, f * 0.8, 0.05, true);
    });
    const out = this.voice(t + 0.24, s, 0.32 + 0.2 * s.size, 0.012, 0.6);
    if (!out) return;
    this.tone(t + 0.24, out, 'triangle', 220, 150, 0.3);
    this.hush(t + 0.24, out, 'bandpass', 1900, 420, 0.9, 0.6, 0.8, true);
  }

  /** Work starts on a building: a girder dropped on concrete. */
  clank(t, s) {
    const out = this.voice(t, s, 0.34, 0.002, 0.3);
    if (!out) return;
    this.tone(t, out, 'triangle', 587, 560, 0.24);
    this.tone(t, out, 'sine', 176, 70, 0.14);
    this.hush(t, out, 'bandpass', 2300, 700, 1.6, 0.3, 0.7, true);
  }

  /** A building is finished: three notes up. */
  done(t, s) {
    [294, 440, 587].forEach((f, k) => {
      const at = t + k * 0.085, out = this.voice(at, s, 0.24, 0.008, k === 2 ? 0.55 : 0.22);
      if (!out) return;
      this.tone(at, out, 'triangle', f, f, k === 2 ? 0.52 : 0.2);
      this.tone(at, out, 'sine', f * 2, f * 2, 0.14, true);
    });
  }

  /** A bot walks out: two quick notes and a servo's chirp. */
  ready(t, s) {
    const out = this.voice(t, s, 0.22, 0.005, 0.26);
    if (!out) return;
    this.tone(t, out, 'triangle', 587, 587, 0.07);
    this.tone(t + 0.08, out, 'triangle', 740, 740, 0.15);
    this.hush(t + 0.08, out, 'bandpass', 1500, 3200, 4, 0.12, 0.35, true);
  }

  /** A building comes down: a crack, then a long slide of rubble. */
  crumble(t, s) {
    const len = 0.8 + 0.9 * s.size;
    const out = this.voice(t, s, 0.55 + 0.35 * s.size, 0.006, len);
    if (!out) return;
    this.tone(t, out, 'sine', 92, 30, 0.4);
    this.tone(t + 0.16, out, 'triangle', 70, 26, 0.5);
    this.hush(t, out, 'bandpass', 1300, 140, 0.5, len, 1.5, true);
  }

  /** One full of Power goes up: a hard flat bang, and a sizzle running down. */
  burst(t, s) {
    const out = this.voice(t, s, 0.95, 0.004, 1.5);
    if (!out) return;
    this.tone(t, out, 'sine', 118, 26, 0.7);
    this.tone(t, out, 'sawtooth', 880, 55, 0.24);
    this.hush(t, out, 'lowpass', 3600, 70, 0.4, 1.5, 1.1, true);
  }

  // --- the rotary whine: loops that follow the loudest few spinning guns ---

  makeWhine() {
    const ctx = this.ctx;
    const g = ctx.createGain(), pan = ctx.createStereoPanner(), tone = ctx.createBiquadFilter();
    g.gain.value = 0;
    tone.type = 'bandpass';
    tone.Q.value = 2.2;
    const a = ctx.createOscillator(), b = ctx.createOscillator(), mix = ctx.createGain();
    a.type = 'sawtooth';
    b.type = 'triangle';
    mix.gain.value = 0.6;
    a.connect(tone);
    b.connect(mix).connect(tone);
    tone.connect(g).connect(pan).connect(this.master);
    a.start();
    b.start();
    return { id: 0, g, pan, tone, a, b };
  }

  /** Once a frame: tune the loops to whatever is spinning near the view. */
  whine(world, cam) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime, spinning = [];
    if (!this.muted && world) {
      const listen = (u) => {
        if (!(u.spin >= 0.03)) return; // most buildings have none at all
        const p = this.place(cam, u.x, u.y);
        const loud = p.gain * u.spin;
        if (loud >= QUIET) spinning.push({ u, p, loud: loud * (this.whines.some((w) => w.id === u.id) ? 1.3 : 1) });
      };
      world.entities.forEach(listen);
      world.buildings.forEach(listen);
      spinning.sort((a, b) => b.loud - a.loud || a.u.id - b.u.id);
      spinning.length = Math.min(spinning.length, WHINES);
    }
    for (const w of this.whines) if (!spinning.some((s) => s.u.id === w.id)) w.id = 0;
    for (const s of spinning) {
      const w = this.whines.find((x) => x.id === s.u.id) ?? this.whines.find((x) => x.id === 0);
      if (!w) continue;
      const fresh = w.id !== s.u.id;
      w.id = s.u.id;
      // Bigger guns turn lower. Pitch climbs with the spin.
      const base = { chatter: 128, riveter: 88, drumroll: 46, spinnerPost: 74, millstone: 62, turnstile: 55, downpour: 34, skywheel: 25 }[s.u.type] ?? 90;
      const f = base * (0.55 + 2.1 * s.u.spin);
      const lag = fresh ? 0.001 : 0.05;
      w.a.frequency.setTargetAtTime(f, now, lag);
      w.b.frequency.setTargetAtTime(f * 3.02, now, lag);
      w.tone.frequency.setTargetAtTime(f * 3.4, now, lag);
      w.pan.pan.setTargetAtTime(s.p.pan, now, 0.05);
      w.g.gain.setTargetAtTime(0.13 * s.p.gain * (0.25 + 0.75 * s.u.spin), now, 0.06);
    }
    for (const w of this.whines) if (!w.id) w.g.gain.setTargetAtTime(0, now, 0.08);
  }

  /** Quiet the loops, for a new game or a frozen one. */
  hold() {
    if (!this.ctx) return;
    for (const w of this.whines) {
      w.id = 0;
      w.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }
}
