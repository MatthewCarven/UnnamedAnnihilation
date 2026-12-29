# Heavy Rotation — design plan

*Draft 1, 2026-12-15, as Unnamed Annihilation. M0 to M3, the first half of M4 and all of M5 and M6 are built (see "Decided"); the rest is the plan to argue with.*

## The pitch

A browser RTS in the spirit of the late-90s big-battle games: hundreds of units, an
economy that flows instead of ticking in lumps, real projectiles over real terrain,
and long-range guns that shell the far side of the map. Three tech levels. Every big
gun comes in a **rotary (gatling) version**.

Total Annihilation is the inspiration for the *feel*. The world, faction, unit names,
resources and look are our own — nothing lifted from it.

## Pillars

1. **Scale.** 300+ units fighting at once, smoothly, in a browser tab.
2. **Physical combat.** Shots travel and can miss. Artillery arcs over hills, hills
   block direct fire, high ground adds range. Dead units leave wrecks.
3. **Flow economy.** Income and spending are rates per second. Nothing costs a lump
   sum up front; if you overspend, everything slows down together.
4. **Big guns.** The late game is artillery and superweapons, answered by raids,
   jammers, shields and counter-battery fire.
5. **Rotary everything.** Single-barrel for the alpha strike, rotary for the
   sustained hose. Both, for most weapons.

## Resources — three, not two

| Resource | Where it comes from | What it's for | What it does to the game |
|---|---|---|---|
| **Alloy** | Extractors on fixed deposits; reclaiming wrecks (and rocks, later) | Everything | Map control: deposits are worth fighting over |
| **Power** | Solar, wind (varies by map), geothermal vents, fusion (T2) | Building drains it; lasers, rotary spin-up and the commander's Surge Shot spend it per shot | Big guns need big generators, which are big targets |
| **Isotope** | Holding the few Rift vents, better with an Isotope Tap on them (T2); or a Synthesizer that turns lots of Power into a trickle | T3 units, superweapons, shields | A reason to fight over the middle of the map all game long |

**Flow rules.** A builder has a work rate. Building something drains its cost spread
over its build time, scaled by how much work is being put in. When demand outruns
income plus storage, every consumer gets the same fraction (a proportional stall).
Storage has a cap; overflow is wasted.

## Three ideas borrowed from other games

Mechanics only; names, units and art stay our own. All numbers are first guesses, to
tune once they can be played.

### Neighbour bonus (M3, first step; idea from Supreme Commander)

Buildings that touch help each other. Touching means sharing at least one tile of
edge; corners don't count.

| Put this | beside this | and |
|---|---|---|
| Any generator | a factory | the factory uses 10% less Power |
| Any generator | a turret or gun that spends Power | each shot costs 10% less Power |
| Alloy Silo | a factory | what it builds costs 5% less Alloy |
| Alloy Silo | an Extractor | the Extractor digs 5% more Alloy |
| Battery | a generator | the generator makes 5% more Power |

- Each row counts up to three neighbours, so 30% at most for the 10% rows and 15%
  for the 5% rows. One building can help several neighbours at once.
- Bonuses come from a building being there, never from another bonus, so they don't
  chain and the order things were built in doesn't matter.
- Only finished buildings give or get a bonus, and it goes when the neighbour dies.
- **The catch:** generators and Batteries explode when they die, and like the
  Prime's blast it hurts both sides. A packed base is efficient and burns down in one
  go; a spread-out one wastes Power and survives shelling.
- Buildings block the way, so a factory's exit tiles are kept clear: nothing can be
  placed there.
- While placing a building, lines show which neighbours it would help and by how much.

### Salvage (M3, last step; idea from Command & Conquer: Generals)

A wreck is worth something in two ways: a builder reclaims it for its Alloy, or a
fighting unit strips it for a better gun and the Alloy is lost.

- Order a fighting unit onto a wreck. It stands there for 3 s, can't shoot
  meanwhile, and the wreck is gone.
- It gains a mark: +20% damage, three marks at most. Marks show on the unit and die
  with it.
- The wreck must be of something that had a gun, and hold at least half the Alloy the
  unit's own wreck would. A tank learns nothing from a rifle bot, and the Prime only
  from another Prime.
- Either job can be given for one wreck or, with one drag, for all of them in a circle.

### Capture and hold (M5, with Isotope; idea from Company of Heroes)

Rift vents pay whoever holds the ground round them.

- Each vent has a circle round it, six tiles in radius. Units of one side alone in it for
  10 s capture it. While an enemy of its holder is in it, it pays nobody.
- It stays yours when you leave, until the enemy captures it.
- A held vent pays a trickle of Isotope from the start of the game, before anyone has
  T2. An Isotope Tap (T2) built on it pays much more, but only while you hold it.

## Tech levels

No research tree. Tech is *buildings that build buildings*.

| Tier | How you reach it | What it's about |
|---|---|---|
| **T1 Field** | You start with the Prime (commander) | Expand, grab deposits, light skirmishes |
| **T2 Advanced** | A T1 factory builds an Advanced Builder (pricey), which builds T2 factories | Heavy units, artillery, the first rotary heavies, radar war, Isotope |
| **T3 Experimental** | An Advanced Builder builds a Crucible; everything there costs Isotope | Giant walkers, superweapons, shields |

## The rotary (gatling) line

- **Spin-up.** Rate of fire ramps from about 20% to 100% over a couple of seconds of
  firing, and winds back down when idle.
- **Heat.** Sustained fire builds heat; at max the weapon must vent and goes quiet
  for a few seconds. Micro: pull back to vent, push in spun-up.
- **Spread.** Wider scatter than the single-barrel version. Great into crowds and
  areas, poor at sniping one target far away.
- **Upkeep.** Roughly 1.4× the cost, and it draws Power while spinning.

The trade: single-barrel wins the first second of a fight and the long shot; rotary
wins the tenth second. A rotary unit caught cold is in trouble.

## Roster (v1: one faction, both sides mirror it)

Each name must be our own: check a new one against existing RTS games before it goes in
(`docs/names.md` has how, and what was taken). Range bands: short / medium / long /
extreme (the superweapons reach most of the map).

### T1 Field

| Unit | Role | Rotary version |
|---|---|---|
| **Prime** (commander) | Builds all of T1. Rifle, plus Surge Shot: one huge shot for a big gulp of Power. Explodes hard. Lose it, lose the game (default mode) | — |
| Builder Bot / Builder Rover | Construction; bot is cheap and climbs, rover is faster and tougher | — |
| Trooper | Light rifle bot, cheap swarm | **Chatter** — minigun bot |
| Stovepipe | Rocket bot, good vs vehicles, can shoot at air later | — |
| Gadfly | Fast scout buggy | — |
| Anvil | Light tank | **Riveter** — light gatling tank |
| Flak Wagon | Mobile anti-air (matters once air arrives) | — |
| Pulse Tower | Light laser turret, Power per shot | **Spinner Post** — light gatling turret |
| Barricade, Radar Mast | Wall segment; radar | — |
| Extractor, Solar Array, Wind Turbine, Geothermal Tap, Alloy Silo, Battery | Economy and storage | — |
| Bot Yard, Motor Yard | Factories | — |

### T2 Advanced

| Unit | Role | Rotary version |
|---|---|---|
| Advanced Builder Bot / Rover | Build T2 and the Crucible | — |
| Slab | Heavy tank | **Millstone** — heavy gatling tank |
| Highball | Mobile artillery truck | **Drumroll** — rotary mortar carrier |
| Volley | Long-range missile truck, kills structures | — |
| Needle | Long-range laser bot, sniper | — |
| Murk | Radar-jammer vehicle | — |
| Limelight | Heavy laser tower | **Turnstile** — heavy gatling emplacement |
| **Longreach** | **The big long-range cannon.** Fixed. Shells targets about a third of a small map away: slow, huge hit, big Power per shot | **Downpour** — six barrels, spins up, hurls a stream of smaller shells with wide scatter. Area denial |
| Skyguard | Missile anti-air battery | — |
| Long-range Radar, Jammer Tower | Radar war | — |
| Deep Extractor, Fusion Plant, Isotope Tap, Synthesizer, Vault (big storage) | Economy | — |
| Advanced Bot Yard, Heavy Motor Yard | Factories | — |

### T3 Experimental (costs Isotope)

| Unit | Role | Rotary version |
|---|---|---|
| Crucible | The experimental factory | — |
| Steeplejack | Giant assault walker, a heavy cannon on each arm, steps over walls and climbs what bots can't | **Carousel** — twin gatling arms |
| Groundswell | Slow crawler carrying a long-range cannon: artillery that walks | — |
| **Skybreaker** | Extreme-range cannon, most of the map | **Skywheel** — the rotary Skybreaker. Enormous upkeep, wide scatter, terrifying |
| Sunfall Silo / Parasol | Strategic missile / anti-missile | — |
| Bell Jar | Shield bubble: stops projectiles, drains Power per hit. The answer to the big guns | — |

**Counters to artillery:** fast raids, Murk jammers (it can't hit what it can't see),
Bell Jar shields, and your own guns firing back.

## Under the hood

- **Plain HTML and JavaScript (ES modules).** No build step, no framework, no
  libraries. The folder drops straight into `site/games/<name>/`. ES modules don't
  load from `file://`, so local play goes through a tiny static server.
- **Canvas 2D, top-down**, with heightmap-shaded terrain. Units drawn as vectors in
  code (no sprite files): team colours, turning turrets, recoil, muzzle flash,
  particles. The renderer is separate from the sim, so WebGL can replace it later
  without touching game logic.
- **Simulation apart from rendering.** Fixed 20 ticks a second; the screen
  interpolates between ticks. The sim touches no DOM and uses a seeded RNG, so it is
  deterministic: it runs headless in Node for AI-vs-AI test matches, and it gives us
  replays and lockstep multiplayer later for free-ish. To keep that true across
  browsers, sim code never calls `Math.random`, `Math.sin/cos/tan/atan2/exp/pow/log`
  (engines may round those differently); it uses `+ - * /`, `Math.sqrt`,
  `Math.floor/abs/min/max` and our own lookup-table trig.
- **Map:** tile grid with a heightmap; slope limits per movement class (bots climb
  steeper than vehicles).
- **Pathfinding:** flow fields for group moves, A* for lone units, a spatial hash for
  neighbours and crowd separation.
- **Projectiles in 2.5D** (x, y, height): ballistic arcs for artillery, straight
  lines for lasers, terrain line-of-sight for direct fire, range bonus from height.
- **Fog of war and radar.** Radar shows blips, not identities; jammers hide blips.
- **Data-driven.** Every unit, building and weapon lives in one defs file. A gatling
  version is a copied row with a `rotary: {...}` block.
- **AI opponent:** build order, expands to deposits, techs up (from M5), attacks in waves that grow.
  Levels differ in how fast it looks and how hard it presses, never in what it's given.
- **Sound:** synthesized with WebAudio (no audio files): cannon thumps, the rotary
  whine climbing as it spins up.

### Left out of v1 (on purpose)

Air units (first thing after v1: fighters, bombers, transports), naval, a second
faction, multiplayer, campaign.

## Milestones

Each is roughly one session, and each ends with something you can run.

| # | Milestone | Ends with |
|---|---|---|
| M0 | Skeleton | Page, canvas, camera pan/zoom, generated terrain drawn, fixed-tick loop, Node headless runner |
| M1 | Movement | Select, move, shift-queue, pathfinding, collisions, minimap |
| M2 | Combat | Weapons, projectiles, damage, death, wrecks, the rotary mechanic |
| M3 | Economy and building | Alloy and Power flowing, builders, factories, construction, the neighbour bonus, reclaim, salvage. Three steps, in `TODO.md` |
| M4 | **T1 playable** | Full T1 roster, AI opponent, win/lose, menu. **First upload to the site (alpha)** |
| M5 | T2 | Tech-up, artillery, Longreach and Downpour, fog/radar/jamming, Isotope with capture and hold |
| M6 | T3 | Crucible, experimentals, superweapons, shields |
| M7 | Polish and release | Sound, balance passes via headless AI-vs-AI, more maps, hotkeys, performance |

## Earlier attempts in the Programming folder

`Gemini TA Html` (a built bundle), `Gemini Total Annihilation` (Three.js + TypeScript
+ Vite, about 6,400 lines) and `Gemini WebRTS` (plain JS, about 4,500 lines). Two are
already on the site as `gemini-ta` and `web-rts-gemini`. The plan is to start fresh
with the architecture above, and mine those for ideas where useful. I haven't read
their code yet.

## Decided

- **2026-12-15 — View: 2D top-down canvas** (Matthew). Not 3D.
- **2026-12-15 — Maps are generated from a seed, mirrored for fairness** (Claude,
  M0). Every map has 180° rotational symmetry, so both players get the same
  ground, deposits and vents. Sizes: small 128, medium 192, large 256 tiles of 32
  world units (since 2026-12-28 192, 288 and 384, below). Each start sits on a flat pad with four Alloy deposits; Rift vents
  sit dead centre and as a midfield pair; one geothermal vent pair per map.
  Hand-made maps can come later in the same format.
- **2026-12-23 — Deterministic trig** (Claude, M1). Angles are integers, 65,536
  to a turn; 0 is east, 16,384 south (screen y runs down). Sine and cosine read
  a quarter-wave table built at load by a Taylor series; atan2 reduces to an
  octant, shifts by 30° above tan 15°, and sums a short series, then rounds.
  Only `+ - * /` and `Math.sqrt`, so every engine gets the same bits; a
  fingerprint of the table is checked in Node and matched in the browser.
- **2026-12-23 — Movement classes** (Claude, M1). Measured on 450 generated
  maps: land slope median about 0.17, 95th percentile 0.58. **Vehicles: slope up
  to 0.6** (31°), the lowest value that links the two starts on all 450
  maps (the worst needed 0.58). **Bots: up to 1.0** (45°): only the sheerest
  cliffs stop them, so they cross ridges vehicles must go round. Nobody
  enters water yet. Diagonal steps need both side tiles open.
- **2026-12-23 — Unit speeds** (Claude, M1), world units per second (a tile is
  32): Prime 54, Trooper 72, Anvil 62, Gadfly 128. Turn rates (°/s): 220,
  540, 150, 260. Everything drives forward along its facing (no strafing),
  slows for sharp turns and brakes to stop on its slot.
- **2026-12-23 — Orders are commands** (Claude, M1). The UI submits
  `{ type: 'move', team, ids, x, y, queue }`; the world applies it at the next
  tick and logs it with that tick. A second world fed the log replays the game
  exactly (checked). This is also the shape lockstep multiplayer will need.
- **2026-12-23 — Pathfinding** (Claude, M1). One flow field per (class, goal
  tile), shared by every unit of that class in the order and cached (32
  fields). Dijkstra with integer costs (10 straight, 14 diagonal, +6 beside a
  wall, so paths keep off cliff edges) on a bucket queue: about 1.5 ms on a
  medium map, 3 ms on a large one. Units string-pull: they head for the
  farthest of the next 12 field steps they can see in a straight line with
  clearance, or straight for their slot when it's in sight. If a unit makes
  no progress for 1.5 s it follows the field tile by tile for 3 s.
- **2026-12-23 — Formations** (Claude, M1). Slots on a loose grid round the
  goal, rows across the direction of travel, about square (10 units: 4 wide, 3
  deep), spaced by the group's biggest unit plus 12. A slot must be in the
  group's region, clear of walls, and in a straight line from the centre.
  Units are matched to slots front-to-back then left-to-right, so paths don't
  cross. Units that can't reach their slot because others stand there stop
  after 2.5 s without progress within 200 units of it.
- **2026-12-23 — Unit look** (Claude, M1). Our own vector designs in team
  colours: Prime a six-sided walker with shoulder pods and a bright core,
  Trooper a two-footed bot with a long rifle, Anvil a tracked hull with a
  round turret, Gadfly an arrowhead buggy. Zoomed out they become hexagon,
  circle, square and triangle icons.
- **2026-12-23 — Damage lands at the end of the tick** (Claude, M2). Every unit
  picks a target, turns and fires; then shots fly; then the tick's damage is
  taken off all at once. So being earlier in the list is worth nothing, and two
  units that kill each other in one tick both die. Target searches are spaced by
  6 to 10 ticks at random (the world's RNG), so neither side always looks first.
- **2026-12-23 — Shots** (Claude, M2). Direct fire is a straight line from the
  muzzle to 55% of the way up the target, stopped by the ground; a unit doesn't
  fire if a hill is in the way. Artillery has a fixed launch slope (1.1, or 1.9 or
  3.4 if something is in the way) and the speed is solved from the distance, with
  `Math.sqrt` only. Both lead a moving target. High ground adds 0.6 of range per
  unit of height above the target, up to 20%. Muzzles sit 13 to 22 above the
  ground: on generated maps that leaves about 90% of 200-unit shots clear and
  80% of 300-unit ones, so ridges matter without being a nuisance.
- **2026-12-23 — Friendly fire** (Claude, M2). Shots pass your own units by.
  Splash from a shot a unit chose to fire spares its own side. The Surge Shot,
  which you aim yourself, and a dying Prime hurt everybody. Splash falls off in a
  straight line to 20% at the rim.
- **2026-12-23 — Rotary numbers** (Claude, M2). Cold rate 20% of full; 2.2 to 4 s
  to spin up; about 7 to 10 s of full-rate fire to overheat; 2.6 to 4.5 s venting.
  Measured face to face: 1.6 to 1.8 times the single barrel's damage over 40 s,
  but only 70 to 85% of it in the first second (the Drumroll 28%), with 10 to 15%
  less range and two to five times the spread. One against one the rotary wins;
  at equal cost (in the open, with Power) Chatters mostly beat Troopers, and between
  Anvils and Riveters whoever is standing its ground wins. Without Power the
  gatlings lose badly.
- **2026-12-23 — Turrets and steadiness** (Claude, M2). Vehicles' turrets turn all
  the way round. Bots twist: Trooper and Chatter 70° either side, Stovepipe 25°,
  Prime 120°. A standing unit turns its hull when its gun can't reach. Artillery
  must stand still to fire, and can't hit anything nearer than 190.
- **2026-12-23 — Orders** (Claude, M2). Move shoots on the way without stopping;
  attack-move stops for whatever comes in range; attack chases one unit to 93% of
  range; idle units shoot whatever comes in range (and since M3 step 2 answer fire
  from beyond it). A Surge Shot cuts in ahead of the current orders, which then
  carry on.
- **2026-12-23 — Wrecks** (Claude, M2). Every dead unit leaves one, holding a fixed
  amount of Alloy (12 for a Trooper, 400 for a Prime). They block nothing.
- **2026-12-23 — Effects are not the sim's business** (Claude, M2). Each tick
  leaves a list of events (shot, hit, death, vent). Effects and sound are built
  from it, on simulation time, and nothing is read back.
- **2026-12-23 — Resources: Alloy, Power and Isotope** (Matthew). All three stay,
  under those names.
- **2026-12-23 — Neighbour bonus, salvage, capture and hold** (Matthew). All three
  are in, neighbour bonus first. The rules and numbers above are Claude's first draft.
- **2026-12-23 — Base numbers** (Claude, M3). Costs and output are in
  `docs/m3-step1.md`. Power is kept scarce on purpose: with plenty of it, the
  neighbour bonus is worth nothing.
- **2026-12-23 — Idle units answer fire** (Claude, M3 step 2). An idle unit hurt by
  something it can't reach goes after it, up to 750 beyond its own range, then
  returns to its post; idle friends close by join in. The Prime, builders and units
  told to stop (now "stop and hold") stay put. Artillery does answer: when it didn't,
  the last Highball of an attack could flatten a base while everybody watched.
- **2026-12-23 — Guns get Power first** (Claude, M3 step 2). Builders and factories
  share what guns leave. A Pulse Tower without Power doesn't shoot; a gatling falls
  back to its cold rate, a fifth of full. The Surge Shot now recharges in 15 s, for
  600 Power: four times as long on the Prime's own Power alone.
- **2026-12-23 — Turrets** (Claude, M3 step 2). For the same Alloy a turret mostly
  holds off a squad on open ground, and loses to one half as big again. Stovepipes
  beat both kinds; Anvils are even with Pulse Towers.
- **2026-12-23 — Repair and scrap** (Claude, M3 step 2). Repairing something whole
  costs half its price. Scrapping a building gives back half its Alloy, less for
  damage, and none of the Power.
- **2026-12-23 — Wind** (Claude, M3 step 2). One speed for the whole map, drifting
  between limits set by the seed. A turbine beat a Solar Array for its Alloy on 10 of
  24 maps, so it's worth reading the wind first.
- **2026-12-23 — Reclaim** (Claude, M3 step 3). A builder takes out 10 Alloy a second times
  its work rate, for no Power. With a full store it waits, and the wreck keeps the rest.
  Clearing a building site is the exception: that goes on regardless, and what doesn't fit
  is lost (the label says so beforehand). A battle of 20 a side leaves about 840 Alloy,
  which takes two Builder Bots 100 s.
- **2026-12-23 — A mark is worth 20%, not 10%** (Claude, M3 step 3). In trials a squad
  that had just won a fight met a fresh one. Unmarked it beat seven fresh units in 5
  of 40 trials and eight in 1; with marks at 10% that was 19 and 7, and at 20% it was
  26 and 19. Marks add up rather than multiply: three are +60%.
- **2026-12-23 — Salvage is always asked for** (Claude, M3 step 3). It has its own key and
  button, and a right-click never starts it: battlefields are littered with wrecks, and a
  unit stripping one can't shoot. Builders do reclaim with a right-click.
- **2026-12-23 — Sharing wrecks** (Claude, M3 step 3). Units on a circle each take the
  nearest wreck that's any use and that no friend is on. Builders with none left help each
  other. Friends sent to a wreck that one of them is stripping wait a little way off. If two
  units finish with a wreck in the same tick, lots decide.

- **2026-12-23 — Lose your Prime, lose the game** (Claude, M4 step 1; the default mode in the plan). What the
  beaten side has left goes up, outwards from where its Prime fell. Both in one tick is a draw.
  A game starts with a Prime each; "Army and base" is there for a shorter one.
- **2026-12-23 — The opponent plays by the player's rules** (Claude, M4 step 1). No level gets extra
  Alloy, Power, health or sight. It looks every 3 s on Easy, 2 on Normal and 0.6 on Hard. Each game it draws one of
  five temperaments: steady, swarm, tanks, raider or digger.
- **2026-12-23 — Time to build, growing attacks, soft targets, a careful Prime, no salvage** (Matthew,
  M4 step 1), for the opponent. It leaves you alone for the first 12, 8 or 6 minutes, and each attack is 40% bigger than the last.
- **2026-12-23 — Small attacks first on Easy and Normal** (Claude, M4 step 1). With all its army allowed to
  come as soon as it was complete, Easy's first attack was often 50 units. Against a careful beginner it's now about 4, 6, 9, 13
  and 18 before it presses, and Normal's four go from 8 to 20.

- **2026-12-24 — Easy stays as it is** (Matthew, after playing it): too easy for somebody who knows these games, a
  good start for completely new players.

- **2026-12-24 — Twelve new names** (Matthew). The old ones were in other strategy games: Highball was Howler, Drumroll
  Drumfire, Millstone Shredder, Limelight Bastion, Turnstile Thresher, Downpour Hailstorm, Steeplejack Ironback, Carousel Ravager,
  Groundswell Siegebreaker, Skywheel Tempest, Parasol Aegis and Bell Jar Bulwark.

- **2026-12-24 — The game is called Heavy Rotation** (Matthew), after its gatling guns. `docs/names.md` has what else was on the list.

- **2026-12-27 — Tech level 2 is dear to get into and worth it once you're there** (Claude, M5 step 1). An Advanced Builder and a Heavy
  Motor Yard come to about 1,140 Alloy, half an army at the time, and pay for themselves over the next five minutes or so. For
  the same Alloy a Slab does as well as half as much again of tech level 1 on open ground, a Millstone as well as three quarters
  more. At first both were weaker, and tech level 2 lost the computer more games than it won, even with the first yard for nothing.
- **2026-12-27 — What beats what at tech level 2** (Claude, M5 step 1). Limelights and Turnstiles stop Slabs; Millstones beat Limelights
  and are even with Turnstiles; Highballs and Drumrolls beat every tower and lose to anything that reaches them. Behind a front line a
  Highball does more damage for its price than anything else: 2.9 Alloy's worth for each Alloy in computer games, against a Slab's 1.2 and an Anvil's 0.9.
- **2026-12-27 — Turrets take orders** (Claude, M5 step 1): one enemy first, or for the big guns a spot on the ground.
- **2026-12-27 — A Deep Extractor takes the place of an Extractor** (Claude, M5 step 1), which is scrapped as work starts: 2.5 times as
  much Alloy, after a while with none.

- **2026-12-28 — Fog hides who, not what the land is like** (Claude, M5 step 2). Hills, water and deposits are on the map from the start, so the first
  choices don't hang on luck. Buildings stay on it as last seen. When the game is over everything is shown.
- **2026-12-28 — Artillery can't see what it shoots at** (Claude, M5 step 2). Everybody else sees further than they shoot. A Highball
  sees less than half as far as it shoots, a Longreach a fifth. So a big gun needs a radar or somebody out there, and a jammer, or killing the scout, is an answer to it.
- **2026-12-28 — Shooting gives you away** (Claude, M5 step 2): five seconds of a mark on their radar, for whoever was hit. Otherwise being
  shelled from out of the dark leaves nothing to do about it.
- **2026-12-28 — Fog is on unless you turn it off** (Claude, M5 step 2), and without it nobody can build radars and jammers.
- **2026-12-28 — The opponent plays in the same fog** (Claude, M5 step 2). It reads nothing but what its own side knows; it sends scouts, remembers and guesses. Easy doesn't look about.

- **2026-12-28 — Everybody starts with 2,000 Alloy and 2,000 Power** (Matthew), and room for 2,500 of each; it was 1,000 and 1,500. The first
  factory comes no sooner, as that hangs on how fast the Prime builds, but nothing stalls after it: a Normal's first five fighters come 40 seconds
  sooner, and at six minutes it has 16 where it had 12.
- **2026-12-28 — Giants are paid for in Isotope** (Claude, M5 step 3). For their Alloy they beat everything else about two to one; what holds them back is that
  Isotope comes from the vents, and hardly anywhere else. Priced like tanks, they only cost whoever made them the game.
- **2026-12-28 — A vent stays yours when you leave it** (Claude, M5 step 3), and everybody sees whose it is. So holding ground is a matter of
  coming back in time, not of standing about.
- **2026-12-28 — The opponent gets no harder for now** (Matthew). What it gained from squads and giants it gives back in time: its first attack comes a minute later on Normal and Hard, and Normal goes for tech level 2 a minute later too.

- **2026-12-28 — A dome stops shots and nobody else** (Claude, M6 step 1). It keeps out all that comes from outside, big or small, and nothing that's
  inside already. So the answer to a Bell Jar is to walk in, or more fire than it can take, and it's no use for sitting behind.
- **2026-12-28 — The biggest guns reach the other base** (Claude, M6 step 1), but on large maps. A shell takes seven to ten seconds and strays, so they're for buildings; and one Bell Jar with
  Power holds off one Skybreaker for good.

- **2026-12-28 — Everybody sees a Sunfall coming, and where** (Claude, M6 step 2). One that lands without a word would end games out of nowhere. This way the Prime can walk out of the ring, and
  what's lost is what can't walk. Launching is always by hand.
- **2026-12-28 — A Parasol never misses, and never has more than two** (Claude, M6 step 2). Defence costs between a fourth and a fifth of the attack, missile for missile, but it can be swamped; so it's worth
  saving three up, and worth having two Parasols. A Bell Jar is no help against it, or nobody would build a Parasol.

- **2026-12-28 — What a computer spends its Isotope on is a matter of temperament** (Claude, M6 step 3). There's never enough for everything, so games end differently: with giants, with a gun that
  reaches the other base, or with a Sunfall. Domes and Parasols it builds as answers, once it has something to answer.
- **2026-12-28 — On Easy nobody runs from a Sunfall** (Claude, M6 step 3). Whoever is new and gets that far has earned the win. On Normal and Hard everybody walks out of the ring.
- **2026-12-28 — The opponent may get harder, but needn't** (Matthew): "I can always knock it down to easy", "don't go out of your way though". It came out even with what it was.

- **2026-12-28 — Bigger maps, and no more Alloy on them** (Matthew). Each size is half as wide again: 192, 288 and 384 tiles across, more than twice the ground, with as many deposits as before
  (about 20, 28 and 36), three Rift vents and a geothermal vent as near to each base as it was. So there's room between the sides, deposits are further apart, and each is worth more. The Skybreaker and the
  Skywheel reach half as far again, so that they still go from base to base on every small map (Claude). The same map number gives another map than before.

- **2026-12-28 — A fourth level, Full Spin** (Matthew's name), above Hard. Its numbers were bred, not chosen: 3,000 games between opponents, the best kept each time. It builds no turrets
  and no radar, and makes mostly Anvils. Easy, Normal and Hard stay as they are, and Easy is still what a first game gets. `docs/bred.md` has what wins and what was measured.

- **2026-12-29 — Full Spin's first attack waits until minute seven** (Matthew), as Hard's does. It was bred to leave from minute two, and was at the door before a person had more than a fighter or two. It builds from the first
  second as before: Matthew didn't want it held back, as that would be cheating. It still beats Hard in 113 of 120. (Minute ten since the same evening: below.)

- **2026-12-29 — Two extra builders for whoever plays Full Spin** (Matthew): a Builder Bot and a Builder Rover beside the Prime from the first second, for the player and not for it. The start page says so. The opponent
  gets nothing for free at any level; what it has over a person is being everywhere at once, and this is for that. With the same help Hard wins about 3 games in 10 against it, and 1 in 17 without.

- **2026-12-29 — And ten minutes before it attacks** (Matthew), not seven: time for a proper defence, with a much bigger army at the end of it. The start page and the first message promise it, and the checks hold it to that: no attack and no raid
  sooner. Its scouts still shoot at what they pass, and out on the map its squads still fight over Rift vents.

- **2026-12-29 — A game can be saved and taken up again** (Matthew's idea). As many saves as there's room for, and one quick save (Ctrl+S) that the next one replaces. They stay in the browser. A loaded game stands still until the player goes on, so that there's time to look round.
  A save is the whole state and not the orders: played over again from its orders, twenty minutes on a large map would take a minute or more to load. What comes back plays on exactly as the first would have, but for the opponent beginning a new round of thinking as it's saved,
  which it does in both. A save from an older version of the game takes today's numbers for units and buildings; it's tried out on a copy first, and refused if that goes wrong.

### The opponent's levels with Full Spin

In the fog, on today's bigger maps, each map from both sides, on maps nothing was tuned on. With its first attack as bred, from 2:08; from 7:00 it wins 57 of 60 and 56 of 60 against Hard. More in `docs/bred.md`.

| | Games | Result | Median length |
|---|---|---|---|
| Full Spin v Hard, small | 120 | 117 to 3 | 12:32 |
| Full Spin v Hard, medium | 120 | 116 to 4 | 15:11 |
| Full Spin v Hard, large | 40 | 36 to 4 | 23:30 |
| Full Spin v Normal, small | 120 | 120 to 0 | 11:32 |
| Full Spin v Normal, medium | 120 | 120 to 0 | 14:41 |
| Hard v Normal, small | 120 | 113 to 7 | 16:53 |
| Hard v Normal, medium | 120 | 115 to 5 | 22:27 |

### The opponent's levels as of M6 step 3

Against each other as in the table for M5 step 3 below. Against what it was, on small maps it wasn't tuned on:

| | Games | Result | Median length |
|---|---|---|---|
| Hard v Hard as it was | 30 | 15 to 13, two without an end | 18:42 |
| Normal v Normal as it was | 30 | 12 to 18 | 28:18 |

### The opponent's levels as of M5 step 3

In the fog, with 2,000 of each to start with, on small maps it wasn't tuned on. "As it was" is without squads and giants, and with step 2's times.

| | Games | Result | Median length |
|---|---|---|---|
| Hard v Normal | 30 | 30 to 0 | 16:13 |
| Normal v Easy | 30 | 30 to 0 | 20:16 |
| Normal v Normal | 30 | 17 to 13 | 28:46 |
| Hard v Hard as it was | 30 | 15 to 15 | 19:55 |
| Normal v Normal as it was | 30 | 11 to 19 | 24:59 |

### The opponent's levels as of M5 step 2

In the fog, computer against computer, on maps it wasn't tuned on.

| | Games | Result | Median length |
|---|---|---|---|
| Hard v Normal, small | 30 | 29 to 1 | 16:52 |
| Normal v Easy, small | 30 | 30 to 0 | 19:48 |
| Normal v Normal, small | 30 | 16 to 12, 2 without an end in 40 minutes | 27:49 |
| Hard v Normal, medium | 16 | 16 to 0 | 20:28 |
| Normal v Easy, medium | 16 | 16 to 0 | 21:08 |
| Normal v Normal, medium | 16 | 7 to 8, 1 without an end | 30:29 |

### The opponent's levels as of M5 step 1

Computer against computer, on maps it wasn't tuned on. All 210 games had a winner within 40 minutes. "Without" is the same level, never
going for tech level 2.

| | Games | Result | Median length |
|---|---|---|---|
| Hard v Normal, small | 30 | 29 to 1 | 15:09 |
| Normal v Easy, small | 30 | 30 to 0 | 19:13 |
| Normal v Normal, small | 30 | 14 to 16 | 26:40 |
| Hard v Hard without, small | 60 | 32 to 28 | 15:41 |
| Hard v Hard without, medium | 30 | 18 to 12 | 18:31 |
| Normal v Normal without, small | 30 | 25 to 5 | 22:00 |

What it measured for its own use, and what that says about balance: a Prime in a fight is worth about 1,500 Alloy
of units, a turret 1.6 times its price. For its price the Anvil is the best T1 unit and the Riveter a weak one; Stovepipes beat
Spinner Posts but lose to the Anvils they're meant to counter; Gadflies are only good for raids. (Whole games say something else about Stovepipes: `tools/trials.mjs units`
has them second only to the Highball for what they do for their price.)

### Weapons as of M6 step 1

| Unit | Health | Range | Damage | Reload | Splash | Power | Notes |
|---|---|---|---|---|---|---|---|
| Trooper | 110 | 215 | 18 | 1.15 s | | | |
| **Chatter** | 165 | 195 | 3.7 | 0.1 s | | 2 a second | rotary: 2.2 s up, 7 s of heat, 2.6 s vent |
| Stovepipe | 105 | 310 | 60 | 2.8 s | 20 | | 40% damage to bots |
| Gadfly | 110 | 175 | 4.5 | 0.32 s | | | |
| Anvil | 460 | 250 | 40 | 1.75 s | 24 | | |
| **Riveter** | 560 | 215 | 9 | 0.15 s | | 4 a second | rotary: 2.4 s up, 8 s of heat, 3 s vent |
| Highball | 240 | 190–900 | 72 | 4.6 s | 54 | | strays 3.5% of the distance |
| **Drumroll** | 270 | 190–760 | 30 | 0.6 s | 38 | 8 a second | strays 7.5%; rotary: 4 s up, 10 s of heat, 4.5 s vent |
| Slab | 1800 | 295 | 170 | 2.5 s | 34 | | |
| **Millstone** | 2600 | 270 | 30 | 0.14 s | | 9 a second | rotary: 2.5 s up, 9 s of heat, 3.2 s vent |
| Needle | 190 | 520 | 190 | 4.2 s | | 130 a shot | a beam; half damage to buildings; sees 460 |
| Volley | 260 | 260–1050 | 8 × 34 | 9 s | 40 | | missiles; strays 3%; 150% damage to buildings, 35% to bots, 45% to vehicles |
| Prime | 3500 | 265 | 24 | 0.6 s | | | dies with a blast: 900 over 260 |
| Surge Shot | | 300 | 700 | 15 s | 75 | 600 a shot | the Prime's, on order only |
| Pulse Tower | 650 | 330 | 45 | 1.5 s | | 20 a shot | turret |
| **Spinner Post** | 750 | 275 | 7 | 0.1 s | | 12 a second | turret, rotary |
| Limelight | 2400 | 430 | 140 | 2 s | | 80 a shot | turret, a beam |
| **Turnstile** | 3200 | 350 | 16 | 0.09 s | | 34 a second | turret; rotary: 3 s up, 10 s of heat, 3.6 s vent |
| Steeplejack | 13000 | 380 | 2 × 420 | 2.6 s | 45 | | left arm, then right; dies with a blast: 500 over 150 |
| **Carousel** | 17000 | 340 | 60 | 0.07 s | 32 | 40 a second | the arms in turn; rotary: 3 s up, 10 s of heat, 3.6 s vent; the same blast |
| Longreach | 2800 | 500–2200 | 650 | 12 s | 110 | 1200 a shot | big gun; strays 1.2% |
| **Downpour** | 3200 | 500–1900 | 155 | 0.8 s | 80 | 170 a second | big gun; strays 8.5%; rotary: 8 s up, 20 s of heat, 8 s vent |
| Groundswell | 6500 | 420–1700 | 600 | 11 s | 105 | 900 a shot | a big gun on tracks, only standing still; strays 1.6%; dies with a blast: 500 over 150 |
| Skybreaker | 4500 | 900–7800 | 1500 | 14 s | 150 | 3500 a shot | big gun; strays 1.1% |
| **Skywheel** | 5200 | 900–6900 | 360 | 0.9 s | 115 | 850 a shot | big gun; strays 5.5%; rotary: 10 s up, 24 s of heat, 10 s vent |

A Bell Jar (2,200 health) stops 8,000 damage over a circle of 300, and gets 100 a second back for 150 Power.
A Sunfall does 9,000 in the middle and 1,800 at the edge, 420 away; a Parasol (2,400 health) stops two, coming down within 1,100 of it.

## Open questions

1. **Air:** in v1, or first thing after (as planned)?
2. **Factions:** one mirrored faction for v1 (recommended), or two from the start?
