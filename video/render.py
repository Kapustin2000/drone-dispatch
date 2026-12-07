"""
drone-dispatch — presentation film, rendered by Blender from real planner output.

    blender -b -P video/render.py -- [--preview] [--frames START:END] [--out DIR]

Reads video/scene.json (made by video/export-scene.ts) and video/germany.json,
renders PNG frames (resumable: existing frames are skipped). Encode with
video/render.sh. Every element is animated procedurally per frame, so the
film is fully deterministic.
"""
import json
import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
PREVIEW = "--preview" in argv
OUT = os.path.join(HERE, "build", "preview" if PREVIEW else "frames")
FRAMES = None
for i, a in enumerate(argv):
    if a == "--frames":
        s, e = argv[i + 1].split(":")
        FRAMES = (int(s), int(e))
    if a == "--out":
        OUT = argv[i + 1]

FPS = 30
DURATION = 72.0
TOTAL = int(DURATION * FPS)
STEP = 3 if PREVIEW else 1

scene_data = json.load(open(os.path.join(HERE, "scene.json")))
germany = json.load(open(os.path.join(HERE, "germany.json")))

# ----------------------------------------------------------------- palette
def hexc(h):
    """sRGB hex → linear RGB (what Blender's shader inputs expect)."""
    h = h.lstrip("#")
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4))

BG = hexc("#070b14")
MAP_FILL = hexc("#111a2b")
MAP_EDGE = hexc("#2c4468")
INK = hexc("#e8eef7")
MUTED = hexc("#7d8ba3")
ACCENT = hexc("#38bdf8")
AMBER = hexc("#fbbf24")
FACTORY = hexc("#f97316")
GOOD = hexc("#22c55e")
BAD = hexc("#ef4444")
PANEL = hexc("#0e1626")

# ----------------------------------------------------------------- helpers
def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))

def ramp(t, a, b):
    return clamp((t - a) / (b - a)) if b > a else float(t >= a)

def smooth(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)

def lerp(a, b, x):
    return a + (b - a) * x

def window(t, a, b, fade=0.35):
    """1 inside [a, b], easing in/out at the edges."""
    return smooth(ramp(t, a, a + fade)) * (1 - smooth(ramp(t, b - fade, b)))

COS = math.cos(math.radians(51.2))
MAP_DX = -3.2

def proj(lon, lat):
    return ((lon - 10.45) * COS + MAP_DX, lat - 51.15)

def fmt_int(n):
    return f"{int(round(n)):,}"

def hhmm(m):
    m = int(round(m))
    return f"{m // 60:02d}:{m % 60:02d}"

# ----------------------------------------------------------------- scene setup
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        sc.render.engine = engine
        break
    except TypeError:
        continue
sc.render.resolution_x, sc.render.resolution_y = (960, 540) if PREVIEW else (1920, 1080)
sc.render.resolution_percentage = 100
sc.render.fps = FPS
sc.render.image_settings.file_format = "PNG"
sc.view_settings.view_transform = "Standard"
sc.view_settings.look = "None"
try:
    sc.eevee.taa_render_samples = 8 if PREVIEW else 24
except AttributeError:
    pass

world = bpy.data.worlds.new("world")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (*BG, 1)
sc.world = world

cam_data = bpy.data.cameras.new("cam")
cam_data.type = "ORTHO"
cam_data.ortho_scale = 16.0
cam_data.clip_end = 100
cam = bpy.data.objects.new("cam", cam_data)
cam.location = (0, 0, 20)
sc.collection.objects.link(cam)
sc.camera = cam

FONT = None
FONT_BOLD = None
for path, bold in (("/System/Library/Fonts/Supplemental/Arial.ttf", False), ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", True),
                   ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", False), ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", True)):
    if os.path.exists(path):
        f = bpy.data.fonts.load(path)
        if bold and FONT_BOLD is None:
            FONT_BOLD = f
        if not bold and FONT is None:
            FONT = f


def material(name, rgb, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    em.inputs["Color"].default_value = (*rgb, 1)
    em.inputs["Strength"].default_value = 1.0
    mix.inputs[0].default_value = alpha
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(em.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])
    for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
        try:
            setattr(m, attr, val)
        except (AttributeError, TypeError):
            pass
    m["mix"] = mix.name
    m["em"] = em.name
    return m


def set_alpha(obj, a):
    m = obj.active_material
    m.node_tree.nodes[m["mix"]].inputs[0].default_value = clamp(a)
    obj.hide_render = a <= 0.003


def set_color(obj, rgb):
    m = obj.active_material
    m.node_tree.nodes[m["em"]].inputs["Color"].default_value = (*rgb, 1)


def link(obj, mat):
    obj.data.materials.append(mat)
    sc.collection.objects.link(obj)
    return obj


def text(body, x, y, size, rgb=INK, align="LEFT", bold=False, z=0.3, name="txt"):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.size = size
    cu.align_x = align
    cu.align_y = "CENTER"
    if FONT:
        cu.font = FONT_BOLD if bold and FONT_BOLD else FONT
    obj = bpy.data.objects.new(name, cu)
    obj.location = (x, y, z)
    return link(obj, material(name, rgb))


def rect(x, y, w, h, rgb, z=0.1, name="rect", alpha=1.0, anchor="left"):
    """Rectangle with its origin on the left edge (so scale.x grows it rightwards)."""
    x0 = 0 if anchor == "left" else -w / 2
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x0, -h / 2, 0), (x0 + w, -h / 2, 0), (x0 + w, h / 2, 0), (x0, h / 2, 0)], [], [(0, 1, 2, 3)])
    obj = bpy.data.objects.new(name, me)
    obj.location = (x, y, z)
    return link(obj, material(name, rgb, alpha))


def disc(x, y, r, rgb, z=0.2, name="disc", verts=40, alpha=1.0):
    me = bpy.data.meshes.new(name)
    pts = [(r * math.cos(2 * math.pi * i / verts), r * math.sin(2 * math.pi * i / verts), 0) for i in range(verts)]
    me.from_pydata(pts, [], [tuple(range(verts))])
    obj = bpy.data.objects.new(name, me)
    obj.location = (x, y, z)
    return link(obj, material(name, rgb, alpha))


def ring(x, y, r, width, rgb, z=0.2, name="ring", verts=48):
    me = bpy.data.meshes.new(name)
    outer = [(r * math.cos(2 * math.pi * i / verts), r * math.sin(2 * math.pi * i / verts), 0) for i in range(verts)]
    inner = [((r - width) * math.cos(2 * math.pi * i / verts), (r - width) * math.sin(2 * math.pi * i / verts), 0) for i in range(verts)]
    faces = [(i, (i + 1) % verts, verts + (i + 1) % verts, verts + i) for i in range(verts)]
    me.from_pydata(outer + inner, [], faces)
    obj = bpy.data.objects.new(name, me)
    obj.location = (x, y, z)
    return link(obj, material(name, rgb))


def polyline(points, width, rgb, z=0.15, name="line"):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.bevel_depth = 0
    cu.extrude = 0
    cu.offset = 0
    obj = bpy.data.objects.new(name, cu)
    obj.location = (0, 0, z)
    link(obj, material(name, rgb))
    obj["w"] = width
    set_polyline(obj, points)
    return obj


def set_polyline(obj, points):
    """Rebuild a flat ribbon mesh-like curve through points (as a 2D curve with bevel via extrude trick)."""
    cu = obj.data
    cu.splines.clear()
    if len(points) < 2:
        obj.hide_render = True
        return
    cu.bevel_depth = obj["w"]
    cu.bevel_resolution = 0
    cu.dimensions = "3D"
    s = cu.splines.new("POLY")
    s.points.add(len(points) - 1)
    for p, (px, py) in zip(s.points, points):
        p.co = (px, py, 0, 1)


def triangle(size, rgb, z=0.4, name="drone"):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(0, size, 0), (-size * 0.62, -size * 0.7, 0), (0, -size * 0.35, 0), (size * 0.62, -size * 0.7, 0)], [], [(0, 1, 2, 3)])
    obj = bpy.data.objects.new(name, me)
    obj.location = (0, 0, z)
    return link(obj, material(name, rgb))


# ----------------------------------------------------------------- static map
map_parts = []
for k, poly in enumerate(germany["polygons"]):
    pts = [proj(lon, lat) for lon, lat in poly[:-1]]
    me = bpy.data.meshes.new(f"de{k}")
    me.from_pydata([(x, y, 0) for x, y in pts], [], [tuple(range(len(pts)))])
    fill = link(bpy.data.objects.new(f"de{k}", me), material(f"de{k}", MAP_FILL))
    edge = polyline(pts + [pts[0]], 0.012, MAP_EDGE, z=0.02, name=f"de_edge{k}")
    map_parts += [fill, edge]

PLACES = {p["postcode"]: p for p in scene_data["places"]}
F = scene_data["factory"]
FX, FY = proj(F["lon"], F["lat"])
SHORT = {"Frankfurt am Main": "Frankfurt"}

cities = {}
for i, p in enumerate(scene_data["places"]):
    x, y = proj(p["lon"], p["lat"])
    name = SHORT.get(p["city"], p["city"])
    cities[p["postcode"]] = {
        "xy": (x, y),
        "dot": disc(x, y, 0.06, INK, z=0.25, name=f"city{i}"),
        "halo": disc(x, y, 0.16, ACCENT, z=0.24, name=f"halo{i}", alpha=0.0),
        "pulse": ring(x, y, 0.3, 0.03, AMBER, z=0.23, name=f"pulse{i}"),
        "label": text(name, x + 0.13, y + 0.02, 0.17, MUTED, name=f"lbl{i}"),
        "order": i,
    }

factory_dot = disc(FX, FY, 0.11, FACTORY, z=0.3, name="factory")
factory_halo = disc(FX, FY, 0.3, FACTORY, z=0.29, name="factory_halo", alpha=0.0)
factory_label = text("Detmold factory", FX - 0.2, FY + 0.24, 0.18, FACTORY, align="RIGHT", name="factory_lbl")

# ----------------------------------------------------------------- trips (day time-lapse)
def trip_path(trip, unload_min=10):
    """Waypoints with (minute, x, y): depart factory, arrive/leave each stop, return."""
    wps = [(trip["departMin"], FX, FY)]
    for s in trip["stops"]:
        x, y = cities[s["postcode"]]["xy"]
        wps.append((s["arriveMin"], x, y))
        wps.append((s["arriveMin"] + unload_min, x, y))
    wps.append((trip["returnMin"], FX, FY))
    return wps


def path_at(wps, minute):
    """Position along the waypoints at a given minute; also the trail up to there."""
    if minute <= wps[0][0]:
        return (wps[0][1], wps[0][2]), [], 0.0
    trail = [(wps[0][1], wps[0][2])]
    for (m0, x0, y0), (m1, x1, y1) in zip(wps, wps[1:]):
        if minute >= m1:
            if (x1, y1) != trail[-1]:
                trail.append((x1, y1))
            continue
        u = (minute - m0) / (m1 - m0) if m1 > m0 else 1
        x, y = lerp(x0, x1, u), lerp(y0, y1, u)
        trail.append((x, y))
        return (x, y), trail, math.atan2(y1 - y0, x1 - x0)
    return (wps[-1][1], wps[-1][2]), trail, 0.0


trips = []
for i, t in enumerate(scene_data["dayTrips"]):
    trips.append({
        "data": t,
        "wps": trip_path(t),
        "drone": triangle(0.11, ACCENT, name=f"drone{i}"),
        "glow": disc(0, 0, 0.2, ACCENT, z=0.35, name=f"dglow{i}", alpha=0.0),
        "trail": polyline([(0, 0), (0, 0.01)], 0.014, ACCENT, z=0.12, name=f"trail{i}"),
    })

showcase = scene_data["showcase"]
show_wps = trip_path(showcase)
show_drone = triangle(0.16, AMBER, name="show_drone")
show_trail = polyline([(0, 0), (0, 0.01)], 0.024, AMBER, z=0.13, name="show_trail")
show_labels = []
for k, s in enumerate(showcase["stops"]):
    x, y = cities[s["postcode"]]["xy"]
    dy = 0.28 if k % 2 == 0 else -0.28  # alternate above/below so neighbouring stops don't collide
    show_labels.append(text(f"{hhmm(s['arriveMin'])} · {len(s['orderIds'])} order{'' if len(s['orderIds']) == 1 else 's'}", x + 0.13, y + dy, 0.17, AMBER, bold=True, name=f"show_lbl{k}"))

# ----------------------------------------------------------------- right-hand panels
RX = 0.9
ing = scene_data["ingest"]

s1 = [
    text("drone-dispatch", RX, 0.75, 1.0, INK, bold=True, name="s1_title"),
    text("Drone delivery planning, end to end", RX, -0.15, 0.36, ACCENT, name="s1_sub"),
    text(f"1 factory · {len(cities)} cities · {scene_data['fleet']['drones']} drones · {scene_data['fleet']['capacity']} units each",
         RX, -0.85, 0.24, MUTED, name="s1_meta"),
]

s2_title = text("1 · Import the order export", RX, 3.55, 0.4, INK, bold=True, name="s2_title")
s2_rows = text("", RX, 2.95, 0.3, INK, name="s2_rows")
s2_detail = text("", RX, 2.5, 0.24, MUTED, name="s2_detail")
s2_note = text("Broken rows are repaired or quarantined, never silently dropped.", RX, -3.6, 0.22, MUTED, name="s2_note")
LANE_X, LANE_TOP, LANE_BOTTOM, LANE_W = 1.1, 1.9, -3.0, 3.2
s2_gate = rect(LANE_X - 0.15, -0.55, LANE_W + 0.3, 0.025, MUTED, z=0.12, name="s2_gate")
s2_gate_lbl = text("validator", LANE_X + LANE_W + 0.25, -0.55, 0.18, MUTED, name="s2_gate_lbl")
s2_qbox = rect(5.4, -2.0, 2.0, 1.3, BAD, z=0.05, name="s2_qbox", alpha=0.12)
s2_qlbl = text("Quarantine", 5.5, -1.15, 0.2, BAD, bold=True, name="s2_qlbl")
BARS = 18
s2_bars = []
for k in range(BARS):
    kind = "bad" if k % 6 == 4 else ("fix" if k % 5 == 2 else "ok")
    s2_bars.append({"obj": rect(LANE_X, LANE_TOP, LANE_W, 0.11, ACCENT, z=0.15, name=f"bar{k}"), "kind": kind, "k": k})

s3 = {
    "title": text("2 · Plan the day and fly it", RX, 3.55, 0.4, INK, bold=True, name="s3_title"),
    "date": text("", RX, 2.95, 0.3, MUTED, name="s3_date"),
    "clock": text("08:00", RX, 1.85, 1.15, INK, bold=True, name="s3_clock"),
    "dl": text("orders delivered", RX, 0.75, 0.26, MUTED, name="s3_dl"),
    "count": text("0", RX, 0.15, 0.62, AMBER, bold=True, name="s3_count"),
    "air": text("", RX, -0.6, 0.26, MUTED, name="s3_air"),
    "fleet": text(f"{scene_data['fleet']['drones']} drones · {scene_data['fleet']['capacity']} units · {scene_data['fleet']['speedKmh']} km/h · "
                  f"flights {scene_data['window']['start']}–{scene_data['window']['end']}", RX, -3.6, 0.22, MUTED, name="s3_fleet"),
}
legend_drone = triangle(0.09, ACCENT, z=0.4, name="legend_drone")
legend_drone.location = (RX + 0.1, -1.35, 0.4)
legend_txt = text("drone in flight", RX + 0.3, -1.35, 0.2, MUTED, name="legend_txt")
legend_pulse = ring(RX + 0.1, -1.8, 0.1, 0.025, AMBER, z=0.3, name="legend_pulse")
legend_ptxt = text("delivery", RX + 0.3, -1.8, 0.2, MUTED, name="legend_ptxt")

stops_names = " → ".join(SHORT.get(s["city"], s["city"]) for s in showcase["stops"])
s4 = [
    text("3 · Chains, not shuttles", RX, 3.55, 0.4, INK, bold=True, name="s4_title"),
    text(f"One trip: {stops_names}", RX, 2.85, 0.28, AMBER, bold=True, name="s4_route"),
    text(f"Drone #{showcase['droneId']} · {showcase['units']}/{scene_data['fleet']['capacity']} units · {showcase['km']} km · "
         f"back at {hhmm(showcase['returnMin'])}", RX, 2.35, 0.24, MUTED, name="s4_meta"),
    text("The planner fills each drone with the most", RX, 1.2, 0.27, INK, name="s4_l1"),
    text("urgent orders, then grows the trip into a chain", RX, 0.78, 0.27, INK, name="s4_l2"),
    text("of cities in the same direction, as long as the", RX, 0.36, 0.27, INK, name="s4_l3"),
    text("round trip fits the flight window.", RX, -0.06, 0.27, INK, name="s4_l4"),
    text("Capacity, flight window and ready dates are", RX, -1.1, 0.22, MUTED, name="s4_l5"),
    text("checked by tests on every generated plan.", RX, -1.45, 0.22, MUTED, name="s4_l6"),
]

s5_title = text("4 · What if…", RX, 3.55, 0.4, INK, bold=True, name="s5_title")
s5_sub = text("The CEO changes company rules; the plan is recomputed instantly.", RX, 2.95, 0.22, MUTED, name="s5_sub")
s5_rows = []
BAR_MAX = 4.6
for k, sk in enumerate(scene_data["scenarios"]):
    y = 1.75 - k * 1.45
    ok = sk["onTimeRate"] >= 0.995
    s5_rows.append({
        "label": text(sk["label"], RX, y + 0.38, 0.26, INK, name=f"s5_lbl{k}"),
        "track": rect(RX, y - 0.12, BAR_MAX, 0.26, PANEL, z=0.1, name=f"s5_track{k}"),
        "bar": rect(RX, y - 0.12, BAR_MAX, 0.26, GOOD if ok else BAD, z=0.12, name=f"s5_bar{k}"),
        "pct": text("", RX + BAR_MAX + 0.2, y - 0.12, 0.36, GOOD if ok else BAD, bold=True, name=f"s5_pct{k}"),
        "rate": sk["onTimeRate"],
        "start": 45.6 + k * 3.4,
    })
s5_foot = text("orders delivered within the 5-working-day promise", RX, -2.95, 0.22, MUTED, name="s5_foot")

# agent team diagram
AGENTS = ["data-quality", "planner", "backend", "frontend", "reviewer", "adversarial\nauditor"]
s6_title = text("5 · Built with a team of AI agents", 0, 3.55, 0.42, INK, bold=True, align="CENTER", name="s6_title")
s6_nodes = []
orch_border = rect(0, 1.9, 3.6, 0.95, ACCENT, z=0.1, name="orch_b", anchor="center")
orch_fill = rect(0, 1.9, 3.52, 0.87, PANEL, z=0.11, name="orch_f", anchor="center")
orch_txt = text("orchestrator", 0, 1.9, 0.3, INK, bold=True, align="CENTER", name="orch_t")
s6_nodes.append({"objs": [orch_border, orch_fill, orch_txt], "start": 59.0})
for k, name in enumerate(AGENTS):
    x = -6.25 + k * 2.5
    line = polyline([(0, 1.42), (0, 0.9), (x, 0.9), (x, 0.42)], 0.012, MUTED, z=0.05, name=f"edge{k}")
    b = rect(x, 0.0, 2.25, 0.85, ACCENT if "auditor" not in name and name != "reviewer" else AMBER, z=0.1, name=f"node_b{k}", anchor="center")
    f = rect(x, 0.0, 2.17, 0.77, PANEL, z=0.11, name=f"node_f{k}", anchor="center")
    lines = name.split("\n")
    ts = [text(ln, x, 0.0 + (0.13 if len(lines) == 2 else 0) - j * 0.27, 0.22, INK, align="CENTER", name=f"node_t{k}{j}") for j, ln in enumerate(lines)]
    s6_nodes.append({"objs": [line, b, f, *ts], "start": 59.6 + k * 0.35})
s6_caption = text("Build → verify → adversarial review → fix → re-verify", 0, -1.55, 0.3, ACCENT, align="CENTER", name="s6_cap")
s6_caption2 = text(f"{scene_data['totals']['onTime']:,} of {scene_data['totals']['totalOrders']:,} orders on time · unit tests check capacity, "
                   "flight window and ready dates on every plan", 0, -2.2, 0.22, MUTED, align="CENTER", name="s6_cap2")

s7 = [
    text("drone-dispatch", 0, 0.7, 1.15, INK, bold=True, align="CENTER", name="s7_title"),
    text("github.com/Kapustin2000/drone-dispatch", 0, -0.35, 0.42, ACCENT, align="CENTER", name="s7_url"),
    text("Node.js · TypeScript · SQLite · React · Blender", 0, -1.15, 0.26, MUTED, align="CENTER", name="s7_stack"),
]

overlay = rect(0, 0, 20, 12, (0, 0, 0), z=5, name="overlay", anchor="center")

# ----------------------------------------------------------------- timeline
S2_START, S3_START, S4_START, S5_START, S6_START, S7_START = 6.0, 14.0, 32.0, 44.0, 58.0, 66.0
DAY_T0, DAY_T1 = S3_START + 0.8, S4_START - 1.2
WIN0 = 8 * 60
WIN1 = 18 * 60

DAY_LABEL = scene_data["day"]
_y, _m, _d = map(int, DAY_LABEL.split("-"))
import datetime as _dt
DAY_HUMAN = _dt.date(_y, _m, _d).strftime("%A, %d %B %Y")


def day_minute(t):
    return lerp(WIN0, WIN1, ramp(t, DAY_T0, DAY_T1))


def update(t):
    # ---- global fades (dip to black between chapters)
    dip = 1 - smooth(ramp(t, 0, 0.8))
    for b in (S2_START, S3_START, S4_START, S5_START, S6_START, S7_START):
        dip = max(dip, 1 - smooth(ramp(abs(t - b), 0.0, 0.3)))
    dip = max(dip, smooth(ramp(t, DURATION - 1.0, DURATION - 0.05)))
    set_alpha(overlay, dip)

    # ---- map + cities
    map_a = window(t, 0, S6_START, 0.3)
    if S5_START <= t < S6_START:
        map_a *= 0.35
    for o in map_parts:
        set_alpha(o, map_a)
    for pc, c in cities.items():
        appear = smooth(ramp(t, 1.0 + c["order"] * 0.12, 1.5 + c["order"] * 0.12)) * map_a
        set_alpha(c["dot"], appear)
        c["dot"].scale = (1, 1, 1)
        set_alpha(c["label"], appear * (0.9 if t < S4_START or t >= S5_START else 0.55))
        set_alpha(c["halo"], 0)
        set_alpha(c["pulse"], 0)
    fa = smooth(ramp(t, 0.6, 1.2)) * map_a
    set_alpha(factory_dot, fa)
    set_alpha(factory_label, fa if t < S2_START or (S3_START <= t < S5_START) else 0)
    breathe = 0.5 + 0.5 * math.sin(t * 2.4)
    set_alpha(factory_halo, fa * (0.1 + 0.18 * breathe))
    factory_halo.scale = (1 + 0.3 * breathe,) * 3

    # ---- S1 title
    for k, o in enumerate(s1):
        set_alpha(o, window(t, 1.6 + k * 0.5, S2_START, 0.6))

    # ---- S2 import
    a2 = window(t, S2_START, S3_START, 0.3)
    for o in (s2_title, s2_rows, s2_detail, s2_note, s2_gate, s2_gate_lbl):
        set_alpha(o, a2)
    set_alpha(s2_qbox, 0.12 * a2)
    set_alpha(s2_qlbl, a2)
    prog = smooth(ramp(t, S2_START + 0.6, S3_START - 1.6))
    s2_rows.data.body = f"{fmt_int(ing['rows'] * prog)} rows  →  {fmt_int(ing['orders'] * prog)} orders planned"
    s2_detail.data.body = f"{fmt_int(ing['repaired'] * prog)} repaired · {fmt_int(ing['quarantined'] * prog)} quarantined · {fmt_int(ing['skipped'] * prog)} skipped (blank or exact duplicates)"
    for bar in s2_bars:
        o = bar["obj"]
        t0 = S2_START + 0.5 + bar["k"] * 0.34
        u = ramp(t, t0, t0 + 1.9)
        y = lerp(LANE_TOP, LANE_BOTTOM, u)
        x = LANE_X
        color = ACCENT
        width = 1.0
        if u >= 0.5:
            if bar["kind"] == "bad":
                v = smooth(ramp(u, 0.5, 0.8))
                x = lerp(LANE_X, 5.55, v)
                y = lerp(lerp(LANE_TOP, LANE_BOTTOM, 0.5), -1.7 - (bar["k"] % 3) * 0.2, v)
                width = lerp(1.0, 0.55, v)
                color = BAD
            elif bar["kind"] == "fix":
                color = ACCENT
        else:
            color = BAD if bar["kind"] == "bad" else (AMBER if bar["kind"] == "fix" else hexc("#3b5b86"))
        o.location = (x, y, 0.15)
        o.scale = (width, 1, 1)
        set_color(o, color)
        vis = (u > 0) * (1 - (bar["kind"] != "bad") * smooth(ramp(u, 0.85, 1.0)))
        set_alpha(o, a2 * vis * (0.95 if bar["kind"] != "ok" else 0.75))

    # ---- S3 day time-lapse (+ trips continue faintly into S4)
    a3 = window(t, S3_START, S4_START, 0.3)
    for o in s3.values():
        set_alpha(o, a3)
    for o in (legend_drone, legend_txt, legend_pulse, legend_ptxt):
        set_alpha(o, a3 * 0.9)
    minute = day_minute(t)
    s3["date"].data.body = DAY_HUMAN
    s3["clock"].data.body = hhmm(minute)
    delivered = 0
    in_air = 0
    for tr in trips:
        d = tr["data"]
        (x, y), trail, heading = path_at(tr["wps"], minute)
        flying = d["departMin"] <= minute < d["returnMin"] and a3 > 0
        in_air += flying
        tr["drone"].location = (x, y, 0.4)
        tr["drone"].rotation_euler = (0, 0, heading - math.pi / 2)
        set_alpha(tr["drone"], a3 if flying else 0)
        tr["glow"].location = (x, y, 0.35)
        set_alpha(tr["glow"], 0.18 * a3 if flying else 0)
        done_fade = 1 - ramp(minute, d["returnMin"], d["returnMin"] + 90)
        if trail and len(trail) >= 2 and a3 > 0:
            set_polyline(tr["trail"], trail)
            set_alpha(tr["trail"], a3 * 0.55 * done_fade)
        else:
            set_alpha(tr["trail"], 0)
        for s in d["stops"]:
            if minute >= s["arriveMin"]:
                delivered += len(s["orderIds"])
                age = ramp(minute, s["arriveMin"], s["arriveMin"] + 45)
                if age < 1 and a3 > 0:
                    c = cities[s["postcode"]]
                    c["pulse"].scale = (0.4 + 1.4 * age,) * 3
                    set_alpha(c["pulse"], a3 * (1 - age))
                    set_alpha(c["halo"], a3 * 0.35 * (1 - age))
    s3["count"].data.body = f"{delivered:,} / {scene_data['dayOrders']:,}"
    s3["air"].data.body = f"{in_air} of {scene_data['fleet']['drones']} drones in the air · {len(trips)} trips today"

    # ---- S4 showcase trip
    a4 = window(t, S4_START, S5_START, 0.3)
    for o in s4:
        set_alpha(o, a4)
    if a4 > 0:
        m = lerp(show_wps[0][0], show_wps[-1][0], smooth(ramp(t, S4_START + 1.0, S5_START - 2.0)))
        (x, y), trail, heading = path_at(show_wps, m)
        show_drone.location = (x, y, 0.45)
        show_drone.rotation_euler = (0, 0, heading - math.pi / 2)
        set_alpha(show_drone, a4)
        if len(trail) >= 2:
            set_polyline(show_trail, trail)
            set_alpha(show_trail, a4)
        else:
            set_alpha(show_trail, 0)
        for s, lbl in zip(showcase["stops"], show_labels):
            set_alpha(lbl, a4 * smooth(ramp(m, s["arriveMin"], s["arriveMin"] + 15)))
            if m >= s["arriveMin"]:
                c = cities[s["postcode"]]
                set_alpha(c["halo"], a4 * 0.45)
                c["dot"].scale = (1.5, 1.5, 1)
    else:
        for o in (show_drone, show_trail, *show_labels):
            set_alpha(o, 0)

    # ---- S5 what-if
    a5 = window(t, S5_START, S6_START, 0.3)
    for o in (s5_title, s5_sub, s5_foot):
        set_alpha(o, a5)
    for row in s5_rows:
        appear = smooth(ramp(t, row["start"], row["start"] + 0.5))
        grow = smooth(ramp(t, row["start"] + 0.3, row["start"] + 1.6))
        for key in ("label", "track"):
            set_alpha(row[key], a5 * appear)
        row["bar"].scale = (max(0.001, row["rate"] * grow), 1, 1)
        set_alpha(row["bar"], a5 * appear)
        # The value appears once the bar has finished growing, so the colour always matches the final number.
        row["pct"].data.body = f"{row['rate'] * 100:.1f}%" if row["rate"] < 0.995 else f"{row['rate'] * 100:.0f}%"
        set_alpha(row["pct"], a5 * smooth(ramp(t, row["start"] + 1.5, row["start"] + 1.9)))

    # ---- S6 agents
    a6 = window(t, S6_START, S7_START, 0.3)
    set_alpha(s6_title, a6)
    for node in s6_nodes:
        ap = smooth(ramp(t, node["start"], node["start"] + 0.45))
        for o in node["objs"]:
            set_alpha(o, a6 * ap)
    set_alpha(s6_caption, a6 * smooth(ramp(t, 62.2, 62.8)))
    set_alpha(s6_caption2, a6 * smooth(ramp(t, 62.8, 63.4)))

    # ---- S7 end card
    a7 = window(t, S7_START, DURATION + 1, 0.4)
    for k, o in enumerate(s7):
        set_alpha(o, a7 * smooth(ramp(t, S7_START + 0.2 + k * 0.4, S7_START + 0.8 + k * 0.4)))


# ----------------------------------------------------------------- render loop
os.makedirs(OUT, exist_ok=True)
first, last = FRAMES if FRAMES else (0, TOTAL - 1)
for f in range(first, last + 1, STEP):
    path = os.path.join(OUT, f"f_{f:05d}.png")
    if os.path.exists(path):
        continue
    update(f / FPS)
    sc.frame_set(f)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    if f % (30 * STEP) == 0:
        print(f"[render] frame {f}/{TOTAL - 1}", flush=True)
print("[render] done", flush=True)
