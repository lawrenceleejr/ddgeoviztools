// What the buttons of a controller do: hold it up in front of your face, and a hairline with one
// bend goes from each of them to a few words, as on a drawing of a machine. The words are in a
// column on the outer side, in the order in which the buttons are seen, so that no line crosses another.
import { Box3, BufferAttribute, BufferGeometry, CanvasTexture, LinearMipmapLinearFilter, Matrix4, Mesh, ShaderMaterial, Vector3 } from 'three';

const ROWS = 5;
const [W, ROW, FONT] = [768, 72, 44]; // px
const EM = 0.0125; // m, the type
const STEP = 0.0235; // m from row to row
const ASIDE = 0.085; // m from the middle of the controller to the words
const BEND = 0.02; // m, the level end of a line
const CLOSE = 0.84; // of that for a bare hand, which has to reach the menu, too
const NEAR = [0.5, 0.62]; // m from the eyes: closer than this they come, farther than that they go
const AIM = [0.72, 0.92]; // rad from where one looks
const LOW = [0.24, 0.34]; // m under the eyes: hands that rest or work are lower
const WAIT = 0.3; // s

const PARTS = ['xr_standard_trigger', 'xr_standard_squeeze', 'xr_standard_thumbstick', 4, 5];
const JOINTS = ['index-finger-tip', 'thumb-tip', 'middle-finger-metacarpal', 'wrist'];
const RESIZE = 2; // which of these is not for VR, where the detector stays as it is
const PINCH = ['Touch a button', 'Pinch to press · hold to drag', 'Pinch with both to resize', 'Quick pinch for the menu'];
const BUTTON = { left: ['x_button', 'y_button'], right: ['a_button', 'b_button'] };

/** What each of them does now, in the order of PARTS. */
function says(side, app) {
  const micro = app.inside.immerse.on;
  const { alone, swapped } = app.input; // one controller does both, in turn
  const turn = app.roomy ? `Turn the ${micro ? 'diagram' : 'detector'}` : 'Look around';
  const walks = (side === 'left') !== swapped;
  const stick = alone ? (walks ? `Walk · press to ${turn.toLowerCase()}` : `${turn} · press to walk`) : walks ? 'Walk' : app.roomy ? turn : `${turn} · rise`;
  const grab = app.roomy || micro ? ['Press · hold to drag', 'Grab · both to resize', stick] : ['Press', 'Move the menu', stick];
  if (side === 'left') return [...grab, micro ? 'Back to the detector' : 'Into the collision', app.panel.visible ? 'Hide the menu' : 'Show the menu'];
  const [next, last] = app.tour.on ? ['Next stop', 'Previous stop'] : app.run.on ? ['Next collision', 'Previous collision'] : ['Next event', 'Previous event'];
  return [...grab, next, last];
}

export class Tips extends Mesh {
  constructor(side) {
    const canvas = Object.assign(document.createElement('canvas'), { width: W, height: ROW * ROWS });
    const map = new CanvasTexture(canvas);
    map.minFilter = LinearMipmapLinearFilter;
    map.anisotropy = 4;
    // For each row the words, the two parts of the line, and a dot on the button.
    const n = ROWS * 4;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 12), 3));
    g.setAttribute('aLook', new BufferAttribute(new Float32Array(n * 12), 3)); // u, v, and 0 words, 1 line, 2 dot
    g.setIndex(Array.from({ length: n }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k)).flat());
    super(g, new ShaderMaterial({
      uniforms: { map: { value: map }, uShow: { value: 0 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: 2,
      vertexShader: 'attribute vec3 aLook; varying vec3 vLook; void main() { vLook = aLook; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
uniform sampler2D map;
uniform float uShow;
varying vec3 vLook;
void main() {
  vec4 c = vec4(0.91, 0.87, 0.80, 0.8);
  if (vLook.z < 0.5) { c = texture2D(map, vLook.xy); c.rgb /= max(c.a, 1e-3); c.rgb *= c.rgb; }
  else if (vLook.z < 1.5) c.a *= clamp((1.0 - abs(vLook.y)) / max(fwidth(vLook.y), 1e-4), 0.0, 1.0);
  else c.a = 1.0 - smoothstep(0.7, 1.0, length(vLook.xy));
  gl_FragColor = vec4(c.rgb, c.a * uShow);
  #include <colorspace_fragment>
}`,
    }));
    Object.assign(this, { side, canvas, map, out: side === 'left' ? -1 : 1 });
    this.frustumCulled = false;
    this.renderOrder = 6;
    this.visible = false;
    this.show = this.since = 0;
    this.words = []; // what is written
    this.wide = []; // m, each of them
    this.order = [];
    this.at = Array.from({ length: ROWS }, () => new Vector3());
    this.spots = null; // where the buttons are in their own nodes
  }

  write(words) {
    if (words.join() === this.words.join()) return;
    this.words = words;
    const c = this.canvas.getContext('2d');
    c.clearRect(0, 0, W, ROW * ROWS);
    c.font = `500 ${FONT}px Inter, sans-serif`;
    c.textBaseline = 'middle';
    c.fillStyle = '#f7f1e9';
    c.shadowColor = 'rgba(0, 0, 0, 0.9)'; // for a bright room
    c.shadowBlur = 9;
    this.wide = words.map((s, i) => {
      for (let k = 0; k < 2; k++) c.fillText(s, 12, ROW * (i + 0.5), W - 24);
      return Math.min(W, c.measureText(s).width + 24);
    });
    this.map.needsUpdate = true;
  }

  /** The middle of each button, in the node that moves with it. */
  find(real, all) {
    const { model } = real;
    if (this.of === model && this.all === all) return this.spots;
    this.of = model;
    this.all = all;
    model.updateWorldMatrix(true, true);
    if (real.isHand) { this.spots = JOINTS.filter((_, i) => all || i !== RESIZE).map((name) => ({ node: real.bones[name], at: new Vector3() })); return this.spots; }
    const nodes = PARTS.map((p) => model.getObjectByName(`${typeof p === 'number' ? BUTTON[this.side][p - 4] : p}_pressed_value`));
    this.spots = nodes.every(Boolean) ? nodes.map((node) => ({ node, at: node.worldToLocal(new Box3().setFromObject(node).getCenter(new Vector3())) })) : null;
    return this.spots;
  }

  /** `real`: the model of the controller, or of the hand. `off`: it is in use, or there is none to see. */
  update(dt, real, app, off) {
    const { head, headQuat } = app;
    const k = this.visible || this.since > 0 ? 1 : 0; // it goes later than it comes
    _to.subVectors(real.center ?? real.position, head);
    const far = _to.length();
    const held = !off && real.visible && real.model && far < NEAR[k] * (real.isHand ? CLOSE : 1) && -_to.y < LOW[k] && _ahead.set(0, 0, -1).applyQuaternion(headQuat).angleTo(_to) < AIM[k];
    this.since = held ? this.since + dt : 0;
    this.show = Math.min(1, Math.max(0, this.show + (held && this.since > WAIT ? dt : -dt) * 6));
    this.material.uniforms.uShow.value = this.show;
    this.visible = this.show > 0 && !!real.model && !!this.find(real, app.roomy || app.inside.immerse.on);
    if (this.visible) this.draw(real, app);
  }

  draw(real, app) {
    const { at, out, order } = this;
    this.write(real.isHand ? this.all ? PINCH : PINCH.filter((_, i) => i !== RESIZE).map((w) => w.replace(' · hold to drag', '')) : says(this.side, app));
    const rows = this.spots.length;
    this.geometry.setDrawRange(0, rows * 24);
    // Everything here is in the space of the rig, in which the headset and the hands are.
    real.updateMatrixWorld(true);
    _inv.copy(app.rig.matrixWorld).invert();
    _mid.set(0, 0, 0);
    this.spots.forEach(({ node, at: p }, i) => { _mid.addScaledVector(at[i].copy(p).applyMatrix4(node.matrixWorld).applyMatrix4(_inv), 1 / rows); });
    _to.subVectors(_mid, app.head).normalize();
    _right.set(-_to.z, 0, _to.x).normalize();
    _up.crossVectors(_right, _to);
    const y = (i) => _p.subVectors(at[i], _mid).dot(_up);
    // From the top down. Two that are level do not change places at each tremble of the hand.
    if (order.length !== rows) { order.length = 0; order.push(...this.spots.keys()); order.sort((a, b) => y(b) - y(a)); }
    for (let i = 0; i + 1 < rows; i++) if (y(order[i + 1]) - y(order[i]) > 0.004) [order[i], order[i + 1]] = [order[i + 1], order[i]];
    const { position, aLook } = this.geometry.attributes;
    let v = 0;
    const put = (p, a, b, c) => { position.setXYZ(v, p.x, p.y, p.z); aLook.setXYZ(v++, a, b, c); };
    const line = (a, b) => {
      _side.subVectors(b, a).cross(_to).normalize().multiplyScalar(0.0007);
      put(_p.subVectors(a, _side), 0, -1, 1); put(_p.subVectors(b, _side), 1, -1, 1); put(_p.addVectors(b, _side), 1, 1, 1); put(_p.addVectors(a, _side), 0, 1, 1);
    };
    const place = (to, x, h) => to.copy(_mid).addScaledVector(_right, x * out).addScaledVector(_up, h).addScaledVector(_to, -0.015);
    const m = EM / FONT;
    order.forEach((i, row) => {
      const h = ((rows - 1) / 2 - row) * STEP;
      const a = at[i];
      line(a, place(_bend, ASIDE - BEND, h));
      line(_bend, place(_end, ASIDE - 0.004, h));
      for (const [dx, dy] of CORNERS) put(_p.copy(a).addScaledVector(_right, dx * 0.0022).addScaledVector(_up, dy * 0.0022), dx, dy, 2);
      const w = this.wide[i];
      const from = out > 0 ? ASIDE - 12 * m : ASIDE + w * m - 12 * m; // where its left edge is
      for (const [dx, dy] of CORNERS) put(place(_p, from + (out * (dx + 1) * w * m) / 2, h + (dy * ROW * m) / 2), ((dx + 1) / 2) * (w / W), 1 - (i + 0.5 - dy / 2) / ROWS, 0);
    });
    position.needsUpdate = aLook.needsUpdate = true;
  }
}

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const [_to, _ahead, _mid, _right, _up, _p, _side, _bend, _end] = Array.from({ length: 9 }, () => new Vector3());
const _inv = new Matrix4();
