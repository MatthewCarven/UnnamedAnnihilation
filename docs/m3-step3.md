# M3 step 3: wrecks

What gets built, and how the rules (`game/src/sim/`) and the screen side
(`game/src/render/`, `game/src/ui/`, `game/src/main.js`, `index.html`, `style.css`) fit
together. It carries on from `docs/m3-step1.md` and `docs/m3-step2.md`; everything there
still holds unless this page changes it. The game design is in `DESIGN.md`.

**Done when:** after a battle you can send builders over the field and see the Alloy come in,
or send the survivors over it and see them come back with better guns, with one drag either
way; and the two are worth choosing between.

Not in this step: rocks to reclaim, builders that find work by themselves, taking apart your
own living units, AI.

*Built 2026-12-23. Changed on the way: a mark is worth 20%, not 10%; friends sent to a wreck
that one of them is stripping wait a little way off, or they'd shove each other off it for ever;
a building with no Alloy in it yet leaves no rubble; and placing on wrecks says when the store
hasn't room for what's in them. The last clause of "Done when" is only half true: see the
follow-ups in `TODO.md`.*

## Numbers

They are in `defs.js`: `RECLAIM_RATE`, `SALVAGE` and `AREA_MAX`. A wreck's Alloy is `wreck`
in each unit's and building's row, as before.

## Rules

### Wrecks

As before every dead unit leaves one, every fallen building leaves rubble, both hold Alloy,
nobody owns them and they block nothing. New: they can be used up. A wreck with nothing left
in it is gone.

### Reclaim: a builder takes the Alloy

- Anybody who `builds` can: the Prime, Builder Bots, Builder Rovers. Any wreck will do, either
  side's, unit or rubble.
- It works like the other jobs: within `buildRange` of the wreck's nearest edge it stops, faces
  it, holds its fire, and takes out `RECLAIM_RATE × workRate` Alloy a second. It costs no
  Power. Several at one wreck add up. What is taken so far is kept if it stops halfway, and
  the wreck keeps the rest.
- **The Alloy that leaves the wreck is exactly the Alloy that arrives.** It goes in at the end
  of the tick, once the tick's income is in and its spending is out. If there isn't room for
  all of it, only what fits is taken, shared by work rate, and the rest stays in the wreck: with
  a full store a reclaimer waits, and carries on as room comes.
- If more is wanted from a wreck than is left in it, everybody at it, whichever side, gets a
  share by work rate.

### Salvage: a fighting unit takes the gun

- A unit with a `weapon` stands touching the wreck (or on it, or on the rubble) for
  `SALVAGE.time` seconds without shooting. Then the wreck is gone, Alloy and all, and the unit
  has one more **mark**. On its way there it shoots like any unit on a move.
- Each mark adds `SALVAGE.damage` of its weapon's own damage to every shot it fires from then on:
  hits and splash, and the Surge Shot. (Two marks at 0.2 are +40%, not +44%.) A shot in the air
  keeps the damage it was fired with. `SALVAGE.marks` is the most a unit can have. They die with
  it, and its wreck is an ordinary one.
- **What it can use:** the wreck of something with a gun, a unit or a turret, that still holds
  at least `SALVAGE.share` of the Alloy the unit's own wreck would. So a tank learns nothing from
  a rifle bot, the Prime only from another Prime, and nobody from a Solar Array.
- Broken off (a new order, or the wreck used up or run too low) the time spent is lost.
- If two units would finish with one wreck in the same tick, the world's RNG picks who gets it.
  Being earlier in the list, or on one side or the other, must not matter.

### One wreck, or all of them in a circle

Both orders come in two forms: a `target`, or a circle.

- With a circle, each unit deals with the wrecks in it one after another: the nearest to it that
  is of any use to it, that it can get to, and that nobody else of its side is at or on the way
  to. Then the next. Wrecks that fall in the circle meanwhile count too.
- A reclaimer with none left to itself joins the nearest that others are reclaiming, but never
  takes one from under a friend who is salvaging it. A salvager with none left, or with all its
  marks, is done. Done means the next order in its queue, or idle.
- A `target` order is over when that wreck is gone, or no longer any use. Any number of units may
  have it: builders share the work, and of salvagers the first to finish gets the mark. Units
  who couldn't use it at all don't get the order.
- A wreck it can't get near (across water, up a cliff) is passed over, or the order dropped.
  Nobody walks for ever, or stands for ever outside a crowd round a wreck.
- Forty units given one circle must not make forty flow fields in a tick. The orders in
  `answer.js` already start without a path and wait their turn for one if they need it.

### Building where wrecks lie

A builder about to start a site first reclaims the wrecks lying on it: units whose centre is on
its tiles, and rubble that overlaps it. This is part of the `build` order. Here a full store
doesn't hold things up: they come out at the full rate and what doesn't fit is lost.

## The interface

The sim side owns these names; the screen side reads them and submits commands.

- **Commands**, both with `queue`:
  `{ type: 'reclaim', team, ids, target }` or `{ type: 'reclaim', team, ids, x, y, r }`, and
  `{ type: 'salvage', ... }` the same. `target` is a wreck's id; `r` is above 0 and at most
  `AREA_MAX`. Units that can't do it at all are skipped.
- **Orders:** `{ kind: 'reclaim' | 'salvage', x, y, field, target, area }`. `target` is the wreck
  it's going for now, or 0; `x, y` is that wreck, or the middle of the circle before it has one;
  `area` is `{ x, y, r }` or `null`.
- **Wrecks** keep their fields, and get `full`: what `alloy` was to begin with. `alloy` goes down as
  it is reclaimed and needn't be a whole number. `world.wrecks` stays in id order.
  Wreck ids are their own count: they are not in `world.byId`.
- **Units** get `marks` (0 to `SALVAGE.marks`); `wreck`, the id of the wreck a unit is working on right
  now (in place, not on its way), or 0; and `strip`, 0 to 1, how far a salvage has got. `task` is
  `'reclaim'` or `'salvage'` while `wreck` is set. `building` is 0 then.
- **Questions:**
  - `world.wreck(id)` → the wreck, or `null`.
  - `world.wrecksIn(x, y, r)` → the wrecks whose middle is in a circle, in id order.
  - `world.whyNotSalvage(u, k)` → `''` if this unit could use this wreck, else `'noGun'` (it has none),
    `'unarmed'` (the wreck had none), `'small'` (not enough left in it) or `'marks'` (it has them all).
  - `world.wrecksUnder(type, tx, ty)` → the wrecks a building there would have to clear first.
- **`econ[team].reclaimIn`**: Alloy a second coming out of wrecks now. `alloyIn` includes it.
- **Events:** `{ type: 'reclaimed', id, by, team, x, y, z }` when a wreck has been emptied (`by`: one
  unit that was at it); `{ type: 'salvaged', id, by, team, marks, x, y, z }`, `marks` being what the
  unit has now. `id` is the wreck's.

## Screen side

- **Right-click a wreck with builders selected:** reclaim it. Units and buildings under the
  pointer still come first. With only fighters selected a right-click stays a move, since
  battlefields are full of wrecks and stripping one stops a unit shooting.
- **R: reclaim. V: salvage.** Both arm a tool. Click a wreck for that one; press and drag for a
  circle round where you pressed. While dragging, show the circle, what it would catch and what
  it's worth ("14 wrecks, 312 Alloy"; "6 of 14 good for a better gun"), with the wrecks that
  count standing out and the rest dimmed. Shift queues and keeps the tool; right-click or Esc
  during a drag drops the circle, and otherwise puts the tool away. A click on nothing, or on a
  wreck that's no use, says why in a few words.
- **Buttons** for both in the panel, for those who can: nobody finds a key they haven't been told
  of. The panel must still fit at 1024×640.
- **Pointing at a wreck** with units selected shows what it was, the Alloy left in it, and what
  the selected units could do with it.
- **At work:** the panel says who is reclaiming or stripping what and how far along. Reclaiming
  has its own beam, running from the wreck to the builder, and the wreck visibly goes as `alloy /
  full` falls. Salvage shows its progress on the unit. If reclaiming waits because the store
  is full, say so.
- **Marks** on the unit, one to three, our own design: readable at normal zoom on every unit, on
  both sides, not to be taken for holding or selection. The panel says what they add, and shows
  the damage with them in it.
- **Top bar:** Alloy's income shows how much of it is from wrecks while there is any.
- **Placing** on wrecks: say that they'll be cleared first, and what's in them.
- **Many wrecks:** a long game leaves hundreds. Wrecks are drawn as vectors every frame now;
  bake them. A thousand in view, a third of them partly reclaimed, should add no more than about
  2 ms to a frame. Show them faintly on the minimap if it stays readable.
- **Sound** for reclaiming, a wreck emptied, a mark gained: quiet, and capped like the rest.
- The help text; `window.UA` helpers for scripted checks, listed in its comments.

## Checks

A fifth part for `headless.mjs`: `wrecks` (`tools/wreck-checks.mjs`), run by default too, about
20 s or less. Every rule above gets a check, and each check must fail against a deliberately
broken sim. Also: the Alloy in the world adds up through a long game (wrecks, stores, income,
spending, what's lost to a full store); replays of long games with both orders in them; mirrored
sides stay equal, both at the same wrecks in the middle too; the speed of 40 units on circles
among 1,000 wrecks with a battle going on, and of 200 units with 1,000 wrecks lying about.
