# TODO

## Open
- [ ] Matthew: answer the open questions at the end of `DESIGN.md` (air, factions)
- [ ] Matthew: try a dome, a Skybreaker, a Groundswell and a Sunfall at real speed (M6), and be on the other end of them, in a long game against Normal or Hard. They were checked step by step, not played
- [ ] Matthew: listen to the sounds. They were measured (level, voices, mute) but nobody has heard them
- [ ] Matthew: Easy and Hard are played (2026-12-24). Easy is right for completely new players, and Hard is properly hard; both stay. Still to hear: how Normal is, whether it runs smoothly, and how the sounds are
- [ ] Matthew: upload `games/heavy-rotation/`, `games.html` and `about.html` with WinSCP. If `game/` has changed since 3fe4c14, copy it to the site again first
- [x] Unit names checked against other strategy games, and twelve changed (`docs/names.md`, 2026-12-24)

## Milestones (see DESIGN.md)
- [x] M0 Skeleton — canvas, camera, terrain, fixed-tick loop, Node headless runner (2026-12-15)
- [x] M1 Movement — selection, orders, pathfinding, collisions, minimap (2026-12-23)
  - [x] Lookup-table trig in `src/sim/` (`fmath.js`)
  - [x] Minimap from the smallest terrain mip
  - [x] Movement classes from `map.slope`: vehicles 0.6, bots 1.0; nobody enters water
  - [x] Commands applied at the tick boundary, logged, replayable
  - [x] Flow fields, string-pulled steering, formation slots, separation, wall sliding
  - [x] Headless checks for all of it, each run against a deliberately broken sim
- [x] M2 Combat — weapons, projectiles, damage, wrecks, rotary mechanic (2026-12-23)
  - [x] Weapons as data; a gatling is a copied row with a `rotary` block
  - [x] Straight and lobbed shots in 2.5D, line of sight, high-ground range, leading
  - [x] Spin-up, heat, venting; turrets apart from the hull
  - [x] Attack, attack-move, stop, Surge Shot; all queue with Shift except stop
  - [x] Death, blasts, wrecks holding Alloy; effects and synthesized sound
  - [x] Headless combat checks, each run against a deliberately broken sim
- [x] M3 Economy and building, in three steps, each playable and pushed on its own (2026-12-23)
  - [x] Step 1 (2026-12-23), **bases and the neighbour bonus**: Alloy and Power income, storage and the proportional stall; placing buildings on tiles (paths go round them); the Prime builds Extractor, Solar Array, Alloy Silo, Battery and Bot Yard; the Bot Yard makes Troopers and Chatters; the neighbour bonus, with exploding generators and lines while placing
  - [x] Step 2 (2026-12-23), **the rest of T1 building**: idle units answer fire from beyond their range; Builder Bot and Rover, helping and repairing, Motor Yard, Wind Turbine, Geothermal Tap, Pulse Tower, Spinner Post, Barricade; scrapping your own buildings; guns spend Power, and get it first
  - [x] Step 3 (2026-12-23), **wrecks**: builders reclaim them for Alloy, fighting units strip them for a better gun, one at a time or all in a circle; builders clear wrecks off a site
- [ ] M4 T1 playable + AI, in two steps
  - [x] Step 1 (2026-12-23), **an opponent, and a game that ends**: winning and losing, a Prime-only start, the opponent on three levels, start page, game menu, pause and speed, warnings, result
  - [ ] Step 2, **ready for the site**: tuning from real play and the first upload (Matthew, with WinSCP). The unit names are checked, and the game has its own: Heavy Rotation (2026-12-24)
- [x] M5 T2, in three steps
  - [x] Step 1 (2026-12-27), **tech level 2 and the big guns** (`docs/m5-step1.md`): Advanced Builders, the Heavy Motor Yard with Slab, Millstone, Highball and Drumroll, Limelight and Turnstile, Longreach and Downpour, Deep Extractor and Fusion Plant, orders for turrets, and an opponent that techs up
  - [x] Step 2 (2026-12-28), **fog, radar and jamming** (`docs/m5-step2.md`): sight, Radar Mast, Long-range Radar, Jammer Tower, Murk, the Advanced Bot Yard with the Needle, Volley, and an opponent that plays under fog
  - [x] Step 3 (2026-12-28), **Isotope and the first giants** (`docs/m5-step3.md`): Rift vents to capture and hold, Isotope Tap, Synthesizer, Vault; the Crucible with the Steeplejack and the Carousel; and an opponent that goes for all of it
- [x] M6 T3, the rest, in three steps
  - [x] Step 1 (2026-12-28), **the biggest guns and what stops them** (`docs/m6-step1.md`): Skybreaker, Skywheel, Groundswell and the Bell Jar
  - [x] Step 2 (2026-12-28), **Sunfall Silo and Parasol** (`docs/m6-step2.md`): a missile that takes minutes to make and is launched by hand, a countdown for whoever it's coming at, and what shoots it down
  - [x] Step 3 (2026-12-28), **an opponent that uses and answers all of it** (`docs/m6-step3.md`): it walks out from under Sunfalls, launches its own, and builds Skybreakers, Groundswells, Bell Jars and Parasols. No harder for it; Easy does none of it
- [x] **Breed a better Hard** (Matthew, 2026-12-24; done 2026-12-29): `tools/breed.mjs`, and a level of its own above Hard, Full Spin. It beats Hard 117 to 3 on small maps and 116 to 4 on medium ones (`docs/bred.md`). Merged 2026-12-29
- [ ] Matthew: play Full Spin. It has only met other computers. It has no turrets and no radar, so there may be an easy way round it. Its first attack comes from minute ten on now, and the player gets two extra builders: is that a gentle enough start? If not, a small finished base for the player alone is the next thing to try (`docs/bred.md`)
- [ ] **An opponent that can break a dug-in player** (Matthew, 2026-12-29: "we will breed them later"; not before Matthew says so). From Matthew's own game: what's in it is in `WORKLOG.md`, how to read one in `tools/story.mjs`
  - [ ] A stand-in that plays like that: 15 Extractors by minute four, two Fusion Plants by 6:18, no fighters until then, Downpours with radar behind a ring of turrets. Then see how often Full Spin beats it
  - [ ] Things to try by hand first, as breeding only finds numbers: big guns of its own against somebody who digs in (`siege` is 0), not everybody down one road into two Downpours, more raids (five Gadflies did more than all its attacks), and an early attack on somebody without an army
  - [ ] Breed against the stand-in and Hard together, on ordinary maps and rich ones. As a level above Full Spin, which stays as it is. It can't have the ten minutes, if an early attack is to be part of it
  - [ ] From the second game (`WORKLOG.md`): the parties it sends to vents and on raids don't seem to look at what's waiting there, and it never got a vent back; its next big attack asks for more than it could ever have; it builds no guns, so little stops a giant or two at its door
  - [ ] Its Prime stood on one spot for ten minutes while Carousels walked across the map to it, and was dead some 15 seconds after they got there. It needs guards or guns at home, to see giants coming, and to get out of their way
  - [ ] More of Matthew's games, on ordinary maps too, or it learns to beat one base
- [x] **Save a game and take it up again** (Matthew's idea; done 2026-12-29): the page of saved games from the start page, the menu and the result, Ctrl+S for a quick save, and Download replay. How it works is in `DESIGN.md`
  - [ ] Matthew: save and load in a real game. Is standing still after loading right? Is one quick save enough?
  - [ ] Perhaps: saving by itself every few minutes, and going on with a game after the page was reloaded (now it begins the same map anew)
  - [ ] Perhaps: a save as a file, to take to another computer
- [ ] **Survival mode** (Matthew said to add it, 2026-12-29: "i like to get into a position where i can just sit back and watch the defenses"). Dig in, and bigger and bigger waves come until your Prime falls. Not begun; what follows is a first idea, to be talked over
  - [ ] Quiet at first, to build in (ten minutes suits Full Spin), then a wave every few minutes. A clock on the screen says when the next one comes and from where
  - [ ] Each wave is worth more than the last, and has something new in it: scouts, tanks, artillery, siege guns, giants, Sunfalls
  - [ ] The enemy has no base, or one that can't be reached: units come in at the far edge of the map. In the sim, by its rules (deterministic, the same for the same map number), so that saves and replays go on working
  - [ ] The score is how long you held and how many waves; the best for each map size is kept in the browser. A world without an enemy Prime doesn't end by winning: `ending.js` ends it only when yours falls
  - [ ] Wrecks pile up in front of the guns: is reclaiming them too good an income, and do 1,000 of them cost too much time?
  - [ ] What to choose on the start page: a sixth button under Against won't fit in a narrow window. Perhaps a row of its own
  - [ ] Matthew decides: only waves, or an opponent with a base as well? Can it be won, say after 20 waves, or does it always end with your Prime?
- [ ] M7 Polish and release


## Follow-ups from M1
- [x] Buildings block tiles: flow fields and class grids are redone, and the cache goes by a grid version (M3 step 1)
- [ ] Mixed groups space their slots by the biggest unit (a Prime makes troopers stand 42 units apart). Per-class spacing, or the Prime in the middle
- [ ] Units outside the main group's region (an island, a bots-only plateau) go to the nearest reachable tile of their own region, with no formation
- [ ] Slope doesn't change speed yet. Uphill slowdown would make high ground matter more
- [ ] 100 selected units draw 100 waypoint lines. One line per group, or fade with count
- [ ] Group moves keep each unit's own speed; a "move together at the slowest speed" option is common in RTS games
- [ ] The Prime needs 136 s to cross medium seed 2 (long detour round the lakes); the crossing check allows 150 s

## Follow-ups from M2
- [x] Power for gatlings and the Surge Shot, and a 15 s recharge (M3 step 2)
- [x] Reclaim: wrecks can be used up (M3 step 3)
- [x] Idle units answer fire from beyond their range (M3 step 2). The trial that lost a base is now held on all 12 maps tried
- [ ] Attack-move groups string out by speed and arrive piecemeal (see "move together" above). It decides battles now
- [x] Artillery sees the whole map until fog and radar (M5 step 2)
- [ ] One weapon per unit, plus a special. Twin-armed T3 units will want a list
- [x] The K key (send the enemy squad) only works against "Nobody" now (M4 step 1)

## Follow-ups from M3 step 1
- [ ] One hit Battery burns a whole packed base (16 of 16 buildings in the check). That's the trade for the bonus, but see how it feels
- [x] Scrap a building with its button or Delete, twice (M3 step 2)
- [ ] Factories always face south. Turning them while placing
- [ ] A site won't start while an enemy stands on it
- [ ] Cancelling a half-made bot loses what was spent on it

## Follow-ups from M3 step 2
- [ ] An attack that stops 780 away and shells still wipes out 25 idle defenders who have no artillery or Prime (all 12 maps, 2 to 8 attackers left of 18). That may be fair, but see how it feels
- [ ] Idle builders could mend what's damaged near them. (E finds the next idle one since M4 step 1)
- [x] A turret can be told what to shoot (M5 step 1), and to hold its fire (2026-12-28)
- [x] Synthesizers can be switched off (Matthew's idea; 2026-12-29): a button, and Y for all of them at once
- [ ] A builder only mends while standing still, so a patient that keeps moving is mended in bits
- [ ] In a deep stall the last sliver of a building or repair takes long to finish

## Follow-ups from M3 step 3
- [ ] Reclaim or salvage is hardly a choice yet. After 20 against 20, the survivors can all have three marks in about 15 s and still leave two thirds of the Alloy for the builders. Ideas: each mark needs a bigger wreck than the last, or fewer marks from small wrecks
- [ ] Rocks to reclaim: the plan has them, the maps don't
- [ ] Builders that look for wrecks by themselves near where they stand
- [ ] The first sight of 1,000 wrecks at once costs one frame of about 55 ms
- [ ] The worst tick with 1,000 wrecks and a battle is about 8 ms (0.4 on average). What it's spent on hasn't been looked into
- [ ] At 1024×640 the build panel ends 8 pixels above the minimap. One more row of buildings won't fit

## Follow-ups from the breeding
- [ ] Matthew decides: breed again on today's maps? `claim` was wrong by a good deal for them, others may be by a little. Two and a half hours and more with nine workers (`docs/bred.md`)
- [ ] The opponent calls a whole attack home when a few raiders turn up at its base (`recall` in `src/ai/army.js`). Seen while watching Full Spin, but Hard does it too
- [ ] Hard would probably win more if it counted its buildings as of now (`counts: 1`), built no turrets and liked Anvils more. Left alone on purpose
- [ ] "Medium" under Size on the start page is 4 pixels too wide for its button in a window 375 wide

## Follow-ups from M5 step 2
- [ ] How the fog feels: is it dark enough, is sight long enough, do radar marks say enough? Nobody has played in it yet, or heard the Volley
- [x] The breeding began before the maps grew by half (2026-12-28): what came out of it was tested on the new sizes, and one of its numbers put back for them (`docs/bred.md`)
- [x] Breeding: radar costs games between two computers, scouts, Murks and jammers make next to no difference. It leant towards fewer Volleys and left Needles where they were, neither clear of chance (`docs/bred.md`)
- [ ] The opponent doesn't aim to kill a radar or a jammer, or move its Prime out of an enemy radar's reach
- [ ] There's no way to see how far your own side sees at a place before you build there

## Follow-ups from M5 step 1
- [ ] Nobody has heard the new sounds: the Limelight's beam, and the big guns, which are heard wherever you're looking
- [ ] How tech level 2 feels to play against: when Hard gets there, and whether a Longreach shelling your base from out of sight is fun or a nuisance
- [x] Breeding: it leant towards more Highballs than Hard makes (1.75 for 1) and fewer Riveters (0.35 for 0.7), as `tools/trials.mjs units` says, but not clear of chance. What is clear is Anvils (`docs/bred.md`). Hard keeps its own tastes
- [ ] On small maps Hard seldom gets to tech level 2 against itself: the game is decided before it can afford to
- [ ] Easy goes for tech level 2 after 25 minutes, so new players hardly ever see it from the other side. On purpose, for now

## Follow-ups from M4 step 1
- [ ] Balance, as the opponent measured it: the Riveter is weak for its price, and Stovepipes lose to the Anvils they should beat (`AGAINST` in `src/ai/levels.js`)
- [ ] The steps between levels are big: Hard beat Normal 29 to 1 and Normal beat Easy 30 to 0. Fine if people find their level; see how it feels
- [ ] Now and then one think takes 5 to 20 ms instead of under 4, seen while many games ran at once. Not looked into
- [ ] An idle player with a starting army on a medium or large map can last 40 minutes against Easy (2 of 20 games)
- [ ] The opponent's groups travel together rather than spread out. (It plays in the fog since M5 step 2)
- [ ] Control groups (Ctrl+1 and so on), and a volume control
- [ ] The scene behind the start page starts over every 200 s, with a visible cut
- [ ] A fight behind a panel counts as in view, so there's no warning for it
- [ ] `main.js` is near 1,000 lines
- [ ] In a narrow window (about 630 pixels) the Alloy part of the top bar is cut off, and at 375 the map size buttons run into each other
- [ ] Not tried: other browsers, screen readers, panning with the screen edge or a middle-drag since `input.js` changed

## Later
- [ ] Terrain is soft when zoomed right in (heights are per 32-unit tile). Finer detail if it bothers anyone
- [ ] Air units (fighters, bombers, transports)
- [ ] Second faction
- [ ] Naval
- [ ] Multiplayer (lockstep, built on the deterministic sim)
