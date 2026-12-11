"""
Generate 256x256 pixel status badge public/icons/flying.png matching the exact
64x64 (x4 nearest) circular emblem style of phase_glitch.png & power_overload.png.
"""

from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "public" / "icons"
FONT_PATH = ROOT / "public" / "fonts" / "zpix.ttf"


def make_base_badge(bg_rgba, ring_rgba, outer_rgba=(20, 26, 48, 255)) -> np.ndarray:
    canvas = np.zeros((64, 64, 4), dtype=np.uint8)
    yy, xx = np.mgrid[0:64, 0:64]
    dist = np.sqrt((xx - 32.0) ** 2 + (yy - 32.0) ** 2)

    outer_mask = dist <= 28.3
    fill_mask = dist <= 25.4
    ring_mask = (dist <= 25.0) & (dist >= 22.5)
    inner_rim = (dist < 22.5) & (dist >= 21.5)

    canvas[outer_mask] = outer_rgba
    canvas[fill_mask] = bg_rgba
    canvas[ring_mask] = ring_rgba
    canvas[inner_rim] = outer_rgba
    return canvas


def draw_pixel_label(
    canvas: np.ndarray,
    text: str,
    y_top: int,
    color=(255, 255, 255, 255),
    shadow=None,
) -> np.ndarray:
    mask_img = Image.new("L", (64, 64), 0)
    draw = ImageDraw.Draw(mask_img)
    font = ImageFont.truetype(str(FONT_PATH), 12)
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    tx = int(round((64 - tw) / 2)) - bbox[0]
    ty = y_top - bbox[1]
    draw.text((tx, ty), text, fill=255, font=font)
    text_mask = np.array(mask_img) >= 128

    out = canvas.copy()
    if shadow is not None:
        sh_color, dx, dy = shadow
        ys, xs = np.where(text_mask)
        sy = ys + dy
        sx = xs + dx
        valid = (sx >= 0) & (sx < 64) & (sy >= 0) & (sy < 64)
        out[sy[valid], sx[valid]] = sh_color
    out[text_mask] = color
    return out


def draw_flying_badge() -> np.ndarray:
    """飞行：深空青蓝底 + 天青内环 + 展开像素双翼与上升气流线"""
    canvas = make_base_badge(
        bg_rgba=(14, 34, 60, 255),
        ring_rgba=(56, 189, 248, 255),
    )

    yy, xx = np.mgrid[0:64, 0:64]

    # Symmetrical pixel wings in y in [14..32], mirrored around x = 31.5
    wing_main = np.zeros((64, 64), dtype=bool)
    wing_hi = np.zeros((64, 64), dtype=bool)
    wing_shadow = np.zeros((64, 64), dtype=bool)

    # Right wing feather bars (dx from center 0..16), then mirror to left
    feather_rows = [
        # (y, dx_start, dx_end)
        (15, 9, 15),
        (16, 7, 16),
        (17, 5, 16),
        (18, 4, 15),
        (19, 3, 14),
        (20, 2, 13),
        (21, 2, 12),
        (22, 1, 11),
        (23, 1, 10),
        (24, 2, 9),
        (25, 3, 8),
        (26, 4, 7),
        (27, 4, 6),
    ]
    for y, dx0, dx1 in feather_rows:
        for dx in range(dx0, dx1 + 1):
            xr = 32 + dx
            xl = 31 - dx
            if 0 <= xr < 64:
                wing_main[y, xr] = True
            if 0 <= xl < 64:
                wing_main[y, xl] = True

    # Feather notch gaps for crisp silhouette
    for y, dx in [(19, 13), (21, 11), (23, 9), (25, 7)]:
        wing_main[y, 32 + dx] = False
        wing_main[y, 31 - dx] = False

    # Central upward emblem core (x=30..33, y=19..26)
    core = (yy >= 19) & (yy <= 26) & (xx >= 30) & (xx <= 33)
    wing_main |= core

    # Highlight along upper edge of wings
    for y in range(15, 25):
        for x in range(14, 50):
            if wing_main[y, x] and not wing_main[y - 1, x]:
                wing_hi[y, x] = True
            if wing_main[y, x] and not wing_main[y + 1, x]:
                wing_shadow[y, x] = True

    # Subtle dark outline around wings
    outline = np.zeros((64, 64), dtype=bool)
    for dy, dx in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
        shifted = np.roll(np.roll(wing_main, dy, axis=0), dx, axis=1)
        outline |= shifted
    outline &= ~wing_main

    # Upward wind/draft streaks under wings (y in 28..33)
    wind = np.zeros((64, 64), dtype=bool)
    wind[28:32, 24] = True
    wind[29:33, 31:33] = True
    wind[28:32, 39] = True

    canvas[outline] = (12, 22, 42, 255)
    canvas[wing_main] = (224, 242, 254, 255)
    canvas[wing_hi] = (255, 255, 255, 255)
    canvas[wing_shadow] = (125, 211, 252, 255)
    canvas[core] = (186, 230, 253, 255)
    canvas[wind] = (56, 189, 248, 255)

    canvas = draw_pixel_label(
        canvas,
        "飞行",
        y_top=38,
        color=(255, 255, 255, 255),
        shadow=((10, 20, 40, 255), 1, 1),
    )
    return canvas


def main() -> None:
    arr64 = draw_flying_badge()
    img256 = Image.fromarray(arr64, mode="RGBA").resize((256, 256), resample=Image.Resampling.NEAREST)
    out_path = ICONS_DIR / "flying.png"
    img256.save(out_path)
    print(f"Saved {out_path} ({img256.size})")


if __name__ == "__main__":
    main()
