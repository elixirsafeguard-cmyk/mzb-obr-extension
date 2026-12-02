import html
import http.server
import json
import os
import re
import socketserver
import urllib.request
import webbrowser

OUT_DIR = r"D:\信噪比\token\sfx_pack"
os.makedirs(OUT_DIR, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
}

# 1. 先清理本次确认不合格的文件
TO_DELETE = [
    "gun_shotgun_2.mp3",
    "melee_pierce.mp3",
    "hurt_male_3.mp3",
    "hurt_male_4.mp3",
    "hurt_female_2.mp3",
    "hurt_female_3.mp3",
    "hurt_female_4.mp3",
    "turn_start.mp3",
]
for fn in TO_DELETE:
    fp = os.path.join(OUT_DIR, fn)
    if os.path.exists(fp):
        os.remove(fp)
        print(f"  [DEL] {fn}")

# 2. 精确核对过的单条页面直抓（不做模糊搜索）
EXACT_REPLACEMENTS = [
    ("gun_shotgun_2.mp3", "霰弹枪 #2 (HL2 SPAS-12)",         "https://www.myinstants.com/en/instant/half-life-2-spas-12-firing-sound-86423/"),
    ("melee_pierce.mp3",  "近战·穿刺 (黑魂单发处决刺击)",      "https://www.myinstants.com/en/instant/dark-souls-stab-sound-69128/"),
    ("hurt_male_3.mp3",   "受击·男声 #3 (Male Pain 4)",       "https://www.myinstants.com/en/instant/male-pain-4-75791/"),
    ("hurt_male_4.mp3",   "受击·男声 #4 (复古闷哼 Grunt)",     "https://www.myinstants.com/en/instant/doomguy-unf-grunt-86331/"),
    ("hurt_female_2.mp3", "受击·女声 #2 (Female Pain Hit 2)", "https://www.myinstants.com/en/instant/female-pain-hit-2-6147/"),
    ("hurt_female_3.mp3", "受击·女声 #3 (Female Pain Breathy)","https://www.myinstants.com/en/instant/female-pain-breathy-2-30939/"),
    ("turn_start.mp3",    "回合切换 (法环赐福 Grace)",          "https://www.myinstants.com/en/instant/elden-ring-grace-93263/"),
]

def fetch_bytes(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def extract_myinstants_mp3(page_html: str) -> str | None:
    for pat in (
        r'href="(/media/sounds/[^"]+\.mp3)"[^>]*\bdownload\b',
        r'\bdownload\b[^>]*href="(/media/sounds/[^"]+\.mp3)"',
        r'(/media/sounds/[^"\'\s<>]+\.mp3)',
    ):
        m = re.search(pat, page_html, re.IGNORECASE)
        if m:
            return "https://www.myinstants.com" + m.group(1)
    return None

print("\n开始精确替换问题音效...")
for fname, label, page_url in EXACT_REPLACEMENTS:
    dest = os.path.join(OUT_DIR, fname)
    try:
        page_html = fetch_bytes(page_url).decode("utf-8", errors="ignore")
        mp3_url = extract_myinstants_mp3(page_html)
        if not mp3_url:
            raise RuntimeError("未解析到 MP3 链接")
        data = fetch_bytes(mp3_url)
        with open(dest, "wb") as f:
            f.write(data)
        kb = len(data) / 1024.0
        print(f"  [OK]   {fname:20s} ({kb:5.1f} KB) <- {label}")
    except Exception as e:
        print(f"  [FAIL] {fname:20s} <- {label} ({e})")

# 3. 重建 manifest.json 与 preview.html
SLOT_LABELS = [
    ("ui_click",      "按钮点击"),
    ("ui_error",      "操作受阻"),
    ("clippy_pop",    "Clippy 冒泡"),
    ("turn_start",    "回合切换 (法环赐福)"),
    ("dice_roll",     "常规掷骰"),
    ("roll_crit",     "大成功 01 (魂3弹反)"),
    ("roll_fumble",   "大失败"),
    ("gun_handgun",   "手枪开火 (随机池)"),
    ("gun_rifle",     "步枪开火 (随机池)"),
    ("gun_shotgun",   "霰弹枪开火 (随机池)"),
    ("gun_reload",    "换弹 / 排障"),
    ("gun_empty",     "空枪 / 卡壳"),
    ("melee_blunt",   "近战·钝击"),
    ("melee_slash",   "近战·斩击"),
    ("melee_pierce",  "近战·穿刺"),
    ("melee_unarmed", "近战·徒手"),
    ("melee_bite",    "近战·撕咬"),
    ("weapon_drop",   "掉落 / 拾取"),
    ("hurt_male",     "受击·男声 (随机池)"),
    ("hurt_female",   "受击·女声 (随机池)"),
    ("stress_alert",  "压力 / 濒死"),
    ("red_circle",    "红圈锁定 (只狼危)"),
]

def list_slot_files(slot: str) -> list[str]:
    pat = re.compile(rf"^{re.escape(slot)}(?:_(\d+))?\.(mp3|ogg|wav)$", re.I)
    matched = []
    for fn in os.listdir(OUT_DIR):
        m = pat.match(fn)
        if m:
            idx = int(m.group(1)) if m.group(1) else 1
            matched.append((idx, fn))
    matched.sort(key=lambda x: (x[0], x[1]))
    return [fn for _, fn in matched]

manifest_variants = {}
for slot, _ in SLOT_LABELS:
    files = list_slot_files(slot)
    if files:
        manifest_variants[slot] = files

with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump({"version": 1, "variants": manifest_variants}, f, ensure_ascii=False, indent=2)

cards = []
for slot, label in SLOT_LABELS:
    files = manifest_variants.get(slot, [])
    if not files:
        cards.append(f"<div class='card fail'><div><b>{html.escape(label)}</b><div class='sub'>{slot} · 暂无文件</div></div></div>")
        continue
    rows = []
    for fn in files:
        kb = os.path.getsize(os.path.join(OUT_DIR, fn)) / 1024.0
        rows.append(
            f"<div class='vrow'><span class='vname'>{html.escape(fn)} ({kb:.1f} KB)</span>"
            f"<audio controls preload='none' src='{html.escape(fn)}'></audio></div>"
        )
    rand_btn = (
        f"<button class='rbtn' onclick='playRand({json.dumps(files)})'>🎲 随机播一条</button>"
        if len(files) > 1
        else ""
    )
    cards.append(
        f"<div class='card'><div class='head'><div><b>{html.escape(label)}</b>"
        f"<span class='cnt'>（{len(files)} 条）</span></div>{rand_btn}</div>"
        f"<div class='vlist'>{''.join(rows)}</div></div>"
    )

preview_html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>MZB 跑团音效本地试听台 v3.1</title>
<style>
body{{font-family:system-ui,sans-serif;background:#1e1e1e;color:#f0f0f0;max-width:920px;margin:24px auto;padding:0 16px}}
h2{{margin-bottom:6px}} .tip{{color:#bbb;font-size:13px;margin-bottom:18px;line-height:1.5}}
.card{{background:#2b2b2b;border:1px solid #444;padding:10px 14px;margin-bottom:10px;border-radius:6px}}
.card.fail{{border-color:#991b1b;background:#3a1d1d}}
.head{{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}}
.cnt{{color:#93c5fd;font-size:12px;margin-left:6px}}
.rbtn{{background:#3b82f6;color:#fff;border:none;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px}}
.vlist{{display:flex;flex-direction:column;gap:6px}}
.vrow{{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#222;padding:5px 10px;border-radius:4px}}
.vname{{font-size:12px;color:#ccc;font-family:Consolas,monospace}}
audio{{height:30px;width:280px}}
</style></head><body>
<h2>MZB 跑团音效本地试听台 v3.1（已清理杂音）</h2>
<div class="tip">目录：<code>{html.escape(OUT_DIR)}</code> ｜ 联调地址：<code>http://localhost:8765/</code></div>
{''.join(cards)}
<script>
function playRand(list) {{
  const pick = list[Math.floor(Math.random() * list.length)];
  new Audio(pick).play();
}}
</script>
</body></html>
"""
with open(os.path.join(OUT_DIR, "preview.html"), "w", encoding="utf-8") as f:
    f.write(preview_html)

PORT = 8765
class CorsHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=OUT_DIR, **kwargs)
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def log_message(self, format, *args):
        pass

print(f"\n替换完成！已刷新 manifest.json 并在 http://localhost:{PORT}/preview.html 启动试听服务（Ctrl + C 退出）。")
webbrowser.open(f"http://localhost:{PORT}/preview.html")
with socketserver.TCPServer(("127.0.0.1", PORT), CorsHandler) as httpd:
    httpd.serve_forever()