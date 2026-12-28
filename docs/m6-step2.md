# M6 step 2: the Sunfall, and the Parasol against it

What gets built, and how the pieces fit together. Everything in `docs/m3-step1.md` to `m6-step1.md` still
holds unless this page changes it. The game design is in `DESIGN.md`.

**Done when:** whoever holds the middle of the map long enough can flatten half a base with one missile; and whoever is on the other end of it knows, has time to act, and can have built something against it.

## Rules

- **A Sunfall Silo** makes Sunfalls when it's told to, one at a time like a factory, and keeps up to three. 1,500 Alloy, 24,000 Power, 600 Isotope and three minutes each; builders can help.
- **Launching** is always by hand: L or the button, then a click on the map or the minimap. One click, one missile, from the fullest silo that has one. Anywhere on the map, but not within 900 of the silo.
- **It can't be called back or turned.** Where and when it lands is settled when it goes: 10 s and one more for every 260 of the way. From start to start that's 23 s on a small map and 36 s on a large one.
- **Everybody sees all of it**, fog or not: that it went up, the way it goes, the ring where it lands and the seconds left. The silo is on everybody's radar for 15 s after, unless there's a jammer by it.
  So a Sunfall is for what can't walk away. A Prime needs 8 s to get out from the middle of the ring.
- **Where it lands:** 9,000 damage in the middle, 1,800 at the edge, 420 away. Units and buildings alike, whoever they belong to. A giant survives one, just.
- **Guns can't shoot it down. A dome doesn't stop it**, and one that it lands on breaks.
- **A Parasol** covers what's within 1,100 of it. It makes interceptors by itself until it has two, at 350 Alloy, 5,000 Power and 120 Isotope each. An enemy Sunfall that will land in the circle is met on its last
  stretch, for certain, and nothing comes down.
- **One interceptor for one missile.** The way past a Parasol is more missiles at once than it has interceptors, or to shoot it to bits first. Two that cover the same place share the work: the nearest goes, and none goes twice.
- An interceptor needs 3½ s before the landing to get there. One that's finished later than that stays in.

## How it is built

- `sim/missiles.js`: `world.missiles`, with what's in the air (`list`), the interceptors (`guards`), and `plan`, which says every tick which Parasol sees to which missile. The screen asks the same
  (`held`), so "your Parasol has it" is true, short of the Parasol being lost. Where a missile is follows from when and where it left: nothing is worked out from tick to tick.
- `MISSILE_DEFS` in `defs.js`; `loads` on a building: what it makes and keeps. `makesOf(type)` is what a building makes when it's told to, `MADE` units and missiles by type. `stock` on a building: how many are ready.
- The command `launch`. Events `loaded`, `launch`, `guard`, `intercepted`, `landed`; all but the first and the third are for everybody (`OPEN` in `sight.js`), and so is `world.missiles`.
- `render/missiles.js` draws them, the rings and the aim. `threat()` in `main.js` is the banner that counts down.
- `tools/missile-checks.mjs`: `node tools/headless.mjs sun`. Each rule was broken in a copy, one at a time, to see that a check notices.
- The opponent makes none of it, doesn't launch, and doesn't get out of the way. That's step 3, so for now a Sunfall on its Prime wins the game.

## Measured

- 200 units fighting with 220 Sunfalls in the air: 1 ms a tick.
- Normal lives through nine Sunfalls beside its base in eight minutes, and goes on playing.
