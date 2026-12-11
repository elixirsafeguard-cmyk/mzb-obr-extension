"""
Generate 256x256 pixel status badges matching the exact 64x64 (x4 nearest) style of
public/icons/burning.png & red_tear.png using NumPy + Pillow + zpix.ttf:
  1. public/icons/phase_glitch.png   (虚化 - VHS RGB glitch split signal emblem)
  2. public/icons/power_overload.png (过载 - High-voltage overload bolt + surge sparks)
"""

from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "public" / "icons"
FONT_PATH = ROOT / "public" / "fonts" / "zpix.ttf"


def make_base_badge(bg_rgba, ring_rgba, outer_rgba=(24, 18, 43, 255)) -> np.ndarray:
    """Create 64x64 pixel-art circular badge matching existing icons (bbox 4..60 -> 16..243 at x4)."""
    canvas = np.zeros((64, 64, 4), dtype=np.uint8)
    yy, xx = np.mgrid[0:64, 0:64]
    dist = np.sqrt((xx - 32.0) ** 2 + (yy - 32.0) ** 2)

    # Outer dark border: r in [25.6, 28.4]
    outer_mask = dist <= 28.3
    # Inner fill: r <= 25.4
    fill_mask = dist <= 25.4
    # Colored inner ring: r in [22.6, 25.0]
    ring_mask = (dist <= 25.0) & (dist >= 22.5)
    # Dark inner rim: r in [21.6, 22.5]
    inner_rim = (dist < 22.5) & (dist >= 21.5)

    canvas[outer_mask] = outer_rgba
    canvas[fill_mask] = bg_rgba
    canvas[ring_mask] = ring_rgba
    canvas[inner_rim] = outer_rgba
    return canvas


def draw_pixel_label(canvas: np.ndarray, text: str, y_top: int, color=(255, 255, 255, 255), shadow=None) -> np.ndarray:
    """Render crisp 1-bit pixel Chinese text using zpix.ttf at size 12 onto 64x64 grid."""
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


def draw_phase_glitch() -> np.ndarray:
    """虚化：模拟恐怖 VHS 跳帧重影 + 青/洋红 RGB 错位扫描线"""
    canvas = make_base_badge(
        bg_rgba=(20, 14, 38, 255),
        ring_rgba=(168, 85, 247, 255),
    )

    # Subtle glitch accent pixels on the purple inner ring (cyan & magenta jitter)
    yy, xx = np.mgrid[0:64, 0:64]
    dist = np.sqrt((xx - 32.0) ** 2 + (yy - 32.0) ** 2)
    ring_mask = (dist <= 25.0) & (dist >= 22.5)
    canvas[ring_mask & (yy >= 16) & (yy <= 20) & (xx < 32)] = (34, 211, 238, 255)
    canvas[ring_mask & (yy >= 24) & (yy <= 27) & (xx > 32)] = (244, 63, 94, 255)

    # Central silhouette: ghostly CRT/puppet head + shoulders split by horizontal scanlines
    # Build base shape mask in upper region y in [12..34], centered at x=32
    shape = np.zeros((64, 64), dtype=bool)
    # Diamond / signal eye-core + ghost dome
    head = ((xx - 32.0) ** 2) / 30.0 + ((yy - 20.5) ** 2) / 36.0 <= 1.0
    body = (yy >= 25) & (yy <= 32) & (np.abs(xx - 32) <= 7)
    notch = (yy >= 30) & (yy <= 32) & (((xx - 29) % 3) == 0)
    shape = (head | body) & (~notch)

    # Hollow out two CRT-static eye slits
    eyes = (yy >= 19) & (yy <= 21) & (((xx >= 28) & (xx <= 30)) | ((xx >= 34) & (xx <= 36)))
    shape = shape & (~eyes)

    # Apply horizontal VHS glitch shift per scanline band
    cyan_layer = np.zeros((64, 64), dtype=bool)
    mag_layer = np.zeros((64, 64), dtype=bool)
    core_layer = np.zeros((64, 64), dtype=bool)

    for y in range(12, 34):
        row = shape[y]
        if not np.any(row):
            continue
        # Band glitch horizontal offset
        shift = 0
        if y in (17, 18):
            shift = -2
        elif y in (23, 24):
            shift = 2
        elif y in (28, 29):
            shift = -1
        shifted = np.roll(row, shift)
        core_layer[y] = shifted
        cyan_layer[y] = np.roll(shifted, -3)
        mag_layer[y] = np.roll(shifted, 3)

    # Draw chromatic aberration ghosts first, then scanline-striped translucent white core
    canvas[cyan_layer] = (34, 211, 238, 255)
    canvas[mag_layer] = (244, 63, 94, 255)
    # Odd scanlines slightly dimmer lavender to evoke 50% transparency/interlace
    canvas[core_layer & ((yy % 2) == 0)] = (245, 240, 255, 255)
    canvas[core_layer & ((yy % 2) == 1)] = (196, 181, 253, 255)

    # Horizontal VHS static streaks flanking the silhouette
    canvas[18, 17:22] = (34, 211, 238, 255)
    canvas[24, 42:48] = (244, 63, 94, 255)
    canvas[29, 19:23] = (232, 121, 249, 255)
    canvas[15, 43:46] = (168, 85, 247, 255)

    # Label "虚化" with subtle cyan glitch shadow
    canvas = draw_pixel_label(
        canvas,
        "虚化",
        y_top=38,
        color=(255, 255, 255, 255),
        shadow=((34, 211, 238, 255), -1, 0),
    )
    return canvas


def draw_power_overload() -> np.ndarray:
    """过载：高能金黄闪电 + 炽焰橙红描边 + 跃动电火花"""
    canvas = make_base_badge(
        bg_rgba=(34, 13, 14, 255),
        ring_rgba=(255, 92, 26, 255),
    )

    # Bright gold highlight arcs on top/bottom of inner ring
    yy, xx = np.mgrid[0:64, 0:64]
    dist = np.sqrt((xx - 32.0) ** 2 + (yy - 32.0) ** 2)
    ring_mask = (dist <= 25.0) & (dist >= 22.5)
    canvas[ring_mask & (yy < 16)] = (250, 204, 21, 255)
    canvas[ring_mask & (yy > 48)] = (250, 204, 21, 255)

    # Pixel lightning bolt polygon (high-contrast silhouette centered in y=11..34)
    bolt_img = Image.new("L", (64, 64), 0)
    bdraw = ImageDraw.Draw(bolt_img)
    # Outer flame-orange glow polygon
    bdraw.polygon(
        [(35, 11), (22, 24), (30, 24), (26, 35), (42, 20), (34, 20)],
        fill=255,
    )
    bolt_mask = np.array(bolt_img) >= 128

    # Dilate by 1px for crisp fiery orange border
    border = np.zeros_like(bolt_mask)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx == 0 and dy == 0:
                continue
            border |= np.roll(np.roll(bolt_mask, dy, axis=0), dx, axis=1)
    border &= ~bolt_mask

    # Inner white-hot highlight spine
    core = bolt_mask & (xx >= 29) & (xx <= 34) & (yy >= 15) & (yy <= 29)

    canvas[border] = (249, 115, 22, 255)
    canvas[bolt_mask] = (253, 224, 71, 255)
    canvas[core] = (255, 255, 240, 255)

    # Upward surge chevrons & electric sparks on both sides (signifying +1 bonus / +2 dmg buff)
    sparks_gold = [
        (19, 19), (20, 18), (21, 19),
        (19, 22), (20, 21), (21, 22),
        (43, 18), (44, 17), (45, 18),
        (43, 21), (44, 20), (45, 21),
        (21, 29), (44, 28), (25, 14), (41, 14),
    ]
    for sx, sy in sparks_gold:
        canvas[sy, sx] = (253, 224, 71, 255)
    sparks_orange = [(18, 25), (46, 24), (23, 31), (42, 31)]
    for sx, sy in sparks_orange:
        canvas[sy, sx] = (251, 146, 60, 255)

    # Label "过载"
    canvas = draw_pixel_label(
        canvas,
        "过载",
        y_top=38,
        color=(255, 255, 255, 255),
        shadow=((185, 28, 28, 255), 1, 1),
    )
    return canvas


def save_x4(arr64: np.ndarray, out_path: Path) -> None:
    img = Image.fromarray(arr64, mode="RGBA").resize((256, 256), resample=Image.Resampling.NEAREST)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path)
    print(f"Saved {out_path} ({img.size[0]}x{img.size[1]})")


if __name__ == "__main__":
    save_x4(draw_phase_glitch(), ICONS_DIR / "phase_glitch.png")
    save_x4(draw_power_overload(), ICONS_DIR / "power_overload.png")
