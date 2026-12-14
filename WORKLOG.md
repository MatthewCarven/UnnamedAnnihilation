# Worklog

## 2026-12-15 — planning session

- Matthew wants an RTS in the spirit of Total Annihilation: not just metal and
  energy, similar unit types (the big long-range cannon class), gatling versions of
  them like a mod he used to play, three tech levels, HTML/JS, and onto his website
  if it works out.
- Wrote `DESIGN.md` draft 1: three resources (Alloy, Power, Isotope), T1/T2/T3 as
  buildings-that-build-buildings, a rotary line (spin-up, heat, spread, upkeep), a
  mirrored one-faction roster, and milestones M0–M7 with the first site upload at M4.
- Recommended: plain ES-module JS, no build step, Canvas 2D top-down, sim split from
  render (fixed 20 ticks/s, deterministic, runs headless in Node). Node 25.9.0 and
  Python 3.14.4 are on this machine.
- All names and the look are original; TA is the inspiration for the feel only.
- Site: `C:\Users\Admin\Sites\matthewcarven\site\games\<name>\`. Matthew uploads
  himself via WinSCP. Already there: `gemini-ta`, `web-rts-gemini`.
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
