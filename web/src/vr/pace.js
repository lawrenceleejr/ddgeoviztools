// The flat page keeps up with the screen. When frames come late for more than a second the
// picture behind the lens is made of fewer pixels, a step at a time: words and labels stay
// sharp, as they are drawn on top of it. When there is time to spare for a while it goes back
// up, and waits longer each time that this turns out to be too much, as on a warm phone.
//
// A phone that works at its limit is hot after about a minute and then slows down. So
// during a physics run, which goes on and on, it leaves something to spare from the start,
// and does not hurry back to more.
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
  tried = 0; // ms a frame before that, with the fewest pixels
  sure = 0; // ms for which it is known that the fewest pixels do help
  least = 0; // the level to stay at or above
  long = false; // whether this goes on for minutes

  get size() { return LEVELS[this.level][0]; }
  get taps() { return LEVELS[this.level][1]; }
  get share() { return LEVELS[this.level][2]; }

  /** Something that goes on for minutes begins or ends. `spare`: on a machine that gets hot.
   *  True when the level has changed. */
  settle(long, spare) {
    this.long = long;
    this.least = long && spare ? 1 : 0;
    if (this.level >= this.least) return false;
    this.level = this.least;
    return true;
  }

  /** After each frame, which took `ms`. True when the level has changed. */
  tick(ms) {
    this.since += ms;
    this.rest -= ms;
    this.sure -= ms;
    const last = LEVELS.length - 1;
    this.slow = this.level === last ? Math.max(0, this.slow + (ms > 34 ? ms : -ms)) : 0;
    const w = this.window;
    w.t += ms; w.n++;
    if (w.t < 700 || w.n < 4) return false;
    const mean = w.t / w.n;
    this.easy = mean < EASY ? this.easy + w.t : 0;
    w.t = w.n = 0;
    this.strikes = mean > LATE ? this.strikes + 1 : 0;
    if (this.tried && this.rest > 0) {
      // It took the drawing for innocent. If more pixels cost time after all, it was the heat.
      if (this.strikes < 2 || mean < this.tried * 1.1) return false;
      [this.level, this.rest, this.tried, this.strikes, this.sure] = [last, 0, 0, 0, 300000];
      return true;
    }
    this.tried = 0;
    if (this.strikes && this.rest <= 0 && (this.strikes > 1 || mean > CAPPED)) {
      this.strikes = 0;
      if (this.level === last) {
        // All that did not help: it is not the drawing that takes the time.
        if (this.sure <= 0 && mean < CAPPED && mean > this.first * 0.95) { this.rest = 60000; this.tried = mean; this.level = this.least; return true; }
        return false;
      }
      if (this.level === this.least) this.first = mean;
      if (this.since < 8000) this.wait = Math.min(240000, this.wait * 2);
      this.since = 1e9;
      this.level++;
      return true;
    }
    if (this.level > this.least && this.easy > this.wait * (this.long ? 4 : 1)) { this.easy = 0; this.since = 0; this.level--; return true; }
    return false;
  }
}
