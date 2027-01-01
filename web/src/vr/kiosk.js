// For a stand or a museum: `vr/?kiosk`. The page shows itself, on a screen as in a headset:
// the tour, a physics run, and then a written invitation to take over. Who
// touches the page, or picks up the controllers when they are asked to, has it for themselves.
// When they are gone, everything is put back for the next visitor and the show begins again.
//
// A browser starts VR only when someone presses the button, so that is done once, by whoever
// sets it up. A headset that is taken off holds the session, and the show starts over when
// the next head is in it: when it wakes up, or, if it stays awake, when it has been lifted.
import { Ride } from './ride.js';

const RUN = 45; // s of data taking in the show
const ASK = 15; // s that the invitation stays
const AWAY = 90; // s without a touch, or a press in a headset, until the visitor is taken to be gone
const WARN = 20; // s before that, in which they are asked
const QUIET = 8; // s without a movement of the head, after the ride
const HERE = { stand: [5.0, 0, 3.25], look: [0, 0, 0], up: 3.1 }; // where the ride ends, so that nothing jumps
const DOWN = 30; // s that a headset hardly moves: nobody has it on
const LAID = 2; // s that it does not move at all, as no head can
const RAISED = 0.25; // m that one is then lifted to be put on
const OFF = 2; // s without a frame that anyone could see: it was taken off
const DON = 2; // s that it is upright and moves, until it is on a head
const STAFF = 2; // s that both sticks are pressed in, and the show starts over
const PICKED = 0.1; // m that a controller moves when it is picked up

const ASKS = {
  controllers: 'Pick up the controllers to explore MAIA yourself.',
  pinch: 'Look at a button and pinch your fingers to press it.',
  touch: 'Touch the screen to explore MAIA yourself.',
  mouse: 'Use the mouse to explore MAIA yourself.',
  both: 'Touch the screen or use the mouse to explore MAIA yourself.',
  ride: 'Press the headset icon once. After that, the ride starts for everyone who puts the headset on.',
  enter: 'Press the headset icon to stand beside the detector.', // the page as a headset shows it in a window
};
const STILL = { controllers: 'Press any button', pinch: 'Pinch your fingers', mouse: 'Move the mouse' }; // and elsewhere, touch the screen
const $ = (id) => document.getElementById(id);
const OWN = '#tour, #run, #inside, footer, #options, .enter'; // pressing these is not leaving the show

export class Kiosk {
  guest = false;
  loose = false; // after the ride, before the controllers are picked up
  phase = '';
  t = 0; // s in it
  idle = 0; // s since a visitor did something
  still = 0; // s since the headset moved
  where = null; // in a headset or not
  rest = 0; // s since it moved at all
  lies = false; // nobody has the headset on
  above = 0; // m, where it is when someone has
  worn = 0; // s that it has looked like that
  both = 0; // s that both sticks have been pressed in
  doubt = false; // whether anyone is there: they are being asked
  had = false; // the menu was there before that
  answers = false; // the last touch was the answer

  /** `eyes`: buttons are pressed by looking and pinching. `count`: there is another visitor. */
  constructor(app, { quiet, ride, eyes, count }) {
    this.app = app;
    this.count = count;
    this.eyes = eyes;
    this.quiet = quiet;
    this.volume = app.music.volume;
    this.at = app.head.clone();
    this.turn = app.headQuat.clone();
    this.lay = { at: app.head.clone(), turn: app.headQuat.clone() };
    this.held = [null, null]; // where the controllers lay
    document.documentElement.classList.add('kiosk');
    if (ride) {
      app.ride = new Ride(app);
      document.documentElement.classList.add('ride');
    }
    for (const type of ['pointerdown', 'keydown', 'wheel']) {
      addEventListener(type, (e) => {
        if (app.renderer.xr.isPresenting) return;
        this.answers = this.doubt && type === 'pointerdown' && !e.target.closest?.('.enter'); // those can still be seen
        this.touch(!!e.target.closest?.(OWN));
      }, { capture: true, passive: true });
    }
    // A touch that answers the question does nothing else: the buttons are back before the browser says what it met.
    for (const type of ['mousedown', 'click']) addEventListener(type, (e) => { if (this.answers && e.detail) { e.preventDefault(); e.stopPropagation(); } }, { capture: true });
    addEventListener('pointermove', () => { this.idle = 0; }, { capture: true, passive: true });
    // Links do not lead away, or the next visitor would find another page. One in the options ends this.
    addEventListener('click', (e) => { if (e.target.closest?.('a[href]:not(.off)')) e.preventDefault(); }, { capture: true });
    $('reset').title = 'Start over (R)';
    $('reset').setAttribute('aria-label', 'Start over');
  }

  /** How a visitor takes part here. */
  get way() {
    if (this.app.renderer.xr.isPresenting) return this.eyes ? 'pinch' : 'controllers';
    if (!$('vr').matches('[hidden], .off')) return this.app.ride ? 'ride' : 'enter';
    return this.screen;
  }

  get screen() { return matchMedia('(pointer: coarse)').matches ? 'touch' : matchMedia('(any-pointer: coarse)').matches ? 'both' : 'mouse'; }

  get asking() { return this.doubt ? `Still there? ${STILL[this.app.renderer.xr.isPresenting ? this.way : this.screen] ?? 'Touch the screen'} to continue.` : this.phase === 'ask' ? ASKS[this.way] : ''; }

  /** From the start, for whoever is next. */
  show() {
    const { ride, renderer } = this.app;
    this.guest = this.loose = this.doubt = false;
    ride?.end();
    this.reset();
    if (!ride || !renderer.xr.isPresenting || this.app.roomy) { this.go('tour'); return; }
    this.phase = 'ride';
    this.tell();
    ride.start();
  }

  /** Someone has put the headset on. */
  welcome() {
    this.lies = false;
    this.worn = this.still = this.rest = 0;
    this.show();
    this.count();
  }

  /** The ride is over, and whoever has the headset on has MAIA for themselves. The physics run goes on, with its histogram. */
  free() {
    const { app } = this;
    app.ride.end(true, true);
    this.reset(true);
    app.standAt(HERE);
    app.ride.stay();
    app.run.start(); // unless it is on
    app.run.play(true);
    app.run.saved = true;
    app.togglePanel(false);
    app.spots[`${app.scenery} chart`] = [-0.84, 1.7, -0.1]; // beside the names, and nearer to the middle than usual
    app.toggleChart(true);
    this.guest = this.loose = true;
    this.phase = '';
    this.idle = 0;
    this.held.fill(null);
    this.tell();
  }

  go(phase) {
    const { app } = this;
    this.phase = phase;
    this.t = 0;
    this.held.fill(null);
    if (phase === 'tour') app.tour.start();
    if (phase === 'run') app.run.start();
    if (phase === 'ask') {
      app.run.end();
      app.orbit.autoRotate = !app.calm.matches;
      if (app.renderer.xr.isPresenting) app.togglePanel(true);
    }
    this.tell();
  }

  tell() {
    document.body.classList.toggle('asking', !!this.asking);
    document.body.classList.toggle('wondering', this.doubt);
    $('invite').textContent = this.asking || (this.phase ? ASKS[this.way] : '');
    $('invite').hidden = !$('invite').textContent;
    this.app.changed();
  }

  /** Ask whether someone is still there, or stop asking. In a headset that is on the menu. */
  wonder(on) {
    if (on === this.doubt) return;
    const { app } = this;
    this.doubt = on;
    if (app.renderer.xr.isPresenting) {
      if (on) { this.had = app.panel.visible; app.togglePanel(true); } else if (!this.had) app.togglePanel(false);
    }
    this.tell();
  }

  /** Someone does something. `own`: with the buttons of what is on, which then goes on. */
  touch(own = false) {
    this.idle = 0;
    this.wonder(false);
    if (this.loose) this.land();
    if (this.guest || !this.phase || this.phase === 'ride') return;
    this.take(own);
  }

  /** From the platform of the ride down to the floor. */
  land() {
    this.loose = false;
    this.app.ride.car.visible = false;
    if (this.app.renderer.xr.isPresenting) this.app.place('life'); // on the page the camera stands elsewhere
  }

  take(own) {
    const { app } = this;
    this.guest = true;
    this.phase = '';
    this.idle = this.still = 0;
    if (!own) { app.tour.end(); app.run.end(); }
    if (app.renderer.xr.isPresenting) app.togglePanel(true);
    this.tell();
  }

  /** `passed`: s since the last frame that could be seen, however many. */
  step(passed, xr) {
    const { app } = this;
    if (app.starting || app.pending || app.arriving) return;
    if (this.where !== xr) { this.where = xr; this.lies = false; this.show(); return; }
    const dt = Math.min(0.25, passed);
    if (xr && (passed > OFF || this.feel(dt))) { this.welcome(); return; }
    if (xr && this.pressed(dt)) { this.show(); return; }
    if (this.guest) {
      this.idle = app.tour.on && app.tour.playing ? 0 : this.idle + dt;
      const late = this.idle > AWAY - WARN;
      if (!app.ride || !xr) { if (this.idle > AWAY || this.still > DOWN) this.show(); else this.wonder(late); return; }
      // After the ride one may just look around. The menu comes with the controllers.
      app.ride.appear(dt);
      if (this.loose && this.picked()) { this.touch(); app.togglePanel(true); return; }
      // Someone who still looks around is not gone.
      if (this.idle > AWAY && this.still > QUIET + WARN && !this.lies) this.show(); else this.wonder(late && this.still > QUIET && !this.lies);
      return;
    }
    if (this.phase === 'ride') {
      const { ride } = app;
      ride.step(dt);
      if (ride.over) this.free();
      return;
    }
    this.t += dt;
    if (this.phase === 'tour') { if (!app.tour.on) this.go('run'); }
    else if (this.phase === 'run') { if (this.t > RUN) this.go('ask'); }
    else if (xr && this.picked()) this.take(false);
    else if (this.t > ASK) this.go('tour');
  }

  /** People hand a headset on within seconds. Returns whether one that was put down has just been
   *  put on: it is up, upright and moves. Until then it is in someone's hands, and the
   *  detector would be set down for eyes that are not there. Someone who stands still for a while
   *  is not taken for a table: that takes no movement at all, and a lift afterwards. */
  feel(dt) {
    const { head, headQuat: q } = this.app;
    const { at, turn, lay } = this;
    this.still += dt;
    this.rest += dt;
    if (head.distanceTo(at) > 0.01 || q.angleTo(turn) > 0.015) { at.copy(head); turn.copy(q); this.still = 0; }
    if (head.distanceTo(lay.at) > 0.0015 || q.angleTo(lay.turn) > 0.0035) { lay.at.copy(head); lay.turn.copy(q); this.rest = 0; }
    if (this.still > DOWN) { this.lies = true; this.above = -Infinity; } // for so long it can hang at the height of a head, too
    else if (this.rest > LAID && !(this.lies && this.above === -Infinity)) { this.lies = true; this.above = head.y + RAISED; }
    const up = this.lies && head.y > this.above && this.still < 1.5 && 1 - 2 * (q.x ** 2 + q.z ** 2) > 0.8;
    this.worn = up ? this.worn + dt : 0;
    return this.worn > DON;
  }

  /** For those who look after the stand, at any time: both sticks pressed in for two seconds. Once, until they are let go. */
  pressed(dt) {
    let n = 0;
    for (const { gamepad } of this.app.renderer.xr.getSession().inputSources) if (gamepad?.buttons[3]?.pressed) n++;
    this.both = n > 1 ? this.both + dt : 0;
    if (this.both < STAFF) return false;
    this.both = -Infinity;
    return true;
  }

  picked() {
    return this.app.input.hands.some((h, i) => {
      if (!h.tracked || !h.source?.gamepad || h.source.hand) return false;
      this.held[i] ??= h.pos.clone();
      return this.held[i].distanceTo(h.pos) > PICKED;
    });
  }

  /** As a visitor should find it. `go`: with the physics run that is on. */
  reset(go = false) {
    const { app } = this;
    const xr = app.renderer.xr.isPresenting;
    app.options.toggle(false);
    app.options.root.querySelector('.scroll').scrollTop = 0;
    app.tour.end();
    if (!go) app.run.end();
    app.inside.leave(true);
    app.leaveAxis();
    app.choose(app.groups.map(() => true));
    app.showLabels = app.showEvent = true;
    if (!app.showLattice) app.toggleLattice(true);
    app.lattice.visible = !app.roomy;
    if (!app.lensOn) app.setLens(true);
    if (!app.fine) app.setFine(true);
    if (!app.studio.haze) app.setHaze(true);
    app.setCut(app.usualCut);
    app.eventIndex = 0;
    app.spots = {};
    app.input.swapped = false;
    if (xr) app.place(app.roomy ? 'table' : 'life'); else app.resetCamera();
    app.showCurrent();
    app.music.set({ on: !this.quiet, volume: this.volume, effects: true });
  }
}
