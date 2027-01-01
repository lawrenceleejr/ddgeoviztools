# MAIA Detector Concept: the web page

One page, `vr/`, for phones, laptops and VR headsets, made with three.js and
Vite. The front page forwards to it. Live at
`https://lawrenceleejr.github.io/ddgeoviztools/`.

Typefaces are Inter Tight for headings, Inter for text and IBM Plex Mono for
numbers, all from Google Fonts and served from `public/fonts`.

## MAIA in VR (`/vr/`)

The geometry in `data/output/` has 1.9 M triangles, far more than a headset can
draw twice, 90 times a second.

- **Geometry is rebuilt, not decimated.** `scripts/build-vr-model.mjs` measures
  each solid in the glTF and writes the same solid with as few faces as it
  needs: 88 k triangles, 0.2 MB, one draw call. The export holds only the active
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
  hairline to each part; vertex and beam pipe appear only up close. The panel is text
  on one slab with round corners and a lit upper edge; a button has a faint ground, the
  choice in force a brighter one, and what is pointed at lights up.
- **The USMCC mark** (`public/vr/usmcc.png`) is the collaboration's own white
  logo from muoncollider.us/resources, with its empty margin trimmed. It is on the
  page and the panel.
- **The app icon** (`scripts/make-icon.mjs`) is the page's own detector, light and lens
  with the first example event. Only the solenoid, cut open, and the tracker are in it,
  since one outline is all that can be read at the size of a launcher; tracks are thirteen
  times as thick and hits are left out. The `mask` files have more room around it, for
  launchers that crop to a circle. A new drawing needs new file names: a browser that has
  installed the page looks for a new icon only at a new address.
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
- **One finger zooms as in a maps app:** a tap, then a touch that is held and dragged. Up comes closer on an iPhone
  and down does elsewhere, as in Apple's maps and in others. The tap before it does not move the focus.
- **The camera is heard, barely** (`src/vr/foley.js`): the ticking of a small gear in
  the lens for focus and zoom, and of a larger one when the page moves the camera.
  The ticks come faster as the movement does, over a faint, rough whirr; the pitch
  gives by 12 %. More sounds like an animal. A collision is a deep thud and, on an Android phone or a controller, a knock
  (`haptics.js`).
  In a headset the larger gear is heard while the right stick turns the detector, over passthrough.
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
  Phones stop it when the page is left and may start it again only from a touch, so every touch
  checks that it plays, and makes it anew if its clock stands still.
- **A physics run is real time** (`src/vr/run.js`): each process comes by chance at the rate read
  off Figure 2 of arXiv:2508.06239 at 10 TeV (Z, H, μμ, WW, WWZ, tt̄, HH, W̃- and H̃-like WIMPs), and only those have a thud.
  The events are made in the browser by the generator of the example files, one a frame, before they are needed.
  Several can be there at once, so each carries its own clock. The background loops in the shader
  and costs no upload. The hum is a square wave that is up a tenth of the time, a blip for each
  bunch. The crossing rate of 30 kHz (a 10 km ring) nine octaves down is a B♭. It stays on
  that note whatever the music does, because the rate does not change. Its harmonics that are 30 kHz a whole
  number of octaves down, from 469 Hz to 3750 Hz, are brought out.
- **The flat page keeps up with the screen** (`src/vr/pace.js`): all of it is drawn as long as 30 frames a second are
  left. Below 28 the light and dust in the air go first, with some samples of the blur and the glass of the options
  sheet. Only then is the picture behind the lens made of fewer pixels, in steps from 100 % to 42 % of the width, the last
  with plainer light. Labels are drawn on top at full size. More than 30 frames a second are spent
  on what went, within seconds. When a run stops or pauses, all of it is back at once. The lens stays: without it the whole screen would be drawn at full size again, which is slower.
  The options show the frames a second. `?lens` turns all of this off.
- **What stands still is drawn once** (`src/vr/plate.js`): the detector, the floor and the machine take about half of
  a frame. While the camera stands still they are copied, with their depth, and tracks, background and beams are
  drawn over the copy. A second copy keeps what each surface makes of light from the collision, so a flash is added
  to it and does not spoil it. Any change of the camera by more than a tenth of a pixel, or of anything these parts
  are drawn with, makes a new one. A still view and a moving one each keep their own pace.
- **Nothing is drawn when nothing moves** (`doze()` in `main.js`): a dozen frames a second for the dust, one without it.
  A new kind of movement on the page has to be added there.
- **The histogram** (`src/vr/histogram.js`) has a log scale, a count on each bar, and gaps in the bars for the
  powers of ten in place of grid lines. In a headset its numbers are quads from one texture of digits.
- **The ten example events are drawn, not simulated** (`src/vr/generate.js`, `scripts/make-events.mjs`):
  helices in 5 T and showers from textbook profiles, placed in MAIA's real
  dimensions. The page and the panel call them *generated sample*.
- **Options** (`src/vr/options.js`) are a column on a laptop and a sheet on a
  phone. The camera's view is offset so the detector sits in the middle of
  what is left. State lives in `App`; the headset panel and the options both
  only read it.
- **Words over the picture** have a soft shade behind them without an edge, so that their contrast stays above 4.5:1 over
  the calorimeters. They stand on the row at the bottom (`--foot`, its height as it is now). Labels are at least 11 px.
- **By keyboard:** Tab goes to the view first. There the arrows turn it and plus and minus zoom; after a click they change
  the event. When the page hides what the focus is on, `refocus()` moves it to the heading or button that comes next. The
  letters can be turned off in the options.
- **`?embed`** is the same page with everything but the detector, the mark, a
  link, a credit and *Full screen* taken away. It leaves the wheel and an upward
  swipe to the page around it, and stops drawing when scrolled out of view.
- **Paths are relative**, so one build works in a sub-path and at the root of
  maia.muoncollider.us, where `/` opens `/vr/`.
- **In a headset the tour's model** is 0.305 m below the user's eyes, measured when the
  tour starts and then left alone, so that it does not move as they lean.
- **The tour** (`tour.js`) is a table of stops and a function of time that gives,
  for each part, how far apart it is and how lit. The vertex shader moves the
  pieces: each vertex knows its stave (two of the 24 sectors) and its piece
  (barrel, either end, tracker layer), so the detector stays one draw call and
  nothing more is downloaded. On a screen the camera flies; in a headset only the
  model moves, because moving the viewer makes people ill.
- **The collision in a headset** (`src/vr/immerse.js`): nobody is moved through anything.
  The hall goes dark for a quarter of a second and the diagram is in front of the user;
  over passthrough it hangs in the room, without the void. The rig and the panel change
  scenes with it. The names are laid out as on the page, from between the eyes, and then
  stand in the room at the distance of their lines.
- **On entering a headset the collision waits** 2.5 s (`ARRIVE`), so that it is not over
  before the user has found the detector.
- **Nothing loads during a session.** Buffers, textures and shaders are on the
  GPU before the Enter buttons appear. A session runs at 72 Hz, which leaves 14 ms a
  frame for the light. Under 70 frames a second for 2 s running costs one small step
  (`STEPS` in `src/vr/stats.js`): more foveation, the plainer light of the
  flat page, simple light (no shafts, single-tap shadows). Seconds in which the light is gathered do not count. The size of the
  picture cannot change during a session, so the next one starts with a smaller picture
  and all of the light.
- **A headset gets more light than the page** (`uFine` 1.8). The key stands higher and has
  a cone, so parts throw shadows over one another; shadows soften with the distance to
  what throws them. When the detector has changed, `src/vr/bake.js` gathers into an
  80³ grid how much of the room each place can see (48 directions, one a frame) and
  the light thrown back by 384 lit points. That costs four texture reads a pixel.
  Metal reflects strip lights overhead, and tracks carry their
  own glow, as there is no pass over the finished picture.
- **The right stick** turns the user in VR, as in a first-person game: about the head, smoothly
  and at up to 1.9 rad/s. Over passthrough the room cannot turn, so there it turns the detector
  about the collision, at up to 1.3 rad/s, and every side of the event can be seen from one place.
- **The controllers look like the real ones** (`src/vr/controller.js`), at the grip pose and not
  along the ray. The scene has no lights that a standard material knows, so they carry a small
  picture of a ball in the same warm light. They are solid, but drawn after the panel and
  the labels, which have no depth. A Quest gets the model that it is likely to have
  while the page loads, and the list of profiles in the session decides. Until a model is
  there, or without one, a plain handle stands for it. Phones and desktops download nothing. Both
  hands are 12 draw calls an eye and about 9 k triangles, or 12 k on a Quest 2.
- **The panel can be put anywhere.** Its bar, or any part without a button, is held with
  the trigger, the grip or a pinch. By itself it stands clear of a table-top model.
  Over passthrough there is only the table-top scale. It opens with the upper half off
  and the cut 0.305 m under the user's eyes, measured when the session starts and again
  by **Recenter**, so it is right for someone sitting, too. The model is 0.8 m away, within
  reach without a step out of the headset's boundary.

- **Bare hands** (`src/vr/hand.js`): gray and plain, and gone beyond the wrist. Over the user's own room they are a hole in
  the picture, through which the real hands are seen. The menu comes to half the distance at half the size, so it looks
  the same and a forefinger reaches it. What is under the fingertip lights up, more so the closer it is, and a soft
  click says that it is pressed, as a hand feels nothing.
- **Tips at the controllers** (`src/vr/tips.js`): a controller held within half a meter of the eyes and near the
  middle of the view gets a few words for each button, with a hairline and one bend to it, as the detector's labels
  have. The rows are in the order in which the buttons are seen, so that no line crosses another. They go as soon as it
  is used or lowered.
- **The ride moves people** (`src/vr/ride.js`), which nothing else here does. So that it stays
  comfortable they stand on a platform with a rail, which keeps still around them. It
  goes straight ahead at about 1 m/s, starts and stops over 2.5 s, and does not turn: where the
  view has to turn it goes dark for 0.8 s and comes back the way they look. The eyes are always at
  the same place in the scene, however tall someone is and wherever the headset takes the floor to be.
  The plan is made from how long the captions take to read, 0.8 s and 0.36 s a word, and the diagram of the
  collision is slowed down to keep time with them. For people who asked for less motion it jumps.
- **Into the collision** the visitor does not move: everything grows around the collision point, 24 times
  in 6.5 s, by the same factor each second after a soft start. The platform keeps still around them.
- **The platform** is made of the same dark metal and lit by the same room as the detector. The
  marks on the rail are 3° apart, and the long ones 15°, which is a sector of the detector. Two lights run around in
  it while the captions are about the beams, and meet in front when the real ones do.

Budgets, checked by `npm run vr:test`: at most 9 draw calls and 200 k triangles
a view of the page, 64 draw calls for both eyes of a headset, 24 of them for the controllers, and under 2 ms of script a frame. The emulator (Meta's IWER) covers
sessions, poses, buttons and hands. It cannot measure the headset's GPU.

## Deploy

`.github/workflows/pages.yml` runs on every push that touches `web/`: it
installs, regenerates the detector model from `data/output/`, builds the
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
