# M6 step 1: guns that reach across the map, one that walks, and the dome that stops them

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m5-step3.md` still
holds unless this page changes it. The game design is in `DESIGN.md`, and so is the table of weapons.

**Done when:** a long game has an end to it, because there's a gun that reaches the other base; and there's an answer to that gun.

M6 comes in three steps, each with a threat and its answer:

1. This one: Skybreaker, Skywheel, Groundswell and the Bell Jar.
2. The Sunfall Silo's missile, and the Parasol that shoots it down.
3. An opponent that uses all of it and answers it, measured to be no harder than it was.

## Rules

- **Skybreaker**: 900 to 5,200. From start to start on every small map, on about half the medium ones, and on no large one. 1,500 damage every 14 s, for 3,500 Power a shell.
  A Longreach in all else: it shells what a radar or somebody out there finds for it, or the spot it's given.
- **Skywheel**: the rotary one, to 4,600. Nearly four times the damage a second at full spin, strewn five times as wide, for up to 940 Power a second.
- **Groundswell**, from the Crucible: a little less than a Longreach in everything, on tracks. It has to stand still to fire, and can't hit what's nearer than 420. It rolls over
  Barricades and up steeper slopes than tanks, but it's no climber (`crawler`, a movement class of its own). In a mixed group it goes behind the others, where giants go in front.
- **The Bell Jar's dome** reaches 300 all round, upwards too. It stops every enemy shot that comes in from outside: bullets, beams, missiles and shells, the Surge Shot as well.
- **It stops nothing else.** Whoever walks in can shoot in there, and out. Your own side's shots pass. A blast on the ground right outside still reaches in.
- **Every shot wears it down** by the damage it would have done. It takes 8,000, and gets 100 a second back for 150 Power, of which it gets the same share as guns do.
- **At nothing it breaks**, and is gone until it's back to half. A new one has to fill up that far as well: 40 seconds, 6,000 Power.
- Whatever arrives in the tick that breaks it is still stopped. So it doesn't matter who shot first.
- With domes over each other, the first one a shot meets takes it.
- All four cost Isotope, and are for the two Advanced Builders and the Crucible.

## How it is built

- `sim/shields.js`: the domes that are up, whether a shot runs into one on this step (`meet`, a ball round the Bell Jar), and what they lose and get back. `combat.js` asks it for every
  shot, and it asks for Power like a gun (`combat.wants`, with `fill` in place of `wp`). A building with a dome has `shield` and `domed`; both are in the checksum.
- Events `domeUp` and `domeDown`; a `hit` on a dome has `what: 'dome'`, and the Bell Jar's id.
- `econ.domeOut`: what Bell Jars want, out of `gunOut`.
- `render/domes.js` draws them, over the units and under the shots.
- A unit slow to turn has longer to get going before it gives up on a place near by (`TURN_ROUND` in `movement.js`): a Groundswell sent a little way back used to stay where it was.
- `tools/t3-checks.mjs`: `node tools/headless.mjs t3`.
- The opponent makes none of it yet: it has no taste for a Groundswell (`levels.js`), and what it has no taste for it doesn't make.

## Measured

- **Two minutes on one spot 4,300 away:** a Skybreaker lands 8 shells within 31 on average, for 30,000 Power. A Skywheel 86 within 163, for 60,000, and half as much damage again to a crowd.
  A shell is 7 s in the air.
- **How long a dome holds**, with all the Power it can use: against one Longreach or one Skybreaker for good; a Downpour 4½ minutes; a Skywheel 55 s.
- Eight domes and eight of these guns with 200 units: 1.2 ms a tick.
