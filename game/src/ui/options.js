// What a player can choose before a game, how those choices are written in the page's
// address, and what is remembered between visits. An address, and what's in storage, can
// hold anything at all: whatever isn't one of the choices falls back to the usual one.

import { LEVELS } from '../ai/opponent.js';
import { hashString } from '../sim/rng.js';

/** The game's name. This, and <title> in index.html, are the only places in the game it's written. */
export const TITLE = 'Heavy Rotation';

export const SIZES = [
  { key: 'small', name: 'Small', about: 'Close together: the fighting starts early' },
  { key: 'medium', name: 'Medium', about: 'Room to grow before you meet' },
  { key: 'large', name: 'Large', about: 'A long way to walk, and a lot to hold' },
];

export const FOES = [
  ...LEVELS,
  { key: 'none', name: 'Nobody', about: 'The other side just stands there. For trying things out: nobody wins' },
];

export const STARTS = [
  { key: 'prime', name: 'Prime only', about: 'One Prime each. Everything else you build' },
  { key: 'army', name: 'Army and base', about: 'A Prime, 17 units and a small base each: straight to the fighting' },
];

export const FOGS = [
  { key: 'on', name: 'On', about: 'You see what your own side sees, and so do they. Radar helps' },
  { key: 'off', name: 'Off', about: 'Everybody sees the whole map. Simpler, for a first game' },
];

const LISTS = { size: SIZES, foe: FOES, start: STARTS, fog: FOGS };
/** What you get if you don't choose: a first game should be one you can win. */
export const USUAL = Object.freeze({ size: 'medium', foe: 'easy', start: 'prime', fog: 'on' });

const KEY = 'ua-options';        // one thing in storage for all of this
const SEED_LENGTH = 40;          // the longest seed anybody can type

export const nameOf = (list, key) => list.find((o) => o.key === key)?.name ?? '';

/** The units the player gets on top of the rest, against that opponent. */
export const helpAgainst = (foe) => FOES.find((o) => o.key === foe)?.help ?? [];

/** The size, opponent, start and fog in `from`, each the usual one if it makes no sense. */
export function choices(from) {
  const out = {};
  for (const k in LISTS) {
    const want = String(from?.[k] ?? '').toLowerCase();
    out[k] = LISTS[k].some((o) => o.key === want) ? want : USUAL[k];
  }
  return out;
}

export const randomSeed = () => Math.floor(Math.random() * 1e9) + 1; // the player's side of things, not the sim

/** A typed seed as a number: digits are the number itself, anything else is hashed. Null if there's nothing there. */
export function parseSeed(typed) {
  const v = String(typed ?? '').trim().slice(0, SEED_LENGTH);
  if (!v) return null;
  return /^\d+$/.test(v) ? Number(v) >>> 0 : hashString(v);
}

/** The game an address asks for, { seed, size, foe, start, fog }, or null if it doesn't ask for one. */
export function readAddress(search) {
  const p = new URLSearchParams(search);
  if (!['seed', ...Object.keys(LISTS)].some((k) => p.has(k))) return null;
  return { seed: parseSeed(p.get('seed')) ?? randomSeed(), ...choices(Object.fromEntries(p)) };
}

export const addressOf = ({ seed, size, foe, start, fog }) => `?seed=${seed}&size=${size}&foe=${foe}&start=${start}&fog=${fog}`;

// --- between visits ---

let kept = null;

/** What was remembered: { size, foe, start, fog, seed (as typed, '' for a new one each time), tips }. Any of it may be missing, or rubbish. */
export function recall() {
  if (kept) return kept;
  kept = {};
  try {
    const was = JSON.parse(localStorage.getItem(KEY));
    if (was && typeof was === 'object' && !Array.isArray(was)) kept = was;
  } catch {
    // Storage is blocked, or what's in it isn't ours: start afresh.
  }
  return kept;
}

/** Remember these as well. Where storage is blocked it lasts until the page is closed. */
export function remember(more) {
  Object.assign(recall(), more);
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Not remembered, then.
  }
}
