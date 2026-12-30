# Heavy Rotation: notes for Claude

The folder and the repository still have the working title, Unnamed Annihilation.

A browser RTS in plain ES-module JavaScript: no build step, no dependencies.
`DESIGN.md` is the game, `TODO.md` the milestones, `WORKLOG.md` the history.

## Layout

- `game/` is the whole game, and the only folder that goes on the website: copy it
  to `C:\Users\Admin\Sites\matthewcarven\site\games\heavy-rotation\`. Matthew does the
  upload, with WinSCP.
  - `src/sim/`: the simulation. DOM-free and deterministic; the rules are at the
    top of `constants.js` (no `Math.random`, no engine-rounded `Math.sin` etc.;
    use `fmath.js`, whose angles are integers, 65,536 a turn). `headless.mjs`
    scans these files, and `src/ai/`, for banned calls.
    - `defs.js` units, weapons, movement classes and the wreck numbers; `grid.js` per-class
      passability and clear walking lines; `flowfield.js` pathing; `formation.js`
      slots; `movement.js` steering and collisions; `combat.js` targets, turrets,
      shots, damage and death (runs after movement); `shields.js` Bell Jars and their domes; `missiles.js` Sunfalls and what a Parasol sends up (`world.missiles`, everybody's to see); `answer.js` idle units going after
      whoever hurt them; `rifts.js` the Rift vents (`world.rifts`): who holds which, and what it pays; `wind.js`; `common.js` small shared questions (`idle`, `finished`,
      `standsAt`); `buildings.js` where things may
      go and who helps whom; `economy.js` income, spending and stalls;
      `construction.js` builders and factories (runs after combat); `wrecks.js` what lies
      about, who goes for which wreck, and stripping one for a mark (`world.wreckage`; the Alloy
      builders take out is shared in `economy.js`); `sight.js` fog, radar and jamming (below); `repath.js` keeps orders walkable when
      buildings change; `ending.js` winning and losing (`world.over`); `world.js` commands (listed at its top)
      and the tick. Buildings are in `world.buildings`, not `world.entities`;
      `world.byId` (a Map: `byId.get(id)`) finds both. `world.tally[team]` counts what the result page shows. Wrecks have ids of their own: `world.wreck(id)`.
    - With `new World({ fog: true })` each side knows only what its own can see. `world.known(team)` is the world as one side knows it (without fog, or once the game is
      over, the world itself): `entities`, `buildings` (remembered ones too, as they were), `blips`, `byId`, `wrecks`. The screen, the sounds and the opponent read that and
      never the world itself, or the fog leaks; so does anything in the sim that answers a player, such as `canPlace`.
    - Tech level 2 is `tier: 2` in `BUILDING_DEFS`, and the Crucible `tier: 3`; only the two Advanced Builders have those in `builds`. `lot` is the tab they're in on the panel.
      What makes missiles has `loads`, not `builds`: `makesOf(type)` covers both.
      Costs, incomes and stores are all `{ alloy, power, isotope }`. Giants are the movement class `walker` (over Barricades, up steeper slopes, a field of their own), the Groundswell `crawler`. Turrets take `attack`, `bombard` and `stop` (`b.fireAt`), and `holdFire` with `on` (`b.holdFire`): nothing by their own choice. Synthesizers take `switch` with `on` (`b.off`).
    - A new field on a unit or a building is missing in older saves: let `undefined` mean the usual, and put it in `checksum()` only when it's something else, or those saves (and replays) no longer add up and are refused.
    - Nothing outside the sim changes units: the UI calls `world.submit(cmd)`,
      applied at the next tick and kept in `world.commandLog` for replays.
  - `src/ai/`: the computer opponent, by the sim's rules (deterministic, no DOM). `new Opponent(world, team, 'easy' | 'normal' | 'hard' | 'spin')`,
    then `think()` once before every `world.step()`. It acts only through `world.submit`, for its own side, and gets nothing for free.
    Its parts read `mind.world`, the world as its side knows it. `late.js` is what Isotope goes on and what answers the enemy's; `ducking.js` gets everybody out from under a Sunfall, and every order goes past its `allow`. `opponent.js` lists the other files at its top. How a level plays is numbers in `levels.js`, each explained there; start with those.
    `spin` is Full Spin, the level above Hard: its numbers were bred, not chosen (`docs/bred.md`), and it has temperaments of its own (`tempersOf(level)`).
    Against it the player starts with two extra builders: `help` in `LEVELS`, handed to the world as `extras` (by team) by `main.js`. Games between opponents don't have them.
  - `src/save/`: saving a game and taking it up again. `freeze.js` turns the world, the opponent and all that hangs on them into bytes and back, `known.js` has the classes and constants a save refers to by name, `game.js` what the page calls
    (and Node), `shelf.js` keeps them in the browser (IndexedDB). What lasts from one tick to the next in `src/sim/` and `src/ai/` has to be plain data, typed arrays with a buffer each, Maps, Sets or a class in `known.js`: no functions (`Opponent.startAfresh`
    drops the few there are). After any change to those three folders: `node tools/stamp.mjs`, which writes `stamp.js`, so that saves can tell which version they're from. The `save` checks fail if either was forgotten.
  - `src/render/`: drawing. `terrainPaint.js` stays DOM-free so Node can use it.
    `units.js` is the unit artwork (hull and turret apart), `buildings.js` the building
    artwork, `wrecks.js` wrecks and rubble (baked), their outlines, circles and labels,
    `bases.js` sites, gun tops, joined walls, beams, links and the placing ghost (building
    art has `body` baked, `live` every frame and `top` for guns; `renderer.ui.hover` is `{ id, kind }`), `minimap.js` the
    minimap, `domes.js` Bell Jars' domes, `missiles.js` Sunfalls, their rings and the aim, `fog.js` the dark, over the ground, wrecks and buildings and under the units, `mapPaint.js`, `mapPicture.js` and `mapWorker.js` the small map on the start page, `effects.js` shots, fire, smoke and scorch: it's fed `world.events`
    after every step and runs on simulation time.
  - `src/ui/`: input, selection, `placing.js` (and the Barricade line), `sweep.js`
    (the Reclaim and Salvage tools), `panel.js` (build menu; fighting units have a panel too),
    `topbar.js` (Alloy, Power, what guns draw, wind), `hud.js` (menu, pause, speed and clock; Prime, idle builders, army),
    `finding.js` (their keys), `alerts.js` (warnings), `tips.js` (hints for a first game), `coming.js` (what orders given while paused
    will look like), `ending.js` (the banner when a game ends): all UI state, never in the sim; and `sound.js`
    (synthesized, from the same events; starts on the first click or key).
    - Pages lie over the game (`pages.js`, `pages.css`): `menu.js` the start page, with `demo.js` behind it; `gamePages.js` the
      game menu and the result; `savesPage.js` the saved games; `controls.js` every key and click. A new key goes in there too.
    - `options.js`: the title (`TITLE`; also `<title>` in `index.html`), the choices, the address and what's remembered.
- `tools/`: Node scripts, never uploaded.

## Running and checking

- Play: `node tools/serve.mjs`, then http://127.0.0.1:8765/ (`?seed=N&size=small|medium|large&foe=easy|normal|hard|spin|none&start=prime|army&fog=on|off`
  starts that game straight away; without `seed` it's the start page).
  In the desktop app's browser pane: `preview_start` with name `game`.
- After any sim change: `node tools/headless.mjs` (exits 1 on failure). It
  splits into `move`, `combat`, `base`, `t1`, `t2`, `fog`, `rift`, `t3`, `sun`, `wrecks`, `end` and `save` (`node tools/headless.mjs base`), which
  can run side by side: about 30 s together, well over a minute in one go. The last eleven are
  `tools/combat-checks.mjs`, `base-checks.mjs`, `t1-checks.mjs`, `t2-checks.mjs`, `fog-checks.mjs`, `rift-checks.mjs`, `t3-checks.mjs`, `missile-checks.mjs`, `wreck-checks.mjs`, `end-checks.mjs` and `save-checks.mjs`. After changing a weapon, read its `duel` and
  `rotary` lines, update the table in `DESIGN.md`, and measure `AGAINST` and `EDGE` again (`tools/trials.mjs`, below). After changing `RECLAIM_RATE` or `SALVAGE`, read the `field` line of `wrecks`:
  what a battle leaves, and how long either side of it takes.
- After a change to the opponent, a weapon or a price: `node tools/headless.mjs ai` (`tools/ai-checks.mjs`) as well. Whole games, a minute
  with six workers, so not beside the others. Read its `levels` and `idle` lines.
- Opponents against each other: `node tools/match.mjs hard normal --size small --seeds 1-30 --jobs 6` (options at its top; `--watch`
  tells one game minute by minute). Twelve games show only a gross difference: use 30 or more, on seeds not tuned on. How it is for a
  person is another matter: see how its attacks grow against an opponent whose `army.launch` does nothing.
  `hard:heavy=2,siege=0` is a level with some of its numbers changed; `hard:masters=0` never goes for tech level 2; `hard:needle=3` likes to make Needles.
  Games there are played in the fog unless told `--fog off`.
- What units are worth, and whether a change to the opponent pays: `node tools/trials.mjs table | mix | units | paired` (at its top). `paired` plays the
  same seeds with and without a change, and says which games it turned round; `units` what each type earned for its price in whole games, which
  isn't what fights on open ground say.
- Breeding numbers for the opponent: `node tools/breed.mjs run | read | numbers | test` (at its top, with how it works). `run` goes on where it was after being stopped, and changes some 60 numbers at once;
  `read` says what each is worth; `test --who spin --foe hard --seeds 9001-9060` plays every map twice, once from either side, as some maps favour one side whoever plays it. Its files go in `breeding/`, which git leaves alone.
  Results count only for the rules and map sizes they were played with. Try whatever wins on all sizes, and see how it does in long games by themselves: half the breeding's are over by minute 13.
- A game somebody played, told minute by minute: `node tools/story.mjs breeding/games/a.json` (at its top). The file comes from Download replay, on the page of saved games and on the result.
- See terrain without a browser: `node tools/map-preview.mjs <seed> <size> <outdir>`,
  then read the PNGs.
- In the pane, `window.UA` exposes `start({ seed, size, foe, start })`, `toStart()`, `game`, `foe` (the opponent), `pause(on)`, `speed(n)`,
  `frame(ms)` (one frame of the real loop), `save(id)`, `saves()`, `load(entry)`, `quickSave()`, `replay()`, `alerts`, `tips`, `pages`, `world`, `known` (the world as the player's side knows it), `camera`, `renderer`, `minimap`,
  `selection`, `input`, `sound`, `armed`, `enemyAttack()`, `hold(true)`, `step(n)`, `draw()`, `select(ids)`,
  `order(x, y, queue)`, `screenOf(id)`, `fmathFingerprint()`, and for bases `armBuild(type)`,
  `aim(x, y)`, `place(x, y)`, `make(type, count)`, `armLaunch()` and `launch(x, y, more)` for Sunfalls, `rightClick(x, y)`, `under(x, y)` (what a right-click would do),
  `drawLine(x0, y0, x1, y1, queue)` for Barricades, `tab()` for the other tech level's buildings,
  `armSweep('reclaim' | 'salvage')`, `clickWreck(x, y, queue)`, `dragCircle(x0, y0, x1, y1, queue)` and `tellAt(x, y)` for wrecks,
  `scrap()` (twice) and `scrapping` for scripted checks. Points are world coordinates.
  The pane throttles frames when hidden, so hold the loop and drive it
  with `step` (silent; the opponent thinks too) and `draw`; don't trust timing measured there, and leave a
  break between calls when timing `draw`, or it measures the canvas queue. The `computer` tool's
  `left_click_drag` and `right_click` (with `modifiers: "shift"`) reach the game; a drag never sends Shift.
