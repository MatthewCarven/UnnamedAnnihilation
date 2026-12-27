# M5 step 2: fog, radar and jamming

In progress (2026-12-28). What works, the rules as built, and what is left.

## The rules

- **Sight.** Everybody sees so far round himself (`sight` in `defs.js`), hills permitting. A side
  sees what any of its own do. The land itself is known to all from the start; only who is on it is hidden.
- **Hills** hide what is behind them, from both sides. From up on one there is more to see. On an
  ordinary map 8% of what is within 420 is behind something.
- **Radar** marks whoever is in its circle, hills or no hills: that somebody is there, not who.
  Marks move once a second. Radar Mast 1,500 (5 Power a second), Long-range Radar 3,200 (25).
- **Jammers** keep their own side off the enemy's radar near them, not out of plain sight. Murk 480 (8), Jammer Tower 760 (30).
- **Power** for radars and jammers comes after the guns and before anything being built. If there isn't
  enough, all of a side's go off for two seconds and then try again.
- **Giving yourself away.** Whoever hits something shows as a mark to whoever it hurt, for five seconds, radar or not. Not beside a jammer.
- **Memory.** A building that has been seen stays on the map as it was, until somebody looks again. Wrecks stay once seen.
- **Guns** shoot at what somebody on their side sees. Lobbed fire also goes at marks and remembered buildings; at a mark it lands wide.
- **Orders** can be given on marks and remembered buildings. Whoever goes after somebody who has gone looks where he last was, and leaves it at that.
- **Building** on ground where an unseen enemy building stands is allowed until the builder gets there and finds out.
- When the game is over, everybody sees everything.
- Fog is a choice on the start page, on unless turned off. Without it there are no radars or jammers to build.

## New things

- **Needle** (Advanced Bot Yard, 260): beam, range 520, 190 damage every 4.2 s. Sees 460, so it needs somebody to see for it.
- **Volley** (Heavy Motor Yard, 350): eight missiles in a row, range 1,050, half as good again against buildings and poor against anybody who moves.
- **Murk** (Heavy Motor Yard, 180): no gun, a jammer on wheels.
- **Radar Mast** (110, tech level 1, key T), **Long-range Radar** (420), **Jammer Tower** (360), **Advanced Bot Yard** (700).

## How it is built

- `sim/sight.js`: who sees what, one bit for each side on every unit, building and wreck; `world.known(team)` is the
  world as one side knows it, and without fog the world itself. The screen, the sounds and the opponent read only that.
- `render/fog.js`: the dark, one dot a tile, blurred and eased.
- `ai/intel.js`: what the opponent remembers of units out of sight, marks on the move, where the Prime may be, and what nobody has looked at lately.
  `ai/scout.js`: somebody fast who goes and looks.
- `tools/fog-checks.mjs`: `node tools/headless.mjs fog`. `tools/match.mjs` plays in the fog unless told `--fog off`.

## Where it stands

- All parts of the checks pass but one line of `ai`: in one game (Normal against Normal, seed 20) a store was full for 111 s.
- In the fog, small maps, seeds 501 to 524: Hard beat Normal 23 to 1, Normal beat Easy 24 to 0, and Normal against Normal always ended (8 to 16, median 25:51).
- 300 units on the move cost 0.4 ms a tick for sight.

## What is left

1. The full store above.
2. The Needle and the Volley lose to everything their price in the open (they're better behind others, and against towers):
   see `node tools/trials.mjs units` in whole games, and raise them if they don't earn their price there either.
3. The opponent never builds an Advanced Bot Yard yet, so it makes no Needles.
4. Its scouts die nearly every time, one every 40 seconds: keep further from guns, or wait longer before the next.
5. Does radar, a scout or a jammer pay? `trials.mjs paired hard hard:scouts=0` and so on, 30 games or more. Medium and large maps too.
6. Checks for the opponent in the fog: it never reads what its side can't see, finds a Prime that has moved, scouts, uses its radar.
7. In the browser: the start page with one more choice in it, at small sizes too; the panel for each new thing; tips; a whole game; a remembered building; the end lifting the fog.
8. `DESIGN.md` (weapon table, decisions, levels), `CLAUDE.md` (layout, checks), `WORKLOG.md`, `TODO.md`; then the website folder.
