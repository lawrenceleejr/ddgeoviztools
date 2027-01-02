// The user's own hands, where the headset sees them (WebXR hand tracking). The model is that of
// the WebXR Input Profiles (MIT license, public/vr/hands), and each of its bones is a joint that
// the headset follows. In the user's own room there is no need for one: there the shape of the
// hand is cut out of the picture, so that the real one is in front of the detector.
import { BufferAttribute, Group, MeshBasicMaterial, NoBlending, Vector3 } from 'three';
import { material } from './controller.js';

const TIP = 'index-finger-tip';
const PALM = 'middle-finger-metacarpal';
const KNUCKLE = 'middle-finger-phalanx-proximal';
const BONE = [0.005, 0.13]; // m from joint to joint in a finger, of anybody's hand
const HAND = [0.05, 0.17]; // m from the wrist to the knuckle
const ARM = 1.3; // m, farther than that from the head nobody has a hand
const WAIT = 200; // ms that it has to look like a hand before it is drawn

export class HandModel extends Group {
  isHand = true;
  tip = new Vector3(); // of the forefinger, in rig space
  center = new Vector3(); // of the hand
  sure = false; // the headset knows where the joints are
  since = Infinity; // ms, when it came to know
  #poses = new Float32Array(25 * 16);

  constructor(side, base, ready) {
    super();
    Object.assign(this, { side, base, ready });
    this.model = null;
    this.visible = false;
  }

  async load() {
    if (this.asked) return;
    this.asked = true;
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const { scene } = await new GLTFLoader().loadAsync(`${this.base}${this.side}.glb`);
      this.bones = {};
      scene.traverse((o) => { if (o.isBone) { this.bones[o.name] = o; o.matrixAutoUpdate = false; } else if (o.isSkinnedMesh) this.mesh = o; });
      this.skin = material(null);
      this.skin.color.set('#a2a5a9');
      this.fade();
      this.hole = new MeshBasicMaterial({ color: 0, opacity: 0, transparent: true, blending: NoBlending, toneMapped: false });
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 3.5; // over labels and panel, under the ray
      for (const m of [this.hole, this.skin]) { this.mesh.material = m; await this.ready(scene); }
      this.model = scene;
      this.add(scene);
    } catch (e) {
      console.warn(`no model of the ${this.side} hand`, e);
      this.asked = false;
    }
  }

  /** It ends at the wrist, where it goes over into nothing. */
  fade() {
    const { geometry, skeleton } = this.mesh;
    const { position } = geometry.attributes;
    const wrist = skeleton.boneInverses[skeleton.bones.indexOf(this.bones.wrist)];
    const arm = new Float32Array(position.count); // m from the wrist towards the elbow
    for (let i = 0; i < arm.length; i++) arm[i] = this.tip.fromBufferAttribute(position, i).applyMatrix4(wrist).z;
    geometry.setAttribute('aArm', new BufferAttribute(arm, 1));
    const solid = this.skin.onBeforeCompile;
    this.skin.onBeforeCompile = (s) => {
      solid(s);
      s.vertexShader = s.vertexShader.replace('void main() {', 'attribute float aArm;\nvarying float vArm;\nvoid main() {\n  vArm = aArm;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', 'varying float vArm;\nvoid main() {').replace('diffuseColor.a = 1.0;', 'diffuseColor.a = 1.0 - smoothstep(-0.03, 0.03, vArm);');
    };
    this.skin.customProgramCacheKey = () => 'hand';
  }

  /** Whether that is the shape of a hand. A headset that loses sight of one, or of the controller in it,
   *  may say for a while that it knows all joints, and have them in one place, or on the floor: a lump. */
  #like(at, head) {
    const far = (i, k) => Math.hypot(at[16 * i + 12] - at[16 * k + 12], at[16 * i + 13] - at[16 * k + 13], at[16 * i + 14] - at[16 * k + 14]);
    const fits = (d, [low, high]) => d > low && d < high; // not so for NaN
    const { names, wrist, knuckle } = this;
    if (!fits(far(wrist, knuckle), HAND)) return false;
    if (head && !(Math.hypot(at[16 * wrist + 12] - head.x, at[16 * wrist + 13] - head.y, at[16 * wrist + 14] - head.z) < ARM)) return false;
    for (let i = 1; i < names.length; i++) if (names[i].split('-')[0] === names[i - 1].split('-')[0] && !fits(far(i, i - 1), BONE)) return false;
    return true;
  }

  /** Take the joints from the headset. `cut`: the room can be seen, and the real hand in it. */
  pose(hand, frame, space, cut, head) {
    if (this.of !== hand) { this.of = hand; this.names = [...hand.keys()]; this.joints = [...hand.values()]; this.wrist = this.names.indexOf('wrist'); this.knuckle = this.names.indexOf(KNUCKLE); }
    const at = this.#poses;
    this.sure = !!frame.fillPoses?.(this.joints, space, at) && this.#like(at, head);
    if (!this.sure) { this.hide(); return; }
    this.since = Math.min(this.since, performance.now());
    this.visible = !!this.model && performance.now() - this.since > WAIT;
    this.names.forEach((name, i) => {
      if (name === TIP) this.tip.fromArray(at, 16 * i + 12);
      if (name === PALM) this.center.fromArray(at, 16 * i + 12);
      const bone = this.visible && this.bones[name];
      if (bone) { bone.matrix.fromArray(at, 16 * i); bone.matrixWorldNeedsUpdate = true; }
    });
    if (this.visible) this.mesh.material = cut ? this.hole : this.skin;
  }

  hide() { this.visible = this.sure = false; this.since = Infinity; }
}
