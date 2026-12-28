# M3 step 1: bases and the neighbour bonus

*Built 2026-12-23. Some numbers changed after a trial; this page has the current ones.*

What gets built, and how the rules (`game/src/sim/`) and the screen side
(`game/src/render/`, `game/src/ui/`, `game/src/main.js`) fit together. The game
design is in `DESIGN.md`: "Resources", "Flow rules" and "Neighbour bonus".

**Done when:** you start with a Prime and your squad, place Extractors, Solar Arrays,
Silos, Batteries and a Bot Yard, watch Alloy and Power flow, see which neighbours a
building will help before you place it, turn out Troopers and Chatters, and walk over
and flatten the small base the enemy starts with.

Not in this step: Builder Bots and Rovers, repair, other buildings, weapons spending
Power, reclaim, salvage, Isotope, AI.

## Numbers (first guesses, all in `defs.js`)

Work is in seconds for one Prime (work rate 1). Tiles are width × height.

| Building | Tiles | Health | Alloy | Power | Work | Gives | Dies with |
|---|---|---|---|---|---|---|---|
| Extractor | 2×2 | 400 | 60 | 400 | 10 | 2 Alloy/s × the deposit's richness | |
| Solar Array | 2×2 | 260 | 100 | 0 | 12 | 8 Power/s | a blast: 220 over 90 |
| Alloy Silo | 2×2 | 500 | 120 | 300 | 12 | room for 1,000 Alloy | |
| Battery | 1×1 | 220 | 80 | 600 | 12 | room for 2,000 Power | a blast: 400 over 110 |
| Bot Yard | 4×3 | 1600 | 450 | 1200 | 30 | builds bots, work rate 1 | |

| Unit | Alloy | Power | Work |
|---|---|---|---|
| Trooper | 50 | 400 | 10 |
| Chatter | 70 | 560 | 14 |

Each side starts with 2,000 of each and room for 2,500 of each (1,000 and 1,500 until 2026-12-28). The Prime makes 1 Alloy
and 10 Power a second, so nobody can get stuck for good. The Solar Array costs no Power
for the same reason. Rubble holds a quarter of a building's Alloy, like the units' wrecks.

## Rules

- **Economy, per side, per tick.** Add up what everyone wants to spend first, then work
  out the share, then do the work, so list order gives nobody an advantage. Alloy and
  Power each get a share: `min(1, (stock + income) / demand)`. A job goes at the lower of
  the shares of the resources it uses, and spends at that rate. Overflow past the cap is
  wasted.
- **Placing.** Every tile must be dry land, slope 0.35 or less, inside the map, not under
  another building and not in a factory's exit strip. An Extractor must cover a deposit
  tile; nothing else may cover a deposit, Rift vent or geothermal vent tile. A building
  with an exit strip needs the strip clear of buildings too, on ground vehicles can cross.
- **Starting.** The builder walks to within its build range (110 from the footprint's
  edge) and starts once no unit stands on the footprint. Idle friendly units on it are
  told to step off. If the place has stopped being valid, the order is dropped.
- **Building.** The site blocks its tiles from the moment it's started. Health grows with
  progress. Several builders on one site add up. A site left alone just waits. A builder
  at work stands still and doesn't shoot.
- **Bot Yard.** Exit strip: 4×2 tiles below it (south). It works through a queue, one bot
  at a time, spending as it goes. The bot appears on the strip once there's room and walks
  to the rally point (by default just past the strip).
- **Paths.** Buildings change the passability grids. Units already under way must not walk
  into or stick on a new building, and must use the gap when one is destroyed.
- **Neighbour bonus.** As in `DESIGN.md`. The table lives in `defs.js` as data, including
  the row for turrets, which nothing uses yet. Generators: Solar Array for now.
- **Combat.** Buildings are targets with a rectangular footprint: distances, hits and
  splash go by the nearest point of the rectangle. Units prefer other units, then
  buildings. Attack-move stops for buildings too. Weapon `vs` tables treat them as class
  `building`. Buildings don't block shots at things behind them beyond being hit by enemy
  shots like a unit would. They don't block line of sight.

## The interface

The sim side owns these names; the screen side only reads them and submits commands.

**`defs.js`**: `BUILDING_DEFS[type]`, types `extractor`, `solar`, `silo`, `battery`,
`botYard`: `{ name, w, h, height, hp, cost: { alloy, power }, work, role, makes, stores,
blast, wreck, builds, exit }`. `role` is `extractor`, `generator`, `silo`, `battery` or
`factory`. `builds` is a list of types, on factories and on unit defs that can build
(the Prime's lists all five). Units that can be made have `cost` and `work`.
`NEIGHBOUR_RULES`: `[{ key, giver, taker, step, cap, label }]`, where `giver` and `taker`
are roles (`gun` for Power-spending turrets) and `label` is short text such as
`less Power`.

**`world.buildings`**: every building, in id order. Ids come from the same counter as
units and `world.byId` finds both. They are not in `world.entities`.

```
{ id, kind: 'building', type, team, tx, ty, w, h,   // top-left tile, size in tiles
  x, y, z,                                          // centre, world units
  hp, built,                                        // built: 0..1, 1 is finished
  links: [{ id, rule }],                            // neighbours helping this one, rule = key
  bonus: { [ruleKey]: share },                      // 0.2 means 20%
  queue: [unitType], progress, working,             // factories: progress 0..1 of queue[0]
  rally: { x, y } }
```

A unit building something has `u.building` = the site's id while it works, else 0.

**`world.econ[team]`**: `{ alloy, power, alloyMax, powerMax, alloyIn, powerIn, alloyOut,
powerOut, alloyShare, powerShare }`. `In` and `Out` are per second; `Out` is what was
wanted, so a stall shows as `Out` above what's coming in with a share under 1.

**Read-only helpers on `World`**
- `footprintAt(type, x, y)` → `{ tx, ty }` for a cursor at a world point. Centred on the
  cursor; an Extractor snaps to a deposit within three tiles.
- `canPlace(team, type, tx, ty)` → `{ ok, why, tiles }`. `tiles` is one boolean per
  footprint tile, row by row. `why` is a short reason to show the player, or `''`.
- `neighbourPreview(team, type, tx, ty)` → `[{ from, to, id, rule, step }]`: the links a
  building here would make, with finished neighbours. `id` is the other building; `from`
  and `to` are `'new'` or `'old'`. Leaves out links beyond a cap.
- `spawnBuilding(type, team, tx, ty, built = 1)`: for tests and starting bases only.

**Commands** (all through `world.submit`, validated, logged and replayable)
- `{ type: 'build', team, ids, building, tx, ty, queue }`
- `{ type: 'help', team, ids, target, queue }`: carry on with an unfinished building
- `{ type: 'produce', team, ids, unit, count }`: ids are factories; count 1 to 20 adds,
  -1 to -20 takes the last ones of that type off the queue
- `{ type: 'rally', team, ids, x, y }`: ids are factories
- `attack` takes a building's id as its target.

Order kinds `build` and `help` have `x, y` like the others. `build` also has `building`,
`tx, ty`.

**Events**: `{ type: 'site', id, team, building, x, y, z }` work started;
`{ type: 'built', id, team, building, x, y, z }` finished;
`{ type: 'produced', id, by, team, unit, x, y, z }`;
`{ type: 'collapse', id, team, building, x, y, z, w, h, built }` destroyed.

**Rubble** goes in `world.wrecks` with `kind: 'building'`, `w`, `h` and `built`. Units'
wrecks have `kind: 'unit'`.

**`new World({ bases: [1] })`**: teams that start with a small finished base (two
Extractors, two Solar Arrays, a Battery and a Bot Yard, none of it making anything). The
page passes `[1]`; the default is none.

## Screen side

- **Top bar**, centred: Alloy and Power, each with stock, capacity, a fill bar, income and
  spending per second. A stall and a full store both have to be obvious at a glance.
- **Build panel** when a builder or a Bot Yard is selected: a button per type with its
  picture, cost and number key (1 to 5), greyed or explained when it can't be used. For a
  Bot Yard: click adds one, Shift+click five, right-click takes one off; it shows the queue
  and progress. Clicks on the panel must not reach the map.
- **Placing**: a ghost on the tile grid, green or red per tile, with the reason when it
  can't go there, the exit strip, and lines to the neighbours it would help or be helped
  by, labelled with the amount (such as `+5% Alloy`). Click places, Shift+click keeps
  placing (queued), right-click or Esc cancels.
- **Buildings**: vector art like the units', our own designs, team-coloured, readable zoomed
  out and on the minimap. Sites under construction, a beam from the builder, a working
  Bot Yard, damage, rubble, and a collapse that is bigger for things that explode.
- **Selecting**: click a building (units win when both are under the cursor); boxes pick
  units only. A selected building shows its links and bonuses. Right-click with a Bot Yard
  selected sets the rally point. Right-click your own unfinished building with a builder
  selected: help. Right-click an enemy building: attack.
- **Sound**: placed, finished, bot ready, collapse, and a quiet warning when a stall starts.

## Checks (`tools/base-checks.mjs`, run by `headless.mjs`, alone with `headless.mjs base`)

Stock never negative or over the cap, and what's spent matches what's built; the stall
slows everyone equally; every placement rule; the neighbour table row by row, the caps, no
chaining, the same result in any building order, gone when the neighbour dies; a packed
base of Solars and Batteries burns further than a spread one; paths round a new building
and through a destroyed one; no unit ends up inside a building; the queue, cancelling and
rally; units prefer units over buildings; a long game with building and fighting replays
to the same checksums; mirrored sides get equal economies; speed with 200 units and 60
buildings. As in M1 and M2, each check must fail against a deliberately broken sim.
