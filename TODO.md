# TODO

## Open
- [ ] Matthew: answer the open questions at the end of `DESIGN.md` (third resource, air, factions, name)

## Milestones (see DESIGN.md)
- [x] M0 Skeleton — canvas, camera, terrain, fixed-tick loop, Node headless runner (2026-12-15)
- [ ] M1 Movement — selection, orders, pathfinding, collisions, minimap
  - [ ] Lookup-table trig in `src/sim/` first: unit facing needs sin/cos/atan2, and the sim may not call Math's
  - [ ] Minimap can draw the smallest terrain mip (`terrain.mips[1]`)
  - [ ] Movement classes from `map.slope`: bots climb steeper than vehicles; nobody crosses deep water
- [ ] M2 Combat — weapons, projectiles, damage, wrecks, rotary mechanic
- [ ] M3 Economy and building — Alloy/Power/Isotope flow economy, builders, factories, reclaim
- [ ] M4 T1 playable + AI — first upload to the site
- [ ] M5 T2 — artillery, Longreach/Hailstorm, fog/radar/jamming, Isotope
- [ ] M6 T3 — Gantry, experimentals, superweapons, shields
- [ ] M7 Polish and release

## Later
- [ ] Terrain is soft when zoomed right in (heights are per 32-unit tile). Finer detail if it bothers anyone
- [ ] Air units (fighters, bombers, transports)
- [ ] Second faction
- [ ] Naval
- [ ] Multiplayer (lockstep, built on the deterministic sim)
