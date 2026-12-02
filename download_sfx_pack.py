import html
import http.server
import os
import re
import socketserver
import urllib.request
import webbrowser

OUT_DIR = r"D:\信噪比\token\sfx_pack"
os.makedirs(OUT_DIR, exist_ok=True)

TARGETS = [
    ("ui_click",     "按钮点击 (黑魂 Confirm)",        "https://www.myinstants.com/en/instant/dark-souls-confirm-19626/"),
    ("ui_error",     "操作受阻 (Win98 Error)",         "https://www.myinstants.com/en/instant/windows-98-error-20804/"),
    ("clippy_pop",   "Clippy 冒泡 (Win98 Chimes)",     "https://www.myinstants.com/en/instant/windows-98-chimes-82370/"),
    ("turn_start",   "回合切换 (血源 New Location)",    "https://www.myinstants.com/en/instant/bloodborne-new-location-32458/"),
    ("dice_roll",    "常规掷骰 (Rolling Dice)",         "https://www.myinstants.com/en/instant/rolling-dice-98674/"),
    ("roll_crit",    "大成功 01 (黑魂 Parry)",          "https://www.myinstants.com/en/instant/parry-dark-souls-49738/"),
    ("roll_fumble",  "大失败 (黑魂 You Died)",          "https://www.myinstants.com/en/instant/you-died-dark-souls-16215/"),
    ("gun_handgun",  "手枪开火 (Pistol Shot)",          "https://www.myinstants.com/en/instant/pistol-shot-83692/"),
    ("gun_rifle",    "步枪开火 (CSS AWP Shot)",         "https://www.myinstants.com/en/instant/counter-strike-source-awp-shot-62025/"),
    ("gun_shotgun",  "霰弹枪 (半条命 Shotgun)",          "https://www.myinstants.com/en/instant/half-life-shotgun-95696/"),
    ("gun_reload",   "换弹 / 排障 (Shotgun Pump)",      "https://www.myinstants.com/en/instant/shotgun-pump-reload-36773/"),
    ("gun_empty",    "空枪 / 卡壳 (No Ammo)",           "https://www.myinstants.com/en/instant/no-ammo-23847/"),
    ("melee_hit",    "近战命中 (半条命 Crowbar)",        "https://www.myinstants.com/en/instant/half-life-crowbar-98783/"),
    ("melee_miss",   "近战落空 (Sword Whoosh)",         "https://www.myinstants.com/en/instant/rpg-sword-whoosh-25973/"),
    ("weapon_drop",  "掉落 / 拾取 (黑魂 Item Get)",     "https://www.myinstants.com/en/instant/dark-souls-item-get-25051/"),
    ("stress_alert", "压力 / 濒死 (黑魂 Summoning)",    "https://www.myinstants.com/en/instant/dark-souls-summoning-sound-44725/"),
    ("red_circle",   "红圈锁定 (黑魂 New Area)",        "https://www.myinstants.com/en/instant/dark-souls-new-area-sound/"),
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
}

def fetch_bytes(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def extract_mp3_path(page_html: str) -> str | None:
    patterns = [
        r'href="(/media/sounds/[^"]+\.mp3)"[^>]*\bdownload\b',
        r'\bdownload\b[^>]*href="(/media/sounds/[^"]+\.mp3)"',
        r'id="instant-page-button[^"]*"[\s\S]{0,600}?(/media/sounds/[^"\'\s<>]+\.mp3)',
        r'(/media/sounds/[^"\'\s<>]+\.mp3)',
    ]
    for pat in patterns:
        m = re.search(pat, page_html, re.IGNORECASE)
        if m:
            return m.group(1)
    return None

results = []
print(f"开始下载 17 个音效至 {OUT_DIR} ...\n")
for slot, label, page_url in TARGETS:
    dest = os.path.join(OUT_DIR, f"{slot}.mp3")
    try:
        page_html = fetch_bytes(page_url).decode("utf-8", errors="ignore")
        rel = extract_mp3_path(page_html)
        if not rel:
            raise RuntimeError("页面中未解析到 MP3 链接")
        mp3_url = "https://www.myinstants.com" + rel
        data = fetch_bytes(mp3_url)
        with open(dest, "wb") as f:
            f.write(data)
        kb = len(data) / 1024.0
        print(f"  [OK]   {slot}.mp3 ({kb:.1f} KB)  <- {label}")
        results.append((slot, label, True, f"{kb:.1f} KB"))
    except Exception as e:
        print(f"  [FAIL] {slot}.mp3  <- {label} ({e})")
        results.append((slot, label, False, str(e)))

# 生成本地一键试听网页 preview.html
cards = []
for slot, label, ok, info in results:
    if ok:
        cards.append(
            f"<div class='card'><div><b>{html.escape(label)}</b><div class='sub'>{slot}.mp3 · {html.escape(info)}</div></div>"
            f"<audio controls preload='none' src='{slot}.mp3'></audio></div>"
        )
    else:
        cards.append(
            f"<div class='card fail'><div><b>{html.escape(label)}</b><div class='sub'>{slot}.mp3 · 下载失败: {html.escape(info)}</div></div></div>"
        )

preview_html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>MZB 跑团音效本地试听台</title>
<style>
body{{font-family:system-ui,sans-serif;background:#1e1e1e;color:#f0f0f0;max-width:860px;margin:24px auto;padding:0 16px}}
h2{{margin-bottom:6px}} .tip{{color:#bbb;font-size:13px;margin-bottom:18px}}
.card{{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#2b2b2b;border:1px solid #444;padding:10px 14px;margin-bottom:8px;border-radius:6px}}
.card.fail{{border-color:#991b1b;background:#3a1d1d}}
.sub{{font-size:12px;color:#aaa;margin-top:2px}}
audio{{height:34px;width:280px}}
</style></head><body>
<h2>MZB 跑团音效包本地试听台（17 槽位）</h2>
<div class="tip">目录：{html.escape(OUT_DIR)} ｜ 不满意的槽位直接用同名 .mp3 覆盖后刷新本页即可。也可把 <code>http://localhost:8765/</code> 填进插件试听台的「外链音效目录」直接联调。</div>
{''.join(cards)}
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

print(f"\n下载完成！已生成试听页并在 http://localhost:{PORT}/preview.html 启动本地试听服务。")
print("提示：按 Ctrl + C 可随时关闭本地试听服务。")
webbrowser.open(f"http://localhost:{PORT}/preview.html")
with socketserver.TCPServer(("127.0.0.1", PORT), CorsHandler) as httpd:
    httpd.serve_forever()