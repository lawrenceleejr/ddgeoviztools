// A collision event: tracks and neutral particles as thin wires, calorimeter
// hits as cubes whose volume is proportional to energy. Three draw calls.
import {
  BufferGeometry, BufferAttribute, InstancedBufferGeometry, InstancedBufferAttribute,
  BoxGeometry, Mesh, ShaderMaterial, Group, Vector3, GreaterDepth, DoubleSide, CustomBlending, OneFactor,
} from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';

// Metals, not markers: rose gold, platinum, silver, champagne.
export const COLORS = { positive: '#ecbfa3', negative: '#abc3e0', neutral: '#c9c7c1', hit: '#edd2a4' };
const SPEED = 6; // m/s of the front that draws the event outward from the collision
const LEAD = 0.6; // s that the beams take to arrive, from 9 m away
// Time itself slows down towards the collision, so all that moves stays in step.
const front = (t) => (t < 0 ? SPEED * t - 15 * t * t : SPEED * t);
/** The same for the light on the detector, which is past everything after 9 m. */
export const wave = (t) => (front(t) > 9 ? 1e9 : front(t));
const BEND = 0.045; // rad, the most that a track turns from one point to the next
const DASH = 0.24; // m, a dash and its gap
const FAR = 50; // m, as far as dashes go
const CUBE_1GEV = 0.055; // edge of a 1 GeV hit, m

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const isPoint = (p) => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(Number.isFinite);

/** Check a file written by ColliderVis/Tools/edm4hep_to_json.py; mm → m. */
export function parseEvent(json, bend = BEND) {
  if (!json || typeof json !== 'object' || !['tracks', 'calo_hits', 'mc_particles'].some((k) => Array.isArray(json[k]))) {
    throw new Error('Not an event file: it has no tracks, calo_hits or mc_particles.');
  }
  const list = (k) => (Array.isArray(json[k]) ? json[k] : []);
  const m = (p) => new Vector3(p[0] / 1000, p[1] / 1000, p[2] / 1000);
  const lines = [];
  let tracks = 0;
  for (const t of list('tracks')) {
    const pts = (Array.isArray(t?.points) ? t.points : []).filter(isPoint).map(m);
    if (pts.length < 2) continue;
    tracks++;
    const c = t.charge > 0 ? COLORS.positive : t.charge < 0 ? COLORS.negative : COLORS.neutral;
    lines.push({ ...smooth(pts, bend), color: rgb(c), radius: 0.003 });
  }
  for (const p of list('mc_particles')) {
    // Charged truth particles already appear as tracks.
    if (p?.charge || !isPoint(p?.vertex) || !isPoint(p?.end_vertex)) continue;
    const pts = [m(p.vertex), m(p.end_vertex)];
    if (pts[0].distanceTo(pts[1]) > 1e-4) lines.push({ ...smooth(pts), color: rgb(COLORS.neutral), radius: 0.0018 });
  }
  // What leaves unseen is dashed. Each dash knows how far along it is.
  for (const p of list('unseen')) {
    if (!isPoint(p?.vertex) || !isPoint(p?.end_vertex)) continue;
    const [a, b] = [m(p.vertex), m(p.end_vertex)];
    const far = a.distanceTo(b);
    for (let s = 0.05; s < Math.min(far, FAR); s += DASH) {
      const pts = [s, Math.min(far, s + DASH * 0.45)].map((x) => new Vector3().lerpVectors(a, b, x / far));
      lines.push({ ...smooth(pts), start: s, color: rgb(COLORS.neutral), radius: 0.003 });
    }
  }
  const hits = list('calo_hits')
    .filter((h) => isPoint(h?.position) && Number.isFinite(h.energy_gev) && h.energy_gev > 0)
    .map((h) => ({ p: m(h.position), e: h.energy_gev }));
  return {
    number: json.event_number ?? 0,
    run: json.run_number ?? 0,
    process: typeof json.process === 'string' ? json.process : '',
    title: typeof json.description === 'string' ? json.description.slice(0, 60) : '',
    tracks,
    hits,
    lines,
    energy: hits.reduce((s, h) => s + h.e, 0),
  };
}

/** A file has a point every few centimetres, up to 7° apart where a track curls. Lead a
 *  curve through them, with more points where it bends and fewer where it is straight.
 *  Returns the points and the direction at each. */
function smooth(from, bend = BEND) {
  const p = from.filter((q, i) => !i || q.distanceToSquared(from[i - 1]) > 1e-10);
  if (p.length < 2) return { pts: from.slice(0, 2), dirs: [new Vector3(0, 0, 1), new Vector3(0, 0, 1)] };
  const last = p.length - 1;
  const chord = p.slice(1).map((q, i) => new Vector3().subVectors(q, p[i]));
  const size = chord.map((c) => c.length());
  chord.forEach((c, i) => c.divideScalar(size[i]));
  // The direction at a point is that of the circle through it and its neighbours.
  const dir = p.map((_, i) => {
    if (i === 0 || i === last) return null;
    return new Vector3().addScaledVector(chord[i - 1], size[i]).addScaledVector(chord[i], size[i - 1]).normalize();
  });
  const end = (c, d) => (d ? c.clone().multiplyScalar(2 * c.dot(d)).sub(d) : c.clone()); // that circle again
  dir[0] = end(chord[0], dir[1]);
  dir[last] = end(chord[last - 1], last > 1 ? dir[last - 1] : null);
  const pts = [p[0]];
  const dirs = [dir[0]];
  for (let i = 0; i < last; i++) {
    const [a, b, u, v, l] = [p[i], p[i + 1], dir[i], dir[i + 1], size[i]];
    const n = Math.min(24, Math.ceil(u.angleTo(v) / bend)) || 1;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const w = 1 - t;
      const at = k === n ? b : new Vector3().addScaledVector(a, w * w * (1 + 2 * t)).addScaledVector(b, t * t * (3 - 2 * t))
        .addScaledVector(u, l * t * w * w).addScaledVector(v, -l * t * t * w);
      const d = k === n ? v : new Vector3().addScaledVector(b, 6 * t * w / l).addScaledVector(a, -6 * t * w / l)
        .addScaledVector(u, w * (1 - 3 * t)).addScaledVector(v, t * (3 * t - 2)).normalize();
      // Straight on: the point before this one is not needed.
      const m = pts.length - 1;
      if (m > 0 && dirs[m - 1].angleTo(d) < bend && pts[m - 1].distanceTo(at) < 0.25) { pts[m] = at; dirs[m] = d; } else { pts.push(at); dirs.push(d); }
    }
  }
  return { pts, dirs };
}

// Polished metal that mirrors where it is. A reflection either leaves through
// the opening and finds the studio's lights, or meets the wall around it: the
// blue of the trackers, the copper of the coil.
const METAL = /* glsl */ `
${LIGHT}
vec3 around(vec3 p, vec3 d, float rough, float sh) {
  vec3 room = studio(d, rough, 1.0);
  float r = length(p.xy);
  float wall = r < 1.5 ? 1.5 : 5.9;
  float a = max(dot(d.xy, d.xy), 1e-4);
  float b = dot(p.xy, d.xy);
  float t = (-b + sqrt(max(b * b + a * (wall * wall - r * r), 0.0))) / a;
  vec3 q = p + d * t;
  float phi = atan(q.y, q.x);
  float gap = smoothstep(-0.2, 0.2, phi) * smoothstep(-0.2, 0.2, uWedge - phi);
  gap = max(gap, smoothstep(2.5, 8.0, abs(q.z)) * 0.4); // out along the beam line
  if (uWedge < 0.1) gap = 0.0;
  vec3 m = -vec3(q.xy / wall, 0.0);
  vec3 skin = wall < 2.0
    ? mix(vec3(0.13, 0.19, 0.30), vec3(0.50, 0.23, 0.11), smoothstep(0.15, 0.6, abs(fract(q.z * 0.37) - 0.5)))
    : vec3(0.32, 0.23, 0.14);
  vec3 lit = skin * (KEY_C * max(dot(m, uKey), 0.0) + FILL_C * 0.6 + SKY + 0.10);
  return mix(lit, room, gap);
}
vec3 metal(vec3 p, vec3 n, vec3 v, vec3 tint, float rough, float sh) {
  float nv = max(dot(n, v), 0.0);
  vec3 f = tint + (1.0 - tint) * pow(1.0 - nv, 5.0);
  vec3 c = f * around(p, reflect(-v, n), rough, sh) * mix(0.55, 1.0, sh);
  // A satin base, so a mirror facing the dark still reads as an object.
  c += tint * (KEY_C * sh * max(dot(n, uKey), 0.0) * 0.26 + (FILL_C * (0.6 + 0.4 * n.y) + SKY) * 0.35);
  return c;
}`;

// A wire is a strip that faces the eye, shaded across as if it were round: a sixth of
// the triangles of a tube, so there can be enough of them for a smooth curve.
const WIRE_VERT = /* glsl */ `
attribute vec3 aAxis;
attribute vec3 aColor;
attribute vec3 aArc; // path length from the collision, radius, which edge
uniform mat4 uToLight;
uniform highp sampler2DShadow uShadow;
uniform highp float uEnds;
varying vec3 vP, vEye, vSide, vAxis, vGlint, vColor;
varying float vArc, vAcross, vSh, vThin, vHalo;
uniform float uHalo;
${CAMERA_LOCAL}
uniform vec3 uKey;
void main() {
  // Radii are in metres of detector but never thinner than ~2 px on a headset,
  // so tracks stay crisp from across the hall and at table scale.
  float far = -(modelViewMatrix * vec4(position, 1.0)).z / length(modelMatrix[0].xyz);
  // Fine as a hair at the collision, where they crowd, and full by 1.4 m out.
  vHalo = 0.0;
  float taper = mix(0.28, 1.0, min(length(position) / 1.4, 1.0));
  vEye = cameraLocal();
  vec3 v = normalize(vEye - position);
  vec3 side = cross(aAxis, v);
  float across = length(side);
  // Seen exactly end on, any side will do.
  vSide = across > 1e-4 ? side / across : normalize(cross(aAxis, abs(aAxis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vAcross = aArc.z;
  vAxis = aAxis;
  float wide = max(aArc.y, far * 0.0012) * taper;
  // The glow around a wire: wider, and fainter where the wire is thinner than it is drawn.
  vHalo = uHalo * taper * min(1.0, 0.35 + aArc.y / (far * 0.0012));
  vP = position + vSide * aArc.z * (uHalo > 0.0 ? wide * 5.0 + far * 0.004 : wide);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  gl_Position.z -= uEnds * 0.1 * gl_Position.w; // over a section, as on a drawing
  // A wire two pixels wide has no room for a highlight: it would break into
  // beads. Shade it as a whole, with the normal that carries the highlight.
  vThin = smoothstep(3.0, 1.4, aArc.y / (far * 0.0012));
  vec3 h = v + uKey;
  vGlint = normalize(h - aAxis * dot(h, aAxis) + 1e-5);
  vColor = aColor;
  vArc = aArc.x;
  vSh = texture(uShadow, (uToLight * vec4(position, 1.0)).xyz - vec3(0.0, 0.0, 0.0015));
}`;
const ROUND = /* glsl */ `
varying vec3 vP, vEye, vSide, vAxis, vGlint, vColor;
varying float vArc, vAcross, vSh, vThin;
vec3 round_(vec3 v) {
  vec3 front = normalize(v - vAxis * dot(v, vAxis) / dot(vAxis, vAxis) + 1e-5);
  float x = clamp(vAcross, -1.0, 1.0) * 0.96;
  return normalize(normalize(vSide) * x + front * sqrt(1.0 - x * x));
}`;

// In a physics run several events are there at once, each at its own moment: these two
// are set for each just before it is drawn. uTail is how far one is gone again, m.
const own = { uFront: { value: 1e9 }, uTail: { value: 0 } };

const WIRE = new ShaderMaterial({
  uniforms: { ...light, ...own, uHalo: { value: 0 } },
  vertexShader: WIRE_VERT,
  fragmentShader: /* glsl */ `
${METAL}
${ROUND}
uniform float uTail;
void main() {
  if (vArc > uFront || vArc < uTail) discard;
  vec3 v = normalize(vEye - vP);
  vec3 n = normalize(mix(round_(v), vGlint, vThin));
  vec3 c = metal(vP, n, v, vColor, mix(0.24, 0.45, vThin), vSh) * mix(1.0, 0.62, vThin);
  // The growing tip is still hot.
  c += vec3(1.0, 0.82, 0.60) * 1.6 * exp((vArc - uFront) * 3.5);
  gl_FragColor = vec4(expose(c + haze(vEye, vP)), 1.0);
}`,
  side: DoubleSide, // where a wire turns towards the eye the strip crosses over
});

// Where a tracker module hides a track, a faint line carries on: a gap would
// read as a broken track.
const HIDDEN = new ShaderMaterial({
  uniforms: { ...light, ...own, uHalo: { value: 0 } },
  vertexShader: WIRE_VERT,
  fragmentShader: /* glsl */ `
uniform float uFront, uTail, uPost;
${ROUND}
void main() {
  if (vArc > uFront || vArc < uTail) discard;
  gl_FragColor = vec4(vColor * (0.50 + 0.2 * mix(round_(normalize(vEye - vP)), vGlint, vThin).y), 0.24);
  #include <colorspace_fragment>
}`,
  transparent: true,
  depthWrite: false,
  depthFunc: GreaterDepth,
  side: DoubleSide,
});

// There is no pass over the finished picture in a headset to make bright things glow,
// so the wires bring their own.
const HALO = new ShaderMaterial({
  uniforms: { ...light, ...own, uHalo: { value: 1 } },
  vertexShader: WIRE_VERT,
  fragmentShader: /* glsl */ `
uniform float uFront, uTail;
varying float vArc, vAcross, vHalo;
varying vec3 vColor;
void main() {
  if (vArc > uFront || vArc < uTail) discard;
  float x = 1.0 - vAcross * vAcross;
  float hot = uFront > 1e8 ? 0.0 : exp((vArc - uFront) * 2.0);
  gl_FragColor = vec4((vColor * vec3(1.05, 1.0, 0.92) * 0.13 + vec3(0.30, 0.22, 0.14) * hot) * vHalo * x * x * x, 0.0);
}`,
  transparent: true,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: OneFactor,
  blendDst: OneFactor,
  side: DoubleSide,
});

const CUBE = new ShaderMaterial({
  uniforms: { ...light, ...own, uColor: { value: rgb(COLORS.hit) } },
  vertexShader: /* glsl */ `
attribute vec4 aHit; // centre, edge
uniform mat4 uToLight;
uniform highp sampler2DShadow uShadow;
uniform float uFront, uTail;
uniform highp float uEnds;
varying vec3 vP, vEye, vN, vQ;
varying float vSh, vHot;
${CAMERA_LOCAL}
void main() {
  float d = length(aHit.xyz);
  // Each hit settles in with a slight overshoot as the wave passes.
  float t = clamp((uFront - d) * 1.6, 0.0, 1.0);
  float grow = t * (1.0 + 0.9 * (1.0 - t) * t) * (1.0 - clamp((uTail - d) * 2.0, 0.0, 1.0));
  if (abs(aHit.z) > 2.31 && length(aHit.xy) < 4.1) grow *= 1.0 - uEnds; // goes with the end that it is in
  vQ = position * 2.0;
  vN = normal;
  float far = -(modelViewMatrix * vec4(aHit.xyz, 1.0)).z / length(modelMatrix[0].xyz);
  vP = aHit.xyz + position * max(aHit.w, far * 0.003) * grow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  gl_Position.z -= uEnds * 0.1 * gl_Position.w;
  vEye = cameraLocal();
  // Hits lie inside solid layers; take the light at the face of the section.
  vSh = max(0.35, texture(uShadow, (uToLight * vec4(aHit.xyz + vec3(0.56, 0.66, 0.5) * aHit.w, 1.0)).xyz));
  vHot = uFront > 1e8 ? 0.0 : exp(-1.6 * max(uFront - d, 0.0));
}`,
  fragmentShader: /* glsl */ `
${METAL}
uniform vec3 uColor;
varying vec3 vP, vEye, vN, vQ;
varying float vSh, vHot;
void main() {
  // Rounded edges without extra faces.
  vec3 q = vQ * vQ * vQ * vQ;
  vec3 n = normalize(mix(vN, sign(vQ) * q * abs(vQ), 0.75));
  vec3 c = metal(vP, n, normalize(vEye - vP), uColor, 0.20, vSh);
  c += vec3(1.0, 0.82, 0.60) * 1.8 * vHot;
  gl_FragColor = vec4(expose(c + haze(vEye, vP)), 1.0);
}`,
});

export class EventView extends Group {
  t = 1e9; // s since the beams met
  front = 1e9; // m, how far it has spread
  tail = 0; // and how far it is gone again

  constructor(event) {
    super();
    this.event = event;
    this.reach = 0;
    if (event.lines.length) {
      const wires = this.wires(event.lines);
      this.halo = new Mesh(wires.geometry, HALO);
      this.halo.visible = false;
      this.add(wires, new Mesh(wires.geometry, HIDDEN), this.halo);
    }
    if (event.hits.length) this.add(this.cubes(event.hits));
    for (const c of this.children) {
      c.frustumCulled = false;
      c.onBeforeRender = () => { own.uFront.value = this.front; own.uTail.value = this.tail; c.material.uniformsNeedUpdate = true; };
    }
  }

  wires(lines) {
    const n = lines.reduce((sum, l) => sum + l.pts.length, 0);
    const pos = new Float32Array(n * 6);
    const axis = new Float32Array(n * 6);
    const color = new Float32Array(n * 6);
    const arc = new Float32Array(n * 6);
    const index = [];
    let at = 0; // vertices so far
    for (const { pts, dirs, color: c, radius, start = 0 } of lines) {
      let s = start;
      for (let i = 0; i < pts.length; i++) {
        if (i) {
          s += pts[i].distanceTo(pts[i - 1]);
          index.push(at - 2, at - 1, at, at, at - 1, at + 1);
        }
        for (const edge of [-1, 1]) {
          pts[i].toArray(pos, at * 3);
          dirs[i].toArray(axis, at * 3);
          color.set(c, at * 3);
          arc.set([s, radius, edge], at * 3);
          at++;
        }
      }
      this.reach = Math.max(this.reach, s);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aAxis', new BufferAttribute(axis, 3));
    g.setAttribute('aColor', new BufferAttribute(color, 3));
    g.setAttribute('aArc', new BufferAttribute(arc, 3));
    g.setIndex(index);
    return new Mesh(g, WIRE);
  }

  cubes(hits) {
    const box = new BoxGeometry(1, 1, 1);
    const g = new InstancedBufferGeometry();
    g.setIndex(box.index);
    g.setAttribute('position', box.attributes.position);
    g.setAttribute('normal', box.attributes.normal);
    const a = new Float32Array(hits.length * 4);
    hits.forEach(({ p, e }, i) => {
      a.set([p.x, p.y, p.z, Math.max(0.012, CUBE_1GEV * Math.cbrt(e))], i * 4);
      this.reach = Math.max(this.reach, p.length());
    });
    g.setAttribute('aHit', new InstancedBufferAttribute(a, 4));
    g.instanceCount = hits.length;
    return new Mesh(g, CUBE);
  }

  /** From the start: with the beams on their way in, or from the collision itself.
   *  `wait`: how long until the collision, if longer than the beams take. */
  play(beams, wait = 0) {
    this.t = -Math.max(beams ? LEAD : 0, wait);
    this.tail = 0;
    light.uFront.value = this.front = front(this.t);
  }

  /** True when the beams meet. `last`: the light on the detector is that of this one. */
  update(dt, glow = false, last = true) {
    if (this.halo) this.halo.visible = glow;
    const before = this.t;
    this.t += dt;
    if (this.front < 1e8) {
      // Curling low-momentum tracks can be tens of metres long; do not wait.
      this.front = front(this.t);
      if (this.front > 9) this.front = 1e9;
    }
    if (last) light.uFront.value = this.front;
    return before < 0 && this.t >= 0;
  }

  dispose() { for (const c of this.children) c.geometry.dispose(); }
}
