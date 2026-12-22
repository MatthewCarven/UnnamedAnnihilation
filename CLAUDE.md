# Unnamed Annihilation: notes for Claude

A browser RTS in plain ES-module JavaScript: no build step, no dependencies.
`DESIGN.md` is the game, `TODO.md` the milestones, `WORKLOG.md` the history.

## Layout

- `game/` is the whole game, and the only folder that goes on the website: copy it
  to `C:\Users\Admin\Sites\matthewcarven\site\games\<name>\`. Matthew uploads it
  himself with WinSCP.
  - `src/sim/`: the simulation. DOM-free and deterministic; the rules are at the
    top of `constants.js` (no `Math.random`, no engine-rounded `Math.sin` etc.;
    use `fmath.js`, whose angles are integers, 65,536 a turn). `headless.mjs`
    scans these files for banned calls.
    - `defs.js` units and movement classes; `grid.js` per-class passability and
      line of sight; `flowfield.js` pathing; `formation.js` slots;
      `movement.js` steering and collisions; `world.js` commands and the tick.
    - Nothing outside the sim changes units: the UI calls `world.submit(cmd)`,
      applied at the next tick and kept in `world.commandLog` for replays.
  - `src/render/`: drawing. `terrainPaint.js` stays DOM-free so Node can use it.
    `units.js` is the unit artwork, `minimap.js` the minimap.
  - `src/ui/`: input and selection (selection is UI state, never in the sim).
- `tools/`: Node scripts, never uploaded.

## Running and checking

- Play: `node tools/serve.mjs`, then http://127.0.0.1:8765/ (`?seed=N&size=small|medium|large`).
  In the desktop app's browser pane: `preview_start` with name `game`.
- After any sim change: `node tools/headless.mjs` (exits 1 on failure).
- See terrain without a browser: `node tools/map-preview.mjs <seed> <size> <outdir>`,
  then read the PNGs.
- In the pane, `window.UA` exposes `world`, `camera`, `renderer`, `minimap`,
  `selection`, `input`, `hold(true)`, `step(n)`, `draw()`, `select(ids)`,
  `order(x, y, queue)`, `screenOf(id)` and `fmathFingerprint()` for scripted
  checks. The pane throttles frames when hidden, so hold the loop and drive it
  with `step`/`draw`; don't trust timing measured there. The `computer` tool's
  `left_click_drag` and `right_click` (with `modifiers: "shift"`) reach the game.
