// Frame timing. Below 70 frames a second a headset gives up a little quality, one step at
// a time, instead of stuttering. The size of the picture cannot change during a session,
// so the next one starts with a smaller picture and full light.
import { light } from './light.js';

const SCALE = [1.3, 1.15, 1.0]; // of the size the headset recommends
const ENOUGH = 70; // frames a second
const STEPS = [ // foveation, light
  [0.3, 2],
  [0.65, 2],
  [1, 2],
  [1, 1.8], // half the samples in each shadow, no brush marks on the metal
  [1, 1], // the light of the flat page
  [1, 0], // no shafts, hard shadows
];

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
    this.known = !!session.frameRate;
    this.rate = session.frameRate || 72;
  }

  set(renderer) {
    const [foveation, fine] = STEPS[this.step];
    renderer?.xr.setFoveation(foveation);
    light.uFine.value = fine;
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
    if (!w.busy) this.strikes = bad ? this.strikes + 1 : 0;
    w.t = 0; w.n = 0; w.slow = 0; w.busy = false;
    if (this.strikes >= 2) { this.strikes = 0; this.shed(renderer, fps < 0.75 * Math.min(ENOUGH, this.rate) ? 2 : 1); }
    return true;
  }

  /** A little less, or two steps at once if it is far too much. */
  shed(renderer, steps = 1) {
    this.step = Math.min(STEPS.length - 1, this.step + steps);
    this.set(renderer);
    if (this.step < 3) return; // foveation was enough
    if (this.now < SCALE.length - 1) this.size = Math.min(SCALE.length - 1, this.now + (this.step > 3 ? 2 : 1));
    else this.from = this.step;
  }

  summary() {
    if (!this.frames) return '';
    const fps = (this.frames * 1000) / this.time;
    return `Last session: ${fps.toFixed(0)} fps of ${this.rate.toFixed(0)}, ${((100 * this.slow) / this.frames).toFixed(1)} % late frames, longest ${this.worst.toFixed(0)} ms.${this.step ? ` Quality was reduced by ${this.step} of ${STEPS.length - 1} steps to keep up.` : ''}`;
  }
}
