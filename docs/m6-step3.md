# M6 step 3: an opponent that uses the end of a long game, and answers it

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m6-step2.md` still
holds unless this page changes it. The game design is in `DESIGN.md`.

**Done when:** whoever plays a long game against Normal or Hard can get a Sunfall, a Skybreaker or a Groundswell thrown at him, and can't win with a Sunfall on its Prime.

Easy does none of this, on purpose: whoever is new and gets as far as a Sunfall has earned it.

## What it does

- **It gets out from under a Sunfall.** Everybody of its who stands in the ring takes the shortest way out of it, and waits there until it has landed; so do those about to walk in. Until then
  they get no other orders. One of its own counts as well. If a Parasol of its has the missile, nobody moves.
- **What its Isotope goes on is a matter of temperament** (`finish` in `levels.js`): most begin with a Crucible and giants. The Raider goes for Sunfalls first and the Digger for a Skybreaker, but only once
  an Isotope Tap pays for it. The next thing comes when Isotope is left over.
- **Skybreaker**, or a Skywheel for whoever likes gatlings: at home, if there's enough within its reach that it knows of. Otherwise it's skipped.
- **Sunfalls** go where they flatten the most for each one it takes. Against a Parasol it knows of it saves up until it has one more than that can stop, and sends them together. Where one of its own was shot
  down there must be a Parasol, seen or not. It doesn't aim at a place it has just flattened, though in the fog it still remembers what stood there; nor at one where its own army is.
- **Bell Jars** go up over the best of its base once something shells it, **Parasols** once the enemy has a Sunfall Silo that it has seen, or has launched one. Either way if there's Isotope to spare.
- **It doesn't shell what's under a dome** as long as there's anything else.
- **Groundswells** are among what its Crucible makes, about one in five. They come along behind an attack and shell from there.

## How it is built

- `ai/ducking.js`: the rings, who has to get out and which way. Every order the opponent gives goes past `allow`, which takes out those who are ducking, and drops what would send somebody into a ring.
- `ai/late.js`: what Isotope goes on (`wants`), what stops the enemy's (`answers`), and its own Sunfalls (`run`, `target`, `needs`).
- `ducks`, `skies`, `silos`, `jars` and `parasols` in `levels.js`; all 0 on Easy.
- In `ai-checks.mjs` the scenes `sunfall`, `sentIn`, `covered`, `launches`, `struck`, `finishes`, `answers` and `domed`; and the `foe` line of `sun`, one on its Prime's head every 50 seconds on real maps. Each habit was broken in a copy to see that its scene notices.
- Fixed on the way: a building begun between its look and its plan wasn't counted, so it now and then began two Sunfall Silos.

## Measured

- **No harder** (thirty fresh small maps, each level against what it was before this step): Normal wins 12 and loses 18, Hard wins 15 and loses 13, with two without an end. Until the late game comes into it, it plays exactly as before.
- Between two computers a small map is decided at about minute 19 on Hard and 28 on Normal, just as the first of this goes up: two Sunfalls launched in Normal's thirty games. **Against a side that only defends** itself it all comes out: on medium maps the
  two Raiders among six sent off five and six Sunfalls in 40 minutes, and three of the other four made giants, two of them a Groundswell.
- **With the Sunfall or the Skybreaker first, come what may,** Normal won 7 of 32 against its old self, and drew 2: it stood waiting for Isotope while the other side had giants. Only once a Tap is paying for it, 11 of 32 and one draw; its old self with the same two temperaments, 13 of 32.
- **Getting out of the way:** one on its Prime's head every 50 seconds for ten minutes, 21 games: never caught. On grown bases, 9 of some 3,000 units were still in the ring when one landed.
- **A Groundswell** by itself is worth its price against a mix of tech level 1. For the same Alloy it loses to giants and, just, to Gadflies; it hardly beats Troopers and Millstones, and beats all others well.
- **Counting what it has as of now** and not as of its last look would make Hard a good deal better, for reasons that have nothing to do with any of this: 23 of 30. It starts nothing twice then. Only the dearest buildings are counted
  that way for now; the rest is for whoever breeds a better Hard (`TODO.md`).
- A think costs what it did, 0.11 ms on average with 170 units.
