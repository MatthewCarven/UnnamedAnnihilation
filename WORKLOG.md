# Worklog

## 2026-12-15 — planning session

- Matthew wants an RTS in the spirit of Total Annihilation: not just metal and
  energy, similar unit types (the big long-range cannon class), gatling versions of
  them like a mod Matthew used to play, three tech levels, HTML/JS, and onto the website
  if it works out.
- Wrote `DESIGN.md` draft 1: three resources (Alloy, Power, Isotope), T1/T2/T3 as
  buildings-that-build-buildings, a rotary line (spin-up, heat, spread, upkeep), a
  mirrored one-faction roster, and milestones M0–M7 with the first site upload at M4.
- Recommended: plain ES-module JS, no build step, Canvas 2D top-down, sim split from
  render (fixed 20 ticks/s, deterministic, runs headless in Node). Node 25.9.0 and
  Python 3.14.4 are on this machine.
- All names and the look are original; TA is the inspiration for the feel only.
- Site: `C:\Users\Admin\Sites\matthewcarven\site\games\<name>\`. Matthew does
  the upload via WinSCP. Already there: `gemini-ta`, `web-rts-gemini`.
- Folder isn't a git repo yet — flagged to Matthew.
- Waiting on Matthew's answers to the open questions at the end of `DESIGN.md`.

## 2026-12-15 — M0 skeleton

- Matthew picked 2D top-down, and ran `git init`.
- Layout: `game/` is the whole game (what goes on the site), `tools/` holds Node
  scripts. `package.json` only sets `"type": "module"`; no dependencies.
- Sim (`game/src/sim/`): seeded RNG (mulberry32 + integer hashes), gradient noise
  with a fixed gradient table (no trig, so it's identical in every engine), map
  generator, and a World with a fixed 20 Hz tick and a state checksum.
- Maps: warped fbm plus ridged mountains, a set share of water (7–15%), terraces
  in places, then exact 180° symmetry. Starts on flat pads with four deposits
  each; field deposit clusters; a centre Rift plus a mirrored pair; a geothermal
  pair. Medium map generates in ~45–65 ms.
- First pass had median slope 0.29 (16°), too hilly for vehicles. HEIGHT_SCALE
  512 -> 320 brought it to about 0.18.
- Render: terrain painted per pixel (height ramp, hillshade, faint contours,
  surf line, tileable mottling texture), baked into 512 px chunks at 0.5 px per
  world unit, plus half and quarter-size mips for zoomed-out views. Chunk edges
  are rounded to device pixels so there are no seams. Map features are drawn
  live (Rift glow pulses, geothermal steam), and as fixed-size icons below zoom 0.3.
- Placeholder "beacons" sweep on each start to prove tick interpolation; the
  Prime replaces them in M1.
- `tools/headless.mjs`: 24 maps over 3 sizes for symmetry, determinism,
  water share, flat starts, features on dry flat ground with mirrors; plus 2,000
  ticks of two same-seed worlds. All pass. `tools/map-preview.mjs` paints maps to
  PNG so terrain can be judged without a browser; that's how the look was tuned.
- Browser pane: no console errors; medium bake 0.75 s, large 1.4 s; draw under
  1 ms. Wheel zoom, keyboard pan, H (home, now also zooms back in), N (new map,
  URL updated) and G all checked. A scripted keypress once seemed to do nothing:
  the pane was throttling frames, not a bug.

## 2026-12-22/23 — M1 movement

- Interrupted once by a laptop reboot; the uncommitted sim files survived
  intact (checked for truncation and NUL bytes), then went in as a WIP commit.
- Trig first: `sim/fmath.js`, integer angles (65,536 a turn), quarter-wave
  sine table from a Taylor series, atan2 from range reduction and a series.
  Max error 7e-16 against Math.sin; atan2 matches Math.atan2's rounding on
  100k samples. Node and the browser agree on the table fingerprint.
- Slopes measured over 450 maps (150 per size): vehicles need 0.58 to link
  the starts on the worst one, so vehicles get 0.6, bots 1.0. All 24 test maps
  link for both classes.
- Units (`sim/defs.js`): Prime, Trooper, Anvil, Gadfly. Each side starts
  with a Prime, 4 Troopers, 3 Anvils and 2 Gadflys in front of it,
  replacing the beacons.
- Orders are commands applied at the tick boundary and logged; the UI keeps
  selection to itself and only submits commands.
- Pathfinding: per-class grids with step masks and connected regions
  (`sim/grid.js`), flow fields per (class, goal tile) (`sim/flowfield.js`).
  The first version used a binary heap and took 18 ms (medium) to 35 ms
  (large); a bucket queue brought that to about 1.5 and 3 ms, with distances
  identical to a reference Dijkstra.
- Steering (`sim/movement.js`): string-pulling along the field, turn rate,
  acceleration and braking, slow for sharp turns, x-then-y moves that stop
  short of impassable tiles (sliding), a spatial hash for soft separation
  (idle units give way), "keep right" avoidance of slow or oncoming units,
  stall recovery. Formations (`sim/formation.js`): grid slots across the
  direction of travel, matched front-to-back, left-to-right.
- It worked first time on the crossing test; the one surprise was speed (the
  heap). 200 units crossing medium seeds 42 and 1234 all arrive (98 s, 114 s)
  with nothing ever on an impassable tile; the two 100-unit groups pass each
  other on a ridge without jamming.
- Headless checks added and each run against a broken sim (a Math.sin in
  sim, a truncated series, vehicles limited to 0.3, no wall sliding, a clamp
  ignoring the margin, a NaN speed, anvils that never start, commands
  applied a tick early, a hidden counter shared between worlds): all caught.
  Two first tries missed and taught something: dropping the x^25 term leaves
  the sine table bit-identical, and the crossing runs rarely touch walls, so
  a direct wall-sliding check was added.
- Client: our own vector unit designs, interpolated position and facing,
  icons below zoom 0.3 (hexagon, circle, square, triangle; the gadfly was a
  diamond until it looked too like a Rift), selection rings, dashed waypoint
  lines, order markers, drag box, minimap with camera rectangle.
- Browser pane (hidden, so driven through `UA.step`/`UA.draw`): drag-select,
  click, Shift+click, double-click, empty-ground deselect, right-click move
  and Shift+right-click queue all checked with real mouse input; middle-drag
  and edge scroll with synthetic events; minimap click moves the view. Draw
  about 2 ms with 200 units on screen. No console errors from real input.

## 2026-12-23 — Unit names made our own

- Some placeholder names turned out to match units in existing games. Renamed
  everywhere, code and docs: the light tank is now the Anvil, the scout buggy the
  Gadfly, the laser sniper the Needle, the jammer vehicle the Murk, the T3 factory
  the Crucible, the heavy tank the Slab, the T3 assault walker the Ironback.
- Only the names changed: same stats, same movement, same art (already our own).
- Rule from here on: check a new name against existing RTS games before using it.
