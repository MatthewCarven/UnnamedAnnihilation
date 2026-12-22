# TODO

## Open
- [ ] Matthew: answer the open questions at the end of `DESIGN.md` (third resource, air, factions, name)

## Milestones (see DESIGN.md)
- [x] M0 Skeleton — canvas, camera, terrain, fixed-tick loop, Node headless runner (2026-12-15)
- [x] M1 Movement — selection, orders, pathfinding, collisions, minimap (2026-12-23)
  - [x] Lookup-table trig in `src/sim/` (`fmath.js`)
  - [x] Minimap from the smallest terrain mip
  - [x] Movement classes from `map.slope`: vehicles 0.6, bots 1.0; nobody enters water
  - [x] Commands applied at the tick boundary, logged, replayable
  - [x] Flow fields, string-pulled steering, formation slots, separation, wall sliding
  - [x] Headless checks for all of it, each run against a deliberately broken sim
- [ ] M2 Combat — weapons, projectiles, damage, wrecks, rotary mechanic
- [ ] M3 Economy and building — Alloy/Power/Isotope flow economy, builders, factories, reclaim
- [ ] M4 T1 playable + AI — first upload to the site
- [ ] M5 T2 — artillery, Longreach/Hailstorm, fog/radar/jamming, Isotope
- [ ] M6 T3 — Gantry, experimentals, superweapons, shields
- [ ] M7 Polish and release

## Follow-ups from M1
- [ ] Buildings (M3) will block tiles: flow fields and class grids need invalidating, and the cache keyed by a grid version
- [ ] Mixed groups space their slots by the biggest unit (a Prime makes troopers stand 42 units apart). Per-class spacing, or the Prime in the middle
- [ ] Units outside the main group's region (an island, a bots-only plateau) go to the nearest reachable tile of their own region, with no formation
- [ ] Slope doesn't change speed yet. Uphill slowdown would make high ground matter more
- [ ] 100 selected units draw 100 waypoint lines. One line per group, or fade with count
- [ ] Group moves keep each unit's own speed; a "move together at the slowest speed" option is common in RTS games
- [ ] Turrets (M2) need their own facing; the Brawler's turret is painted on the hull for now
- [ ] The Prime needs 136 s to cross medium seed 2 (long detour round the lakes); the crossing check allows 150 s

## Later
- [ ] Terrain is soft when zoomed right in (heights are per 32-unit tile). Finer detail if it bothers anyone
- [ ] Air units (fighters, bombers, transports)
- [ ] Second faction
- [ ] Naval
- [ ] Multiplayer (lockstep, built on the deterministic sim)
