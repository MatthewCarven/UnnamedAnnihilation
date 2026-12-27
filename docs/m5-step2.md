# M5 step 2: fog, radar and jamming

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m5-step1.md` still
holds unless this page changes it. The game design is in `DESIGN.md`, and so is the table of weapons.

**Done when:** you can't see the enemy coming unless somebody or something is looking, and neither can the computer.

Not in this step: Isotope and big storage (step 3).

## Rules

- **Sight.** Everybody sees so far round himself (`sight` in `defs.js`): most units 340 to 480, a Gadfly 640, a Limelight 580, a plain
  building 260. A side sees what any of its own do. The land, its water and its deposits are known to all from the start; only who and what is on it is hidden.
- **Hills** hide what is behind them, from both sides. From up on one there is more to see. On an ordinary map 8% of what is
  within 420 is behind something.
- **Radar** marks whoever is in its circle, hills or no hills: that somebody is there, not who. Marks move once a second. Radar Mast
  1,500 (5 Power a second), Long-range Radar 3,200 (25).
- **Jammers** keep their own side off the enemy's radar near them, but not out of plain sight. Murk 480 (8 Power a second), Jammer Tower 760 (30).
- **Power** for radars and jammers comes after the guns and before anything being built. If there isn't enough, all of a
  side's go off for two seconds and then try again.
- **Giving yourself away.** Whoever hits something shows as a mark to whoever it hurt, for five seconds, radar or not. Not beside a jammer.
- **Memory.** A building that has been seen stays on the map as it was, until somebody looks again. So do wrecks.
- **Guns** shoot at what somebody on their side sees. Lobbed fire also goes at marks and remembered buildings. At a mark it
  lands wide: a Highball 54 off at 650, against 14 in plain sight.
- **Orders** can be given on marks and remembered buildings. Whoever goes after somebody who has gone looks where he last was, and leaves it at that.
- **Building** on ground where an unseen enemy building stands is allowed until the builder gets there and finds out.
- When the game is over, everybody sees everything.
- Fog is a choice on the start page, on unless turned off. Without it there are no radars or jammers to build.

## New things

| | From | Alloy | Power | |
|---|---|---|---|---|
| Needle | Advanced Bot Yard | 260 | 2,300 | long-range beam, 520: it sees only 460, so somebody has to see for it |
| Volley | Heavy Motor Yard | 350 | 2,900 | eight missiles in a row, up to 1,050. For buildings; poor against anybody who moves |
| Murk | Heavy Motor Yard | 180 | 1,600 | no gun, a jammer on wheels |
| Radar Mast | any builder, key T | 110 | 900 | |
| Long-range Radar | tech level 2 | 420 | 3,800 | |
| Jammer Tower | tech level 2 | 360 | 3,200 | |
| Advanced Bot Yard | tech level 2 | 700 | 4,400 | makes Needles, Chatters, Stovepipes and Advanced Builder Bots at 1.5× |

On open ground, Alloy for Alloy, Needles and Volleys lose to everything that reaches them and beat every tower. In whole games, with
others in front, Needles did 2.0 Alloy's worth of damage for each Alloy they cost and Volleys 1.5, against a Slab's 1.2 and an Anvil's 1.0.

## On screen

- What nobody of yours sees is dark, on the map and the minimap. Marks are diamonds; circles show how far a radar (blue) or jammer
  (purple) reaches when it's selected or being placed.
- A radar or jammer that is off for want of Power has a sign over it, and a message says so.
- The enemy's shots come out of the dark, and you hear their big guns wherever you look. Nothing else out there makes a sound.

## The opponent

- It reads `world.known(team)` and nothing else. A check plays it in two worlds that differ only where it can't see: same orders, one by one.
- **It remembers** (`ai/intel.js`): units it saw count in full for a minute and then less and less, for five; for less at once if it has a look
  at their base and they aren't there. Marks that move are taken for units, marks that stay for buildings. How strong the enemy is, if nobody has looked at their base for
  long, is a guess that goes by its own army. All in all it reckons with 0.6 to 1.9 times what's there, most of the time.
- **It looks** (`ai/scout.js`): Normal and Hard keep somebody fast out there from the fourth minute on, to wherever nobody has looked for longest. He turns away from whoever could shoot him.
- **The Prime** it looks for where it was last seen, at their start, by their buildings, and then wherever nobody has been.
- **It builds** a Radar Mast on Normal and Hard; Hard a Long-range Radar once it has a big gun, a Murk to go with its army, and a Jammer Tower with
  Alloy to spare. Every second factory of tech level 2 is an Advanced Bot Yard, and all of them where only bots get through.
- Easy does none of that, which leaves it guessing.

## How it is built

- `sim/sight.js`: who sees what, one bit for each side on every unit, building and wreck. `world.known(team)` is the
  world as one side knows it, and without fog the world itself. The screen, the sounds and the opponent read only that.
- `render/fog.js`: the dark, one dot a tile, blurred and eased.
- `tools/fog-checks.mjs`: `node tools/headless.mjs fog`. The opponent's are in `ai-checks.mjs`. `tools/match.mjs` plays in the fog unless told `--fog off`.

## Measured

- The levels in the fog are in `DESIGN.md`: Hard beat Normal 45 to 1 and Normal beat Easy 46 to 0, on small and medium maps.
- Hard with something taken away or added, against Hard as it was at the time, on the same maps (`tools/trials.mjs paired`). "Better" and "worse" are games that change turned round.

  | | Small | Medium |
  |---|---|---|
  | no scouts and no radar | 24 games: 3 better, 3 worse | |
  | no Murks and no jammers | 24: 2 better, 1 worse | 12: 1 better, 1 worse |
  | likes Needles and Volleys twice as much | | 16: none better, 4 worse |

  So between two computers none of it decides anything. A person may well get more out of it, on either side.
- Who sees what costs 0.4 ms a tick with 300 units on a large map; the opponent's thinking 0.05 ms a tick.
