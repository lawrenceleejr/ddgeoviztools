// Frame timing. Below 70 frames a second a headset gives up a little quality, one step at
// a time, instead of stuttering. The size of the picture cannot change during a session,
// so the next one starts with a smaller picture and full light.
import { light } from './light.js';

const SCALE = [1.0, 0.85]; // of the size the headset recommends
const ENOUGH = 70; // frames a second
// Light 2, with a picture 1.3 times as wide, costs twice as much as the first step and
// is hardly told from it.
const STEPS = [ // foveation, light, share of the background's specks
  [0.65, 1.8, 1],
  [1, 1.8, 0.8],
  [1, 1, 0.6], // the light of the flat page
  [1, 0, 0.4], // no shafts, hard shadows
];
const WELL = [60, 1800]; // s without a bad one until it tries a step more again: at first, and at most
const SOON = 10; // s in which that turns out to have been too much

export class FrameStats {
  size = 0; // of the picture, in SCALE
  from = 0; // the step to start at: what this headset can keep up with, as far as is known

  start(session, renderer) {
    this.now = this.size;
    this.step = this.from;
    renderer?.xr.setFramebufferScaleFactor(SCALE[this.size]);
    this.set(renderer);
    this.last = 0;
    this.frames = 0;
    this.slow = 0;
    this.worst = 0;
    this.time = 0;
    this.fps = 0;
    this.window = { t: 0, n: 0, slow: 0, busy: false };
    this.strikes = 0;
    this.well = 0; // good seconds in a row
    this.wait = WELL[0];
    this.tried = Infinity; // s since the last step up
    this.known = !!session.frameRate;
    this.rate = session.frameRate || 72;
  }

  set(renderer) {
    const [foveation, fine, share] = STEPS[this.step];
    renderer?.xr.setFoveation(foveation);
    light.uFine.value = fine;
    this.share = share;
  }

  setRate(session, target) {
    const rates = session.supportedFrameRates;
    if (!rates?.length || !session.updateTargetFrameRate) return;
    const best = Math.max(...Array.from(rates).filter((r) => r <= target));
    if (!Number.isFinite(best)) return;
    session.updateTargetFrameRate(best).then(() => { this.rate = best; }, () => {});
  }

  /** Returns true once a second, when `fps` is fresh. `busy`: this frame did work that will soon be over. */
  tick(time, session, renderer, busy = false) {
    const dt = time - this.last;
    this.last = time;
    // Pauses are not frames: skip the first one and any gap over 250 ms.
    if (dt <= 0 || dt > 250 || session.visibilityState !== 'visible') return false;
    if (session.frameRate) this.rate = session.frameRate; // the headset can change it by itself
    const late = dt > 1500 / this.rate;
    const w = this.window;
    this.frames++; this.time += dt; this.worst = Math.max(this.worst, dt);
    w.t += dt; w.n++; w.busy ||= busy;
    if (late) { this.slow++; w.slow++; }
    if (w.t < 1000) return false;
    const fps = (w.n * 1000) / w.t;
    this.fps = Math.round(fps);
    // A display that itself runs at 60 is not slow at 60.
    const bad = w.slow > w.n * 0.1 || (this.known && fps < Math.min(ENOUGH, this.rate - 2));
    // Two bad seconds in a row, not one: a system pop-up is not a trend.
    if (!w.busy) { this.strikes = bad ? this.strikes + 1 : 0; this.well = bad ? 0 : this.well + 1; }
    this.tried++;
    w.t = 0; w.n = 0; w.slow = 0; w.busy = false;
    if (this.strikes >= 2) { this.strikes = 0; this.shed(renderer); } else if (this.step && this.well >= this.wait) this.more(renderer);
    return true;
  }

  /** It has kept up for a while. What slowed it down may be over: at a stand one session lasts all day. */
  more(renderer) {
    this.step--;
    this.from = Math.min(this.from, this.step);
    this.well = this.tried = 0;
    this.set(renderer);
  }

  /** A little less. */
  shed(renderer) {
    this.wait = this.tried < SOON ? Math.min(2 * this.wait, WELL[1]) : this.wait;
    this.well = 0;
    this.tried = Infinity;
    this.step = Math.min(STEPS.length - 1, this.step + 1);
    this.set(renderer);
    if (this.step < 2) return; // foveation was enough
    if (this.now < SCALE.length - 1) this.size = this.now + 1;
    else this.from = this.step;
  }

  summary() {
    if (!this.frames) return '';
    const fps = (this.frames * 1000) / this.time;
    return `Last session: ${fps.toFixed(0)} fps of ${this.rate.toFixed(0)}, ${((100 * this.slow) / this.frames).toFixed(1)} % late frames, longest ${this.worst.toFixed(0)} ms.${this.step ? ` Quality was reduced by ${this.step} of ${STEPS.length - 1} steps to keep up.` : ''}`;
  }
}
