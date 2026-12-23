# TODO

## Open
- [ ] Matthew: answer the open questions at the end of `DESIGN.md` (air, factions, name)
- [ ] Matthew: listen to the sounds. They were measured (level, voices, mute) but nobody has heard them
- [ ] Matthew: play in a normal browser window. M2 and M3 step 1 have only been stepped by script, so real frame rate and feel are unknown
- [ ] Before it goes on the site: finish checking the unit names against other RTS games. Only part of one list has been read so far. From memory, Ravager and Tempest are both StarCraft II units

## Milestones (see DESIGN.md)
- [x] M0 Skeleton — canvas, camera, terrain, fixed-tick loop, Node headless runner (2026-12-15)
- [x] M1 Movement — selection, orders, pathfinding, collisions, minimap (2026-12-23)
  - [x] Lookup-table trig in `src/sim/` (`fmath.js`)
  - [x] Minimap from the smallest terrain mip
  - [x] Movement classes from `map.slope`: vehicles 0.6, bots 1.0; nobody enters water
  - [x] Commands applied at the tick boundary, logged, replayable
  - [x] Flow fields, string-pulled steering, formation slots, separation, wall sliding
  - [x] Headless checks for all of it, each run against a deliberately broken sim
- [x] M2 Combat — weapons, projectiles, damage, wrecks, rotary mechanic (2026-12-23)
  - [x] Weapons as data; a gatling is a copied row with a `rotary` block
  - [x] Straight and lobbed shots in 2.5D, line of sight, high-ground range, leading
  - [x] Spin-up, heat, venting; turrets apart from the hull
  - [x] Attack, attack-move, stop, Surge Shot; all queue with Shift except stop
  - [x] Death, blasts, wrecks holding Alloy; effects and synthesized sound
  - [x] Headless combat checks, each run against a deliberately broken sim
- [ ] M3 Economy and building, in three steps, each playable and pushed on its own
  - [x] Step 1 (2026-12-23), **bases and the neighbour bonus**: Alloy and Power income, storage and the proportional stall; placing buildings on tiles (paths go round them); the Prime builds Extractor, Solar Array, Alloy Silo, Battery and Bot Yard; the Bot Yard makes Troopers and Chatters; the neighbour bonus, with exploding generators and lines while placing
  - [ ] Step 2, **the rest of T1 building**: first, idle units answer fire from beyond their range (below); then Builder Bot and Rover, helping and repairing, Vehicle Plant, Wind Turbine, Geothermal Tap, Pulse Tower, Spinner Post, Barricade; weapons spend Power
  - [ ] Step 3, **wrecks**: reclaim for Alloy, or salvage for a better gun
- [ ] M4 T1 playable + AI — first upload to the site
- [ ] M5 T2 — artillery, Longreach/Hailstorm, fog/radar/jamming, Isotope with capture and hold at the Rift vents
- [ ] M6 T3 — Crucible, experimentals, superweapons, shields
- [ ] M7 Polish and release

## Follow-ups from M1
- [ ] Buildings (M3) will block tiles: flow fields and class grids need invalidating, and the cache keyed by a grid version
- [ ] Mixed groups space their slots by the biggest unit (a Prime makes troopers stand 42 units apart). Per-class spacing, or the Prime in the middle
- [ ] Units outside the main group's region (an island, a bots-only plateau) go to the nearest reachable tile of their own region, with no formation
- [ ] Slope doesn't change speed yet. Uphill slowdown would make high ground matter more
- [ ] 100 selected units draw 100 waypoint lines. One line per group, or fade with count
- [ ] Group moves keep each unit's own speed; a "move together at the slowest speed" option is common in RTS games
- [ ] The Prime needs 136 s to cross medium seed 2 (long detour round the lakes); the crossing check allows 150 s

## Follow-ups from M2
- [ ] Power (M3): rotary upkeep and the Surge Shot's cost go at the `POWER HOOK` marks in `combat.js`; then the 30 s recharge can shrink
- [ ] Reclaim (M3): `world.wrecks` holds the Alloy; nothing removes a wreck yet, so the list only grows
- [ ] Idle units don't answer fire from beyond their range: artillery can pick them off. A short leash, or a "return fire" move. **Now matters**: in a trial, about 25 idle defenders and a whole base were lost to an attack of 18, with 5 attackers left
- [ ] Attack-move groups string out by speed and arrive piecemeal (see "move together" above). It decides battles now
- [ ] Artillery sees the whole map until fog and radar (M5)
- [ ] One weapon per unit, plus a special. Twin-armed T3 units will want a list
- [ ] The K key (send the enemy squad) goes when the AI arrives (M4)

## Follow-ups from M3 step 1
- [ ] One hit Battery burns a whole packed base (16 of 16 buildings in the check). That's the trade for the bonus, but see how it feels
- [ ] No way to knock down your own building, so a badly placed one stays
- [ ] Factories always face south. Turning them while placing
- [ ] A site won't start while an enemy stands on it
- [ ] Cancelling a half-made bot loses what was spent on it

## Later
- [ ] Terrain is soft when zoomed right in (heights are per 32-unit tile). Finer detail if it bothers anyone
- [ ] Air units (fighters, bombers, transports)
- [ ] Second faction
- [ ] Naval
- [ ] Multiplayer (lockstep, built on the deterministic sim)
