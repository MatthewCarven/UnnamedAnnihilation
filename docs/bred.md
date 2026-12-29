# Full Spin: a level above Hard, with numbers that were bred

How the fourth level came about, what it does differently, and what turned out to win. The game design is in `DESIGN.md`,
what each number means is at the top of `game/src/ai/levels.js`, and how to breed is at the top of `tools/breed.mjs`.

**Asked for by Matthew:** an opponent stronger than Hard, out of many games between opponents, with the best kept each time; and which
combinations of units and habits win most. They named it Full Spin. Easy, Normal and Hard play exactly as they did.

## What wins

- **Going for deposits, and spending on units rather than anything else.** The single biggest number on today's maps is `claim`: how far it goes
  for a deposit. Too careful there, and it wins early or not at all.
- **No turrets.** The clearest result of the breeding: the fewer, the more games won, down to none. A turret does nothing for you until somebody comes to it.
- **Anvils**, more than twice as many as Hard likes, with Troopers and Stovepipes, and hardly any Chatters or Riveters.
- **No radar.** A Radar Mast and what it uses are a few units fewer, early on. Two scouts do the looking.
- **Not beginning anything twice.** Hard goes by what it saw at its last look, so now and then it starts a second one of something cheap. Full Spin counts what it has as it gives the order.
- **Attacking often and staying at it:** up to three attacks at a time, and it breaks off later than Hard does. The first could leave after two minutes as it was bred. It waits ten now: see "The first attack".
- **A Solar Array first, and the Bot Yard after one or two Extractors.** That opening won most, with a Motor Yard once three Extractors run.
- **Raiders are for big maps:** six Gadflies and not three cost it a little on small maps and won it more on medium ones.
- **What doesn't matter: giants, Skybreakers or Sunfalls first.** Hardly any game between two computers gets that far: in the breeding one in forty saw a giant, and none a Sunfall.

This is what wins between two computers. See "What isn't known" for people.

## How it plays, next to Hard

| | Hard | Full Spin |
|---|---|---|
| Looks at the game every | 0.6 s | 0.4 s |
| Jobs handed out at a look, units waiting in a factory | 2, 2 | 1, 1 |
| Most factories; share of its Alloy for them | 9; 0.85 | 6; 0.65 |
| Turrets, Radar Masts, Jammer Towers | yes | none, but for a few turrets while it gets into tech level 2 |
| Scouts | 1 | 2 |
| Goes for tech level 2 at | 24 Alloy a second | 39, or with Alloy to spare |
| First attack not before | 7:00 | 10:00 (bred: 2:08) |
| Attacks at once; raids at once | 2; 1 | 3; 2 |
| Breaks off at this share of their strength | 1.1 | 0.65 |
| Likes Anvils, Troopers, Stovepipes, Chatters | 1.3, 1, 0.6, 0.8 | 2.9, 1.35, 1.25, 0.3 |

Like the others it gets nothing for free and knows only what its own side sees. Each game it draws one of four temperaments, so that two games aren't alike:
`anvils` as it was bred, `troopers` with more bots and Sunfalls first, `shells` with more Stovepipes and Highballs and a Skybreaker first, and `slabs`, which
opens like Hard and goes for heavy tanks. They lean less than Hard's five do: with leanings as strong as those, Full Spin lost about two of three games to itself without.

## Measured

All in the fog, computer against computer. Every map is played twice, once from either side, on map numbers that nothing was tuned on.

| | Small | Medium | Large |
|---|---|---|---|
| **Full Spin v Hard** | 117 of 120 (12:32) | 116 of 120 (15:11) | 36 of 40 (23:30) |
| **Full Spin v Normal** | 120 of 120 (11:32) | 120 of 120 (14:41) | |
| Hard v Normal, for comparison | 113 of 120 (16:53) | 115 of 120 (22:27) | |

In brackets the median length. Hard v Normal was played on other maps than the rest. All four temperaments win about as often: against Hard on small and medium maps 57 of 60 (`anvils`), 64 of 64 (`troopers`), 52 of 54 (`shells`) and 60 of 62 (`slabs`).

**The first attack** (Matthew, 2026-12-29). Those numbers are from when it could leave at 2:08, as it was bred. For a person that was too soon: Matthew has a first fighter at about minute five, and five or more of
Full Spin's were there by 6:09 on small maps and 7:14 on medium ones (the median of six games each, against a Normal that never attacks). So it waited until 7:00, built all the same, and got there by 7:30 and 8:00. By then it had more: 51 fighters in all on small maps where it had 35, and 43 on medium ones where it had 40.
It costs it little. The same 120 maps and sides against Hard, 60 small and 60 medium: 118 won before, 113 now (57 and 56; median 13:08 and 16:08). Against Normal 60 of 60, as before.
What else was tried for a gentler start: 500 or 1000 more Alloy and Power for the person, and the same for Full Spin two minutes later, made no difference to when a slow player's first fighter came (3.6 minutes) or how many there were at 5:30 (one):
the start is short of hands and building time, not of supplies. A small finished base for the person alone had 18 by then, and with it Hard beat Full Spin, with its first attack as bred, in 11 of 12.

**Ten minutes** (Matthew, 2026-12-29, after losing at about minute eleven to a rush that one Spinner Post had halved). It gives a person time for a defence, and Full Spin time for an army, as Matthew expected. Eight games against a Normal
with the two builders that never attacks, four on small maps and four on medium ones: the first five fighters are at the door at 10:53 and 11:35 (medians; 10:16 at the soonest), with 90 and 67 behind them in all. Before minute ten no building was lost, though its scouts
shoot at what they pass: up to 12 buildings were hit in a game. Out on the map there are skirmishes from about minute five on all the same, over Rift vents and the Extractors near them.
In the same eight games, and in eight against Hard of up to 20 minutes, it never began a Fusion Plant, and reached tech level 2 between 10:46 and 17:03 or not at all. Matthew had a first one under way at 3:30.
Against Hard it won 11 of 12 in the checks (without the builders; median 13:29). The longer comparison, on the maps the 113 of 120 are from, hasn't been played with ten minutes.

**Two builders for the person** (Matthew, 2026-12-29): a Builder Bot and a Builder Rover from the start, on small maps and with the first attack at 7:00. Fighters at 5:30, for stand-ins of three speeds:
Hard itself 22 where it had 11, a slow one 15 for 7, a very slow one 7 for 2. Hard with that help won 7½ of 24 against Full Spin (one had no end after 35 minutes); without, 7 of 120. The tables above are without.

**What each habit is worth.** The bred numbers with one group put back to Hard's, against the bred numbers: 160 games each, small maps. 50% means it makes no difference; give or take 4.

| Back to Hard's | Wins | |
|---|---|---|
| turrets | 27% | |
| tastes, raiders and wheels | 33% | Anvils alone 40%, Troopers and Chatters 45%, Stovepipes 49% |
| scouts, radar, jammers | 37% | radar alone 34%, one scout for two 48% |
| counting as of now | 41% | |
| base (factories, spending, `claim`) | 45% | |
| opening | 48% | |
| attack (when, how many, when to break off) | 49% | |
| tech level 2 | 50% | |
| looking, jobs, queues | 52% | |
| Isotope | 56% | |

So the first four are what makes it strong. The rest can't be told from chance one by one, on small maps.

**What was wrong with it, and is put right.** The breeding ran on the maps as they were before 2026-12-28, two thirds as wide as now, and half its games were over by minute 13.
It had brought `claim` down from 0.65 to 0.44. On today's maps that left Full Spin with eight Extractors: strong early, and beaten if the game went on. Of games that
went past minute 20 against Hard it won 31 of 81, and Normal won most of those past minute 25. So a few of its numbers were put back to Hard's, on 40 medium maps from both sides, 80 games each:

| | Against Hard | Against Normal |
|---|---|---|
| as bred, `claim` 0.44 | 55 | 64 |
| tech level 2 and Isotope as Hard | 57 | 69 |
| tech level 2 earlier than Hard | 60 | 73 |
| a fifth of the army kept at home | 51 | 66 |
| **`claim` 0.65** | **75** | **79** |
| `claim` 0.8 | 76 | |
| `claim`, factories and spending as Hard | 79 | 80 |
| all of that, and tech level 2 and Isotope as Hard | 76 | 80 |

`claim` alone does as well as anything with it, so that is the one number that isn't as it was bred.

**Which openings won most** (E Extractor, S Solar Array, B Bot Yard, M Motor Yard), in games per hundred more than the average one, give or take 3:
SEBESESM +13, SEBESEM +11, SEEBSESM +10, ESEBSESES (Hard's steady one) +4; worst ESEESSEMSB and SEEESESM, both −9.

**What went with winning,** in 2,920 games of the breeding that had an end. Whoever is ahead can afford more, so most of this is a sign of winning and not the reason for it. Where only one side had one at all, that side won:
Anvil 85%, geothermal vent 80%, Motor Yard 69%, Slab 63%, Millstone 69%, Highball 72%, Needle 74%, Volley 84%, Longreach 88%, Crucible 83%, Isotope Tap 90%.
**Radar Mast 42% and Pulse Tower 38%** are the ones that went with losing.

**Answers to what was left for the breeding** (`TODO.md`): Hard's `measure` trick is worth about 9 games in a hundred by itself. Radar costs games between computers, and scouts, Murks and jammers don't matter much.
The breeding leant towards more Highballs (1.75 for Hard's 1), fewer Riveters (0.35 for 0.7) and far fewer Volleys (0.16 for 0.5), and left Needles about where they were. None of those four is clear of chance by itself.

## How it was bred

- `tools/breed.mjs run`, 3,000 games in the fog, two on small maps for each on a medium one, at nine games side by side about 1,400 an hour.
- 60 numbers are changed **all at once** in every game, a little for each. From who won and in what the two differed, a regression over the last few thousand games works out what each number
  is worth; every 100 games all of them take a small step that way. That gets far more out of a game than trying one change at a time, which needs a few hundred games each.
- One game in ten was against Hard, to see how far it had got: 37.9 of 51 in the first 500 games, 43.5 of 50 in the next, and 48 to 50 of 50 from then on.
- At the end some numbers were taken from where the curve through them was highest and not from where the steps had got to. That set beat the last step 45 to 15 on small maps and 34 to 26 on medium ones, on 60 maps of its own.
- **Some maps are better for one side, whoever plays it.** Until that was noticed each map was played from one side only, and seven temperaments looked bad that weren't all. `test` plays every map from both now.

## What isn't known

- **How it is for a person.** It learnt from computers that attack early themselves. The nearest thing to a person that was tried is a Normal that builds and defends and never attacks,
  on four small and four medium maps. Full Spin's first real attack came between 5:24 and 6:42 (as bred; at ten minutes or later now), with 8 to 25 units, and more kept coming, up to three at once; it was over between 10:24 and 15:24.
  Hard's first came between 7:12 and 12:36, and it needed 13:42 to 21:12, or hadn't won after 25 minutes (two of eight).
- **It can probably be outplayed.** No turrets at home, no radar, and attacks that don't wait for good odds are right against an opponent that doesn't look for such things. A person might.
  An attack is called home when a few raiders turn up at its base, because hardly anybody stays there.
- **Breeding again on today's maps** would likely bring something: `claim` was wrong by a good deal, and other numbers may be by a little. It's about two and a half hours for 3,000 games
  (`node tools/breed.mjs run --out breeding/b.jsonl --from breeding/a.jsonl --sizes small,medium,large`; longer, as the games are).
- The results of one round can't be mixed with another's: `breed.mjs` notices when the rules or the opponent have changed since.
