// The computer opponent. It plays like a player: it reads the world, and changes it
// only by submitting its own side's commands. See docs/m4-step1.md.
//
// Same rules as src/sim/: no DOM, no clocks, no Math.random, no engine-rounded Math.

/** Easiest first. `about` is for the menu. */
export const LEVELS = Object.freeze([
  { key: 'easy', name: 'Easy', about: 'Takes its time and attacks late, in small groups' },
  { key: 'normal', name: 'Normal', about: 'Expands, defends itself and presses when it can' },
  { key: 'hard', name: 'Hard', about: 'Quick, greedy and hard to shake off' },
].map(Object.freeze));

export class Opponent {
  constructor(world, team, level = 'normal') {
    this.world = world;
    this.team = team;
    this.level = level;
  }

  /** Once before every tick of the world. */
  think() {}
}
