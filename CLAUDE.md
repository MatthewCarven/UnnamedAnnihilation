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
    - `defs.js` units, weapons, movement classes and the wreck numbers; `grid.js` per-class
      passability and clear walking lines; `flowfield.js` pathing; `formation.js`
      slots; `movement.js` steering and collisions; `combat.js` targets, turrets,
      shots, damage and death (runs after movement); `answer.js` idle units going after
      whoever hurt them; `wind.js`; `common.js` small shared questions (`idle`, `finished`,
      `standsAt`); `buildings.js` where things may
      go and who helps whom; `economy.js` income, spending and stalls;
      `construction.js` builders and factories (runs after combat); `wrecks.js` what lies
      about, who goes for which wreck, and stripping one for a mark (`world.wreckage`; the Alloy
      builders take out is shared in `economy.js`); `repath.js` keeps orders walkable when
      buildings change; `world.js` commands (listed at its top)
      and the tick. Buildings are in `world.buildings`, not `world.entities`;
      `world.byId` finds both. Wrecks have ids of their own: `world.wreck(id)`.
    - Nothing outside the sim changes units: the UI calls `world.submit(cmd)`,
      applied at the next tick and kept in `world.commandLog` for replays.
  - `src/render/`: drawing. `terrainPaint.js` stays DOM-free so Node can use it.
    `units.js` is the unit artwork (hull and turret apart), `buildings.js` the building
    artwork, `wrecks.js` wrecks and rubble (baked), their outlines, circles and labels,
    `bases.js` sites, gun tops, joined walls, beams, links and the placing ghost (building
    art has `body` baked, `live` every frame and `top` for guns; `renderer.ui.hover` is `{ id, kind }`), `minimap.js` the
    minimap, `effects.js` shots, fire, smoke and scorch: it's fed `world.events`
    after every step and runs on simulation time.
  - `src/ui/`: input, selection, `placing.js` (and the Barricade line), `sweep.js`
    (the Reclaim and Salvage tools), `panel.js` (build menu; fighting units have a panel too),
    `topbar.js` (Alloy, Power, what guns draw, wind): all UI state, never in the sim; and `sound.js`
    (synthesized, from the same events; starts on the first click or key).
- `tools/`: Node scripts, never uploaded.

## Running and checking

- Play: `node tools/serve.mjs`, then http://127.0.0.1:8765/ (`?seed=N&size=small|medium|large`).
  In the desktop app's browser pane: `preview_start` with name `game`.
- After any sim change: `node tools/headless.mjs` (exits 1 on failure). It
  splits into `move`, `combat`, `base`, `t1` and `wrecks` (`node tools/headless.mjs base`), which
  can run side by side: about 25 s together, over a minute in one go. The last four are
  `tools/combat-checks.mjs`, `base-checks.mjs`, `t1-checks.mjs` and `wreck-checks.mjs`. After changing a weapon, read its `duel` and
  `rotary` lines, and update the table in `DESIGN.md`. After changing `RECLAIM_RATE` or `SALVAGE`, read the `field` line of `wrecks`:
  what a battle leaves, and how long either side of it takes.
- See terrain without a browser: `node tools/map-preview.mjs <seed> <size> <outdir>`,
  then read the PNGs.
- In the pane, `window.UA` exposes `world`, `camera`, `renderer`, `minimap`,
  `selection`, `input`, `sound`, `armed`, `enemyAttack()`, `hold(true)`, `step(n)`, `draw()`, `select(ids)`,
  `order(x, y, queue)`, `screenOf(id)`, `fmathFingerprint()`, and for bases `armBuild(type)`,
  `aim(x, y)`, `place(x, y)`, `make(type, count)`, `rightClick(x, y)`, `under(x, y)` (what a right-click would do),
  `drawLine(x0, y0, x1, y1, queue)` for Barricades,
  `armSweep('reclaim' | 'salvage')`, `clickWreck(x, y, queue)`, `dragCircle(x0, y0, x1, y1, queue)` and `tellAt(x, y)` for wrecks,
  `scrap()` (twice) and `scrapping` for scripted checks. Points are world coordinates.
  The pane throttles frames when hidden, so hold the loop and drive it
  with `step` (silent) and `draw`; don't trust timing measured there, and leave a
  break between calls when timing `draw`, or it measures the canvas queue. The `computer` tool's
  `left_click_drag` and `right_click` (with `modifiers: "shift"`) reach the game; a drag never sends Shift.
