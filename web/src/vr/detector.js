// The detector: one buffer, one shader, one draw call.
import {
  BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, BufferAttribute,
  Mesh, ShaderMaterial, Vector2,
} from 'three';

/** Fetch and unpack the mesh written by scripts/build-vr-model.mjs. */
export async function loadDetector(base, onProgress = () => {}) {
  const info = await fetch(`${base}vr/detector.json`).then(ok).then((r) => r.json());
  // The version keeps any cache from pairing files of two deployments.
  const res = await fetch(`${base}vr/detector.bin?v=${info.version}`).then(ok);
  const total = Number(res.headers.get('content-length')) || 1e6;
  let got = 0;
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, c) {
      got += chunk.byteLength;
      onProgress(Math.min(1, got / total));
      c.enqueue(chunk);
    },
  }));
  const data = await new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const vbytes = info.vertices * info.stride;
  if (data.byteLength !== vbytes + info.indices * 4) throw new Error('detector.bin does not match detector.json');
  return { info, data };
}

function ok(res) {
  if (!res.ok) throw new Error(`${res.url.split('/').pop()}: HTTP ${res.status}`);
  return res;
}

export class Detector extends Mesh {
  constructor({ info, data }) {
    const vbytes = info.vertices * info.stride;
    const g = new BufferGeometry();
    // One interleaved buffer seen through three typed views would upload three
    // times; three.js needs a single array per buffer, so split by type.
    const i16 = new Int16Array(data, 0, vbytes / 2);
    const u8 = new Uint8Array(data, 0, vbytes);
    const n = info.vertices;
    const place = new Int16Array(n * 4); // x y z, layer coordinate
    const look = new Uint8Array(n * 12); // normal, colour + line, part + sector + neighbour
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 4; c++) place[i * 4 + c] = i16[i * 12 + c];
      for (let c = 0; c < 12; c++) look[i * 12 + c] = u8[i * 24 + 8 + c];
    }
    g.setAttribute('aPlace', new BufferAttribute(place, 4, true));
    const lookBuf = new InterleavedBuffer(look, 12);
    g.setAttribute('aNormal', new InterleavedBufferAttribute(lookBuf, 3, 0, false));
    g.setAttribute('aColor', new InterleavedBufferAttribute(lookBuf, 4, 4, true));
    g.setAttribute('aPart', new InterleavedBufferAttribute(lookBuf, 3, 8, false));
    g.setIndex(new BufferAttribute(new Uint32Array(data, vbytes, info.indices), 1));

    const uniforms = {
      uExtent: { value: info.extent },
      uUMax: { value: info.uMax },
      uCut: { value: new Vector2(0, 6) }, // first removed sector, how many
      uShow: { value: new Float32Array(info.groups.length).fill(1) },
    };
    super(g, new ShaderMaterial({ uniforms, vertexShader: VERT(info), fragmentShader: FRAG }));
    this.info = info;
    this.uniforms = uniforms;
    this.frustumCulled = false; // it is always in view; skip the bounds work
  }

  /** Remove `deg` degrees of azimuth starting at phi = 0 (multiples of 15). */
  setCut(deg) {
    this.uniforms.uCut.value.set(0, Math.round((deg / 360) * this.info.sectors));
  }

  setVisible(i, on) {
    this.uniforms.uShow.value[i] = on ? 1 : 0;
  }
}

const VERT = ({ sectors, groups }) => /* glsl */ `
attribute vec4 aPlace; // position as a fraction of uExtent, layer coordinate
attribute vec3 aNormal;
attribute vec4 aColor; // rgb, line width as a fraction of one layer
attribute vec3 aPart;  // part, sector, neighbour sector of a section face (or 255)
uniform float uExtent, uUMax;
uniform vec2 uCut;
uniform float uShow[${groups.length}];
varying vec3 vColor;
varying float vLine;
varying float vU;

bool kept(float s) { return mod(s - uCut.x + ${sectors}.0, ${sectors}.0) >= uCut.y; }

void main() {
  // A section face shows only where its own side is kept and the other is cut.
  bool on = uShow[int(aPart.x + 0.5)] > 0.5 && kept(aPart.y)
         && (aPart.z > 254.0 || !kept(aPart.z));
  if (!on) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // whole triangle collapses

  vec4 mv = modelViewMatrix * vec4(aPlace.xyz * uExtent, 1.0);
  gl_Position = projectionMatrix * mv;

  // Signed bytes arrive as 0..255.
  vec3 n0 = aNormal - 256.0 * step(127.5, aNormal);
  vec3 n = normalize(mat3(modelMatrix) * n0);
  vec3 eye = normalize((vec4(normalize(-mv.xyz), 0.0) * viewMatrix).xyz);
  float sky = 0.5 + 0.5 * n.y;
  float key = max(dot(n, vec3(0.557, 0.743, 0.371)), 0.0);
  float head = max(dot(n, eye), 0.0);
  float shade = 0.16 + 0.24 * sky + 0.34 * key + 0.30 * head;
  vColor = pow(aColor.rgb, vec3(2.2)) * shade;
  vLine = aColor.a;
  // The layer coordinate shares the signed position buffer.
  float u = floor(aPlace.w * 32767.0 + 0.5);
  vU = (u < 0.0 ? u + 65536.0 : u) / 65535.0 * uUMax;
}`;

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vLine;
varying float vU;
void main() {
  // Share of this pixel covered by layer lines, integrated exactly over its
  // footprint, so 5 mm layers fade to their mean tone instead of shimmering.
  float w = max(fwidth(vU), 1e-4);
  vec2 e = vU + vec2(-0.5, 0.5) * w;
  vec2 f = floor(e) * vLine + min(fract(e), vLine);
  float line = clamp((f.y - f.x) / w, 0.0, 1.0);
  // A box filter still beats against the pixel grid near one line per pixel.
  line = mix(line, vLine, smoothstep(0.25, 0.7, w));
  gl_FragColor = vec4(vColor * (1.0 - 0.55 * line), 1.0);
  #include <colorspace_fragment>
}`;
