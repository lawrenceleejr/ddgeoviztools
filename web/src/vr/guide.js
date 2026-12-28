// A hand that shows how to turn the detector, for touch screens. It comes down, draws
// an arc around the detector and swings along it once, and the view turns a little with it.
//
// Hand and arc are one solid, described by its distance and drawn in a single small
// rectangle over the picture. They are lit by the same lamps as the detector.
import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Mesh, ShaderMaterial, Vector2, Vector4 } from 'three';
import { light, LIGHT } from './light.js';

const RADIUS = 3.7; // of the arc. The unit is about the width of the palm
const EYE = 11; // distance of the eye
const PITCH = 0.52; // how far one looks down on the arc
const SPAN = 0.215; // half the arc, at most
const BOX = [-2.95, -2.55, 2.95, 1.0]; // around it all, from the fingertip in the middle

// When things happen, s.
const T = { in: 0.4, down: [0.35, 0.8], arc: [0.7, 1.25], swing: [1.05, 3.45], up: [3.35, 3.75], out: 4.1 };
const STILL = 3.5; // how long it shows where the device asks for less motion

const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const between = (t, [a, b]) => smooth((t - a) / (b - a));

const MATERIAL = () => new ShaderMaterial({
  uniforms: {
    ...light,
    uBox: { value: new Vector4(...BOX) },
    uAt: { value: new Vector2() }, // the middle, in clip space
    uUnit: { value: new Vector2(1, 1) }, // one unit, in clip space
    uPixel: { value: 0.02 }, // one pixel, in units
    uTurn: { value: new Matrix3() }, // from the view to the detector
    uAngle: { value: 0 }, // of the finger along the arc
    uLift: { value: 1 },
    uLean: { value: 0 },
    uSpan: { value: SPAN }, // half the arc as drawn so far
    uPush: { value: new Vector2() }, // the arrowheads, left and right
    uRing: { value: 1 }, // the touch spreading, 0 to 1
    uShow: { value: 0 },
  },
  transparent: true,
  premultipliedAlpha: true,
  depthTest: false,
  depthWrite: false,
  vertexShader: `
uniform vec4 uBox;
uniform vec2 uAt, uUnit;
varying vec2 vP;
void main() {
  vP = mix(uBox.xy, uBox.zw, position.xy);
  gl_Position = vec4(uAt + vP * uUnit, 0.0, 1.0);
}`,
  fragmentShader: `
${LIGHT}
uniform mat3 uTurn;
uniform float uPixel, uAngle, uLift, uLean, uSpan, uRing, uShow;
uniform vec2 uPush;
varying vec2 vP;
const float R = ${RADIUS.toFixed(2)};
const vec2 PITCH = vec2(${Math.cos(PITCH).toFixed(4)}, ${Math.sin(PITCH).toFixed(4)});

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
/** The view's coordinates to upright ones: the arc lies flat there. */
vec3 upright(vec3 p) { return vec3(p.x, PITCH.x * p.y + PITCH.y * p.z, PITCH.x * p.z - PITCH.y * p.y); }
vec3 tilted(vec3 p) { return vec3(p.x, PITCH.x * p.y - PITCH.y * p.z, PITCH.y * p.y + PITCH.x * p.z); }

float limb(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 q = p - a, d = b - a;
  float h = clamp(dot(q, d) / dot(d, d), 0.0, 1.0);
  return length(q - d * h) - mix(ra, rb, h);
}
float join(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
/** A right hand from behind, its forefinger up. The fingertip is at the origin. */
float hand(vec3 p) {
  float far = length(p - vec3(0.30, -1.15, 0.10)) - 1.45;
  if (far > 0.4) return far;
  float finger = join(limb(p, vec3(0.0, -0.12, 0.0), vec3(0.015, -0.46, 0.07), 0.118, 0.132), limb(p, vec3(0.015, -0.46, 0.07), vec3(0.06, -0.98, 0.10), 0.134, 0.158), 0.05);
  vec3 q = p - vec3(0.36, -1.36, 0.06);
  q.xy = rot(-0.07) * q.xy;
  vec3 e = abs(q) - vec3(0.27 - 0.10 * smoothstep(0.1, -0.5, q.y), 0.33, 0.05);
  float palm = length(max(e, 0.0)) + min(max(e.x, max(e.y, e.z)), 0.0) - 0.155;
  // The other fingers are folded away: a knuckle on top, then down in front of the palm.
  float fold = min(min(
    min(limb(p, vec3(0.315, -1.02, 0.10), vec3(0.315, -0.86, -0.17), 0.150, 0.138), limb(p, vec3(0.315, -0.86, -0.17), vec3(0.32, -1.20, -0.24), 0.138, 0.12)),
    min(limb(p, vec3(0.565, -1.07, 0.08), vec3(0.56, -0.93, -0.17), 0.142, 0.130), limb(p, vec3(0.56, -0.93, -0.17), vec3(0.55, -1.25, -0.23), 0.130, 0.115))),
    min(limb(p, vec3(0.775, -1.18, 0.04), vec3(0.765, -1.05, -0.16), 0.122, 0.112), limb(p, vec3(0.765, -1.05, -0.16), vec3(0.75, -1.32, -0.21), 0.112, 0.10)));
  float thumb = join(limb(p, vec3(0.14, -1.60, 0.04), vec3(-0.13, -1.27, -0.05), 0.185, 0.142), limb(p, vec3(-0.13, -1.27, -0.05), vec3(-0.10, -0.96, -0.13), 0.138, 0.112), 0.06);
  float wrist = limb(p, vec3(0.37, -1.62, 0.05), vec3(0.42, -2.6, 0.12), 0.235, 0.25);
  float d = join(palm, finger, 0.14);
  d = join(d, fold, 0.055);
  d = join(d, thumb, 0.10);
  return join(d, wrist, 0.22);
}
vec3 handAt; // the fingertip in the view
mat3 handTo;
float arc(vec3 view) {
  vec3 p = upright(view) + vec3(0.0, 0.0, R);
  float a = atan(p.x, p.z);
  float s = clamp(a, -uSpan, uSpan);
  float d = length(p - R * vec3(sin(s), 0.0, cos(s))) - 0.030;
  // The arrowheads, cones along the circle at its ends.
  float side = a < 0.0 ? -1.0 : 1.0;
  float push = a < 0.0 ? uPush.x : uPush.y;
  float at = uSpan + 0.05 * push;
  vec3 u = vec3(cos(at) * side, 0.0, -sin(at));
  vec3 q = p - R * vec3(side * sin(at), 0.0, cos(at));
  float size = smoothstep(0.0, 0.25, uSpan) * (1.0 + 0.22 * push);
  float x = dot(q, u) / size;
  float r = length(q - u * dot(q, u)) / size;
  float cone = max((r - 0.112 * (1.0 - x / 0.33)) * 0.947, -x) * size - 0.018;
  return min(d, cone);
}
float handOf(vec3 p) { return hand(handTo * (p - handAt)); }
float solid(vec3 p) { return min(handOf(p), arc(p)); }

void main() {
  vec3 tip = vec3(R * sin(uAngle), 0.0, R * cos(uAngle) - R);
  // It hovers in front, then comes down on the arc. The pad touches, not the very tip.
  handAt = tilted(tip) + vec3(0.10, -0.16, 0.95) * uLift + vec3(0.0, 0.05, 0.10);
  mat3 roll = mat3(1.0), yaw = mat3(1.0), tilt = mat3(1.0);
  float a = 0.12 + uLean, b = -0.35 * uAngle - 0.12, c = 0.52 + 0.22 * uLift;
  roll[0].xy = vec2(cos(a), sin(a)); roll[1].xy = vec2(-sin(a), cos(a));
  yaw[0].xz = vec2(cos(b), -sin(b)); yaw[2].xz = vec2(sin(b), cos(b));
  tilt[1].yz = vec2(cos(c), -sin(c)); tilt[2].yz = vec2(sin(c), cos(c));
  handTo = transpose(yaw * roll * tilt);

  vec3 eye = vec3(0.0, 0.0, ${EYE.toFixed(1)});
  vec3 d = normalize(vec3(vP, 0.0) - eye);
  float t = eye.z - 2.6, end = eye.z + 2.2;
  float near = 1e3, best = t;
  for (int i = 0; i < 60; i++) {
    float s = solid(eye + d * t);
    if (s < near) { near = s; best = t; }
    if (s < 0.3 * uPixel || t > end) break;
    t += s * 0.92;
  }
  if (near > 0.3 * uPixel) { // it went past: find where it was nearest, or the steps show as rings
    float w = near;
    for (int i = 0; i < 6; i++) {
      float a = solid(eye + d * (best - w)), b = solid(eye + d * (best + w));
      if (a < near) { near = a; best -= w; } else if (b < near) { near = b; best += w; }
      w *= 0.55;
    }
  }
  vec3 p = eye + d * best;
  float cover = 1.0 - smoothstep(0.3 * uPixel, 1.3 * uPixel, near);
  vec3 q = handTo * (p - handAt);
  float isHand = step(handOf(p), arc(p));
  float fade = mix(1.0, smoothstep(-2.35, -1.70, q.y), isHand); // the arm goes off into nothing

  vec3 color = vec3(0.0);
  if (cover > 0.0) {
    vec2 h = vec2(1.0, -1.0) * max(uPixel, 0.004);
    vec3 n = normalize(h.xyy * solid(p + h.xyy) + h.yyx * solid(p + h.yyx) + h.yxy * solid(p + h.yxy) + h.xxx * solid(p + h.xxx));
    float open = clamp(0.35 + 0.65 * solid(p + 0.14 * n) / 0.14, 0.0, 1.0) * clamp(0.5 + 0.5 * solid(p + 0.4 * n) / 0.4, 0.0, 1.0);
    vec3 N = uTurn * n, V = uTurn * -d;
    vec3 albedo = mix(vec3(0.74, 0.66, 0.56), vec3(0.62, 0.53, 0.44), isHand);
    // A lamp by the camera besides those of the room, so that it reads from every side.
    vec3 lamp = albedo * (0.05 + 0.42 * pow(max(dot(n, normalize(vec3(-0.55, 0.62, 0.56))), 0.0), 1.5));
    color = 0.42 * shade(V * 7.0, N, V, albedo, 0.38, 0.0, 0.8 * open, open) + lamp * open;
    // The arc lights up where the finger is, and its arrowheads as they are neared.
    float along = abs(atan(upright(p).x, upright(p).z + R) - uAngle);
    float push = p.x < 0.0 ? uPush.x : uPush.y;
    color += (1.0 - isHand) * vec3(1.0, 0.80, 0.55) * (0.75 * exp(-14.0 * along * along) * (1.0 - uLift) + 0.5 * push * smoothstep(uSpan - 0.06, uSpan, abs(atan(upright(p).x, upright(p).z + R))));
    color = tone(color);
  }
  float solidity = cover * fade;

  // A soft shade around it keeps it apart from what is behind.
  float shade_ = 0.40 * pow(clamp(1.0 - near / 0.45, 0.0, 1.0), 2.5) * fade;
  // The touch spreads over the plane of the arc.
  vec3 o = upright(eye), D = upright(d);
  vec2 g = (o + D * (-o.y / D.y)).xz - tip.xz;
  float wide = 0.12 + 0.62 * uRing;
  float ring = smoothstep(0.05, 0.0, abs(length(g) - wide)) * (1.0 - uRing) * step(uRing, 0.999) * 0.8;

  vec4 c_ = vec4(vec3(1.0, 0.88, 0.72) * ring, ring + shade_ * (1.0 - ring));
  c_ = vec4(color, 1.0) * solidity + c_ * (1.0 - solidity);
  gl_FragColor = c_ * uShow;
}`,
});

export class Guide extends Mesh {
  constructor() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    super(g, MATERIAL());
    this.frustumCulled = false;
    this.renderOrder = 9;
    this.visible = false;
    this.wait = 0; // s until it comes
    this.x = 0; // where the finger is, px from the middle
  }

  /** `bottom`: how far down the page it may reach, px. `calm`: without moving. */
  start(bottom, calm) {
    Object.assign(this, { t: 0, x: 0, show: 0, was: 0, lean: 0, bottom, calm, visible: true, leaving: false });
  }

  /** On to the next moment. `leave` sends it away. Returns how far the finger moved, px. */
  step(dt, leave) {
    const u = this.material.uniforms;
    this.leaving ||= leave;
    if (!this.leaving) this.t += dt;
    const { t, calm } = this;
    const end = calm ? STILL : T.out;
    const want = this.leaving || t > end - 0.35 ? 0 : 1;
    this.show = Math.min(1, Math.max(0, this.show + ((want ? dt : -dt) / (this.leaving ? 0.2 : T.in))));
    if (!want && this.show <= 0) { this.visible = false; return 0; }

    // The size of a hand, and as much of a swing as leaves the detector in view.
    const unit = Math.min(58, Math.max(34, Math.min(innerHeight, 1.9 * innerWidth) * 0.056));
    const span = Math.min(SPAN, Math.asin(Math.min(1, (0.115 * innerHeight) / (unit * RADIUS))));
    // Once to the right, once to the left, and back.
    const swing = calm ? 0 : Math.sin(2 * Math.PI * between(t, T.swing));
    const angle = 0.86 * span * swing;
    const lift = calm ? 0 : 1 - between(t, T.down) + between(t, T.up);
    const speed = dt ? (angle - this.was) / dt : 0;
    this.was = angle;
    this.lean += (0.09 * speed - 0.55 * angle - this.lean) * Math.min(1, dt * 9); // it swings from the elbow, and the tip drags a little

    u.uAngle.value = angle;
    u.uLift.value = lift;
    u.uLean.value = this.lean;
    u.uSpan.value = Math.max(1e-3, span * (calm ? 1 : between(t, T.arc) - between(t, [T.up[0], T.out - 0.2])));
    u.uPush.value.set(smooth(-1.6 * swing - 0.35), smooth(1.6 * swing - 0.35));
    u.uRing.value = calm ? 1 : Math.min(1, Math.max(0, (t - T.down[1] + 0.06) / 0.7));
    if (t < T.down[1] - 0.06) u.uRing.value = 1;
    u.uShow.value = smooth(this.show);

    const y = Math.min(0.6 * innerHeight, this.bottom + BOX[1] * unit * 0.86);
    u.uAt.value.set(0, 1 - (2 * y) / innerHeight);
    u.uUnit.value.set((2 * unit) / innerWidth, (2 * unit) / innerHeight);
    u.uPixel.value = 1 / (unit * Math.min(devicePixelRatio, 2));

    const [sx, sz] = [RADIUS * Math.sin(angle), RADIUS * (Math.cos(angle) - 1) * Math.cos(PITCH)];
    const x = (sx * EYE * unit) / (EYE - sz);
    const moved = this.leaving ? 0 : x - this.x;
    if (!this.leaving) this.x = x;
    return moved;
  }

  /** The lamps stand still around the detector while the camera turns. */
  lit(world, camera) {
    _m.copy(world.matrixWorld).invert().multiply(camera.matrixWorld);
    _m.extractRotation(_m);
    this.material.uniforms.uTurn.value.setFromMatrix4(_m);
  }
}
const _m = new Matrix4();
