# Unnamed Annihilation: notes for Claude

A browser RTS in plain ES-module JavaScript: no build step, no dependencies.
`DESIGN.md` is the game, `TODO.md` the milestones, `WORKLOG.md` the history.

## Layout

- `game/` is the whole game, and the only folder that goes on the website: copy it
  to `C:\Users\Admin\Sites\matthewcarven\site\games\<name>\`. Matthew uploads it
  himself with WinSCP.
  - `src/sim/`: the simulation. DOM-free and deterministic; the rules are at the
    top of `constants.js` (no `Math.random`, no engine-rounded `Math.sin` etc.).
  - `src/render/`: drawing. `terrainPaint.js` stays DOM-free so Node can use it.
  - `src/ui/`: input.
- `tools/`: Node scripts, never uploaded.

## Running and checking

- Play: `node tools/serve.mjs`, then http://127.0.0.1:8765/ (`?seed=N&size=small|medium|large`).
  In the desktop app's browser pane: `preview_start` with name `game`.
- After any sim change: `node tools/headless.mjs` (exits 1 on failure).
- See terrain without a browser: `node tools/map-preview.mjs <seed> <size> <outdir>`,
  then read the PNGs.
- In the pane, `window.UA` exposes `world`, `camera`, `renderer`, `hold(true)`,
  `step(n)` and `draw()` for scripted checks. The pane throttles frames when
  hidden, so don't trust timing measured there.
