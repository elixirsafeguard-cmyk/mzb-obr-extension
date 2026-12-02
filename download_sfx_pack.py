import html
import http.server
import os
import re
import socketserver
import urllib.request
import webbrowser

OUT_DIR = r"D:\信噪比\token\sfx_pack"
os.makedirs(OUT_DIR, exist_ok=True)

# 清理不再使用的旧槽位文件
for obsolete in ("melee_miss.mp3", "melee_hit.mp3"):
    op = os.path.join(OUT_DIR, obsolete)
    if os.path.exists(op):
        os.remove(op)
        print(f"  [DEL]  已清理废弃音效 {obsolete}")

# (slot, label, urls_with_fallback, force_redownload)
TARGETS = [
    ("ui_click",      "按钮点击 (黑魂 Confirm)",          ["https://www.myinstants.com/en/instant/dark-souls-confirm-19626/"], False),
    ("ui_error",      "操作受阻 (Win98 Error)",           ["https://www.myinstants.com/en/instant/windows-98-error-20804/"], False),
    ("clippy_pop",    "Clippy 冒泡 (Win98 Chimes)",       ["https://www.myinstants.com/en/instant/windows-98-chimes-82370/"], False),
    ("turn_start",    "回合切换 (血源 New Location)",      ["https://www.myinstants.com/en/instant/bloodborne-new-location-32458/"], False),
    ("dice_roll",     "常规掷骰 (Rolling Dice)",           ["https://www.myinstants.com/en/instant/rolling-dice-98674/"], False),
    ("roll_crit",     "大成功 01 (黑魂 3 Parry)",          [
        "https://www.voicy.network/sounds/-RUEqkazqE6bBpdSe1yt9w-parry-1",
        "https://www.myinstants.com/en/instant/dark-souls-stab-sound-69128/",
    ], True),
    ("roll_fumble",   "大失败 (黑魂 You Died)",            ["https://www.myinstants.com/en/instant/you-died-dark-souls-16215/"], False),
    ("gun_handgun",   "手枪开火 (Pistol Shot)",            ["https://www.myinstants.com/en/instant/pistol-shot-83692/"], False),
    ("gun_rifle",     "步枪开火 (CSS AWP Shot)",           ["https://www.myinstants.com/en/instant/counter-strike-source-awp-shot-62025/"], False),
    ("gun_shotgun",   "霰弹枪 (清晰 Shotgun Blast)",        [
        "https://www.myinstants.com/en/instant/snd-shotgun-blast-64603/",
        "https://www.myinstants.com/en/instant/shotgun-sound-vanoss/",
    ], True),
    ("gun_reload",    "换弹 / 排障 (Shotgun Pump)",        ["https://www.myinstants.com/en/instant/shotgun-pump-reload-36773/"], False),
    ("gun_empty",     "空枪 / 卡壳 (No Ammo)",             ["https://www.myinstants.com/en/instant/no-ammo-23847/"], False),
    ("melee_blunt",   "近战·钝击 (Crowbar Hit)",           [
        "https://www.myinstants.com/en/instant/half-life-crowbar-hit-84065/",
        "https://www.myinstants.com/en/instant/half-life-crowbar-98783/",
    ], True),
    ("melee_slash",   "近战·斩击 (Knife Slash)",           ["https://www.myinstants.com/en/instant/knife-slash-33933/"], True),
    ("melee_pierce",  "近战·穿刺 (Knife Stab)",            ["https://www.myinstants.com/en/instant/knife-stab-63455/"], True),
    ("melee_unarmed", "近战·徒手 (Punch Remastered)",      [
        "https://www.myinstants.com/en/instant/punch-sound-effect-remastered-97158/",
        "https://www.myinstants.com/en/instant/punch-sound-38469/",
    ], True),
    ("melee_bite",    "近战·撕咬 (Monster Bite)",          [
        "https://www.myinstants.com/en/instant/monster-bite-blood-73702/",
        "https://www.myinstants.com/en/instant/zombie-bite-47969/",
    ], True),
    ("weapon_drop",   "掉落 / 拾取 (黑魂 Item Get)",       ["https://www.myinstants.com/en/instant/dark-souls-item-get-25051/"], False),
    ("hurt_male",     "受击·男声 (黑魂 1 Pain)",           ["https://www.myinstants.com/en/instant/dark-souls-pain-82822/"], True),
    ("hurt_female",   "受击·女声 (Female Pain Hit)",       ["https://www.myinstants.com/en/instant/female-pain-hit-1-39643/"], True),
    ("stress_alert",  "压力 / 濒死 (黑魂 Summoning)",      ["https://www.myinstants.com/en/instant/dark-souls-summoning-sound-44725/"], False),
    ("red_circle",    "红圈锁定 (只狼 危 Red Kanji)",      ["https://www.myinstants.com/en/instant/red-kanji-from-sekiro-12853/"], True),
]

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
}

def fetch_bytes(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def extract_audio_url(page_url: str, page_html: str) -> str | None:
    if "myinstants.com" in page_url:
        for pat in (
            r'href="(/media/sounds/[^"]+\.mp3)"[^>]*\bdownload\b',
            r'\bdownload\b[^>]*href="(/media/sounds/[^"]+\.mp3)"',
            r'(/media/sounds/[^"\'\s<>]+\.mp3)',
        ):
            m = re.search(pat, page_html, re.IGNORECASE)
            if m:
                return "https://www.myinstants.com" + m.group(1)
    # Voicy 或其他站点直接抓取页内 mp3 音频直链
    cleaned = page_html.replace("\\u002F", "/").replace("\\/", "/")
    for pat in (
        r'(https?://files\.voicy\.network/[^"\'\s<>]+\.mp3)',
        r'(https?://[^"\'\s<>]*voicy[^"\'\s<>]+\.mp3)',
        r'(https?://[^"\'\s<>]+\.mp3)',
    ):
        m = re.search(pat, cleaned, re.IGNORECASE)
        if m:
            return m.group(1)
    return None

results = []
print(f"开始同步 22 个音效至 {OUT_DIR} ...\n")
for slot, label, urls, force in TARGETS:
    dest = os.path.join(OUT_DIR, f"{slot}.mp3")
    if not force and os.path.exists(dest) and os.path.getsize(dest) > 512:
        kb = os.path.getsize(dest) / 1024.0
        print(f"  [KEEP] {slot}.mp3 ({kb:.1f} KB)  <- {label}")
        results.append((slot, label, True, f"{kb:.1f} KB（沿用）"))
        continue

    ok = False
    err_msg = ""
    used_idx = 0
    for idx, page_url in enumerate(urls):
        try:
            page_html = fetch_bytes(page_url).decode("utf-8", errors="ignore")
            mp3_url = extract_audio_url(page_url, page_html)
            if not mp3_url:
                raise RuntimeError("未解析到 MP3 链接")
            data = fetch_bytes(mp3_url)
            if len(data) < 512:
                raise RuntimeError("音频体积异常过小")
            with open(dest, "wb") as f:
                f.write(data)
            kb = len(data) / 1024.0
            tag = "OK" if idx == 0 else "FALLBACK"
            print(f"  [{tag:8s}] {slot}.mp3 ({kb:.1f} KB)  <- {label}")
            results.append((slot, label, True, f"{kb:.1f} KB" + ("（备用源）" if idx > 0 else "")))
            ok = True
            used_idx = idx
            break
        except Exception as e:
            err_msg = str(e)
    if not ok:
        print(f"  [FAIL]     {slot}.mp3  <- {label} ({err_msg})")
        results.append((slot, label, False, err_msg))
    elif slot == "roll_crit" and used_idx > 0:
        print("  [提示] Voicy 页面可能启用了前端拦截，已自动回退备用处决音；如需手动换纯魂3弹反可到：")
        print("         https://www.voicy.network/sounds/-RUEqkazqE6bBpdSe1yt9w-parry-1")

cards = []
for slot, label, ok, info in results:
    if ok:
        cards.append(
            f"<div class='card'><div><b>{html.escape(label)}</b><div class='sub'>{slot}.mp3 · {html.escape(info)}</div></div>"
            f"<audio controls preload='none' src='{slot}.mp3'></audio></div>"
        )
    else:
        cards.append(
            f"<div class='card fail'><div><b>{html.escape(label)}</b><div class='sub'>{slot}.mp3 · 失败: {html.escape(info)}</div></div></div>"
        )

preview_html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>MZB 跑团音效本地试听台 v2</title>
<style>
body{{font-family:system-ui,sans-serif;background:#1e1e1e;color:#f0f0f0;max-width:880px;margin:24px auto;padding:0 16px}}
h2{{margin-bottom:6px}} .tip{{color:#bbb;font-size:13px;margin-bottom:18px}}
.card{{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#2b2b2b;border:1px solid #444;padding:10px 14px;margin-bottom:8px;border-radius:6px}}
.card.fail{{border-color:#991b1b;background:#3a1d1d}}
.sub{{font-size:12px;color:#aaa;margin-top:2px}}
audio{{height:34px;width:280px}}
</style></head><body>
<h2>MZB 跑团音效包本地试听台 v2（22 槽位）</h2>
<div class="tip">目录：{html.escape(OUT_DIR)} ｜ 联调地址：<code>http://localhost:8765/</code></div>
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

print(f"\n同步完成！已在 http://localhost:{PORT}/preview.html 打开试听页（按 Ctrl + C 退出）。")
webbrowser.open(f"http://localhost:{PORT}/preview.html")
with socketserver.TCPServer(("127.0.0.1", PORT), CorsHandler) as httpd:
    httpd.serve_forever()