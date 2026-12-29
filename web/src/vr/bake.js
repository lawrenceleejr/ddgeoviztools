// Light that a headset cannot work out in every frame and does not have to: how much
// of the room each place in the detector can see, and the light that the surfaces
// under the key light throw back. Both are gathered into a grid, one direction a
// frame, when the detector has changed. After that they cost four reads of a texture.
import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, CustomBlending, DepthTexture, DoubleSide, HalfFloatType, LessEqualCompare,
  LinearFilter, Mesh, NearestFilter, OneFactor, OrthographicCamera, Matrix4, Scene, ShaderMaterial, UnsignedIntType, Vector3, WebGLRenderTarget,
} from 'three';
import { GRID, KEY_CAMERA, SHADOW_HALF, light } from './light.js';

const DIRECTIONS = 48;
const POINTS = 8; // lit points a frame
const { n, tiles, half } = GRID;

const flat = (size, filter) => new WebGLRenderTarget(size, size, { type: HalfFloatType, minFilter: filter, magFilter: filter, generateMipmaps: false });

export class Bake {
  on = false;
  i = 0; // directions done

  constructor(detector) {
    this.grid = new WebGLRenderTarget(2 * n * tiles, n * tiles, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false });
    light.uGrid.value = this.grid.texture;

    // The detector as each direction sees it.
    this.view = new WebGLRenderTarget(512, 512, { minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
    const depth = this.view.depthTexture = new DepthTexture(512, 512, UnsignedIntType);
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    this.clip = { value: new Matrix4() };
    this.outline = this.stage(detector, new ShaderMaterial({
      uniforms: { ...detector.uniforms, uClip: this.clip },
      vertexShader: detector.shadowShader,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      side: DoubleSide,
      colorWrite: false,
    }));
    this.eye = new OrthographicCamera(-SHADOW_HALF, SHADOW_HALF, SHADOW_HALF, -SHADOW_HALF, 1, 30);

    // What the key light sees: where it falls, which way that faces, and its colour.
    this.what = { value: 0 };
    this.lit = [0, 1, 2].map(() => flat(64, NearestFilter));
    this.lamp = this.stage(detector, new ShaderMaterial({
      uniforms: { ...detector.uniforms, uWhat: this.what },
      vertexShader: detector.material.vertexShader,
      fragmentShader: `
uniform int uWhat;
varying vec3 vP, vN, vColor;
void main() { gl_FragColor = vec4(uWhat == 0 ? vP : uWhat == 1 ? normalize(vN) : vColor, 1.0); }`,
      side: DoubleSide,
    }));

    const uniforms = {
      uKey: light.uKey,
      uView: { value: depth }, uClip: this.clip, uToward: { value: new Vector3() }, uFirst: { value: 0 },
      uAt: { value: this.lit[0].texture }, uFacing: { value: this.lit[1].texture }, uColour: { value: this.lit[2].texture },
    };
    this.gather = new Mesh(
      new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)),
      new ShaderMaterial({
        uniforms,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `
uniform highp sampler2DShadow uView;
uniform highp sampler2D uAt, uFacing, uColour;
uniform mat4 uClip;
uniform vec3 uToward, uKey;
uniform int uFirst;
void main() {
  vec2 at = gl_FragCoord.xy;
  bool thrown = at.x > ${(n * tiles).toFixed(1)};
  if (thrown) at.x -= ${(n * tiles).toFixed(1)};
  vec2 tile = floor(at / ${n}.0);
  float k = tile.x + ${tiles}.0 * tile.y;
  if (k > ${n - 1}.5) discard;
  vec3 p = (vec3(at - tile * ${n}.0, k + 0.5) / ${n}.0 * 2.0 - 1.0) * ${half.toFixed(2)};
  if (!thrown) {
    vec3 s = (uClip * vec4(p, 1.0)).xyz * 0.5 + 0.5;
    float seen = texture(uView, vec3(s.xy, s.z - 0.0012));
    gl_FragColor = vec4(uToward, 1.0) * seen / ${DIRECTIONS}.0;
    return;
  }
  vec3 sum = vec3(0.0);
  for (int j = 0; j < ${POINTS}; j++) {
    // An even spread over the map for any number of points.
    ivec2 t = ivec2(fract(0.5 + float(uFirst + j) * vec2(0.7548777, 0.5698403)) * 64.0);
    vec3 colour = texelFetch(uColour, t, 0).rgb;
    vec3 d = p - texelFetch(uAt, t, 0).xyz;
    float r2 = dot(d, d);
    vec3 facing = texelFetch(uFacing, t, 0).xyz;
    if (dot(facing, uKey) < 0.0) facing = -facing;
    sum += colour * max(dot(facing, d) * inversesqrt(r2 + 1e-4), 0.0) / (r2 + 1.6);
  }
  gl_FragColor = vec4(sum * ${((2 * SHADOW_HALF) ** 2 / (DIRECTIONS * POINTS) / Math.PI).toFixed(5)}, 0.0);
}`,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneFactor,
      }),
    );
    this.gather.frustumCulled = false;
    this.sum = new Scene();
    this.sum.add(this.gather);
    this.plain = new Camera();
  }

  stage(detector, material) {
    const mesh = new Mesh(detector.geometry, material);
    mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(mesh);
    return scene;
  }

  /** Compile while the page waits, so that nothing stops when a session starts. */
  prepare(renderer) {
    const back = renderer.getRenderTarget();
    for (const [target, scene, camera] of [[this.view, this.outline, this.eye], [this.lit[0], this.lamp, KEY_CAMERA], [this.grid, this.sum, this.plain]]) {
      renderer.setRenderTarget(target);
      renderer.compile(scene, camera);
    }
    renderer.setRenderTarget(back);
  }

  busy = false; // gathering, which takes time from the frames meanwhile

  /** `still` is false while parts are on the move: then the plainer estimate serves. */
  step(renderer, dt, changed, still) {
    const { uGrid, uBaked } = light;
    this.busy = this.on && still && (changed || this.i < DIRECTIONS);
    if (!this.on) { uBaked.value = 0; this.i = 0; return; }
    if (changed || !still) this.i = 0;
    const done = this.i === DIRECTIONS;
    uBaked.value = Math.min(1, Math.max(0, uBaked.value + (done ? dt / 0.5 : -dt / 0.12)));
    if (done || !still || uBaked.value > 0 || !dt) return; // the old light goes first
    const { xr } = renderer;
    const back = renderer.getRenderTarget();
    const clear = renderer.autoClear;
    const enabled = xr.enabled;
    xr.enabled = false;
    if (this.i === 0) {
      const alpha = renderer.getClearAlpha();
      renderer.setClearAlpha(0);
      this.lit.forEach((t, k) => {
        this.what.value = k;
        renderer.setRenderTarget(t);
        renderer.clear();
        renderer.render(this.lamp, KEY_CAMERA);
      });
      renderer.setRenderTarget(this.grid);
      renderer.clear();
      renderer.setClearAlpha(alpha);
    }
    // Directions spread evenly over the sphere.
    const y = 1 - (2 * this.i + 1) / DIRECTIONS;
    const a = this.i * 2.39996323;
    const r = Math.sqrt(1 - y * y);
    const to = this.gather.material.uniforms.uToward.value.set(r * Math.cos(a), y, r * Math.sin(a));
    this.eye.position.copy(to).multiplyScalar(15);
    this.eye.lookAt(0, 0, 0);
    this.eye.updateMatrixWorld();
    this.clip.value.multiplyMatrices(this.eye.projectionMatrix, this.eye.matrixWorldInverse);
    renderer.setRenderTarget(this.view);
    renderer.clear();
    renderer.render(this.outline, this.eye);
    this.gather.material.uniforms.uFirst.value = this.i * POINTS;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.grid);
    renderer.render(this.sum, this.plain);
    renderer.autoClear = clear;
    renderer.setRenderTarget(back);
    xr.enabled = enabled;
    uGrid.value = this.grid.texture;
    this.i++;
  }
}
