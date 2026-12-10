"""
Generate 48x48 16-bit top-down pixel-art tokens (upscaled 4x to 192x192 PNG)
using NumPy for Act 1 Backyard & Treehouse battle:
  1. animated_saw_hammer.png  (cold-iron tools from Treehouse 1F workbench)
  2. animated_lawnmower.png   (red charging lawnmower)
  3. animated_toy_car.png     (animated red/yellow Cozy Coupe toy car with cross eyes)
  4. animated_garden_hose.png (coiled serpent garden hose with brass nozzle)
  5. animated_swing_rope.png  (writhing swing seat, chains & noose rope)
  6. animated_bedsheet.png    (floating ghost laundry sheet with clothespins)
  7. animated_bbq_grill.png   (fiery iron kettle BBQ grill with glowing coal maw)
  8. boss_puppet_17.png       (Small flying fey porcelain marionette boss)

Visual style matches the warm dark-brown outline & layered 16-bit palette of
Laura House / Treehouse maps, accented with faint spectral puppet strings.
"""

from pathlib import Path
import math
import numpy as np
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "tokens" / "act1-backyard"
GRID = 48
UPSCALE = 4

# Rich 16-bit warm palette (R, G, B, A)
P: dict[str, tuple[int, int, int, int]] = {
    ".": (0, 0, 0, 0),
    # Outlines & shadow (warm dark umber / dark charcoal, matching map style)
    "k": (46, 22, 18, 255),      # warm dark brown-black outline
    "K": (28, 26, 32, 255),      # cool dark charcoal outline
    "s": (26, 22, 28, 86),       # soft ground drop shadow
    # Puppet strings (ethereal pale cyan-white)
    "t": (212, 240, 255, 175),   # spectral string
    "T": (245, 252, 255, 220),   # bright string glint
    # Red paint (matching Cozy Coupe & red mower)
    "r0": (122, 28, 26, 255),    # deep shadow red
    "r1": (176, 40, 34, 255),    # base red
    "r2": (222, 66, 52, 255),    # bright red
    "r3": (250, 128, 102, 255),  # warm coral highlight
    # Yellow / Gold / Brass (matching Cozy Coupe roof & brass nozzle)
    "y0": (166, 102, 22, 255),   # dark ochre
    "y1": (222, 162, 42, 255),   # gold-yellow
    "y2": (250, 214, 88, 255),   # bright roof yellow
    "y3": (255, 246, 186, 255),  # creamy highlight
    # Steel / Iron / Cold-Iron blade
    "m0": (54, 62, 74, 255),     # dark iron
    "m1": (94, 106, 122, 255),   # mid steel
    "m2": (152, 168, 186, 255),  # light steel
    "m3": (216, 230, 244, 255),  # gleaming edge
    "ic": (170, 232, 255, 255),  # cold-iron cyan glint
    # Cast iron / rubber tire / dark metal
    "d0": (38, 40, 46, 255),
    "d1": (68, 72, 82, 255),
    "d2": (108, 114, 126, 255),
    # Wood / Rope / Handle
    "w0": (92, 52, 28, 255),
    "w1": (142, 84, 42, 255),
    "w2": (192, 126, 66, 255),
    "w3": (228, 178, 112, 255),
    # Garden hose teal-green
    "g0": (24, 82, 76, 255),
    "g1": (38, 134, 124, 255),
    "g2": (72, 184, 168, 255),
    "g3": (152, 232, 218, 255),
    # Ghost cloth / porcelain
    "c0": (148, 158, 178, 255),  # cloth shadow
    "c1": (204, 214, 228, 255),  # cloth mid
    "c2": (238, 242, 248, 255),  # cloth light
    "c3": (255, 254, 248, 255),  # pure highlight
    # Plaid accent blue & dress navy
    "b0": (36, 52, 92, 255),
    "b1": (68, 98, 156, 255),
    "b2": (122, 158, 212, 255),
    # Fire / Glowing ember
    "f0": (176, 36, 18, 255),
    "f1": (236, 92, 24, 255),
    "f2": (254, 178, 44, 255),
    "f3": (255, 242, 156, 255),
    # Water droplet
    "aq": (118, 216, 255, 220),
    # Blush / crimson accent
    "pk": (236, 120, 134, 255),
    "bl": (148, 20, 28, 255),
}


def blank() -> np.ndarray:
    return np.zeros((GRID, GRID, 4), dtype=np.uint8)


def put(cv: np.ndarray, x: int, y: int, col: str) -> None:
    if 0 <= x < GRID and 0 <= y < GRID:
        rgba = P[col]
        if rgba[3] == 255 or cv[y, x, 3] == 0:
            cv[y, x] = rgba
        else:
            # Alpha blend translucent accents over existing pixels
            a = rgba[3] / 255.0
            dst = cv[y, x].astype(float)
            src = np.array(rgba, dtype=float)
            out_a = a + (dst[3] / 255.0) * (1.0 - a)
            if out_a > 0:
                rgb = (src[:3] * a + dst[:3] * (dst[3] / 255.0) * (1.0 - a)) / out_a
                cv[y, x] = (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(min(255, out_a * 255)))


def rect(cv: np.ndarray, x0: int, y0: int, x1: int, y1: int, col: str) -> None:
    xa, xb = max(0, min(x0, x1)), min(GRID - 1, max(x0, x1))
    ya, yb = max(0, min(y0, y1)), min(GRID - 1, max(y0, y1))
    if xa <= xb and ya <= yb:
        cv[ya : yb + 1, xa : xb + 1] = P[col]


def ellipse(cv: np.ndarray, cx: float, cy: float, rx: float, ry: float, col: str) -> None:
    yy, xx = np.ogrid[:GRID, :GRID]
    mask = ((xx - cx) / max(rx, 0.1)) ** 2 + ((yy - cy) / max(ry, 0.1)) ** 2 <= 1.0
    cv[mask] = P[col]


def disk(cv: np.ndarray, cx: float, cy: float, r: float, col: str) -> None:
    ellipse(cv, cx, cy, r, r, col)


def line(cv: np.ndarray, x0: float, y0: float, x1: float, y1: float, col: str, radius: float = 0.6) -> None:
    steps = max(int(math.hypot(x1 - x0, y1 - y0) * 3), 2)
    xs = np.linspace(x0, x1, steps + 1)
    ys = np.linspace(y0, y1, steps + 1)
    for x, y in zip(xs, ys):
        if radius <= 0.65:
            put(cv, int(round(x)), int(round(y)), col)
        else:
            disk(cv, x, y, radius, col)


def poly(cv: np.ndarray, pts: list[tuple[float, float]], col: str) -> None:
    """Fill polygon via scanline vectorization."""
    yy, xx = np.mgrid[:GRID, :GRID]
    inside = np.zeros((GRID, GRID), dtype=bool)
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        cond = ((y1 > yy) != (y2 > yy)) & (
            xx < (x2 - x1) * (yy - y1) / ((y2 - y1) if (y2 - y1) != 0 else 1e-9) + x1
        )
        inside ^= cond
    cv[inside] = P[col]


def draw_puppet_strings(cv: np.ndarray, anchors: list[tuple[int, int]]) -> None:
    """Draw delicate vertical fading spectral marionette threads rising upward."""
    for ax, ay in anchors:
        if ay <= 1:
            continue
        for y in range(1, ay + 1):
            frac = y / float(max(1, ay))
            # Fade out gracefully near top edge; subtle shimmer along thread
            base_a = int(35 + 115 * frac)
            if y % 3 == 0:
                base_a = min(195, base_a + 40)
            col = (224, 244, 255, base_a)
            if 0 <= ax < GRID and 0 <= y < GRID:
                a = col[3] / 255.0
                dst = cv[y, ax].astype(float)
                out_a = a + (dst[3] / 255.0) * (1.0 - a)
                if out_a > 0:
                    rgb = (np.array(col[:3]) * a + dst[:3] * (dst[3] / 255.0) * (1.0 - a)) / out_a
                    cv[y, ax] = (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(min(255, out_a * 255)))


def finish_sprite(cv: np.ndarray, outline_col: str = "k", shadow_dx: int = 2, shadow_dy: int = 2) -> np.ndarray:
    """Apply crisp 1px 4-neighbor outline around solid pixels + subtle offset ground shadow."""
    out = cv.copy()
    opaque = cv[:, :, 3] >= 230
    padded = np.pad(opaque, 1, mode="constant", constant_values=False)
    dilated = (
        padded[1:-1, 1:-1]
        | padded[:-2, 1:-1]
        | padded[2:, 1:-1]
        | padded[1:-1, :-2]
        | padded[1:-1, 2:]
    )
    border = dilated & (~opaque)
    writable = border & (out[:, :, 3] < 230)
    out[writable] = P[outline_col]

    # Soft ground shadow underneath everything
    solid_all = out[:, :, 3] >= 230
    shadow = np.zeros_like(out)
    sy0 = max(0, shadow_dy)
    sx0 = max(0, shadow_dx)
    src_mask = solid_all[: GRID - sy0, : GRID - sx0]
    dst_slice = shadow[sy0:, sx0:]
    dst_slice[src_mask] = P["s"]
    # Composite: out over shadow
    res = shadow.copy()
    mask_fg = out[:, :, 3] > 0
    # Alpha blend fg over shadow where fg is translucent
    for y in range(GRID):
        for x in range(GRID):
            if not mask_fg[y, x]:
                continue
            fg = out[y, x]
            if fg[3] == 255 or res[y, x, 3] == 0:
                res[y, x] = fg
            else:
                a = fg[3] / 255.0
                bg = res[y, x].astype(float)
                out_a = a + (bg[3] / 255.0) * (1.0 - a)
                rgb = (fg[:3] * a + bg[:3] * (bg[3] / 255.0) * (1.0 - a)) / max(out_a, 1e-6)
                res[y, x] = (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(min(255, out_a * 255)))
    return res


# ---------------------------------------------------------------------------
# 1. Animated Saw & Hammer (Treehouse 1F Workbench · Cold Iron)
# ---------------------------------------------------------------------------
def make_saw_hammer() -> np.ndarray:
    cv = blank()
    # Diagonal hand saw blade (bottom-left to top-right)
    poly(cv, [(12, 34), (35, 11), (40, 16), (19, 39)], "m1")
    poly(cv, [(13, 33), (35, 11), (38, 14), (16, 36)], "m2")
    line(cv, 15, 32, 35, 12, "m3", radius=0.55)
    line(cv, 19, 30, 32, 17, "ic", radius=0.5)  # cold-iron glint
    # Serrated saw teeth along lower-right edge
    for i in range(0, 18, 3):
        tx, ty = 19 + i, 38 - i
        put(cv, tx + 1, ty, "m3")
        put(cv, tx + 1, ty + 1, "m0")
    # Saw wooden grip (bottom-left)
    poly(cv, [(6, 33), (14, 28), (19, 34), (13, 42), (7, 39)], "w1")
    poly(cv, [(8, 34), (14, 30), (16, 33), (11, 39)], "w2")
    # Grip hole
    rect(cv, 10, 34, 12, 36, "k")
    put(cv, 11, 35, ".")

    # Crossed claw hammer (top-left head -> bottom-right wooden handle)
    line(cv, 16, 17, 36, 37, "w0", radius=2.1)
    line(cv, 16, 16, 35, 35, "w2", radius=1.3)
    line(cv, 17, 16, 34, 33, "w3", radius=0.55)
    # Hammer cold-iron head (top-left)
    poly(cv, [(8, 17), (18, 7), (24, 12), (14, 22)], "m0")
    poly(cv, [(10, 16), (18, 8), (22, 11), (14, 19)], "m2")
    line(cv, 11, 15, 18, 8, "ic", radius=0.6)
    # Claw fork curving back-right
    line(cv, 21, 9, 26, 10, "m1", radius=1.0)
    line(cv, 23, 11, 27, 13, "m0", radius=0.8)
    # Striking face cap
    line(cv, 8, 17, 13, 22, "m3", radius=0.85)
    # Spooky red-rusted rivets / button gleam at cross center
    disk(cv, 24, 24, 1.5, "r1")
    put(cv, 24, 24, "y3")

    res = finish_sprite(cv, outline_col="k")
    draw_puppet_strings(res, [(16, 9), (36, 13), (24, 23)])
    return res


# ---------------------------------------------------------------------------
# 2. Animated Lawnmower (High-speed red charging mower)
# ---------------------------------------------------------------------------
def make_lawnmower() -> np.ndarray:
    cv = blank()
    # Rear push handlebar (pointing left/west, mower faces EAST -> right)
    line(cv, 5, 13, 17, 16, "d1", radius=1.0)
    line(cv, 5, 34, 17, 31, "d1", radius=1.0)
    line(cv, 5, 13, 5, 34, "d2", radius=1.2)
    rect(cv, 4, 18, 6, 29, "r0")  # red foam grip

    # 4 black rubber wheels
    for wx0, wy0, wx1, wy1 in [
        (16, 9, 23, 13),
        (16, 34, 23, 38),
        (30, 9, 37, 13),
        (30, 34, 37, 38),
    ]:
        rect(cv, wx0, wy0, wx1, wy1, "d0")
        rect(cv, wx0 + 1, wy0 + 1, wx1 - 1, wy1 - 1, "d1")
        put(cv, (wx0 + wx1) // 2, (wy0 + wy1) // 2, "d2")

    # Main red steel mower deck
    rect(cv, 15, 13, 39, 34, "r0")
    rect(cv, 16, 14, 38, 33, "r1")
    rect(cv, 17, 15, 36, 22, "r2")
    line(cv, 18, 15, 35, 15, "r3", radius=0.5)

    # Engine housing block in center
    disk(cv, 26, 24, 6.2, "d0")
    disk(cv, 26, 23, 5.0, "d1")
    disk(cv, 26, 23, 3.0, "m1")
    disk(cv, 26, 22, 1.5, "y2")  # starter cap

    # Front exposed spinning serrated mower blades (facing EAST, deadly!)
    rect(cv, 38, 15, 42, 32, "m0")
    for by in range(16, 32, 3):
        rect(cv, 39, by, 43, by + 1, "m3")
        put(cv, 43, by, "r2")  # ominous crimson glint on blade tip
    # Menacing glowing yellow eyes on front cowl
    rect(cv, 33, 16, 36, 19, "y3")
    put(cv, 35, 17, "k")
    rect(cv, 33, 28, 36, 31, "y3")
    put(cv, 35, 29, "k")

    res = finish_sprite(cv, outline_col="k")
    draw_puppet_strings(res, [(6, 13), (26, 17), (36, 14)])
    return res


# ---------------------------------------------------------------------------
# 3. Animated Red/Yellow Toy Car (Upgraded Cozy Coupe matching user's image!)
# ---------------------------------------------------------------------------
def make_toy_car() -> np.ndarray:
    cv = blank()
    # 4 dark wheels sticking out top & bottom
    for wx0, wy0, wx1, wy1 in [
        (10, 9, 17, 13),
        (31, 9, 38, 13),
        (10, 34, 17, 38),
        (31, 34, 38, 38),
    ]:
        rect(cv, wx0, wy0, wx1, wy1, "d0")
        rect(cv, wx0 + 1, wy0 + 1, wx1 - 1, wy1 - 1, "d2")

    # Main red car body (facing WEST like user's sprite, with angry charging mouth!)
    rect(cv, 7, 13, 41, 34, "r0")
    rect(cv, 8, 14, 40, 33, "r1")
    rect(cv, 9, 14, 39, 18, "r2")
    line(cv, 10, 14, 37, 14, "r3", radius=0.5)
    # Rear bumper trim (right side)
    rect(cv, 39, 18, 41, 29, "r3")

    # Dark windshield recess & steering wheel
    rect(cv, 16, 16, 22, 31, "d0")
    disk(cv, 19, 24, 2.5, "d2")
    put(cv, 19, 24, "y2")

    # Iconic bright yellow roof dome
    rect(cv, 21, 15, 36, 32, "y0")
    rect(cv, 21, 16, 34, 31, "y1")
    rect(cv, 22, 16, 33, 29, "y2")
    ellipse(cv, 27, 20, 4.5, 2.8, "y3")

    # Iconic creepy white headlights with crisp symmetrical black '+' cross pupils
    for ey in (16, 28):
        rect(cv, 8, ey, 12, ey + 4, "c3")
        put(cv, 8, ey, "r1")
        put(cv, 8, ey + 4, "r1")
        # Crisp 3x3 '+' cross centered at (10, ey+2)
        put(cv, 10, ey + 1, "K")
        put(cv, 10, ey + 2, "K")
        put(cv, 10, ey + 3, "K")
        put(cv, 9, ey + 2, "K")
        put(cv, 11, ey + 2, "K")
    # Animated jagged toothy grill crack at front nose
    rect(cv, 6, 21, 8, 26, "k")
    put(cv, 7, 22, "c3")
    put(cv, 7, 24, "c3")
    put(cv, 7, 25, "r2")
    # Tire sparks behind rear wheels
    put(cv, 42, 11, "f2")
    put(cv, 44, 12, "f3")
    put(cv, 42, 36, "f2")
    put(cv, 44, 35, "f3")

    res = finish_sprite(cv, outline_col="k")
    draw_puppet_strings(res, [(12, 14), (28, 15), (38, 15)])
    return res


# ---------------------------------------------------------------------------
# 4. Animated Garden Hose (Coiled teal serpent + brass spray nozzle)
# ---------------------------------------------------------------------------
def make_garden_hose() -> np.ndarray:
    cv = blank()
    # Coiled serpent body using parametric spiral + raised striking head
    pts = []
    for deg in range(0, 620, 8):
        rad = math.radians(deg)
        r = 14.5 - deg * 0.015
        x = 24 + math.cos(rad) * r
        y = 26 + math.sin(rad) * (r * 0.82)
        pts.append((x, y))
    # Draw dark base, mid teal, and bright upper highlight along coil
    for x, y in pts:
        disk(cv, x, y, 2.8, "g0")
    for x, y in pts:
        disk(cv, x, y - 0.5, 2.0, "g1")
    for x, y in pts:
        disk(cv, x - 0.4, y - 1.0, 1.0, "g2")

    # Raised striking neck rising toward upper-right
    neck = [(24, 24), (27, 19), (31, 15), (35, 13)]
    for i in range(len(neck) - 1):
        line(cv, neck[i][0], neck[i][1], neck[i + 1][0], neck[i + 1][1], "g0", radius=2.7)
        line(cv, neck[i][0], neck[i][1] - 0.5, neck[i + 1][0], neck[i + 1][1] - 0.5, "g2", radius=1.7)
        line(cv, neck[i][0], neck[i][1] - 1.0, neck[i + 1][0], neck[i + 1][1] - 1.0, "g3", radius=0.7)

    # Brass spray nozzle head
    poly(cv, [(34, 10), (41, 8), (42, 15), (35, 16)], "y0")
    poly(cv, [(35, 11), (40, 9), (41, 13), (36, 14)], "y2")
    line(cv, 36, 11, 40, 10, "y3", radius=0.5)
    # Creepy button eye on nozzle collar
    put(cv, 34, 12, "c3")
    put(cv, 35, 12, "K")
    # Spraying water droplets
    for dx, dy in [(43, 8), (45, 10), (44, 13), (46, 12)]:
        put(cv, dx, dy, "aq")

    res = finish_sprite(cv, outline_col="K")
    draw_puppet_strings(res, [(24, 14), (36, 9)])
    return res


# ---------------------------------------------------------------------------
# 5. Animated Swing & Bridge Rope (Writhing noose tentacles + red swing seat)
# ---------------------------------------------------------------------------
def make_swing_rope() -> np.ndarray:
    cv = blank()
    # Two sinuous whipping rope/chain tendrils curling out
    for sign in (-1, 1):
        for i in range(28):
            t = i / 27.0
            rx = 24 + sign * (7 + 9 * math.sin(t * 4.2))
            ry = 8 + t * 29
            col_dark = "w0" if i % 3 != 0 else "m0"
            col_hi = "w3" if i % 3 != 0 else "m2"
            disk(cv, rx, ry, 2.0, col_dark)
            disk(cv, rx - 0.4, ry - 0.4, 1.1, col_hi)

    # Central red-painted wooden swing plank seat tilted slightly
    poly(cv, [(12, 20), (36, 18), (37, 27), (13, 29)], "r0")
    poly(cv, [(13, 21), (35, 19), (36, 25), (14, 27)], "r1")
    line(cv, 14, 21, 35, 19, "r3", radius=0.6)
    # Iron chain rings clamped on left & right of seat
    for cx in (15, 33):
        disk(cv, cx, 23, 2.3, "m0")
        disk(cv, cx, 23, 1.3, "m3")
        put(cv, cx, 23, "k")

    # Coiled hangman-style loop dangling at bottom center
    for deg in range(0, 360, 15):
        rad = math.radians(deg)
        lx = 24 + math.cos(rad) * 5.2
        ly = 35 + math.sin(rad) * 4.5
        disk(cv, lx, ly, 1.6, "w1")
        put(cv, int(round(lx)), int(round(ly - 0.5)), "w3")
    # Rope knot collar
    rect(cv, 22, 27, 26, 31, "w0")
    rect(cv, 23, 28, 25, 30, "w2")

    res = finish_sprite(cv, outline_col="k")
    draw_puppet_strings(res, [(16, 11), (32, 11), (24, 19)])
    return res


# ---------------------------------------------------------------------------
# 6. Animated Ghost Bedsheet (Billowing white plaid sheet + clothespins)
# ---------------------------------------------------------------------------
def make_bedsheet() -> np.ndarray:
    cv = blank()
    # Billowing ghost silhouette (rounded domed head, fluttering jagged hem)
    ellipse(cv, 24, 19, 13.5, 12.0, "c0")
    poly(
        cv,
        [
            (10, 20),
            (12, 35),
            (16, 39),
            (20, 34),
            (24, 41),
            (29, 34),
            (33, 39),
            (37, 34),
            (38, 20),
        ],
        "c0",
    )
    # Brighter inner cloth folds
    ellipse(cv, 23, 18, 11.5, 10.0, "c1")
    poly(
        cv,
        [
            (12, 20),
            (14, 34),
            (17, 36),
            (20, 32),
            (24, 38),
            (28, 32),
            (32, 36),
            (35, 32),
            (35, 20),
        ],
        "c2",
    )
    ellipse(cv, 21, 15, 7.5, 5.5, "c3")

    # Faint blue laundry plaid stripes on lower cloth
    for y in (24, 30):
        for x in range(13, 35):
            if cv[y, x, 3] >= 230:
                put(cv, x, y, "b2")
    for x in (18, 29):
        for y in range(21, 35):
            if cv[y, x, 3] >= 230:
                put(cv, x, y, "b2")

    # Two hollow pitch-black cut-out eye holes
    ellipse(cv, 19, 18, 2.3, 3.0, "K")
    ellipse(cv, 28, 18, 2.3, 3.0, "K")
    # Faint pale glint inside dark eyes
    put(cv, 18, 17, "c0")
    put(cv, 27, 17, "c0")

    # Two wooden clothespins still pinched on top shoulders!
    for px, py in [(14, 8), (32, 8)]:
        rect(cv, px, py, px + 2, py + 5, "w1")
        rect(cv, px, py, px + 1, py + 4, "w3")
        put(cv, px + 1, py + 3, "m2")  # spring wire

    res = finish_sprite(cv, outline_col="K")
    draw_puppet_strings(res, [(15, 8), (33, 8)])
    return res


# ---------------------------------------------------------------------------
# 7. Animated BBQ Grill (Iron kettle grill with fiery grinning coal maw)
# ---------------------------------------------------------------------------
def make_bbq_grill() -> np.ndarray:
    cv = blank()
    # Two protruding grill legs & side handles
    rect(cv, 7, 21, 11, 27, "w1")
    rect(cv, 37, 21, 41, 27, "w1")
    line(cv, 14, 36, 11, 42, "m1", radius=1.2)
    line(cv, 34, 36, 37, 42, "m1", radius=1.2)

    # Round black cast-iron kettle body
    disk(cv, 24, 24, 14.2, "d0")
    disk(cv, 24, 24, 12.6, "d1")
    # Glowing coal interior basin
    disk(cv, 24, 24, 10.6, "f0")
    disk(cv, 24, 25, 8.6, "f1")
    disk(cv, 24, 25, 5.8, "f2")
    disk(cv, 24, 26, 2.8, "f3")

    # Iron grate bars creating a toothy fiery grin across coals
    for gx in range(15, 34, 3):
        line(cv, gx, 16, gx, 33, "d0", radius=0.45)

    # Half-tilted black dome lid (top-left) like angry brow!
    ellipse(cv, 21, 15, 12.5, 6.2, "d0")
    ellipse(cv, 20, 14, 10.5, 4.5, "d1")
    line(cv, 13, 12, 26, 12, "d2", radius=0.7)
    # Lid wooden handle
    rect(cv, 18, 8, 24, 10, "w2")

    # Two blazing coal eyes peeking just under the tilted lid
    disk(cv, 18, 22, 2.1, "f3")
    disk(cv, 30, 22, 2.1, "f3")
    put(cv, 18, 22, "f1")
    put(cv, 30, 22, "f1")

    # Floating sparks flying out
    for sx, sy, sc in [(10, 14, "f2"), (39, 15, "f3"), (37, 34, "f1"), (12, 35, "f2"), (41, 29, "f3")]:
        put(cv, sx, sy, sc)

    res = finish_sprite(cv, outline_col="K")
    draw_puppet_strings(res, [(21, 8), (35, 16)])
    return res


# ---------------------------------------------------------------------------
# 8. Boss: Porcelain Marionette "Playmate #17" (Small flying fey)
# ---------------------------------------------------------------------------
def make_boss_puppet_17() -> np.ndarray:
    cv = blank()
    # Floating wooden cross-bar control paddle at very top
    line(cv, 13, 6, 35, 6, "w0", radius=1.3)
    line(cv, 14, 5, 34, 5, "w2", radius=0.7)
    line(cv, 24, 3, 24, 10, "w1", radius=1.1)
    put(cv, 24, 6, "y2")

    # Frilly navy-blue & crimson Victorian doll dress (flared bottom)
    poly(cv, [(24, 21), (12, 39), (18, 42), (24, 39), (30, 42), (36, 39)], "b0")
    poly(cv, [(24, 22), (14, 38), (24, 37), (34, 38)], "b1")
    # Lace white apron pinafore in center
    poly(cv, [(20, 24), (28, 24), (30, 36), (18, 36)], "c1")
    poly(cv, [(21, 25), (27, 25), (28, 35), (20, 35)], "c3")
    # Crimson ribbon bow at chest
    rect(cv, 20, 23, 28, 25, "r1")
    rect(cv, 23, 23, 25, 25, "r3")

    # Outstretched porcelain marionette arms (posed like conducting strings!)
    line(cv, 18, 25, 9, 21, "c2", radius=1.7)
    line(cv, 30, 25, 39, 21, "c2", radius=1.7)
    disk(cv, 9, 21, 1.8, "c3")
    disk(cv, 39, 21, 1.8, "c3")

    # Golden/auburn curly doll hair framing head
    disk(cv, 17, 17, 4.2, "y0")
    disk(cv, 31, 17, 4.2, "y0")
    disk(cv, 24, 14, 6.8, "y0")
    disk(cv, 17, 16, 2.8, "y1")
    disk(cv, 31, 16, 2.8, "y1")
    # Big crimson hair ribbon bow
    rect(cv, 19, 9, 29, 12, "r1")
    rect(cv, 23, 10, 25, 11, "r3")

    # Pale cracked porcelain doll head (slightly larger & cleaner face readability)
    disk(cv, 24, 17, 6.2, "c1")
    disk(cv, 24, 16, 5.4, "c3")
    # Hairline porcelain crack on right forehead
    line(cv, 28, 12, 27, 15, "k", radius=0.45)
    put(cv, 29, 14, "k")
    # Rosy cheeks
    put(cv, 19, 19, "pk")
    put(cv, 29, 19, "pk")
    # Glossy pitch-black button eyes with creepy crimson glint
    disk(cv, 21, 17, 1.5, "K")
    disk(cv, 27, 17, 1.5, "K")
    put(cv, 21, 16, "r2")
    put(cv, 27, 16, "r2")
    # Tiny stitched crimson smile
    line(cv, 22, 20, 26, 20, "bl", radius=0.45)

    res = finish_sprite(cv, outline_col="k")
    # Delicate translucent marionette threads framing head without obscuring face
    for (x0, y0), (x1, y1) in [
        ((14, 7), (9, 20)),
        ((34, 7), (39, 20)),
        ((24, 9), (24, 11)),
        ((17, 7), (15, 25)),
        ((31, 7), (33, 25)),
    ]:
        steps = max(int(math.hypot(x1 - x0, y1 - y0) * 2), 2)
        for sx, sy in zip(np.linspace(x0, x1, steps + 1), np.linspace(y0, y1, steps + 1)):
            ix, iy = int(round(sx)), int(round(sy))
            if 0 <= ix < GRID and 0 <= iy < GRID:
                a = 0.58
                dst = res[iy, ix].astype(float)
                out_a = a + (dst[3] / 255.0) * (1.0 - a)
                rgb = (np.array([224, 244, 255]) * a + dst[:3] * (dst[3] / 255.0) * (1.0 - a)) / max(out_a, 1e-6)
                res[iy, ix] = (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(min(255, out_a * 255)))
    return res


def save_upscaled(arr: np.ndarray, out_path: Path) -> Image.Image:
    im = Image.fromarray(arr, mode="RGBA")
    big = im.resize((GRID * UPSCALE, GRID * UPSCALE), Image.Resampling.NEAREST)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    big.save(out_path)
    return big


def main() -> None:
    specs = [
        ("animated_saw_hammer.png", "Saw & Hammer (Cold Iron)", make_saw_hammer),
        ("animated_lawnmower.png", "Charging Lawnmower", make_lawnmower),
        ("animated_toy_car.png", "Red/Yellow Toy Car", make_toy_car),
        ("animated_garden_hose.png", "Serpent Garden Hose", make_garden_hose),
        ("animated_swing_rope.png", "Swing Noose Rope", make_swing_rope),
        ("animated_bedsheet.png", "Ghost Laundry Sheet", make_bedsheet),
        ("animated_bbq_grill.png", "Fiery BBQ Grill", make_bbq_grill),
        ("boss_puppet_17.png", "Boss: Playmate #17", make_boss_puppet_17),
    ]

    thumbs: list[tuple[str, Image.Image]] = []
    for fname, title, fn in specs:
        arr = fn()
        im = save_upscaled(arr, OUT_DIR / fname)
        thumbs.append((title, im))
        print(f"Generated {OUT_DIR / fname} ({im.size[0]}x{im.size[1]})")

    # Build a 4x2 contact sheet preview on grass-like dark checkerboard
    cols, rows = 4, 2
    cell_w, cell_h = 220, 242
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (42, 54, 44, 255))
    dr = ImageDraw.Draw(sheet)
    for idx, (title, im) in enumerate(thumbs):
        c, r = idx % cols, idx // cols
        x0, y0 = c * cell_w, r * cell_h
        # Subtle tile border
        dr.rectangle([x0 + 6, y0 + 6, x0 + cell_w - 6, y0 + cell_h - 6], fill=(58, 76, 56, 255), outline=(120, 148, 112, 255), width=2)
        sheet.alpha_composite(im, (x0 + (cell_w - im.width) // 2, y0 + 14))
        dr.text((x0 + 16, y0 + cell_h - 26), title, fill=(246, 244, 224, 255))

    preview_path = OUT_DIR / "_preview_sheet.png"
    sheet.save(preview_path)
    print(f"Saved preview sheet: {preview_path}")


if __name__ == "__main__":
    main()
