// Labels as in a printed section drawing: one size of type, in one column over
// the dark end of the yoke, with a hairline to the part each one names. The two
// parts too small to see from outside are named beside the collision, and only
// once you are near it.
//
// The column stands at whichever end of the detector is farther away, so the
// text always runs out into the dark. Nothing in the scene can cut into a
// label: it is drawn over everything, or, when the detector itself is between
// it and the eye, not at all.
import { BufferGeometry, BufferAttribute, CanvasTexture, DoubleSide, Mesh, ShaderMaterial, LinearMipmapLinearFilter, Vector3 } from 'three';

// Metres. `at` is the point on the section face [r, z]; `row` the height of the text.
const COLUMN = -4.8;
const WHERE = {
  yoke: { at: [5.0, -3.9], row: 5.0 },
  hcal: { at: [3.72, -3.6], row: 3.72 },
  ecal: { at: [2.0, -2.0], row: 3.08 },
  solenoid: { at: [1.68, -1.8], row: 2.52 },
  outer: { at: [1.24, -1.5], row: 1.96 },
  inner: { at: [0.45, -1.2], row: 1.4 },
  nozzle: { at: [0.38, -3.7], row: 0.84 },
  vertex: { at: [0.085, -0.2], row: 0.3, near: true },
  beampipe: { at: [0.024, -0.36], row: 0.2, near: true },
};
const NEAR_COLUMN = -0.62;
const ROW = 64;
const FONT = 40;
const W = 512;

export class Labels extends Mesh {
  constructor(groups) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = 1024;
    const c = canvas.getContext('2d');
    c.font = `400 ${FONT}px Inter, sans-serif`;
    c.letterSpacing = '0.6px';
    c.textBaseline = 'middle';
    c.fillStyle = '#f7f1e9';
    c.shadowColor = 'rgba(0, 0, 0, 0.75)'; // felt more than seen; for bright rooms
    c.shadowBlur = 7;
    const data = { aAt: [], aEnd: [], aCorner: [], aLook: [], aText: [] };
    const index = [];
    // One quad. Text: corner in ems from the end of its leader. Line: corner.x
    // runs along it, corner.y across. Dot: corner around the point.
    const quad = (at, end, part, kind, near, corners, uvs, onFace = 0) => {
      const v = data.aAt.length / 2;
      corners.forEach((k, i) => {
        data.aAt.push(...at);
        data.aEnd.push(...end);
        data.aCorner.push(...k, ...uvs[i]);
        data.aLook.push(part, kind, near ? 1 : 0);
        data.aText.push(corners[1][0], onFace); // width of the text; does it start on the part?
      });
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    };
    const box = (x0, x1, y) => [[x0, -y], [x1, -y], [x1, y], [x0, y]];
    groups.forEach(({ id, label }, i) => {
      const { at, row, near } = WHERE[id];
      const y = ROW * i + ROW / 2;
      c.fillText(label, 8, y);
      const w = Math.min(W, c.measureText(label).width + 16);
      const column = near ? NEAR_COLUMN : COLUMN;
      const end = [row, column];
      const elbow = [row, column + (near ? 0.06 : 0.35)];
      const [v0, v1] = [1 - (y + ROW / 2) / canvas.height, 1 - (y - ROW / 2) / canvas.height];
      quad(end, end, i, 0, near, box(0, w / FONT, ROW / FONT / 2), [[0, v0], [w / W, v0], [w / W, v1], [0, v1]]);
      quad(at, elbow, i, 1, near, box(0, 1, 1), Array(4).fill([0, 0]), 1);
      quad(elbow, end, i, 1, near, box(0, 1, 1), Array(4).fill([0, 0]));
      quad(at, at, i, 2, near, box(-1, 1, 1), Array(4).fill([0, 0]), 1);
    });
    // The widest text of the far column and of the near one, ems.
    const WIDEST = [false, true].map((n) => Math.max(...groups.map(({ id, label }) => (!!WHERE[id].near === n ? c.measureText(label).width / FONT : 0))).toFixed(2));
    const tex = new CanvasTexture(canvas);
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = 4;
    const g = new BufferGeometry();
    for (const [name, size] of [['aAt', 2], ['aEnd', 2], ['aCorner', 4], ['aLook', 3], ['aText', 2]]) g.setAttribute(name, new BufferAttribute(new Float32Array(data[name]), size));
    g.setIndex(index);
    const uniforms = { map: { value: tex }, uPhi: { value: Math.PI / 2 }, uShow: { value: null }, uInk: { value: 1 }, uFlat: { value: 1 }, uLeast: { value: 0 }, uEnd: { value: 1 }, uAxis: { value: 0 }, uFade: { value: 1 }, uEye: { value: new Vector3(10, 5, 10) } };
    super(g, new ShaderMaterial({
      uniforms,
      transparent: true,
      side: DoubleSide, // a leader has no front
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
attribute vec2 aAt, aEnd, aText;
attribute vec4 aCorner; // corner, uv
attribute vec3 aLook; // part, kind (0 text, 1 line, 2 dot), near
uniform float uPhi, uFlat;
uniform float uLeast; // the size of 11 px on the page, for each metre of distance
uniform float uEnd, uFade; // 1 when the column is at the -z end, -1 at the other
uniform float uAxis; // 1 in a view along the beam: a column beside the rings, inside out
uniform vec3 uEye; // between the eyes, in the detector's coordinates, so both eyes agree
uniform float uShow[${groups.length}];
varying vec2 vUv, vQ;
varying float vKind, vAlpha;
// Just off the section face.
vec3 face(vec2 rz, float phi) { return vec3(rz.x * cos(phi), rz.x * sin(phi), rz.y * uEnd) + vec3(sin(uPhi), -cos(uPhi), 0.0) * 0.05; }
void main() {
  vUv = aCorner.zw;
  vQ = aCorner.xy;
  vKind = aLook.y;
  float scale = length(modelMatrix[0].xyz);
  // One distance for a whole column: every label in it is the same size.
  bool close = aLook.z > 0.5;
  vec2 centre = close ? vec2(0.25, ${NEAR_COLUMN.toFixed(2)}) : vec2(2.9, ${COLUMN.toFixed(1)});
  vec3 middle = (modelMatrix * (uAxis > 0.5 ? vec4(6.35, 0.0, 0.0, 1.0) : vec4(0.05, centre.x, centre.y * uEnd, 1.0))).xyz;
  vec3 to = cameraPosition - middle;
  float far = length(to) / scale;
  float whole = length(cameraPosition - modelMatrix[3].xyz) / scale;
  vAlpha = aLook.z > 0.5 ? smoothstep(5.5, 4.0, whole) * (1.0 - uAxis) : smoothstep(4.0, 5.5, whole);
  // Seen from in front of the section face, ...
  vAlpha *= uFade * max(uAxis, smoothstep(0.0, 0.5, dot(uEye.xy, vec2(sin(uPhi), -cos(uPhi)))));
  // ... and from below only past the rim of the lower half.
  float rise = max(aEnd.x, 0.05);
  if (uEye.y < 0.0 && uAxis < 0.5) vAlpha *= smoothstep(5.6, 6.2, uEye.x * rise / (rise - uEye.y));
  int part = int(aLook.x + 0.5);
  if (part == ${groups.findIndex((g) => g.id === 'nozzle')}) vAlpha *= 1.0 - uAxis; // not there in that view
  if (uShow[part] < 0.5 || vAlpha <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 right = normalize(vec3(to.z, 0.0, -to.x) + vec3(1e-5, 0.0, 0.0));
  vec3 up = normalize(cross(normalize(to), right));
  // On a screen, type runs level; in a headset it stands up and faces you.
  if (uFlat > 0.5) {
    right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  }
  float em = min((uFlat > 0.5 ? 0.0135 : 0.018) * far, aLook.z > 0.5 ? 0.08 : 0.40);
  if (uFlat > 0.5) em = max(em, uLeast * far);
  float apart = max(1.0, 1.25 * em / (close ? 0.1 : 0.56)); // larger type needs its rows further apart
  float hair = 0.0007 * far;
  // Which way the text runs: away from the detector, to whichever side that is.
  vec3 along = mat3(modelMatrix) * (uAxis > 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, -uEnd));
  float side = dot(right, along) < 0.0 ? -1.0 : 1.0;
  if (uFlat > 0.5) {
    // On a narrow screen a column whose text would run off the edge moves in,
    // and goes once its place is off the screen altogether.
    float wide = ((close ? ${WIDEST[1]} : ${WIDEST[0]}) + 0.6) * em * scale;
    vec4 s = projectionMatrix * viewMatrix * vec4(middle, 1.0);
    vec4 e = projectionMatrix * viewMatrix * vec4(middle + right * side * wide, 1.0);
    middle -= right * side * max(side * e.x - 0.97 * e.w, 0.0) / projectionMatrix[0][0];
    vAlpha *= 1.0 - smoothstep(1.0, 1.15, side * s.x / s.w);
    // Spread apart it would run off the top of a small view, so it moves down by as much.
    if (!close && uAxis < 0.5) {
      float tall = ${(WHERE.yoke.row - 2.9).toFixed(1)} * scale;
      vec4 t = projectionMatrix * viewMatrix * vec4(middle + up * tall * apart, 1.0);
      middle -= up * clamp((t.y - 0.9 * t.w) / projectionMatrix[1][1], 0.0, (apart - 1.0) * tall);
    }
  }
  // The rows of a column are stacked upright as you see it, so they keep their
  // distance from any side and at any cutaway.
  #define ROW(rz) (middle + up * (uAxis > 0.5 ? 2.05 - rz.x : rz.x - centre.x) * apart * scale - along * (rz.y - centre.y))
  // Along the beam the points are on a ray through the quarter that is never cut away.
  vec3 on = uAxis > 0.5 ? vec3(0.82 * aAt.x, -0.57 * aAt.x, 0.0) : face(aAt, uPhi);
  vec3 a = aText.y > 0.5 ? (modelMatrix * vec4(on, 1.0)).xyz : ROW(aAt);
  vec3 b = ROW(aEnd);
  vec3 p = a;
  if (vKind < 0.5) {
    p += (right * (side > 0.0 ? 0.35 + aCorner.x : -0.35 - (aText.x - aCorner.x)) + up * aCorner.y) * em * scale;
  } else if (vKind < 1.5) {
    vec3 dir = b - a;
    p += dir * aCorner.x + normalize(cross(dir, cameraPosition - a)) * aCorner.y * hair * scale;
  } else {
    p += (right * aCorner.x + up * aCorner.y) * 0.0028 * far * scale;
  }
  // Nudged towards the eye, so nothing sinks into the face it is drawn on.
  p += normalize(cameraPosition - p) * min(0.35 * scale, 0.2 * length(cameraPosition - p));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D map;
varying vec2 vUv, vQ;
varying float vKind, vAlpha;
uniform float uInk; // 0 in a picture, whose colours are not converted for the screen
void main() {
  vec4 t = vec4(0.97, 0.945, 0.91, 0.62);
  if (vKind < 0.5) t = texture2D(map, vUv);
  else if (vKind > 1.5) { float r = length(vQ); t.a = 0.95 * (1.0 - smoothstep(0.75, 1.0, r)); }
  t.a *= vAlpha;
  if (t.a < 0.02) discard;
  gl_FragColor = vec4(pow(t.rgb, vec3(1.0 + 1.2 * uInk)), t.a);
  #include <colorspace_fragment>
}`,
    }));
    this.frustumCulled = false;
    this.renderOrder = 1;
    this.uniforms = uniforms;
  }

  wait = false; // true keeps the labels away until there is something to point at

  setCut(deg) { this.uniforms.uPhi.value = (deg / 180) * Math.PI; }

  axis = 0; // 1 for a view along the beam

  /** `eye` in the detector's coordinates. Changes ends out of sight, and not at every small move. */
  update(eye, dt) {
    const { uEye, uEnd, uFade, uAxis } = this.uniforms;
    uEye.value.copy(eye);
    const other = this.axis !== uAxis.value;
    const turn = other || (!this.axis && eye.z * uEnd.value < -1);
    const out = turn || this.wait;
    if (turn && uFade.value <= 0) { if (other) uAxis.value = this.axis; else uEnd.value *= -1; }
    else uFade.value = Math.min(1, Math.max(0, uFade.value + (out ? -dt : dt) * 5));
  }
}
