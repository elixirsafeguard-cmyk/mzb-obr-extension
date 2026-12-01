import os
import re
import numpy as np
from PIL import Image

SIZE = 48
SCALE = 6  # 输出 288x288 清晰像素图
OUT_DIR = os.path.join("public", "terrain")
os.makedirs(OUT_DIR, exist_ok=True)

YY, XX = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)


def new_canvas() -> np.ndarray:
    return np.zeros((SIZE, SIZE, 4), dtype=np.uint8)


def paint(canvas: np.ndarray, mask: np.ndarray, rgba: tuple[int, int, int, int]) -> None:
    if not np.any(mask):
        return
    sr, sg, sb, sa = rgba
    src_a = sa / 255.0
    dst = canvas[mask].astype(np.float32)
    dst_a = dst[:, 3] / 255.0
    out_a = src_a + dst_a * (1.0 - src_a)
    safe_a = np.where(out_a > 1e-6, out_a, 1.0)
    out_rgb = (
        np.array([sr, sg, sb], dtype=np.float32) * src_a
        + dst[:, :3] * dst_a[:, None] * (1.0 - src_a)
    ) / safe_a[:, None]
    res = np.empty_like(dst)
    res[:, :3] = np.clip(np.round(out_rgb), 0, 255)
    res[:, 3] = np.clip(np.round(out_a * 255.0), 0, 255)
    canvas[mask] = res.astype(np.uint8)


def add_outline(canvas: np.ndarray, rgba: tuple[int, int, int, int] = (20, 18, 22, 230), thresh: int = 165) -> None:
    solid = canvas[:, :, 3] > thresh
    padded = np.pad(solid, 1, mode="constant", constant_values=False)
    neighbors = (
        padded[:-2, 1:-1]
        | padded[2:, 1:-1]
        | padded[1:-1, :-2]
        | padded[1:-1, 2:]
    )
    paint(canvas, (~solid) & neighbors, rgba)


def ellipse_mask(cx: float, cy: float, rx: float, ry: float) -> np.ndarray:
    return ((XX - cx) / max(rx, 0.1)) ** 2 + ((YY - cy) / max(ry, 0.1)) ** 2 <= 1.0


def line_mask(x0: float, y0: float, x1: float, y1: float, half_w: float = 0.85) -> np.ndarray:
    dx, dy = x1 - x0, y1 - y0
    l2 = dx * dx + dy * dy
    if l2 < 1e-6:
        return (XX - x0) ** 2 + (YY - y0) ** 2 <= half_w ** 2
    t = np.clip(((XX - x0) * dx + (YY - y0) * dy) / l2, 0.0, 1.0)
    px, py = x0 + t * dx, y0 + t * dy
    return (XX - px) ** 2 + (YY - py) ** 2 <= half_w ** 2


def curve_mask(pts: list[tuple[float, float]], half_w: float = 0.9) -> np.ndarray:
    m = np.zeros((SIZE, SIZE), dtype=bool)
    for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
        m |= line_mask(x0, y0, x1, y1, half_w)
    return m


def add_difficult_corners(canvas: np.ndarray, color: tuple[int, int, int, int]) -> None:
    shadow = (15, 15, 18, 185)
    coords = [
        [(1, 1), (2, 1), (3, 1), (4, 1), (1, 2), (1, 3), (1, 4)],
        [(46, 1), (45, 1), (44, 1), (43, 1), (46, 2), (46, 3), (46, 4)],
        [(1, 46), (2, 46), (3, 46), (4, 46), (1, 45), (1, 44), (1, 43)],
        [(46, 46), (45, 46), (44, 46), (43, 46), (46, 45), (46, 44), (46, 43)],
    ]
    for group in coords:
        for x, y in group:
            if y + 1 < SIZE:
                paint(canvas, (XX == x) & (YY == y + 1), shadow)
        for x, y in group:
            paint(canvas, (XX == x) & (YY == y), color)


def make_fire() -> np.ndarray:
    """燃烧火海：焦炭底 + 多簇火焰 + 飞溅火星"""
    rng = np.random.default_rng(701)
    c = new_canvas()
    # 底部焦黑余烬与橘红光晕
    paint(c, ellipse_mask(24, 30, 17, 10), (36, 20, 18, 170))
    paint(c, ellipse_mask(24, 29, 14, 7.5), (120, 32, 16, 140))

    # 多簇水滴摇曳火舌（用正弦扰动顶部尖端）
    flames = [
        (24, 31, 9.5, 16.0, 0.8),
        (14, 33, 6.2, 11.5, -1.1),
        (34, 32, 6.6, 12.2, 1.3),
        (19, 34, 5.5, 9.5, -0.5),
        (29, 35, 5.2, 9.0, 0.6),
    ]
    for cx, base_y, w, h, sway in flames:
        t = (base_y - YY) / max(h, 1.0)
        in_y = (t >= -0.15) & (t <= 1.0)
        t_c = np.clip(t, 0.0, 1.0)
        center_x = cx + sway * np.sin(t_c * np.pi * 1.4) * (1.2 + t_c)
        half_w = w * np.power(np.clip(1.0 - t_c, 0.0, 1.0), 0.72) * (1.0 - 0.15 * np.cos(t_c * np.pi))
        outer = in_y & (np.abs(XX - center_x) <= half_w)
        mid = in_y & (t_c < 0.82) & (np.abs(XX - center_x) <= half_w * 0.68)
        core = in_y & (t_c < 0.56) & (np.abs(XX - center_x) <= half_w * 0.36)
        paint(c, outer, (214, 58, 22, 235))
        paint(c, mid, (248, 144, 32, 245))
        paint(c, core, (255, 238, 126, 250))

    # 焦炭木块点缀
    paint(c, line_mask(14, 35, 27, 38, 1.2), (48, 28, 24, 240))
    paint(c, line_mask(21, 38, 34, 34, 1.1), (62, 34, 26, 240))

    # 飞溅火星
    for _ in range(14):
        ex, ey = int(rng.integers(10, 39)), int(rng.integers(7, 22))
        paint(c, (XX == ex) & (YY == ey), (255, 215, 95, 250))

    add_outline(c, (42, 12, 10, 210), thresh=190)
    add_difficult_corners(c, (255, 118, 48, 225))
    return c


def make_water() -> np.ndarray:
    """浅水积涝：清透蓝绿水洼 + 同心波纹 + 反光"""
    c = new_canvas()
    blobs = [
        (24, 24, 17.5, 13.5),
        (14, 21, 9.5, 7.5),
        (34, 27, 9.5, 7.8),
        (21, 34, 10.5, 6.2),
        (29, 14, 9.0, 6.2),
    ]
    outer = np.zeros((SIZE, SIZE), dtype=bool)
    inner = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        outer |= ellipse_mask(cx, cy, rx, ry)
        inner |= ellipse_mask(cx, cy, rx * 0.78, ry * 0.78)

    paint(c, outer, (34, 98, 128, 185))
    paint(c, inner, (46, 136, 168, 205))
    paint(c, ellipse_mask(23, 25, 10, 7.2), (28, 86, 118, 155))

    # 椭圆波纹环
    for cx, cy, rx, ry in [(19, 22, 6.5, 4.0), (19, 22, 3.2, 2.0), (31, 28, 5.2, 3.2)]:
        d = np.sqrt(((XX - cx) / rx) ** 2 + ((YY - cy) / ry) ** 2)
        ring = outer & (np.abs(d - 1.0) <= 0.14)
        paint(c, ring, (158, 226, 245, 175))

    # 斜向水光高光
    for x0, y0, x1, y1 in [(13, 18, 18, 16), (26, 17, 32, 15), (21, 31, 28, 29)]:
        paint(c, outer & line_mask(x0, y0, x1, y1, 0.65), (220, 248, 255, 200))

    add_outline(c, (18, 56, 78, 195), thresh=140)
    add_difficult_corners(c, (88, 206, 255, 220))
    return c


def make_blood() -> np.ndarray:
    """血泊残骸：深暗黏稠血滩 + 湿润高光 + 飞溅血滴"""
    rng = np.random.default_rng(703)
    c = new_canvas()
    blobs = [
        (24, 24, 15.5, 12.5),
        (14, 27, 8.2, 6.5),
        (33, 21, 8.0, 6.8),
        (26, 33, 8.8, 5.8),
        (19, 15, 7.0, 5.2),
    ]
    outer = np.zeros((SIZE, SIZE), dtype=bool)
    core = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        outer |= ellipse_mask(cx, cy, rx, ry)
        core |= ellipse_mask(cx, cy, rx * 0.72, ry * 0.72)

    paint(c, outer, (124, 16, 24, 230))
    paint(c, core, (82, 8, 16, 245))
    paint(c, ellipse_mask(25, 25, 6.8, 5.0), (54, 4, 10, 230))

    # 湿滑反光点
    paint(c, ellipse_mask(19, 19, 4.2, 1.8), (196, 48, 56, 195))
    paint(c, ellipse_mask(18, 18.5, 2.0, 0.9), (242, 152, 156, 210))
    paint(c, ellipse_mask(31, 24, 2.6, 1.2), (188, 42, 50, 185))

    # 周边飞溅小血点
    for _ in range(18):
        ang = rng.uniform(0, 2 * np.pi)
        dist = rng.uniform(15.5, 21.0)
        sx = 24 + np.cos(ang) * dist
        sy = 24 + np.sin(ang) * dist * 0.85
        r = rng.uniform(0.7, 1.5)
        paint(c, ellipse_mask(sx, sy, r, r * 0.85), (118, 14, 22, 230))

    add_outline(c, (34, 4, 8, 220), thresh=170)
    add_difficult_corners(c, (226, 62, 72, 225))
    return c


def make_smoke() -> np.ndarray:
    """浓烟迷雾：半透明层叠云团（适配隐蔽与视野阻挡）"""
    c = new_canvas()
    # 底层暗烟
    dark_puffs = [
        (16, 28, 10.5, 8.8),
        (30, 29, 11.0, 9.0),
        (24, 20, 11.5, 9.5),
        (14, 19, 8.0, 7.0),
        (34, 19, 8.5, 7.2),
    ]
    for cx, cy, rx, ry in dark_puffs:
        paint(c, ellipse_mask(cx, cy, rx, ry), (78, 84, 92, 115))

    # 中层灰白烟雾
    mid_puffs = [
        (18, 24, 9.0, 7.5),
        (29, 25, 9.5, 7.8),
        (23, 17, 9.2, 7.2),
        (25, 31, 8.5, 6.2),
    ]
    for cx, cy, rx, ry in mid_puffs:
        paint(c, ellipse_mask(cx, cy, rx, ry), (146, 154, 162, 120))

    # 顶层亮雾卷曲
    hi_puffs = [
        (21, 18, 6.0, 4.5),
        (29, 23, 5.8, 4.2),
        (16, 26, 4.8, 3.6),
    ]
    for cx, cy, rx, ry in hi_puffs:
        paint(c, ellipse_mask(cx, cy, rx, ry), (212, 220, 228, 125))

    add_difficult_corners(c, (198, 212, 224, 215))
    return c


def make_ice() -> np.ndarray:
    """结冰滑面：半透明冰层 + 放射冰裂纹 + 斜向反光"""
    c = new_canvas()
    # 不规则冰面轮廓（八边形切角）
    dx, dy = np.abs(XX - 24), np.abs(YY - 24)
    sheet = (dx <= 17.5) & (dy <= 16.5) & (dx + dy <= 26.5)
    inner = (dx <= 15.0) & (dy <= 14.0) & (dx + dy <= 22.8)

    paint(c, sheet, (112, 188, 222, 195))
    paint(c, inner, (164, 224, 248, 200))

    # 斜向镜面反光带
    diag = (XX + YY)
    paint(c, inner & (diag >= 36) & (diag <= 41), (228, 248, 255, 165))
    paint(c, inner & (diag >= 50) & (diag <= 53), (228, 248, 255, 145))

    # 放射状冰裂纹
    cracks = [
        (21, 22, 10, 14),
        (21, 22, 34, 15),
        (21, 22, 37, 29),
        (21, 22, 24, 38),
        (21, 22, 11, 31),
        (28, 19, 32, 11),
        (29, 26, 33, 35),
    ]
    for x0, y0, x1, y1 in cracks:
        paint(c, sheet & line_mask(x0, y0, x1, y1, 0.55), (56, 118, 156, 225))
        paint(c, sheet & line_mask(x0 + 0.8, y0 - 0.6, x1 + 0.8, y1 - 0.6, 0.35), (242, 252, 255, 215))

    add_outline(c, (42, 92, 128, 215), thresh=150)
    add_difficult_corners(c, (152, 232, 255, 225))
    return c


def make_cables() -> np.ndarray:
    """散落电缆：盘绕工业黑/红线缆 + 裸露铜丝与电火花"""
    c = new_canvas()
    paint(c, ellipse_mask(24, 26, 17, 13), (18, 18, 22, 75))

    # 几条正弦弯曲电缆
    t = np.linspace(0.0, 1.0, 26)
    cable1 = [(6 + 35 * u, 16 + 7 * np.sin(u * np.pi * 2.1)) for u in t]
    cable2 = [(8 + 33 * u, 31 + 6 * np.cos(u * np.pi * 2.3 + 0.4)) for u in t]
    cable3 = [(14 + 22 * u, 10 + 28 * u + 4 * np.sin(u * np.pi * 2.5)) for u in t]

    for pts, base, hi in [
        (cable1, (48, 52, 60), (96, 104, 118)),
        (cable2, (132, 42, 38), (188, 76, 68)),
        (cable3, (56, 64, 52), (106, 118, 96)),
    ]:
        m = curve_mask(pts, 1.15)
        paint(c, m, (*base, 255))
        shifted = [(x, y - 0.7) for x, y in pts]
        paint(c, m & curve_mask(shifted, 0.55), (*hi, 215))

    # 断口处裸露铜丝与电火花十字
    sx, sy = 33, 21
    paint(c, ellipse_mask(sx, sy, 4.5, 4.5), (90, 220, 255, 110))
    for dx, dy in [(-4, -3), (4, -2), (-3, 4), (4, 3), (0, -5), (5, 0)]:
        paint(c, line_mask(sx, sy, sx + dx, sy + dy, 0.55), (255, 240, 110, 245))
    paint(c, ellipse_mask(sx, sy, 1.8, 1.8), (255, 255, 255, 255))

    add_outline(c, (16, 16, 20, 235), thresh=190)
    add_difficult_corners(c, (255, 222, 68, 230))
    return c


def make_snow() -> np.ndarray:
    """深雪积灰：层叠雪堆 + 冷蓝阴影 + 深陷靴印"""
    c = new_canvas()
    mounds = [
        (24, 27, 18.0, 12.0),
        (15, 22, 10.5, 8.5),
        (33, 23, 10.5, 8.5),
        (24, 17, 11.5, 7.5),
    ]
    base = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in mounds:
        base |= ellipse_mask(cx, cy, rx, ry)

    paint(c, base, (186, 204, 222, 235))
    # 上沿亮雪脊
    for cx, cy, rx, ry in [(16, 19, 8.0, 5.2), (31, 20, 8.5, 5.2), (24, 26, 13.0, 7.2)]:
        m = base & ellipse_mask(cx, cy, rx, ry)
        paint(c, m, (236, 244, 252, 245))
        paint(c, m & (YY < cy), (255, 255, 255, 240))

    # 两枚深陷脚印（提示移动受阻）
    for fx, fy in [(18, 25), (28, 30)]:
        paint(c, ellipse_mask(fx, fy, 2.3, 3.2), (118, 142, 168, 220))
        paint(c, ellipse_mask(fx + 0.5, fy + 0.6, 1.5, 2.2), (146, 168, 192, 200))

    add_outline(c, (72, 90, 112, 200), thresh=170)
    add_difficult_corners(c, (218, 240, 255, 225))
    return c


def make_vines() -> np.ndarray:
    """畸变藤蔓：盘错暗绿黑紫藤蔓 + 尖刺与诡异孢囊"""
    c = new_canvas()
    paint(c, ellipse_mask(24, 25, 17, 14), (16, 24, 18, 80))

    t = np.linspace(0.0, 1.0, 28)
    vines = [
        [(6 + 36 * u, 14 + 18 * u + 4.5 * np.sin(u * np.pi * 3.0)) for u in t],
        [(8 + 33 * u, 36 - 20 * u + 4.0 * np.cos(u * np.pi * 2.8)) for u in t],
        [(16 + 18 * u + 5.0 * np.sin(u * np.pi * 2.6), 7 + 34 * u) for u in t],
    ]
    for pts, base, hi in [
        (vines[0], (42, 86, 48), (82, 144, 76)),
        (vines[1], (56, 36, 74), (104, 68, 128)),
        (vines[2], (34, 72, 44), (74, 128, 72)),
    ]:
        m = curve_mask(pts, 1.25)
        paint(c, m, (*base, 250))
        paint(c, m & curve_mask([(x, y - 0.7) for x, y in pts], 0.5), (*hi, 220))
        # 沿藤蔓长出小棘刺
        for idx in range(3, len(pts) - 3, 5):
            px, py = pts[idx]
            side = 3.0 if (idx % 2 == 0) else -3.0
            paint(c, line_mask(px, py, px + side, py - 2.2, 0.55), (138, 176, 94, 245))

    # 几颗暗红/荧光孢囊节点
    for bx, by in [(16, 20), (30, 24), (22, 32), (28, 14)]:
        paint(c, ellipse_mask(bx, by, 2.2, 2.2), (164, 58, 92, 245))
        paint(c, ellipse_mask(bx - 0.5, by - 0.5, 0.9, 0.9), (242, 168, 186, 240))

    add_outline(c, (14, 22, 16, 235), thresh=185)
    add_difficult_corners(c, (124, 214, 96, 225))
    return c


NEW_TERRAINS = [
    ("fire", "燃烧火海", "terrain_fire.png", make_fire),
    ("water", "浅水积涝", "terrain_water.png", make_water),
    ("blood", "血泊残骸", "terrain_blood.png", make_blood),
    ("smoke", "浓烟迷雾", "terrain_smoke.png", make_smoke),
    ("ice", "结冰滑面", "terrain_ice.png", make_ice),
    ("cables", "散落电缆", "terrain_cables.png", make_cables),
    ("snow", "深雪积灰", "terrain_snow.png", make_snow),
    ("vines", "畸变藤蔓", "terrain_vines.png", make_vines),
]


def register_in_ts() -> None:
    ts_path = os.path.join("src", "rules", "difficultTerrain.ts")
    if not os.path.exists(ts_path):
        print(f"未找到 {ts_path}，跳过自动注册。")
        return

    s = open(ts_path, encoding="utf-8").read().replace("\r\n", "\n")

    added_lines = []
    for tid, label, fname, _ in NEW_TERRAINS:
        if f"id: '{tid}'" not in s:
            added_lines.append(f"  {{ id: '{tid}', label: '{label}', file: 'terrain/{fname}' }},")

    if added_lines:
        anchor = "  { id: 'barbed_wire', label: '铁丝网', file: 'terrain/terrain_barbed_wire.png' },"
        if anchor in s:
            s = s.replace(anchor, anchor + "\n" + "\n".join(added_lines), 1)
        else:
            s = re.sub(
                r"(export const DIFFICULT_TERRAIN_PRESETS:[\s\S]*?)(\n\];)",
                r"\1\n" + "\n".join(added_lines) + r"\2",
                s,
                count=1,
            )

    all_ids = "rubble|mud|glass|clutter|ichor|barbed_wire|fire|water|blood|smoke|ice|cables|snow|vines"
    s = re.sub(
        r"terrain_\([a-z_|]+\)",
        f"terrain_({all_ids})",
        s,
        count=1,
    )

    open(ts_path, "w", encoding="utf-8", newline="\n").write(s)
    print(f"已自动注册 {len(added_lines)} 项新地形到: {ts_path}")


def main() -> None:
    tiles = []
    for _, _, filename, fn in NEW_TERRAINS:
        arr = fn()
        img = Image.fromarray(arr, mode="RGBA").resize(
            (SIZE * SCALE, SIZE * SCALE), Image.Resampling.NEAREST
        )
        out_path = os.path.join(OUT_DIR, filename)
        img.save(out_path)
        tiles.append((filename, img))
        print(f"已生成: {out_path} ({img.size[0]}x{img.size[1]})")

    # 拼一张 4x2 预览图方便直接验收
    pad = 16
    tw = SIZE * SCALE
    sheet = Image.new("RGBA", (tw * 4 + pad * 5, tw * 2 + pad * 3), (44, 42, 48, 255))
    for idx, (_, img) in enumerate(tiles):
        col, row = idx % 4, idx // 4
        x = pad + col * (tw + pad)
        y = pad + row * (tw + pad)
        bg = Image.new("RGBA", (tw, tw), (62, 60, 66, 255))
        sheet.paste(bg, (x, y))
        sheet.alpha_composite(img, (x, y))
    preview_path = os.path.join(OUT_DIR, "terrain_more_preview_sheet.png")
    sheet.save(preview_path)
    print(f"已生成总览图: {preview_path}")

    register_in_ts()


if __name__ == "__main__":
    main()