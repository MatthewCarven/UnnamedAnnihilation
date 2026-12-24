# M4 step 1: an opponent, and a game that ends

What gets built, and how the pieces fit together: the rules (`game/src/sim/`), the opponent
(`game/src/ai/`) and the screen side (`game/src/render/`, `game/src/ui/`, `game/src/main.js`,
`index.html`, `style.css`). Everything in `docs/m3-step1.md` to `m3-step3.md` still holds unless
this page changes it. The game design is in `DESIGN.md`.

**Built 2026-12-23**, with some of it changed on the way, mostly from Matthew's notes. Where this page and the list
differ, the list holds:

- **Time to build first:** no attack or raid before 12 minutes on Easy, 8 on Normal, 6 on Hard.
- **Attacks grow:** each is 40% bigger than the last. The first five on Easy and four on Normal are no more than that and
  come by the clock; after that it presses (Normal sooner, against an army 1.2 times its own). Hard always presses.
- **Soft targets first:** Extractors, generators and builders before the rest.
- **Defenders go if they can be there in time**, and set off while the enemy is still coming.
- **The Prime backs off** before anybody has it in range, and only stands to fight when cornered.
- **Speed** goes from ¼× to 3×, with `[` and `]` rather than one key (2026-12-24): slow time is for giving a lot of orders early on.
- **No salvage:** attack groups never stop for wrecks, and builders reclaim only when Alloy is low.
- Doing nothing loses to every level, but against Easy that takes 27 to 40 minutes. A plain idle player with a starting army on a
  bigger map may just outlast the 40.

**Done when:** you open the page, pick a map and an opponent, start with a Prime each, build up,
get attacked, attack, and one of you wins; and then you can play again.

Not in this step: T2, fog, air, control groups, saved games, balance beyond what's needed to make
a good game of it, the upload.

## Rules (built first, both other parts lean on them)

- `new World({ ..., startingForces, victory, bases })`: `startingForces` is `'prime'` (a Prime each),
  `'army'` (what there was before) or `false`; `victory: 'prime'` turns on winning and losing.
- **Lose your Prime, lose the game.** `world.over` is `null`, and then for good
  `{ winner, beaten, why, tick }`: `winner` a team or -1 for a draw, `why` `'prime'` or `'resigned'`.
  On that tick there's an event `{ type: 'over', ... }` with the same in it.
- The beaten side's commands count for nothing from then on, and what it has left goes up, outwards
  from where its Prime fell, within a few seconds.
- `{ type: 'resign', team }` gives up.
- `world.tally[team]`: `{ made, lost, built, fallen, marks, alloy, reclaimed }` up to the end: units made
  and lost, buildings finished and lost, marks gained, Alloy come in and how much of it from wrecks.
- `tools/headless.mjs end` checks all this.

## The opponent (`game/src/ai/`)

### How it plugs in

```js
import { Opponent, LEVELS } from './ai/opponent.js';
const foe = new Opponent(world, team, 'normal');
foe.think();     // once before every world.step(), by whoever runs the loop
```

- `LEVELS` is `[{ key, name, about }]`, easiest first: `easy`, `normal`, `hard`. `about` is a line for the menu.
- It reads the world and changes it **only** through `world.submit`, with its own team's commands, like a
  player. So a game's command log replays without it.
- Same rules as the sim: no DOM, no clocks, no `Math.random` (it has an `Rng` of its own, seeded from the
  world's seed, team and level), no engine-rounded `Math`. The same game twice is the same twice.
- It costs nothing you'd notice: on average well under 0.3 ms a tick with 200 units about, and no single
  `think` over about 4 ms. Work is spread over ticks.

### Fair play

Everybody plays by one set of rules: no level gets extra Alloy, Power, health or sight (there's no
fog yet, so everybody sees everything). Levels differ in how often it looks, how much it does at once,
how well it chooses and how hard it presses. Easy is for somebody's first strategy game: it builds a
real base and does attack, but late, small and with long gaps. Hard should beat its author.

### What it must be able to do

- **Economy:** Extractors on the near deposits first, then out into the field, nearest and safest first;
  Power to match (Turbines or Solar Arrays by the wind, the vent when it's worth it); storage before it
  overflows; not stall itself for long, and not sit on a full store either. Uses the neighbour bonus where it's
  cheap to, without packing everything round a Battery.
- **Building:** a Bot Yard, builders, a Motor Yard, more factories as income allows. It leaves ways through
  and doesn't wall itself in. Puts back what it loses. Repairs. Finishes sites whose builder died.
- **Army:** a mix, leaning towards what beats the enemy's mix; gatlings only with the Power for them;
  gathers in front of its base rather than in the factory door.
- **Defence:** answers an attack on anything it owns with what's in reach, and in proportion; a few turrets where
  they matter. Its Prime builds near home, keeps out of fights it needn't be in, gets away when it's hurt, and
  uses its Surge Shot.
- **Attack:** goes when it's likely to win, not on a timer alone; hits outlying Extractors with small fast groups;
  arrives together, not in a string (faster units wait for slower ones); calls it off when it's losing; and when
  it's well ahead it finishes the game by going for the Prime.
- **Wrecks:** builders reclaim behind the lines; the winners of a fight salvage when no enemy is near.
- **Not the same game twice:** a few different openings and temperaments, picked by the seed.
- **Never stuck.** With no builders, no factory, no income, one deposit, an island for a base or its way
  out blocked it still does the best thing left. The worst kind of opponent is one that has quietly stopped.

It must cope with both starts, `'prime'` and `'army'` with a base, on every map size.

### Checks

`node tools/headless.mjs ai` (`tools/ai-checks.mjs`), about a minute at most, in up to six processes at once if
that's what it takes; not part of the plain run unless it's short. `tools/match.mjs` plays opponents against
each other and prints who won, when, and the tallies: for tuning now and balance later.

- It never writes to the world: a game's log replayed in a fresh world without it gives the same checksum.
- Every command it gives is its own team's, and nearly all of them do something.
- Every level beats somebody who does nothing, on every size, both starts, both sides, in a reasonable time.
- Each level beats the one below in at least three games of four, sides swapped.
- Two alike: neither side of the map wins more than it should, and at least nine games in ten end within
  40 minutes of game time.
- Never idle: at no point in a game has it a full store of Alloy for minutes on end, or builders and factories standing about while
  there's something to do. Set up the stuck cases above by hand and see it get out of them.
- The time it takes, average and worst.

## Screen side

- **Start page:** the title, and a menu: map size, a map seed (random, or type one), opponent (`LEVELS`,
  and "Nobody", an empty field for trying things out), start (Prime only; or an army and a small base each,
  `bases: [0, 1]`), a small picture of the map, Start. It remembers the last choices (`localStorage`, one key,
  starting `ua-`; the game must work where storage is blocked). All in our own look; keyboard works too.
- **The address:** a game's address holds its choices (`?seed=…&size=…&foe=…&start=…`), and opening one starts that game straight
  away. Reload starts it over. Old addresses with only `seed` and `size` still work. Bad values fall back.
- **In a game:** `victory: 'prime'` unless the opponent is nobody. The opponent thinks once before every step. A game clock.
- **Pause** (P, or a button): the world stands still; looking round, selecting and giving orders still work
  (they take effect on going on). **Speed** 1×, 2×, 3× (a button, and a key). **Game menu** (Esc with
  nothing to cancel or deselect, or a button; pauses): carry on, controls, sound, give up (asks once), start over, new game.
- **The end:** when `world.over`: a moment to watch it happen, then Victory, Defeat or Draw, how long it took, both tallies side by side,
  and: again on this map, a new map, the menu, or keep looking round. A sting for each in the synthesized style.
- **Warnings:** when something of yours is hit out of view, say what ("Extractor under attack") with a sound, a pulse on the minimap, and
  Space to go there. Not more than one every several seconds, and a Prime under attack always gets through. Your Prime's health is always
  in sight somewhere.
- **Finding things:** a key for the next idle builder, with a button that counts them; one for the Prime; one for every fighting unit.
- **Help:** the block of text at the bottom goes into a Controls page (menu, game menu, F1). In a game leave one short line at most, and
  for a first game a few hints that come when they're useful and go for good.
- **Gone from ordinary games:** the K key and the debug panel (F3 still opens it). With "Nobody" K still sends the other side's squad if it has one.
- `index.html` is `lang="en"`, buttons are real buttons, text is readable (contrast), nothing flashes fast, and `prefers-reduced-motion` is
  respected by the pages and warnings. Everything fits at 1024×640.
- `window.UA` gets what scripted checks need: starting a game with given choices, the opponent, pausing, speed. `UA.step` lets the opponent think too.
