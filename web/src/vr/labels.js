// Direct labels on the section face: each name sits on the part it names, sized
// to that part, so the small inner systems become readable as you walk in.
import { BufferGeometry, BufferAttribute, CanvasTexture, Mesh, ShaderMaterial, LinearMipmapLinearFilter } from 'three';

// Radius, z and text height in metres. Neighbours are staggered along z, so
// they stay apart from every angle.
const WHERE = {
  beampipe: [0.024, 0.05, 0.007],
  vertex: [0.085, 0, 0.012],
  inner: [0.42, 0, 0.08],
  outer: [1.2, 1.1, 0.18],
  solenoid: [1.68, 0, 0.2],
  ecal: [1.99, -1.1, 0.2],
  hcal: [3.2, 0, 0.32],
  yoke: [4.93, 0, 0.36],
  nozzle: [0.27, 3.6, 0.18],
  lattice: [0.75, -11.2, 0.3], // not part of the detector: shown with the machine
};
const ROW = 64;
const W = 512;

export class Labels extends Mesh {
  constructor(groups) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = 1024;
    const c = canvas.getContext('2d');
    c.font = '500 44px Inter, sans-serif';
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.lineJoin = 'round';
    const pos = [];
    const corner = [];
    const uv = [];
    const part = [];
    const index = [];
    [...groups, { id: 'lattice', label: 'Final-focus magnets' }].forEach(({ id, label }, i) => {
      const y = ROW * i + ROW / 2;
      c.strokeStyle = 'rgba(10,7,5,0.55)';
      c.lineWidth = 6;
      c.strokeText(label, W / 2, y);
      c.fillStyle = '#f7eee3';
      c.fillText(label, W / 2, y);
      const w = Math.min(W, c.measureText(label).width + 16);
      const [r, z, h] = WHERE[id];
      const half = [(w / ROW) * h * 0.7, h * 0.7];
      const v = pos.length / 3;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        pos.push(r, z, 0);
        corner.push(sx * half[0], sy * half[1]);
        uv.push(0.5 + (sx * w) / 2 / W, 1 - (y - (sy * ROW) / 2) / canvas.height);
        part.push(i);
      }
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    });
    const tex = new CanvasTexture(canvas);
    tex.minFilter = LinearMipmapLinearFilter;
    tex.anisotropy = 4;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aCorner', new BufferAttribute(new Float32Array(corner), 2));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    g.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1));
    g.setIndex(index);
    const uniforms = { map: { value: tex }, uPhi: { value: Math.PI / 2 }, uShow: { value: null }, uDepth: { value: null }, uBehind: { value: 0 }, uLattice: { value: 1 } };
    super(g, new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
attribute vec2 aCorner;
attribute float aPart;
uniform float uPhi, uLattice;
uniform float uShow[${groups.length}];
varying vec2 vUv;
void main() {
  vUv = uv;
  int part = int(aPart + 0.5);
  if ((part < ${groups.length} ? uShow[min(part, ${groups.length - 1})] : uLattice) < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // Float just off the face at phi = uPhi, turned to the viewer, upright.
  vec3 p = vec3(position.x * cos(uPhi), position.x * sin(uPhi), position.y);
  p += vec3(sin(uPhi), -cos(uPhi), 0.0) * abs(aCorner.y) * 2.0;
  float scale = length(modelMatrix[0].xyz);
  vec4 world = modelMatrix * vec4(p, 1.0);
  vec3 to = cameraPosition - world.xyz;
  vec3 right = normalize(vec3(to.z, 0.0, -to.x) + vec3(1e-5, 0.0, 0.0));
  vec3 up = normalize(cross(normalize(to), right));
  world.xyz += (right * aCorner.x + up * aCorner.y) * scale;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D map;
uniform highp sampler2D uDepth; // the scene's depth, when a lens pass has flattened it
uniform float uBehind;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(map, vUv);
  if (t.a < 0.02) discard;
  if (uBehind > 0.5 && texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).x < gl_FragCoord.z) discard;
  gl_FragColor = vec4(pow(t.rgb, vec3(2.2)), t.a);
  #include <colorspace_fragment>
}`,
    }));
    this.frustumCulled = false;
    this.renderOrder = 1;
    this.uniforms = uniforms;
  }

  setCut(deg) { this.uniforms.uPhi.value = (deg / 180) * Math.PI; }
}
