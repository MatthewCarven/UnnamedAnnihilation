# M5 step 3: Isotope, and the first of tech level 3

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m5-step2.md` still
holds unless this page changes it. The game design is in `DESIGN.md`, and so is the table of weapons.

**Done when:** the middle of the map is worth fighting over all game long, because whoever holds it can make giants; and the computer fights for it too.

Isotope alone would only pile up, as nothing before tech level 3 costs any. So the Crucible comes with it, and the first thing it makes:
the Steeplejack and its rotary version, the Carousel. The rest of tech level 3 is M6.

## Rules

- **Rift vents.** Each has a circle round it, six tiles in radius. Units of one side alone in it for 10 s take it. It stays theirs when
  they leave, until somebody else takes it. Any unit will do.
- **While an enemy is in the circle** the vent pays nobody. With both sides in it the 10 s stand still; with nobody they run back.
- **Everybody knows who holds which vent**, fog or not. How far somebody has got with taking one shows only where you can see it, or if it's yours.
- **What it pays:** 0.5 Isotope a second to whoever holds it, from the start of the game; 2 a second more with a finished Isotope Tap of theirs on it.
- **An Isotope Tap** can only be begun on a vent you hold. One on a vent you have lost stands idle.
- **A Synthesizer** (it can be switched off since 2026-12-29) turns 90 Power a second into 0.5 Isotope. It takes only what everybody else leaves, waits while the
  Power store is under half full, and stops when there's no room for more Isotope.
- **A Vault** stores all three. For the neighbour bonus it counts as an Alloy Silo.
- **The Crucible** makes Steeplejacks and Carousels. They cost Isotope, bit by bit like everything else, so without any they stand still. Repairs take none.
- **Giants** are a movement class of their own (`walker`): they step over Barricades and climb what bots can't. Their two arms fire in turn.
- In a mixed group giants walk in front, so the rest needn't stand as far apart as they do.

## The opponent

- **Normal and Hard send a small squad** round the vents on their side of the map and in the middle, Normal from minute 7 on and Hard from minute 3. It goes from one to
  the next, leaves what's too well guarded for a minute, and comes home when there's none left to have. What it takes to beat whoever is there goes along, but no more than half the army.
- **They build** a Crucible once there's a factory of tech level 2, no more Extractor to make a Deep one (or 40 Alloy a second on Normal, 50 on Hard, or Alloy to spare), and
  Isotope for a giant by the time it's up; an Isotope Tap on every vent they hold, and a turret beside it, at that point and no sooner; a Synthesizer if Isotope is what the Crucible waits for and there's Power over; a Vault when Isotope no longer fits.
- **An attack waits for its giants.** They're the slowest thing in it and worth a dozen of the others.
- Easy leaves the vents alone, and makes no giants.
- That order matters more than anything else about it. With Taps first, the only Advanced Builder walked to the middle of the map at minute 9 and died there, while the other side's
  stayed at home and trebled its income with Deep Extractors.

## How it is built

- `sim/rifts.js`: who holds which vent, and what it pays (`world.rifts`; the known world has its own, so read that). Taps and Synthesizers are in `economy.js`.
- `MOVE_CLASSES.walker` in `defs.js`: `over: ['wall']` is what it steps over. `arms` on a weapon: how far to each side the shots leave, in turn.
- `lot` on a building: which tab of the build panel it's in.
- `ai/vents.js`: which vent to go for next, and the squads.
- `tools/rift-checks.mjs`: `node tools/headless.mjs rift`. The opponent's are in `ai-checks.mjs` (the scenes `vents`, `novents` and `giants`).

## Measured

- **What giants are worth**, in Alloy, on open ground (`tools/trials.mjs mix`): a Steeplejack holds up against 2.4 times its price in a mix of tech level 1 and 1.8 times in Slabs and
  Millstones; a Carousel 2.25 and 2.2 times. What evens it out is the Isotope: 500 and 700, three to five minutes of one vent with a Tap. Of the two the Carousel wins.
- They began at 2,400 Alloy and 400 Isotope, with a Crucible at 2,600. Whoever went for them skipped an army, and lost 19 games of 30.
- **Does it pay to go for them?** Hard against Hard without giants: 19 to 11 on small maps, 13 to 10 and 11 to 13 on medium ones. Normal: 15 to 15.
- **No level is harder than before this step** (Matthew). Squads and giants had made them stronger, so people get more time: Hard first attacks at minute 7, not 6, and comes out 15 to
  15 with what it was; Normal at minute 9, not 8, with 75 s between attacks and tech level 2 from minute 10, and wins 11 of 30 against what it was.
- **Going for tech level 2 as fast as possible** (Matthew's plan): with an Advanced Builder at minute 2:30, Hard lost 18 of 24 to itself; 16 of 24 with Deep Extractors before the
  Heavy Motor Yard. Computers attack at minute 6; a person with turrets up may do better.
