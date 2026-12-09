"""
Generate crisp 32x32 pixel-art dropped item/weapon icons using NumPy,
upscaled 4x (nearest-neighbor) to 128x128 RGBA PNGs under public/drop-icons/.

Design notes:
- Flashlight icons face EAST (+X, 0 deg) so OBR token rotation aligns 1:1 with light cone direction.
- Every sprite has a crisp 1px dark outline and subtle ground drop shadow for map readability.
"""

from pathlib import Path
import numpy as np
from PIL import Image

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "drop-icons"
GRID = 32
UPSCALE = 4

# Shared pixel-art palette (R, G, B, A)
PALETTE: dict[str, tuple[int, int, int, int]] = {
    ".": (0, 0, 0, 0),
    # Dark outline & shadows
    "k": (20, 22, 28, 255),
    "K": (36, 39, 48, 255),
    "s": (18, 20, 26, 95),   # soft ground shadow
    # Steel / Gunmetal / Chrome
    "1": (56, 63, 74, 255),  # dark gunmetal
    "2": (92, 102, 116, 255),  # mid steel
    "3": (146, 158, 174, 255),  # light steel
    "4": (214, 224, 236, 255),  # bright chrome
    "w": (246, 249, 255, 255),  # pure white highlight
    # Wood / Leather / Rope
    "b": (82, 46, 24, 255),   # dark walnut
    "B": (128, 74, 38, 255),  # mid wood
    "u": (176, 112, 62, 255),  # light wood / tan
    "U": (214, 162, 102, 255),  # pale rope / brass-tan
    # Red / Crimson / Medical / Fire extinguisher
    "r": (138, 28, 32, 255),
    "R": (208, 46, 48, 255),
    "p": (244, 108, 96, 255),
    # Warm light / Gold / Brass / Flame
    "o": (204, 118, 24, 255),
    "O": (242, 166, 46, 255),
    "y": (254, 224, 96, 255),
    "Y": (255, 248, 196, 255),
    "G": (255, 238, 140, 120),  # translucent warm glow
    "H": (255, 248, 205, 195),  # stronger inner glow
    # Military green / NVG neon green
    "g": (48, 74, 46, 255),
    "m": (82, 118, 74, 255),
    "M": (124, 164, 106, 255),
    "n": (46, 196, 98, 255),
    "N": (144, 255, 174, 255),
    # Glass / Cyan / Medkit white-grey
    "c": (96, 172, 214, 255),
    "C": (182, 232, 255, 255),
    "e": (218, 226, 234, 255),
    "E": (178, 190, 204, 255),
}


def blank() -> np.ndarray:
    return np.zeros((GRID, GRID, 4), dtype=np.uint8)


def put(canvas: np.ndarray, x: int, y: int, col: str) -> None:
    if 0 <= x < GRID and 0 <= y < GRID:
        canvas[y, x] = PALETTE[col]


def rect(canvas: np.ndarray, x0: int, y0: int, x1: int, y1: int, col: str) -> None:
    xa, xb = max(0, min(x0, x1)), min(GRID - 1, max(x0, x1))
    ya, yb = max(0, min(y0, y1)), min(GRID - 1, max(y0, y1))
    canvas[ya : yb + 1, xa : xb + 1] = PALETTE[col]


def line(canvas: np.ndarray, x0: int, y0: int, x1: int, y1: int, col: str, thickness: int = 1) -> None:
    steps = max(abs(x1 - x0), abs(y1 - y0), 1) * 2
    xs = np.round(np.linspace(x0, x1, steps + 1)).astype(int)
    ys = np.round(np.linspace(y0, y1, steps + 1)).astype(int)
    r = thickness // 2
    for x, y in zip(xs, ys):
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                put(canvas, int(x + dx), int(y + dy), col)


def disk(canvas: np.ndarray, cx: float, cy: float, radius: float, col: str) -> None:
    yy, xx = np.ogrid[:GRID, :GRID]
    mask = (xx - cx) ** 2 + (yy - cy) ** 2 <= radius**2
    canvas[mask] = PALETTE[col]


def ring(canvas: np.ndarray, cx: float, cy: float, r_outer: float, r_inner: float, col: str) -> None:
    yy, xx = np.ogrid[:GRID, :GRID]
    d2 = (xx - cx) ** 2 + (yy - cy) ** 2
    mask = (d2 <= r_outer**2) & (d2 >= r_inner**2)
    canvas[mask] = PALETTE[col]


def add_outline_and_shadow(
    canvas: np.ndarray,
    outline_col: str = "k",
    add_shadow: bool = True,
    ignore_alpha_below: int = 220,
) -> np.ndarray:
    """Add crisp 1px 4-neighbor outline around opaque pixels and a subtle ground shadow."""
    out = canvas.copy()
    opaque = canvas[:, :, 3] >= ignore_alpha_below
    padded = np.pad(opaque, 1, mode="constant", constant_values=False)
    dilated = (
        padded[1:-1, 1:-1]
        | padded[:-2, 1:-1]
        | padded[2:, 1:-1]
        | padded[1:-1, :-2]
        | padded[1:-1, 2:]
    )
    border = dilated & (~opaque)
    # Only outline empty/transparent pixels (preserve translucent glows already drawn)
    writable = border & (out[:, :, 3] < ignore_alpha_below)
    out[writable] = PALETTE[outline_col]

    if add_shadow:
        solid = out[:, :, 3] >= ignore_alpha_below
        shadow_src = np.zeros_like(solid)
        shadow_src[2:, 1:] = solid[:-2, :-1]
        shadow_mask = shadow_src & (out[:, :, 3] == 0)
        out[shadow_mask] = PALETTE["s"]

    return out


def blend_layer(base: np.ndarray, overlay: np.ndarray) -> np.ndarray:
    """Alpha-composite overlay over base."""
    out = base.astype(np.float32)
    ov = overlay.astype(np.float32)
    a_ov = ov[:, :, 3:4] / 255.0
    a_bg = out[:, :, 3:4] / 255.0
    a_out = a_ov + a_bg * (1.0 - a_ov)
    safe_a = np.where(a_out > 1e-5, a_out, 1.0)
    rgb = (ov[:, :, :3] * a_ov + out[:, :, :3] * a_bg * (1.0 - a_ov)) / safe_a
    res = np.zeros_like(base)
    res[:, :, :3] = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
    res[:, :, 3] = np.clip(np.round(a_out[:, :, 0] * 255.0), 0, 255).astype(np.uint8)
    return res


# ---------- Individual 32x32 Pixel Sprites ----------

def draw_flashlight(lit: bool = False) -> np.ndarray:
    """Tactical flashlight oriented EAST (0 deg) to match cone direction."""
    c = blank()
    # Tail cap (left)
    rect(c, 4, 13, 6, 18, "1")
    rect(c, 5, 13, 5, 14, "3")
    put(c, 4, 15, "2")
    # Cylindrical grip barrel
    rect(c, 7, 12, 18, 19, "1")
    rect(c, 7, 12, 18, 13, "3")  # upper metal highlight
    rect(c, 7, 14, 18, 15, "2")
    rect(c, 7, 18, 18, 19, "K")  # underside shadow
    # Knurling ridges on body
    for x in (9, 11, 13, 15):
        put(c, x, 15, "1")
        put(c, x, 16, "K")
    # Red/orange power switch on top
    rect(c, 15, 11, 17, 12, "R" if lit else "o")
    put(c, 16, 11, "p" if lit else "O")
    # Tapered neck & wide bezel head (facing East -> right)
    rect(c, 19, 11, 21, 20, "2")
    rect(c, 19, 11, 21, 12, "4")
    rect(c, 19, 19, 21, 20, "1")
    rect(c, 22, 10, 24, 21, "1")
    rect(c, 22, 10, 23, 12, "3")
    rect(c, 22, 13, 23, 18, "2")
    # Lens / reflector face
    if lit:
        rect(c, 24, 11, 25, 20, "y")
        rect(c, 24, 13, 25, 18, "Y")
        rect(c, 25, 14, 25, 17, "w")
    else:
        rect(c, 24, 11, 25, 20, "3")
        rect(c, 24, 12, 24, 14, "C")
        rect(c, 24, 15, 24, 18, "c")

    outlined = add_outline_and_shadow(c)

    if lit:
        # Soft translucent forward glow fan on the east tip
        glow = blank()
        yy, xx = np.ogrid[:GRID, :GRID]
        dx = xx - 24.5
        dy = yy - 15.5
        in_fan = (dx >= 1) & (dx <= 7) & (np.abs(dy) <= dx * 0.85 + 2.2)
        inner_fan = (dx >= 1) & (dx <= 4.5) & (np.abs(dy) <= dx * 0.55 + 1.5)
        glow[in_fan] = PALETTE["G"]
        glow[inner_fan] = PALETTE["H"]
        outlined = blend_layer(outlined, glow)
    return outlined


def draw_handgun() -> np.ndarray:
    """Semi-auto / revolver pistol pointing right-up slightly."""
    c = blank()
    # Top slide / barrel
    rect(c, 7, 9, 24, 14, "2")
    rect(c, 7, 9, 24, 10, "4")
    rect(c, 8, 11, 23, 11, "3")
    rect(c, 7, 13, 24, 14, "1")
    # Front sight & rear notch
    put(c, 23, 8, "1")
    put(c, 8, 8, "1")
    # Ejection port & slide serrations
    rect(c, 15, 10, 18, 11, "1")
    for x in (9, 11, 13):
        put(c, x, 11, "1")
        put(c, x, 12, "1")
    # Receiver frame under barrel
    rect(c, 9, 14, 21, 16, "1")
    rect(c, 10, 15, 19, 15, "2")
    # Trigger guard & trigger
    rect(c, 14, 16, 19, 19, "1")
    rect(c, 15, 16, 18, 18, ".")
    put(c, 16, 17, "3")
    # Angled walnut grip
    for i in range(9):
        gx = 10 - i // 3
        gy = 15 + i
        rect(c, gx, gy, gx + 4, gy, "B")
        put(c, gx, gy, "u")
        put(c, gx + 4, gy, "b")
    rect(c, 7, 23, 12, 24, "1")  # magazine baseplate
    return add_outline_and_shadow(c)


def draw_rifle() -> np.ndarray:
    """Diagonal tactical / SKS rifle from bottom-left to top-right."""
    c = blank()
    # Long steel barrel (upper-right)
    line(c, 15, 15, 27, 5, "2", 2)
    line(c, 15, 14, 26, 4, "4", 1)
    # Front sight post
    put(c, 26, 3, "1")
    put(c, 27, 4, "1")
    # Receiver & scope rail
    line(c, 11, 18, 19, 11, "1", 3)
    line(c, 12, 16, 18, 11, "3", 1)
    # Curved magazine hanging downward
    line(c, 16, 16, 18, 22, "1", 2)
    line(c, 16, 17, 17, 21, "2", 1)
    # Wooden/tactical stock & forend
    line(c, 5, 25, 12, 19, "B", 3)
    line(c, 4, 24, 11, 18, "u", 1)
    line(c, 6, 26, 12, 21, "b", 1)
    # Buttpad
    line(c, 3, 24, 5, 27, "1", 1)
    # Forend handguard
    line(c, 15, 16, 21, 11, "B", 2)
    line(c, 16, 15, 21, 10, "u", 1)
    return add_outline_and_shadow(c)


def draw_shotgun() -> np.ndarray:
    """12-gauge pump-action shotgun with crisp buttstock, steel barrel & red shell breech."""
    c = blank()
    # Long twin steel barrel + mag tube (upper-right)
    line(c, 12, 17, 27, 5, "2", 2)
    line(c, 12, 16, 27, 4, "4", 1)
    line(c, 15, 17, 25, 9, "1", 1)
    # Chunky ribbed wooden pump forend
    line(c, 17, 15, 22, 11, "B", 2)
    line(c, 18, 15, 22, 12, "b", 1)
    line(c, 17, 14, 21, 10, "u", 1)
    # Steel receiver + crimson ejection port shell
    line(c, 10, 19, 15, 15, "1", 3)
    rect(c, 12, 16, 14, 17, "R")
    put(c, 13, 16, "p")
    # Trigger guard
    put(c, 12, 19, "1")
    put(c, 13, 19, "1")
    # Crisp angular walnut buttstock (slender wrist widening to flat buttpad)
    line(c, 9, 20, 11, 18, "B", 2)
    line(c, 4, 24, 9, 20, "B", 3)
    line(c, 4, 23, 9, 19, "u", 1)
    line(c, 6, 26, 10, 22, "b", 2)
    line(c, 3, 23, 6, 27, "1", 1)  # recoil buttpad
    return add_outline_and_shadow(c)


def draw_blade() -> np.ndarray:
    """Combat knife / tactical dagger diagonal with razor-clean silver bevel."""
    c = blank()
    # Smooth diagonal dagger blade (top-right)
    for t in range(13):
        bx = 14 + t
        by = 17 - t
        put(c, bx, by, "3")
        if t < 12:
            put(c, bx, by - 1, "w")
            put(c, bx + 1, by, "2")
        if t < 10:
            put(c, bx + 1, by + 1, "1")
            put(c, bx - 1, by - 1, "4")
    put(c, 27, 4, "w")
    # Brass crossguard
    line(c, 10, 15, 16, 21, "o", 2)
    line(c, 10, 14, 15, 19, "y", 1)
    # Wrapped leather grip
    for t in range(6):
        gx = 11 - t
        gy = 19 + t
        put(c, gx, gy, "B" if t % 2 == 0 else "b")
        put(c, gx + 1, gy, "b")
        put(c, gx, gy - 1, "u" if t % 2 == 0 else "B")
    # Brass pommel
    rect(c, 4, 24, 6, 26, "o")
    put(c, 5, 24, "y")
    return add_outline_and_shadow(c)


def draw_blunt() -> np.ndarray:
    """Iconic red steel crowbar with polished curved pry claw."""
    c = blank()
    # Main red shaft
    line(c, 8, 24, 22, 10, "R", 3)
    line(c, 8, 23, 22, 9, "p", 1)
    line(c, 9, 25, 23, 11, "r", 1)
    # Top hooked steel pry claw
    line(c, 22, 10, 25, 6, "3", 2)
    line(c, 25, 6, 22, 4, "4", 2)
    line(c, 22, 4, 19, 6, "3", 1)
    put(c, 24, 5, "w")
    # Bottom chisel tip
    line(c, 8, 24, 5, 26, "3", 2)
    put(c, 5, 25, "4")
    return add_outline_and_shadow(c)


def draw_thrown() -> np.ndarray:
    """Fragmentation hand grenade with pin ring & spoon lever."""
    c = blank()
    # Olive body
    disk(c, 15.5, 18.5, 7.2, "g")
    disk(c, 14.5, 17.5, 5.2, "m")
    # Pineapple grid segments
    for y in (15, 18, 21):
        line(c, 10, y, 21, y, "K", 1)
    for x in (13, 16, 19):
        line(c, x, 13, x, 24, "K", 1)
    # Highlights on upper-left segments
    for px, py in ((12, 14), (14, 14), (11, 16), (14, 16), (12, 19)):
        put(c, px, py, "M")
    # Fuse neck
    rect(c, 13, 8, 18, 11, "2")
    rect(c, 14, 8, 16, 10, "4")
    # Spoon lever on right side
    line(c, 18, 9, 22, 11, "3", 1)
    line(c, 22, 11, 23, 19, "2", 2)
    line(c, 22, 11, 22, 18, "4", 1)
    # Brass pull-ring on left
    ring(c, 10.5, 9.5, 2.7, 1.3, "O")
    put(c, 9, 8, "y")
    return add_outline_and_shadow(c)


def draw_flare() -> np.ndarray:
    """Emergency road flare with burning white-hot spark tip."""
    c = blank()
    # Red tubular body (diagonal)
    line(c, 8, 24, 21, 11, "R", 4)
    line(c, 8, 22, 20, 10, "p", 1)
    line(c, 9, 25, 22, 12, "r", 1)
    # White safety stripes
    line(c, 12, 19, 14, 21, "w", 1)
    line(c, 16, 15, 18, 17, "w", 1)
    # End cap
    line(c, 6, 24, 9, 27, "1", 2)
    # Ignited bright flare tip
    disk(c, 23, 9, 3.2, "O")
    disk(c, 23, 9, 2.1, "y")
    disk(c, 23, 9, 1.1, "w")
    for sx, sy in ((26, 6), (22, 4), (27, 10), (20, 6)):
        put(c, sx, sy, "Y")
    out = add_outline_and_shadow(c)
    glow = blank()
    disk(glow, 23, 9, 6.0, "G")
    return blend_layer(out, glow)


def draw_lighter() -> np.ndarray:
    """Brushed silver flip-top Zippo lighter with flame."""
    c = blank()
    # Main silver case
    rect(c, 11, 14, 20, 25, "3")
    rect(c, 12, 15, 14, 24, "4")
    rect(c, 13, 15, 13, 24, "w")
    rect(c, 18, 15, 20, 25, "2")
    # Open lid tilted left
    line(c, 11, 14, 7, 9, "3", 3)
    line(c, 11, 13, 7, 8, "4", 1)
    # Chimney guard
    rect(c, 14, 11, 18, 14, "2")
    put(c, 15, 12, "1")
    put(c, 17, 12, "1")
    # Flame
    disk(c, 16, 8, 2.5, "O")
    disk(c, 16, 7.5, 1.5, "y")
    put(c, 16, 8, "w")
    put(c, 16, 5, "O")
    return add_outline_and_shadow(c)


def draw_headlamp() -> np.ndarray:
    """Elastic headstrap + front LED headlamp module."""
    c = blank()
    # Curved elastic strap loop
    ring(c, 15.5, 16.5, 9.5, 7.2, "1")
    ring(c, 15.5, 16.0, 9.2, 8.2, "2")
    # Front lamp housing at right/bottom-front
    rect(c, 18, 11, 25, 20, "2")
    rect(c, 19, 12, 23, 13, "4")
    rect(c, 22, 12, 25, 19, "y")
    rect(c, 23, 13, 24, 18, "Y")
    rect(c, 24, 14, 24, 17, "w")
    # Red accent clip
    rect(c, 18, 14, 20, 17, "R")
    return add_outline_and_shadow(c)


def draw_nvg() -> np.ndarray:
    """Dual-tube tactical night vision goggles with green glowing lenses."""
    c = blank()
    # Center bridge & helmet mount
    rect(c, 13, 8, 18, 15, "1")
    rect(c, 14, 9, 17, 11, "3")
    rect(c, 11, 13, 20, 17, "1")
    rect(c, 12, 14, 19, 15, "2")
    # Left & right binocular tubes
    disk(c, 10.5, 18.5, 5.2, "1")
    disk(c, 21.5, 18.5, 5.2, "1")
    disk(c, 10.5, 18.5, 3.8, "K")
    disk(c, 21.5, 18.5, 3.8, "K")
    # Bright green phosphor objective lenses
    disk(c, 10.5, 18.5, 2.7, "n")
    disk(c, 21.5, 18.5, 2.7, "n")
    disk(c, 9.8, 17.6, 1.2, "N")
    disk(c, 20.8, 17.6, 1.2, "N")
    put(c, 9, 17, "w")
    put(c, 20, 17, "w")
    return add_outline_and_shadow(c)


def draw_medkit() -> np.ndarray:
    """Classic white first-aid kit with bold red cross & steel latches."""
    c = blank()
    # Top carrying handle
    rect(c, 12, 7, 19, 10, "1")
    rect(c, 13, 8, 18, 10, ".")
    rect(c, 13, 7, 18, 7, "3")
    # Main white hardcase
    rect(c, 6, 10, 25, 24, "e")
    rect(c, 7, 11, 24, 13, "w")
    rect(c, 6, 22, 25, 24, "E")
    # Metallic latches
    rect(c, 9, 10, 11, 12, "3")
    rect(c, 20, 10, 22, 12, "3")
    # Bold red cross
    rect(c, 14, 13, 17, 21, "R")
    rect(c, 11, 16, 20, 18, "R")
    rect(c, 14, 13, 15, 15, "p")
    rect(c, 11, 16, 13, 16, "p")
    return add_outline_and_shadow(c)


def draw_extinguisher() -> np.ndarray:
    """Red dry-powder fire extinguisher with pressure gauge and nozzle hose."""
    c = blank()
    # Red cylinder tank
    rect(c, 10, 11, 19, 26, "R")
    rect(c, 11, 10, 18, 11, "R")
    rect(c, 11, 11, 13, 25, "p")  # specular vertical highlight
    put(c, 12, 12, "w")
    rect(c, 17, 11, 19, 26, "r")  # right cylinder shadow
    # White instruction label band
    rect(c, 11, 17, 18, 21, "e")
    rect(c, 12, 18, 17, 18, "2")
    rect(c, 12, 20, 16, 20, "1")
    # Valve & squeeze handle
    rect(c, 13, 7, 16, 10, "2")
    line(c, 14, 7, 19, 5, "1", 2)
    put(c, 14, 8, "w")  # gauge face
    # Black discharge hose & wide horn nozzle on right
    line(c, 16, 9, 22, 12, "K", 1)
    line(c, 22, 12, 23, 20, "K", 1)
    rect(c, 21, 20, 25, 23, "1")
    rect(c, 22, 20, 23, 22, "2")
    return add_outline_and_shadow(c)


def draw_handcuffs() -> np.ndarray:
    """Twin polished steel handcuffs linked by short chain."""
    c = blank()
    # Left & right steel cuff rings
    ring(c, 9.5, 17.5, 5.6, 3.3, "3")
    ring(c, 22.5, 14.5, 5.6, 3.3, "3")
    # Top-left bright specular highlights
    ring(c, 9.0, 16.8, 5.1, 4.1, "4")
    ring(c, 22.0, 13.8, 5.1, 4.1, "4")
    put(c, 7, 14, "w")
    put(c, 20, 11, "w")
    # Keyhole lock boxes
    rect(c, 12, 13, 15, 16, "2")
    rect(c, 17, 13, 20, 16, "2")
    put(c, 13, 14, "1")
    put(c, 18, 14, "1")
    # Connecting chain links
    line(c, 14, 15, 18, 15, "4", 1)
    return add_outline_and_shadow(c)


def draw_rope() -> np.ndarray:
    """Coiled hemp / climbing rope with woven strands."""
    c = blank()
    ring(c, 16, 16, 9.5, 4.5, "B")
    ring(c, 16, 16, 8.6, 5.4, "u")
    ring(c, 16, 16, 7.2, 6.2, "U")
    # Diagonal strand notches around coil
    for ang in np.linspace(0, 2 * np.pi, 14, endpoint=False):
        x0 = int(round(16 + 5.0 * np.cos(ang)))
        y0 = int(round(16 + 5.0 * np.sin(ang)))
        x1 = int(round(16 + 9.0 * np.cos(ang + 0.18)))
        y1 = int(round(16 + 9.0 * np.sin(ang + 0.18)))
        line(c, x0, y0, x1, y1, "b", 1)
    # Binding strap on right side
    rect(c, 20, 14, 26, 18, "b")
    rect(c, 21, 15, 25, 16, "B")
    # Loose rope tail at bottom-left
    line(c, 9, 22, 6, 26, "u", 2)
    put(c, 6, 26, "U")
    return add_outline_and_shadow(c)


def draw_misc() -> np.ndarray:
    """Compact tactical satchel / utility pouch (clean fallback)."""
    c = blank()
    # Leather/canvas pouch body
    rect(c, 7, 11, 24, 24, "B")
    rect(c, 8, 12, 23, 16, "u")  # top flap
    rect(c, 7, 22, 24, 24, "b")  # bottom shadow
    line(c, 7, 16, 24, 16, "b", 1)  # flap crease
    # Strap & brass buckle
    rect(c, 14, 14, 17, 20, "b")
    rect(c, 14, 16, 17, 18, "O")
    put(c, 15, 17, "y")
    # Top loop handle
    rect(c, 13, 8, 18, 10, "1")
    rect(c, 14, 9, 17, 10, ".")
    return add_outline_and_shadow(c)


SPRITES: dict[str, np.ndarray] = {
    "handgun": draw_handgun(),
    "rifle": draw_rifle(),
    "shotgun": draw_shotgun(),
    "blade": draw_blade(),
    "blunt": draw_blunt(),
    "thrown": draw_thrown(),
    "flashlight": draw_flashlight(lit=False),
    "flashlight_lit": draw_flashlight(lit=True),
    "flare": draw_flare(),
    "lighter": draw_lighter(),
    "headlamp": draw_headlamp(),
    "nvg": draw_nvg(),
    "medkit": draw_medkit(),
    "extinguisher": draw_extinguisher(),
    "handcuffs": draw_handcuffs(),
    "rope": draw_rope(),
    "misc": draw_misc(),
}


def upscale_nearest(arr: np.ndarray, factor: int) -> np.ndarray:
    return np.repeat(np.repeat(arr, factor, axis=0), factor, axis=1)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, sprite in SPRITES.items():
        big = upscale_nearest(sprite, UPSCALE)
        img = Image.fromarray(big, mode="RGBA")
        out_path = OUT_DIR / f"{name}.png"
        img.save(out_path, optimize=True)
        print(f"wrote {out_path.name} ({img.size[0]}x{img.size[1]}, {out_path.stat().st_size} B)")

    # Save a contact sheet for quick visual inspection
    cols = 6
    rows = (len(SPRITES) + cols - 1) // cols
    cell = GRID * UPSCALE + 16
    sheet = np.full((rows * cell, cols * cell, 4), (48, 52, 60, 255), dtype=np.uint8)
    for idx, (name, sprite) in enumerate(SPRITES.items()):
        r, col_idx = divmod(idx, cols)
        big = upscale_nearest(sprite, UPSCALE)
        y0 = r * cell + 8
        x0 = col_idx * cell + 8
        # Draw subtle checkerboard tile background
        for cy in range(0, GRID * UPSCALE, 16):
            for cx in range(0, GRID * UPSCALE, 16):
                bg = (68, 72, 82, 255) if ((cx // 16 + cy // 16) % 2 == 0) else (58, 62, 72, 255)
                sheet[y0 + cy : y0 + cy + 16, x0 + cx : x0 + cx + 16] = bg
        tile = sheet[y0 : y0 + GRID * UPSCALE, x0 : x0 + GRID * UPSCALE]
        sheet[y0 : y0 + GRID * UPSCALE, x0 : x0 + GRID * UPSCALE] = blend_layer(tile, big)

    preview_path = Path(r"C:\Users\lenovo\.gemini\antigravity\brain\2da273b3-75cb-4251-98d1-31f30e0873c8\scratch\drop_icons_sheet.png")
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(sheet, mode="RGBA").save(preview_path)
    print(f"preview saved to {preview_path}")


if __name__ == "__main__":
    main()
