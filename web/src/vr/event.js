// A collision event: tracks and neutral particles as thin tubes, calorimeter
// hits as cubes whose volume is proportional to energy. Three draw calls.
import {
  BufferGeometry, BufferAttribute, InstancedBufferGeometry, InstancedBufferAttribute,
  BoxGeometry, Mesh, ShaderMaterial, Group, Vector3, GreaterDepth,
} from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';

// Metals, not markers: rose gold, platinum, silver, champagne.
export const COLORS = { positive: '#ecbfa3', negative: '#abc3e0', neutral: '#c9c7c1', hit: '#edd2a4' };
const SPEED = 6; // m/s of the front that draws the event outward from the collision
const LEAD = 0.6; // s that the beams take to arrive, from 9 m away
// Time itself slows down towards the collision, so all that moves stays in step.
const front = (t) => (t < 0 ? SPEED * t - 15 * t * t : SPEED * t);
const SIDES = 6;
const CUBE_1GEV = 0.055; // edge of a 1 GeV hit, m

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const isPoint = (p) => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(Number.isFinite);

/** Check a file written by ColliderVis/Tools/edm4hep_to_json.py; mm → m. */
export function parseEvent(json) {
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
    lines.push({ pts: thin(pts), color: rgb(c), radius: 0.003 });
  }
  for (const p of list('mc_particles')) {
    // Charged truth particles already appear as tracks.
    if (p?.charge || !isPoint(p?.vertex) || !isPoint(p?.end_vertex)) continue;
    const pts = [m(p.vertex), m(p.end_vertex)];
    if (pts[0].distanceTo(pts[1]) > 1e-4) lines.push({ pts, color: rgb(COLORS.neutral), radius: 0.0018 });
  }
  const hits = list('calo_hits')
    .filter((h) => isPoint(h?.position) && h.energy_gev > 0)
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

/** Drop points until the line would bend more than ~6° or move 0.5 mm. */
function thin(pts) {
  const out = [pts[0]];
  const a = new Vector3();
  const b = new Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    a.subVectors(pts[i], out.at(-1));
    b.subVectors(pts[i + 1], pts[i]);
    if (a.lengthSq() < 1e-10) continue;
    if (a.angleTo(b) > 0.1 || a.length() > 0.25) out.push(pts[i]);
  }
  out.push(pts.at(-1));
  return out;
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
  vec3 lit = skin * (KEY_C * max(dot(m, KEY), 0.0) + FILL_C * 0.6 + SKY + 0.10);
  return mix(lit, room, gap);
}
vec3 metal(vec3 p, vec3 n, vec3 v, vec3 tint, float rough, float sh) {
  float nv = max(dot(n, v), 0.0);
  vec3 f = tint + (1.0 - tint) * pow(1.0 - nv, 5.0);
  vec3 c = f * around(p, reflect(-v, n), rough, sh) * mix(0.55, 1.0, sh);
  // A satin base, so a mirror facing the dark still reads as an object.
  c += tint * (KEY_C * sh * max(dot(n, KEY), 0.0) * 0.26 + (FILL_C * (0.6 + 0.4 * n.y) + SKY) * 0.35);
  return c;
}`;

const TUBE_VERT = /* glsl */ `
attribute vec3 aSide;
attribute vec3 aAxis;
attribute vec3 aColor;
attribute vec2 aArc; // path length from the collision, radius
uniform mat4 uToLight;
uniform highp sampler2DShadow uShadow;
varying vec3 vP, vEye, vN, vColor;
varying float vArc, vSh, vThin;
${CAMERA_LOCAL}
const vec3 LAMP = vec3(0.56036, 0.66042, 0.50032);
void main() {
  // Radii are in metres of detector but never thinner than ~2 px on a headset,
  // so tracks stay crisp from across the hall and at table scale.
  float far = -(modelViewMatrix * vec4(position, 1.0)).z / length(modelMatrix[0].xyz);
  // Fine as a hair at the collision, where they crowd, and full by 1.4 m out.
  float taper = mix(0.28, 1.0, min(length(position) / 1.4, 1.0));
  vP = position + aSide * max(aArc.y, far * 0.0012) * taper;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  vEye = cameraLocal();
  // A wire two pixels wide has no room for a highlight: it would break into
  // beads. Shade it as a whole, with the normal that carries the highlight.
  vThin = smoothstep(3.0, 1.4, aArc.y / (far * 0.0012));
  vec3 h = normalize(vEye - position) + LAMP;
  h = normalize(h - aAxis * dot(h, aAxis) + 1e-5);
  vN = mix(aSide, h, vThin);
  vColor = aColor;
  vArc = aArc.x;
  vSh = texture(uShadow, (uToLight * vec4(position, 1.0)).xyz - vec3(0.0, 0.0, 0.0015));
}`;

const TUBE = new ShaderMaterial({
  uniforms: light,
  vertexShader: TUBE_VERT,
  fragmentShader: /* glsl */ `
${METAL}
varying vec3 vP, vEye, vN, vColor;
varying float vArc, vSh, vThin;
void main() {
  if (vArc > uFront) discard;
  vec3 v = normalize(vEye - vP);
  vec3 c = metal(vP, normalize(vN), v, vColor, mix(0.24, 0.45, vThin), vSh) * mix(1.0, 0.62, vThin);
  // The growing tip is still hot.
  c += vec3(1.0, 0.82, 0.60) * 1.6 * exp((vArc - uFront) * 3.5);
  gl_FragColor = vec4(expose(c + haze(vEye, vP)), 1.0);
}`,
});

// Where a tracker module hides a track, a faint line carries on: a gap would
// read as a broken track.
const HIDDEN = new ShaderMaterial({
  uniforms: light,
  vertexShader: TUBE_VERT,
  fragmentShader: /* glsl */ `
uniform float uFront, uPost;
varying vec3 vN, vColor;
varying float vArc;
void main() {
  if (vArc > uFront) discard;
  gl_FragColor = vec4(vColor * (0.50 + 0.2 * vN.y), 0.24);
  #include <colorspace_fragment>
}`,
  transparent: true,
  depthWrite: false,
  depthFunc: GreaterDepth,
});

const CUBE = new ShaderMaterial({
  uniforms: { ...light, uColor: { value: rgb(COLORS.hit) } },
  vertexShader: /* glsl */ `
attribute vec4 aHit; // centre, edge
uniform mat4 uToLight;
uniform highp sampler2DShadow uShadow;
uniform float uFront;
varying vec3 vP, vEye, vN, vQ;
varying float vSh, vHot;
${CAMERA_LOCAL}
void main() {
  float d = length(aHit.xyz);
  // Each hit settles in with a slight overshoot as the wave passes.
  float t = clamp((uFront - d) * 1.6, 0.0, 1.0);
  float grow = t * (1.0 + 0.9 * (1.0 - t) * t);
  vQ = position * 2.0;
  vN = normal;
  float far = -(modelViewMatrix * vec4(aHit.xyz, 1.0)).z / length(modelMatrix[0].xyz);
  vP = aHit.xyz + position * max(aHit.w, far * 0.003) * grow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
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

  constructor(event) {
    super();
    this.event = event;
    this.reach = 0;
    if (event.lines.length) {
      const tubes = this.tubes(event.lines);
      this.add(tubes, new Mesh(tubes.geometry, HIDDEN));
    }
    if (event.hits.length) this.add(this.cubes(event.hits));
    for (const c of this.children) c.frustumCulled = false;
  }

  tubes(lines) {
    const pos = [];
    const side = [];
    const axis = [];
    const color = [];
    const arc = [];
    const index = [];
    const t = new Vector3();
    const prev = new Vector3();
    const nrm = new Vector3();
    const bin = new Vector3();
    const v = new Vector3();
    for (const { pts, color: c, radius } of lines) {
      const first = pos.length / 3;
      let s = 0;
      for (let i = 0; i < pts.length; i++) {
        t.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
        if (i === 0) nrm.set(Math.abs(t.y) < 0.9 ? 0 : 1, Math.abs(t.y) < 0.9 ? 1 : 0, 0);
        else { s += pts[i].distanceTo(pts[i - 1]); }
        // Carry the frame along by projecting it off the new tangent.
        nrm.addScaledVector(t, -nrm.dot(t));
        if (nrm.lengthSq() < 1e-8) nrm.crossVectors(t, prev);
        nrm.normalize();
        bin.crossVectors(t, nrm);
        for (let k = 0; k < SIDES; k++) {
          const a = (k / SIDES) * Math.PI * 2;
          v.copy(nrm).multiplyScalar(Math.cos(a)).addScaledVector(bin, Math.sin(a));
          pos.push(pts[i].x, pts[i].y, pts[i].z);
          side.push(v.x, v.y, v.z);
          axis.push(t.x, t.y, t.z);
          color.push(c[0], c[1], c[2]);
          arc.push(s, radius);
        }
        prev.copy(t);
        if (i) {
          const q = first + i * SIDES;
          for (let k = 0; k < SIDES; k++) {
            const k1 = (k + 1) % SIDES;
            index.push(q - SIDES + k, q - SIDES + k1, q + k, q + k, q - SIDES + k1, q + k1);
          }
        }
      }
      this.reach = Math.max(this.reach, s);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 3));
    g.setAttribute('aAxis', new BufferAttribute(new Float32Array(axis), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(color), 3));
    g.setAttribute('aArc', new BufferAttribute(new Float32Array(arc), 2));
    g.setIndex(index);
    return new Mesh(g, TUBE);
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

  /** From the start: with the beams on their way in, or from the collision itself. */
  play(beams) {
    this.t = beams ? -LEAD : 0;
    light.uFront.value = front(this.t);
  }

  /** True when the beams meet. */
  update(dt) {
    const before = this.t;
    this.t += dt;
    if (light.uFront.value > 1e8) return false;
    light.uFront.value = front(this.t);
    // Curling low-momentum tracks can be tens of metres long; do not wait.
    if (light.uFront.value > 9) light.uFront.value = 1e9;
    return before < 0 && this.t >= 0;
  }

  dispose() { for (const c of this.children) c.geometry.dispose(); }
}
