#!/usr/bin/env python3
"""MAIA for the AR viewer that iPhones and iPads have built in (Quick Look).

    pip install usd-core numpy pillow
    python make-usdz.py            # reads and writes ../public/vr

Safari there has no WebXR, but it opens a USDZ file over the camera's picture. That is a
still model, 60 cm long: the detector with its upper half off, as in a headset, and the
first example event in it. Its materials cannot run a program, so the layers of the
calorimeters, which detector.js draws in a shader, are a texture here."""
import gzip
import json
import pathlib
import tempfile

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdUtils, UsdValidation, Vt

HERE = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'vr'
SCALE = 1 / 20
CUT = 12  # of 24 sectors: the upper half
# As in detector.js: roughness, metalness, and a tint. The warm light of the page is in the tint here.
FINISH = {
    'beampipe': (0.20, 0.9, (0.95, 0.93, 0.90)), 'nozzle': (0.44, 0.45, (0.85, 0.80, 0.76)),
    'vertex': (0.24, 0.6, (1.00, 0.88, 0.76)), 'inner': (0.28, 0.5, (0.92, 0.80, 0.68)), 'outer': (0.30, 0.5, (0.86, 0.75, 0.65)),
    'solenoid': (0.27, 0.75, (1.05, 0.66, 0.46)), 'ecal': (0.38, 0.55, (0.78, 0.46, 0.33)),
    'hcal': (0.42, 0.5, (0.58, 0.42, 0.30)), 'yoke': (0.46, 0.35, (0.40, 0.35, 0.32)),
}
METALS = {'positive': 0xECBFA3, 'negative': 0xABC3E0, 'neutral': 0xC9C7C1, 'hit': 0xEDD2A4}
WIRE = 0.011  # m, the radius of a track: thicker than on the page, or it would be lost at this size
CUBE = 0.055  # m, the edge of a hit of 1 GeV

to_srgb = lambda c: np.clip(np.asarray(c), 0, 1) ** (1 / 2.2)
linear = lambda h: tuple(((h >> s & 255) / 255) ** 2.2 for s in (16, 8, 0))


def detector():
    """{(part, colour, line width): (points, normals, layer coordinate, triangles)}, without what is cut away."""
    info = json.loads((HERE / 'detector.json').read_text())
    data = gzip.decompress((HERE / 'detector.bin').read_bytes())
    n = info['vertices']
    v = np.frombuffer(data, np.dtype([('place', '<i2', 3), ('u', '<u2'), ('normal', 'i1', 3), ('_', 'u1'), ('rgb', 'u1', 3), ('line', 'u1'), ('part', 'u1'), ('at', 'u1'), ('next', 'u1'), ('__', 'u1', 5)]), n)
    tri = np.frombuffer(data, '<u4', info['indices'], n * info['stride']).reshape(-1, 3)
    ids = [g['id'] for g in info['groups']]
    solid = v['part'] == ids.index('nozzle')
    sector = v['at'] % 32
    kept = lambda s: (s % 24) >= CUT
    # A section face shows only where its own side is kept and the other is cut.
    seen = solid | (kept(sector) & ((v['next'] == 255) | ~kept(v['next'])))
    tri = tri[seen[tri].all(axis=1)]
    pos = np.maximum(v['place'] / 32767, -1) * info['extent']
    normal = v['normal'].astype(float)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
    u = v['u'] / 65535 * info['uMax']
    look = np.column_stack([v['part'], v['rgb'], v['line']])
    kinds, kind = np.unique(look[tri[:, 0]], axis=0, return_inverse=True)
    for k, (part, r, g, b, line) in enumerate(kinds):
        used, t = np.unique(tri[kind.ravel() == k], return_inverse=True)
        yield (ids[part], (r, g, b), line / 255), (pos[used], normal[used], u[used], t.reshape(-1, 3))


def tube(pts, radius, sides=6):
    pts = np.asarray(pts, float)
    pts = pts[np.r_[True, np.linalg.norm(np.diff(pts, axis=0), axis=1) > 1e-4]]
    if len(pts) < 2:
        return None
    way = np.gradient(pts, axis=0)
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    a = np.cross(way[0], np.eye(3)[np.argmin(np.abs(way[0]))])
    rings = []
    for w in way:  # carried along, so that the tube does not twist
        a = a - w * a.dot(w)
        a /= np.linalg.norm(a)
        b = np.cross(w, a)
        ang = np.arange(sides) / sides * 2 * np.pi
        rings.append(np.cos(ang)[:, None] * a + np.sin(ang)[:, None] * b)
    n = np.concatenate(rings)
    p = np.repeat(pts, sides, axis=0) + radius * n
    i = np.arange((len(pts) - 1) * sides)
    j = i // sides * sides + (i + 1) % sides
    t = np.concatenate([np.column_stack([i, j, i + sides]), np.column_stack([j, j + sides, i + sides])])
    return p, n, t


def event():
    e = json.loads((HERE / 'events' / 'event_0000.json').read_text())
    out = {k: [] for k in METALS}
    for t in e.get('tracks', []):
        q = t.get('charge', 0)
        out['positive' if q > 0 else 'negative' if q < 0 else 'neutral'].append(tube(np.array(t['points'])[:, :3] / 1000, WIRE))
    for p in e.get('mc_particles', []):
        if not p.get('charge') and p.get('vertex') and p.get('end_vertex'):
            out['neutral'].append(tube(np.array([p['vertex'][:3], p['end_vertex'][:3]]) / 1000, WIRE * 0.6))
    # A cube, six faces of their own.
    faces = [(s * np.eye(3)[a], np.roll(np.eye(3)[a], 1), np.roll(np.eye(3)[a], 2) * s) for a in range(3) for s in (1, -1)]
    cp = np.concatenate([[n - x - y, n + x - y, n + x + y, n - x + y] for n, x, y in faces]) / 2
    cn = np.concatenate([[n] * 4 for n, _, _ in faces])
    ct = np.concatenate([[[4 * f, 4 * f + 1, 4 * f + 2], [4 * f, 4 * f + 2, 4 * f + 3]] for f in range(6)])
    for h in e.get('calo_hits', []):
        out['hit'].append((np.array(h['position'][:3]) / 1000 + cp * CUBE * h['energy_gev'] ** (1 / 3), cn, ct))
    for name, parts in out.items():
        parts = [p for p in parts if p]
        if not parts:
            continue
        start = np.cumsum([0] + [len(p[0]) for p in parts])
        yield name, (np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), np.concatenate([p[2] + s for p, s in zip(parts, start)]))


def build(tmp):
    stage = Usd.Stage.CreateNew(str(tmp / 'maia.usdc'))
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    root = UsdGeom.Xform.Define(stage, '/MAIA')
    stage.SetDefaultPrim(root.GetPrim())
    triangles = 0

    def material(name, rough, metal, color=None, picture=None):
        m = UsdShade.Material.Define(stage, f'/MAIA/Materials/{name}')
        s = UsdShade.Shader.Define(stage, f'{m.GetPath()}/Surface')
        s.CreateIdAttr('UsdPreviewSurface')
        s.CreateInput('roughness', Sdf.ValueTypeNames.Float).Set(rough)
        s.CreateInput('metallic', Sdf.ValueTypeNames.Float).Set(metal)
        diffuse = s.CreateInput('diffuseColor', Sdf.ValueTypeNames.Color3f)
        if picture:
            st = UsdShade.Shader.Define(stage, f'{m.GetPath()}/Where')
            st.CreateIdAttr('UsdPrimvarReader_float2')
            st.CreateInput('varname', Sdf.ValueTypeNames.String).Set('st')
            tex = UsdShade.Shader.Define(stage, f'{m.GetPath()}/Layers')
            tex.CreateIdAttr('UsdUVTexture')
            tex.CreateInput('file', Sdf.ValueTypeNames.Asset).Set(picture)
            tex.CreateInput('wrapS', Sdf.ValueTypeNames.Token).Set('repeat')
            tex.CreateInput('wrapT', Sdf.ValueTypeNames.Token).Set('repeat')
            tex.CreateInput('sourceColorSpace', Sdf.ValueTypeNames.Token).Set('sRGB')
            tex.CreateInput('st', Sdf.ValueTypeNames.Float2).ConnectToSource(st.CreateOutput('result', Sdf.ValueTypeNames.Float2))
            diffuse.ConnectToSource(tex.CreateOutput('rgb', Sdf.ValueTypeNames.Float3))
        else:
            diffuse.Set(Gf.Vec3f(*map(float, color)))
        m.CreateSurfaceOutput().ConnectToSource(s.CreateOutput('surface', Sdf.ValueTypeNames.Token))
        return m

    def mesh(name, p, n, t, m, u=None):
        nonlocal triangles
        triangles += len(t)
        g = UsdGeom.Mesh.Define(stage, f'/MAIA/{name}')
        g.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(p.astype(np.float32)))
        g.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(n.astype(np.float32)))
        g.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
        g.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(t), 3, np.int32)))
        g.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(t.astype(np.int32).ravel()))
        g.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
        g.CreateDoubleSidedAttr(True)
        g.CreateExtentAttr(UsdGeom.PointBased.ComputeExtent(g.GetPointsAttr().Get()))
        if u is not None:
            st = UsdGeom.PrimvarsAPI(g).CreatePrimvar('st', Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex)
            st.Set(Vt.Vec2fArray.FromNumpy(np.column_stack([u, np.full(len(u), 0.5)]).astype(np.float32)))
        UsdShade.MaterialBindingAPI.Apply(g.GetPrim()).Bind(m)

    low = 0
    for k, ((part, rgb, line), (p, n, u, t)) in enumerate(detector()):
        rough, metal, tint = FINISH[part]
        color = (np.array(rgb) / 255) ** 2.2 * tint
        name = f'{part}_{k}'
        if line > 0.001:
            x = (np.arange(64) + 0.5) / 64
            row = np.where((x < line)[:, None], color * 0.28, color)
            Image.fromarray((to_srgb(np.tile(row, (8, 1, 1))) * 255 + 0.5).astype(np.uint8)).save(tmp / f'{name}.png', optimize=True)
            m = material(name, rough, metal, picture=f'{name}.png')
        else:
            m = material(name, rough, metal, color)
        mesh(name, p, n, t, m, u if line > 0.001 else None)
        low = min(low, p[:, 1].min())
    for name, (p, n, t) in event():
        mesh(f'event_{name}', p, n, t, material(f'event_{name}', 0.25, 0.8, linear(METALS[name])))
        low = min(low, p[:, 1].min())
    root.AddTranslateOp().Set(Gf.Vec3d(0, -low * SCALE, 0))  # it stands on the floor
    root.AddScaleOp().Set(Gf.Vec3f(SCALE))
    stage.GetRootLayer().Save()
    return triangles


with tempfile.TemporaryDirectory() as d:
    tmp = pathlib.Path(d)
    count = build(tmp)
    out = HERE / 'maia.usdz'
    assert UsdUtils.CreateNewARKitUsdzPackage(str(tmp / 'maia.usdc'), str(out))
    checks = UsdValidation.ValidationContext(UsdValidation.ValidationRegistry().GetOrLoadAllValidators())
    wrong = [e.GetMessage() for e in checks.Validate(Usd.Stage.Open(str(out)))]
    assert not wrong, wrong
    print(f'{out.name}: {count} triangles, {out.stat().st_size / 1e6:.1f} MB')
