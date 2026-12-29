// What a save may refer to by name instead of holding it: the classes of the sim and the opponent,
// and the constants. A new class whose objects last from one tick to the next goes in here; the
// checks (tools/save-checks.mjs) say so if it's missing.

import { Army } from '../ai/army.js';
import { Ducking } from '../ai/ducking.js';
import { Economy as Household } from '../ai/economy.js';
import { Factories } from '../ai/factories.js';
import { Group } from '../ai/group.js';
import { Intel } from '../ai/intel.js';
import { Land } from '../ai/land.js';
import { Late } from '../ai/late.js';
import * as levels from '../ai/levels.js';
import { Opponent } from '../ai/opponent.js';
import { Places } from '../ai/places.js';
import { PrimeMind } from '../ai/prime.js';
import { Scout } from '../ai/scout.js';
import { Squad, Vents } from '../ai/vents.js';
import { View } from '../ai/view.js';
import { Plots } from '../sim/buildings.js';
import { Combat } from '../sim/combat.js';
import { Construction } from '../sim/construction.js';
import * as defs from '../sim/defs.js';
import { Economy } from '../sim/economy.js';
import { Ending } from '../sim/ending.js';
import { FieldCache, FlowField } from '../sim/flowfield.js';
import { ClassGrid } from '../sim/grid.js';
import { Missiles } from '../sim/missiles.js';
import { Mover } from '../sim/movement.js';
import { Rifts } from '../sim/rifts.js';
import { Rng } from '../sim/rng.js';
import { Shields } from '../sim/shields.js';
import { Sight } from '../sim/sight.js';
import { World } from '../sim/world.js';
import { Wreckage } from '../sim/wrecks.js';

/** By the name a save has for them. Two are called Economy, so the opponent's goes by another name here. */
export const CLASSES = Object.freeze({
  World, Plots, Combat, Construction, Economy, Ending, FieldCache, FlowField, ClassGrid, Missiles, Mover, Rifts, Rng, Shields, Sight, Wreckage,
  Opponent, Army, Ducking, Household, Factories, Group, Intel, Land, Late, Places, PrimeMind, Scout, Squad, Vents, View,
});

export const NAMES = new Map(Object.entries(CLASSES).map(([name, c]) => [c.prototype, name]));

/** Everything that hangs on what defs.js and levels.js export, by its path, and back: "defs.UNIT_DEFS.anvil.weapon". So a game taken up again goes by the numbers of today. */
export const CONSTANTS = new Map();
export const PATHS = new Map();

function learn(v, path) {
  if (v === null || typeof v !== 'object' || PATHS.has(v)) return;
  PATHS.set(v, path);
  CONSTANTS.set(path, v);
  for (const k of Object.keys(v)) learn(v[k], `${path}.${k}`);
}
for (const [from, all] of [['defs', defs], ['levels', levels]]) for (const k of Object.keys(all).sort()) learn(all[k], `${from}.${k}`);
