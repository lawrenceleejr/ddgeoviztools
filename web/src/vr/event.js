// A collision event: tracks and neutral particles as thin tubes, calorimeter
// hits as cubes whose volume is proportional to energy. Three draw calls.
import {
  BufferGeometry, BufferAttribute, InstancedBufferGeometry, InstancedBufferAttribute,
  BoxGeometry, Mesh, ShaderMaterial, Group, Vector3, GreaterDepth,
} from 'three';

export const COLORS = { positive: '#ff8a3c', negative: '#4db4ff', neutral: '#a9adb5', hit: '#ffd45e' };
const SPEED = 6; // m/s of the front that draws the event outward from the collision
const SIDES = 5;
const CUBE_1GEV = 0.055; // edge of a 1 GeV hit, m

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const isPoint = (p) => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(Number.isFinite);

/** Check a file written by ColliderVis/Tools/edm4hep_to_json.py; mm → m. */
export function parseEvent(json) {
  if (!json || typeof json !== 'object' || !['tracks', 'calo_hits', 'mc_particles'].some((k) => Array.isArray(json[k]))) {
    throw new Error('Not an event file: expected tracks, calo_hits or mc_particles.');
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
    lines.push({ pts: thin(pts), color: rgb(c), radius: 0.0015 });
  }
  for (const p of list('mc_particles')) {
    // Charged truth particles already appear as tracks.
    if (p?.charge || !isPoint(p?.vertex) || !isPoint(p?.end_vertex)) continue;
    const pts = [m(p.vertex), m(p.end_vertex)];
    if (pts[0].distanceTo(pts[1]) > 1e-4) lines.push({ pts, color: rgb(COLORS.neutral), radius: 0.001 });
  }
  const hits = list('calo_hits')
    .filter((h) => isPoint(h?.position) && h.energy_gev > 0)
    .map((h) => ({ p: m(h.position), e: h.energy_gev }));
  return {
    number: json.event_number ?? 0,
    run: json.run_number ?? 0,
    tracks,
    hits,
    lines,
    energy: hits.reduce((s, h) => s + h.e, 0),
  };
}

/** Drop points until the line would bend more than ~3° or move 0.5 mm. */
function thin(pts) {
  const out = [pts[0]];
  const a = new Vector3();
  const b = new Vector3();
  for (let i = 1; i < pts.length - 1; i++) {
    a.subVectors(pts[i], out.at(-1));
    b.subVectors(pts[i + 1], pts[i]);
    if (a.lengthSq() < 1e-10) continue;
    if (a.angleTo(b) > 0.05 || a.length() > 0.25) out.push(pts[i]);
  }
  out.push(pts.at(-1));
  return out;
}

const uniforms = { uFront: { value: 1e9 } };

// Radii are in metres of detector but never thinner than ~2 px on a headset,
// so tracks stay crisp from across the hall and at table scale.
const TUBE = new ShaderMaterial({
  uniforms,
  vertexShader: /* glsl */ `
attribute vec3 aSide;
attribute vec3 aColor;
attribute vec2 aArc; // path length from the collision, radius
varying vec3 vColor;
varying float vArc;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelViewMatrix) * aSide);
  float scale = length(modelMatrix[0].xyz);
  mv.xyz += n * max(aArc.y * scale, -mv.z * 0.0011);
  gl_Position = projectionMatrix * mv;
  vColor = aColor * (0.6 + 0.4 * max(n.z, 0.0));
  vArc = aArc.x;
}`,
  fragmentShader: /* glsl */ `
uniform float uFront;
varying vec3 vColor;
varying float vArc;
void main() {
  if (vArc > uFront) discard;
  gl_FragColor = vec4(vColor, 1.0);
  #include <colorspace_fragment>
}`,
});

// Where a tracker module hides a track, a faint line carries on: a gap would
// read as a broken track.
const HIDDEN = new ShaderMaterial({
  uniforms,
  vertexShader: TUBE.vertexShader,
  fragmentShader: TUBE.fragmentShader.replace('vec4(vColor, 1.0)', 'vec4(vColor, 0.3)'),
  transparent: true,
  depthWrite: false,
  depthFunc: GreaterDepth,
});

const CUBE = new ShaderMaterial({
  uniforms: { ...uniforms, uColor: { value: rgb(COLORS.hit) } },
  vertexShader: /* glsl */ `
attribute vec4 aHit; // centre, edge
uniform float uFront;
uniform vec3 uColor;
varying vec3 vColor;
void main() {
  float on = step(length(aHit.xyz), uFront);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(aHit.xyz + position * aHit.w * on, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vColor = uColor * (0.62 + 0.2 * n.y + 0.18 * abs(n.x));
}`,
  fragmentShader: /* glsl */ `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
  #include <colorspace_fragment>
}`,
});

export class EventView extends Group {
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

  /** Restart the outward propagation from the collision point. */
  play() { uniforms.uFront.value = 0; }

  update(dt) {
    if (uniforms.uFront.value < 1e8) {
      // Curling low-momentum tracks can be tens of metres long; do not wait.
      uniforms.uFront.value += dt * SPEED;
      if (uniforms.uFront.value > Math.min(this.reach, 9)) uniforms.uFront.value = 1e9;
    }
  }

  dispose() { for (const c of this.children) c.geometry.dispose(); }
}
