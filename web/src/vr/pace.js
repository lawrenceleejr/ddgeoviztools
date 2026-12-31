// The flat page keeps up with the screen. It draws all there is as long as 30 frames a
// second are left. When they come later than that for more than a second, the light and the
// dust in the air go first, and what nobody misses: samples of the blur, some background
// hits, the glass of the options. Only then is the picture behind the lens made of fewer
// pixels, a step at a time: words and labels stay sharp, as they are drawn on top of it.
// The last levels are for a phone that is hot already: they show, but a picture that moves
// is better than a fine one that does not.
//
// Frames above 30 a second are there to be spent. What each level costs beside the others is
// known roughly, so a page that has time for more goes there within seconds, by several levels
// at once. At 30 a second nobody can tell whether there is time: the phone may save its battery,
// or be held at 30 as it is hot. Then it tries one level now and again. It waits longer each
// time that more turns out to be too much.
const LEVELS = [
  // width and height, samples of the blur, background hits in a run, light in the air, all of the light on surfaces, time
  { size: 1, taps: 56, share: 1, air: true, fine: true, cost: 1.19 },
  { size: 1, taps: 40, share: 0.8, air: false, fine: true, cost: 1.02 },
  { size: 0.85, taps: 36, share: 0.8, air: false, fine: true, cost: 0.82 },
  { size: 0.7, taps: 32, share: 0.7, air: false, fine: true, cost: 0.65 },
  { size: 0.6, taps: 26, share: 0.6, air: false, fine: true, cost: 0.49 },
  { size: 0.5, taps: 16, share: 0.5, air: false, fine: true, cost: 0.39 },
  { size: 0.42, taps: 12, share: 0.4, air: false, fine: false, cost: 0.31 },
];
const AIM = 33; // ms a frame that it may take: 30 a second
const LATE = 36;
const EASY = 34.5;
const AWFUL = 60; // no need to look twice
const [SOON, LATER] = [3000, 30000]; // ms with time to spare before it draws more, at first and at most
const GUESS = 1 / 8; // what a ms counts when nobody can tell

const none = () => ({ t: 0, n: 0, worst: 0 });

export class Pace {
  level = 0;
  window = none();
  strikes = 0;
  easy = 0; // ms
  wait = SOON; // longer after each try that was too much
  since = Infinity; // ms since it last tried
  trial = false; // whether it has just gone back to all of it

  /** What to draw now. */
  get now() { return LEVELS[this.level]; }

  /** What took the time is over: all of it at once. If that is too much after all, the first
   *  few frames show it, and how much is not. */
  relax() {
    this.window = none();
    this.level = this.strikes = this.easy = 0;
    this.wait = SOON;
    this.since = Infinity;
    this.trial = true;
  }

  /** After each frame, which took `ms`. True when the level has changed. */
  tick(ms) {
    this.since += ms;
    const w = this.window;
    w.t += ms; w.n++;
    w.worst = Math.max(w.worst, ms);
    if (w.t - w.worst < (this.trial ? 300 : 700) || w.n < 5) return false;
    const mean = (w.t - w.worst) / (w.n - 1); // one long frame, as after a pause, says nothing
    this.window = none();
    if (this.trial) {
      this.trial = false;
      if (mean <= LATE) return false;
      const fits = LEVELS.findIndex((l) => (mean * l.cost) / this.now.cost < AIM);
      this.level = fits < 0 ? LEVELS.length - 1 : fits;
      return true;
    }
    let most = this.level; // the best that there is time for
    while (most && (mean * LEVELS[most - 1].cost) / this.now.cost < AIM) most--;
    this.easy = mean < EASY ? this.easy + w.t * (most < this.level ? 1 : GUESS) : 0;
    this.strikes = mean > LATE ? this.strikes + 1 : 0;
    if (this.since > 60000 && this.since < Infinity) { this.wait = SOON; this.since = Infinity; } // the last try did no harm
    if (this.level < LEVELS.length - 1 && (this.strikes > 1 || mean > AWFUL)) {
      if (this.since < 30000) this.wait = Math.min(LATER, this.wait * 2);
      this.since = Infinity;
      this.strikes = this.easy = 0;
      this.level++;
      return true;
    }
    if (!this.level || this.easy < this.wait) return false;
    this.easy = this.since = 0;
    this.level = Math.min(most, this.level - 1);
    return true;
  }
}
