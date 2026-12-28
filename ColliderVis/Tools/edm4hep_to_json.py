#!/usr/bin/env python3
"""
edm4hep_to_json.py — Convert EDM4hep ROOT files to per-event JSON.

Usage:
    python edm4hep_to_json.py <input.root> <output_dir/> [--event N] [--tracks NAME] [--field T]

Output:
    output_dir/event_NNNN.json  (one file per event, or only event N if --event given)

Takes simulated (ddsim) and reconstructed EDM4hep files, as podio writes them to
a TTree. Collections are recognised by their type, whatever they are called:
    tracks           one edm4hep::Track collection, drawn as helices through its
                     track states; without one, the charged MCParticles
    calorimeter hits every edm4hep::CalorimeterHit collection; without one, every
                     edm4hep::SimCalorimeterHit collection
    particles        MCParticles

JSON schema per event:
{
  "event_number": 42,
  "run_number": 1,
  "tracks": [
    { "points": [[x,y,z],...], "charge": 1.0, "momentum_gev": 15.3, "pdg": 211 }
  ],
  "calo_hits": [
    { "collection": "ECALBarrel", "position": [x,y,z], "energy_gev": 0.023 }
  ],
  "mc_particles": [
    { "vertex": [x,y,z], "end_vertex": [x,y,z], "momentum_gev": [px,py,pz],
      "pdg": 11, "charge": -1.0, "status": 1 }
  ]
}

All positions in mm.  Momenta in GeV/c.
"""

import argparse
import json
import math
import sys
from pathlib import Path

try:
    import uproot
except ImportError as e:
    print(f"ERROR: Missing dependency — {e}", file=sys.stderr)
    print("Install with:  pip install uproot awkward numpy", file=sys.stderr)
    sys.exit(1)

# Which track collection to use when there are several, the best first.
TRACKS = ["SiTracks_Refitted", "SelectedTracks", "FilteredTracks", "SiTracks"]
MC = "MCParticles"
FIELD = 5.0  # tesla, in MAIA's solenoid
TRACKER = (1500.0, 2300.0)  # radius and half length [mm] within which tracks curve
MIN_PT = 0.1  # GeV; softer truth particles only curl up near the beam
AT_IP, AT_LAST_HIT, AT_CALORIMETER = 1, 3, 4  # edm4hep::TrackState::location
STEP = 25.0  # mm between the points of a track
CHUNK = 50  # events read at a time


def finite(*values) -> bool:
    return all(math.isfinite(v) for v in values)


class Events:
    """The events tree, read some events at a time."""

    def __init__(self, tree):
        self.tree = tree
        self.keys = set(tree.keys())
        self.cache = {}
        self.start = 0

    def has(self, coll: str, *members: str) -> bool:
        return all(f"{coll}/{coll}.{m}" in self.keys for m in members)

    def collections(self, *members: str) -> list[str]:
        tops = [k for k in self.tree.keys() if "/" not in k and not k.startswith("_")]
        return [k for k in tops if self.has(k, *members)]

    def rows(self, coll: str, event: int, *members: str) -> list[tuple]:
        """One tuple of the given members for each object of the collection."""
        start = event - event % CHUNK
        if start != self.start:
            self.cache, self.start = {}, start
        columns = []
        for m in members:
            key = f"{coll}/{coll}.{m}"
            if key not in self.cache:
                self.cache[key] = self.tree[key].array(entry_start=start, entry_stop=start + CHUNK)
            columns.append(self.cache[key][event - start].tolist())
        return list(zip(*columns))


def helix(start, phi, omega, tan_l, end=None) -> list[list[float]]:
    """Points along a helix from `start` to near `end`, or to the edge of the tracker.

    `omega` is the signed curvature [1/mm] and `phi` the direction at the start,
    as in edm4hep::TrackState: a positive charge turns clockwise about +z.
    """
    x0, y0, z0 = start
    w = omega if abs(omega) > 1e-9 else 1e-9

    def at(s):
        a = phi - w * s
        return [x0 + (math.sin(phi) - math.sin(a)) / w, y0 + (math.cos(a) - math.cos(phi)) / w, z0 + tan_l * s]

    radius, half = TRACKER
    turn = 2 * math.pi / abs(w)
    length = min(turn, 2 * radius * 3)
    if end:
        # The chord gives the arc up to whole turns and the far side; z tells them apart.
        chord = math.hypot(end[0] - x0, end[1] - y0)
        near = 2 / abs(w) * math.asin(min(1.0, chord * abs(w) / 2))
        arcs = [near] + [k * turn + s for k in range(4) for s in (turn - near, turn + near)]
        length = min(arcs, key=lambda s: abs(at(s)[2] - end[2]))
    n = max(2, min(400, math.ceil(math.hypot(1, tan_l) * length / STEP)))
    points = []
    for i in range(n + 1):
        p = at(length * i / n)
        if points and (math.hypot(p[0], p[1]) > radius or abs(p[2]) > half) and not end:
            break
        points.append([round(c, 1) for c in p])
    return points


def pt_of(omega: float, field: float) -> float:
    return 0.000299792458 * field / abs(omega) if omega else 0.0


def reco_tracks(events: Events, coll: str, event: int, field: float) -> list[dict]:
    states = events.rows(
        f"_{coll}_trackStates", event, "location", "D0", "phi", "omega", "Z0", "tanLambda",
        "referencePoint.x", "referencePoint.y", "referencePoint.z")
    tracks = []
    for begin, stop in events.rows(coll, event, "trackStates_begin", "trackStates_end"):
        mine = {s[0]: s for s in reversed(states[begin:stop]) if finite(*s)}
        if not mine:
            continue
        _, d0, phi, omega, dz, tan_l, x, y, z = mine.get(AT_IP) or next(reversed(mine.values()))
        last = mine.get(AT_CALORIMETER) or mine.get(AT_LAST_HIT)
        start = (x - d0 * math.sin(phi), y + d0 * math.cos(phi), z + dz)
        tracks.append({
            "points": helix(start, phi, omega, tan_l, last and last[6:9]),
            "charge": math.copysign(1.0, omega),
            "momentum_gev": round(pt_of(omega, field) * math.hypot(1, tan_l), 4),
            "pdg": 0,  # not known for a reconstructed track
        })
    return tracks


def truth_tracks(particles: list[dict], field: float) -> list[dict]:
    """Charged particles as tracks, for a file that has only been simulated."""
    radius, half = TRACKER
    tracks = []
    for p in particles:
        (x, y, z), (px, py, pz), q = p["vertex"], p["momentum_gev"], p["charge"]
        pt = math.hypot(px, py)
        if not q or p["status"] > 1 or pt < MIN_PT or math.hypot(x, y) > radius or abs(z) > half:
            continue
        end = p["end_vertex"]
        inside = math.hypot(end[0], end[1]) < radius and abs(end[2]) < half
        if math.dist(end, p["vertex"]) < 1:
            continue
        tracks.append({
            "points": helix((x, y, z), math.atan2(py, px), 0.000299792458 * field * q / pt, pz / pt, end if inside else None),
            "charge": q,
            "momentum_gev": round(math.hypot(pt, pz), 4),
            "pdg": p["pdg"],
        })
    return [t for t in tracks if len(t["points"]) > 1]


def calo_hits(events: Events, collections: list[str], event: int) -> list[dict]:
    return [
        {"collection": c, "position": [round(v, 1) for v in (x, y, z)], "energy_gev": round(e, 7)}
        for c in collections
        for e, x, y, z in events.rows(c, event, "energy", "position.x", "position.y", "position.z")
        if finite(e, x, y, z) and e > 0
    ]


def mc_particles(events: Events, event: int) -> list[dict]:
    if not events.has(MC, "PDG"):
        return []
    rows = events.rows(
        MC, event, "vertex.x", "vertex.y", "vertex.z", "endpoint.x", "endpoint.y", "endpoint.z",
        "momentum.x", "momentum.y", "momentum.z", "PDG", "charge", "generatorStatus")
    return [
        {"vertex": r[0:3], "end_vertex": r[3:6], "momentum_gev": r[6:9], "pdg": r[9], "charge": r[10], "status": r[11]}
        for r in rows if finite(*r)
    ]


def choose_tracks(events: Events, wanted: str | None) -> str | None:
    found = [c for c in events.collections("trackStates_begin") if events.has(f"_{c}_trackStates", "omega")]
    if wanted:
        if wanted not in found:
            sys.exit(f"ERROR: No track collection '{wanted}'. This file has: {', '.join(found) or 'none'}")
        return wanted
    return next((c for c in TRACKS if c in found), found[0] if found else None)


def main():
    parser = argparse.ArgumentParser(description="Convert an EDM4hep ROOT file to per-event JSON files.")
    parser.add_argument("input", help="Input .root file")
    parser.add_argument("output_dir", help="Directory for output event_NNNN.json files")
    parser.add_argument("--event", type=int, default=None, help="Convert only this event index (0-based)")
    parser.add_argument("--tracks", default=None, metavar="NAME", help="The track collection to use")
    parser.add_argument("--field", type=float, default=FIELD, metavar="T",
                        help=f"Solenoid field in tesla (default {FIELD:g})")
    args = parser.parse_args()

    source = Path(args.input)
    if not source.exists():
        sys.exit(f"ERROR: Input file not found: {source}")
    try:
        root = uproot.open(str(source))
    except Exception as e:
        sys.exit(f"ERROR: Cannot open ROOT file: {e}")
    if "events" not in root:
        sys.exit(f"ERROR: No 'events' tree in {source}, so not an EDM4hep file. It has: {', '.join(root.keys())}")
    tree = root["events"]
    if not isinstance(tree, uproot.TTree):
        sys.exit("ERROR: This file stores its events as an RNTuple; only a TTree can be read.")

    events = Events(tree)
    total = tree.num_entries
    tracks_from = choose_tracks(events, args.tracks)
    # Both kinds have these; only a reconstructed hit has an error on its energy.
    cells = events.collections("cellID", "energy", "position.x")
    calo = [c for c in cells if events.has(c, "energyError")] or cells
    print(f"{total} events in {source}")
    print(f"Tracks: {tracks_from or f'charged {MC}'}")
    print(f"Calorimeter hits: {', '.join(calo) or 'none'}")
    if not (tracks_from or calo or events.has(MC, "PDG")):
        sys.exit("ERROR: No tracks, calorimeter hits or MCParticles in this file.")

    if args.event is not None and not 0 <= args.event < total:
        sys.exit(f"ERROR: Event {args.event} is out of range ({total} events)")
    chosen = range(total) if args.event is None else [args.event]
    out = Path(args.output_dir)
    out.mkdir(parents=True, exist_ok=True)

    for n, i in enumerate(chosen, 1):
        header = events.rows("EventHeader", i, "eventNumber", "runNumber") if events.has("EventHeader", "eventNumber") else []
        number, run = header[0] if header else (i, 0)
        particles = mc_particles(events, i)
        data = {
            "event_number": number,
            "run_number": run,
            "tracks": reco_tracks(events, tracks_from, i, args.field) if tracks_from else truth_tracks(particles, args.field),
            "calo_hits": calo_hits(events, calo, i),
            "mc_particles": particles,
        }
        path = out / f"event_{i:04d}.json"
        path.write_text(json.dumps(data, separators=(",", ":")))
        if n % 10 == 0 or len(chosen) <= 20:
            print(f"  {n}/{len(chosen)}  {path.name}: {len(data['tracks'])} tracks, "
                  f"{len(data['calo_hits'])} calorimeter hits, {len(particles)} particles")
    print(f"Done: {len(chosen)} event(s) in {out}")


if __name__ == "__main__":
    main()
