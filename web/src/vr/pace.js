// The flat page keeps up with the screen. It draws all there is as long as 30 frames a
// second are left. When they come later than that for more than a second, the light and the
// dust in the air go first, and what nobody misses: samples of the blur, some background
// hits, the glass of the options. Only then is the picture behind the lens made of fewer
// pixels, a step at a time: words and labels stay sharp, as they are drawn on top of it.
// The last levels are for a phone that is hot already: they show, but a picture that moves
// is better than a fine one that does not.
//
// All of it comes back, a step at a time, when there is time for it. At 30 a second nobody
// can tell whether there is: the phone may save its battery, or be held at 30 as it is hot.
// So it tries, and waits longer each time that this turns out to be too much.
const LEVELS = [
  // width and height, samples of the blur, background hits in a run, light in the air, all of the light on surfaces
  { size: 1, taps: 56, share: 1, air: true, fine: true },
  { size: 1, taps: 40, share: 0.8, air: false, fine: true },
  { size: 0.85, taps: 36, share: 0.8, air: false, fine: true },
  { size: 0.7, taps: 32, share: 0.7, air: false, fine: true },
  { size: 0.6, taps: 26, share: 0.6, air: false, fine: true },
  { size: 0.5, taps: 16, share: 0.5, air: false, fine: true },
  { size: 0.42, taps: 12, share: 0.4, air: false, fine: false },
];
const LATE = 36; // ms a frame: 30 a second takes 33.3
const EASY = 34.5;
const SPARE = 26; // with less than this there is time to spare for certain
const AWFUL = 60; // no need to look twice
const [SOON, LATER] = [15000, 240000]; // ms of ease before it tries more, at first and at most

export class Pace {
  level = 0;
  window = { t: 0, n: 0 };
  strikes = 0;
  easy = 0; // ms
  wait = SOON; // longer after each try that was too much
  since = Infinity; // ms since it last tried

  /** What to draw now. */
  get now() { return LEVELS[this.level]; }

  /** After each frame, which took `ms`. True when the level has changed. */
  tick(ms) {
    this.since += ms;
    const w = this.window;
    w.t += ms; w.n++;
    if (w.t < 700 || w.n < 4) return false;
    const mean = w.t / w.n;
    this.easy = mean < SPARE ? this.easy + w.t : mean < EASY ? this.easy + w.t / 2 : 0;
    this.strikes = mean > LATE ? this.strikes + 1 : 0;
    w.t = w.n = 0;
    if (this.since > 60000 && this.since < Infinity) { this.wait = SOON; this.since = Infinity; } // the last try did no harm
    if (this.level < LEVELS.length - 1 && (this.strikes > 1 || mean > AWFUL)) {
      if (this.since < 20000) this.wait = Math.min(LATER, this.wait * 2);
      this.since = Infinity;
      this.strikes = 0;
      this.level++;
      return true;
    }
    if (this.level && this.easy > this.wait) { this.easy = this.since = 0; this.level--; return true; }
    return false;
  }
}
