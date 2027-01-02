**See MAIA in 3D: <https://maia.muoncollider.us/vr/>** (laptop, phone or VR headset)

# ddgeoviztools

CLI tools for working with ddsim/DD4hep GDML detector geometries:

1. **Split** — divide a monolithic GDML into one file per sub-detector system.
2. **Convert** — convert a GDML file to OBJ, GLTF, or VTP for visualization.
3. **Split-convert** — do both in one command.
4. **Blender-scene** — build a ready-to-use `.blend` file from the converted
   meshes, with physics-inspired materials, a phi-cutaway, and standard HEP
   camera views.

Everything runs inside a Docker container — no local Python environment or
library installation required.

There is also a **web page** built with three.js from the converted meshes,
deployed to GitHub Pages from `web/`: MAIA with example collisions and a timed
tour that takes it apart. See [`web/DESIGN.md`](web/DESIGN.md) for the look, the stack and
the asset pipeline, and the *Web page* section at the end of this file.

The same page is **MAIA in VR** in a VR headset, with nothing to install. See *MAIA in VR* at the end of this file.

---

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) (any recent version)
- Your GDML file, e.g. `MAIA_260226.gdml`, in the directory where you run
  the commands.

---

## Quick start

```bash
# Clone the repo and enter it
git clone <repo-url>
cd ddgeoviztools

# Make the wrapper executable (one time)
chmod +x run.sh

# First run builds the Docker image automatically (~5-10 min)
./run.sh --help
```

---

## Workflow with `MAIA_260226.gdml`

Place `MAIA_260226.gdml` in your working directory (or any directory you
prefer — just `cd` there first). All paths inside the container start with
`/data`, which maps to your current directory on the host.

### 0. (Optional) Generate the GDML from a DD4hep compact XML

If you only have the DD4hep compact description and not the flattened
GDML, `scripts/compact_to_gdml.sh` runs DD4hep's `geoConverter` inside a
Docker container — no local DD4hep / ROOT / Geant4 install needed. The
default image is the legacy Muon Collider simulation stack
(`ghcr.io/muoncollidersoft/mucoll-sim-alma9:legacy-2.x`), which ships
DD4hep + the MuC detector model pre-configured and provides the legacy
`_o1_v0X` detector plugin variants MAIA's compact still references.
The newer `mucoll-sim-ubuntu24:v2.11-amd64` image is faster but has
ABI mismatches against MAIA's older plugin set.

```bash
# Default output: alongside the compact, .xml → .gdml
./scripts/compact_to_gdml.sh /path/to/MAIA/compact/MAIA.xml

# Custom output path
./scripts/compact_to_gdml.sh MAIA.xml -o /tmp/MAIA_260226.gdml

# Use a different DD4hep image (e.g. plain AIDASoft DD4hep)
./scripts/compact_to_gdml.sh MAIA.xml \
    --image ghcr.io/aidasoft/dd4hep:latest

# Pull the image first (e.g. to refresh to the latest tag)
./scripts/compact_to_gdml.sh MAIA.xml --pull

# Debug XInclude / plugin errors interactively
./scripts/compact_to_gdml.sh MAIA.xml --shell
```

| Flag | Default | Description |
|------|---------|-------------|
| `-o`, `--out PATH` | `<compact>.gdml` | Output GDML path |
| `--image NAME` | `ghcr.io/muoncollidersoft/mucoll-sim-alma9:legacy-2.x` | Docker image with DD4hep |
| `--pull` | off | `docker pull` the image before running |
| `--shell` | off | Drop into bash inside the container with the mounts in place |

These HEP images need a per-image init script sourced before `geoConverter`
is on `PATH`. The script searches common paths in this order:

1. `$DDGDML_INIT` (host env var — overrides everything)
2. `/opt/ilcsoft/muonc/init_ilcsoft.sh` (Muon Collider stack)
3. `/opt/setup.sh`, `/setup.sh`
4. `/opt/spack-environments/*/activate.sh`, `/opt/*/setup.sh`

If your image puts its init somewhere else, set `DDGDML_INIT=/path/in/container`
on the host and re-run.

The script bind-mounts the compact file's parent directory as `/compact`
(read-only) so the XInclude'd materials / segmentations / sub-detector
XMLs resolve, and writes the GDML to a `/out` mount.

If your compact includes files from **outside** that parent directory,
either copy them in first or use `--shell` to set up custom mounts by
hand. `geoConverter` inside the container is invoked as:

```
geoConverter -compact2gdml -input /compact/<input.xml> -output /out/<output.gdml>
```

### 1. Split into sub-detector GDMLs

```bash
./run.sh split \
    /data/MAIA_260226.gdml \
    --output-dir /data/split_gdml/
```

Output: one `.gdml` file per sub-detector in `./split_gdml/`.

```
split_gdml/
├── EcalBarrel.gdml
├── EcalEndcap.gdml
├── HcalBarrel.gdml
├── Tracker.gdml
└── ...
```

### 2. Convert the full geometry to GLTF

```bash
./run.sh convert \
    /data/MAIA_260226.gdml \
    --output /data/MAIA_260226.gltf
```

Open `MAIA_260226.gltf` in [gltf.report](https://gltf.report), Blender, or
any GLTF viewer.

### 3. Convert to OBJ instead

```bash
./run.sh convert \
    /data/MAIA_260226.gdml \
    --output /data/MAIA_260226.obj
```

Produces `MAIA_260226.obj` and `MAIA_260226.mtl`.

### 4. Split and convert every sub-detector in one step

```bash
./run.sh split-convert \
    /data/MAIA_260226.gdml \
    --output-dir /data/output/ \
    --format gltf
```

Output layout:

```
output/
├── gdml/
│   ├── EcalBarrel.gdml
│   ├── HcalBarrel.gdml
│   └── ...
├── EcalBarrel.gltf
├── HcalBarrel.gltf
└── ...
```

---

## All options

### `split`

```
./run.sh split GDML_FILE --output-dir DIR [--depth N] [--detectors D1,D2,...]
```

| Flag | Default | Description |
|------|---------|-------------|
| `--output-dir` | *(required)* | Directory for split GDML files |
| `--depth N` | `1` | Levels below world volume to split at. Use `1` for direct daughters (standard ddsim layout). Use `2` if the world has one top-level envelope that contains the actual sub-detectors. |
| `--detectors D1,D2` | all | Only output named sub-detectors (comma-separated logical-volume names) |

**Example — split two detectors only:**

```bash
./run.sh split \
    /data/MAIA_260226.gdml \
    --output-dir /data/split_gdml/ \
    --detectors EcalBarrel_lv,HcalBarrel_lv
```

**Example — split at depth 2:**

```bash
./run.sh split \
    /data/MAIA_260226.gdml \
    --output-dir /data/split_gdml/ \
    --depth 2
```

---

### `convert`

```
./run.sh convert GDML_FILE --output FILE [--format obj|gltf|vtp]
```

| Flag | Default | Description |
|------|---------|-------------|
| `--output` | *(required)* | Output file path (`.obj`, `.gltf`, `.glb`, `.vtp`) |
| `--format` | *(from extension)* | Force output format regardless of extension |

**Supported formats:**

| Format | Extension | Notes |
|--------|-----------|-------|
| GLTF | `.gltf` | JSON + embedded binary; open in Blender, gltf.report, Three.js |
| GLB  | `.glb`  | Binary GLTF (single file) |
| OBJ  | `.obj`  | Produces a `.mtl` material file alongside |
| VTP  | `.vtp`  | VTK PolyData XML; open in ParaView |

---

### `split-convert`

```
./run.sh split-convert GDML_FILE --output-dir DIR \
    [--format obj|gltf|vtp] [--depth N] [--detectors D1,D2,...] [--fail-fast]
```

| Flag | Default | Description |
|------|---------|-------------|
| `--output-dir` | *(required)* | Root output directory |
| `--format` | `gltf` | Mesh format for all sub-detectors |
| `--depth` | `1` | Split depth (see `split`) |
| `--detectors` | all | Comma-separated LV name filter |
| `--fail-fast` | off | Abort on first conversion error (default: warn and continue) |

---

### `blender-scene`

```
./run.sh blender-scene MESH_DIR --output FILE \
    [--format gltf|obj|vtp] \
    [--phi-cut DEGREES] [--phi-min DEGREES] [--no-phi-cut] \
    [--weld-threshold MM]
```

Reads all `*.{format}` files from `MESH_DIR` (the output of `split-convert`)
and produces a `.blend` file with:

- One Blender object per sub-detector, each with a metal/matte material.
- A **Weld modifier** on every object to merge duplicate vertices from VTK
  tessellation (the primary mesh cleanup step).
- A **phi-cutaway** Geometry Nodes modifier that deletes faces outside the
  `[phi_min, phi_max]` sector. `phi = atan2(Y, X)` with Z = beam.
- A **`PhiCutawayControl`** Empty object whose custom properties (`phi_min`,
  `phi_max`) drive all sub-detectors simultaneously via Blender drivers.
- Three pre-built cameras (see coordinate system below).

| Flag | Default | Description |
|------|---------|-------------|
| `--format` | `gltf` | Input mesh format to look for in `MESH_DIR` |
| `--phi-cut` | `180` | Angular width of the visible sector in degrees. `180` = upper half `[0°,180°]`. `360` = full detector. |
| `--phi-min` | `0` | Starting angle of the visible sector (degrees). |
| `--no-phi-cut` | off | Disable the cutaway entirely (load full geometry). |
| `--weld-threshold` | `1e-4` | Distance (mm) for the Weld modifier. `0` to disable. |

**Example — full workflow for MAIA_260226.gdml:**

```bash
# Step 1: split and convert to GLTF
./run.sh split-convert \
    /data/MAIA_260226.gdml \
    --output-dir /data/output/ \
    --format gltf

# Step 2: build Blender scene (upper-half phi cut, default)
./run.sh blender-scene \
    /data/output/ \
    --output /data/MAIA_260226.blend

# Open MAIA_260226.blend in Blender
```

**More examples:**

```bash
# Full detector (no cutaway)
./run.sh blender-scene /data/output/ \
    --output /data/MAIA_full.blend --no-phi-cut

# Quarter-detector cutaway (right quadrant: phi in [-90°, 90°])
./run.sh blender-scene /data/output/ \
    --output /data/MAIA_quarter.blend \
    --phi-cut 180 --phi-min -90

# Tighter weld threshold for very fine geometry
./run.sh blender-scene /data/output/ \
    --output /data/MAIA_260226.blend \
    --weld-threshold 0.001
```

---

## Coordinate system

All three tools preserve the **collider physics convention** throughout:

| Axis | Direction |
|------|-----------|
| **Z** | beam axis (horizontal) |
| **Y** | up (towards sky) |
| **X** | horizontal (right-hand rule: X = Y × Z is satisfied) |

The GDML/Geant4 geometry is already in this frame; no rotation is applied.

In the Blender scene, three cameras are provided:

| Camera | Position | What you see |
|--------|----------|--------------|
| `Cam_Transverse` *(default)* | on +Z axis | XY cross-section — X right, Y up, Z(beam) into screen |
| `Cam_Side` | on +X axis | ZY plane — Z(beam) horizontal-right, Y up |
| `Cam_Perspective` | 3/4 angle | overview of the detector |

Switch cameras via **Scene Properties → Camera** dropdown, or press
`Numpad 0` to look through the active camera.

---

## Using the phi cutaway in Blender

After opening the `.blend` file, the phi cutaway **removes** (cuts away)
the sector defined by `[Phi Min, Phi Max]`, revealing the detector interior.
Default `[0°, 90°]` removes the upper-right quadrant.

### Global control: PhiCutawayControl empty

A single **PhiCutawayControl** empty object in the Cutters collection
controls all sub-detector cutaways simultaneously:

- Select **PhiCutawayControl** → **Properties → Object → Custom Properties**.
- Adjust `phi_min` and `phi_max` (degrees).  All sub-detectors update
  together (via drivers on Blender 4.x; via shared node group defaults
  on Blender 5.0+).

### 1. Geometry Nodes cutaway (primary — enabled by default)

The **PhiCutaway** GN modifier reads a pre-baked `phi_deg` face attribute
and **deletes** faces whose phi falls inside `[Phi Min, Phi Max]`.

- You can also adjust **Phi Min** / **Phi Max** per-object in the modifier
  inputs, or edit the shared node group defaults to change all objects.

### 2. Boolean DIFFERENCE cutaway (secondary — disabled by default)

The **PhiBoolean** modifier uses a solid wedge mesh (**PhiWedge** in the
Cutters collection) covering the cut sector.  Boolean DIFFERENCE subtracts
this sector from the detector.

- To enable: select a detector object → **Properties → Modifiers →
  PhiBoolean** → toggle the camera and monitor icons (show in render /
  show in viewport).
- **Note:** Boolean operations require manifold (watertight) meshes.
  VTK-exported meshes are often non-manifold, which can cause the Boolean
  to fail silently.  The GN cutaway above is more reliable.

### Phi convention

`phi = atan2(-X_local, Y_local)` in mesh local (GDML) coordinates.
After the Ry(+90°) rotation into Blender world space:
- `phi = 0°` → +Y (vertically up)
- `phi = 90°` → +Z (horizontal transverse)
- `phi = -90°` → −Z (horizontal transverse, opposite side)

To animate the cutaway opening (e.g. for a video), keyframe `phi_max`
on the PhiCutawayControl empty over a frame range.

You can also change the **Weld modifier threshold** per-object in
**Properties → Modifiers → Weld** to control how aggressively duplicate
vertices are merged.

---

## Rebuilding the Docker image

The image is built automatically on first use. To force a rebuild after
changing `Dockerfile` or `requirements.txt`:

```bash
docker rmi ddgeoviztools
./run.sh --help   # triggers rebuild
```

Or build explicitly:

```bash
docker build -t ddgeoviztools .
```

---

## How it works

### Splitting (no pyg4ometry required)

The splitter uses `lxml` to manipulate the GDML XML directly:

1. Parse the GDML and build lookup maps for `<define>`, `<materials>`,
   `<solids>`, and `<structure>` elements.
2. Walk from the world volume down `--depth` levels to identify sub-detector
   logical volumes.
3. For each sub-detector, recursively collect every dependent element:
   solids referenced by boolean operations, daughter logical volumes, materials,
   and define entries used for positions and rotations.
4. Write a self-contained GDML with only the needed elements, in topological
   order (dependencies before dependents).

Handles DD4hep-style `<assembly>` volumes, boolean solids
(`<subtraction>`, `<union>`, `<intersection>`, `<multiUnion>`), reflected
and scaled solids, and composite materials.

### Conversion (pyg4ometry + VTK)

The converter uses [pyg4ometry](https://pyg4ometry.readthedocs.io/) to read the
GDML and build a VTK scene, then exports using VTK's built-in exporters:

- `vtkGLTFExporter` for GLTF/GLB
- `vtkOBJExporter` for OBJ
- `vtkSingleVTPExporter` for VTP

VTK runs in fully offscreen mode via `xvfb-run` (a virtual framebuffer
inside the container) — no GPU or display needed.

### Blender scene creation (bpy + trimesh)

The `blender-scene` command uses [bpy](https://pypi.org/project/bpy/) (the
Blender 4.0 Python module) and [trimesh](https://trimesh.org/):

1. **trimesh** reads each mesh file with `process=True`, which merges exactly
   identical vertices and removes zero-area faces before any data enters
   Blender. This is the primary geometry cleanup step and can significantly
   reduce vertex count for VTK-tessellated CSG geometry.
2. **bpy** creates Blender mesh objects from the cleaned vertex/face arrays,
   assigns Principled BSDF materials (cycling through a 10-colour palette of
   steel, brass, copper, and matte variants), and adds a **Weld modifier**
   (secondary duplicate-vertex merge at a configurable distance threshold).
3. A shared **Geometry Nodes** group (`PhiCutaway`) is built programmatically:
   it computes `phi = atan2(Y, X)` per face, evaluates whether each face is
   inside `[phi_min, phi_max]`, and deletes the outside faces. A
   `Merge by Distance` node at the start of the GN chain handles any seam
   duplicates from CSG tessellation boundaries.
4. The `.blend` file is saved with `bpy.ops.wm.save_as_mainfile()`.

bpy and VTK are **never imported in the same Python process** (each subcommand
uses lazy imports), so there is no runtime conflict between the two OpenGL
stacks.

---

## Troubleshooting

**"No sub-detectors found at depth=1"**
> Try `--depth 2`. Some ddsim geometries wrap all detectors inside a single
> top-level assembly before placing them in the world.

**Conversion produces an empty file or crashes**
> Some GDML solid types (e.g. complex parametrized volumes) may not be fully
> supported by pyg4ometry's mesh engine. The `split` step still works; you
> can try loading the split GDML directly in Geant4/GATE for verification.

**Build fails with "Could not find antlr4" or similar**
> Ensure you are building the Docker image (not installing locally). The
> `requirements.txt` pins `antlr4-python3-runtime` to a compatible 4.x version.

**`blender-scene` exits with "No mesh files found"**
> Run `split-convert` first to generate mesh files in the output directory.
> Check that `--format` matches the format used in the convert step (default:
> `gltf`).

**Phi cutaway not updating when I change `PhiCutawayControl` properties**
> In Blender, after changing a custom property that drives Geometry Nodes,
> press **Alt+A** (Play Animation) briefly to force a dependency-graph update,
> or add a small keyframe. This is a known Blender behaviour with GN drivers.

**Weld modifier merging too much / too little geometry**
> Adjust the threshold in **Properties → Modifiers → Weld → Merge Distance**.
> The default (1e-4 mm = 0.1 µm) is conservative. For coarser geometry
> use `0.001` mm; for very fine structures use `1e-6` mm or `0`.

**Scene is very slow to interact with in Blender**
> The Weld + PhiCutaway modifiers are evaluated in real time. For very complex
> geometries, apply the Weld modifier (**Properties → Modifiers → ▼ → Apply**)
> to bake it into the mesh. You can also hide sub-detectors you are not
> currently working with (H key in the viewport, or the eye icon in the
> outliner).

---

## Web page

`web/` is a small Vite + three.js site. Its front page opens `vr/`, described
below. The site is published to GitHub Pages by
`.github/workflows/pages.yml` on every push to `main` that touches `web/`.

```bash
cd web
npm ci
npm run dev         # http://localhost:5173/ddgeoviztools/
npm run build && npm run preview
```

The site is built and published by GitHub Actions on every push that
touches `web/`, so no build output is committed.

Pages is configured with **Settings → Pages → Source → GitHub Actions**,
which the workflow's `configure-pages` step sets on its first run. The
site is live at <https://lawrenceleejr.github.io/ddgeoviztools/>.

---

## MAIA in VR

Open <https://lawrenceleejr.github.io/ddgeoviztools/vr/> in the headset's own
browser and press the headset icon for VR (life size: the detector is 12 m long) or
the cube in a frame for AR (a table-top model over passthrough, with its upper half off and
the cut a foot below your eyes; **Recenter** sets it to your height again). There is nothing to install. The same page works with a mouse on a laptop
and by touch on a phone (*Add to Home Screen* opens it full screen). After
one visit it also opens without a network.

| | Controllers | Bare hands |
|---|---|---|
| Press a panel button | point, trigger | touch it, or point and pinch |
| AR: move the detector | hold grip | hold a pinch |
| AR: scale it | hold both grips, pull apart | pinch with both hands |
| Move the menu | point at the bar under it, hold trigger or grip | point at the bar, hold a pinch |
| VR: look left and right | right stick, left and right | turn around |
| AR: turn the detector about the collision | right stick, left and right | hold a pinch and turn the hand |
| Walk · rise | left stick · right stick, up and down | walk in the room, or pull the detector along |
| Next, previous event | A, B | panel |
| Into the collision and back | X | panel |
| Panel on, off | Y | tap a pinch to bring it back |

Hold a controller up in front of your face to see what each of its buttons does, or a bare hand to see what it can do.
With only one controller, press its stick to change between walking and looking around. In VR the detector stays
where it is and keeps its size. Only bare hands, which have no stick, can pull it along.

Nobody walks through the detector, the magnets or the floor (`web/src/vr/solid.js`). With the stick one stops 25 cm in front
of them and goes along them, and steps over what is lower than 65 cm: the nozzles and the magnets beside the
detector. In VR at life size the head stays outside after a step of one's own, too, as the hall then goes along with it. Hands and
controllers go through everything, and what is hidden or cut away is not in the way.

The menu and the histogram do not hide in the detector or behind it (`web/src/vr/clear.js`). If something is in the way,
they come nearer, and smaller by as much, or go to the side.

Put the controllers down, and the headset follows your hands (WebXR hand tracking). The menu then comes
within reach, and a forefinger presses its buttons. A pinch at life size pulls the detector along four times as
far as the hand moves, as there is no stick to walk with. In VR you see a model of your hands. In AR their shape
is cut out of the picture, so that your real hands are in front of the detector.

For each collision a bunch of muons comes in from either side, they cross at the
interaction point with a flash, and the particles they made fly out. Where the device
asks for less motion, the collision is there at once, without beams or flash.

Pale specks come with the beams: beam-induced background, drawn at random for each
collision (`web/src/vr/bib.js`). Most of it showers in the nozzles. What leaks out leaves
soft hits in the detector, most of them in the electromagnetic calorimeter and fewer further out. It
fades within four seconds and the reconstructed event stays. It is an illustration and
not a simulation.

The page opens on a closed detector, cuts it open and then shows a collision. On
a touch screen a hand then shows that the view can be turned. Where the device asks
for less motion, the detector is open from the start and nothing moves by itself.

**Explore MAIA** starts a tour of about two minutes: the detector comes apart and is
put together again from the inside out, one system at a time. It runs by itself;
dragging or Space pauses it, the arrow keys step, Escape ends it. In a headset the
detector changes size in front of you and you stay where you are. A link to
`vr/?tour` starts it directly.

On a laptop or a phone, **Options** has the event list, cutaway, detector parts,
viewpoints, volume, sounds and picture settings. On a phone, pinch to zoom, or do it
with one finger as in a maps app: tap, touch again and drag up or down. A tap sets the focus. With nothing
sharp in view for two seconds, it goes back to the collision. "Along the beam (x–y)"
is a parallel projection of the barrel with the event drawn over it. It also comes when
the camera is left within 14° of the beam for a second, or inside
the magnets looking along them. The camera
button (or P) saves the view as a picture of up to 4K, with the logo and title in
a corner; a phone opens its share sheet. The picture is the average of up
to 96 views from across the opening of the lens, as many as fit in about a second.

Zoom in on the collision as far as it goes, then keep pushing. The view gives way to the
collision itself, at 10⁻¹⁸ m: an animated Feynman diagram in 3D of one process that could
make the event. **Options → Look From → Inside the collision** goes there too, and
pulling back out returns to the detector. In a headset the X button goes there and back,
and the diagram can be moved, turned and scaled like the detector.

**Kiosk mode**, `vr/?kiosk` or from the options, is for a stand or a museum. The page gives
the tour and a physics run by itself and then asks people to take over. Whoever touches the screen, or presses a button or picks up the controllers in a headset, has it
for themselves. After 70 seconds without a touch it asks whether they are still there, and after 90 it puts everything back and starts over. In a
headset, press the VR or the AR icon once when you set it up: the show then
starts over for each person who puts it on, and the live site counts each as a visit to
`vr/kiosk-visitor.html`. Links and downloads are off, and
**Options → Kiosk Mode → Leave kiosk mode** ends it. Browsers play no sound before the first touch, unless
Chrome is started with `--autoplay-policy=no-user-gesture-required`; `?kiosk=quiet` never plays any.
In kiosk mode the reset button, and the R key, start the show over. In a headset, press both sticks in
and hold them for two seconds; that works during the ride, too.

**The ride** is for children and for anyone who has never held a game controller. It runs everywhere:
`vr/?ride`, or **Options → Start the ride**, plays it on a computer, a tablet or a phone, with the captions at the
bottom of the picture. Drag to look around. The buttons there go back or on by one caption (also with the arrow keys),
pause (space) and end it (Esc), and a click on the line jumps to that place, which helps when you want to test it or to show
one part. In a headset, press the VR or the AR icon while it runs to take it there, or press **Ride** in the menu. In AR, MAIA
first stands in the room as a model of 1.6 m and then grows until it is all around; the room gets darker for the
collisions, and never black.

`vr/?kiosk=ride` gives it to one visitor after the other, on a screen or in a headset. On a screen it starts over after a minute
of the physics run that follows it, unless someone takes over. For a headset, press the VR icon once when you set it up. From then on it starts by itself, about two seconds after
someone puts the headset on, and takes a little less than five minutes. The visitor stands or sits on a
platform with a rail, in front of the detector, which opens and shows its layers, and then floats
into it. The ride has a question: a Higgs boson decays right away, so how can anyone tell it was there? They see two collisions. After the second
the view goes straight into the middle, until it is smaller than an atom and becomes the Feynman diagram of a Higgs boson.
Back at full size, they see again the two photons it turned into, which MAIA caught. Then a physics run starts. Near the end
MAIA disappears, as it has not been built yet, and comes back part by part. Captions explain it
in simple words, and come along when the visitor looks around. During the ride controllers do nothing and there is
no menu. After it they can look around, and explore with the controllers if they pick them up. It
starts again for the next person, or when nobody has pressed anything for 90 seconds.
Anyone who sets it up: seat people on a swivel chair, set the boundary of the headset around it, and wipe
the headset between visitors. Meta gives ten as the youngest age for its headsets. With *Add to Home Screen* on a
tablet, a kiosk address opens as the kiosk and fills the screen. `?kiosk=ride,quiet` is the ride without sound. The words are in `web/src/vr/ride.json`. Each
caption stays for as long as a child needs to read it, and the ride takes its timing from that.

On Apple Vision Pro, look at a button and pinch to press it; hold a pinch to move the detector, and pinch
with both hands to scale it. Its browser has VR and no view over the room.

**Press ▶** next to the events to start a physics run. The beams keep colliding, in real time: the beam-induced
background sparkles, soft collisions come and go, and the processes of interest arrive by
chance at the rates of [arXiv:2508.06239](https://arxiv.org/abs/2508.06239) for 10 TeV, a
Z boson about every second, a (hypothetical) wino-like WIMP about every 38 minutes. Pause it
(or press Space) and the background dies away while the last event stays. The options show a
histogram of all of them on a log scale; press a bar to see one of that kind without the
wait. In a headset the histogram floats beside the detector from the start of the run, and has a handle to move it by.

The ten events are illustrations from a small generator (`npm run vr:events`),
not simulation. To see your own, choose **Options → Open event files** before
entering VR. The files stay in the browser.

#### Event files

The page opens JSON files with one event each. Lengths are in mm, energies in GeV,
and the origin is the interaction point, with z along the beam.

```json
{
  "event_number": 1, "run_number": 1, "description": "Two jets",
  "tracks": [{ "points": [[0, 0, 0], [8.9, 44.1, 17.3], [17.1, 88.4, 34.6]], "charge": -1 }],
  "calo_hits": [{ "position": [310.2, 1890.5, 640.1], "energy_gev": 0.42 }],
  "mc_particles": [{ "vertex": [0, 0, 0], "end_vertex": [900, 1500, 300], "charge": 0 }]
}
```

A `"process"` is optional: it chooses the diagram shown inside the collision, and is one
of the names in `web/src/vr/quanta.js`, such as `"WW>H>aa"`.

One of the three lists is enough. Of `mc_particles` only neutral ones are drawn,
as straight lines, because charged ones are expected among the tracks.

An [EDM4hep](https://edm4hep.web.cern.ch/) ROOT file, simulated or reconstructed,
has to be converted first:

```bash
pip install uproot awkward numpy
python ColliderVis/Tools/edm4hep_to_json.py events.root out/   # out/event_0000.json, ...
```

It finds the collections by their type and prints which ones it used. `--event 3`
converts one event, `--tracks NAME` chooses a track collection, and `--field 5` sets
the solenoid field in tesla. A file without reconstructed tracks gets them from its
charged particles. LCIO files (`.slcio`) go through Key4hep's `lcio2edm4hep` first,
and files written as an RNTuple cannot be read.

To put MAIA on another page, copy the snippet under **Options → Put MAIA on your
own page**, or paste this:

```html
<iframe src="https://lawrenceleejr.github.io/ddgeoviztools/vr/?embed" title="MAIA, a muon collider detector, in 3D" loading="lazy" allow="fullscreen *; xr-spatial-tracking *" style="width:100%;max-width:720px;aspect-ratio:4/3;border:0"></iframe>
```

The magnets around the detector are the 10 TeV interaction region v09 from
[MINT](https://github.com/jchoi55/MINT) (MIT licence, © 2026 Matheus Hostert).

The models of the controllers in `web/public/vr/controllers/` and of the hands in `web/public/vr/hands/` are from the
[WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles) (npm package
`@webxr-input-profiles/assets` 1.0.20, MIT license, © 2019 Amazon; the license is beside them).

The NSF logo (`web/public/vr/nsf.png`) is the official full-color file from
[nsf.gov](https://www.nsf.gov/policies/brand), only made smaller. It must not be altered, and
needs NSF's permission for any use other than acknowledging its support.

The detector is described in [arXiv:2502.00181](https://arxiv.org/abs/2502.00181).

### A custom domain

The site works at the root of a domain without changes. For
`maia.muoncollider.us`: add a DNS `CNAME` record `maia` →
`lawrenceleejr.github.io`, set the domain under *Settings → Pages → Custom
domain*, and turn on *Enforce HTTPS* once GitHub offers it (WebXR needs HTTPS).
The old addresses then redirect.

```bash
cd web
npm ci
npm run vr:model    # data/output/*.gltf → public/vr/detector.bin (0.2 MB), src/vr/detector.json
npm run build
npm run vr:test     # drives the page through an emulated Quest 3, ~20 s
```

To try a local build on a headset, WebXR needs `localhost` or HTTPS. With the
headset on USB and developer mode on: `npm run preview`, then
`adb reverse tcp:4173 tcp:4173`, then open
`http://localhost:4173/ddgeoviztools/vr/` in the headset.

The panel shows the frame rate, and the page shows a summary of the last
session: frames per second, share of late frames, longest frame, and how far the
quality was reduced. That happens in small steps while the headset is under 70
frames a second.
