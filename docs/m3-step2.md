# M3 step 2: the rest of T1 building

What gets built, and how the rules (`game/src/sim/`) and the screen side
(`game/src/render/`, `game/src/ui/`, `game/src/main.js`, `index.html`, `style.css`) fit
together. It carries on from `docs/m3-step1.md`; everything there still holds unless this
page changes it. The game design is in `DESIGN.md`.

**Done when:** a squad left alone defends itself and the base against artillery; you can
make Builder Bots and Rovers and have them build, repair and speed up factories; the Motor
Yard turns out tanks; wind and geothermal Power work; turrets and Barricades hold a line;
gatlings, Pulse Towers and the Surge Shot run on Power and suffer when it runs short.

Not in this step: reclaim and salvage (step 3), AI, radar, anti-air, T2.

*Built 2026-12-23. Changed on the way: idle artillery answers fire too, and the turrets'
and the Chatter's numbers were tuned (the table in `DESIGN.md` has them).*

## Numbers

They are all in `defs.js`: the rows for every new unit, building and weapon, the
`power` a weapon draws, `REPAIR_SHARE` and `SCRAP_SHARE`.

## Rules

### Idle units answer fire

A unit with no orders that is hurt by an enemy it can't shoot from where it stands goes
and deals with it.

- It goes if the attacker is within `750 + its own range` of its **post** (where it stood
  when idle), and there's a way there. If several hurt it in one tick: the nearest, then
  the lowest id.
- Its idle friends within 220 answer too. When a building is hurt, idle friends within 350
  of its edge do. An attacker nobody can see any more (dead) is answered by nobody.
- It travels like an attack-move after a moving target: it stops for whatever comes in
  range on the way. When the attacker is dead or has got too far from the post, it goes
  back to its post, the same way, and is idle again. Hurt again on the way out or back, it
  may answer again, always measured from the same post.
- **Who doesn't:** the Prime, builders, turrets, and units told to stop. Artillery only has
  to step up until it's in range. `stop` now means stop and hold: they stay put until their next order.
- Any order from the player replaces it at once. For everything else (stepping off a
  building site, finding a free place at a rally point) a unit that is only answering counts
  as idle, and its post counts as where it is going to stand.

### Builders

- **Builder Bot** (Bot Yard) and **Builder Rover** (Motor Yard): no weapon, work rates 0.5
  and 0.7, and they can build everything the Prime can. They never shoot, answer or
  attack-move differently from a plain move. An `attack` order skips them.
- **Helping** does whatever its target needs, in this order: carry on an unfinished
  building; repair a damaged building or unit; add their work rate to a factory's. Damage
  done while assisting a factory gets repaired first, then they go back to assisting.
  - Repairing puts back health at `workRate / (work × REPAIR_SHARE)` of the whole a second
    and costs `REPAIR_SHARE × cost` for the whole, so it draws as much a second as building
    the thing would. It is a job like any other in a stall. Nobody repairs itself.
  - A unit being repaired may move: the builder follows. It is done when the target is
    whole, dead or an enemy's.
  - Assisting a factory goes on while the factory stands, through an empty queue. If there
    are more orders after it, it ends once the queue is empty. Rates simply add up, and so
    does what the job draws. The factory's neighbour bonus applies to all of it.
- `u.building` is the id of what a builder is working on, now a unit or a factory too, and
  `u.task` says which: `'build'`, `'repair'`, `'assist'`, or `''`.

### Scrapping

`scrap` takes down your own buildings at the end of the tick: no blast, no rubble. It gives
back `SCRAP_SHARE × cost.alloy × built × health left` (health against what a site that far
along would have). The Power is gone.

### Wind and geothermal

- `world.wind` is the wind speed now, between `map.wind.min` and `.max`, the same for both
  sides. It drifts smoothly, taking 20 to 40 s from one level to another, spends time near
  both ends, and is a pure function of the seed and the tick. Every Wind Turbine makes
  `wind × def.wind` Power a second.
- A Geothermal Tap must cover a geothermal vent and snaps to one like an Extractor to a
  deposit. `def.on` drives both. There has to be a legal place on every vent of every map.
- Wind Turbines and Geothermal Taps are generators for the neighbour rules.

### Guns and Power

Every draw is a rate, as for building, and **guns are fed first**: their demand comes out of
stock and income before the builders' and factories', and what's left is shared among those
as before. So `econ` gets two more fields: `gunOut` (what guns want, a second) and
`gunShare` (how much of it they get, 0 to 1). `powerOut` includes `gunOut`; `powerShare` is
the share the other jobs get of what is left.

- **Pulse Tower:** its reload is what costs Power. It reloads at `gunShare` of full speed,
  drawing `powerT` a tick at full speed, and nothing once loaded. No Power, no shots.
- **Rotaries** (Chatter, Riveter, Drumroll, Spinner Post): while firing they draw
  `powerT × spin` a tick. Their rate of fire is `minRate + (1 - minRate) × spin × gunShare`,
  so with no Power at all they still turn over at the cold rate. The spin itself ramps as
  before, so demand doesn't swing about in a stall. Heat goes by the shots fired.
- **Surge Shot:** the recharge costs the Power: 600 over 15 s, at `gunShare` speed. It is
  charged at the start of a game.
- The gun rows of `NEIGHBOUR_RULES` cut what a turret draws, not its rate of fire.
- What is paid for and what is done must match exactly, as for buildings.

### Turrets and Barricades

- A finished building with a `weapon` is a gun: it picks targets, turns, leads, fires and
  overheats by the same code as units, and never needs orders. Its height above the ground
  counts for range like a unit's. It can be unfinished: then it does nothing.
- **What gets shot at:** enemy turrets are chosen on equal terms with units (by distance);
  then other buildings; Barricades never on their own account while a unit has somewhere to
  go, and last of all by idle units and turrets. An ordered attack can have any target.
  Attack-move doesn't stop for a Barricade.
- Barricades block the way and stop enemy shots that meet them, like any building. A wall
  right across the map must not hang or slow anything: units go to the nearest place they
  can reach, and, idle there, shoot the wall if it's in range.
- The starting enemy base gets a Pulse Tower and a Spinner Post between it and the map
  centre, clear of its factory's exit.

## The interface

The sim side owns these names; the screen side reads them and submits commands.

- Everything in `defs.js` as it now stands. `weapon` may be `null` on a unit.
- **Buildings with a gun** also have, named and meaning the same as on units: `turret`,
  `prevTurret`, `target`, `cool`, `spin`, `heat`, `vent`. Shot, hit and vent events carry
  the building's id. Buildings have `kind: 'building'` as before.
- **Units** also have `task` (above) and `hold` (true after `stop`). An answering unit's
  orders are `{ kind: 'answer', x, y, field, target, post: { x, y } }`, and on the way back
  `{ kind: 'return', x, y, ... }`.
- `world.wind`; `econ[team].gunOut`, `econ[team].gunShare`.
- `world.powerOf(b)` → Power a second a generator is making now, bonus and wind included.
- `world.needsHelp(team, id)` → `'build'`, `'repair'`, `'assist'` or `''`: what a builder of
  this side would do there, for the cursor and for right-clicks.
- **Commands:** `help` takes any of your own units or buildings as its target (nothing
  happens if `needsHelp` says `''`). `{ type: 'scrap', team, ids }`: ids are buildings.
- **Events:** `{ type: 'scrapped', id, team, building, x, y, z, w, h, built }`;
  `{ type: 'repaired', id, team, x, y, z }` when something is whole again.

## Screen side

- **Build panel for eleven buildings.** One column of rows no longer fits at 1280×720: make
  it compact (two columns, say) and keep it clear of the minimap at 1024×640 and up. Keys 1
  to 9, 0 for the tenth, B for the eleventh; 1 to 5 keep the buildings they have now.
  The factories' lists stay as they are, in the order in `defs.js`.
- **Help by right-click:** your own damaged unit or building, a factory, or an unfinished
  building, with builders selected; ask `needsHelp`. The panel says what a builder is doing:
  building, repairing or assisting what, and how far along. Different beams for building
  and repairing. A factory shows how many builders are helping it.
- **Barricades in lines:** with one armed, press and drag to draw a line of them, green or
  red per tile, with the total cost; release to order the good tiles. A click places one.
  The line must leave no gap a unit could slip through (diagonal steps need both side tiles
  open, so tiles that touch at corners do close it).
- **Turrets:** bases and turning tops, our own designs, matching the units' style. Range
  ring while placing and while selected. The panel shows what one draws, and says so when
  it's short of Power.
- **Power for guns:** the top bar shows when guns are drawing Power and how much. Guns short
  of Power have to be as obvious as a building stall, and be told apart from it. The panel
  and the Surge Shot's messages say how its recharge is going and that it takes Power.
- **Wind** in the top bar beside Power's income once you have a Wind Turbine; the panel says
  what a turbine makes now and its lowest and highest on this map. The rotor turns with it.
- **Scrap:** a button in a selected building's panel, and the Delete key, both asking for a
  second press within three seconds; the button says what you get back.
- **X** is now "stop and hold": say so in the help, and mark units that are holding.
- Everything a unit without a weapon could break: range rings, bars, tooltips, icons.
- **Art and sound** for two builders, six buildings, the pulse shot and its hits, repairing,
  scrapping. Our own designs; readable zoomed out and on the minimap.
- `window.UA` gets what scripted checks need for all this, listed in its comments.

## Checks

A fourth part for `headless.mjs`: `t1` (`tools/t1-checks.mjs`), run by default too, each part
about 20 s or less. Every rule above gets a check, and each check must fail against a
deliberately broken sim. Also: a battle like the one that lost a base (about 25 idle
defenders, attacked by 18 with artillery) before and after; replays of long games with
everything in them; mirrored sides stay equal; the speed of 200 units and 80 buildings, 30 of
them guns; a legal Geothermal Tap site on every vent of many maps.
