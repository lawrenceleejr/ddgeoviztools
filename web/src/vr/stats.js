// Frame timing. Starts at 90 Hz; if a headset cannot hold it, sheds load in
// steps instead of stuttering: full foveation, then simpler light, then 72 Hz.
import { light } from './light.js';

export class FrameStats {
  start(session) {
    this.last = 0;
    this.frames = 0;
    this.slow = 0;
    this.total = 0;
    this.worst = 0;
    this.time = 0;
    this.fps = 0;
    this.window = { t: 0, n: 0, slow: 0 };
    this.strikes = 0;
    this.step = 0;
    light.uFine.value = this.simple ? 0 : 1; // what the last session learnt
    this.rate = session.frameRate || 72;
  }

  setRate(session, target) {
    const rates = session.supportedFrameRates;
    if (!rates?.length || !session.updateTargetFrameRate) return;
    const best = Math.max(...Array.from(rates).filter((r) => r <= target));
    if (!Number.isFinite(best)) return;
    session.updateTargetFrameRate(best).then(() => { this.rate = best; }, () => {});
  }

  /** Returns true once a second, when `fps` is fresh. */
  tick(time, session, renderer) {
    const dt = time - this.last;
    this.last = time;
    // Pauses are not frames: skip the first one and any gap over 250 ms.
    if (dt <= 0 || dt > 250 || session.visibilityState !== 'visible') return false;
    const late = dt > 1500 / this.rate;
    const w = this.window;
    this.frames++; this.time += dt; this.worst = Math.max(this.worst, dt);
    w.t += dt; w.n++;
    if (late) { this.slow++; w.slow++; }
    if (w.t < 1000) return false;
    this.fps = Math.round((w.n * 1000) / w.t);
    // Two bad seconds in a row, not one: a system pop-up is not a trend.
    this.strikes = w.slow > w.n * 0.1 ? this.strikes + 1 : 0;
    w.t = 0; w.n = 0; w.slow = 0;
    if (this.strikes >= 2) { this.strikes = 0; this.shed(session, renderer); }
    return true;
  }

  shed(session, renderer) {
    if (this.step === 0) renderer.xr.setFoveation(1);
    else if (this.step === 1) { this.simple = true; light.uFine.value = 0; }
    else if (this.step === 2) this.setRate(session, 72);
    else return;
    this.step++;
  }

  summary() {
    if (!this.frames) return '';
    const fps = (this.frames * 1000) / this.time;
    return `Last session: ${fps.toFixed(0)} fps of ${this.rate.toFixed(0)}, ${((100 * this.slow) / this.frames).toFixed(1)} % late frames, longest ${this.worst.toFixed(0)} ms.${this.simple ? ' Lighting was simplified to keep up.' : ''}`;
  }
}
