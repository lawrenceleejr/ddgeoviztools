// The controllers that the user holds, with sticks, triggers and buttons that move like the
// real ones. The models are those of the WebXR Input Profiles (MIT license, public/vr/controllers).
import { CanvasTexture, Group, MeshMatcapMaterial, SRGBColorSpace } from 'three';

const KNOWN = ['meta-quest-touch-plus', 'oculus-touch-v3', 'meta-quest-touch-pro'];

/** What a Quest will say that it has, before there is a session to ask. Null for anything else. */
export const expected = (agent = navigator.userAgent) => (!/Quest|OculusBrowser/.test(agent) ? null : [/Quest 2/.test(agent) ? KNOWN[1] : /Quest Pro/.test(agent) ? KNOWN[2] : KNOWN[0]]);

/** The lights of the scene are in its own shaders (light.js), which these models do not have.
 *  So they carry a picture of a ball in that light: warm from above, with a paler rim. */
let ball = null;
function shade() {
  if (ball) return ball;
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const glow = (x, y, from, to, ...stops) => {
    const s = g.createRadialGradient(x, y, from, x, y, to);
    stops.forEach((v, i) => s.addColorStop(i / (stops.length - 1), v));
    g.fillStyle = s;
    g.fillRect(0, 0, N, N);
  };
  glow(128, 128, 0, 128, 'rgb(122, 110, 98)', 'rgb(50, 45, 42)');
  glow(98, 60, 0, 130, 'rgba(255, 238, 214, 0.95)', 'rgba(255, 238, 214, 0)');
  glow(92, 52, 0, 34, 'rgba(255, 250, 242, 0.5)', 'rgba(255, 250, 242, 0)');
  glow(128, 128, 102, 128, 'rgba(226, 205, 184, 0)', 'rgba(226, 205, 184, 0.45)');
  ball = new CanvasTexture(c);
  ball.colorSpace = SRGBColorSpace;
  return ball;
}

export function material(map) {
  // Labels have no depth and the panel is transparent, so this is drawn after them, among the
  // transparent things. It is solid all the same: nothing is blended, and it hides its own far side.
  const m = new MeshMatcapMaterial({ matcap: shade(), map, toneMapped: false, transparent: true });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      // Black plastic shines a little, or it would have no shape.
      .replace('diffuseColor.rgb * matcapColor.rgb', '(1.25 * diffuseColor.rgb + 0.09) * matcapColor.rgb')
      .replace('#include <opaque_fragment>', 'diffuseColor.a = 1.0;\n#include <opaque_fragment>');
  };
  return m;
}

/** What moves, and how far: 0 to 1, from the gamepad. */
const axis = (i) => (pad) => (1 + (pad.axes[i] ?? 0)) / 2;
const button = (i) => (pad) => pad.buttons[i]?.value ?? 0;
const PARTS = (side) => [
  ['xr_standard_trigger', button(0)],
  ['xr_standard_squeeze', button(1)],
  ['xr_standard_thumbstick', button(3)],
  ['xr_standard_thumbstick_xaxis', axis(2)],
  ['xr_standard_thumbstick_yaxis', axis(3)],
  [side === 'left' ? 'x_button' : 'a_button', button(4)],
  [side === 'left' ? 'y_button' : 'b_button', button(5)],
];

export class Controller extends Group {
  /** `side`: left or right. `base`: where the models are. `ready(model)` resolves when its shader is. */
  constructor(side, base, ready) {
    super();
    Object.assign(this, { side, base, ready });
    this.made = {}; // the models so far, by name
    this.asked = null;
    this.model = null; // null until there is one to see
    this.moves = [];
    this.visible = false;
  }

  /** The model for what the headset says it has: a list, from the most to the least exact. */
  async load(profiles) {
    // One that is not known looks like those as long as it has a stick.
    const name = profiles.find((p) => KNOWN.includes(p)) ?? (profiles.some((p) => /touchpad|vive|wmr|windows-mixed/.test(p)) ? null : KNOWN[0]);
    if (!name || this.asked === name) return;
    this.asked = name;
    try {
      const made = await (this.made[name] ??= this.make(name));
      if (this.asked !== name) return; // another one was picked up meanwhile
      if (this.model) this.remove(this.model);
      this.model = made.model;
      this.moves = made.moves;
      this.add(made.model);
    } catch (e) {
      console.warn(`no model of the ${this.side} controller`, e);
      delete this.made[name];
      if (this.asked === name) this.asked = null; // the next time it is picked up
    }
  }

  async make(name) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const { scene: model } = await new GLTFLoader().loadAsync(`${this.base}${name}-${this.side}.glb`);
    const part = {};
    let skin = null; // one for all of it
    model.traverse((o) => {
      part[o.name] = o;
      if (!o.isMesh) return;
      skin ??= material(o.material.map);
      o.material = skin;
      o.frustumCulled = false;
      o.renderOrder = 4; // as the ray
    });
    const moves = PARTS(this.side)
      .map(([k, of]) => [...['value', 'min', 'max'].map((w) => part[`${k}_pressed_${w}`]), of])
      .filter(([value, min, max]) => value && min && max);
    await this.ready(model);
    return { model, moves };
  }

  /** Its sticks, triggers and buttons as they are now. */
  feel(pad) {
    for (const [value, min, max, of] of this.moves) {
      const k = of(pad);
      value.position.lerpVectors(min.position, max.position, k);
      value.quaternion.slerpQuaternions(min.quaternion, max.quaternion, k);
    }
  }
}
