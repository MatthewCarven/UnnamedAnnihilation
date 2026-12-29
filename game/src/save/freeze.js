// A game as bytes, and the game out of them again: the world, the opponent, and all that hangs on
// them. What comes back plays on exactly as the first would have, tick for tick.
//
// `freeze` walks from object to object and writes each down once, so whatever is held in two places
// still is afterwards. Constants and classes go by their names (known.js). It throws at anything it
// couldn't bring back (a function, a class it doesn't know, two arrays on one buffer): better no save
// than one that goes wrong ten minutes later.
//
// The bytes: MAGIC, the length of the header, the header (JSON), and then the typed arrays one after
// another, each at a multiple of 8.

import { CLASSES, CONSTANTS, NAMES, PATHS } from './known.js';

const MAGIC = 0x31475248;    // "HRG1", back to front as numbers are
const START = 8;             // where the header begins
const TYPED = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array };

// The header's nodes, one for each object: a number for what it is, and then what's in it. Zero and up is an object of that shape.
const LIST = -1, FROZEN_LIST = -2, MAP = -3, SET = -4, NUMBERS = -5;
const even = (n) => Math.ceil(n / 8) * 8;

/**
 * Values in a node: numbers, strings, true, false and null are themselves. Whatever else is a list:
 * [id] another object, ['c', path] a constant, ['n', name] a number JSON can't write, ['u'] undefined, ['h'] a hole in a list.
 */
export function freeze(root) {
  const ids = new Map(), all = [], from = [], nodes = [], arrays = [], buffers = new Set(), shapes = [], shapeOf = new Map();
  const path = (id) => (from[id] ? `${path(from[id][0])}.${String(from[id][1])}` : 'game');
  const refuse = (what, id, key) => {
    throw new Error(`A save can't hold ${what} (${path(id)}${key === undefined ? '' : `.${String(key)}`})`);
  };
  const add = (v, id, key) => {
    ids.set(v, all.length);
    all.push(v);
    from.push(id < 0 ? null : [id, key]);
    return all.length - 1;
  };
  const value = (v, id, key) => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : ['n', Object.is(v, -0) ? '-0' : String(v)];
    if (v === undefined) return ['u'];
    if (typeof v !== 'object') refuse(`a ${typeof v}`, id, key);
    if (PATHS.has(v)) return ['c', PATHS.get(v)];
    return [ids.get(v) ?? add(v, id, key)];
  };
  const shape = (v, id) => {
    const proto = Object.getPrototypeOf(v), name = proto === Object.prototype ? '' : NAMES.get(proto);
    if (name === undefined) refuse(`a ${v.constructor?.name ?? 'thing without a class'}`, id);
    const keys = Object.keys(v), frozen = Object.isFrozen(v);
    if (Object.getOwnPropertyNames(v).length !== keys.length) refuse('something hidden', id);
    const key = `${name} ${frozen} ${keys.join()}`;
    if (!shapeOf.has(key)) {
      shapeOf.set(key, shapes.length);
      shapes.push({ of: name, frozen, keys });
    }
    return shapeOf.get(key);
  };

  add(root, -1);
  for (let id = 0; id < all.length; id++) {
    const v = all[id];
    if (ArrayBuffer.isView(v)) {
      const type = v.constructor.name;
      if (!TYPED[type]) refuse(`a ${type}`, id);
      if (buffers.has(v.buffer) || v.byteLength !== v.buffer.byteLength) refuse('two arrays on one buffer', id);
      buffers.add(v.buffer);
      arrays.push(v);
      nodes.push([NUMBERS, type, v.length]);
    } else if (Array.isArray(v)) {
      const node = [Object.isFrozen(v) ? FROZEN_LIST : LIST];
      let holes = 0;
      for (let i = 0; i < v.length; i++) {
        if (i in v) node.push(value(v[i], id, i));
        else holes = node.push(['h']);
      }
      if (!holes && Object.keys(v).length !== v.length) refuse('a list with a name on it', id);
      nodes.push(node);
    } else if (v instanceof Map) nodes.push([MAP, ...[...v].flatMap(([k, x]) => [value(k, id, 'key'), value(x, id, k)])]);
    else if (v instanceof Set) nodes.push([SET, ...[...v].map((x) => value(x, id, 'one'))]);
    else {
      const node = [shape(v, id)];
      for (const k of shapes[node[0]].keys) node.push(value(v[k], id, k));
      nodes.push(node);
    }
  }

  const header = new TextEncoder().encode(JSON.stringify({ shapes, nodes }));
  let at = even(START + header.length);
  const bytes = new Uint8Array(arrays.reduce((n, a) => n + even(a.byteLength), at));
  new Uint32Array(bytes.buffer, 0, 2).set([MAGIC, header.length]);
  bytes.set(header, START);
  for (const a of arrays) {
    bytes.set(new Uint8Array(a.buffer), at);
    at += even(a.byteLength);
  }
  return bytes;
}

/** The game out of its bytes. Every call makes a new one. Throws if they aren't a save, or one with things in it this version of the game doesn't have. */
export function thaw(bytes) {
  const whole = bytes.byteOffset % 8 ? bytes.slice() : bytes;
  const [magic, length] = whole.byteLength > START ? new Uint32Array(whole.buffer, whole.byteOffset, 2) : [0, 0];
  if (magic !== MAGIC) throw new Error("That isn't a saved game");
  const { shapes, nodes } = JSON.parse(new TextDecoder().decode(whole.subarray(START, START + length)));
  const classes = shapes.map(({ of }) => {
    if (of && !Object.hasOwn(CLASSES, of)) throw new Error(`This version of the game has no ${of}`);
    return of ? CLASSES[of].prototype : Object.prototype;
  });
  let at = even(START + length);
  const made = nodes.map(([kind, type, size]) => {
    if (kind === LIST || kind === FROZEN_LIST) return [];
    if (kind === MAP) return new Map();
    if (kind === SET) return new Set();
    if (kind !== NUMBERS) return Object.create(classes[kind]);
    const a = new TYPED[type](size);
    new Uint8Array(a.buffer).set(whole.subarray(at, at + a.byteLength));
    at += even(a.byteLength);
    return a;
  });
  const value = (v) => {
    if (v === null || typeof v !== 'object') return v;
    const [what, name] = v;
    if (typeof what === 'number') return made[what];
    if (what === 'n') return Number(name);
    if (what !== 'c') return undefined;
    if (!CONSTANTS.has(name)) throw new Error(`This version of the game has no ${name}`);
    return CONSTANTS.get(name);
  };
  nodes.forEach((node, id) => {
    const o = made[id], [kind] = node;
    if (kind === LIST || kind === FROZEN_LIST) {
      o.length = node.length - 1;
      for (let i = 1; i < node.length; i++) if (node[i]?.[0] !== 'h' || typeof node[i] === 'string') o[i - 1] = value(node[i]);
    } else if (kind === MAP) for (let i = 1; i < node.length; i += 2) o.set(value(node[i]), value(node[i + 1]));
    else if (kind === SET) for (let i = 1; i < node.length; i++) o.add(value(node[i]));
    else if (kind !== NUMBERS) shapes[kind].keys.forEach((k, i) => { o[k] = value(node[i + 1]); });
    if (kind === FROZEN_LIST || shapes[kind]?.frozen) Object.freeze(o);
  });
  return made[0];
}
