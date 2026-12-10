"""
Generate 1999 Analog-Horror x Buddy-Show tokens using NumPy (V4 Final):
1. Boss "The Announcer" (报幕员 · CCF 娃娃本体 × SMPTE 停播彩条 × CRT 黑白雪花, 64x64 -> 192x192):
   - Directly aligned with the user's CCF horror doll CGs (smooth pale hairless oval head,
     slender charcoal-black hovering torso & long thin arms, fine monochrome film grain —
     ZERO fuzzy poppy-playtime fur, ZERO cartoon red tongue!)
   - announcer_standby.png : CCF CG #2 vibe — mouthless pale oval head with razor-sharp
     white-rimmed pitch-black staring eyes, dark slender body with faint dormant SMPTE bar trace.
   - announcer_live.png    : CCF CG #3 + #1 vibe — pale head splits into a hollow pitch-black
     crescent grin with subtle burnt-crimson socket shadow, while vivid SMPTE color-bar signal
     slices & crisp monochrome CRT static snow bands tear across its slender dark torso!
2. 6 Animated Objects (1:1 Still <-> Buddy-Show / DHMIS Awake diff; bedsheet replaced by 2F backpack):
   - toy_car     : close-set Buddy ping-pong eyes on hood + dark bumper grin
   - lawnmower   : NO Rolling-Stones red lips! Red steel deck naturally splits open into a
                   pitch-black jagged steel-tooth mechanical maw + two blank staring eyes on hood
   - garden_hose : chunky white-gloved Muppet hand reaching out of brass nozzle
   - backpack    : 2F Kids' Zipper Backpack (direct homage to Buddy-Show pink/blue/yellow bag!)
                   Still (zipped closed) <-> Awake (front zipper unzips into dark gaping mouth
                   ready to clamp over an investigator's head to blind them + blank Buddy eyes!)
   - bbq_grill   : Buddy-Show blue mailbox homage! Hinged lid + glowing coal maw + twin eyes
   - saw_hammer  : DHMIS teaching-tool homage! Pipe-cleaner arms + fierce brows & ping-pong eyes

Outputs under public/tokens/act1-weirdcore/.
"""

from pathlib import Path
import math
import numpy as np
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "tokens" / "act1-weirdcore"
GRID = 48
GRID_3D = 64

# =============================================================================
# Part 1: 3D Software Rasterizer & Analog Film / Static Effects
# =============================================================================


def rot_xyz(rx: float, ry: float, rz: float) -> np.ndarray:
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    mx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    my = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    mz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return mz @ my @ mx


class Soft3DScene:
    """Smooth matte 3D rasterizer for stark eerie 1999 CG / analog-horror silhouettes."""

    def __init__(self, size: int = GRID_3D, cam_z: float = 4.65, fov: float = 70.0):
        self.size = size
        self.cam_z = cam_z
        self.fov = fov
        self.color = np.zeros((size, size, 4), dtype=np.uint8)
        self.zbuf = np.full((size, size), -1e9, dtype=float)
        self.light_dir = np.array([-0.22, -0.58, 0.78])
        self.light_dir /= np.linalg.norm(self.light_dir)
        self.tris: list[tuple[np.ndarray, np.ndarray, np.ndarray, tuple[int, int, int], bool]] = []

    def add_tri(
        self,
        v0: np.ndarray,
        v1: np.ndarray,
        v2: np.ndarray,
        rgb: tuple[int, int, int],
        unlit: bool = False,
    ) -> None:
        self.tris.append((v0, v1, v2, rgb, unlit))

    def add_box(
        self,
        center: tuple[float, float, float],
        half_ext: tuple[float, float, float],
        rot: tuple[float, float, float],
        rgb: tuple[int, int, int],
        unlit: bool = False,
    ) -> None:
        hx, hy, hz = half_ext
        c = np.array(center, dtype=float)
        R = rot_xyz(*rot)
        corners = np.array(
            [
                [-hx, -hy, -hz],
                [hx, -hy, -hz],
                [hx, hy, -hz],
                [-hx, hy, -hz],
                [-hx, -hy, hz],
                [hx, -hy, hz],
                [hx, hy, hz],
                [-hx, hy, hz],
            ],
            dtype=float,
        )
        V = (corners @ R.T) + c
        for a, b, d, e in [
            (4, 5, 6, 7),
            (1, 0, 3, 2),
            (0, 4, 7, 3),
            (5, 1, 2, 6),
            (0, 1, 5, 4),
            (3, 7, 6, 2),
        ]:
            self.add_tri(V[a], V[b], V[d], rgb, unlit=unlit)
            self.add_tri(V[a], V[d], V[e], rgb, unlit=unlit)

    def add_sphere(
        self,
        center: tuple[float, float, float],
        radii: tuple[float, float, float],
        rot: tuple[float, float, float],
        rgb: tuple[int, int, int],
        lat_steps: int = 10,
        lon_steps: int = 14,
        unlit: bool = False,
    ) -> None:
        c = np.array(center, dtype=float)
        rx, ry, rz = radii
        R = rot_xyz(*rot)
        rings: list[list[np.ndarray]] = []
        for i in range(1, lat_steps):
            theta = math.pi * i / lat_steps - math.pi / 2.0
            ct, st = math.cos(theta), math.sin(theta)
            ring = []
            for j in range(lon_steps):
                phi = 2 * math.pi * j / lon_steps
                p = np.array([ct * math.cos(phi) * rx, st * ry, ct * math.sin(phi) * rz])
                ring.append((p @ R.T) + c)
            rings.append(ring)
        top_pole = (np.array([0.0, -ry, 0.0]) @ R.T) + c
        bot_pole = (np.array([0.0, ry, 0.0]) @ R.T) + c
        for j in range(lon_steps):
            jn = (j + 1) % lon_steps
            self.add_tri(top_pole, rings[0][jn], rings[0][j], rgb, unlit=unlit)
            self.add_tri(bot_pole, rings[-1][j], rings[-1][jn], rgb, unlit=unlit)
        for i in range(len(rings) - 1):
            for j in range(lon_steps):
                jn = (j + 1) % lon_steps
                self.add_tri(rings[i][j], rings[i][jn], rings[i + 1][jn], rgb, unlit=unlit)
                self.add_tri(rings[i][j], rings[i + 1][jn], rings[i + 1][j], rgb, unlit=unlit)

    def _project(self, v: np.ndarray) -> tuple[float, float, float]:
        z = self.cam_z - v[2]
        f = self.fov / max(z, 0.25)
        return self.size * 0.5 + v[0] * f, self.size * 0.5 + v[1] * f, v[2]

    def render(self) -> np.ndarray:
        yy, xx = np.mgrid[: self.size, : self.size]
        px = xx + 0.5
        py = yy + 0.5
        for v0, v1, v2, base_rgb, unlit in self.tris:
            n = np.cross(v1 - v0, v2 - v0)
            n_len = np.linalg.norm(n)
            if n_len < 1e-7:
                continue
            n = n / n_len
            p0, p1, p2 = self._project(v0), self._project(v1), self._project(v2)
            area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0])
            if abs(area) < 1e-4:
                continue
            if area < 0:
                p1, p2 = p2, p1
                area = -area
                n = -n

            min_x = max(0, int(math.floor(min(p0[0], p1[0], p2[0]))))
            max_x = min(self.size - 1, int(math.ceil(max(p0[0], p1[0], p2[0]))))
            min_y = max(0, int(math.floor(min(p0[1], p1[1], p2[1]))))
            max_y = min(self.size - 1, int(math.ceil(max(p0[1], p1[1], p2[1]))))
            if min_x > max_x or min_y > max_y:
                continue

            sub_x = px[min_y : max_y + 1, min_x : max_x + 1]
            sub_y = py[min_y : max_y + 1, min_x : max_x + 1]
            w0 = (p1[0] - sub_x) * (p2[1] - sub_y) - (p1[1] - sub_y) * (p2[0] - sub_x)
            w1 = (p2[0] - sub_x) * (p0[1] - sub_y) - (p2[1] - sub_y) * (p0[0] - sub_x)
            w2 = (p0[0] - sub_x) * (p1[1] - sub_y) - (p0[1] - sub_y) * (p1[0] - sub_x)
            inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
            if not np.any(inside):
                continue

            z_interp = (w0 * p0[2] + w1 * p1[2] + w2 * p2[2]) / area
            sub_zbuf = self.zbuf[min_y : max_y + 1, min_x : max_x + 1]
            vis = inside & (z_interp > sub_zbuf)
            if not np.any(vis):
                continue

            # Dramatic eerie overhead analog flashlight shading (like CCF CG #2 & #3!)
            ndotl = max(0.0, float(np.dot(n, self.light_dir)))
            shade = 1.0 if unlit else (0.30 + 0.78 * (ndotl ** 1.15))

            col_slice = self.color[min_y : max_y + 1, min_x : max_x + 1]
            for ch in range(3):
                val = int(np.clip(base_rgb[ch] * shade, 0, 255))
                col_slice[:, :, ch] = np.where(vis, val, col_slice[:, :, ch])
            col_slice[:, :, 3] = np.where(vis, 255, col_slice[:, :, 3])
            sub_zbuf[vis] = z_interp[vis]

        return self.color.copy()


def apply_fine_film_grain(arr: np.ndarray, strength: int = 11, seed: int = 1999) -> np.ndarray:
    """Subtle monochrome analog photograph/VHS grain (smooth eerie surface, NO fuzzy fur!)."""
    rng = np.random.default_rng(seed)
    sz = arr.shape[0]
    out = arr.copy()
    noise = rng.integers(-strength, strength + 1, size=(sz, sz))
    for y in range(sz):
        for x in range(sz):
            if out[y, x, 3] < 230:
                continue
            d = int(noise[y, x])
            out[y, x, 0] = int(np.clip(int(out[y, x, 0]) + d, 0, 255))
            out[y, x, 1] = int(np.clip(int(out[y, x, 1]) + d, 0, 255))
            out[y, x, 2] = int(np.clip(int(out[y, x, 2]) + d, 0, 255))
    return out


def apply_tv_static_snow(
    arr: np.ndarray,
    snow_boxes: list[tuple[int, int, int, int]],
    floating_motes: list[tuple[int, int, int, int]],
    seed: int = 1717,
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    sz = arr.shape[0]
    out = arr.copy()
    for x0, y0, x1, y1 in snow_boxes:
        for y in range(max(0, y0), min(sz, y1)):
            for x in range(max(0, x0), min(sz, x1)):
                if out[y, x, 3] < 200:
                    continue
                if rng.random() < 0.88:
                    roll = rng.random()
                    if roll < 0.34:
                        v = int(rng.integers(12, 36))
                    elif roll < 0.66:
                        v = int(rng.integers(112, 168))
                    else:
                        v = int(rng.integers(228, 255))
                    out[y, x] = (v, v, min(255, v + 4), 255)
    for x0, y0, w, h in floating_motes:
        for dy in range(h):
            for dx in range(w):
                px, py = x0 + dx, y0 + dy
                if 0 <= px < sz and 0 <= py < sz:
                    v = int(rng.choice([22, 152, 246]))
                    out[py, px] = (v, v, v, 230)
    return out


def finish_sprite_any(cv: np.ndarray, outline_rgba: tuple[int, int, int, int] = (20, 18, 26, 255)) -> np.ndarray:
    sz = cv.shape[0]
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
    out[writable] = outline_rgba

    solid_all = out[:, :, 3] >= 230
    shadow = np.zeros_like(out)
    shadow[2:, 2:][solid_all[: sz - 2, : sz - 2]] = (18, 16, 24, 86)
    res = shadow.copy()
    for y in range(sz):
        for x in range(sz):
            fg = out[y, x]
            if fg[3] == 0:
                continue
            if fg[3] == 255 or res[y, x, 3] == 0:
                res[y, x] = fg
            else:
                a = fg[3] / 255.0
                bg = res[y, x].astype(float)
                out_a = a + (bg[3] / 255.0) * (1.0 - a)
                rgb = (fg[:3] * a + bg[:3] * (bg[3] / 255.0) * (1.0 - a)) / max(out_a, 1e-6)
                res[y, x] = (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(min(255, out_a * 255)))
    return res


def apply_crt_glitch_any(
    arr: np.ndarray,
    tear_rows: list[tuple[int, int]] | None = None,
    fringe_alpha: int = 86,
) -> np.ndarray:
    sz = arr.shape[0]
    res = arr.copy()
    opaque = arr[:, :, 3] >= 230
    cyan_edge = np.zeros((sz, sz), dtype=bool)
    cyan_edge[:, :-1] = opaque[:, 1:] & (~opaque[:, :-1])
    mag_edge = np.zeros((sz, sz), dtype=bool)
    mag_edge[:, 1:] = opaque[:, :-1] & (~opaque[:, 1:])
    for y in range(sz):
        for x in range(sz):
            if cyan_edge[y, x] and res[y, x, 3] < 110:
                res[y, x] = (46, 236, 255, fringe_alpha)
            elif mag_edge[y, x] and res[y, x, 3] < 110:
                res[y, x] = (255, 52, 152, fringe_alpha)
    for ry, shift in (tear_rows or []):
        if 0 <= ry < sz:
            res[ry] = np.roll(res[ry], shift, axis=0)
    return res


def draw_disk_any(cv: np.ndarray, cx: float, cy: float, r: float, rgba: tuple[int, int, int, int]) -> None:
    sz = cv.shape[0]
    yy, xx = np.ogrid[:sz, :sz]
    cv[(xx - cx) ** 2 + (yy - cy) ** 2 <= r * r] = rgba


def draw_ellipse_any(
    cv: np.ndarray, cx: float, cy: float, rx: float, ry: float, rgba: tuple[int, int, int, int]
) -> None:
    sz = cv.shape[0]
    yy, xx = np.ogrid[:sz, :sz]
    cv[((xx - cx) / max(rx, 0.1)) ** 2 + ((yy - cy) / max(ry, 0.1)) ** 2 <= 1.0] = rgba


# =============================================================================
# Part 2: Boss "The Announcer" (CCF 娃娃本体 × SMPTE 停播彩条切块 × CRT 雪花!)
# =============================================================================

def make_announcer_ccf_smpte(live: bool) -> np.ndarray:
    """
    Directly matches the user's CCF horror doll CGs while preserving the iconic SMPTE color-bar motif:
    - Smooth pale ash-white hairless oval head (slight eerie tilt like CG #2)
    - Long thin neck + gaunt charcoal-black hovering figure & long spindly arms
    - Standby (CG #2): mouthless pale head, stark white-ringed hollow pitch-black eyes,
      faint desaturated SMPTE color bars bleeding dimly across the dark chest.
    - Live (CG #3 + #1 + SMPTE): pale head splits into a pitch-black hollow crescent grin
      with dark burnt-crimson eye shadow; crisp SMPTE vertical color bars + monochrome CRT
      static snow bands slice right through its gaunt dark body!
    """
    sc = Soft3DScene(GRID_3D, cam_z=4.7, fov=71.0)
    body_col = (44, 42, 46)
    head_col = (212, 214, 216) if not live else (228, 224, 224)

    # 1. Gaunt slender neck & narrow dark charcoal torso (just like CCF CG #2 & #3!)
    sc.add_box((0.0, -0.02, 0.0), (0.14, 0.28, 0.14), (0.0, 0.0, -0.05), (96, 94, 98))
    sc.add_sphere((0.0, 0.48, 0.0), (0.36, 0.56, 0.24), (0.06, 0.0, 0.0), body_col)
    # Long gaunt spindly drooping arms (CCF CG #2 silhouette!)
    sc.add_box((-0.44, 0.58, 0.02), (0.10, 0.54, 0.10), (0.0, 0.0, 0.14), body_col)
    sc.add_box((0.44, 0.58, 0.02), (0.10, 0.54, 0.10), (0.0, 0.0, -0.14), body_col)
    # Tapered hovering dark legs fading downward
    sc.add_box((-0.16, 1.12, 0.0), (0.10, 0.34, 0.10), (0.0, 0.0, 0.05), (34, 32, 38))
    sc.add_box((0.16, 1.12, 0.0), (0.10, 0.34, 0.10), (0.0, 0.0, -0.05), (34, 32, 38))

    # 2. Smooth pale hairless oval head tilted eerily slightly right (CCF CG #2 & #3!)
    head_rot = (0.08, 0.06, 0.10) if not live else (0.06, -0.06, -0.08)
    sc.add_sphere((0.0, -0.68, 0.06), (0.48, 0.62, 0.46), head_rot, head_col, lat_steps=11, lon_steps=16)

    arr = sc.render()
    arr = apply_fine_film_grain(arr, strength=10, seed=1999 if live else 1998)

    # 3. SMPTE Color-Bar Signal Slice tearing cleanly across the gaunt dark torso!
    #    (Dormant = dim muted ghost bars; Live = crisp vivid 1999 broadcast test-card band!)
    if live:
        smpte = [
            (246, 224, 52),  # Yellow
            (46, 224, 238),  # Cyan
            (68, 218, 86),   # Green
            (238, 60, 186),  # Magenta
            (232, 52, 56),   # Red
            (58, 92, 236),   # Blue
        ]
        # Clean broadcast signal slice spanning torso rows y=34..47 (with slight horizontal VHS glitch offset!)
        for y in range(34, 48):
            for x in range(18, 46):
                if arr[y, x, 3] < 230:
                    continue
                bar_idx = min(5, max(0, (x - 22) // 3))
                if 22 <= x < 40:
                    col = smpte[bar_idx]
                    # Subtle horizontal CRT scanline darkening every 2nd row
                    dim = 0.86 if y % 2 == 1 else 1.0
                    arr[y, x] = (int(col[0] * dim), int(col[1] * dim), int(col[2] * dim), 255)
    else:
        # Standby: very faint desaturated ghost SMPTE trace across chest (hinting its broadcast nature!)
        muted = [(106, 100, 62), (58, 96, 100), (60, 94, 66), (98, 58, 88), (96, 56, 58), (56, 66, 98)]
        for y in range(37, 45):
            for x in range(23, 41):
                if arr[y, x, 3] < 230:
                    continue
                bar_idx = min(5, max(0, (x - 23) // 3))
                col = muted[bar_idx]
                arr[y, x] = (col[0], col[1], col[2], 255)

    # 4. CCF Doll Facial Features (PURE Analog Horror — NO cartoon tongue, NO red lipstick!)
    if not live:
        # CCF CG #2: MOUTHLESS pale head with TWO razor-sharp white-ringed hollow pitch-black eyes!
        for ecx, ecy in [(27.8, 17.5), (36.8, 18.8)]:
            # Faint bruised ash-grey eye socket shading
            draw_disk_any(arr, ecx, ecy, 4.3, (124, 128, 136, 255))
            # Stark thin white iris ring + huge pitch-black staring void center!
            draw_disk_any(arr, ecx, ecy, 3.6, (250, 252, 255, 255))
            draw_disk_any(arr, ecx, ecy, 2.7, (8, 8, 12, 255))
    else:
        # CCF CG #3 + #1: Deep shadowy eye sockets + hollow pitch-black eyes + wide pitch-black crescent grin!
        for ecx, ecy in [(26.8, 17.8), (36.4, 17.2)]:
            # Subtle burnt-crimson/charcoal socket bruising (CG #1 echo!)
            draw_ellipse_any(arr, ecx, ecy, 4.6, 3.8, (88, 42, 46, 255))
            draw_ellipse_any(arr, ecx, ecy, 3.8, 3.0, (242, 244, 248, 255))
            draw_disk_any(arr, ecx, ecy, 2.6, (6, 6, 10, 255))
        # Iconic CCF CG #3 wide hollow pitch-black crescent smile (curved upward at corners!)
        yy, xx = np.mgrid[:GRID_3D, :GRID_3D]
        # Crescent curve: between lower parabola and upper parabola
        dx = xx - 31.6
        upper_y = 22.8 + 0.042 * (dx ** 2)
        lower_y = 28.4 - 0.055 * (dx ** 2)
        mouth_mask = (np.abs(dx) <= 7.8) & (yy >= upper_y) & (yy <= lower_y)
        # Soft dark burnt-charcoal smear edge + pure black hollow cavity
        smear_mask = (np.abs(dx) <= 8.6) & (yy >= upper_y - 1.0) & (yy <= lower_y + 1.0)
        arr[smear_mask & (arr[:, :, 3] >= 230)] = (74, 36, 40, 255)
        arr[mouth_mask & (arr[:, :, 3] >= 230)] = (6, 6, 10, 255)

        # Crisp CRT Black-and-White Static Snow slicing through right cheek & SMPTE band!
        arr = apply_tv_static_snow(
            arr,
            snow_boxes=[
                (35, 13, 44, 17),  # crisp snow slice skimming upper-right forehead/eye
                (20, 41, 44, 44),  # sharp monochrome static bar cutting across SMPTE color bars!
            ],
            floating_motes=[],
            seed=199917,
        )

    res = finish_sprite_any(arr, outline_rgba=(16, 14, 20, 255))
    if live:
        res = apply_crt_glitch_any(res, tear_rows=[(15, 1), (42, -1)], fringe_alpha=120)
        # Sharp un-outlined CRT static snow horizontal streaks drifting around figure
        res = apply_tv_static_snow(
            res,
            snow_boxes=[],
            floating_motes=[
                (11, 15, 5, 1),
                (48, 18, 4, 1),
                (12, 41, 4, 1),
                (47, 44, 6, 1),
                (14, 29, 3, 1),
            ],
            seed=199931,
        )
    return res


# =============================================================================
# Part 3: 2D Helpers & 6 Buddy-Show / DHMIS Objects (NO Rolling-Stones Lips!)
# =============================================================================

P: dict[str, tuple[int, int, int, int]] = {
    ".": (0, 0, 0, 0),
    "k": (42, 20, 18, 255),
    "K": (20, 18, 26, 255),
    "s": (24, 20, 28, 84),
    "r0": (122, 28, 26, 255),
    "r1": (176, 40, 34, 255),
    "r2": (228, 56, 46, 255),
    "r3": (252, 128, 102, 255),
    "y0": (166, 102, 22, 255),
    "y1": (222, 162, 42, 255),
    "y2": (250, 214, 88, 255),
    "y3": (255, 246, 186, 255),
    "m0": (54, 62, 74, 255),
    "m1": (94, 106, 122, 255),
    "m2": (152, 168, 186, 255),
    "m3": (216, 230, 244, 255),
    "ic": (176, 234, 255, 255),
    "d0": (38, 40, 46, 255),
    "d1": (68, 72, 82, 255),
    "d2": (108, 114, 126, 255),
    "w0": (92, 52, 28, 255),
    "w1": (142, 84, 42, 255),
    "w2": (192, 126, 66, 255),
    "w3": (228, 178, 112, 255),
    "g0": (24, 82, 76, 255),
    "g1": (38, 134, 124, 255),
    "g2": (72, 184, 168, 255),
    "g3": (152, 232, 218, 255),
    "c0": (146, 156, 176, 255),
    "c1": (204, 214, 228, 255),
    "c2": (238, 242, 248, 255),
    "c3": (255, 255, 252, 255),
    # Buddy-Show Backpack vivid pink / cyan-blue / yellow palette (matching user's screenshot #2!)
    "pk0": (176, 62, 116, 255),
    "pk1": (234, 108, 168, 255),
    "pk2": (252, 156, 204, 255),
    "pk3": (255, 204, 228, 255),
    "cy0": (28, 112, 166, 255),
    "cy1": (48, 168, 222, 255),
    "cy2": (118, 212, 248, 255),
    "fl_r": (232, 42, 68, 255),
    "f0": (176, 36, 18, 255),
    "f1": (236, 92, 24, 255),
    "f2": (254, 178, 44, 255),
    "f3": (255, 242, 156, 255),
}


def blank() -> np.ndarray:
    return np.zeros((GRID, GRID, 4), dtype=np.uint8)


def put(cv: np.ndarray, x: int, y: int, col: str) -> None:
    if 0 <= x < GRID and 0 <= y < GRID:
        cv[y, x] = P[col]


def rect(cv: np.ndarray, x0: int, y0: int, x1: int, y1: int, col: str) -> None:
    xa, xb = max(0, min(x0, x1)), min(GRID - 1, max(x0, x1))
    ya, yb = max(0, min(y0, y1)), min(GRID - 1, max(y0, y1))
    if xa <= xb and ya <= yb:
        cv[ya : yb + 1, xa : xb + 1] = P[col]


def ellipse(cv: np.ndarray, cx: float, cy: float, rx: float, ry: float, col: str) -> None:
    yy, xx = np.ogrid[:GRID, :GRID]
    cv[((xx - cx) / max(rx, 0.1)) ** 2 + ((yy - cy) / max(ry, 0.1)) ** 2 <= 1.0] = P[col]


def disk(cv: np.ndarray, cx: float, cy: float, r: float, col: str) -> None:
    ellipse(cv, cx, cy, r, r, col)


def line(cv: np.ndarray, x0: float, y0: float, x1: float, y1: float, col: str, radius: float = 0.6) -> None:
    steps = max(int(math.hypot(x1 - x0, y1 - y0) * 3), 2)
    for x, y in zip(np.linspace(x0, x1, steps + 1), np.linspace(y0, y1, steps + 1)):
        if radius <= 0.65:
            put(cv, int(round(x)), int(round(y)), col)
        else:
            disk(cv, x, y, radius, col)


def poly(cv: np.ndarray, pts: list[tuple[float, float]], col: str) -> None:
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


def draw_buddy_eye(
    cv: np.ndarray,
    cx: float,
    cy: float,
    r: float,
    pupil_dx: float = 0.0,
    pupil_dy: float = 0.0,
    pupil_ratio: float = 0.38,
) -> None:
    disk(cv, cx, cy, r + 1.15, "K")
    disk(cv, cx, cy, r + 0.1, "c1")
    disk(cv, cx - 0.3, cy - 0.3, r - 0.3, "c3")
    pr = max(1.3, r * pupil_ratio)
    px, py = cx + pupil_dx, cy + pupil_dy
    disk(cv, px, py, pr, "K")
    put(cv, int(round(px - pr * 0.4)), int(round(py - pr * 0.4)), "c3")


def draw_pipe_cleaner_arm(
    cv: np.ndarray,
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    hand_r: float = 2.4,
) -> None:
    line(cv, p0[0], p0[1], p1[0], p1[1], "K", radius=1.1)
    line(cv, p1[0], p1[1], p2[0], p2[1], "K", radius=1.1)
    put(cv, int(round((p0[0] + p1[0]) / 2)), int(round((p0[1] + p1[1]) / 2)), "d2")
    put(cv, int(round((p1[0] + p2[0]) / 2)), int(round((p1[1] + p2[1]) / 2)), "d2")
    hx, hy = p2
    disk(cv, hx, hy, hand_r + 1.1, "K")
    disk(cv, hx, hy, hand_r, "c2")
    disk(cv, hx - 0.4, hy - 0.4, hand_r - 0.7, "c3")
    tx = hx + (2.0 if hx >= p1[0] else -2.0)
    disk(cv, tx, hy - 1.6, 1.3, "K")
    disk(cv, tx, hy - 1.6, 0.7, "c3")


def draw_muppet_hand(cv: np.ndarray, cx: int, cy: int) -> None:
    rect(cv, cx - 5, cy - 5, cx - 3, cy + 5, "K")
    rect(cv, cx - 4, cy - 4, cx - 4, cy + 4, "fl_r")
    ellipse(cv, cx, cy, 5.0, 5.2, "K")
    ellipse(cv, cx, cy, 4.0, 4.2, "c1")
    ellipse(cv, cx - 0.5, cy - 0.5, 3.3, 3.5, "c3")
    for fy0, fy1, fx1 in [(-3.3, -5.6, 7.2), (-1.1, -1.9, 8.8), (1.1, 1.9, 8.6), (3.3, 5.4, 7.0)]:
        line(cv, cx + 1.5, cy + fy0, cx + fx1, cy + fy1, "K", radius=1.8)
        line(cv, cx + 1.5, cy + fy0, cx + fx1, cy + fy1, "c3", radius=1.0)
    line(cv, cx - 0.5, cy - 3.0, cx + 1.5, cy - 8.0, "K", radius=1.8)
    line(cv, cx - 0.5, cy - 3.0, cx + 1.5, cy - 8.0, "c3", radius=1.0)
    for gy in (-2, 0, 2):
        line(cv, cx - 2, cy + gy, cx + 1, cy + gy, "c0", radius=0.45)


# =============================================================================
# Part 4: 6 Buddy-Show / DHMIS Animated Objects (1:1 Still <-> Awake)
# =============================================================================

def make_toy_car(awake: bool) -> np.ndarray:
    """
    Pixar 'Cars' windshield-eye homage!
    - Still: plain red/yellow Cozy Coupe with dark windshield recess, steering wheel & pale headlights.
    - Awake: entire dark windshield transforms into bright white 'Cars' conjoined eyes with vivid
             blue irises & cocky slanted brow lid, headlights stay headlights, bumper splits into grin!
    """
    cv = blank()
    for wx0, wy0, wx1, wy1 in [(10, 9, 17, 13), (31, 9, 38, 13), (10, 34, 17, 38), (31, 34, 38, 38)]:
        rect(cv, wx0, wy0, wx1, wy1, "d0")
        rect(cv, wx0 + 1, wy0 + 1, wx1 - 1, wy1 - 1, "d2")
    rect(cv, 7, 13, 41, 34, "r0")
    rect(cv, 8, 14, 40, 33, "r1")
    rect(cv, 9, 14, 39, 18, "r2")
    line(cv, 10, 14, 37, 14, "r3", radius=0.5)
    rect(cv, 39, 18, 41, 29, "r3")
    # Plain headlights stay headlights in BOTH states!
    for ey in (15, 28):
        rect(cv, 8, ey, 11, ey + 4, "c1")
        rect(cv, 9, ey + 1, 10, ey + 3, "y3")
    # Yellow roof dome
    rect(cv, 22, 15, 36, 32, "y0")
    rect(cv, 22, 16, 34, 31, "y1")
    rect(cv, 23, 16, 33, 29, "y2")
    ellipse(cv, 28, 20, 4.2, 2.6, "y3")

    if not awake:
        rect(cv, 15, 16, 22, 31, "d0")
        disk(cv, 19, 24, 2.3, "d2")
        put(cv, 19, 24, "y2")
    else:
        # 'Cars' iconic white windshield eyes (car faces WEST -> eyes look fiercely left!)
        rect(cv, 14, 15, 22, 32, "K")
        rect(cv, 15, 16, 21, 31, "c3")
        # Subtle divider seam between the two windshield eyes
        line(cv, 15, 23, 21, 24, "c0", radius=0.45)
        # Vivid cyan-blue irises + black pupils gazing sharply forward (WEST)
        for ey in (19.5, 27.5):
            disk(cv, 17.8, ey, 2.4, "cy0")
            disk(cv, 17.6, ey, 1.9, "cy1")
            disk(cv, 17.0, ey, 1.1, "K")
            put(cv, 16, int(ey - 1), "c3")
        # Cocky slanted red hood-brow drooping slightly over right/rear edge of windshield (authentic Cars!)
        poly(cv, [(20, 15), (23, 15), (23, 32), (20, 32), (21, 24)], "r1")
        line(cv, 20, 15, 20, 32, "K", radius=0.45)
        # Cheeky curved bumper grille grin at front nose
        rect(cv, 7, 20, 9, 27, "K")
        line(cv, 8, 21, 8, 26, "c3", radius=0.4)

    res = finish_sprite_any(cv, outline_rgba=P["k"])
    if awake:
        res = apply_tv_static_snow(res, [(26, 16, 34, 19)], [(42, 16, 3, 1)], seed=101)
        res = apply_crt_glitch_any(res, tear_rows=[(22, 1)], fringe_alpha=80)
    return res


def make_lawnmower(awake: bool) -> np.ndarray:
    """
    'Brave Little Toaster' grumpy heavy half-lidded appliance eyes + steel-tooth chute jaw!
    """
    cv = blank()
    line(cv, 5, 13, 17, 16, "d1", radius=1.0)
    line(cv, 5, 34, 17, 31, "d1", radius=1.0)
    line(cv, 5, 13, 5, 34, "d2", radius=1.2)
    rect(cv, 4, 18, 6, 29, "r0")
    for wx0, wy0, wx1, wy1 in [(16, 9, 23, 13), (16, 34, 23, 38), (30, 9, 37, 13), (30, 34, 37, 38)]:
        rect(cv, wx0, wy0, wx1, wy1, "d0")
        rect(cv, wx0 + 1, wy0 + 1, wx1 - 1, wy1 - 1, "d1")
        put(cv, (wx0 + wx1) // 2, (wy0 + wy1) // 2, "d2")
    rect(cv, 15, 13, 39, 34, "r0")
    rect(cv, 16, 14, 38, 33, "r1")
    rect(cv, 17, 15, 36, 22, "r2")
    line(cv, 18, 15, 35, 15, "r3", radius=0.5)
    disk(cv, 21, 24, 4.4, "d0")
    disk(cv, 21, 23, 3.2, "d1")
    disk(cv, 21, 23, 1.6, "m1")

    if not awake:
        rect(cv, 38, 15, 41, 32, "m0")
        for by in range(16, 32, 3):
            rect(cv, 39, by, 42, by + 1, "m2")
    else:
        # Steel-tooth mechanical chute jaw (facing EAST)
        rect(cv, 34, 15, 41, 32, "K")
        for by in range(16, 31, 3):
            rect(cv, 35, by, 37, by + 1, "m3")
            rect(cv, 39, by + 1, 41, by + 2, "m2")
        rect(cv, 33, 14, 41, 15, "r2")
        rect(cv, 33, 32, 41, 33, "r0")
        # Heavy HALF-LIDDED grumpy appliance eyes (rounded eyelid dome drooping halfway across the eyes!)
        for ey in (18.5, 28.5):
            ellipse(cv, 27.5, ey, 4.1, 3.8, "K")
            ellipse(cv, 27.5, ey, 3.2, 2.9, "c3")
            disk(cv, 29.1, ey, 1.35, "K")
            # Rounded half-circle iron/crimson upper eyelid (mask left half of the eye oval cleanly!)
            yy, xx = np.ogrid[:GRID, :GRID]
            in_eye = ((xx - 27.5) / 3.4) ** 2 + ((yy - ey) / 3.1) ** 2 <= 1.0
            cv[in_eye & (xx <= 27.6)] = P["d1"]
            cv[in_eye & (xx <= 26.2)] = P["d0"]
            line(cv, 28, ey - 3.0, 28, ey + 3.0, "K", radius=0.55)

    res = finish_sprite_any(cv, outline_rgba=P["k"])
    if awake:
        res = apply_tv_static_snow(res, [(17, 27, 23, 30)], [(43, 21, 3, 1)], seed=102)
        res = apply_crt_glitch_any(res, tear_rows=[(18, -1)], fringe_alpha=80)
    return res


def make_garden_hose(awake: bool) -> np.ndarray:
    cv = blank()
    pts = []
    for deg in range(0, 620, 8):
        rad = math.radians(deg)
        r = 13.0 - deg * 0.014
        pts.append((19 + math.cos(rad) * r, 26 + math.sin(rad) * (r * 0.82)))
    for x, y in pts:
        disk(cv, x, y, 2.6, "g0")
    for x, y in pts:
        disk(cv, x, y - 0.5, 1.8, "g1")
    for x, y in pts:
        disk(cv, x - 0.4, y - 1.0, 0.9, "g2")
    neck = [(19, 24), (22, 19), (26, 16), (29, 15)]
    for i in range(len(neck) - 1):
        line(cv, neck[i][0], neck[i][1], neck[i + 1][0], neck[i + 1][1], "g0", radius=2.5)
        line(cv, neck[i][0], neck[i][1] - 0.5, neck[i + 1][0], neck[i + 1][1] - 0.5, "g2", radius=1.5)
    poly(cv, [(27, 12), (33, 11), (33, 18), (27, 18)], "y0")
    poly(cv, [(28, 13), (32, 12), (32, 16), (28, 17)], "y2")

    if awake:
        draw_muppet_hand(cv, 35, 16)

    res = finish_sprite_any(cv, outline_rgba=P["K"])
    if awake:
        res = apply_tv_static_snow(res, [(12, 24, 20, 27)], [(38, 8, 3, 1)], seed=103)
        res = apply_crt_glitch_any(res, tear_rows=[(26, 1)], fringe_alpha=80)
    return res


def make_backpack(awake: bool) -> np.ndarray:
    """
    2F Kids' Zipper Backpack — Direct homage to user's Buddy-Show screenshot #2!
    - Still: bright pink kids' backpack with yellow zipper trim, cyan front pocket & dangling pink straps.
    - Awake: front zipper unzips WIDE into a dark hollow pocket mouth (ready to jump & clamp over
             a PC's head to blind them!), plus two gentle eerie Buddy-Show eyes & delicate brows above!
    """
    cv = blank()
    # Top carrying loop handle
    rect(cv, 20, 6, 28, 10, "pk0")
    rect(cv, 22, 8, 26, 10, ".")
    # Dangling backpack shoulder straps at bottom sides
    line(cv, 15, 36, 11, 42, "pk0", radius=1.4)
    line(cv, 15, 36, 11, 42, "pk1", radius=0.7)
    line(cv, 33, 36, 37, 42, "pk0", radius=1.4)
    line(cv, 33, 36, 37, 42, "pk1", radius=0.7)
    # Main rounded bright pink backpack body (matching Buddy-Show screenshot #2!)
    ellipse(cv, 24, 17, 12.5, 9.0, "pk0")
    rect(cv, 11, 16, 37, 36, "pk0")
    ellipse(cv, 24, 35, 12.5, 4.5, "pk0")
    ellipse(cv, 24, 17, 11.2, 7.8, "pk1")
    rect(cv, 12, 16, 36, 35, "pk1")
    ellipse(cv, 24, 34, 11.2, 3.6, "pk1")
    ellipse(cv, 22, 14, 7.5, 4.2, "pk2")

    # Yellow zipper trim strip across middle
    rect(cv, 13, 24, 35, 26, "y1")
    rect(cv, 14, 24, 34, 25, "y2")

    if not awake:
        # Zipped closed: neat cyan lower front pocket + little metal zipper pull tab on right
        rect(cv, 14, 26, 34, 35, "cy0")
        rect(cv, 15, 26, 33, 34, "cy1")
        line(cv, 16, 27, 32, 27, "cy2", radius=0.5)
        rect(cv, 33, 25, 36, 28, "m2")  # metal zipper pull
    else:
        # Unzipped wide open! Dark hollow bag interior mouth between yellow zip & lowered cyan pocket flap!
        ellipse(cv, 24.0, 28.5, 10.5, 4.6, "K")
        # Metallic zipper teeth glittering along upper yellow rim!
        for zx in range(15, 34, 2):
            put(cv, zx, 25, "m3")
        # Lower cyan front pocket drooped down like the lower jaw (just like screenshot #2!)
        rect(cv, 14, 31, 34, 38, "cy0")
        rect(cv, 15, 31, 33, 37, "cy1")
        line(cv, 16, 32, 32, 32, "cy2", radius=0.5)
        # Coraline homage: TWO glossy pitch-black stitched plastic BUTTON EYES with crisp white 'X' thread!
        for bx in (18.5, 29.5):
            by = 17.8
            # Outer glossy black button disc + bevel rim highlight
            disk(cv, bx, by, 4.3, "K")
            disk(cv, bx, by, 3.4, "d0")
            disk(cv, bx, by, 2.7, "K")
            # Subtle upper-left glossy plastic rim sheen
            put(cv, int(bx - 2), int(by - 2), "d2")
            put(cv, int(bx - 1), int(by - 3), "d2")
            # Iconic Coraline white cotton thread 'X' stitched across the 4 button holes!
            ix, iy = int(round(bx)), int(round(by))
            for dx, dy in [(-1, -1), (1, -1), (0, 0), (-1, 1), (1, 1)]:
                put(cv, ix + dx, iy + dy, "c3")
            put(cv, ix - 2, iy - 2, "c1")
            put(cv, ix + 2, iy + 2, "c1")

    res = finish_sprite_any(cv, outline_rgba=P["K"])
    if awake:
        res = apply_tv_static_snow(res, [(26, 10, 34, 13)], [(8, 26, 3, 1)], seed=104)
        res = apply_crt_glitch_any(res, tear_rows=[(26, 1)], fringe_alpha=80)
    return res


def make_bbq_grill(awake: bool) -> np.ndarray:
    cv = blank()
    rect(cv, 7, 22, 11, 28, "w1")
    rect(cv, 37, 22, 41, 28, "w1")
    line(cv, 14, 36, 11, 42, "m1", radius=1.2)
    line(cv, 34, 36, 37, 42, "m1", radius=1.2)
    disk(cv, 24, 25, 13.8, "d0")
    disk(cv, 24, 25, 12.2, "d1")
    if not awake:
        disk(cv, 24, 25, 11.2, "d0")
        ellipse(cv, 21, 20, 7.5, 4.8, "d1")
        line(cv, 16, 18, 24, 17, "d2", radius=0.6)
        rect(cv, 20, 22, 28, 25, "w2")
        rect(cv, 21, 23, 27, 24, "w3")
        disk(cv, 29, 18, 2.0, "m2")
    else:
        disk(cv, 24, 26, 10.6, "K")
        ellipse(cv, 24, 28, 8.6, 6.2, "f0")
        ellipse(cv, 24, 29, 6.2, 4.0, "f1")
        ellipse(cv, 24, 30, 3.6, 2.2, "f2")
        for gx in range(16, 33, 3):
            rect(cv, gx, 22, gx + 1, 25, "m2")
        ellipse(cv, 24, 15, 12.2, 5.4, "d0")
        ellipse(cv, 23, 14, 10.2, 3.8, "d1")
        rect(cv, 20, 8, 28, 10, "w2")
        draw_buddy_eye(cv, 19.8, 15.0, 3.8, pupil_dx=0.3, pupil_dy=0.4, pupil_ratio=0.36)
        draw_buddy_eye(cv, 28.2, 15.0, 3.8, pupil_dx=-0.3, pupil_dy=0.4, pupil_ratio=0.36)
        for sx, sy, sc in [(14, 31, "f2"), (35, 30, "f3"), (24, 35, "f2")]:
            put(cv, sx, sy, sc)

    res = finish_sprite_any(cv, outline_rgba=P["K"])
    if awake:
        res = apply_tv_static_snow(res, [(26, 20, 34, 23)], [(9, 15, 3, 1)], seed=105)
        res = apply_crt_glitch_any(res, tear_rows=[(18, -1)], fringe_alpha=80)
    return res


def make_saw_hammer(awake: bool) -> np.ndarray:
    cv = blank()
    poly(cv, [(12, 34), (35, 11), (40, 16), (19, 39)], "m1")
    poly(cv, [(13, 33), (35, 11), (38, 14), (16, 36)], "m2")
    line(cv, 15, 32, 35, 12, "m3", radius=0.55)
    line(cv, 19, 30, 32, 17, "ic", radius=0.5)
    for i in range(0, 18, 3):
        tx, ty = 19 + i, 38 - i
        put(cv, tx + 1, ty, "m3")
        put(cv, tx + 1, ty + 1, "m0")
    poly(cv, [(6, 33), (14, 28), (19, 34), (13, 42), (7, 39)], "w1")
    poly(cv, [(8, 34), (14, 30), (16, 33), (11, 39)], "w2")
    rect(cv, 10, 34, 12, 36, "k")
    put(cv, 11, 35, ".")
    line(cv, 16, 17, 36, 37, "w0", radius=2.1)
    line(cv, 16, 16, 35, 35, "w2", radius=1.3)
    line(cv, 17, 16, 34, 33, "w3", radius=0.55)
    poly(cv, [(8, 17), (18, 7), (24, 12), (14, 22)], "m0")
    poly(cv, [(10, 16), (18, 8), (22, 11), (14, 19)], "m2")
    line(cv, 11, 15, 18, 8, "ic", radius=0.6)
    line(cv, 21, 9, 26, 10, "m1", radius=1.0)
    line(cv, 23, 11, 27, 13, "m0", radius=0.8)
    line(cv, 8, 17, 13, 22, "m3", radius=0.85)

    if awake:
        draw_pipe_cleaner_arm(cv, (17, 25), (9, 25), (6, 20), hand_r=2.3)
        draw_pipe_cleaner_arm(cv, (30, 25), (38, 26), (41, 21), hand_r=2.3)
        # Vintage 1930s Rubber-Hose / Cuphead TALL OVAL PIE-EYES (clean tall white sclera + crisp black oval pupil!)
        for ex in (20.4, 27.6):
            ey = 22.0
            ellipse(cv, ex, ey, 3.6, 5.4, "K")
            ellipse(cv, ex, ey, 2.7, 4.4, "c3")
            ellipse(cv, ex + (0.2 if ex < 24 else -0.2), ey + 0.5, 1.4, 2.8, "K")
            put(cv, int(round(ex + 0.9)), int(round(ey - 0.5)), "c3")
            put(cv, int(round(ex + 1.2)), int(round(ey - 1.0)), "c3")
        # Thick black V-shaped angry cartoon brows raised cleanly above tall eyes
        line(cv, 16.0, 14.5, 23.5, 17.0, "K", radius=1.1)
        line(cv, 32.0, 14.5, 24.5, 17.0, "K", radius=1.1)

    res = finish_sprite_any(cv, outline_rgba=P["k"])
    if awake:
        res = apply_tv_static_snow(res, [(26, 13, 35, 16)], [(38, 36, 3, 1)], seed=106)
        res = apply_crt_glitch_any(res, tear_rows=[(25, 1)], fringe_alpha=80)
    return res


def save_upscaled(arr: np.ndarray, out_path: Path, target_px: int = 192) -> Image.Image:
    im = Image.fromarray(arr, mode="RGBA")
    big = im.resize((target_px, target_px), Image.Resampling.NEAREST)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    big.save(out_path)
    return big


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Remove replaced bedsheet files
    for old_name in ["bedsheet_still.png", "bedsheet_awake.png"]:
        p = OUT_DIR / old_name
        if p.exists():
            p.unlink()

    # 1. CCF Doll x SMPTE Color Bars x CRT Static Snow Announcer
    ann_standby = save_upscaled(make_announcer_ccf_smpte(False), OUT_DIR / "announcer_standby.png")
    ann_live = save_upscaled(make_announcer_ccf_smpte(True), OUT_DIR / "announcer_live.png")
    print("Generated V4 CCF x SMPTE Announcer")

    cw, ch = 268, 248
    ann_sheet = Image.new("RGBA", (2 * cw, ch), (20, 20, 28, 255))
    dr = ImageDraw.Draw(ann_sheet)
    for i, (title, im) in enumerate([
        ("Announcer: Silent (CCF #2 + Dim SMPTE)", ann_standby),
        ("Announcer: Live (CCF #3 + SMPTE + Snow)", ann_live),
    ]):
        x0 = i * cw
        dr.rectangle([x0 + 8, 8, x0 + cw - 8, ch - 8], fill=(32, 34, 44, 255), outline=(112, 120, 146, 255), width=2)
        ann_sheet.alpha_composite(im, (x0 + (cw - im.width) // 2, 14))
        dr.text((x0 + 14, ch - 28), title, fill=(242, 242, 246, 255))
    ann_sheet.save(OUT_DIR / "_preview_announcer.png")

    # 2. 6 Objects x 2 states (Zero Rolling-Stones lips; 2F Zipper Backpack replaces bedsheet!)
    obj_specs = [
        ("toy_car", "Toy Car ('Cars' Windshield Eyes)", make_toy_car),
        ("lawnmower", "Lawnmower (Half-Lidded + Blade Jaw)", make_lawnmower),
        ("garden_hose", "Garden Hose (Eyeless Muppet Hand)", make_garden_hose),
        ("backpack", "2F Backpack (Coraline Button Eyes)", make_backpack),
        ("bbq_grill", "BBQ Grill (Buddy Ping-Pong Eyes)", make_bbq_grill),
        ("saw_hammer", "Saw & Hammer (1930s Tall Oval Eyes)", make_saw_hammer),
    ]
    pairs: list[tuple[str, Image.Image, Image.Image]] = []
    for key, label, fn in obj_specs:
        im_still = save_upscaled(fn(False), OUT_DIR / f"{key}_still.png")
        im_awake = save_upscaled(fn(True), OUT_DIR / f"{key}_awake.png")
        pairs.append((label, im_still, im_awake))
        print(f"Generated V4 {key}_still.png & {key}_awake.png")

    pair_w, row_h = 436, 236
    cols, rows = 2, 3
    diff_sheet = Image.new("RGBA", (cols * pair_w, rows * row_h), (38, 48, 40, 255))
    ddr = ImageDraw.Draw(diff_sheet)
    for idx, (label, im_s, im_a) in enumerate(pairs):
        c, r = idx % cols, idx // cols
        x0, y0 = c * pair_w, r * row_h
        ddr.rectangle([x0 + 6, y0 + 6, x0 + pair_w - 6, y0 + row_h - 6], fill=(54, 70, 52, 255), outline=(126, 154, 118, 255), width=2)
        diff_sheet.alpha_composite(im_s, (x0 + 14, y0 + 12))
        ddr.text((x0 + 206, y0 + 96), "->", fill=(255, 232, 128, 255))
        diff_sheet.alpha_composite(im_a, (x0 + 230, y0 + 12))
        ddr.text((x0 + 16, y0 + row_h - 26), f"{label}", fill=(246, 244, 224, 255))
    diff_sheet.save(OUT_DIR / "_preview_diffs.png")
    print("Saved V4 previews OK")


if __name__ == "__main__":
    main()
