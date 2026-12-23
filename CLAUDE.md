# Unnamed Annihilation: notes for Claude

A browser RTS in plain ES-module JavaScript: no build step, no dependencies.
`DESIGN.md` is the game, `TODO.md` the milestones, `WORKLOG.md` the history.

## Layout

- `game/` is the whole game, and the only folder that goes on the website: copy it
  to `C:\Users\Admin\Sites\matthewcarven\site\games\<name>\`. Matthew does the
  upload, with WinSCP.
  - `src/sim/`: the simulation. DOM-free and deterministic; the rules are at the
    top of `constants.js` (no `Math.random`, no engine-rounded `Math.sin` etc.;
    use `fmath.js`, whose angles are integers, 65,536 a turn). `headless.mjs`
    scans these files for banned calls.
    - `defs.js` units, weapons and movement classes; `grid.js` per-class
      passability and clear walking lines; `flowfield.js` pathing; `formation.js`
      slots; `movement.js` steering and collisions; `combat.js` targets, turrets,
      shots, damage and death (runs after movement); `buildings.js` where things may
      go and who helps whom; `economy.js` income, spending and stalls;
      `construction.js` builders and factories (runs after combat); `repath.js` keeps
      orders walkable when buildings change; `world.js` commands (listed at its top)
      and the tick. Buildings are in `world.buildings`, not `world.entities`;
      `world.byId` finds both.
    - Nothing outside the sim changes units: the UI calls `world.submit(cmd)`,
      applied at the next tick and kept in `world.commandLog` for replays.
  - `src/render/`: drawing. `terrainPaint.js` stays DOM-free so Node can use it.
    `units.js` is the unit artwork (hull and turret apart), `buildings.js` the building
    artwork, `bases.js` sites, beams, links and the placing ghost, `minimap.js` the
    minimap, `effects.js` shots, fire, smoke and scorch: it's fed `world.events`
    after every step and runs on simulation time.
  - `src/ui/`: input, selection, `placing.js`, `panel.js` (build menu), `topbar.js`
    (Alloy and Power): all UI state, never in the sim; and `sound.js`
    (synthesized, from the same events; starts on the first click or key).
- `tools/`: Node scripts, never uploaded.

## Running and checking

- Play: `node tools/serve.mjs`, then http://127.0.0.1:8765/ (`?seed=N&size=small|medium|large`).
  In the desktop app's browser pane: `preview_start` with name `game`.
- After any sim change: `node tools/headless.mjs` (exits 1 on failure). It
  splits into `move`, `combat` and `base` (`node tools/headless.mjs base`), which
  can run side by side: about 20 s together, 40 s in one go. The last two are
  `tools/combat-checks.mjs` and `tools/base-checks.mjs`. After changing a weapon, read its `duel` and
  `rotary` lines, and update the table in `DESIGN.md`.
- See terrain without a browser: `node tools/map-preview.mjs <seed> <size> <outdir>`,
  then read the PNGs.
- In the pane, `window.UA` exposes `world`, `camera`, `renderer`, `minimap`,
  `selection`, `input`, `sound`, `armed`, `enemyAttack()`, `hold(true)`, `step(n)`, `draw()`, `select(ids)`,
  `order(x, y, queue)`, `screenOf(id)`, `fmathFingerprint()`, and for bases `armBuild(type)`,
  `aim(x, y)`, `place(x, y)`, `make(type, count)`, `rightClick(x, y)` for scripted checks. The pane throttles frames when hidden, so hold the loop and drive it
  with `step` (silent) and `draw`; don't trust timing measured there, and leave a
  break between calls when timing `draw`, or it measures the canvas queue. The `computer` tool's
  `left_click_drag` and `right_click` (with `modifiers: "shift"`) reach the game.
