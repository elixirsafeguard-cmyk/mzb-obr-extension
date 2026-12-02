import hashlib
import html
import http.server
import json
import os
import re
import socketserver
import sys
import urllib.parse
import urllib.request
import webbrowser

OUT_DIR = r"D:\信噪比\token\sfx_pack"
os.makedirs(OUT_DIR, exist_ok=True)
REBUILD_ONLY = "--rebuild" in sys.argv

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
}

SLOT_LABELS = [
    ("ui_click",      "按钮点击"),
    ("ui_error",      "操作受阻"),
    ("clippy_pop",    "Clippy 冒泡"),
    ("turn_start",    "回合切换 (2秒内短音)"),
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

COMMON_BAN = r"earrape|loud|bass\s*boost|remix|song|music|ost|theme|meme|10\s*hour|compilation|moan|nsfw|hentai|uwu|tiktok"

# 自动搜索补充规格：(slot, 目标总数, 覆盖#1?, 最小KB, 最大KB, 搜索关键词列表, 额外排除词)
SEARCH_SPECS = [
    (
        "turn_start", 1, True, 3.0, 32.0,
        ["elden ring menu", "dark souls 3 menu", "dark souls select", "bloodborne confirm", "sekiro menu", "elden ring map"],
        r"you\s*died|new\s*location|bonfire|grace|boss|scream|hurt|pain",
    ),
    (
        "hurt_male", 4, False, 3.0, 48.0,
        ["dark souls 3 hurt", "elden ring hurt", "nightreign hurt", "nightreign death", "elden ring death", "dark souls 3 death", "dark souls 3 scream", "dark souls male hurt"],
        r"you\s*died|female|girl|woman|lady|malenia|melina|ranni|fire\s*keeper|parry|bonfire|boss",
    ),
    (
        "hurt_female", 4, False, 3.0, 48.0,
        ["dark souls 3 female", "elden ring female", "nightreign female", "dark souls female", "bloodborne female", "female hurt", "female pain", "woman hurt"],
        r"you\s*died|male|man\s|parry|bonfire|laugh|giggle",
    ),
    (
        "gun_handgun", 3, False, 3.5, 42.0,
        ["pistol shot", "revolver shot", "9mm shot", "glock shot", "deagle shot"],
        r"auto|rapid|burst|reload|empty|click|silenc|laser|plasma|meme",
    ),
    (
        "gun_rifle", 3, False, 4.0, 46.0,
        ["sniper shot", "rifle shot", "m1 garand shot", "kar98k shot", "mosin shot"],
        r"auto|rapid|burst|reload|empty|ping\s*only|laser|plasma|meme",
    ),
    (
        "gun_shotgun", 3, False, 4.0, 46.0,
        ["shotgun shot", "pump shotgun", "double barrel shotgun", "spas 12", "shotgun blast"],
        r"reload\s*only|pump\s*only|cock|empty|meme",
    ),
]

def fetch_bytes(url: str, timeout: int = 20) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def md5_bytes(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()

def search_myinstants(query: str) -> list[tuple[str, str]]:
    url = "https://www.myinstants.com/en/search/?name=" + urllib.parse.quote_plus(query)
    try:
        page = fetch_bytes(url, timeout=18).decode("utf-8", errors="ignore")
    except Exception:
        return []
    found: list[tuple[str, str]] = []
    seen_urls: set[str] = set()
    chunks = page.split('class="instant"')
    if len(chunks) > 1:
        for ch in chunks[1:]:
            seg = ch[:1600]
            m_mp3 = re.search(r"(/media/sounds/[^'\"\s<>]+\.mp3)", seg, re.I)
            if not m_mp3:
                continue
            rel = m_mp3.group(1)
            if rel in seen_urls:
                continue
            seen_urls.add(rel)
            m_t = re.search(r'class="instant-link[^"]*"[^>]*>([^<]+)<', seg, re.I)
            if not m_t:
                m_t = re.search(r'title="Play ([^"]+) sound"', seg, re.I)
            title = html.unescape(m_t.group(1)).strip() if m_t else os.path.basename(rel)
            found.append((title, "https://www.myinstants.com" + rel))
    else:
        for m in re.finditer(r"(/media/sounds/[^'\"\s<>]+\.mp3)", page, re.I):
            rel = m.group(1)
            if rel in seen_urls:
                continue
            seen_urls.add(rel)
            found.append((os.path.basename(rel), "https://www.myinstants.com" + rel))
    return found

def list_slot_files(slot: str) -> list[str]:
    pat = re.compile(rf"^{re.escape(slot)}(?:_(\d+))?\.(mp3|ogg|wav)$", re.I)
    matched: list[tuple[int, str]] = []
    for fn in os.listdir(OUT_DIR):
        m = pat.match(fn)
        if m:
            idx = int(m.group(1)) if m.group(1) else 1
            matched.append((idx, fn))
    matched.sort(key=lambda x: (x[0], x[1]))
    return [fn for _, fn in matched]

if not REBUILD_ONLY:
    # 统计现有文件的哈希，防止下到重复音频
    known_hashes: set[str] = set()
    for fn in os.listdir(OUT_DIR):
        fp = os.path.join(OUT_DIR, fn)
        if os.path.isfile(fp) and fn.lower().endswith((".mp3", ".ogg", ".wav")):
            with open(fp, "rb") as f:
                known_hashes.add(md5_bytes(f.read()))

    print(f"开始按时长与关键词自动补充多变体音效至 {OUT_DIR} ...\n")
    for slot, target_cnt, overwrite_first, min_kb, max_kb, queries, extra_ban in SEARCH_SPECS:
        ban_re = re.compile(f"{COMMON_BAN}|{extra_ban}", re.I)
        if overwrite_first:
            for old in list_slot_files(slot):
                os.remove(os.path.join(OUT_DIR, old))

        existing = list_slot_files(slot)
        next_num = 1 if len(existing) == 0 else max(
            int(re.search(r"_(\d+)\.", fn).group(1)) if re.search(r"_(\d+)\.", fn) else 1
            for fn in existing
        ) + 1
        need = target_cnt - len(existing)
        if need <= 0:
            print(f"  [KEEP] {slot} 已有 {len(existing)} 条变体")
            continue

        print(f"  [SEARCH] {slot}: 已有 {len(existing)} 条，需补 {need} 条（体积限制 {min_kb:.0f}-{max_kb:.0f} KB）")
        tried_urls: set[str] = set()
        for q in queries:
            if need <= 0:
                break
            candidates = search_myinstants(q)
            for title, mp3_url in candidates:
                if need <= 0:
                    break
                if mp3_url in tried_urls:
                    continue
                tried_urls.add(mp3_url)
                if ban_re.search(title) or ban_re.search(mp3_url):
                    continue
                try:
                    data = fetch_bytes(mp3_url, timeout=15)
                except Exception:
                    continue
                kb = len(data) / 1024.0
                if kb < min_kb or kb > max_kb:
                    continue
                h = md5_bytes(data)
                if h in known_hashes:
                    continue
                known_hashes.add(h)
                fname = f"{slot}.mp3" if (len(existing) == 0 and next_num == 1) else f"{slot}_{next_num}.mp3"
                with open(os.path.join(OUT_DIR, fname), "wb") as f:
                    f.write(data)
                existing.append(fname)
                print(f"    [OK] {fname} ({kb:.1f} KB, 约 {kb/16.0:.1f}s) <- {title}")
                next_num += 1
                need -= 1
        if need > 0:
            print(f"    [WARN] {slot} 还缺 {need} 条（可手动放同名 {slot}_{next_num}.mp3 后运行 --rebuild）")

# 扫描目录生成 manifest.json（供插件自动识别多变体随机播放）
manifest_variants: dict[str, list[str]] = {}
for slot, _ in SLOT_LABELS:
    files = list_slot_files(slot)
    if files:
        manifest_variants[slot] = files

manifest_path = os.path.join(OUT_DIR, "manifest.json")
with open(manifest_path, "w", encoding="utf-8", newline="\n") as f:
    json.dump({"version": 1, "variants": manifest_variants}, f, ensure_ascii=False, indent=2)

# 生成支持多变体逐条试听 + 一键随机试听的 preview.html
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
<html lang="zh-CN"><head><meta charset="utf-8"><title>MZB 跑团音效本地试听台 v3（支持多变体随机）</title>
<style>
body{{font-family:system-ui,sans-serif;background:#1e1e1e;color:#f0f0f0;max-width:920px;margin:24px auto;padding:0 16px}}
h2{{margin-bottom:6px}} .tip{{color:#bbb;font-size:13px;margin-bottom:18px;line-height:1.5}}
.card{{background:#2b2b2b;border:1px solid #444;padding:10px 14px;margin-bottom:10px;border-radius:6px}}
.card.fail{{border-color:#991b1b;background:#3a1d1d}}
.head{{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}}
.cnt{{color:#93c5fd;font-size:12px;margin-left:6px}}
.rbtn{{background:#3b82f6;color:#fff;border:none;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px}}
.rbtn:hover{{background:#2563eb}}
.vlist{{display:flex;flex-direction:column;gap:6px}}
.vrow{{display:flex;align-items:center;justify-content:space-between;gap:12px;background:#222;padding:5px 10px;border-radius:4px}}
.vname{{font-size:12px;color:#ccc;font-family:Consolas,monospace}}
audio{{height:30px;width:280px}}
</style></head><body>
<h2>MZB 跑团音效本地试听台 v3（多变体随机池）</h2>
<div class="tip">
  目录：<code>{html.escape(OUT_DIR)}</code> ｜ 已生成 <code>manifest.json</code> ｜ 联调地址：<code>http://localhost:8765/</code><br>
  增删任何变体文件（例如删掉不满意的 <code>hurt_female_3.mp3</code> 或新增 <code>hurt_male_5.mp3</code>）后，运行 <code>python download_sfx_pack.py --rebuild</code> 即可瞬间刷新 manifest.json，然后在插件音效台点「重载清单」。
</div>
{''.join(cards)}
<script>
function playRand(list) {{
  const pick = list[Math.floor(Math.random() * list.length)];
  const a = new Audio(pick);
  a.play();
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

print(f"\n已生成 manifest.json 与试听页，正在 http://localhost:{PORT}/preview.html 启动服务（Ctrl + C 退出）。")
webbrowser.open(f"http://localhost:{PORT}/preview.html")
with socketserver.TCPServer(("127.0.0.1", PORT), CorsHandler) as httpd:
    httpd.serve_forever()