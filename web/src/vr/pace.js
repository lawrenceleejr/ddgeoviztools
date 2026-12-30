// The flat page keeps up with the screen. When frames come late for more than a second the
// picture behind the lens is made of fewer pixels, a step at a time: words and labels stay
// sharp, as they are drawn on top of it. When there is time to spare for a while it goes back
// up, and waits longer each time that this turns out to be too much, as on a warm phone.
const LEVELS = [ // width and height of the picture, samples of the blur, background hits in a physics run
  [1, 56, 1],
  [0.85, 44, 1],
  [0.7, 34, 0.8],
  [0.58, 26, 0.65],
];
const [LATE, EASY] = [19.5, 17.8]; // ms a frame: 60 a second takes 16.7
const CAPPED = 36; // a phone that saves its battery draws 30 a second, whatever there is to draw

export class Pace {
  level = 0;
  window = { t: 0, n: 0 };
  strikes = 0;
  slow = 0; // ms spent at the last level and still far too slow
  easy = 0; // ms
  wait = 15000; // ms of ease before it tries more
  since = 1e9; // ms since it last tried
  first = 0; // ms a frame before the first step down
  rest = 0; // ms in which nothing is tried, as it would not help

  get size() { return LEVELS[this.level][0]; }
  get taps() { return LEVELS[this.level][1]; }
  get share() { return LEVELS[this.level][2]; }

  /** After each frame, which took `ms`. True when the level has changed. */
  tick(ms) {
    this.since += ms;
    this.rest -= ms;
    const last = LEVELS.length - 1;
    this.slow = this.level === last ? Math.max(0, this.slow + (ms > 34 ? ms : -ms)) : 0;
    const w = this.window;
    w.t += ms; w.n++;
    if (w.t < 700 || w.n < 4) return false;
    const mean = w.t / w.n;
    this.easy = mean < EASY ? this.easy + w.t : 0;
    w.t = w.n = 0;
    this.strikes = mean > LATE ? this.strikes + 1 : 0;
    if (this.strikes && this.rest <= 0 && (this.strikes > 1 || mean > CAPPED)) {
      this.strikes = 0;
      if (this.level === last) {
        // All that did not help: it is not the drawing that takes the time.
        if (mean < CAPPED && mean > this.first * 0.95) { this.rest = 60000; this.level = 0; return true; }
        return false;
      }
      if (!this.level) this.first = mean;
      if (this.since < 8000) this.wait = Math.min(240000, this.wait * 2);
      this.since = 1e9;
      this.level++;
      return true;
    }
    if (this.level && this.easy > this.wait) { this.easy = 0; this.since = 0; this.level--; return true; }
    return false;
  }
}
