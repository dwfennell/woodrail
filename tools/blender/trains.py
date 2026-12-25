"""
The game's engines, wagons and coaches, in the style of wooden toy trains: chunky lacquered bodies with every edge
rounded, on a natural beech chassis with red wheels and a round magnet at each end.

    npm run models     # builds every model file (with `python3`, or $BLENDER_PYTHON), then compresses them

Writes tools/blender/trains.blend (every model laid out side by side) and tools/blender/out/trains.glb: one node per
car and look (`engine-classic`, `passenger-sleeper`, ...), facing +x, centred on its axles, y = 0 at the track base.
Each has four wheels (`wheel_0`..`wheel_3`, centred on their axles) and engines a `lamp`. Sizes match
src/sim/cars.ts; the deck heights match src/render/train-models.ts (DECK, TIMBER_DECK).
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import toy  # noqa: E402
from toy import arch_roof, ball, box, cut, recess, cutter_box, cutter_boxes, cutter_cylinder, cylinder, dome, lathe, lumps, moving, paint  # noqa: E402

W = 32.0
WHEEL_R = 6.5
WHEEL_W = 4.5
GROOVE_SPACING = 26.0
AXLE_Z = 15.0
DECK = 19.0  # centre of the chassis slab
TOP = DECK + 4  # top of the chassis slab: bodies sit here

RED = "#c8442f"
BLUE = "#2f6db5"
GREEN = "#2d6b3f"
YELLOW = "#e6b52c"
CREAM = "#f0ebe0"
NIGHT = "#1f3f73"
CLARET = "#7a2a3a"
BROWN = "#7a4a2a"
DARK = "#2a2b2e"
GREY = "#8d8f93"
WHEEL = "#b8432f"
PANE = "#a9cfe6"
GOODS = "#1f4a2e"
EXPRESS = "#1f5aa6"
MAROON = "#6e1f2e"
MAROON_ROOF = "#4a1823"
GOLD = "#d9a93a"
LIT = "#f3d27a"
CURTAIN = "#b0303f"
TAIL = "#d6281f"

SPECS = {"engine": (96, 20), "hopper": (80, 18), "passenger": (88, 18), "caboose": (76, 18), "timber": (84, 18)}


BRASS = "lacquer fixed #d9a93a"


def ring(r, x, z, w=0.7, proud=0.8):
    """A thin brass ring round a boiler."""
    lathe(BRASS, [(r - 0.2, -w), (r + proud * 0.7, -w), (r + proud, 0), (r + proud * 0.7, w), (r - 0.2, w)], (x, 0, z), "X", 40)


def lining(x, y, z, w, h, t=0.55):
    """A fine gold line painted as a rectangle on a side at `y`."""
    for s in (-1, 1):
        for e in (-1, 1):
            box(BRASS, (w, 0.5, t), (x, s * y, z + e * h / 2), r=0)
            box(BRASS, (t, 0.45, h), (x + e * w / 2, s * y, z), r=0)


def planks(body, x0, x1, half_width, z, h, pitch=3.4):
    """Fine upright grooves carved into both sides of a body, as tongue-and-groove boards."""
    n = int((x1 - x0) / pitch)
    p = (x1 - x0) / n
    recess(body, cutter_boxes([((0.5, 1.0, h), (x0 + p * i, s * half_width, z)) for i in range(n + 1) for s in (-1, 1)]))


def sills(panes, half_width, mat):
    for x, z, w, h in panes:
        for s in (-1, 1):
            box(mat, (w + 3.4, 1.9, 1.0), (x, s * (half_width + 0.5), z - h / 2 - 1.3), r=0.25, seg=1)


def rivets(points, r=0.55, mat=BRASS):
    """Brass rivet heads at `points`, half sunk."""
    for p in points:
        ball(mat, r, p, 6)


def side_rivets(xs, z, y, r=0.55):
    rivets([(x, s * y, z) for x in xs for s in (-1, 1)], r)


def spread(a, b, n):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def battens(xs, span, rise, thick, z, mat, w=1.1):
    """Slim battens over an arched roof."""
    for x in xs:
        arch_roof(mat, w, span + 0.5, rise, thick + 0.7, (x, 0, z), r=0.2, seg=12)


def spokes(obj, r, hw, n=8):
    import bmesh
    from mathutils import Matrix, Vector
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for k in range(n):
        v = bmesh.ops.create_cube(bm, size=1.0)["verts"]
        bmesh.ops.scale(bm, vec=Vector((r - 2.2, 2 * hw - 1.0, 1.0)), verts=v)
        bmesh.ops.translate(bm, vec=Vector(((r - 2.2) / 2 + 0.4, 0, 0)), verts=v)
        bmesh.ops.rotate(bm, verts=v, matrix=Matrix.Rotation(2 * math.pi * k / n, 3, "Y"))
    bm.to_mesh(obj.data)
    bm.free()
    return obj


# ——— Running gear, shared by every car ———


def running_gear(L, inset, mid=False):
    """
    A beech slab with an arch over each wheel, four red wheels with domed hubs (six with `mid`: a pair at the middle
    too), and a magnet coupler at each end.
    """
    chassis = box("wood", (L - 6, W - 2, 8), (0, 0, DECK), r=2.2, miter="MITER_SHARP")
    ax = L / 2 - inset
    axles = (-ax, 0, ax) if mid else (-ax, ax)
    inner = GROOVE_SPACING / 2 - WHEEL_W / 2 - 1.5
    depth = W / 2 - inner + 2
    for x in axles:
        for s in (-1, 1):
            cut(chassis, cutter_cylinder(WHEEL_R + 1.5, depth, (x, s * (inner + depth / 2), AXLE_Z), "Y", 18))
    r, hw = WHEEL_R, WHEEL_W / 2
    profile = [(0.0, -hw + 1.7), (r - 2.0, -hw + 1.7), (r - 1.6, -hw), (r - 0.4, -hw + 0.3), (r, -hw + 1.0), (r, hw - 1.0), (r - 0.4, hw - 0.3), (r - 1.6, hw), (r - 2.0, hw - 1.7), (0.0, hw - 1.7)]
    i = 0
    for x in (ax, -ax, 0) if mid else (ax, -ax):
        for y in (GROOVE_SPACING / 2, -GROOVE_SPACING / 2):
            moving(spokes(lathe(paint(WHEEL), profile, (x, y, AXLE_Z), "Y", 24, f"wheel_{i}"), r, hw))
            s = 1 if y > 0 else -1
            hub = [(1.9, 0), (1.9, 1.0), (1.3, 1.9), (0.0, 2.2)]
            if s < 0:
                hub = [(rr, -h) for rr, h in reversed(hub)]
            lathe("nickel", hub, (x, y + s * (hw - 0.6), AXLE_Z), "Y", 10)
            i += 1
    for s in (-1, 1):
        box("wood", (8, 6, 4), (s * (L / 2 - 6), 0, DECK), r=0.8, seg=1)
        # Neck set into the beam, rolled rim, flat contact face halfway across the 2 mm coupling gap.
        magnet = [(2.2, -4.5), (2.2, -2.7), (4.4, -2.7), (5, -2.1), (5, 0.25), (4.5, 1)]
        if s < 0:
            magnet = [(rr, -h) for rr, h in reversed(magnet)]
        lathe("nickel", magnet, (s * L / 2, 0, DECK), "X", 18)


def window_frame(color, x, y, z, w, h):
    """
    A frame round a pane `w` by `h` on a side at `y`: four plain strips, a lip over the pane's edge (the uprights a
    little thinner and narrower than the rails they run into, so no two faces share a plane).
    """
    for e in (-1, 1):
        box(paint(color), (w + 2, 0.8, 1.2), (x, y, z + e * (h / 2 + 0.4)), r=0)
        box(paint(color), (1.1, 0.7, h), (x + e * (w / 2 + 0.35), y, z), r=0)


def side_windows(body, panes, half_width, depth=1.2, color=PANE, frame=None):
    """
    Set printed panes into shallow recesses on both sides of `body`: panes are (x, z, w, h). With `frame` (a colour),
    each in a frame standing a little proud of the body, its lip over the recess's edge.
    """
    if not panes:
        return
    if frame:
        for x, z, w, h in panes:
            for s in (-1, 1):
                window_frame(frame, x, s * (half_width + 0.1), z, w, h)
    recess(body, cutter_boxes([((w, depth * 2, h), (x, s * half_width, z)) for x, z, w, h in panes for s in (-1, 1)]))
    for x, z, w, h in panes:
        for s in (-1, 1):
            # Half sunk into the recess floor, its face 0.5 mm proud of it.
            box(paint(color), (w - 0.2, 1.0, h - 0.2), (x, s * (half_width - depth), z), r=0)


def end_windows(body, panes, x_face, depth=1.2, color=PANE):
    """Panes set into the front or back face at x = `x_face`: panes are (y, z, w, h)."""
    s = 1 if x_face > 0 else -1
    recess(body, cutter_boxes([((depth * 2, w, h), (x_face, y, z)) for y, z, w, h in panes]))
    for y, z, w, h in panes:
        box(paint(color), (1.0, w - 0.2, h - 0.2), (x_face - s * depth, y, z), r=0)


def lamp(at):
    """The lamp on a cab roof: a dark base and the bulb that glows to show the lever."""
    lathe("metal", [(0.0, 0), (2.6, 0), (2.6, 1.6), (0.0, 1.6)], at, "Z", 16)
    prof = [(0.0, 0)] + [(3.2 * math.sin(math.pi * k / 8), 3.2 - 3.2 * math.cos(math.pi * k / 8)) for k in range(1, 8)] + [(0.0, 6.4)]
    moving(lathe("lamp", prof, (at[0], at[1], at[2] + 0.8), "Z", 20, "lamp"))


def cab(color, x0, x1, height, roof_color, wall=2.4, spectacles=True, roof_overhang=4):
    """An engine's cab: open at the back, a window cut through each side, round spectacles in front, an arched roof."""
    length = x1 - x0
    top = TOP + height
    c = box(paint(color), (length, W, height), ((x0 + x1) / 2, 0, TOP + height / 2), r=2.5)
    cut(
        c,
        cutter_box((length, W - 2 * wall, height - 4), ((x0 + x1) / 2 - wall, 0, TOP + height / 2 + 2.01)),
        cutter_box((length * 0.52, W + 4, 11), ((x0 + x1) / 2 - 1, 0, top - 10)),
    )
    for s in (-1, 1):
        box(paint(PANE), (length * 0.52, 0.6, 11), ((x0 + x1) / 2 - 1, s * (W / 2 - wall + 0.4), top - 10), r=0)
    if spectacles:
        for s in (-1, 1):
            cut(c, cutter_cylinder(3.4, 8, (x1, s * 9.5, top - 8), "X", 24))
            lathe(paint(PANE), [(0.0, 0), (3.5, 0), (3.5, 0.6), (0.0, 0.6)], (x1 - wall + 0.3, s * 9.5, top - 8), "X", 24)
    box("metal", (length - wall - 1, W - 2 * wall - 0.4, 1.2), ((x0 + x1) / 2 - wall / 2, 0, TOP + 2.6), r=0.3, seg=1)
    mid = (x0 + x1) / 2
    lining(mid, W / 2 + 0.05, TOP + (height - 17) / 2 + 0.8, length - 7, height - 21)
    for s in (-1, 1):
        box(BRASS, (length * 0.52 + 4, 1.8, 1.1), (mid - 1, s * (W / 2 + 0.5), top - 16.4), r=0.25, seg=1)
    arch_roof(paint(roof_color), length + 2 * roof_overhang, W + 7, 3.5, 2.6, ((x0 + x1) / 2 - 2, 0, top - 1.4))
    rl = length + 2 * roof_overhang
    battens([mid - 2 + rl * f for f in (-0.44, -0.15, 0.15, 0.44)], W + 7, 3.5, 2.6, top - 1.4, paint(roof_color))
    return top + 3.5 + 1


def boiler(color, band, x0, x1, r, z, front="metal", bands=2):
    """A boiler along X from x0 to x1, a domed smokebox door at the front and lacquered bands round it."""
    lathe(paint(color), [(r, 0), (r, x1 - x0)], (x0, 0, z), "X", 40)
    for k in range(bands):
        bx = x0 + (x1 - x0) * (0.3 + 0.42 * k / max(1, bands - 1))
        prof = [(r - 0.2, -1.8), (r + 0.7, -1.6), (r + 1.3, -0.8), (r + 1.4, 0), (r + 1.3, 0.8), (r + 0.7, 1.6), (r - 0.2, 1.8)]
        lathe(paint(band), prof, (bx, 0, z), "X", 40)
        for e in (-1, 1):
            ring(r, bx + e * 2.5, z)
    door = [(r + 0.4, 0), (r + 0.4, 1.4), (r - 0.6, 2.3), (r - 1.8, 2.5), (r * 0.62, 3.6), (r * 0.3, 4.3), (0, 4.5)]
    lathe(front, door, (x1, 0, z), "X", 40)
    ring(r + 0.1, x1 - 0.6, z, 0.8, 0.9)
    for k in range(12):
        a = 2 * math.pi * (k + 0.5) / 12
        ball(BRASS, 0.75, (x1 + 2.2, (r - 1.7) * math.cos(a), z + (r - 1.7) * math.sin(a)), 8)
    # The smokebox door's handle.
    box(BRASS, (1.4, 1.4, 6), (x1 + 4.6, 0, z), r=0.5)


def handrails(x0, x1, r, z, height=4):
    """A rail along each side of the boiler on two stanchions, `height` above its centre line."""
    for s in (-1, 1):
        lathe(BRASS, [(0.7, 0), (0.7, x1 - x0)], (x0, s * (r + 1.6), z + height), "X", 10)
        for hx in (x0 + 4, x1 - 4):
            box("metal", (1.0, 2.4, 1.0), (hx, s * (r + 0.6), z + height), r=0.3)


def chimney(x, base_z, height=17.8, color="metal"):
    h = height
    prof = [(0.0, 0), (7.0, 0), (5.2, 2.0), (4.3, 4.0), (4.0, h * 0.5), (4.2, h * 0.73), (5.7, h * 0.85), (6.5, h * 0.94), (6.3, h), (4.6, h + 0.2), (3.4, h * 0.91), (0.0, h * 0.91)]
    lathe(color, prof, (x, 0, base_z), "Z", 32)
    lathe(BRASS, [(5.5, h * 0.86), (6.6, h * 0.88), (7.1, h * 0.94), (6.9, h + 0.1), (5.6, h + 0.5), (4.6, h + 0.3)], (x, 0, base_z), "Z", 32)


def steam_dome(x, base_z, color, r=6.0, h=10.5):
    prof = [(0.0, 0), (r + 2, 0), (r + 0.4, 1.6), (r - 0.6, 3.4), (r - 0.8, h * 0.57), (r - 1.4, h * 0.8), (r - 2.8, h * 0.93), (1.4, h * 0.99), (0.0, h)]
    lathe(paint(color), prof, (x, 0, base_z), "Z", 32)
    lathe(BRASS, [(r - 0.4, 2.4), (r + 0.5, 2.7), (r + 0.5, 3.7), (r - 0.4, 4.0)], (x, 0, base_z), "Z", 32)
    lathe(BRASS, [(0.0, h - 0.4), (1.7, h - 0.3), (1.2, h + 0.7), (1.5, h + 1.6), (0.0, h + 2.2)], (x, 0, base_z), "Z", 16)


def buffer_beam(L, color):
    box(paint(color), (4, W, 8), (L / 2 - 9, 0, DECK - 1), r=1.2)
    for s in (-1, 1):
        lathe("metal", [(0.0, 0), (1.6, 0), (1.6, 3.0), (2.8, 3.4), (2.8, 4.4), (0.0, 4.6)], (L / 2 - 7, s * 10, DECK + 1), "X", 16)


def cylinders(wheel_x, x=39.5, length=8):
    """
    A steam engine's cylinders: one each side ahead of its front wheels (at `wheel_x`), outside the frame and clear of
    the buffer beam, a piston rod back from each to a crosshead on the wheel's hub.
    """
    for s in (-1, 1):
        y = s * 19
        lathe("metal", [(0.0, 0), (2.3, 0), (2.8, 0.5), (2.8, length - 0.5), (2.3, length), (0.0, length)], (x - length / 2, y, AXLE_Z), "X", 16)
        box("metal", (6, 3.2, 2.4), (x, s * 16.6, AXLE_Z + 1.5), r=0.4, seg=1)
        # (A lathe, not `toy.bar`: a bar lying exactly along x has no turn to be given.)
        lathe("metal", [(0.6, 0), (0.6, x - length / 2 - wheel_x)], (wheel_x, y, AXLE_Z), "X", 8)
        box("metal", (2.2, 2.6, 2.2), (wheel_x, s * 18, AXLE_Z), r=0.4, seg=1)


def buffers(L, ends=(-1, 1)):
    """A round-headed buffer each side of each end (or of `ends`: 1 the front) of a car, on its chassis's end."""
    for e in ends:
        prof = [(0.0, 0), (1.2, 0), (1.2, 2.6), (2.3, 2.9), (2.3, 3.9), (0.0, 4.1)]
        if e < 0:
            prof = [(r, -h) for r, h in reversed(prof)]
        for s in (-1, 1):
            lathe("metal", prof, (e * (L / 2 - 4.6), s * 10, DECK + 0.5), "X", 10)


def under_box(x=0.0, length=18):
    """The dark box slung under a wagon between its wheels (a coach's batteries, a wagon's brake gear)."""
    box(paint(DARK), (length, 18, 4), (x, 0, 13.2), r=0.8, seg=1)


def step(x, w=9):
    """A dark step under a door in each side, on the chassis's edge."""
    for s in (-1, 1):
        box(paint(DARK), (w, 3.2, 1.2), (x, s * 16.9, TOP - 1.1), r=0.3, seg=1)


def gangways(bl, h):
    """The dark corridor connection on each end of a coach's body, under its roof's overhang."""
    for e in (-1, 1):
        box(paint(DARK), (2.6, 13, h - 8), (e * (bl / 2 + 0.9), 0, TOP + (h - 8) / 2 + 0.4), r=0.6, seg=1)


def coach_fittings(L, bl, h):
    buffers(L)
    under_box()
    gangways(bl, h)


def caboose_fittings(L, bl, h, trim):
    """
    What makes a caboose's ends: buffers, a door in each end with a pane, a railing across each end platform, a red
    tail lamp each side of the back, and the box under it.
    """
    buffers(L)
    under_box()
    for e in (-1, 1):
        box(paint(trim), (0.9, 9, h - 7), (e * (bl / 2 + 0.25), 0, TOP + (h - 7) / 2 + 1.5), r=0.4, seg=1)
        box(paint(PANE), (0.6, 5, 7), (e * (bl / 2 + 0.55), 0, TOP + h * 0.62), r=0)
        for s in (-1, 1):
            box("metal", (0.8, 0.8, 12.4), (e * (bl / 2 + 2), s * 13, TOP + 5.2), r=0)
        box("metal", (0.8, 26.8, 0.8), (e * (bl / 2 + 2), 0, TOP + 10.6), r=0)
    for s in (-1, 1):
        ball(paint(TAIL), 1.3, (-(bl / 2 + 0.6), s * 12, TOP + 17), 8)


# ——— Engines ———


def headlight(x, y, z, facing=1):
    """A round headlight on an end face at `x`, looking along `facing` x: a dark rim and a warm lens."""
    rim = [(0.0, 0), (2.4, 0), (2.4, 1.0), (0.0, 1.0)]
    lens = [(0.0, 0), (1.7, 0), (1.7, 0.5), (0.0, 0.5)]
    if facing < 0:
        rim = [(r, -h) for r, h in reversed(rim)]
        lens = [(r, -h) for r, h in reversed(lens)]
    lathe("metal", rim, (x - facing * 0.3, y, z), "X", 12)
    lathe(paint(LIT), lens, (x + facing * 0.6, y, z), "X", 10)


def engine_classic():
    L = 96
    running_gear(L, 20)
    bz = TOP + 12.5
    boiler(GREEN, RED, -10, 42, 12.5, bz)
    handrails(-6, 32, 12.5, bz)
    box(paint(GREEN), (44, 18, 12.5), (18, 0, TOP + 6.25), r=1.5)
    lining(18, 9.05, TOP + 5.2, 36, 6)
    chimney(30, bz + 10)
    steam_dome(16, bz + 10, RED)
    lathe(paint(RED), [(0.0, 0), (2.2, 0), (1.2, 1.2), (1.1, 4.5), (1.8, 5.2), (1.8, 6.6), (0.0, 7.0)], (-6, 0, bz + 11.5), "Z", 16)
    roof = cab(GREEN, -44, -12, 32, RED)
    lamp((-30, 0, roof))
    buffer_beam(L, RED)
    cylinders(28)


def engine_goods():
    """
    A heavy goods engine: a six-wheeler in dark green with a long boiler, black smokebox and chimney, a cab, and a coal
    tender behind it heaped with coal, a black running plate along each side and a red buffer beam.
    """
    L = 96
    running_gear(L, 15, mid=True)
    bz = TOP + 12.5
    green = GOODS
    boiler(green, RED, -6, 42, 12.5, bz)
    handrails(-2, 34, 12.5, bz)
    box(paint(green), (48, 18, 12.5), (18, 0, TOP + 6.25), r=1.5)
    for s in (-1, 1):
        box(paint(DARK), (90, 3, 1.8), (0, s * (W / 2 - 0.6), TOP + 0.9), r=0.5, seg=1)
    chimney(34, bz + 10, 15)
    steam_dome(18, bz + 10, green, 6.5, 10)
    lathe(paint(RED), [(0.0, 0), (2.2, 0), (1.2, 1.2), (1.1, 4.5), (1.8, 5.2), (1.8, 6.6), (0.0, 7.0)], (4, 0, bz + 11.5), "Z", 16)
    roof = cab(green, -30, -6, 30, DARK)
    lamp((-18, 0, roof))
    # The tender: a bunker behind the cab with a red band, heaped with coal.
    box(paint(green), (16, W, 22), (-39, 0, TOP + 11), r=2.2)
    box(paint(RED), (16.6, W + 0.6, 2.4), (-39, 0, TOP + 19), r=0.8, seg=1)
    lining(-39, W / 2 + 0.05, TOP + 9, 11, 13)
    side_rivets(spread(-45, -33, 5), TOP + 19, W / 2 + 0.3)
    rivets([(-47.2, y, TOP + 19) for y in spread(-13, 13, 6)])
    side_rivets(spread(-28, 42, 15), TOP + 0.9, W / 2 + 0.9, 0.45)
    box("coal", (13, W - 4, 2), (-39, 0, TOP + 21.6), r=0.4, seg=1)
    lumps("coal", (-39, 0, TOP + 22), (12, W - 7, 6), count=16, lump=5.0, seed=3, subdivisions=0)
    buffer_beam(L, RED)
    cylinders(33)


def engine_tank():
    L = 96
    running_gear(L, 20)
    bz = TOP + 13
    boiler(BLUE, RED, -10.6, 38, 11, bz, bands=1)
    lathe(paint(RED), [(0.0, 0), (2.2, 0), (1.2, 1.2), (1.1, 4.5), (1.8, 5.2), (1.8, 6.6), (0.0, 7.0)], (-6, 0, bz + 10), "Z", 16)
    for s in (-1, 1):
        t = box(paint(BLUE), (40, 9, 18), (11, s * (W / 2 - 4.5), TOP + 9), r=2.8)
        box(paint(RED), (41, 10, 2.6), (11, s * (W / 2 - 4.5), TOP + 18.6), r=1.2)
    lining(11, W / 2 + 0.05, TOP + 8.6, 33, 11)
    chimney(29, bz + 8.5, 19)
    steam_dome(10, bz + 8.5, YELLOW, 5.5, 10)
    roof = cab(BLUE, -43, -10.6, 30, RED)
    lamp((-29, 0, roof))
    buffer_beam(L, RED)
    cylinders(28)


def engine_diesel():
    L = 96
    running_gear(L, 20)
    hood = box(paint(YELLOW), (56, W - 6, 20), (12.5, 0, TOP + 10), r=4)
    # A grille cut into the front of the hood, and black-and-yellow bands round it.
    for k in range(4):
        cut(hood, cutter_box((1.6, W, 9), (24 + k * 3.6, 0, TOP + 12)))
    for s in (-1, 1):
        box(paint(DARK), (50, 0.8, 2.6), (12.5, s * (W / 2 - 3), TOP + 5), r=0.3, seg=1)
    cylinder("metal", 2.6, 6, (18, 0, TOP + 21), "Z", 16, 0.8)
    for s in (-1, 1):
        toy.bar(BRASS, (-13, s * (W / 2 - 1.2), TOP + 15), (39, s * (W / 2 - 1.2), TOP + 15), 0.6)
        for hx in (-10, 12, 36):
            box("metal", (1.0, 3.0, 1.0), (hx, s * (W / 2 - 2.4), TOP + 15), r=0.3)
    c = box(paint(YELLOW), (31, W, 32), (-29, 0, TOP + 16), r=3)
    side_windows(c, [(-29, TOP + 22, 19, 11)], W / 2)
    end_windows(c, [(-7, TOP + 22, 10, 10), (7, TOP + 22, 10, 10)], -13.5)
    # The cab's window framed over a brass sill, its lower side lined in gold; doors carved into the hood,
    # and rivets along its foot.
    for s in (-1, 1):
        window_frame(DARK, -29, s * (W / 2 + 0.1), TOP + 22, 19, 11)
    sills([(-29, TOP + 22, 19, 11)], W / 2, BRASS)
    lining(-29, W / 2 + 0.05, TOP + 8, 22, 9)
    recess(hood, cutter_boxes([((0.5, 1.0, 9), (x, s * (W / 2 - 3), TOP + 11)) for x in (-10.5, -1.5, 7.5, 16.5) for s in (-1, 1)]))
    side_rivets(spread(-9, 36, 12), TOP + 5, W / 2 - 2.55)
    box(paint(DARK), (35, W + 3, 3), (-29, 0, TOP + 33), r=1.2)
    for x in (-41, -35, -23, -17):
        box(paint(DARK), (1.1, W + 3.4, 1.2), (x, 0, TOP + 34.4), r=0.3, seg=1)
    lamp((-29, 0, TOP + 34.5))
    box(paint(DARK), (4, W, 8), (L / 2 - 9, 0, DECK - 1), r=1.2)
    for s in (-1, 1):
        box(paint(YELLOW), (4.4, 3, 8.4), (L / 2 - 9, s * 7, DECK - 1), r=0.6)
        # Buffers on the beam, the engine room's doors along the hood, a handrail and a step at the cab's door, a rail
        # up each front corner of the deck, and a horn each side of the cab's roof.
        lathe("metal", [(0.0, 0), (1.5, 0), (1.5, 3.0), (2.6, 3.4), (2.6, 4.4), (0.0, 4.6)], (L / 2 - 7, s * 12, DECK + 1), "X", 12)
        for x in (-6, 3, 12):
            box(paint(DARK), (0.6, 0.5, 8.5), (x, s * (W / 2 - 2.95), TOP + 10.75), r=0)
        box(BRASS, (0.8, 0.8, 14), (-42.4, s * (W / 2 + 0.3), TOP + 12), r=0)
        box("metal", (0.8, 0.8, 9), (39.5, s * 13.6, TOP + 3.5), r=0)
        cylinder("metal", 1.0, 5, (-21, s * 5, TOP + 35.7), "X", 8, 0.3)
    box("metal", (0.8, 28, 0.8), (39.5, 0, TOP + 7.2), r=0)
    step(-37, 8)
    buffers(L, ends=(-1,))
    # A headlight on the hood's nose, a fan's grille on its top, and the fuel tank slung between the wheels.
    headlight(40.5, 0, TOP + 15)
    cylinder(paint(DARK), 4.5, 1.6, (2, 0, TOP + 20.2), "Z", 14, 0.4)
    cylinder(paint(DARK), 3.2, 24, (0, 0, 12.4), "X", 12, 1.0)


def engine_electric():
    L = 96
    running_gear(L, 20)
    bl = L - 10
    body = box(paint(RED), (bl, W, 30), (0, 0, TOP + 15), r=5)
    side_windows(body, [(-bl / 2 + 9, TOP + 21, 9, 8), (bl / 2 - 9, TOP + 21, 9, 8)] + [(i * 14, TOP + 21, 7, 6) for i in (-1, 0, 1)], W / 2)
    for s in (-1, 1):
        end_windows(body, [(-6.5, TOP + 21, 11, 9), (6.5, TOP + 21, 11, 9)], s * bl / 2)
        box(paint(CREAM), (bl - 8, 0.8, 3.5), (0, s * (W / 2 + 0.1), TOP + 11), r=0.3, seg=1)
        # The stripe lined in gold, every window framed.
        for z in (8.7, 13.3):
            box(BRASS, (bl - 9, 0.9, 0.6), (0, s * (W / 2 + 0.1), TOP + z), r=0)
        for x, w, hh in [(-bl / 2 + 9, 9, 8), (bl / 2 - 9, 9, 8)] + [(i * 14, 7, 6) for i in (-1, 0, 1)]:
            window_frame(CREAM, x, s * (W / 2 + 0.1), TOP + 21, w, hh)
    planks(body, -bl / 2 + 7, bl / 2 - 7, W / 2, TOP + 4.8, 5.6)
    box(paint(GREY), (bl - 8, W - 6, 2.5), (0, 0, TOP + 30.6), r=1)
    for x in spread(-bl / 2 + 7, bl / 2 - 13, 9):
        box(paint(GREY), (1.1, W - 7, 1.0), (x, 0, TOP + 31.9), r=0.3, seg=1)
    # Pantograph: a base, a folding arm, and the bow across the roof.
    box("metal", (6, 6, 3), (6, 0, TOP + 32.5), r=0.8)
    for s in (-1, 1):
        toy.bar("metal", (6, s * 2, TOP + 33), (-4, s * 2, TOP + 40), 0.9)
        toy.bar("metal", (-4, s * 2, TOP + 40), (3, s * 2, TOP + 47), 0.9)
    toy.bar("metal", (3, -(W / 2 - 2), TOP + 47.5), (3, W / 2 - 2, TOP + 47.5), 1.1)
    lamp((bl / 2 - 6, 0, TOP + 31.8))
    # Its fittings: buffers and a pair of headlights at each end, a door at each cab between two grab rails over a
    # step, louvres along the sides, the box of gear under it, and on the roof a resistor box and the insulators the
    # pantograph's cable runs on.
    buffers(L)
    under_box(0, 26)
    for e in (-1, 1):
        for y in (-9, 9):
            headlight(e * bl / 2, y, TOP + 8, e)
        step(e * 24, 8)
        for s in (-1, 1):
            for x in (20.2, 27.8):
                box(BRASS, (0.8, 0.8, 13), (e * x, s * (W / 2 + 0.55), TOP + 13), r=0)
    for s in (-1, 1):
        for x in (-7, 7):
            box(paint(DARK), (9, 0.5, 3), (x, s * (W / 2 + 0.05), TOP + 15.2), r=0)
    box(paint(DARK), (14, 16, 2.6), (-24, 0, TOP + 32.4), r=0.6, seg=1)
    for x in (-12, 18, 30):
        cylinder("metal", 1.3, 3, (x, 0, TOP + 33), "Z", 8, 0.4)
    box("metal", (43, 0.7, 0.7), (9, 0, TOP + 34.6), r=0)


def engine_express():
    """
    A streamlined express: a long blue body with the driver's cab at the front over a low rounded nose (windscreen
    above it, a headlamp and a yellow bumper on it), a row of portholes and a louvred grille along the engine room, a
    door at the back, a valance over the wheels, a bold yellow stripe along each side, fans on the roof and the lamp
    over the cab.
    """
    L = 96
    running_gear(L, 20)
    blue = paint(EXPRESS)
    body = box(blue, (76, W, 28), (-8, 0, TOP + 14), r=5)
    # The nose: a low rounded hood ahead of the cab.
    box(blue, (19, W - 1, 17), (36, 0, TOP + 8.5), r=6)
    # The cab: a windscreen over the nose, a window in each side; then the engine room's portholes.
    end_windows(body, [(-6.8, TOP + 21, 11, 8), (6.8, TOP + 21, 11, 8)], 30)
    side_windows(body, [(21, TOP + 20, 11, 9)], W / 2)
    for s in (-1, 1):
        for x in (4, -8, -20):
            # (Each a cream rim with its pane a little proud of it and sunk a little behind it: no face shared.)
            y = s * W / 2 - (0.1 if s > 0 else 0.4)
            lathe(paint(CREAM), [(0.0, 0), (3.4, 0), (3.4, 0.5), (0.0, 0.5)], (x, y, TOP + 20), "Y", 20)
            lathe(paint(PANE), [(0.0, 0), (2.5, 0), (2.5, 0.9), (0.0, 0.9)], (x, y - 0.2, TOP + 20), "Y", 20)
            # (A brass bezel round it.)
            lathe(BRASS, [(3.3, -0.55), (3.9, -0.4), (4.1, 0), (3.9, 0.4), (3.3, 0.55), (3.3, -0.55)], (x, s * (W / 2 + 0.3), TOP + 20), "Y", 24)
        # The grille's louvres toward the back.
        for k in range(4):
            box(paint(DARK), (14, 0.8, 1.3), (-34, s * (W / 2 + 0.1), TOP + 16.5 + k * 2.3), r=0, seg=1)
        # The valance, hiding the top of the wheels, and the stripes.
        box(blue, (82, 1.8, 9.5), (-2, s * (W / 2 + 0.7), DECK + 0.5), r=0.8)
        box(paint(YELLOW), (84, 0.8, 4.6), (-1, s * (W / 2 + 0.15), TOP + 8), r=0.3, seg=1)
        box(paint(CREAM), (82, 0.8, 1.4), (-2, s * (W / 2 + 0.15), TOP + 12), r=0.2, seg=1)
        for z in (5.2, 10.8):
            box(BRASS, (70, 0.9, 0.5), (-8, s * (W / 2 + 0.2), TOP + z), r=0)
        window_frame(CREAM, 21, s * (W / 2 + 0.1), TOP + 20, 11, 9)
        side = s * (W / 2 + 1.55)
        rivets([(x, side, DECK + 3.6) for x in spread(-40, 36, 14)], 0.5)
        # A speed line down each side of the nose.
        box(BRASS, (13, 0.7, 0.7), (36, s * (W / 2 - 0.4), TOP + 12.6), r=0)
    # The door in its back end.
    box(paint(DARK), (0.8, 11, 21), (-46.1, 0, TOP + 12.5), r=0, seg=1)
    box(paint(PANE), (0.9, 6, 6), (-46.3, 0, TOP + 18), r=0, seg=1)
    # The roof: a grey panel with two fans on it.
    box(paint(GREY), (50, W - 6, 2.2), (-16, 0, TOP + 28.6), r=1)
    for x in (-39, -21, -3, 5):
        box(paint(GREY), (1.1, W - 7, 1.0), (x, 0, TOP + 29.8), r=0.3, seg=1)
    for x in (-30, -12):
        cylinder("metal", 4.2, 1.6, (x, 0, TOP + 30.2), "Z", 16, 0.4)
    ball(paint(CREAM), 3, (45.4, 0, TOP + 10), 20, squash=0.9)
    box(paint(YELLOW), (2.2, W - 8, 3), (45.2, 0, TOP + 2.5), r=0.6, seg=1)
    lamp((20, 0, TOP + 28.4))


# ——— Wagons and coaches ———


def hopper():
    L = 80
    running_gear(L, 18)
    inner, h = L - 14, 22
    tub = box(paint(YELLOW), (inner, W, h), (0, 0, TOP + h / 2), r=2.5)
    cut(tub, cutter_box((inner - 7, W - 7, h), (0, 0, TOP + h / 2 + 3.5)))
    planks(tub, -inner / 2 + 3, inner / 2 - 3, W / 2, TOP + h / 2 - 1, h - 5, 3.3)
    recess(tub, cutter_boxes([((1.0, 0.5, h - 6), (e * inner / 2, y, TOP + h / 2 - 1)) for y in spread(-13, 13, 8) for e in (-1, 1)]))
    rim = box(paint(BLUE), (inner + 4, W + 3, 3.2), (0, 0, TOP + h), r=1.4)
    cut(rim, cutter_box((inner - 7, W - 7, 6), (0, 0, TOP + h)))
    for x in (-inner / 2 + 4, -inner / 4, inner / 4, inner / 2 - 4):
        for s in (-1, 1):
            box(paint(BLUE), (3.2, 1.6, h - 4), (x, s * (W / 2 + 0.3), TOP + h / 2), r=0.7, seg=1)
            rivets([(x, s * (W / 2 + 1.1), TOP + z) for z in (4.5, 11, 17)], 0.7)
    for s in (-1, 1):
        box(BRASS, (inner + 1, 0.8, 0.7), (0, s * (W / 2 + 1.35), TOP + h), r=0)
    buffers(L)
    # The doors it empties by, under it between the wheels, and a ladder up its back end.
    for x in (-10, 10):
        under_box(x, 12)
    for y in (-3, 3):
        box("metal", (0.7, 0.7, h - 3), (-(inner / 2 + 0.4), y, TOP + h / 2), r=0)
    for z in (5, 10, 15):
        box("metal", (0.6, 6, 0.6), (-(inner / 2 + 0.4), 0, TOP + z), r=0)
    # Loaded to the brim: a bed of coal level with the rim, heaped with lumps well above it. Nodes of their own
    # ("coal_bed", "coal_lumps"), so the game can hide the coal to carry something else.
    moving(box("coal", (inner - 7.2, W - 7.2, 2), (0, 0, TOP + h - 2), r=0.4, name="coal_bed"))
    moving(lumps("coal", (0, 0, TOP + h - 1.5), (inner - 10, W - 10, 8), count=110, lump=4.6, seed=7, name="coal_lumps", subdivisions=0))


def clerestory(roof_color, h, length, x=0.0, pane=PANE, raised=True):
    """
    A coach's clerestory: a raised strip along the middle of its arched roof (whose eaves are at TOP + h), in the roof's
    colour, glazed along its top and with a row of small panes down each side, and a row of round dark vents down each
    side of the roof. It's what makes a coach a coach from above, where the roof is nearly all that shows: a light
    stripe along it in the panes' colour, which isn't repainted with the coach's livery (a goods van's roof is dark,
    with beech ribs across it). Not `raised` (the double-decker, as tall as a car may be to pass under a bridge): only
    the glazing, laid on the roof, and the vents.
    """
    span = W + 5  # the arched roof's (see `coach`)
    crown = TOP + h - 0.5 + 3 + 3  # its top, on its middle line
    sw = 15.0 if raised else 10.0
    if raised:
        sh = 5.0
        strip = box(paint(roof_color), (length, sw, sh + 1), (x, 0, crown + sh / 2 - 0.5), r=1.6)
        n = max(2, int(length // 11))
        pitch = length / n
        side_windows(strip, [(x - length / 2 + pitch * (i + 0.5), crown + sh / 2 - 0.3, pitch - 4, 2.4) for i in range(n)], sw / 2, depth=0.6, color=pane)
        # The glazed top: a pane set into it, its face a little proud.
        recess(strip, cutter_boxes([((length - 5, sw - 5, 2), (x, 0, crown + sh + 0.5))]))
        box(paint(pane), (length - 5.2, sw - 5.2, 1.2), (x, 0, crown + sh - 0.1), r=0)
    else:
        box(paint(pane), (length - 5.2, sw - 2, 1.2), (x, 0, crown - 0.4), r=0)
    vents = max(2, int(length // 16))
    vy = sw / 2 + 3.4 if raised else 11.0
    # (Each vent stands on the roof's curve, a little sunk into it.)
    vz = crown - 3 * (2 * vy / span) ** 2 + 0.3
    for i in range(vents):
        vx = x - length / 2 + length / vents * (i + 0.5)
        for s in (-1, 1):
            cylinder("metal", 1.7, 2.2, (vx, s * vy, vz), "Z", 8, 0.6)


def coach(color, h, windows, roof_color, L=88, strip=None, raised=True, frame=None):
    running_gear(L, 18)
    bl = L - 12
    body = box(paint(color), (bl, W, h), (0, 0, TOP + h / 2), r=3)
    side_windows(body, windows, W / 2, frame=frame)
    planks(body, -bl / 2 + 5, bl / 2 - 5, W / 2, TOP + 4.6, 6.0)
    sills(windows, W / 2, BRASS)
    for s in (-1, 1):
        box(BRASS, (bl - 7, 0.9, 0.7), (0, s * (W / 2 + 0.1), TOP + h - 3.4), r=0)
        box(BRASS, (bl - 7, 0.9, 0.7), (0, s * (W / 2 + 0.1), TOP + 1.2), r=0)
    coach_fittings(L, bl, h)
    arch_roof(paint(roof_color), bl + 8, W + 5, 3, 3, (0, 0, TOP + h - 0.5))
    rl = bl + 8
    if raised:  # (the double-decker is as tall as a bridge lets a car be: its roof stays bare)
        battens([-rl / 2 + 1.2 + (rl - 2.4) * i / 8 for i in range(9)], W + 5, 3, 3, TOP + h - 0.5, paint(roof_color))
    clerestory(roof_color, h, *(strip or (bl - 18,)), raised=raised)
    return body, bl


def passenger_classic():
    bl = 76
    h = 30
    # Three framed windows between a door at each end, with its own pane, a handle and a step under it.
    wins = [(x, TOP + h * 0.6, 13, 11) for x in (-17.5, 0, 17.5)]
    coach(BLUE, h, wins, CREAM, frame=CREAM)
    for s in (-1, 1):
        box(paint(CREAM), (bl - 4, 0.8, 2.4), (0, s * (W / 2 + 0.1), TOP + 8), r=0.3, seg=1)
        for e in (-1, 1):
            dx = e * 31.5
            box(paint(BLUE), (9, 0.9, h - 6), (dx, s * (W / 2 + 0.25), TOP + (h - 6) / 2 + 1.5), r=0.4, seg=1)
            box(paint(PANE), (5, 0.6, 8), (dx, s * (W / 2 + 0.55), TOP + 19), r=0)
            box(BRASS, (0.9, 1.0, 4), (dx - e * 3.2, s * (W / 2 + 0.9), TOP + 12.5), r=0)
    for e in (-1, 1):
        step(e * 31.5)


def passenger_dining():
    bl = 76
    wins = [(i * bl / 3, TOP + 18, bl / 3 - 9, 9) for i in (-1, 0, 1)]
    for s in (-1, 1):
        box(paint(CREAM), (bl - 4, 0.8, 13), (0, s * (W / 2 + 0.1), TOP + 18), r=0.4, seg=1)
    _, _ = coach(CLARET, 30, [], CREAM, strip=(bl - 30, 6))
    for s in (-1, 1):
        for z in (11.0, 25.0):
            box(BRASS, (bl - 5, 0.9, 0.6), (0, s * (W / 2 + 0.15), TOP + z), r=0)
    # Windows over the cream band: set into the band's face.
    for x, z, w, hh in wins:
        for s in (-1, 1):
            box(paint(PANE), (w, 0.6, hh), (x, s * (W / 2 + 0.55), z), r=0)
            # In a claret frame, a lit table lamp at its sill.
            window_frame(CLARET, x, s * (W / 2 + 0.75), z, w + 0.2, hh + 0.2)  # (a hair bigger: no face in the pane's planes)
            box(paint(LIT), (2.4, 0.5, 3), (x, s * (W / 2 + 0.75), z - hh / 2 + 1.9), r=0)
    cylinder("metal", 2.6, 8, (-bl / 2 + 10, 0, TOP + 34), "Z", 14, 0.8)


def passenger_sleeper():
    bl = 76
    wins = [(-bl / 2 + 7 + i * ((bl - 14) / 5), TOP + 19, 7, 7) for i in range(6)]
    coach(NIGHT, 31, wins, YELLOW, frame=YELLOW)
    for s in (-1, 1):
        for x, z in ((-24, 7), (-9, 5), (6, 8), (21, 6), (31, 9)):
            ball(paint(YELLOW), 1.1, (x, s * (W / 2 + 0.2), TOP + z), 8, squash=1.0)
        cylinder(paint(YELLOW), 3, 1.2, (-32, s * (W / 2 + 0.3), TOP + 10), "Y", 16, 0.4)


def passenger_double_decker():
    bl = 76
    h = 44
    wins = [(-bl / 2 + bl / 4 * (i + 0.5), TOP + h * y, bl / 4 - 6, 9) for y in (0.33, 0.75) for i in range(4)]
    coach(GREEN, h, wins, CREAM, raised=False, frame=CREAM)
    for s in (-1, 1):
        box(paint(CREAM), (bl - 2, 0.8, 2.2), (0, s * (W / 2 + 0.1), TOP + h * 0.54), r=0.3, seg=1)


def passenger_first_class():
    """
    A first-class coach: maroon below and cream above, lined in gold, warm-lit windows with crimson curtains drawn
    back, a door at each end with a gold "1", and a maroon roof.
    """
    L = 88
    running_gear(L, 18)
    bl, h = 76, 30
    body = box(paint(MAROON), (bl, W, h), (0, 0, TOP + h / 2), r=3)
    arch_roof(paint(MAROON_ROOF), bl + 8, W + 5, 3, 3, (0, 0, TOP + h - 0.5))
    planks(body, -bl / 2 + 12, bl / 2 - 12, W / 2, TOP + 6, 6.6)
    battens([-(bl + 8) / 2 + 1.2 + (bl + 5.6) * i / 8 for i in range(9)], W + 5, 3, 3, TOP + h - 0.5, paint(MAROON_ROOF))
    clerestory(MAROON_ROOF, h, bl - 22, pane=LIT)
    for s in (-1, 1):
        y = s * (W / 2 + 0.1)
        box(paint(CREAM), (bl - 18, 0.8, 13), (0, y, TOP + 19), r=0.4, seg=1)
        for z in (TOP + 12.2, TOP + 25.8):
            box(paint(GOLD), (bl - 16, 0.9, 0.9), (0, y + s * 0.1, z), r=0.2, seg=1)
        for x in (-16, 0, 16):
            # A warm-lit pane in a maroon frame, a curtain valance across its top and the curtains tied back at its
            # sides.
            box(paint(MAROON), (12.6, 0.5, 10), (x, y + s * 0.3, TOP + 19), r=0.3, seg=1)
            box(paint(LIT), (11, 0.6, 8.4), (x, y + s * 0.5, TOP + 18.8), r=0)
            box(paint(CURTAIN), (11.2, 0.7, 1.8), (x, y + s * 0.8, TOP + 22.4), r=0.3, seg=1)
            for c in (-1, 1):
                box(paint(CURTAIN), (1.4, 0.7, 5.6), (x + c * 4.6, y + s * 0.8, TOP + 19.4), r=0.3, seg=1)
        # A door at each end, with a gold "1".
        for e in (-1, 1):
            dx = e * (bl / 2 - 6.5)
            box(paint(MAROON), (8.5, 1.0, h - 7), (dx, y + s * 0.4, TOP + (h - 7) / 2 + 1.5), r=0.6, seg=1)
            box(paint(GOLD), (2, 0.7, 10), (dx + 0.4, y + s * 0.95, TOP + 17), r=0.3, seg=1)
            box(paint(GOLD), (5, 0.7, 1.6), (dx + 0.4, y + s * 0.95, TOP + 12.6), r=0.3, seg=1)
            # The 1's flag points to the viewer's left on each side (+x seen from +y, -x from -y).
            box(paint(GOLD), (2.6, 0.7, 1.6), (dx + 0.4 + s * 1.4, y + s * 0.95, TOP + 20.4), r=0.3, seg=1)
            box("metal", (0.8, 0.8, 3), (dx - 3.3, y + s * 0.8, TOP + 8), r=0)
    coach_fittings(L, bl, h)
    for e in (-1, 1):
        step(e * (bl / 2 - 6.5))
    # A gold lamp on the roof at each end.
    for e in (-1, 1):
        cylinder(paint(GOLD), 1.8, 3, (e * (bl / 2 - 6), 0, TOP + h + 4.3), "Z", 12, 0.5)  # (clear of the roof's faces)


def caboose_classic():
    L = 76
    bl = L - 12
    h = 26
    running_gear(L, 18)
    body = box(paint(RED), (bl, W, h), (0, 0, TOP + h / 2), r=3)
    side_windows(body, [(-bl / 2 + bl / 2 * (i + 0.5), TOP + h * 0.62, bl / 2 - 9, 9) for i in range(2)], W / 2, frame=CREAM)
    planks(body, -bl / 2 + 5, bl / 2 - 5, W / 2, TOP + 4.8, 6.6)
    sills([(-bl / 2 + bl / 2 * (i + 0.5), TOP + h * 0.62, bl / 2 - 9, 9) for i in range(2)], W / 2, BRASS)
    for s in (-1, 1):
        box(BRASS, (bl - 7, 0.9, 0.7), (0, s * (W / 2 + 0.1), TOP + 1.0), r=0)
    caboose_fittings(L, bl, h, CREAM)
    arch_roof(paint(CREAM), bl + 8, W + 5, 3, 3, (0, 0, TOP + h - 0.5))
    battens([-35 + 70 * i / 8 for i in range(9)], W + 5, 3, 3, TOP + h - 0.5, paint(CREAM))
    cup = box(paint(RED), (bl * 0.36, W * 0.7, 14), (0, 0, TOP + h + 8), r=2)
    side_windows(cup, [(0, TOP + h + 9, bl * 0.22, 6)], W * 0.35)
    arch_roof(paint(CREAM), bl * 0.46, W * 0.85, 2, 2.4, (0, 0, TOP + h + 14.6))
    cylinder("metal", 2, 6, (bl / 2 - 8, 0, TOP + h + 5), "Z", 12, 0.6)


def caboose_bay_window():
    L = 76
    bl = L - 12
    h = 26
    running_gear(L, 18)
    body = box(paint(YELLOW), (bl, W, h), (0, 0, TOP + h / 2), r=3)
    side_windows(body, [(-bl / 2 + 9, TOP + h * 0.62, 9, 9), (bl / 2 - 9, TOP + h * 0.62, 9, 9)], W / 2, frame=BROWN)
    planks(body, -bl / 2 + 5, bl / 2 - 5, W / 2, TOP + 4.8, 6.6)
    sills([(-bl / 2 + 9, TOP + h * 0.62, 9, 9), (bl / 2 - 9, TOP + h * 0.62, 9, 9)], W / 2, BRASS)
    for s in (-1, 1):
        box(BRASS, (bl - 7, 0.9, 0.7), (0, s * (W / 2 + 0.1), TOP + 1.0), r=0)
        window_frame(BROWN, 0, s * (W / 2 + 5.6), TOP + h * 0.62, 12, 8)
        box(BRASS, (15.4, 1.9, 1.0), (0, s * (W / 2 + 6.0), TOP + h * 0.62 - 5.3), r=0.25, seg=1)
    battens([-35 + 70 * i / 8 for i in range(9)], W + 5, 3, 3, TOP + h - 0.5, paint(BROWN))
    caboose_fittings(L, bl, h, BROWN)
    for s in (-1, 1):
        bay = box(paint(YELLOW), (18, 6, 16), (0, s * (W / 2 + 2.5), TOP + h * 0.58), r=1.8)
        side_windows(bay, [(0, TOP + h * 0.62, 12, 8)], W / 2 + 5.5)
        box(paint(BROWN), (21, 8, 2.6), (0, s * (W / 2 + 2.5), TOP + h * 0.58 + 9.2), r=1)
    arch_roof(paint(BROWN), bl + 8, W + 5, 3, 3, (0, 0, TOP + h - 0.5))
    cylinder("metal", 2, 6, (bl / 2 - 8, 0, TOP + h + 5), "Z", 12, 0.6)


def timber():
    L = 84
    running_gear(L, 18)
    inner = L - 12
    deck = box("wood", (inner, W, 4), (0, 0, TOP + 2), r=1.5)
    # Laid in boards, pegged down.
    recess(deck, cutter_boxes([((0.6, W + 2, 1.4), (x, 0, TOP + 4)) for x in spread(-inner / 2 + 5, inner / 2 - 5, 13)]))
    for x in (-inner / 2 + 6, inner / 2 - 6):
        for s in (-1, 1):
            cylinder("wood", 1.8, 18, (x, s * (W / 2 - 2.5), TOP + 13), "Z", 10, 0.6)
            ball(paint(RED), 2.4, (x, s * (W / 2 - 2.5), TOP + 22), 16)
            for z in (8, 18.5):
                lathe(BRASS, [(1.7, -0.6), (2.2, -0.5), (2.2, 0.5), (1.7, 0.6)], (x, s * (W / 2 - 2.5), TOP + z), "Z", 14)
            rivets([(x + dx, s * (W / 2 + 0.8), TOP + 1.5 + dz) for dx in (-1.5, 1.5) for dz in (-1.5, 1.5)], 0.4)
            # The iron pocket each stake stands in.
            box("metal", (4.4, 1.2, 4.4), (x, s * (W / 2 + 0.2), TOP + 1.5), r=0)
    buffers(L)
    under_box()
    # A low red board across each end, and rings along the sides to lash a load to.
    for e in (-1, 1):
        box(paint(RED), (2, W - 6, 7), (e * (inner / 2 - 1.2), 0, TOP + 6.5), r=0.8, seg=1)
    for x in (-15, 0, 15):
        for s in (-1, 1):
            box(BRASS, (2, 1.0, 1.6), (x, s * (W / 2 + 0.2), TOP + 2), r=0)


def van():
    """
    A closed goods van (flour, later toys): the timber wagon's length and running gear, a box body in the slot "body"
    under a low dark roof with beech ribs across it, and a cream sliding door on each side (moving parts "door_0" at -y
    and "door_1" at +y, which slide along x) under a dark rail. The roof is the coaches' opposite from above, painted or
    not (neither the roof nor its ribs take a livery): dark and barred across where theirs has a light stripe along.
    """
    L = 84
    running_gear(L, 18)
    bl, h = L - 12, 28
    body = paint("slot body")
    shell = box(body, (bl, W, h), (0, 0, TOP + h / 2), r=3)
    planks(shell, -bl / 2 + 4, bl / 2 - 4, W / 2, TOP + h / 2, h - 8, 3.6)
    recess(shell, cutter_boxes([((1.0, 0.5, h - 8), (e * bl / 2, y, TOP + h / 2)) for y in spread(-9, 9, 6) for e in (-1, 1)]))
    # Brass straps at the corners of its sides.
    for s in (-1, 1):
        for e in (-1, 1):
            for z in (6, 20):
                box(BRASS, (8, 0.7, 1.2), (e * (bl / 2 - 7), s * (W / 2 + 0.1), TOP + z), r=0)
                rivets([(e * (bl / 2 - 7) + dx, s * (W / 2 + 0.45), TOP + z) for dx in (-2.8, 2.8)], 0.5)
    arch_roof("metal", bl + 6, W + 4, 1.4, 2.4, (0, 0, TOP + h - 0.5))
    ribs = 7
    for i in range(ribs):
        x = -(bl + 6) / 2 + 4 + (bl - 2) / (ribs - 1) * i
        arch_roof("wood", 3.2, W + 4.6, 1.4, 1.8, (x, 0, TOP + h + 1.0), r=0.6, seg=6, name="rib")
    for i, s in enumerate((-1, 1)):
        y = s * (W / 2 + 0.9)
        # The rail the door hangs from, and the door: one cream panel, its own node so it can slide along x.
        box("metal", (bl - 10, 1.2, 1.6), (0, s * (W / 2 + 0.5), TOP + h - 3), r=0.5, seg=1)
        # (Two carved panels in it over two, a rail between.)
        door = box(paint(CREAM), (24, 1.8, h - 7), (0, y, TOP + (h - 7) / 2 + 1.5), r=0.8, seg=2, name=f"door_{i}")
        face = s * (W / 2 + 1.8)
        grooves = []
        for px in (-5.6, 5.6):
            for z0, tall in ((3.6, 7.2), (13.0, 7.2)):
                for e in (-1, 1):
                    grooves += [((9, 0.9, 0.6), (px, face, TOP + z0 + tall / 2 + e * tall / 2)), ((0.6, 0.9, tall - 1.0), (px + e * 4.2, face, TOP + z0 + tall / 2))]
        recess(door, cutter_boxes(grooves))
        moving(door)
        # The runner under the door, and a handrail up each corner of the ends.
        box("metal", (bl - 10, 1.2, 1.2), (0, s * (W / 2 + 0.5), TOP + 1.6), r=0)
        for e in (-1, 1):
            box("metal", (0.8, 0.8, 14), (e * (bl / 2 + 0.3), s * 11, TOP + 10), r=0)
    buffers(L)
    under_box()
    step(0, 16)


MODELS = [
    ("engine-classic", engine_classic),
    ("engine-tank", engine_tank),
    ("engine-diesel", engine_diesel),
    ("engine-electric", engine_electric),
    ("engine-express", engine_express),
    ("engine-goods", engine_goods),
    ("hopper-classic", hopper),
    ("passenger-classic", passenger_classic),
    ("passenger-dining", passenger_dining),
    ("passenger-sleeper", passenger_sleeper),
    ("passenger-double-decker", passenger_double_decker),
    ("passenger-first-class", passenger_first_class),
    ("caboose-classic", caboose_classic),
    ("caboose-bay-window", caboose_bay_window),
    ("timber-classic", timber),
    ("van-classic", van),
]


def main():
    toy.reset()
    only = os.environ.get("ONLY")
    for i, (name, build) in enumerate(MODELS):
        if only and only != name:
            continue
        toy.begin()
        build()
        toy.finish(name, (0, -i * 60, 0))
    toy.save_and_export("trains")


main()
