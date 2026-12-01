import os
import struct
import zlib
import numpy as np

OUT_DIR = os.path.join("public", "ui")
os.makedirs(OUT_DIR, exist_ok=True)


def save_rgba_png(filename: str, rgba: np.ndarray) -> None:
    """将 (H, W, 4) uint8 的 NumPy 数组无损编码为 RGBA PNG"""
    arr = np.ascontiguousarray(rgba, dtype=np.uint8)
    h, w, c = arr.shape
    assert c == 4
    raw_rows = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))
    compressed = zlib.compress(raw_rows, level=9)

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", compressed)
        + chunk(b"IEND", b"")
    )
    with open(os.path.join(OUT_DIR, filename), "wb") as f:
        f.write(png_bytes)


def draw_sprite(grid: list[str], palette: dict[str, tuple[int, int, int, int]]) -> np.ndarray:
    h = len(grid)
    w = len(grid[0])
    img = np.zeros((h, w, 4), dtype=np.uint8)
    for y, row in enumerate(grid):
        for x, ch in enumerate(row):
            if ch in palette:
                img[y, x] = palette[ch]
    return img


# 1. Win98 经典 50% 棋盘格抖动底纹 (4x4)
dither_50 = np.zeros((4, 4, 4), dtype=np.uint8)
yy, xx = np.indices((4, 4))
mask = ((xx + yy) % 2) == 0
dither_50[mask] = [255, 255, 255, 255]
dither_50[~mask] = [192, 192, 192, 255]
save_rgba_png("dither_50.png", dither_50)

# 2. Win98 经典青绿桌面抖动底纹 (4x4)
dither_teal = np.zeros((4, 4, 4), dtype=np.uint8)
dither_teal[mask] = [0, 138, 138, 255]
dither_teal[~mask] = [0, 114, 114, 255]
save_rgba_png("dither_teal.png", dither_teal)

# 3. Win98 标题栏控制按钮 (12x10): 关闭 X / 最小化 _ / 帮助 ?
P_BTN = {"#": (0, 0, 0, 255)}

save_rgba_png(
    "btn_close.png",
    draw_sprite(
        [
            "............",
            "..##....##..",
            "...##..##...",
            "....####....",
            ".....##.....",
            "....####....",
            "...##..##...",
            "..##....##..",
            "............",
            "............",
        ],
        P_BTN,
    ),
)

save_rgba_png(
    "btn_min.png",
    draw_sprite(
        [
            "............",
            "............",
            "............",
            "............",
            "............",
            "............",
            "..########..",
            "..########..",
            "............",
            "............",
        ],
        P_BTN,
    ),
)

save_rgba_png(
    "btn_help.png",
    draw_sprite(
        [
            "............",
            "....####....",
            "...##..##...",
            ".......##...",
            ".....###....",
            ".....##.....",
            "............",
            ".....##.....",
            "............",
            "............",
        ],
        P_BTN,
    ),
)

# 4. 千禧聊天室 MSN/OICQ 在线状态指示灯 (14x14)
P_ORB_ON = {
    "K": (0, 0, 0, 255),
    "D": (0, 102, 0, 255),
    "G": (0, 184, 0, 255),
    "L": (102, 255, 102, 255),
    "W": (255, 255, 255, 255),
}
save_rgba_png(
    "icon_msn_on.png",
    draw_sprite(
        [
            "....KKKKKK....",
            "...KLLLLGGK...",
            "..KLWWLLLGGK..",
            ".KLWWLLLLGGGK.",
            "KLLLLLLLLGGGGK",
            "KLLLLLLLGGGGDK",
            "KLLLLLLGGGGDDK",
            "KLLLLLGGGGDDDK",
            "KLLLLGGGGDDDDK",
            "KLLLGGGGDDDDDK",
            ".KGGGGDDDDDDK.",
            "..KGGDDDDDDK..",
            "...KDDDDDDK...",
            "....KKKKKK....",
        ],
        P_ORB_ON,
    ),
)

P_ORB_BUSY = {
    "K": (0, 0, 0, 255),
    "D": (128, 0, 0, 255),
    "R": (220, 20, 40, 255),
    "L": (255, 110, 110, 255),
    "W": (255, 255, 255, 255),
}
save_rgba_png(
    "icon_msn_busy.png",
    draw_sprite(
        [
            "....KKKKKK....",
            "...KLLLLRRK...",
            "..KLLLLLRRRK..",
            ".KLLLLLLRRRRK.",
            "KLLLLLLRRRRRDK",
            "KLLWWWWWWWWDDK",
            "KLLWWWWWWWWDDK",
            "KLLLLRRRRDDDDK",
            "KLLLRRRRDDDDDK",
            "KLLRRRRDDDDDDK",
            ".KRRRRDDDDDDK.",
            "..KRRDDDDDDK..",
            "...KDDDDDDK...",
            "....KKKKKK....",
        ],
        P_ORB_BUSY,
    ),
)

# 5. 千禧聊天室气泡图标 (16x16)
P_CHAT = {
    "K": (0, 0, 0, 255),
    "W": (255, 255, 255, 255),
    "Y": (255, 255, 160, 255),
    "B": (0, 0, 128, 255),
    "S": (128, 128, 128, 255),
}
save_rgba_png(
    "icon_chat98.png",
    draw_sprite(
        [
            "................",
            "..KKKKKKKKKKKK..",
            ".KWWWWWWWWWWWWK.",
            "KWWWWWWWWWWWWWWK",
            "KWWWKKWWWWKKWWWK",
            "KWWWKKWWWWKKWWWK",
            "KWWWWWWWWWWWWWWK",
            "KWWWKWWWWWWKWWWK",
            "KWWWWKKKKKKWWWWK",
            "KWWWWWWWWWWWWWWK",
            ".KWWWWWWWWWWWWK.",
            "..KKKKKKKWWKKK..",
            "........KWWKS...",
            ".......KWKSS....",
            ".......KK.......",
            "................",
        ],
        P_CHAT,
    ),
)

# 6. Win98 警告三角图标 (16x16)
P_WARN = {
    "K": (0, 0, 0, 255),
    "Y": (255, 224, 0, 255),
    "L": (255, 255, 160, 255),
    "S": (128, 128, 0, 255),
}
save_rgba_png(
    "icon_warn98.png",
    draw_sprite(
        [
            ".......KK.......",
            "......KLYK......",
            "......KLYK......",
            ".....KLLYYK.....",
            ".....KLYYYK.....",
            "....KLLKKYYK....",
            "....KLYKKYYK....",
            "...KLLIKKYYYK...",
            "...KLYYKKYYYK...",
            "..KLLYYKKYYYYK..",
            "..KLYYYYYYYYYK..",
            ".KLLYYYKKYYYYYK.",
            ".KLYYYYKKYYYYYK.",
            "KLLLLYYYYYYYYSSK",
            "KKKKKKKKKKKKKKKK",
            "................",
        ],
        P_WARN,
    ),
)

# 7. Win98 像素骰子图标 (16x16)
P_DICE = {
    "K": (0, 0, 0, 255),
    "W": (255, 255, 255, 255),
    "G": (212, 208, 200, 255),
    "R": (184, 0, 0, 255),
}
save_rgba_png(
    "icon_dice98.png",
    draw_sprite(
        [
            "................",
            ".KKKKKKKKKKKKKK.",
            "KWWWWWWWWWWWWWWK",
            "KWKKWWWWWWWWKKWK",
            "KWKKWWWWWWWWKKWK",
            "KWWWWWWWWWWWWWWK",
            "KWWWWWWKKWWWWWWK",
            "KWWWWWWKKWWWWWWK",
            "KWWWWWWWWWWWWWWK",
            "KWKKWWWWWWWWKKWK",
            "KWKKWWWWWWWWKKWK",
            "KWWWWWWWWWWWWWWK",
            ".KGGGGGGGGGGGGK.",
            ".KKKKKKKKKKKKKK.",
            "................",
            "................",
        ],
        P_DICE,
    ),
)

print("NumPy Win98/Y2K pixel assets generated in public/ui/")