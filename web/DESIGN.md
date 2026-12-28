# MAIA exploded view — look and tool stack

> The tour in `vr/` has replaced this page as the front of the site. It is
> still built, at `story.html`. The section on the VR page is further down.

A single scrolling page that takes the MAIA muon-collider detector apart,
one system at a time, from the beam pipe outward. It is built like an
Apple hardware page: one object on a near-black stage, a camera that
moves only when you scroll, and very little text, all of it true.

Live at `https://lawrenceleejr.github.io/ddgeoviztools/` once Pages is
enabled (see *Deploy*).

## The look

**Stage.** A void, not a room. Background `#07080a` with a barely-there
radial lift behind the detector (`#101318` at centre). No floor, no
grid, no axes. Depth comes from a soft rim light, physically based
materials, and the way parts dim when they are not the subject.

**Materials.** The palette is the one already used by the Blender
pipeline (`src/gdml_to_blender.py`), so stills, the UE5 app, and the web
page agree:

| System | Base colour (linear) | Metal | Rough | Finish note |
|---|---|---|---|---|
| Beam pipe | 0.78 0.79 0.82 | 0.80 | 0.40 | stainless, slight anisotropy |
| Vertex | 0.28 0.45 0.72 | 0.70 | 0.45 | steel blue |
| Inner / outer tracker | 0.22 0.38 0.60 | 0.55 | 0.50 | silicon blue, clearcoat 0.3 |
| Solenoid | 0.72 0.42 0.22 | 0.80 | 0.45 | brushed copper |
| ECal | 0.35 0.62 0.52 | 0.10 | 0.35 | pale aqua, clearcoat 0.6 |
| HCal | 0.52 0.38 0.22 | 0.70 | 0.55 | iron / brass |
| Yoke | 0.30 0.28 0.26 | 0.75 | 0.60 | dark iron |
| Nozzle (W) | 0.42 0.40 0.38 | 0.85 | 0.40 | tungsten |
| Nozzle cladding (BCH) | 0.92 0.91 0.90 | 0.00 | 0.95 | white diffuse |

Lighting is a procedurally generated environment (three.js
`RoomEnvironment` through PMREM) plus one warm key light at 3200 K and a
cool fill at 6500 K, echoing the colour-temperature rig in the Blender
scene. ACES filmic tone mapping at exposure 1.1.

**Emphasis.** The current subject renders at full material. Everything
else drops to 25 % opacity and slightly desaturates. That is the whole
highlighting system: no outlines, no glow.

**Motion.** The camera and the explosion are pure functions of scroll
position, smoothed by a critically damped spring so trackpad inertia
reads as camera weight. Nothing plays on a timer except a slow idle
rotation in the hero. Users with `prefers-reduced-motion` get the same
scenes as cross-fades with the camera still.

**Typography.** Two families, one job each, plus a mono for numbers.
All self-hosted from Google Fonts (`public/fonts`).

| Role | Face | Weight | Size (1.25 scale from 17 px) |
|---|---|---|---|
| Display | Inter Tight | 200 / 300 | 66 → 41 px, tracking −0.02 em, line-height 1.05 |
| Body | Inter | 400 / 500 | 17 px, line-height 1.5, measure ≤ 52 ch |
| Callout numerals | IBM Plex Mono | 400 | 13.6 px, tabular |
| Eyebrow | Inter | 500 | 13.6 px, uppercase, tracking 0.12 em |

Text is `#f2f3f5` on the dark stage; secondary text `#9a9fa8`; hairlines
`rgba(255,255,255,0.18)`.

**Tufte.** Every callout is a direct label anchored to the part it
measures: a 1 px hairline from a point on the geometry to a short mono
label such as `r = 1 486 mm`. No legends, no boxes, no icons. The only
decoration is the detector.

## Chapters

Scroll is divided into eleven chapters. Each is one viewport tall of
copy, with the canvas pinned behind. Progress within a chapter drives
the camera keyframe pair and the explode amount for the parts named.

| # | Chapter | Camera | Motion | Callouts (all from the GDML) |
|---|---|---|---|---|
| 0 | MAIA | 3/4 view, far | slow idle yaw, fully assembled | 11.8 m across, 11.9 m long |
| 1 | Beam pipe & vertex | dolly to 0.4 m from IP | outer systems fade to 8 %, vertex barrel layers fan +r | Be pipe Ø 48 mm · 5 layers r 30–102 mm · 4 disk pairs |
| 2 | Inner tracker | pull back, low angle | 3 barrel layers fan +r, disks slide ±z | r 127 / 340 / 554 mm · 7 disk pairs to |z| 2.19 m |
| 3 | Outer tracker | side-on | layers fan +r one after another | r 819 / 1 153 / 1 486 mm · silicon |
| 4 | Solenoid | orbit 90° | coil slides +y out of the calorimeters | 5 T · Ø 3.7 m · 4.6 m long |
| 5 | ECal | high 3/4 | 12 staves peel radially, endcaps slide ±z | 50 layers × 2.2 mm W · r 1.86–2.12 m |
| 6 | HCal | wide | staves peel, endcaps slide | 75 layers × 19 mm steel · r 2.13–4.11 m |
| 7 | Yoke | wider | staves peel, endcaps slide | 4 layers × 436 mm steel · r 4.15–5.90 m |
| 8 | Nozzles | along the beam | tungsten cones slide ±z out of the endcaps | W + BCH2 · |z| 0.06–5.95 m |
| 9 | Exploded | far, slight top-down | everything at full explode, all labels on | one label per system |
| 10 | Colophon | hold | slow reassembly to the hero pose | geometry `MAIA_260530` · ddgeoviztools |

Explode geometry is data-driven from `public/models/parts.json`: barrel
parts move along their radial midpoint direction, endcap and forward
parts move along ±z, staves move radially by stave index with a small
stagger. Amplitudes are a fraction of the part's own radius so the
picture keeps its proportions.

## Tool stack

| Layer | Choice | Why |
|---|---|---|
| Renderer | three.js r185, WebGL2 | Real geometry, per-layer explode, crisp at any DPR. Cycles frames would need hours of CPU render per revision in CI and give no interactivity. |
| Bundler / dev | Vite 8 | Zero-config ES modules, `base` for the Pages subpath, fast preview. |
| Assets | `@gltf-transform` + `meshoptimizer` (`scripts/build-models.mjs`) | Strip VTK point/line primitives, split into 90 named parts, 14-bit quantisation, meshopt compression. 46.8 MB → 4.7 MB. No normals are stored: the page uses flat shading, which derives them in the fragment shader. |
| Scroll | Hand-rolled: `scrollY` → chapter progress → damped spring | ~60 lines, no dependency, deterministic, works with native inertia. GSAP ScrollTrigger and Lenis were considered and rejected for licence and weight. |
| Fonts | Google Fonts, self-hosted woff2 | No runtime CDN request. |
| Labels | DOM elements projected from 3D each frame | Selectable text, real fonts, hairlines as SVG. |
| Deploy | GitHub Actions → Pages (`.github/workflows/pages.yml`) | Rebuilds the models and the site on every push, so the published page can never drift from the committed geometry. Nothing built is committed. |
| Verification | Playwright (`scripts/screenshots.mjs`) | Scrolls chapter by chapter and screenshots each for visual review. |

## Assets

`npm run models` reads `../data/output/*.gltf` and writes
`public/models/<System>.glb` plus `public/models/parts.json`. Each GLB
holds one node per part:

- barrels: one part per stave (`ECalBarrel/stave07`), classified by the
  azimuth of the primitive centroid;
- endcaps: `pz` and `nz` halves (the VTK export already emits them as
  two primitives; tracker disks that span both sides are split by
  triangle);
- trackers and vertex: `layerN` by radius (radial clustering of module
  centroids), `disks_pz` / `disks_nz` (two-sided primitives split by
  triangle), `shell` for thin service tubes, `support` for the rest.

`parts.json` rows: `{ id, system, group, role, sign, tris, bbox, rMin, rMax, rMid, zMid, center }`.

## Testing without a GPU

Software GL (SwiftShader in headless Chromium) takes seconds per frame on
the physical shader, so the page has test-only query flags:

| Flag | Effect |
|---|---|
| `?still` | no idle rotation; the scroll spring snaps (also implied by reduced motion) |
| `?fast` | cheap material, no environment map, no MSAA |
| `?lite` | skip systems over 100 k triangles |
| `?cam=x,y,z[,tx,ty,tz]` | pin the camera (metres) |

`npm run shots` drives the built site through every chapter and writes
`shots/NN-<chapter>.png`; `--full 1` keeps the full geometry.

## Budgets

- Models on the wire ≤ 6 MB, first-paint JS ≤ 250 kB gzip.
- 60 fps on an integrated-GPU laptop at DPR ≤ 1.5; DPR clamped to 1 on
  phones and when the frame budget is missed.
- No WebGL → a static poster of the exploded view and the same copy.

## Deploy

`.github/workflows/pages.yml` runs on every push that touches `web/`: it
installs, regenerates the packed GLBs from `data/output/`, builds the
site and publishes `web/dist` to GitHub Pages. No build output is
committed, so the source is the single record of what ships.

Repository setting (once): **Settings → Pages → Source → GitHub
Actions**. The `configure-pages` step also sets this itself on its first
successful run. The site is then at
`https://lawrenceleejr.github.io/ddgeoviztools/`.

The workflow runs from `main` and from the branch this work sits on, and
has deployed successfully from the branch. Some repositories restrict the
`github-pages` environment to the default branch; if a deploy ever stops
on a protection rule, add the branch under **Settings → Environments →
github-pages → Deployment branches**.

## MAIA in VR (`/vr/`)

A second page on the same stack, built for a headset's mobile GPU. It shares
the palette and typefaces and nothing else: the exploded view's materials and
1.9 M triangles are far over what a headset can draw twice, 90 times a second.

- **Geometry is rebuilt, not decimated.** `scripts/build-vr-model.mjs` measures
  each solid in the glTF and writes the same solid with as few faces as it
  needs: 88 k triangles, 1 MB, one draw call. The export holds only the active
  sheets of the HCal and yoke; the steel between them is filled in.
- **Layers are drawn by the shader.** Each vertex carries a layer coordinate;
  the fragment shader draws the lines, filtered to the pixel, so 75 HCal
  layers neither shimmer nor cost triangles. Where they fall below a pixel
  they become their mean tone.
- **The cutaway is 24 sectors of 15°.** The vertex shader collapses hidden ones,
  so nothing is discarded per pixel. Section faces are in the mesh.
- **Ink goes to the event.** The detector is dark satin metal, close in tone;
  the event is the only bright metal in it. Tracks taper to a hair at the
  collision, where they crowd. Charge is a tint, not a marker:
  rose gold for positive, platinum for negative, silver for neutral, champagne
  for hits (volume ∝ energy). A hidden stretch of track is drawn faint, because
  a gap would read as a break. Labels are one size of type in one column, with a
  hairline to each part; vertex and beam pipe appear only up close. The panel is text;
  only the buttons pressed repeatedly (previous, next, pause) have an outline.
- **The USMCC mark** (`public/vr/usmcc.png`) is the collaboration's own white
  logo from muoncollider.us/resources, with its empty margin trimmed. It is on the
  page, the panel and the app icon.
- **One studio lights everything** (`src/vr/light.js`): a slightly warm key, a
  cool soft fill, a near-white rim. The lights are soft boxes evaluated in the
  shader, so they also appear in reflections. The key casts shadows from a map
  that is redrawn only when the detector changes. The light in the air is
  three wide, overlapping Gaussian beams (`SHAFTS`), integrated exactly along each line of sight: no ray marching, no extra
  pass, and nothing in front of a shaft is hazed by what is behind it.
- **Event metal mirrors its surroundings.** Each reflection either leaves
  through the opening and finds the lights, or meets the blue of the trackers
  and the copper of the coil.
- **The page's options are a sheet of glass** that rises over the detector: the
  picture behind it blurred by the browser, and a tile of fine grain for a matte surface.
- **A tap pulls the focus** to what is under the finger, read from the depth of the
  last picture, in 1.3 s of even steps in 1 / distance. It then stays on that spot.
- **The camera is heard, barely** (`src/vr/foley.js`): a small motor in the lens for
  focus and zoom, a larger servo when the page moves the camera. Both are
  synthesised from sines, without noise, and their pitch and loudness follow the
  speed of the movement frame by frame. A collision is a deep thud and, on an
  Android phone or a controller, a knock (`haptics.js`).
- **Depth of field is for the page only** (`src/vr/lens.js`), with bloom and a
  vignette. In a headset the eye does the focusing, and a blur it did not ask
  for is uncomfortable. The page drops the lens by itself if frames take longer
  than 34 ms for 2 s; `?nolens` turns it off, `?lens` keeps it on.
- **The machine is context** (`src/vr/lattice.js`): the final-focus magnets of the
  10 TeV interaction region v09, from the TWISS table in
  [MINT](https://github.com/jchoi55/MINT) (MIT, © 2026 Matheus Hostert), read by
  `scripts/make-lattice.mjs`. Position, length and kind are the table's; the
  first starts 6.0 m out, just past MAIA. The outsides are drawn, wider where
  the beam is wider, and fade into the dark. One draw call; hidden over
  passthrough.
- **Music** (`src/vr/music.js`) is synthesised as it plays: major ninths whose
  roots alternate a major third and a fifth, with sparse bells. It starts with
  the first touch, because browsers allow no sound before it, and stays silent in
  an embedded view until that goes full screen. Audio has its own thread.
- **The ten example events are drawn, not simulated** (`scripts/make-events.mjs`):
  helices in 5 T and showers from textbook profiles, placed in MAIA's real
  dimensions. The page and the panel call them *generated sample*.
- **Options** (`src/vr/options.js`) are a column on a laptop and a sheet on a
  phone. The camera's view is offset so the detector sits in the middle of
  what is left. State lives in `App`; the headset panel and the options both
  only read it.
- **`?embed`** is the same page with everything but the detector, the mark, a
  link, a credit and *Full screen* taken away. It leaves the wheel and an upward
  swipe to the page around it, and stops drawing when scrolled out of view.
- **Paths are relative**, so one build works in a sub-path and at the root of
  maiavr.muoncollider.us, where `/` opens `/vr/`.
- **The tour** (`tour.js`) is a table of stops and a function of time that gives,
  for each part, how far apart it is and how lit. The vertex shader moves the
  pieces: each vertex knows its stave (two of the 24 sectors) and its piece
  (barrel, either end, tracker layer), so the detector stays one draw call and
  nothing more is downloaded. On a screen the camera flies; in a headset only the
  model moves, because moving the viewer makes people ill.
- **Nothing loads during a session.** Buffers, textures and shaders are on the
  GPU before the Enter buttons appear. If 90 Hz is missed for 2 s running, the
  page raises foveation, then simplifies the light (no shafts, single-tap
  shadows), then drops to 72 Hz.

Budgets, checked by `npm run vr:test`: at most 9 draw calls and 200 k triangles
a view, and under 2 ms of script a frame. The emulator (Meta's IWER) covers
sessions, poses, buttons and hands. It cannot measure the headset's GPU.
