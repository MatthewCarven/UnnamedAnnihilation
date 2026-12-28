// Breeding opponents: thousands of games between children of one stock, and the stock moves towards those that win. Never uploaded.
//
//   node tools/breed.mjs run --out breeding/a.jsonl --games 3000     breed until the file holds so many games. Stop it whenever you like (Ctrl+C,
//                                                                    a reboot): the same line goes on where it was
//     --jobs 9          workers. All of it runs at low priority
//     --sizes small,small,medium      which maps, in turn                  --minutes 35     when a game is called off, and judged by what each side has
//     --from breeding/old.jsonl       a new file, beginning with the middle of an old one's stock (or a set of numbers, see `numbers`)
//   node tools/breed.mjs read --out breeding/a.jsonl                 what wins: every number, opening and habit, what the winners make, and how far it has got
//   node tools/breed.mjs numbers --out breeding/a.jsonl              the middle of the stock, as JSON: levels.js's own numbers, and a temperament
//   node tools/breed.mjs test --who a.json --foe hard --seeds 9001-9060 --sizes small,medium --out breeding/tests.jsonl
//                                                                    one set of numbers against another (a file, a level, or a level with changes as in
//                                                                    match.mjs) on seeds of its own, each seed twice, once from either side: some maps
//                                                                    are better for one side, whoever plays it. It goes on where it was, too
//
// How it breeds. The stock is a middle (a value for each of GENES) and a pool of openings. A child takes every value from
// somewhere round the middle, all of them at once, and an opening from the pool. Two children play. From who won, and in what they
// differed, a logistic regression over the last few thousand games works out what each number is worth, all of them out of the same
// games; every STEP_EVERY games the middle goes a small step that way. The worst opening is dropped now and then for a changed copy
// of a good one. One game in ten is the middle itself against Hard, to see how far it has got, and another a child against Hard, so
// that it doesn't only learn to beat its own kind.
//
// Seeds up to 999,999 are for tuning by hand and for tests; the breeding has its own from a million on.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { TICK_RATE } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { Rng, hash2i, hashString } from '../game/src/sim/rng.js';
import { Opponent } from '../game/src/ai/opponent.js';
import { SKILL, TEMPERS } from '../game/src/ai/levels.js';
import { arenaFor, clock, median } from './match.mjs';

const MINUTE = 60 * TICK_RATE;
const s = (n) => n * TICK_RATE;

// --- What can be bred. ---

/** One number: how far a child is usually off the middle (`step`: added, or with `log` in doublings), and how far it may go. It begins at Hard's. */
const gene = (key, step, min, max, more = {}) => ({ key, step, min, max, at: SKILL.hard[key], ...more });
const log = { log: true }, whole = { whole: true }, STEADY = TEMPERS[0];
export const GENES = [
  gene('look', 0.4, 8, 40, { ...log, ...whole }), gene('hands', 0.8, 1, 4, whole), gene('queue', 0.6, 1, 4, whole),
  gene('builders', 2, 2, 16, whole), gene('yards', 2, 2, 14, whole), gene('claim', 0.07, 0.4, 0.9), gene('guns', 1.2, 0, 10),
  gene('crew', 0.35, 3, 25, log), gene('spend', 0.15, 0.3, 1.8), gene('spark', 0.1, 0.8, 1.7),
  gene('tech', 5, 6, 70), gene('techAt', 0.5, s(60), s(1200), { ...log, ...whole }), gene('lead', 0.3, 0, 3), gene('masters', 0.8, 1, 5, whole), gene('heavy', 0.6, 0, 4, whole), gene('siege', 0.8, 0, 4, whole),
  gene('lean', 0.35, 0, 2.5), gene('first', s(60), s(120), s(720), whole), gene('rest', s(12), 0, s(90), whole),
  gene('force', 0.4, 100, 2000, log), gene('swell', 0.15, 1, 2.2), gene('odds', 0.25, 0.4, 3), gene('patience', 0.5, s(30), s(900), { ...log, ...whole }),
  gene('settle', 0.15, 0, 1), gene('wary', 0.25, 0, 2), gene('nerve', 0.2, 0, 2.2), gene('prongs', 0.7, 1, 4, whole), gene('raids', 0.7, 0, 3, whole), gene('guard', 0.08, 0, 0.6),
  gene('scouts', 0.7, 0, 3, whole), gene('radars', 0.7, 0, 2, whole), gene('jammers', 0.6, 0, 1, whole), gene('murks', 0.7, 0, 3, whole),
  gene('vents', 0.6, 0, 3, whole), gene('ventsAt', 0.5, s(60), s(900), { ...log, ...whole }), gene('squad', 0.4, 80, 900, log),
  gene('giants', 0.6, 0, 3, whole), gene('giantFrom', 10, 10, 100), gene('synths', 0.9, 0, 4, whole), gene('jars', 0.8, 0, 3, whole), gene('parasols', 0.8, 0, 3, whole),
  gene('shy', 35, 0, 320), gene('surge', 0.5, 20, 400, log),
  { key: 'raiders', at: 3, step: 1.8, min: 0, max: 14, whole: true, temper: true }, { key: 'wheels', at: 0.5, step: 0.2, min: 0, max: 1, temper: true },
  ...Object.keys(STEADY.taste).map((key) => ({ key, at: STEADY.taste[key], step: 0.5, min: 0.03, max: 6, log: true, taste: true })),
];
const N = GENES.length;

const LETTERS = { E: 'extractor', S: 'solar', B: 'botYard', M: 'motorYard' };
const spell = (opening) => opening.map((type) => Object.keys(LETTERS).find((k) => LETTERS[k] === type)).join('');
const unspell = (word) => [...word].map((k) => LETTERS[k]);
const FINISHES = ['giants sunfalls guns', 'giants guns sunfalls', 'sunfalls giants guns', 'sunfalls guns giants', 'guns giants sunfalls', 'guns sunfalls giants'];
/** What isn't a number: one of a list. `opening` has a pool of its own, which changes. */
const KINDS = ['opening', 'finish', 'posts'];

const HALF_LIFE = 1600;     // games after which one counts for half as much
const STEP_EVERY = 100;     // games between two steps of the middle
const STEP = 0.8;           // how long one is altogether, in steps of the genes
const PRIOR = 0.12, PRIOR_KIND = 0.3; // what a gene's step, or an opening, is likely to be worth, in logits: what little is known shrinks to 0
const POOL = 8;             // openings
const RENEW_EVERY = 400;    // games between two new openings
const TRIED = 40;           // no opening is dropped before so many games
const KEEN = 0.2;           // how much more often a better opening is taken: smaller is keener
const FLOOR = 0.04;         // but none less often than this
const DECIDED = 65;         // whoever has this much of a hundred of all there is, in Alloy, has won: true in all of 213 games. Not in `test`, where they're played out

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** A gene's value so many steps from where it began, and back. */
const valueOf = (g, z) => {
  const v = clamp(g.log ? g.at * 2 ** (z * g.step) : g.at + z * g.step, g.min, g.max);
  return g.whole ? Math.round(v) : v;
};
const stepsTo = (g, v) => (g.log ? Math.log2(v / g.at) / g.step : (v - g.at) / g.step);
/** No further than the gene goes: beyond that nothing changes any more, and it would only confuse the sums. */
const within = (g, z) => clamp(z, stepsTo(g, g.min), stepsTo(g, g.max));

/** What an opponent needs of a child { z, opening, finish, posts }: levels.js's numbers, and a temperament. */
export function numbersOf({ z, opening, finish, posts }) {
  const out = { counts: 1, posts: posts === 'yes', temper: { key: 'bred', haste: 1, guns: 1, finish: finish.split(' '), opening: unspell(opening), taste: {} } };
  GENES.forEach((g, i) => {
    const v = valueOf(g, z[i]), neat = g.whole ? v : Number(v.toPrecision(3));
    if (g.taste) out.temper.taste[g.key] = neat;
    else if (g.temper) out.temper[g.key] = neat;
    else out[g.key] = neat;
  });
  return out;
}

// --- One game, in a worker. ---

/** Who plays: null for Hard as it is, 'normal', 'hard:heavy=2', or numbers as from `numbersOf`. */
function opponent(world, team, who) {
  if (!who) return new Opponent(world, team, 'hard');
  if (typeof who === 'object') return new Opponent(world, team, who.level ?? 'hard', who.level ? null : who);
  const [level, more = ''] = who.split(':');
  return new Opponent(world, team, level, Object.fromEntries(more.split(',').filter(Boolean).map((t) => t.split('=')).map(([k, v]) => [k, Number(v)])));
}

const costOf = (o) => (UNIT_DEFS[o.type] ?? BUILDING_DEFS[o.type]).cost.alloy;

function play({ seed, size, who, minutes, call = false }) {
  const w = arenaFor({ seed, size }), foes = who.map((n, team) => opponent(w, team, n)), known = new Set(), shares = [];
  const made = [{}, {}], early = [{}, {}], when = [{}, {}];
  const has = () => {
    const sum = [0, 0];
    for (const u of w.entities) sum[u.team] += costOf(u) * (0.3 + (0.7 * u.hp) / UNIT_DEFS[u.type].hp);
    for (const b of w.buildings) sum[b.team] += costOf(b) * b.built;
    return sum;
  };
  let lost = -1; // the side that is as good as beaten
  while (!w.over && lost < 0 && w.tick < minutes * MINUTE) {
    for (const f of foes) f.think();
    w.step();
    if (w.tick % TICK_RATE) continue;
    for (const o of [...w.entities, ...w.buildings]) {
      if (known.has(o.id) || (o.kind === 'building' && o.built < 1)) continue;
      known.add(o.id);
      made[o.team][o.type] = (made[o.team][o.type] ?? 0) + 1;
      if (w.tick < 10 * MINUTE) early[o.team][o.type] = (early[o.team][o.type] ?? 0) + 1;
      when[o.team][o.type] ??= w.tick;
    }
    if (w.tick % MINUTE === 0) {
      const [a, b] = has();
      const share = Math.round((100 * a) / Math.max(1, a + b));
      shares.push(share);
      if (call && Math.max(share, 100 - share) >= DECIDED) lost = share < 50 ? 0 : 1;
    }
  }
  const [a, b] = has();
  return { y: w.over ? (w.over.winner < 0 ? 0.5 : w.over.winner === 0 ? 1 : 0) : lost >= 0 ? lost : Number((a / Math.max(1, a + b)).toFixed(2)), over: !!w.over || lost >= 0, tick: w.tick, shares, made, early, first: when };
}

if (!isMainThread) parentPort.on('message', ({ job, tag }) => parentPort.postMessage({ tag, result: play(job) }));

/** Keep `jobs` workers busy. `next()` gives { job, tag } or null when there's no more; `done(tag, result)` for each. */
function keepBusy(jobs, next, done) {
  return new Promise((resolve, reject) => {
    let busy = 0;
    for (let n = 0; n < jobs; n++) {
      const worker = new Worker(fileURLToPath(import.meta.url));
      const feed = () => {
        const more = next();
        if (more) worker.postMessage(more);
        else {
          worker.terminate();
          if (--busy === 0) resolve();
        }
      };
      busy++;
      worker.on('message', ({ tag, result }) => {
        done(tag, result);
        feed();
      });
      worker.on('error', reject);
      feed();
    }
  });
}

// --- The file: a line for how it began, one for each game, and one for the stock whenever it changes. ---

const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
  try {
    return [JSON.parse(line)];
  } catch {
    return []; // cut off in the middle
  }
}) : []);

function appender(file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  if (fs.existsSync(file) && fs.statSync(file).size && !fs.readFileSync(file, 'utf8').endsWith('\n')) fs.appendFileSync(file, '\n');
  return (line) => fs.appendFileSync(file, `${JSON.stringify(line)}\n`);
}

/** The game itself and what's bred, in one number: games by other rules don't belong in the same file. */
function rulesHash() {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'game', 'src');
  return hashString(['sim', 'ai'].flatMap((d) => fs.readdirSync(path.join(src, d)).sort().map((f) => fs.readFileSync(path.join(src, d, f), 'utf8').replace(/\r/g, ''))).join('') + JSON.stringify(GENES));
}

// --- What the games say. ---

/** Solve A x = b for a symmetric A, and the diagonal of its inverse. */
function solve(A, b) {
  const n = b.length, L = A.map((row) => [...row]);
  for (let j = 0; j < n; j++) {
    for (let k = 0; k < j; k++) for (let i = j; i < n; i++) L[i][j] -= L[i][k] * L[j][k];
    const d = Math.sqrt(L[j][j]);
    for (let i = j; i < n; i++) L[i][j] /= d;
  }
  const down = (v) => {
    const x = [...v];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < i; k++) x[i] -= L[i][k] * x[k];
      x[i] /= L[i][i];
    }
    return x;
  };
  const x = down(b);
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= L[k][i] * x[k];
    x[i] /= L[i][i];
  }
  const inverse = b.map((_, i) => {
    const e = down(b.map((__, k) => (k === i ? 1 : 0)));
    return e.reduce((sum, v) => sum + v * v, 0);
  });
  return { x, inverse };
}

/**
 * What everything is worth, in logits (0.1 is about 2.5 games in a hundred between two alike), out of these games: a logistic regression on
 * what the two sides differ in. `half`: games after which one counts for half. Sides that aren't children (Hard) have a column of their own.
 */
export function fit(games, { half = Infinity, squares = false } = {}) {
  const list = games.filter((g) => g.kind !== 'middle'), names = GENES.map((g) => g.key), prior = GENES.map(() => PRIOR);
  if (squares) for (const g of GENES) { names.push(`${g.key} squared`); prior.push(PRIOR / 2); }
  const at = new Map(), column = (name, sd) => {
    if (!at.has(name)) {
      at.set(name, names.length);
      names.push(name);
      prior.push(sd);
    }
    return at.get(name);
  };
  column('side A', 0.3);
  column('hard', 3);
  const rows = list.map((g) => {
    const x = new Map(), put = (k, v) => x.set(k, (x.get(k) ?? 0) + v);
    g.kids.forEach((kid, side) => {
      const sign = side ? -1 : 1;
      if (!kid) {
        put(column('hard'), sign);
        return;
      }
      kid.z.forEach((z, i) => {
        put(i, sign * z);
        if (squares) put(N + i, (sign * z * z) / 2);
      });
      for (const kind of KINDS) put(column(`${kind} ${kid[kind]}`, PRIOR_KIND), sign);
    });
    put(column('side A'), 1);
    return x;
  });
  const n = names.length, last = list.at(-1)?.k ?? 0, weight = list.map((g) => 0.5 ** ((last - g.k) / half));
  const X = rows.map((x) => { const r = new Float64Array(n); for (const [k, v] of x) r[k] = v; return r; });
  let w = new Array(n).fill(0), inverse = w;
  for (let round = 0; round < 8; round++) {
    const H = Array.from({ length: n }, (_, i) => { const r = new Float64Array(n); r[i] = 1 / (prior[i] * prior[i]); return r; }), G = w.map((v, i) => -v / (prior[i] * prior[i]));
    X.forEach((x, j) => {
      let eta = 0;
      for (let i = 0; i < n; i++) eta += x[i] * w[i];
      const p = 1 / (1 + Math.exp(-eta)), much = weight[j] * p * (1 - p), off = weight[j] * (list[j].y - p);
      for (let i = 0; i < n; i++) {
        if (!x[i]) continue;
        G[i] += x[i] * off;
        const v = x[i] * much, row = H[i];
        for (let k = 0; k <= i; k++) row[k] += v * x[k];
      }
    });
    for (let i = 0; i < n; i++) for (let k = 0; k < i; k++) H[k][i] = H[i][k];
    const { x: by, inverse: inv } = solve(H, G);
    inverse = inv;
    w = w.map((v, i) => v + by[i]);
    if (Math.max(...by.map(Math.abs)) < 1e-4) break;
  }
  return { names, worth: Object.fromEntries(names.map((name, i) => [name, w[i]])), give: Object.fromEntries(names.map((name, i) => [name, Math.sqrt(inverse[i])])), w };
}

// --- The stock. ---

const gauss = (rng) => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());

function mutateOpening(word, rng) {
  for (;;) {
    const l = [...word], i = rng.int(0, l.length - 1), any = () => rng.pick(['E', 'E', 'S', 'S', 'B', 'M']);
    const way = rng.int(0, 3);
    if (way === 0 && i) [l[i - 1], l[i]] = [l[i], l[i - 1]];
    else if (way === 1) l.splice(i, 0, any());
    else if (way === 2) l.splice(i, 1);
    else l[i] = any();
    const out = l.join('');
    if (out !== word && /[BM]/.test(out) && out.length >= 5 && out.length <= 13) return out;
  }
}

function firstStock(from) {
  const openings = TEMPERS.map((t) => spell(t.opening)), rng = new Rng(5);
  let m = new Array(N).fill(0), finish = Object.fromEntries(FINISHES.map((f) => [f, 0])), posts = { yes: 0, no: 0 };
  if (from) {
    const lines = from.endsWith('.jsonl') ? readLines(from) : [], stock = lines.filter((l) => l.is === 'stock').at(-1), genes = lines[0]?.genes ?? [];
    const numbers = stock ? null : JSON.parse(fs.readFileSync(from, 'utf8'));
    m = GENES.map((g) => {
      const old = genes.findIndex((o) => o.key === g.key), v = stock ? (old < 0 ? g.at : valueOf({ ...genes[old], whole: false }, stock.m[old])) : (g.taste ? numbers.temper.taste : g.temper ? numbers.temper : numbers)[g.key];
      return within(g, stepsTo(g, Math.max(v, g.log ? g.min : -Infinity)));
    });
    if (stock) return { m, openings: stock.openings, finish: stock.finish, posts: stock.posts };
    openings.unshift(spell(numbers.temper.opening));
  }
  while (openings.length < POOL) {
    const o = mutateOpening(rng.pick(openings), rng);
    if (!openings.includes(o)) openings.push(o);
  }
  return { m, openings: Object.fromEntries(openings.map((o) => [o, 0])), finish, posts };
}

/** One of a list, the better ones more often. */
function draw(worths, rng) {
  const keys = Object.keys(worths), top = Math.max(...Object.values(worths)), much = keys.map((k) => FLOOR + Math.exp((worths[k] - top) / KEEN));
  let at = rng.next() * much.reduce((a, b) => a + b, 0);
  return keys.find((_, i) => (at -= much[i]) < 0) ?? keys[0];
}

const best = (worths) => Object.keys(worths).reduce((a, b) => (worths[b] > worths[a] ? b : a));
export const middle = (stock) => ({ z: stock.m, opening: best(stock.openings), finish: best(stock.finish), posts: best(stock.posts) });

const child = (stock, rng) => ({
  z: stock.m.map((v, i) => Number(within(GENES[i], v + gauss(rng)).toFixed(2))),
  opening: draw(stock.openings, rng), finish: draw(stock.finish, rng), posts: draw(stock.posts, rng),
});

/** What the games so far make of the stock. */
function improve(stock, games) {
  const { worth } = fit(games, { half: HALF_LIFE }), pull = GENES.map((g) => worth[g.key]), size = Math.sqrt(pull.reduce((a, v) => a + v * v, 0)) || 1;
  const m = stock.m.map((v, i) => Number(within(GENES[i], v + (STEP * pull[i]) / size).toFixed(3))), kinds = {};
  for (const [kind, of] of [['opening', stock.openings], ['finish', stock.finish], ['posts', stock.posts]]) kinds[kind] = Object.fromEntries(Object.keys(of).map((k) => [k, Number((worth[`${kind} ${k}`] ?? 0).toFixed(3))]));
  let { opening } = kinds;
  if (games.length % RENEW_EVERY === 0) {
    const rng = new Rng(games.length), tried = (o) => games.filter((g) => g.kids.some((kid) => kid?.opening === o)).length;
    const worst = Object.keys(opening).filter((o) => tried(o) >= TRIED).sort((a, b) => opening[a] - opening[b])[0], good = Object.keys(opening).sort((a, b) => opening[b] - opening[a]).slice(0, 3);
    if (worst && !good.includes(worst)) {
      let fresh = '', parent = '';
      do fresh = mutateOpening(parent = rng.pick(good), rng); while (opening[fresh] !== undefined || games.some((g) => g.kids.some((kid) => kid?.opening === fresh)));
      const { [worst]: _, ...rest } = opening;
      opening = { ...rest, [fresh]: opening[parent] };
    }
  }
  return { m, openings: opening, finish: kinds.finish, posts: kinds.posts };
}

async function run({ out, games: most, jobs, sizes, minutes, from }) {
  const lines = readLines(out), rules = rulesHash(), write = appender(out);
  if (!lines.length) {
    const began = { is: 'began', rules, genes: GENES, from: from ? path.basename(from) : null }, stock = { is: 'stock', after: 0, ...firstStock(from) };
    for (const line of [began, stock]) {
      write(line);
      lines.push(line);
    }
  } else if (lines[0].rules !== rules) throw new Error(`${out} was begun with another version of the game, or other genes. Begin a new file: --from ${out}`);
  const games = lines.filter((l) => l.is === 'game');
  let stock = lines.filter((l) => l.is === 'stock').at(-1), k = games.reduce((a, g) => Math.max(a, g.k), -1) + 1, played = games.length;
  const began = performance.now(), before = played;
  console.log(`${out}: ${played} games so far, going on to ${most} with ${jobs} workers`);
  let given = played;
  await keepBusy(jobs, () => {
    if (given >= most) return null;
    given++;
    const seed = 1000000 + k, rng = new Rng(hash2i(k, 77, 4242)), kind = ['middle', 'hard'][k % 10] ?? 'kids', flip = rng.next() < 0.5;
    const one = kind === 'middle' ? middle(stock) : child(stock, rng), other = kind === 'kids' ? child(stock, rng) : null, kids = flip ? [other, one] : [one, other];
    const size = sizes[k % sizes.length];
    return { tag: { k: k++, seed, size, kind, kids }, job: { seed, size, minutes, call: true, who: kids.map((kid) => kid && numbersOf(kid)) } };
  }, (tag, result) => {
    const line = { is: 'game', ...tag, ...result };
    write(line);
    games.push(line);
    played++;
    if (played % STEP_EVERY) return;
    stock = { is: 'stock', after: played, ...improve(stock, games) };
    write(stock);
    const lately = games.slice(-500).filter((g) => g.kind === 'middle'), hours = (performance.now() - began) / 3.6e6;
    console.log(`${played} games, ${((played - before) / hours).toFixed(0)} an hour; the middle of the stock won ${lately.reduce((a, g) => a + (g.kids[0] ? g.y : 1 - g.y), 0).toFixed(1)} of its last ${lately.length} against Hard`);
  });
  console.log(`finished: ${played} games in ${out}`);
}

// --- Reading it. ---

const pad = (v, n) => String(v).padStart(n);
const tell = (g, v) => (['techAt', 'first', 'rest', 'patience', 'ventsAt'].includes(g.key) ? `${Math.round(v / TICK_RATE)} s` : g.whole ? Math.round(v) : Number(v.toPrecision(3)));
const percent = (logit) => 100 * (1 / (1 + Math.exp(-logit)) - 0.5);

function read({ out, last }) {
  const lines = readLines(out), all = lines.filter((l) => l.is === 'game'), stock = lines.filter((l) => l.is === 'stock').at(-1), games = last ? all.slice(-last) : all;
  const { worth, give } = fit(games, { half: last ? Infinity : HALF_LIFE });
  console.log(`${all.length} games, ${all.filter((g) => !g.over).length} called off, median length ${clock(median(all.map((g) => g.tick)))}`);
  console.log('\nHow far it has got: the middle of the stock, and its children, against Hard as it is');
  for (let i = 0; i < all.length; i += 500) {
    const part = all.slice(i, i + 500), of = (kind) => part.filter((g) => g.kind === kind), won = (l) => l.reduce((a, g) => a + (g.kids[0] ? g.y : 1 - g.y), 0);
    console.log(`  games ${pad(i + 1, 5)} to ${pad(i + part.length, 5)}: the middle ${won(of('middle')).toFixed(1)} of ${of('middle').length}, children ${won(of('hard')).toFixed(1)} of ${of('hard').length}`);
  }
  console.log('\nNumbers: Hard\'s, the stock\'s now, and what one step more is worth in games of a hundred (+- one standard error)');
  const sure = (g) => Math.abs(worth[g.key]) / give[g.key];
  for (const g of [...GENES].sort((a, b) => sure(b) - sure(a))) {
    const i = GENES.indexOf(g);
    console.log(`  ${g.key.padEnd(12)} ${pad(tell(g, valueOf(g, 0)), 7)} -> ${pad(tell(g, valueOf(g, stock.m[i])), 7)}   ${pad((percent(worth[g.key]) > 0 ? '+' : '') + percent(worth[g.key]).toFixed(1), 5)} +- ${percent(give[g.key]).toFixed(1)}`);
  }
  for (const [kind, of] of [['opening', stock.openings], ['finish', stock.finish], ['posts', stock.posts]]) {
    console.log(`\n${kind}, in games of a hundred against the average`);
    const known = Object.keys(worth).filter((k) => k.startsWith(`${kind} `)).map((k) => k.slice(kind.length + 1));
    for (const k of known.sort((a, b) => worth[`${kind} ${b}`] - worth[`${kind} ${a}`])) console.log(`  ${k.padEnd(22)} ${pad(percent(worth[`${kind} ${k}`]).toFixed(1), 5)} +- ${percent(give[`${kind} ${k}`]).toFixed(1)}  in ${games.filter((g) => g.kids.some((kid) => kid?.[kind] === k)).length} games${of[k] === undefined ? ', dropped' : ''}`);
  }
  makes(games);
}

/** What those who win have made by minute ten, before it's decided, and in the end. */
function makes(games) {
  const price = (type) => (UNIT_DEFS[type] ?? BUILDING_DEFS[type]).cost.alloy, types = [...Object.keys(UNIT_DEFS), ...Object.keys(BUILDING_DEFS)].filter((t) => t !== 'prime' && t !== 'barricade');
  const ended = games.filter((g) => g.over && g.y !== 0.5 && g.tick > 11 * MINUTE);
  console.log(`\nWhat the winner and the loser of ${ended.length} games that lasted beyond minute 11 had made: how many each by minute 10; and which share of games had any at all`);
  for (const t of types) {
    const mean = (what, won) => ended.reduce((a, g) => a + (g[what][won ? (g.y ? 0 : 1) : g.y ? 1 : 0][t] ?? 0), 0) / ended.length, any = (won) => ended.filter((g) => g.made[won ? (g.y ? 0 : 1) : g.y ? 1 : 0][t]).length / ended.length;
    if (any(true) + any(false) < 0.01) continue;
    console.log(`  ${t.padEnd(14)} by minute 10: ${pad(mean('early', true).toFixed(2), 6)} and ${pad(mean('early', false).toFixed(2), 6)}   any: ${pad((100 * any(true)).toFixed(0), 3)}% and ${pad((100 * any(false)).toFixed(0), 3)}%   ${price(t)} Alloy`);
  }
}

// --- One set of numbers against another. ---

const load = (who) => (who.endsWith('.json') ? JSON.parse(fs.readFileSync(who, 'utf8')) : who.endsWith('.jsonl') ? numbersOf(middle(readLines(who).filter((l) => l.is === 'stock').at(-1))) : who);

async function test({ out, who, foe, seeds: [from, to], sizes, jobs, minutes, name }) {
  const a = load(who), b = load(foe), rules = rulesHash(), key = hashString(JSON.stringify([a, b, rules, minutes])), write = appender(out), games = [];
  const idOf = (l) => `${l.size} ${l.seed} ${l.side ?? 1 - (l.seed % 2)}`, done = new Map(readLines(out).filter((l) => l.key === key).map((l) => [idOf(l), l]));
  for (const size of sizes) for (let seed = from; seed <= to; seed++) for (const side of [0, 1]) if (!done.has(idOf({ size, seed, side }))) games.push({ size, seed, side });
  games.sort((p, q) => (p.size < q.size ? -1 : p.size > q.size ? 1 : p.seed - q.seed)); // the long ones first: medium, then small
  await keepBusy(Math.min(jobs, Math.max(1, games.length)), () => {
    const g = games.shift();
    return g ? { tag: g, job: { size: g.size, seed: g.seed, minutes, who: g.side ? [b, a] : [a, b] } } : null;
  }, (tag, result) => {
    const line = { is: 'test', key, name: name ?? path.basename(who), foe: path.basename(foe), ...tag, won: tag.side ? 1 - result.y : result.y, over: result.over, tick: result.tick };
    write(line);
    done.set(idOf(line), line);
  });
  const all = [...done.values()].filter((l) => sizes.includes(l.size) && l.seed >= from && l.seed <= to);
  const say = (list) => `${list.filter((l) => l.over).reduce((x, l) => x + l.won, 0)} of ${list.length}${list.some((l) => !l.over) ? ` (${list.filter((l) => !l.over).length} without an end)` : ''}, median length ${clock(median(list.map((l) => l.tick)))}`;
  for (const size of sizes) console.log(`${name ?? path.basename(who)} against ${path.basename(foe)}, ${size}, seeds ${from}-${to}: won ${say(all.filter((l) => l.size === size))}`);
  return all;
}

async function main(args) {
  const [what, ...rest] = args, flags = {};
  for (let i = 0; i < rest.length; i += 2) flags[rest[i].slice(2)] = rest[i + 1];
  const out = flags.out ?? 'breeding/stock.jsonl', jobs = Number(flags.jobs ?? 9), minutes = Number(flags.minutes ?? 35);
  if (what === 'run') await run({ out, games: Number(flags.games ?? 3000), jobs, sizes: (flags.sizes ?? 'small,small,medium').split(','), minutes, from: flags.from });
  else if (what === 'read') read({ out, last: Number(flags.last ?? 0) });
  else if (what === 'numbers') console.log(JSON.stringify(load(out), null, 1));
  else if (what === 'test') await test({ out: flags.out ?? 'breeding/tests.jsonl', who: flags.who, foe: flags.foe ?? 'hard', seeds: (flags.seeds ?? '9001-9060').split('-').map(Number), sizes: (flags.sizes ?? 'small,medium').split(','), jobs, minutes, name: flags.name });
  else throw new Error('run, read, numbers or test: see the top of tools/breed.mjs');
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  os.setPriority(0, os.constants.priority.PRIORITY_LOW);
  await main(process.argv.slice(2));
}
