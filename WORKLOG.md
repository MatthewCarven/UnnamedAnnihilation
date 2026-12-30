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

- Two placeholder names (the light tank and the scout buggy) matched units in an
  existing game, one was part of a building's name and one was a letter off a unit.
  Those four were renamed, and three more as a precaution. Renamed
  everywhere, code and docs: the light tank is now the Anvil, the scout buggy the
  Gadfly, the laser sniper the Needle, the jammer vehicle the Murk, the T3 factory
  the Crucible, the heavy tank the Slab, the T3 assault walker the Ironback.
- Only the names changed: same stats, same movement, same art (already our own).
- Rule from here on: check a new name against existing RTS games before using it.

## 2026-12-23 — M2 combat

- Weapons are rows in `sim/defs.js`; the three gatlings are the single-barrel row
  copied, with a `rotary` block and lighter, faster, looser shots. New units:
  Chatter, Stovepipe, Riveter, Howler, Drumfire. Each side now starts with 18:
  the Prime, 4 Troopers, 2 Chatters, 2 Stovepipes, 2 Gadflys, 3 Anvils,
  2 Riveters, a Howler and a Drumfire.
- `sim/combat.js` runs after movement: targets, turrets and triggers for every
  unit, then shots, then all the tick's damage at once. New commands:
  attackMove, attack, stop, surge. Health, turrets, spin, heat, shots,
  wrecks and the RNG state are all in the checksum.
- Muzzle heights came from measuring how often terrain blocks a flat shot between
  random passable points on eight medium maps: at 8 units up, 77% of 200-unit
  shots are clear; at 12 to 16, about 90%.
- Balance was tuned on a flat-ground bench of duels and group fights. First try:
  troopers beat tanks at equal cost and gatlings lost every equal-cost fight.
  Tanks got tougher, single barrels a bigger, slower first shot, gatlings more
  damage and health. Now troopers and stovepipes are roughly even with Anvils at
  equal cost, and troopers beat stovepipes.
- Checks (`tools/combat-checks.mjs`): ridges against straight and lobbed shots,
  landing accuracy, range from high ground, leading, friendly fire, splash
  falloff, mutual kills, blasts, wrecks, rotary timing against the numbers in the
  row, single-against-rotary duels, every order, turret limits, six whole
  battles, fairness, a replayed battle, and speed. 40 deliberate breakages
  caught. A Howler is kept from firing on the move in two places, so breaking
  either one alone goes unnoticed; breaking both doesn't.
- M1's crossing, wall and speed checks run with `combat: false`, because the two
  squads meet halfway and would fight. The crossing limit went from 150 s to
  175 s for the slower artillery trucks (last in at 152 s on seed 2).
- Fairness over 4,000 mirrored battles, 44 drawn: team 0 won 1,977, the west side
  1,940, the side listed first 1,970, of 3,956. The regular run does 200.
- Speed: 200 units fighting, 378 shots a second and 131 in the air, 0.38 ms a tick.
- Client: hull and turret drawn apart, five new silhouettes, gatling barrels
  that roll as they spin, health, heat and spin bars, range rings, wrecks in the
  unit's own burnt-out shape. Effects are worked out from their age, so there's
  nothing to update per frame. Sound is all WebAudio.
- Browser pane, with real mouse and keys: attack, queued attack, attack-move (plain
  and queued), stop, Surge Shot and its recharge message, mute, and the K key.
  Drawing 236 units with about 200 shots up takes 2.4 ms (median). Sound was
  measured through an analyser, not heard: at most 25 voices, silent when muted.
  No console errors.

## 2026-12-23 — M2 reviewed

- Headless checks rerun, all passing. In the browser, with real mouse and keys:
  box select, attack-move, right-click attack, stop, the Surge Shot and its
  recharge message, and the enemy-squad key. No console errors.
- Renamed after a search found the old names in other RTS games: the rocket bot is
  the Stovepipe, the light gatling tank the Riveter, the Prime's big shot the Surge
  Shot. A search for the first two new names found nothing; Surge Shot wasn't searched.
- Not tested: the game running in real time (the browser pane stayed hidden and drew
  no frames, so it was stepped by script) and how it sounds.

## 2026-12-23 — resources settled

- Matthew confirmed the three resources: Alloy, Power and Isotope. Still open: air
  units, factions and the name.

## 2026-12-23 — three borrowed ideas

- Matthew liked all three suggested mechanics, neighbour bonus first: buildings that
  touch help each other, wrecks that upgrade a gun, vents you capture and hold.
  First-draft rules and numbers are in `DESIGN.md`; nothing is built yet.
- M3 is split into three steps in `TODO.md`. The neighbour bonus is in step 1,
  salvage in step 3. Capture and hold waits for Isotope in M5.

## 2026-12-23 — M3 step 1: bases and the neighbour bonus

- Built by two agents working at once to one spec (`docs/m3-step1.md`): one the
  rules, one the screen. Neither had to change the other's files.
- New: Alloy and Power flowing, with a shared stall; the Prime builds Extractors,
  Solar Arrays, Silos, Batteries and Bot Yards; yards make Troopers and Chatters;
  buildings block the way and can be shot; the neighbour bonus, shown while placing.
  The enemy starts with a small base.
- Numbers changed after a scripted trial opening. Solar Arrays made 20 Power and the
  Prime 20, and Power sat full for five of the first six minutes, so saving it was
  worth nothing. At 8 and 10, the same build order makes 57 bots in eight minutes
  with the base packed and 44 with it spread out. Starting room went from 1,000 to
  1,500, because full stores were wasting income from the first second.
- Checks: all passing. Two 450 s games replay to the same checksums; two mirrored
  sides stay equal; 205 units among 60 buildings take 0.6 ms a tick, 11.6 at worst.
  75 deliberate breakages: 70 caught at first, and the other five after more checks.
- Browser, with real mouse and keys: placing, queueing, refusals, the Bot Yard's
  menu, rally point, and the enemy attack. No console errors. Still stepped by script,
  so nobody has seen it at full speed or heard the new sounds.
- `headless.mjs` now splits into three parts that can run side by side.

## 2026-12-23 — M3 step 2: the rest of T1 building

- Built like step 1: two agents at once, rules and screen, from one spec
  (`docs/m3-step2.md`), then reviewed, tuned and played by Claude.
- New: idle units answer fire; Builder Bots and Rovers that build, repair and speed up
  factories; the Motor Yard and its tanks; wind and geothermal Power; Pulse Towers,
  Spinner Posts and Barricades (drag to draw a line); scrapping your own buildings;
  gatlings, Pulse Towers and the Surge Shot run on Power, and guns get it first. The
  enemy's base starts with two turrets.
- The attack that used to flatten an idle base: held on 0 of 12 maps before, on 2 with
  the rule as first written, and on all 12 once idle artillery answers too.
- Tuned with trial battles at equal Alloy. Turrets were outranged by most squads, and
  Chatters lost to Troopers even with full Power. Changed: Pulse Tower range 300 to 330
  and Power a shot 30 to 20; Spinner Post range 255 to 275; Chatter range 185 to 195,
  damage 3.5 to 3.7, health 150 to 165.
- Openings, on four maps: two Builder Bots helping one yard make about as big an army by
  ten minutes as a second yard does. Left as they were.
- Checks: a fourth part, `t1`. All four pass. The agent made 116 deliberate breakages: 111
  were properly caught at first and the other five after sharper checks; six more after the
  tuning were caught too. The checks now read the Pulse Tower's numbers from `defs.js`.
- Browser, with real mouse and keys: a Geothermal Tap and a queued Extractor built, a
  building repaired, two scrapped at once for the right refund, the K attack beaten by
  an idle squad that then went home, guns short of Power. No console errors.
- Still not seen at real speed, and nobody has heard the new sounds.

## 2026-12-23 — M3 step 3: wrecks, and M3 is done

- Built like steps 1 and 2: two agents at once, rules and screen, from one spec
  (`docs/m3-step3.md`), then reviewed, tuned and played by Claude.
- New: builders reclaim wrecks for Alloy (right-click, or R); fighting units strip them for
  a better gun (V), up to three marks, which show on the gun; either for one wreck or for
  all in a circle; builders clear wrecks off a site before they build. Wrecks are now baked
  pictures: 1,000 in view went from 13.3 to 1.2 ms a frame.
- Tuned: a mark went from +10% to +20% damage. At 10% it hardly paid for the Alloy it cost.
  The trials are in `DESIGN.md`.
- Not settled: whether the two are worth choosing between. After most battles there are
  enough wrecks for both.
- Checks: a fifth part, `wrecks`. All five pass. The agent made 119 deliberate breakages: 103
  were caught at first, 14 more after sharper checks, and 2 were judged harmless. Eight more
  after the tuning were all caught. One older check is a little looser: both kinds of turret
  must now shoot in at least one of the two long games, not in each.
- Browser, with real mouse and keys: seven units stripped 21 wrecks from one drag; two
  builders reclaimed nine for exactly the Alloy that was in them; a full store made them wait;
  a Motor Yard went up where two wrecks had been. No console errors. That turned up one fix:
  the label for a site with wrecks on it now says when the store has no room.
- Still not seen at real speed, and nobody has heard the sounds.

## 2026-12-23 — M4 step 1: an opponent, and a game that ends

- M4 is split in two: this, and getting it ready for the site. Rules by Claude first
  (`docs/m4-step1.md` is the spec), then two agents at once, opponent and screen, reviewed,
  tuned and played by Claude. Matthew sent playing notes straight to the opponent's agent.
- New: lose your Prime and you lose; giving up; tallies. A computer opponent on three levels
  that plays by the player's rules. A start page, a game menu, pause (orders still work), three speeds,
  warnings with a key to go there, hints for a first game, and a result page.
- Browser's Back used to leave the site and lose the game. It now asks, and goes to the start page.
- Two builders, each standing where the other was to build, waited for ever. Fixed; the opponent found it.
- Matthew's notes for the opponent: time to build before the first attack, attacks that grow by 40%, soft targets
  first, defenders only where they can be in time, a Prime that backs off early, no stopping for wrecks. They
  also cured even games that never ended.
- Then measured from a person's side, against an opponent that builds and defends but never attacks. Easy's
  first attack was its whole army, 50 units at 12 minutes, in two of three games: win rates between computers hadn't
  shown it. Now Easy and Normal send small attacks first and press later. Figures in `DESIGN.md`.
- Checks: two more parts, `end` and `ai`. All pass. The rules' 22 deliberate breakages were all caught in the end, four of them only after
  a sharper check.
  Of 29 in the opponent, 28 were caught at first, but five of those only through some side effect; sharper scenes now catch
  all 29 for what they are.
- One of those scenes found a real fault: choosing where to run to, the Prime counted itself as a friend standing there, so where it was
  looked safest and it often stayed. Fixed, and it no longer changes its mind half way.
- Browser, with real mouse and keys: whole games won, lost and given up; both starts; a warning and the way to it; an
  attack on Easy's base with equal numbers, which failed as it should. No console errors.
- Still not played by a person, seen at real speed or heard.

## 2026-12-24 — first game by a person

- Matthew played Easy: too easy for Matthew, but a good starting point for completely new players. It stays as it is.
  Normal and Hard next.
- Matthew asked to slow time down, for giving lots of orders early on. `[` and `]` now go through ¼×, ½×, 1×, 2× and 3×; T is
  free again. The button goes through them too.
- Checked every name against other strategy games (`docs/names.md`). Ten of the planned T2 and T3 names are taken, Shredder by
  Total Annihilation itself; in the game now, only Howler and Drumfire are worth changing. Nothing renamed yet.
- Matthew took all twelve suggestions. Renamed in the code (types too, not just what's on screen), the checks and the plans:
  Howler is Highball and Drumfire is Drumroll; the other ten aren't built yet.
- Matthew played Hard: it really is hard, and what costs you the game is letting the economy stall.
- The game has its name: **Heavy Rotation** (Matthew). On the start page, the browser tab and in the notes; the folder here and the
  repository keep the old one. On the site it goes in `games/heavy-rotation/`.
- Copied `game/` as it was at 3fe4c14 into the site's `games/heavy-rotation/` (69 files, 838 KB) and played it from there through the
  site's own server: everything loads. Not uploaded, and no card on the Games page yet. Copy it again after any change to `game/`.
- The site's Games page has a card for it, with a six-barrelled logo, and its About page lists it. Committed in the site's own repository; not uploaded.

## 2026-12-24 to 27 — M5 step 1: tech level 2 and the big guns

- M5 is split in three: this, then fog, radar and jamming, then Isotope. `docs/m5-step1.md` has the rules.
- New: Advanced Builders, the Heavy Motor Yard (Slab, Millstone, Highball, Drumroll), Limelight, Turnstile, Longreach, Downpour, Deep Extractor
  and Fusion Plant; turrets take orders; tabs in the build panel; and an opponent that uses all of it.
- Most of the time went into making it worth it. Going for tech level 2 at the first chance, Hard lost 59 of 60 to itself without. What was wrong, in the
  order it came out:
  - It paid for a yard in the middle of a fight. Now it goes when it's ahead, stays home behind more turrets meanwhile, and isn't put off by the first setback.
  - It wouldn't touch tech level 2 unless it was ahead, not even with a full store: two of them sat on 5,500 Alloy for 15 minutes, to a draw. Now spare
    Alloy always goes there, and with that the same game ended at 21 minutes.
  - Given the yard for nothing at 8 minutes it still didn't win more. The heavy tanks were hardly better for their price than Anvils. Slab: 1,500 to 1,800
    health and 115 to 170 damage; Millstone: 2,100 to 2,600 and 22 to 30; both heavy towers sturdier to match.
  - Highballs earn three times their price in whole games, behind a front line, though on open ground they lose to nearly everything. It makes more of them.
  - It never built a big gun on a medium map: from its own side nothing was in reach. Now it goes up to 55% of the way, if its army holds the ground.
- On maps it wasn't tuned on: Hard against Hard without tech level 2, 32 to 28 on small and 18 to 12 on medium; the same for Normal, 25 to 5; Hard beat Normal 29 to 1 and Normal
  beat Easy 30 to 0. Normal against itself went 14 to 16, and every game had a winner.
- Easy stays as Matthew left it: it waits 25 minutes before tech level 2, and its small attacks no longer end with a heavy tank because one stood nearest.
- Checks: a new part, `t2`. All eight pass. The check on Easy's attacks counted reinforcements as attacks, and missed those still under way at the end. New: `tools/trials.mjs`.
- Browser: a Deep Extractor over an Extractor, both tabs, orders for turrets, all three factories and the Controls page at 1024×640, Hard against somebody who stands still, and
  Hard against Hard to 21 minutes. No console errors. The wider build panel covered the end of the Power bar; the bar moves over now.
- Not heard, and not seen at real speed.

## 2026-12-28 — M5 step 2: fog, radar and jamming

- `docs/m5-step2.md` has the rules, how it's built and what was measured; the decisions are in `DESIGN.md`. Committed in two halves, with a break between.
- Without fog the old rules are as they were: the older checks pass, with the new types added to their lists and another seed for one
  random game (10 to 14: the new choices changed its dice).
- The opponent's first scouts died within 15 to 30 seconds. Now they turn away from whoever could shoot them and mostly last one to three minutes.
- A winning side used to go on counting units long dead (5,071 Alloy's worth believed, 571 there) and held back. Whoever isn't there when it looks at their base now counts for a third.
- A Normal left its store full for 111 s in one game. Its base was being overrun: builders dead, factories falling. The check now leaves out a base that is down
  to 70% of what it was.
- Needles and Volleys looked weak in fights on open ground, and in whole games turned out to be among the best for their price, so they stay as
  they are. Hard with a greater liking for them won no more games: 0 of 16 for the better, 4 for the worse.
- Scouts and radar, or Murks and jammers, taken away from Hard: no difference between two computers in 24 and 36 pairs of games. They're there for people to play with and against.
- A Normal kept a big army at home for seven minutes: each attack is to be 40% bigger than the last, and after six of them that was more than an army may have. Now it's
  capped at a full army, and after a long wait the badly hurt go along, who used to stay home for good and fill it up. Not the fog's doing; step 1 had it too.
- On maps it wasn't tuned on, in the fog: Hard beat Normal 29 to 1 on small and 16 to 0 on medium, Normal beat Easy 30 to 0 and 16 to 0. Normal against itself: 23 to 20, 3 without an end.
- Slip: `weapon.min` for `weapon.minRange` had scouts running from artillery a thousand away. Found by reading the change again; there's a check for it now.
- Start page: with one more choice it no longer fitted a window 640 high. It does now, closer together. The Controls page has a note on seeing.
- Browser: panels, circles, the placing ghost, no-Power signs, a building remembered after it was gone, a whole game against Hard with the fog lifting at the end, and a game without fog. Not
  heard, and not seen at real speed.

## 2026-12-28 — M5 step 3: Isotope and the first giants

- `docs/m5-step3.md` has the rules, how it's built and what was measured. The first two units of tech level 3 came along, because nothing before them costs any
  Isotope and it would only have piled up.
- Matthew asked for 1,000 more Alloy and Power to start with. Everybody has 2,000 of each now, and room for 2,500.
- Prices took the most time. At 2,400 Alloy for a Steeplejack and 2,600 for the Crucible, a computer that went for giants lost 19 of 30 to itself without: it skipped a whole
  army for them. Now they're cheaper in Alloy (1,900, and 1,800 for the Crucible) and dearer in Isotope (500), which is what they should be paid in.
- The Carousel was barely worth its price: no splash, so it shot down a crowd one at a time. Its rounds burst now, over 32 units. The Steeplejack's splash went from 60 to 45.
- What was wrong with the opponent, in the order it came out: its attacks arrived without the giant, counting heads instead of what they were worth; and it began a Crucible long
  before there was Isotope for anything out of it.
- Small squads round the vents cost it nothing: Normal with them won 19 of 30 against itself without, Hard 15 of 30.
- The biggest mistake of all: it sent its only Advanced Builder to the middle of the map for a Tap, before it had made a single Deep Extractor. With those first, going for giants went from
  7 to 16 to 13 to 10 on medium maps.
- Matthew played along, found Normal "insanely difficult" and asked for nothing to get harder for now. Both levels measured against what they were before the step, and eased: `docs/m5-step3.md` has the numbers.
- Side A won 39 of 60 between two Hards at one point, with the old code too. Over the games since then it was even: chance.
- Browser: the Crucible, both giants walking and firing, vents and who holds them, the third tab, the third box at the top at 1024×768. Two texts lay over each other in the build panel;
  fixed. Hard against somebody who stands still, to 21 minutes, on a medium map. No console errors. Not heard, and not seen at real speed.

## 2026-12-28 — Stop shelling and Hold fire

- Matthew asked how to stop a Longreach once it had been given a spot. X did it, but nothing on the screen said so, and there was no way to keep a gun quiet altogether.
- Now the panel of turrets has two buttons, Stop shelling (X) and Hold fire (Y), and a gun that holds its fire has a pause sign at its corner. It still shoots what
  you right-click, then goes quiet again. The rules are in `docs/m5-step1.md`. The opponent doesn't use it, so it's no harder.
- Checks: all nine parts and `ai` pass; `t2` has new ones for holding fire, and its random games use it.
- Slips: a line taken out by a number that had moved broke `panel.js` for about a minute on the dev server; and a class named `guns` was already the top bar's, which put the
  buttons outside the panel. Both seen in the browser and fixed.
- Browser: both buttons and Y, one gun and three, running and paused. No console errors after the fix.
- The notes at the top of the Controls page are in three even columns now; the page fits a 1024×768 window without scrolling.

## 2026-12-28 — M6 step 1: the biggest guns, and the dome that stops them

- M6 is in three steps now, each with a threat and its answer: these guns and the Bell Jar, then the missile and what shoots it down, then an opponent that knows about both.
  `docs/m6-step1.md` has the rules and what was measured.
- Skybreaker and Skywheel (tech level 3, four tiles square), the Groundswell from the Crucible, and the Bell Jar with a dome over a circle of 300. The opponent makes none of them, so it's no harder.
- The dome is a ball, checked against the way each shot goes in a tick, so shells coming down on it are stopped up in the air. Damage to it lands at the end of the tick like all other damage.
- Found by the new checks: a Groundswell sent 180 back stayed where it was. It turns so slowly that it gave up on getting nearer before it was facing the right way. Whoever turns slowly has longer now;
  for the Steeplejack and the Carousel that's half a second, for everybody else nothing.
- The Skywheel cost hardly more Power than the Skybreaker at first (34,000 in two minutes against 30,000). 60,000 now.
- Checks: a new part, `t3`, and all the others pass. The random games in `rift` count their Isotope Taps over both games now: with a third thing to make in the Crucible they went another way.
- Three prices don't fit in half the panel's width, so there 34,000 is 34k; the whole price is in the tooltip.
- Browser: all four, the dome being hit by everything from a rifle to a Longreach, breaking, zoomed out, in the fog and on the minimap; the Isotope tab, the Crucible's panel, the warning. No console errors.
  Not heard, and not seen at real speed.

## 2026-12-28 — M6 step 2: the Sunfall and the Parasol

- `docs/m6-step2.md` has the rules. The Sunfall Silo makes missiles that flatten all within 420 of where they land, anywhere on the map; the Parasol shoots down two. The opponent uses neither yet.
- Everybody sees a missile from the moment it goes up, and the ring it will land in, with the seconds left. Whoever is under it gets a siren and a banner that counts down; it says if a Parasol of theirs has it.
- A Parasol fills itself up. Having to remember that would only punish people for forgetting.
- Where a missile is at any tick follows from when and where it left. So an interceptor knows where to meet it, and does, whatever the map is like.
- Checks: a new part, `sun`. Each of 19 rules was broken in a copy to see whether it notices. Three got through at first (the very edge of the Parasol's circle, which of two Parasols goes, which of
  two missiles is met first); there are checks for those now. `base` and `t1` go through every type of building and had to be told about buildings that keep what they make.
- Slip: the blast's own fire and dust were gone after a few frames. It brings down so much at once that what that threw up crowded it out of the list of effects; it's exempt now.
- Browser: making, launching with L and from the minimap, paused as well, the flight, one met and one landed, a dome broken, a game won with one, the build tab, zoomed out, in the fog, the start page. No console errors.
  The new sounds (roar, siren, the two bangs) haven't been heard, and none of it was seen at real speed.
- `ai`: every game and scene passed, but it exited 1 on the time a think takes: 0.151 ms on average, 0.15 allowed. It ran at low priority beside other checks, with turbo off. Measured alone, three
  times each in turn: 0.130 to 0.134 ms now, 0.128 to 0.135 before this step. So not this change; the limit stays, and there isn't much room left under it.

## 2026-12-28 — M6 step 3: an opponent that uses all of it, and answers it

- `docs/m6-step3.md` has what it does. On Normal and Hard everybody walks out from under a Sunfall; it launches its own, builds Skybreakers or Skywheels and Groundswells, puts up Bell Jars and Parasols
  once it has something to answer, and doesn't waste shells on a dome. Easy does none of it.
- Matthew: it may end up harder, but not to go out of the way for it. It came out about even with what it was: Hard 15 to 13 and two without an end, Normal 12 to 18.
- Two things looked right and weren't. Saving up for the big things first cost Normal games, so it only does that once an Isotope Tap pays for them. And counting its buildings as of now made Hard win 23 of 30,
  in games that were over before any of this mattered: it had been starting cheap things twice. Only the dearest are counted that way now, and the rest is in `TODO.md` for the breeding pass.
- Slip in a trial: its Prime stood still under a missile. The trial had put a silo on top of him. Somebody who's pushed onto a blocked spot finds a way out now, too.
- Checks: eight new scenes in `ai`, and `sun` has a Sunfall on its Prime's head every 50 seconds. Each habit was broken in a copy to see whether its scene notices; three didn't at first, and do now.
- Browser: Hard with a loaded silo launched at my base as soon as it had seen it; the ring, the track and the countdown showed. No console errors. Nobody has played a long game against it yet.
- `ai`: all of it passes, 0.104 ms for a think.

## 2026-12-28 — A hint for whoever runs short

- Matthew has trouble with stalls early on, and the game only said that something was short, not what to do about it. Now the first shortage that lasts 2 seconds brings a hint (`ui/tips.js`), one for Power and
  one for Alloy. It takes the place of whatever hint is up, goes once it's been followed (a generator, a deposit or a wreck ordered) or once there's been enough for a while, and comes once a game until it has been followed.
- What the first six minutes look like, with Hard building in eight orders on twelve small maps each: Power runs out first, at about 2:00, because an Extractor takes 400 of it and a Bot Yard 1,200. Two Solar Arrays before the first
  Extractor: 16 seconds short of Power. Two or three Extractors first: 44 to 48. All of them have five fighters out between 3:36 and 4:24.
- Browser: both hints came, went when followed and went when it was over; the text fits. No console errors.

## 2026-12-28 — Bigger maps, no more Alloy

- Matthew asked for bigger maps without more Alloy on them. Every size is half as wide again (`MAP_SIZES`: 192, 288, 384). Over 60 seeds each has as many deposits as before: 20, 28 and 36 in the middle. The starts are 5,100, 7,700 and 10,200
  apart (3,400, 5,100 and 6,800 before), and the fifth deposit is 1,100 to 1,800 from the start (900 to 1,150 before). The geothermal vent stays about as near as it was.
- The Skybreaker would have reached the other base on only half the small maps, so its range and the Skywheel's grew with the maps. Longreach and all others are as they were.
- What it costs: the ground takes longer to paint before a game (about 1 s, 3 s and 4 s, from 0.6, 1.1 and 1.9) and the large map 200 MB of pictures, from 90. Drawing a large map takes 2 to 4 ms a frame, as only what's in view is drawn.
- Games between two computers on a small map take some minutes more: Hard 21, Normal 33 (medians of 10 and 8 games; 19 and 28 before).
- Checks: the random games in `base`, `t1`, `t2` and `t3` stay on maps of 128, or the sides don't meet in time; one of them has another seed; and crossing a medium map may take 260 seconds.
- They brought out a fault from M6 step 3: while a Sunfall Silo or a Crucible waited for Isotope, the opponent kept aside all the Alloy and Power the site would ever take, thought it could afford nothing else, and sat on full stores
  for minutes. Now it keeps aside what the site can use at the rate Isotope comes in. On test maps smaller than a small one it digs as much as on a small one.
- `ai`: two alike get 55 minutes to end it, and one think in ten thousand may take 12 ms, as there's more than twice the ground to go over. On average a think costs a tenth more than before.
- All that was measured before today (how the levels compare, what the units earn) was on the old sizes. So is the breeding of a better Hard that's under way: its winner needs a test on these before it goes in.
- The two time limits in `ai` haven't been passed on the new sizes yet: the breeding had the processor. Side by side, under the same load, a think took 0.169 to 0.172 ms and on the old maps 0.153 to 0.171. To be run again by itself.
- With the fix for sites that wait for Isotope against without it, on small maps: Normal 17 to 12 and three without an end, Hard 2 to 5 and one without. No harder that anybody could tell.

## 2026-12-28/29 — Full Spin, a level that was bred

- `tools/breed.mjs` plays opponents with all sorts of numbers against each other and moves towards what wins: 3,000 games in a little over two hours, nine at a time at low priority. `docs/bred.md` has how, what wins and all
  measurements. Matthew named the level Full Spin and wanted it on the start page. Easy, Normal and Hard play exactly as they did: four games against master's code, identical to the last checksum.
- What wins, in short: no turrets, mostly Anvils, no radar, nothing begun twice, attacks from about minute five on and up to three at once. Giants, big guns or Sunfalls first makes no difference, as hardly any game gets there.
- On maps nothing was tuned on: 117 of 120 against Hard on small ones, 116 of 120 on medium, 36 of 40 on large; all 240 against Normal.
- **It nearly went in with a hole.** As bred it won 97 and 90 of 120 against Hard, which is clear enough, but it beat Normal no oftener than Hard does. Sorting the games by length showed why: it won nearly all that ended before
  minute 18 and lost most of the rest. One game watched minute by minute had it at eight Extractors with twice the army, and Normal overtaking it. The breeding had cut `claim` from 0.65 to 0.44 on the old small maps, in games that
  were over before it could matter. Hard's number put back, and that was that.
- Some maps are better for one side, whoever plays it. Seven temperaments looked bad in a test that gave each map to one side only; `test` plays both now.
- The start page has five buttons under "Against". At 375 wide two of them were a pixel or two over; narrow windows leave out the lamp now. Looked at from 340 to 1600 wide.
- Checks: all eleven parts pass, and `ai` by itself, which now times Full Spin as well. The two time limits are passed on the bigger maps for the first time: a think takes 0.113 ms on Hard and 0.106 on Full Spin (0.15 and 0.225 allowed), and one in 10,000 over 8.9 ms on
  both (12 allowed).
- Nobody has played against it yet.

## 2026-12-29 — A calmer start against Full Spin

- Matthew wanted a better start for the person: "I don't have my first offensive unit until about the 5 minute mark", and Full Spin's first attack was there from about 5:25. Holding it still for a while was out ("directly cheating").
- Tried 500 and 1000 more Alloy and Power, with the same for the opponent after two minutes: a stand-in with slow hands has its first fighter no sooner. A small finished base helps a lot, but Matthew chose the simplest: the first attack at seven minutes (`first` in `levels.js`), like Hard's.
- It wins 113 of 120 against Hard where it won 118 of the same games before, and 60 of 60 against Normal. It has more fighters by the time it comes: 51 for 35 on small maps, 43 for 40 on medium ones.
- One check in `ai` failed at first: Full Spin's store was full for 139 s, on a large map with an army to start with and nobody to fight. It was 91 s with the first attack as bred, and 100 are allowed. Now it has to wait for minute seven, on fewer factories than Hard's. Against Hard it's 30 s at most in four such games, so only that case, with nobody to fight, has a wider limit (160).
- Checks: all eleven parts pass, and `ai`. In one run of two its time limit for a rare slow think was missed (13.6 ms for 12) with the computer busy; by itself that part passed three times of three, at 8.9 to 9.5 ms.
- For next time: `breed.mjs test` calls games off after 35 minutes unless told `--minutes 60`. Four of these had to be played again to the end.

## 2026-12-29 — Two extra builders against Full Spin

- Matthew's idea: whoever plays Full Spin starts with two builders of tech level 1, and the start page says so ("Bred from thousands of games. You get two extra builders"). One of each: a Builder Bot, which gets up steeper slopes, and a Builder Rover, which works faster.
- `help` on the level in `LEVELS`, `extras` in `new World()`. With an army and base to start with they come on top. Restarting and links to a game keep them, as they go by the opponent.
- What they're worth is in `docs/bred.md`: about twice the fighters at 5:30 or better, and Hard with the same help wins about 3 games in 10 against Full Spin.
- Checks: a new one in `end` (18 starts: two for the player, none for the other side, none against other levels, nobody in a building, both can walk off). All eleven parts pass. `ai` wasn't run again: five games of all four levels come out the same to the last checksum as before.

## 2026-12-29 — Ten minutes before Full Spin attacks

- Matthew played it with seven minutes and the two builders and lost at about minute eleven or twelve: it came with everything it had, and one Spinner Post took out half of that. So: ten minutes, and the start page says so. Matthew doesn't expect it to
  change the outcome much, "but if you get a good defensive design in the first ten minutes you might make it".
- `first` in `levels.js`, `about` in `opponent.js`, the first message in `main.js`. The line under "Against" takes two lines now; it fits from 375 to 1920 wide.
- Are the ten minutes quiet? Yes, but for scouts shooting at what they pass, and for skirmishes out on the map. Numbers in `docs/bred.md`.
- `end` checks that the promise and the setting agree. `ai` wanted a harder level to attack no more than a minute later than an easier one, which is no longer so on purpose: for Full Spin it checks the ten minutes instead.
- Matthew asked when it builds fusion: it doesn't, in 16 games of up to 20 minutes. Matthew had one under way at 3:30 and a second at 5:21.
- Checks: all eleven parts pass. `ai` passes but for one of its time limits, with a game running on the same computer: a think on Hard took 0.152 and 0.153 ms where 0.15 are allowed, and 0.146 when that part ran by itself. Nothing of Hard's has changed.
  Later, with the computer quiet, 0.119 ms: passed.

## 2026-12-29 — A person's game, played back

- Matthew offered a game against Full Spin to learn from. Every order of both sides is in `world.commandLog`, so a line in the page's console saves the whole game (85 KB for twelve minutes), and it plays back to the last checksum. `tools/story.mjs` tells it minute by
  minute, with the opponent thinking along. The game itself is kept in `breeding/games/`, on this computer only.
- It's on a large map picked for its deposits: 13 within 2,500 of the start, where 40 others have 7 (median), and only two as many. Played with the first attack at 7:00, and saved at 12:11, before it was over.
- Matthew dug in. 15 Extractors at 4:00 (Full Spin 10), Fusion Plants at 5:13 and 6:18, no fighters before 6:00, Downpours at 7:20, 8:44 and 11:12, 14 Pulse Towers, Deep Extractors, a Long-range Radar. In all 24,400 Alloy came in, and 22,200 for Full Spin.
- What Full Spin made of it: at 7:00 it sent 6, 4 and 10 units after each other, and all had turned back by 7:51 without having done anything. One raid of five Gadflies took eight Extractors in a minute and a half. From minute nine at the latest until 11:39 its army, by
  then the bigger one, stayed at home, as it does while tech level 2 is young (`settling`). Then all 73 at once, for the Prime.
- Played on from there without another order from the player: 74 of its fighters are gone by 13:30, for one turret, three other buildings and three units. Two or three Downpours with radar and turrets in front are more than it has an answer to: it never builds a big gun of its own.
- Its best moment was minute six: 18 fighters against none, and nine turrets, some of them at an outpost. It wasn't allowed to go yet.

## 2026-12-29 — Saving and loading

- Matthew was "dreaming of a way to save and restore my progress from a certain point". `src/save/` walks everything that hangs on the world and the opponent and writes each object down once; classes and constants by name. 2 MB packed on a small map, 5 to 10 on a large one.
- In the browser: the game stops for 64 ms to save on a large map at minute 7:33 (0.6 s in all, the packing is out of the way), and 3 s to load, most of it painting the ground. A small map loads in under a second.
- The opponent held functions: what's left of its round, and where each thing it wants is to go. Saving drops them and it begins a new round, in the game that's saved as well, so both go on the same.
- First try in Node had looked perfect and wasn't: the copy's view of the world still belonged to the first game, and came out right only because that one was a step ahead. Now the check plays the copy on first, and then looks whether the first has changed.
- The second trap: the constants in `defs.js` aren't frozen, so they were copied rather than referred to. An old save would have kept old numbers for its units, and new ones for those built later.
- `tools/stamp.mjs` stamps the version of the rules, for saves to know theirs from another.
- Checks: `save`, a new part of `headless.mjs`. Odd values, every class, three games between opponents saved four times each and gone on with from the save, every unit and building at once with missiles in the air, and saves that are broken or of another version. All twelve parts pass.
- Tried in the browser: saving from the menu and with Ctrl+S, loading from the menu, the start page and the result, deleting, a broken save, one of another version, a browser that keeps nothing, and 375 wide. The next 75 seconds after loading came out the same as the first time.

## 2026-12-29 — A switch on the Synthesizers

- Matthew asked for one: "I'm gonna build a ton of them but need to switch them off when the guns start firing or before". They never take what a gun wants, but they do keep the store at half, and a full one lasts longer in a fight.
- A button on the panel for those selected, and Y for all there are, unless there's a turret among what's selected: that's still Hold fire. Those that are off have the same sign as a turret holding its fire. The opponent doesn't use it, and plays as before.
- Saves from the version before load and go on the same, and have the switch: `off` is missing there, which means on, and the checksum counts it only when it's set.
- Checks: `switchChecks` in `rift`, switches going on and off in its whole games and their replays, and in `save`.

## 2026-12-29 — Matthew's second game against Full Spin, as far as minute 38

Large map 806928790, with the ten minutes of peace. Saved at 21:36 and 37:55, both kept in `breeding/games/`; both come out of `tools/story.mjs` the same as they were. Not over yet, but as good as won.

- Lost: Matthew 66 units and no building, Full Spin 698 units and 49 buildings. Alloy brought in: 196,000 and 87,000.
- Minute 10: Matthew had 16 Deep Extractors, four Fusion Plants, ten turrets, a Downpour and not one fighter; Full Spin had 91 fighters. By minute 12 it had 38.
- What decided it was the vents. Matthew took them at 15:36, 18:43 and 21:13 and put a Tap and a block of Downpours round a Long Radar on them. From then on Full Spin got no Isotope at all. Its only two giants, Steeplejacks, died at 26:15 and 26:25.
- It went on sending three to six units to the vents and three Gadflies to the same outlying camp, over and over: 73 parties in all. In the log their defence is 0, which looks as if they don't weigh what's there.
- For its next big attack it wanted 68,244 worth of fighters. It had 2,200.
- It never had more than two turrets. Carousels went for its base from 33:24 on: nearly all of the 49 buildings have gone since, for two of the four.
- In the end Matthew was short of Alloy and of nothing else: 100 a second since minute 14, with 3,157 Isotope over.

## 2026-12-30 — Download replay on the result

- Matthew won and found no way to keep the game: the button was behind Load, on the page of saved games. It's on the result itself now, on a line of its own. A replay from there has the end in it (`over`).

## 2026-12-30 — Full Spin beaten

- Matthew won at 31:30, the first win against Full Spin by a person that we know of. Large map 806928790, played on from the save at 21:36; the whole game is in `breeding/games/`, and comes out the same when it's played over.
- From the save to the end it took 39 orders: a Crucible, 17 Synthesizers, 5 Fusion Plants and 5 Carousels, and off they went. Lost over the whole game: 76 units and 4 buildings, for 579 and 22.
- Full Spin's Prime stood at one spot from 21:00 at least until the Carousels were on it, about 31:15. Three of them had it dead at 31:30.
- There are three ways on from 21:36 now: digging in further (to 37:55), Synthesizers (to 31:26), and straight for the Prime. The last was the quickest by far.
