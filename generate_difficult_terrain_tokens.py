import os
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


def add_outline(canvas: np.ndarray, rgba: tuple[int, int, int, int] = (20, 18, 22, 235)) -> None:
    solid = canvas[:, :, 3] > 170
    padded = np.pad(solid, 1, mode="constant", constant_values=False)
    neighbors = (
        padded[:-2, 1:-1]
        | padded[2:, 1:-1]
        | padded[1:-1, :-2]
        | padded[1:-1, 2:]
    )
    edge = (~solid) & neighbors
    paint(canvas, edge, rgba)


def ellipse_mask(cx: float, cy: float, rx: float, ry: float) -> np.ndarray:
    return ((XX - cx) / max(rx, 0.1)) ** 2 + ((YY - cy) / max(ry, 0.1)) ** 2 <= 1.0


def rot_rect_mask(cx: float, cy: float, w: float, h: float, deg: float) -> np.ndarray:
    rad = np.deg2rad(deg)
    c, s = np.cos(rad), np.sin(rad)
    dx, dy = XX - cx, YY - cy
    rx = dx * c + dy * s
    ry = -dx * s + dy * c
    return (np.abs(rx) <= w / 2.0) & (np.abs(ry) <= h / 2.0)


def line_mask(x0: float, y0: float, x1: float, y1: float, half_w: float = 0.85) -> np.ndarray:
    dx, dy = x1 - x0, y1 - y0
    l2 = dx * dx + dy * dy
    if l2 < 1e-6:
        return (XX - x0) ** 2 + (YY - y0) ** 2 <= half_w ** 2
    t = np.clip(((XX - x0) * dx + (YY - y0) * dy) / l2, 0.0, 1.0)
    px, py = x0 + t * dx, y0 + t * dy
    return (XX - px) ** 2 + (YY - py) ** 2 <= half_w ** 2


def add_difficult_corners(canvas: np.ndarray, color: tuple[int, int, int, int] = (238, 178, 42, 215)) -> None:
    """在 1x1 格子四角加 4px 战术定位角标，方便在暗色地图上一眼识别困难地形"""
    shadow = (15, 15, 18, 180)
    coords = [
        # 左上
        [(1, 1), (2, 1), (3, 1), (4, 1), (1, 2), (1, 3), (1, 4)],
        # 右上
        [(46, 1), (45, 1), (44, 1), (43, 1), (46, 2), (46, 3), (46, 4)],
        # 左下
        [(1, 46), (2, 46), (3, 46), (4, 46), (1, 45), (1, 44), (1, 43)],
        # 右下
        [(46, 46), (45, 46), (44, 46), (43, 46), (46, 45), (46, 44), (46, 43)],
    ]
    for group in coords:
        for x, y in group:
            if y + 1 < SIZE:
                paint(canvas, (XX == x) & (YY == y + 1), shadow)
        for x, y in group:
            paint(canvas, (XX == x) & (YY == y), color)


def make_rubble() -> np.ndarray:
    """碎石瓦砾：适合爆破残骸、坍塌墙体"""
    rng = np.random.default_rng(101)
    c = new_canvas()
    # 底层微暗碎尘阴影
    paint(c, ellipse_mask(24, 25, 18, 15), (35, 32, 30, 85))
    # 散落细碎砂砾
    for _ in range(38):
        x, y = rng.uniform(7, 41), rng.uniform(8, 40)
        r = rng.uniform(0.8, 1.6)
        tone = int(rng.integers(85, 135))
        paint(c, ellipse_mask(x, y, r, r * 0.85), (tone, tone - 4, tone - 8, 220))
    # 几块主体石块与断砖
    rocks = [
        (17, 22, 6.2, 4.8, (124, 118, 112), (168, 162, 154), (78, 74, 70)),
        (30, 19, 5.5, 4.2, (132, 110, 96), (176, 148, 132), (86, 68, 58)),
        (25, 30, 6.8, 4.6, (112, 112, 116), (156, 156, 162), (70, 70, 76)),
        (13, 32, 4.0, 3.2, (138, 130, 122), (178, 170, 160), (88, 82, 76)),
        (35, 31, 4.5, 3.4, (118, 114, 108), (158, 154, 146), (76, 72, 68)),
    ]
    for cx, cy, rx, ry, mid, hi, lo in rocks:
        m = ellipse_mask(cx, cy, rx, ry)
        paint(c, m, (*mid, 255))
        paint(c, m & (YY < cy - 0.5) & (XX < cx + rx * 0.4), (*hi, 235))
        paint(c, m & (YY > cy + ry * 0.25), (*lo, 240))
    # 露出半截断砖
    brick = rot_rect_mask(21, 14, 7.5, 4.0, -18)
    paint(c, brick, (148, 82, 68, 255))
    paint(c, brick & (YY < 14), (186, 112, 92, 230))
    add_outline(c, (24, 22, 22, 240))
    add_difficult_corners(c)
    return c


def make_mud() -> np.ndarray:
    """泥泞积水：适合野外泥潭、渗水地下室"""
    rng = np.random.default_rng(202)
    c = new_canvas()
    # 有机叠加泥滩轮廓
    blobs = [
        (24, 24, 17, 13),
        (15, 20, 9, 7.5),
        (33, 27, 9.5, 8),
        (22, 33, 10, 6.5),
        (28, 14, 8, 6),
    ]
    outer = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        outer |= ellipse_mask(cx, cy, rx, ry)
    paint(c, outer, (76, 56, 38, 215))

    inner = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        inner |= ellipse_mask(cx, cy, rx * 0.78, ry * 0.78)
    paint(c, inner, (58, 42, 28, 235))

    # 浑浊积水洼与亮斑
    puddle = ellipse_mask(22, 23, 8.5, 5.2) | ellipse_mask(30, 28, 5.5, 3.6)
    paint(c, puddle, (72, 86, 78, 220))
    paint(c, puddle & ellipse_mask(20, 21, 5.5, 2.0), (146, 168, 158, 175))
    paint(c, puddle & ellipse_mask(29, 27, 2.5, 1.2), (168, 188, 178, 165))

    # 泥点与几根枯草
    for _ in range(28):
        x, y = rng.uniform(9, 39), rng.uniform(9, 39)
        if outer[int(y), int(x)]:
            paint(c, ellipse_mask(x, y, 0.9, 0.7), (44, 30, 20, 200))
    for gx, gy in [(12, 27), (35, 18), (18, 35)]:
        paint(c, line_mask(gx, gy, gx - 2, gy - 4, 0.6), (112, 118, 64, 240))
        paint(c, line_mask(gx, gy, gx + 2, gy - 3.5, 0.6), (92, 102, 54, 240))

    add_outline(c, (34, 24, 16, 200))
    add_difficult_corners(c)
    return c


def make_glass() -> np.ndarray:
    """碎玻璃渣：适合破窗室内、酒吧/实验室"""
    rng = np.random.default_rng(303)
    c = new_canvas()
    paint(c, ellipse_mask(24, 24, 17, 15), (140, 195, 215, 42))

    # 绘制大量尖锐斜切玻璃碎片
    for i in range(34):
        cx = rng.uniform(8, 40)
        cy = rng.uniform(8, 40)
        w = rng.uniform(2.5, 7.2)
        h = rng.uniform(1.4, 3.6)
        ang = rng.uniform(0, 180)
        shard = rot_rect_mask(cx, cy, w, h, ang)
        # 裁成尖锐三角形感
        cut = (XX - cx) * np.cos(np.deg2rad(ang + 35)) + (YY - cy) * np.sin(np.deg2rad(ang + 35)) < w * 0.25
        shard &= cut
        if i % 3 == 0:
            paint(c, shard, (170, 228, 245, 215))
        elif i % 3 == 1:
            paint(c, shard, (118, 186, 210, 205))
        else:
            paint(c, shard, (215, 245, 255, 225))
        # 边缘高光
        hi = shard & (YY <= cy)
        paint(c, hi, (245, 255, 255, 180))

    # 闪烁白点
    for _ in range(14):
        sx, sy = int(rng.integers(10, 38)), int(rng.integers(10, 38))
        paint(c, (XX == sx) & (YY == sy), (255, 255, 255, 255))

    add_outline(c, (36, 68, 82, 185))
    add_difficult_corners(c, (125, 220, 255, 215))
    return c


def make_clutter() -> np.ndarray:
    """倾倒杂物：翻倒木箱、断木板、散落纸张（室内战斗通用）"""
    c = new_canvas()
    paint(c, ellipse_mask(24, 26, 18, 15), (20, 18, 16, 80))

    # 散落纸张
    for cx, cy, ang in [(13, 15, 18), (34, 33, -24), (27, 13, 35)]:
        paper = rot_rect_mask(cx, cy, 7.0, 5.2, ang)
        paint(c, paper, (228, 222, 204, 245))
        paint(c, paper & (YY > cy + 0.5), (192, 184, 164, 210))

    # 碎裂木箱与斜放木板
    planks = [
        (20, 24, 18.0, 4.2, -26, (136, 92, 54), (168, 118, 72)),
        (29, 27, 16.5, 4.0, 32, (116, 76, 44), (148, 102, 60)),
        (19, 34, 13.0, 3.6, 12, (148, 100, 58), (178, 126, 78)),
    ]
    for cx, cy, w, h, ang, base, hi in planks:
        m = rot_rect_mask(cx, cy, w, h, ang)
        paint(c, m, (*base, 255))
        paint(c, m & (YY < cy), (*hi, 220))

    # 倾倒圆桶/椅子轮廓
    crate = rot_rect_mask(31, 18, 10.5, 9.0, -14)
    paint(c, crate, (124, 82, 48, 255))
    inner_crate = rot_rect_mask(31, 18, 7.5, 6.0, -14)
    paint(c, inner_crate, (92, 58, 34, 255))
    paint(c, line_mask(26, 16, 36, 20, 0.7), (156, 112, 68, 240))

    add_outline(c, (26, 18, 14, 240))
    add_difficult_corners(c)
    return c


def make_ichor() -> np.ndarray:
    """诡异黏液：神话生物分泌物/腐化菌毯"""
    rng = np.random.default_rng(505)
    c = new_canvas()
    blobs = [
        (24, 24, 16, 13),
        (14, 26, 8.5, 7),
        (34, 21, 8, 7.5),
        (26, 34, 9, 6),
        (19, 14, 7.5, 5.5),
    ]
    outer = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        outer |= ellipse_mask(cx, cy, rx, ry)
    paint(c, outer, (62, 26, 78, 225))

    mid = np.zeros((SIZE, SIZE), dtype=bool)
    for cx, cy, rx, ry in blobs:
        mid |= ellipse_mask(cx, cy, rx * 0.76, ry * 0.76)
    paint(c, mid, (96, 38, 118, 235))

    # 荧光酸绿脉络与脓泡
    core = ellipse_mask(23, 24, 7.5, 5.5) | ellipse_mask(31, 22, 4.5, 3.8)
    paint(c, core, (76, 148, 86, 205))
    for bx, by, br in [(19, 22, 2.4), (28, 27, 2.8), (32, 19, 1.9), (16, 28, 1.7), (25, 16, 2.0)]:
        b = ellipse_mask(bx, by, br, br)
        paint(c, b, (132, 218, 118, 240))
        paint(c, ellipse_mask(bx - 0.6, by - 0.6, br * 0.45, br * 0.45), (225, 255, 210, 245))
    for _ in range(16):
        tx, ty = rng.uniform(10, 38), rng.uniform(10, 38)
        if outer[int(ty), int(tx)]:
            paint(c, (XX == int(tx)) & (YY == int(ty)), (180, 95, 205, 210))

    add_outline(c, (24, 10, 32, 235))
    add_difficult_corners(c, (176, 112, 255, 220))
    return c


def make_barbed_wire() -> np.ndarray:
    """铁丝网/荆棘障：封锁线、缠绕防线"""
    c = new_canvas()
    paint(c, ellipse_mask(24, 26, 19, 14), (15, 15, 18, 65))

    # 两根斜插木桩
    for px, py, deg in [(12, 30, -12), (36, 18, 10)]:
        post = rot_rect_mask(px, py, 3.6, 12.0, deg)
        paint(c, post, (108, 72, 44, 255))
        paint(c, post & (XX < px), (142, 98, 62, 225))

    # 交叉铁丝螺旋线
    wires = [
        (7, 16, 41, 32),
        (7, 33, 41, 15),
        (9, 25, 39, 23),
    ]
    for x0, y0, x1, y1 in wires:
        paint(c, line_mask(x0, y0, x1, y1, 0.9), (92, 96, 104, 255))
        paint(c, line_mask(x0, y0 - 0.6, x1, y1 - 0.6, 0.45), (178, 184, 194, 220))

    # 螺旋环与倒刺
    for cx, cy in [(15, 23), (24, 24), (33, 24), (20, 29), (29, 19)]:
        ring = ellipse_mask(cx, cy, 4.6, 5.2) & (~ellipse_mask(cx, cy, 3.0, 3.5))
        paint(c, ring, (104, 100, 98, 245))
        paint(c, ring & (YY < cy), (186, 188, 192, 210))
        # 倒刺十字
        paint(c, line_mask(cx - 2, cy - 5, cx + 2, cy - 3, 0.55), (210, 128, 86, 250))
        paint(c, line_mask(cx - 2, cy + 3, cx + 2, cy + 5, 0.55), (195, 112, 74, 250))

    add_outline(c, (22, 22, 26, 235))
    add_difficult_corners(c, (238, 130, 56, 220))
    return c


GENERATORS = [
    ("terrain_rubble.png", make_rubble),
    ("terrain_mud.png", make_mud),
    ("terrain_glass.png", make_glass),
    ("terrain_clutter.png", make_clutter),
    ("terrain_ichor.png", make_ichor),
    ("terrain_barbed_wire.png", make_barbed_wire),
]


def main() -> None:
    tiles = []
    for filename, fn in GENERATORS:
        arr = fn()
        img = Image.fromarray(arr, mode="RGBA").resize(
            (SIZE * SCALE, SIZE * SCALE), Image.Resampling.NEAREST
        )
        out_path = os.path.join(OUT_DIR, filename)
        img.save(out_path)
        tiles.append((filename, img))
        print(f"已生成: {out_path} ({img.size[0]}x{img.size[1]})")

    # 额外拼一张 3x2 预览图（深灰石砖底），方便直接双击查看效果
    pad = 16
    tw = SIZE * SCALE
    sheet = Image.new("RGBA", (tw * 3 + pad * 4, tw * 2 + pad * 3), (44, 42, 48, 255))
    for idx, (_, img) in enumerate(tiles):
        col, row = idx % 3, idx // 3
        x = pad + col * (tw + pad)
        y = pad + row * (tw + pad)
        bg = Image.new("RGBA", (tw, tw), (62, 60, 66, 255))
        sheet.paste(bg, (x, y))
        sheet.alpha_composite(img, (x, y))
    preview_path = os.path.join(OUT_DIR, "terrain_preview_sheet.png")
    sheet.save(preview_path)
    print(f"已生成总览图: {preview_path}")


if __name__ == "__main__":
    main()