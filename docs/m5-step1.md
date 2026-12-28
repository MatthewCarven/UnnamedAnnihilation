# M5 step 1: tech level 2 and the big guns

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m4-step1.md` still
holds unless this page changes it. The game design is in `DESIGN.md`, and so is the table of weapons.

**Done when:** you make an Advanced Builder, put up a Heavy Motor Yard and a Longreach, and flatten somebody's base from
a third of the map away; and the computer does it to you.

Not in this step: fog, radar and jamming, the Advanced Bot Yard, Volley, Needle and Murk (step 2); Isotope and big storage (step 3).

## Getting there

A Bot Yard makes the **Advanced Builder Bot**, a Motor Yard the **Advanced Builder Rover**. They put up everything a Builder does, and
what's below, which nobody else can. Others can lend a hand once it's started.

| | Alloy | Power | Work | |
|---|---|---|---|---|
| Advanced Builder Bot | 240 | 2,000 | 40 | climbs, works at 1× |
| Advanced Builder Rover | 320 | 2,700 | 52 | faster and tougher, works at 1.3× |
| Deep Extractor | 330 | 2,800 | 36 | 5 Alloy a second, against an Extractor's 2 |
| Fusion Plant | 950 | 9,000 | 95 | 150 Power a second; goes up with a blast of 1,500 over 230 |
| Heavy Motor Yard | 900 | 5,600 | 66 | works at 1.5× |
| Limelight | 420 | 3,600 | 46 | beam tower |
| Turnstile | 590 | 5,000 | 64 | heavy gatling emplacement |
| Longreach | 1,800 | 16,000 | 150 | big gun, 500 to 2,200 |
| Downpour | 2,500 | 22,000 | 208 | six barrels of it, 500 to 1,900 |
| Slab | 450 | 3,600 | 70 | heavy tank |
| Millstone | 600 | 4,800 | 93 | heavy gatling tank |

The Heavy Motor Yard also makes Highballs and Drumrolls, which came with the starting army before and couldn't be made.

## Rules

- `BUILDING_DEFS[type].tier` is 1 or 2, and `builds` of the two Advanced Builders has both.
- **A Deep Extractor** goes on a free deposit, or in the place of a finished Extractor of your own (`replaces`). That one is scrapped as
  work starts, for half its Alloy, so for a while the deposit gives nothing. `canPlace` returns it as `old`, and
  `footprintAt(type, x, y, team)` snaps to it.
- **Turrets take orders.** `attack` with their ids: that one first, whenever it can be hit, until it's dead. `bombard`: a spot on the
  ground, over and over, artillery only. `stop`: pick for yourself again. A building or a spot they could never hit is
  refused (`world.inReach`); a unit may come in range, so it isn't. `building.fireAt` holds it, and it's in the checksum.
- **Turrets hold their fire** when told to (`holdFire`, `on` true or false; `building.holdFire`; added 2026-12-28). That drops what they were
  told to shoot, and from then on they shoot nothing by their own choice. An order is still followed, and once it's done or stopped they're
  quiet again. A plain gun loads the one shot and then draws no Power. The opponent never uses it.
- **Big guns** (`weapon.siege`) shoot at buildings by choice: a unit counts as twice as far off, and more when it moves. They can't
  hit anything nearer than 500. A Longreach shell takes 1,200 Power; without it, it waits. The Downpour draws 170 a second
  at full spin. Shells fly over hills, and take about 5 s to arrive at
  full range, 9 if they have to climb steeply.
- Splash from a big gun spares its own side, like all splash a gun chose to make.

## On screen

- An Advanced Builder's panel has a tab for each tech level: click, or **Tab**. It remembers which.
- With a turret selected, a right-click on an enemy gives it a target, and **X** takes it back. With a Longreach or a Downpour, a
  right-click on the ground or the minimap shells that spot. A line shows what it's been told; the minimap shows a ring for how far it reaches, also
  while placing one.
- The panel of turrets has two buttons: **Stop shelling** (Drop target, for those that can't shell a spot), the same as X, and **Hold fire**, or **Y**.
  Whoever holds fire has a pause sign at its corner, so it isn't forgotten. With several selected, Y makes them all hold unless they all do already.
- The Limelight's beam, shells with a trail of smoke, and a bang from a big gun that's heard wherever you're looking.

## The opponent

- It makes an Advanced Builder when it can carry the cost: `tech`, `techAt` and `lead` in `levels.js`, or, on Normal and Hard, whenever its store is
  more than 60% full, as Alloy it can't spend costs it nothing. Not when it's about to win anyway.
- While that's under way it keeps its army at home behind a few more turrets, until it has two heavy tanks or four minutes have gone by.
- Then Deep Extractors, a Heavy Motor Yard, a Fusion Plant once there's use for one, Limelights and Turnstiles where it would have
  put lesser towers, and Highballs and Drumrolls against towers.
- **Big guns** (`bigguns.js`): with 26 Alloy a second or more, wherever on its side of the map there's the most to hit, up to 60% of the way,
  if its army holds the ground there. It picks the target with the most worth round it.
- What a unit is worth in a fight isn't what it cost: a Slab counts for 1.5 times its price and a Millstone for 1.75 (measured
  against a mix of tech level 1 on open ground).

### What it took to make it worth it

Most of the work went into this. Going for tech level 2 at the first chance lost 59 games of 60 against the same opponent without it.

- **When:** ahead by a fifth, with 24 Alloy a second, on Hard. Not in the middle of a fight.
- **Staying in:** attacking all the while meant losing troops there was no Alloy to replace.
- **Better tanks:** given a Heavy Motor Yard for nothing it won no more games than without. For their price Slabs and Millstones did little more than
  Anvils in whole games, though they looked good on open ground.
- **Artillery:** the other way round. On open ground a Highball loses to nearly everything; behind a front line it earns three times its price.
- **A forward Longreach:** on a medium map nothing worth hitting is in range from its own side.

## Checks

- `node tools/headless.mjs t2` (`tools/t2-checks.mjs`): who can put up what; Deep Extractors; orders for turrets; both big guns;
  whole games with all of it, replayed to the same checksums; and the speed with a dozen big guns.
- `node tools/match.mjs hard hard:masters=0`: a level against itself with some of its numbers changed. `masters=0` never goes for tech level 2.
