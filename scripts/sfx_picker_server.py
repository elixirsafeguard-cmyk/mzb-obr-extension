# -*- coding: utf-8 -*-
"""
Local offline SFX audition & slot-curation workbench for mzb-obr-extension.
Run: python scripts/sfx_picker_server.py
Open: http://127.0.0.1:8765
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import shutil
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import soundfile as sf

REPO_ROOT = Path(__file__).resolve().parent.parent
SOUND_ROOT = REPO_ROOT / "sound"
SFX_PACK_DIR = REPO_ROOT / "public" / "sfx_pack"
MANIFEST_PATH = SFX_PACK_DIR / "manifest.json"
STATE_PATH = SOUND_ROOT / ".sfx_picker_state.json"
INDEX_CACHE_PATH = SOUND_ROOT / ".sfx_picker_index_cache.json"

LOCK = threading.Lock()

# 与 src/rules/sfxEngine.ts 保持 100% 一致的 9 大分类与内置槽位
SLOT_GROUPS: list[dict[str, Any]] = [
    {
        "group": "UI 与助手",
        "protected": True,
        "slots": [
            {"id": "ui_click", "label": "按钮点击", "single": True},
            {"id": "ui_error", "label": "操作受阻", "single": True},
            {"id": "clippy_pop", "label": "Clippy 冒泡"},
            {"id": "turn_start", "label": "回合切换", "single": True},
        ],
    },
    {
        "group": "掷骰判定",
        "protected": True,
        "slots": [
            {"id": "dice_roll", "label": "常规掷骰"},
            {"id": "roll_crit", "label": "大成功 (01)", "single": True},
            {"id": "roll_fumble", "label": "大失败 (96-100)", "single": True},
        ],
    },
    {
        "group": "受击与危机",
        "protected": True,
        "slots": [
            {"id": "hurt_male", "label": "男角色受击池"},
            {"id": "hurt_female", "label": "女角色受击池"},
            {"id": "stress_alert", "label": "压力/濒死(通用)"},
            {"id": "stress_male", "label": "压力/濒死(男声)"},
            {"id": "stress_female", "label": "压力/濒死(女声)"},
            {"id": "red_circle", "label": "红圈锁定 (危)"},
        ],
    },
    {
        "group": "枪械与射击",
        "protected": False,
        "slots": [
            {"id": "gun_handgun", "label": "手枪 / 左轮开火"},
            {"id": "gun_rifle", "label": "步枪 / 冲锋枪开火"},
            {"id": "gun_shotgun", "label": "霰弹枪 / 独头弹"},
            {"id": "gun_suppress", "label": "火力压制 / 连射"},
            {"id": "gun_reload", "label": "换弹 / 快装 / 排障"},
            {"id": "gun_empty", "label": "空枪 / 卡壳"},
        ],
    },
    {
        "group": "近战与对抗",
        "protected": False,
        "slots": [
            {"id": "melee_blunt", "label": "钝击 / 重击"},
            {"id": "melee_slash", "label": "利刃 / 斩击"},
            {"id": "melee_pierce", "label": "穿刺 / 突刺 / 处决"},
            {"id": "melee_unarmed", "label": "徒手 / 拳脚 / 擒抱"},
            {"id": "melee_bite", "label": "撕咬 / 爪击"},
            {"id": "melee_dodge", "label": "闪避 / 挥空破风"},
            {"id": "melee_clash", "label": "格挡 / 招架 / 弹反"},
            {"id": "melee_stagger", "label": "击倒 / 绊摔 / 眩晕"},
        ],
    },
    {
        "group": "投掷、爆破与元素",
        "protected": False,
        "slots": [
            {"id": "fx_throw", "label": "投掷破空 / 碎裂"},
            {"id": "fx_explosion", "label": "手雷 / 油桶爆炸"},
            {"id": "fx_fire", "label": "烈焰 / 喷火 / 燃烧"},
            {"id": "fx_extinguish", "label": "灭火器 / 蒸汽烟雾"},
            {"id": "fx_electric", "label": "电击 / 电弧 / 电锯"},
        ],
    },
    {
        "group": "战术移动与装备",
        "protected": False,
        "slots": [
            {"id": "equip_draw", "label": "拔出武器 / 切手"},
            {"id": "weapon_pickup", "label": "拾取武器与道具"},
            {"id": "weapon_drop", "label": "丢弃 / 掉落地上"},
            {"id": "move_tactical", "label": "冲锋 / 奔跑 / 翻越"},
            {"id": "move_stance", "label": "涉水 / 起身 / 翻滚"},
            {"id": "ready_lock", "label": "蓄势戒备 / 开战"},
        ],
    },
    {
        "group": "支援、交互与动物",
        "protected": False,
        "slots": [
            {"id": "heal_relief", "label": "急救 / 深呼吸 / 安抚"},
            {"id": "door_action", "label": "开关门 / 门栓"},
            {"id": "env_break", "label": "掩体破坏 / 玻璃碎"},
            {"id": "use_item_bind", "label": "用道具 / 手铐捆绑"},
            {"id": "light_toggle", "label": "手电 / 夜视仪开关"},
            {"id": "animal_order", "label": "动物指令 (口哨)"},
            {"id": "animal_bark", "label": "宠物狗吠叫(总池)"},
            {"id": "animal_bark_woof", "label": "宠物狗 · 汪汪叫"},
            {"id": "animal_bark_growl", "label": "宠物狗 · 低吼哈气"},
            {"id": "animal_bark_howl", "label": "宠物狗 · 凶猛咆哮"},
            {"id": "animal_hurt", "label": "宠物狗受击"},
        ],
    },
    {
        "group": "怪物音效库",
        "protected": False,
        "slots": [
            {"id": "monster_roar", "label": "怪物咆哮 / 低吼"},
            {"id": "monster_screech", "label": "怪物尖啸 / 异界号角"},
            {"id": "monster_flesh", "label": "血肉蠕动 / 黏液"},
            {"id": "monster_whisper", "label": "诡异电波 / 虚体低语"},
            {"id": "monster_hurt", "label": "怪物受击惨叫"},
            {"id": "monster_death", "label": "怪物击杀 / 崩解倒地"},
        ],
    },
    {
        "group": "自由动作 · 唤声泥颅",
        "protected": True,
        "slots": [
            {"id": "custom_64", "label": "你好"},
            {"id": "custom_1", "label": "太棒了！"},
            {"id": "custom_53", "label": "谢谢你"},
            {"id": "custom_54", "label": "你长得很好看"},
            {"id": "custom_36", "label": "我爱你"},
            {"id": "custom_26", "label": "对不起"},
            {"id": "custom_20", "label": "我们开始吧"},
            {"id": "custom_52", "label": "救命啊......"},
        ],
    },
]

SOURCE_DIRS: dict[str, tuple[str, Path]] = {
    "sfx": ("sound/音效", SOUND_ROOT / "音效"),
    "bgm": ("sound/背景音", SOUND_ROOT / "背景音"),
    "voice": ("sound/语音", SOUND_ROOT / "语音"),
    "pack": ("public/sfx_pack (当前库)", SFX_PACK_DIR),
}

AUDIO_EXTS = {".ogg", ".mp3", ".wav"}


def natural_sort_key(text: str) -> list[Any]:
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", text)]


def read_audio_duration(path: Path) -> float:
    try:
        info = sf.info(str(path))
        if info.samplerate > 0:
            return round(info.frames / info.samplerate, 2)
    except Exception:
        pass
    return 0.0


def build_or_load_index(source_key: str) -> list[dict[str, Any]]:
    if source_key not in SOURCE_DIRS:
        return []
    _, root = SOURCE_DIRS[source_key]
    if not root.exists():
        return []

    cache: dict[str, Any] = {}
    if INDEX_CACHE_PATH.exists():
        try:
            cache = json.loads(INDEX_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cache = {}

    cached_map: dict[str, dict[str, Any]] = cache.get(source_key, {}) if source_key != "pack" else {}
    entries: list[dict[str, Any]] = []
    dirty = False

    files = [
        p
        for p in root.rglob("*")
        if p.is_file() and p.suffix.lower() in AUDIO_EXTS
    ]
    files.sort(key=lambda p: natural_sort_key(str(p.relative_to(root))))

    new_cache_map: dict[str, dict[str, Any]] = {}
    for p in files:
        rel = p.relative_to(root).as_posix()
        stat = p.stat()
        size = stat.st_size
        mtime = int(stat.st_mtime)
        c = cached_map.get(rel)
        if c and c.get("size") == size and c.get("mtime") == mtime:
            dur = c.get("dur", 0.0)
        else:
            dur = read_audio_duration(p)
            dirty = True
        rec = {
            "key": f"{source_key}:{rel}",
            "source": source_key,
            "rel": rel,
            "name": p.name,
            "size": size,
            "dur": dur,
            "mtime": mtime,
        }
        entries.append(rec)
        new_cache_map[rel] = {"size": size, "mtime": mtime, "dur": dur}

    if source_key != "pack" and (dirty or len(new_cache_map) != len(cached_map)):
        cache[source_key] = new_cache_map
        try:
            INDEX_CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    return entries


def load_manifest() -> dict[str, Any]:
    if not MANIFEST_PATH.exists():
        return {"version": 2, "variants": {}, "customLabels": {}, "fileLabels": {}}
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def default_state_from_manifest() -> dict[str, Any]:
    mf = load_manifest()
    variants = mf.get("variants", {})
    file_labels = mf.get("fileLabels", {})
    custom_labels = mf.get("customLabels", {})
    slots: dict[str, list[dict[str, str]]] = {}
    for slot_id, files in variants.items():
        slots[slot_id] = [
            {
                "key": f"pack:{fn}",
                "label": file_labels.get(fn, fn),
                "origPackFile": fn,
            }
            for fn in files
        ]
    return {
        "version": 1,
        "slots": slots,
        "customSlotLabels": custom_labels,
        "skipped": [],
        "listened": [],
        "notes": {},
        "lastSource": "sfx",
        "lastKey": "",
    }


def load_state() -> dict[str, Any]:
    if STATE_PATH.exists():
        try:
            st = json.loads(STATE_PATH.read_text(encoding="utf-8"))
            if isinstance(st, dict) and isinstance(st.get("slots"), dict):
                return st
        except Exception:
            pass
    st = default_state_from_manifest()
    save_state(st)
    return st


def save_state(state: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def resolve_audio_key(audio_key: str) -> Path | None:
    if ":" not in audio_key:
        return None
    src, rel = audio_key.split(":", 1)
    if src not in SOURCE_DIRS:
        return None
    root = SOURCE_DIRS[src][1].resolve()
    target = (root / rel).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    if not target.is_file():
        return None
    return target


def sanitize_stem(name: str) -> str:
    stem = Path(name).stem
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", stem).strip("_")
    return safe[:48] or "clip"


def apply_state_to_project(state: dict[str, Any]) -> dict[str, Any]:
    mf = load_manifest()
    old_custom_labels = dict(mf.get("customLabels", {}))
    for k, v in (state.get("customSlotLabels") or {}).items():
        if isinstance(v, str) and v.strip():
            old_custom_labels[k] = v.strip()

    slots_cfg: dict[str, list[dict[str, Any]]] = state.get("slots", {})
    new_variants: dict[str, list[str]] = {}
    new_file_labels: dict[str, str] = {}

    # 记录 source_key -> 已落盘的目标文件名，同一首音频分配到多槽位时复用同一文件
    key_to_pack_filename: dict[str, str] = {}
    used_pack_filenames: set[str] = set()
    copied_count = 0
    missing_sources: list[str] = []

    # 预先把所有保留的 pack: 文件登记好，避免冲突
    for slot_id, items in slots_cfg.items():
        for item in items:
            akey = str(item.get("key", ""))
            if akey.startswith("pack:"):
                fn = akey.split(":", 1)[1]
                if (SFX_PACK_DIR / fn).is_file():
                    key_to_pack_filename[akey] = fn
                    used_pack_filenames.add(fn)

    for slot_id, items in slots_cfg.items():
        out_files: list[str] = []
        for idx, item in enumerate(items, start=1):
            akey = str(item.get("key", ""))
            label = str(item.get("label", "")).strip()
            if not akey:
                continue

            if akey in key_to_pack_filename:
                dst_fn = key_to_pack_filename[akey]
            else:
                src_path = resolve_audio_key(akey)
                if not src_path:
                    missing_sources.append(f"{slot_id}:{akey}")
                    continue
                ext = src_path.suffix.lower()
                if ext not in AUDIO_EXTS:
                    ext = ".ogg"
                base_stem = sanitize_stem(src_path.name)
                cand = f"pick_{slot_id}_{base_stem}{ext}"
                n = 2
                while cand in used_pack_filenames:
                    cand = f"pick_{slot_id}_{base_stem}_{n}{ext}"
                    n += 1
                dst_path = SFX_PACK_DIR / cand
                shutil.copy2(src_path, dst_path)
                key_to_pack_filename[akey] = cand
                used_pack_filenames.add(cand)
                dst_fn = cand
                copied_count += 1

            if dst_fn not in out_files:
                out_files.append(dst_fn)
            if label:
                new_file_labels[dst_fn] = label
            elif dst_fn not in new_file_labels:
                new_file_labels[dst_fn] = mf.get("fileLabels", {}).get(dst_fn, dst_fn)

        new_variants[slot_id] = out_files

    # 同步清理未被引用的旧文件
    referenced = set()
    for files in new_variants.values():
        referenced.update(files)

    removed_files: list[str] = []
    for p in sorted(SFX_PACK_DIR.iterdir()):
        if not p.is_file() or p.name == "manifest.json":
            continue
        if p.name not in referenced:
            p.unlink()
            removed_files.append(p.name)

    # 将已复制到 public/sfx_pack/ 的条目同步回写为 pack: key，保证状态文件持续与项目一致
    for slot_id, items in slots_cfg.items():
        updated_items = []
        for item in items:
            akey = str(item.get("key", ""))
            if akey in key_to_pack_filename:
                fn = key_to_pack_filename[akey]
                updated_items.append(
                    {
                        "key": f"pack:{fn}",
                        "label": str(item.get("label", "")).strip() or new_file_labels.get(fn, fn),
                        "origPackFile": fn,
                        "originKey": item.get("originKey") or akey,
                    }
                )
        slots_cfg[slot_id] = updated_items
    state["slots"] = slots_cfg
    save_state(state)

    new_manifest = {
        "version": 2,
        "variants": new_variants,
        "customLabels": old_custom_labels,
        "fileLabels": new_file_labels,
    }
    MANIFEST_PATH.write_text(
        json.dumps(new_manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    total_bytes = sum(
        p.stat().st_size for p in SFX_PACK_DIR.iterdir() if p.is_file() and p.name != "manifest.json"
    )
    empty_slots = [sid for sid, fl in new_variants.items() if len(fl) == 0]
    tiny_files = [
        fn
        for fn in referenced
        if (SFX_PACK_DIR / fn).is_file() and (SFX_PACK_DIR / fn).stat().st_size < 1000
    ]

    return {
        "ok": True,
        "copied": copied_count,
        "removed": len(removed_files),
        "uniqueFiles": len(referenced),
        "totalMb": round(total_bytes / (1024 * 1024), 2),
        "emptySlots": empty_slots,
        "tinyFiles": tiny_files,
        "missingSources": missing_sources,
    }


HTML_PAGE = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>孟子的战斗轮 · 本地音效试听与归类播放台</title>
<style>
  :root {
    --bg: #11141a;
    --panel: #191e27;
    --panel2: #212836;
    --border: #2e3748;
    --text: #e6ecf5;
    --muted: #8b97ad;
    --accent: #3b82f6;
    --accent2: #2563eb;
    --ok: #22c55e;
    --warn: #f59e0b;
    --danger: #ef4444;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%; overflow: hidden;
    background: var(--bg); color: var(--text);
    font-family: "Segoe UI", "Microsoft YaHei", sans-serif;
    font-size: 13px;
  }
  .app { display: flex; flex-direction: column; height: 100vh; }
  .topbar {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 8px 12px; background: var(--panel); border-bottom: 1px solid var(--border);
  }
  .topbar h1 { margin: 0 8px 0 0; font-size: 15px; font-weight: 700; color: #fff; }
  .btn {
    border: 1px solid var(--border); background: var(--panel2); color: var(--text);
    padding: 5px 10px; border-radius: 5px; cursor: pointer; font-size: 12px;
    transition: background .12s, border-color .12s;
  }
  .btn:hover { background: #2a3345; border-color: #46546e; }
  .btn.active { background: var(--accent2); border-color: var(--accent); color: #fff; }
  .btn.ok { background: #15803d; border-color: #22c55e; color: #fff; font-weight: 600; }
  .btn.ok:hover { background: #16a34a; }
  .btn.danger { background: #7f1d1d; border-color: #dc2626; color: #fecaca; }
  .btn.danger:hover { background: #991b1b; }
  .btn.warn { background: #78350f; border-color: #d97706; color: #fde68a; }
  .btn.sm { padding: 3px 7px; font-size: 11px; }
  input[type="text"], select {
    background: #0d1016; color: var(--text); border: 1px solid var(--border);
    border-radius: 5px; padding: 5px 8px; font-size: 12px; outline: none;
  }
  input[type="text"]:focus, select:focus { border-color: var(--accent); }
  .spacer { flex: 1; }
  .pill {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 2px 7px; border-radius: 999px; font-size: 11px;
    background: #252f42; color: #cbd5e1;
  }
  .pill.green { background: #14532d; color: #86efac; }
  .pill.gray { background: #262b36; color: #94a3b8; }
  .pill.amber { background: #451a03; color: #fcd34d; }

  .main {
    flex: 1; min-height: 0;
    display: grid; grid-template-columns: 360px 1fr 340px;
    gap: 1px; background: var(--border);
  }
  .col {
    background: var(--bg); display: flex; flex-direction: column; min-height: 0;
  }
  .col-head {
    padding: 8px 10px; background: var(--panel); border-bottom: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 6px;
  }
  .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .list-scroll { flex: 1; overflow-y: auto; padding: 6px; }

  /* 左侧列表 */
  .track-item {
    display: flex; align-items: center; gap: 8px;
    padding: 6px 8px; margin-bottom: 3px; border-radius: 5px;
    background: var(--panel); border: 1px solid transparent; cursor: pointer;
    user-select: none;
  }
  .track-item:hover { background: var(--panel2); }
  .track-item.selected { background: #1d2c47; border-color: var(--accent); }
  .track-item.skipped { opacity: 0.45; }
  .track-idx { width: 38px; text-align: right; color: var(--muted); font-size: 11px; flex-shrink: 0; }
  .track-info { flex: 1; min-width: 0; }
  .track-name {
    font-family: Consolas, monospace; font-size: 12px; color: #f1f5f9;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .track-sub {
    display: flex; align-items: center; gap: 6px; margin-top: 2px;
    font-size: 11px; color: var(--muted); flex-wrap: wrap;
  }
  .pager {
    padding: 6px 10px; background: var(--panel); border-top: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
  }

  /* 中间播放器 + 槽位墙 */
  .player-card {
    padding: 12px 14px; background: var(--panel); border-bottom: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 8px;
  }
  .player-title {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  .player-fname {
    font-family: Consolas, monospace; font-size: 14px; font-weight: 700; color: #93c5fd;
    word-break: break-all;
  }
  .audio-bar { width: 100%; height: 34px; }
  .shortcuts {
    font-size: 11px; color: var(--muted); display: flex; gap: 10px; flex-wrap: wrap;
  }
  kbd {
    background: #0d1016; border: 1px solid #3c475d; border-radius: 3px;
    padding: 1px 5px; font-family: Consolas, monospace; font-size: 11px; color: #cbd5e1;
  }
  .slot-wall { flex: 1; overflow-y: auto; padding: 10px 12px; }
  .group-box {
    margin-bottom: 12px; background: var(--panel); border: 1px solid var(--border);
    border-radius: 6px; overflow: hidden;
  }
  .group-head {
    padding: 6px 10px; background: var(--panel2); display: flex; align-items: center;
    justify-content: space-between; cursor: pointer; user-select: none; font-weight: 600;
  }
  .slot-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 6px; padding: 8px;
  }
  .slot-btn {
    display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
    padding: 7px 9px; border-radius: 5px; border: 1px solid var(--border);
    background: #141923; color: var(--text); cursor: pointer; text-align: left;
    position: relative;
  }
  .slot-btn:hover { background: #1e2636; border-color: #546684; }
  .slot-btn.assigned {
    background: #133524; border-color: #22c55e; color: #dcfce7;
    box-shadow: inset 0 0 0 1px #22c55e;
  }
  .slot-btn.inspecting {
    outline: 2px solid #f59e0b; outline-offset: -2px;
  }
  .slot-btn-top {
    width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 4px;
    font-size: 12px; font-weight: 600;
  }
  .slot-btn-sub { font-size: 10px; color: var(--muted); font-family: Consolas, monospace; }
  .slot-count {
    font-size: 11px; padding: 0 5px; border-radius: 999px; background: #263145; color: #cbd5e1;
  }
  .slot-btn.assigned .slot-count { background: #16a34a; color: #fff; }
  .slot-count.zero { background: #451a03; color: #fcd34d; }

  /* 右侧槽位检视器 */
  .inspector-item {
    display: flex; align-items: center; gap: 6px;
    padding: 6px 8px; margin-bottom: 5px; border-radius: 5px;
    background: var(--panel); border: 1px solid var(--border);
  }
  .inspector-item input { flex: 1; min-width: 0; padding: 3px 6px; font-size: 12px; }
  .inspector-sub { font-size: 10px; color: var(--muted); font-family: Consolas, monospace; margin-top: 2px; }
  .toast {
    position: fixed; right: 16px; bottom: 16px; z-index: 999;
    background: #1e293b; border: 1px solid #38bdf8; color: #f8fafc;
    padding: 9px 14px; border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.45);
    max-width: 420px; display: none;
  }
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <h1>🎛️ 孟子的战斗轮 · 本地音效选曲台</h1>
    <div class="row" id="sourceTabs"></div>
    <span class="spacer"></span>
    <label class="row" style="font-size:12px; color:#cbd5e1;">
      <input type="checkbox" id="chkAutoPlay" checked /> 切换自动播
    </label>
    <label class="row" style="font-size:12px; color:#cbd5e1;">
      <input type="checkbox" id="chkAutoNext" /> 归类后跳下一条
    </label>
    <label class="row" style="font-size:12px; color:#cbd5e1;">
      音量 <input type="range" id="volSlider" min="0" max="1" step="0.05" value="0.85" style="width:76px;" />
    </label>
    <button class="btn warn" id="btnClearCombat">一键清空待重选槽位</button>
    <button class="btn ok" id="btnApply">💾 应用到项目 public/sfx_pack/</button>
  </div>

  <div class="main">
    <!-- 左栏：候选音频流 -->
    <div class="col">
      <div class="col-head">
        <div class="row">
          <input type="text" id="searchInput" placeholder="搜索文件名 / 备注..." style="flex:1;" />
          <select id="sortSelect" title="排序方式">
            <option value="name">文件名序</option>
            <option value="dur_asc">时长 短→长</option>
            <option value="dur_desc">时长 长→短</option>
            <option value="size_desc">体积 大→小</option>
          </select>
        </div>
        <div class="row">
          <select id="durFilter" style="flex:1;">
            <option value="all">全部时长</option>
            <option value="lt06">极短 (&lt; 0.6s)</option>
            <option value="06_18">短促 (0.6 ~ 1.8s)</option>
            <option value="18_40">中等 (1.8 ~ 4.0s)</option>
            <option value="gt40">长音 (&gt; 4.0s)</option>
          </select>
          <select id="statusFilter" style="flex:1;">
            <option value="all">全部状态</option>
            <option value="unheard">仅未听</option>
            <option value="assigned">仅已归类</option>
            <option value="active">隐藏已跳过</option>
            <option value="skipped">仅已跳过</option>
          </select>
        </div>
        <div class="row" style="justify-content:space-between; font-size:11px; color:var(--muted);">
          <span id="listStats">加载中...</span>
          <button class="btn sm" id="btnJumpLast">跳回上次试听</button>
        </div>
      </div>
      <div class="list-scroll" id="trackList"></div>
      <div class="pager">
        <button class="btn sm" id="btnPrevPage">◀ 上一页</button>
        <span id="pageInfo" style="font-size:11px; color:var(--muted);">1 / 1</span>
        <button class="btn sm" id="btnNextPage">下一页 ▶</button>
      </div>
    </div>

    <!-- 中栏：播放器 + 全量游戏槽位一键归类 -->
    <div class="col">
      <div class="player-card">
        <div class="player-title">
          <div class="player-fname" id="curName">← 点击左侧任意音效开始试听</div>
          <div class="row">
            <span class="pill" id="curMeta">--</span>
            <button class="btn sm" id="btnReplay">↻ 重播 (R)</button>
            <button class="btn sm" id="btnLoop">🔁 循环 (L)</button>
            <button class="btn sm danger" id="btnSkip">✕ 跳过并下一条 (X)</button>
          </div>
        </div>
        <audio id="audioPlayer" class="audio-bar" controls preload="auto"></audio>
        <div class="row">
          <span style="color:var(--muted); font-size:12px;">归类备注：</span>
          <input type="text" id="noteInput" placeholder="可选，如：清脆左轮枪声 / 重斧劈砍（留空自动用槽位名）" style="flex:1;" />
          <button class="btn sm" id="btnPrevTrack">↑ 上一条</button>
          <button class="btn sm active" id="btnNextTrack">↓ 下一条</button>
        </div>
        <div class="shortcuts">
          <span><kbd>Space</kbd> 播放/暂停</span>
          <span><kbd>R</kbd> 重播</span>
          <span><kbd>↓</kbd>/<kbd>J</kbd> 下一条</span>
          <span><kbd>↑</kbd>/<kbd>K</kbd> 上一条</span>
          <span><kbd>X</kbd> 跳过并下一条</span>
          <span><kbd>L</kbd> 循环</span>
          <span>点击下方槽位即可加入/取消；右键槽位可在右侧预览该槽位</span>
        </div>
      </div>

      <div class="slot-wall" id="slotWall"></div>
    </div>

    <!-- 右栏：当前槽位已选音效列表与管理 -->
    <div class="col">
      <div class="col-head">
        <div class="row" style="justify-content:space-between;">
          <strong style="font-size:13px;">📂 槽位内容管理</strong>
          <button class="btn sm" id="btnNewSlot">+ 新建自定义槽位</button>
        </div>
        <select id="inspectSlotSelect" style="width:100%;"></select>
        <div class="row" style="justify-content:space-between;">
          <span id="inspectCount" style="font-size:11px; color:var(--muted);">0 条</span>
          <div class="row">
            <button class="btn sm danger" id="btnClearSlot">清空当前槽位</button>
          </div>
        </div>
      </div>
      <div class="list-scroll" id="inspectorList"></div>
      <div class="pager" style="font-size:11px; color:var(--muted);">
        <span>改动实时暂存本地，点右上角「应用到项目」正式写入</span>
      </div>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
const PAGE_SIZE = 120;
let BOOT = null;
let STATE = null;
let TRACKS = [];
let FILTERED = [];
let CURRENT_SOURCE = 'sfx';
let CURRENT_KEY = '';
let INSPECT_SLOT = 'gun_handgun';
let PAGE = 1;
let LOOP_MODE = false;
let COLLAPSED_GROUPS = new Set(['UI 与助手', '掷骰判定', '受击与危机', '自由动作 · 唤声泥颅']);

const $ = (id) => document.getElementById(id);
const audio = $('audioPlayer');

function showToast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.style.display = 'none'; }, ms);
}

async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function getSlotLabelMap() {
  const map = {};
  for (const g of BOOT.slotGroups) {
    for (const s of g.slots) map[s.id] = s.label;
  }
  for (const [k, v] of Object.entries(STATE.customSlotLabels || {})) {
    map[k] = v;
  }
  return map;
}

function getAllSlotsFlat() {
  const list = [];
  const seen = new Set();
  for (const g of BOOT.slotGroups) {
    for (const s of g.slots) {
      seen.add(s.id);
      list.push({ ...s, group: g.group });
    }
  }
  for (const sid of Object.keys(STATE.slots || {})) {
    if (!seen.has(sid)) {
      list.push({ id: sid, label: (STATE.customSlotLabels || {})[sid] || sid, group: '自定义槽位' });
    }
  }
  return list;
}

function getAssignedSlotsForKey(key) {
  const res = [];
  for (const [sid, items] of Object.entries(STATE.slots || {})) {
    if ((items || []).some((it) => it.key === key || it.originKey === key)) {
      res.push(sid);
    }
  }
  return res;
}

let saveTimer = null;
function scheduleSaveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await api('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(STATE),
      });
    } catch (e) {
      showToast('保存进度失败：' + e.message, 4000);
    }
  }, 200);
}

function renderSourceTabs() {
  const wrap = $('sourceTabs');
  wrap.innerHTML = '';
  for (const [key, info] of Object.entries(BOOT.sources)) {
    const btn = document.createElement('button');
    btn.className = 'btn sm' + (CURRENT_SOURCE === key ? ' active' : '');
    btn.textContent = `${info.label} (${info.count})`;
    btn.onclick = () => switchSource(key);
    wrap.appendChild(btn);
  }
}

async function switchSource(srcKey) {
  CURRENT_SOURCE = srcKey;
  STATE.lastSource = srcKey;
  PAGE = 1;
  renderSourceTabs();
  $('listStats').textContent = '索引音频中...';
  const data = await api('/api/list?source=' + encodeURIComponent(srcKey));
  TRACKS = data.items || [];
  applyFilters();
  scheduleSaveState();
}

function applyFilters() {
  const q = $('searchInput').value.trim().toLowerCase();
  const durF = $('durFilter').value;
  const stF = $('statusFilter').value;
  const sortBy = $('sortSelect').value;
  const skippedSet = new Set(STATE.skipped || []);
  const listenedSet = new Set(STATE.listened || []);

  FILTERED = TRACKS.filter((t) => {
    if (q) {
      const note = (STATE.notes?.[t.key] || '').toLowerCase();
      if (!t.rel.toLowerCase().includes(q) && !note.includes(q)) return false;
    }
    if (durF === 'lt06' && !(t.dur > 0 && t.dur < 0.6)) return false;
    if (durF === '06_18' && !(t.dur >= 0.6 && t.dur <= 1.8)) return false;
    if (durF === '18_40' && !(t.dur > 1.8 && t.dur <= 4.0)) return false;
    if (durF === 'gt40' && !(t.dur > 4.0)) return false;

    const assigned = getAssignedSlotsForKey(t.key).length > 0;
    const isSkip = skippedSet.has(t.key);
    const isHeard = listenedSet.has(t.key) || assigned || isSkip;
    if (stF === 'unheard' && isHeard) return false;
    if (stF === 'assigned' && !assigned) return false;
    if (stF === 'active' && isSkip) return false;
    if (stF === 'skipped' && !isSkip) return false;
    return true;
  });

  if (sortBy === 'dur_asc') FILTERED.sort((a, b) => a.dur - b.dur);
  else if (sortBy === 'dur_desc') FILTERED.sort((a, b) => b.dur - a.dur);
  else if (sortBy === 'size_desc') FILTERED.sort((a, b) => b.size - a.size);

  const totalPages = Math.max(1, Math.ceil(FILTERED.length / PAGE_SIZE));
  if (PAGE > totalPages) PAGE = totalPages;
  renderTrackList();
}

function renderTrackList() {
  const wrap = $('trackList');
  wrap.innerHTML = '';
  const totalPages = Math.max(1, Math.ceil(FILTERED.length / PAGE_SIZE));
  const start = (PAGE - 1) * PAGE_SIZE;
  const slice = FILTERED.slice(start, start + PAGE_SIZE);
  const skippedSet = new Set(STATE.skipped || []);
  const listenedSet = new Set(STATE.listened || []);
  const labelMap = getSlotLabelMap();

  $('listStats').textContent = `筛选 ${FILTERED.length} / 总 ${TRACKS.length} 条 · 已跳过 ${skippedSet.size}`;
  $('pageInfo').textContent = `第 ${PAGE} / ${totalPages} 页`;
  $('btnPrevPage').disabled = PAGE <= 1;
  $('btnNextPage').disabled = PAGE >= totalPages;

  const frag = document.createDocumentFragment();
  slice.forEach((t, i) => {
    const div = document.createElement('div');
    const isSel = t.key === CURRENT_KEY;
    const isSkip = skippedSet.has(t.key);
    const assignedSlots = getAssignedSlotsForKey(t.key);
    div.className = 'track-item' + (isSel ? ' selected' : '') + (isSkip ? ' skipped' : '');
    div.dataset.key = t.key;

    const tags = assignedSlots
      .map((sid) => `<span class="pill green">${labelMap[sid] || sid}</span>`)
      .join('');
    const heardBadge = !assignedSlots.length && !isSkip && listenedSet.has(t.key)
      ? '<span class="pill gray">已听</span>'
      : isSkip
      ? '<span class="pill amber">跳过</span>'
      : '';

    div.innerHTML = `
      <div class="track-idx">#${start + i + 1}</div>
      <div class="track-info">
        <div class="track-name" title="${t.rel}">${t.rel}</div>
        <div class="track-sub">
          <span>${t.dur ? t.dur.toFixed(2) + 's' : '--'}</span>
          <span>${Math.max(1, Math.round(t.size / 1024))} KB</span>
          ${heardBadge}${tags}
        </div>
      </div>
    `;
    div.onclick = () => selectTrack(t, true);
    frag.appendChild(div);
  });
  wrap.appendChild(frag);
}

function playAudioUrl(key) {
  audio.src = '/audio?key=' + encodeURIComponent(key);
  audio.loop = LOOP_MODE;
  audio.volume = Number($('volSlider').value);
  audio.currentTime = 0;
  audio.play().catch(() => {});
}

function selectTrack(track, autoPlay = true) {
  CURRENT_KEY = track.key;
  STATE.lastKey = track.key;
  if (!STATE.listened.includes(track.key)) {
    STATE.listened.push(track.key);
  }
  $('curName').textContent = track.rel;
  $('curMeta').textContent = `${track.dur ? track.dur.toFixed(2) + 's' : '--'} · ${Math.max(1, Math.round(track.size / 1024))} KB`;
  $('noteInput').value = (STATE.notes || {})[track.key] || '';
  if (autoPlay && $('chkAutoPlay').checked) {
    playAudioUrl(track.key);
  } else {
    audio.src = '/audio?key=' + encodeURIComponent(track.key);
  }
  renderTrackList();
  renderSlotWall();
  scheduleSaveState();

  const el = $('trackList').querySelector(`[data-key="${CSS.escape(track.key)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function stepTrack(delta) {
  if (!FILTERED.length) return;
  let idx = FILTERED.findIndex((t) => t.key === CURRENT_KEY);
  if (idx < 0) idx = 0;
  else idx = Math.max(0, Math.min(FILTERED.length - 1, idx + delta));
  const nextPage = Math.floor(idx / PAGE_SIZE) + 1;
  if (nextPage !== PAGE) PAGE = nextPage;
  selectTrack(FILTERED[idx], true);
}

function skipCurrentAndNext() {
  if (!CURRENT_KEY) return;
  if (!STATE.skipped.includes(CURRENT_KEY)) STATE.skipped.push(CURRENT_KEY);
  const idx = FILTERED.findIndex((t) => t.key === CURRENT_KEY);
  scheduleSaveState();
  if ($('statusFilter').value === 'active' || $('statusFilter').value === 'unheard') {
    applyFilters();
    const target = FILTERED[Math.min(idx, FILTERED.length - 1)];
    if (target) selectTrack(target, true);
  } else {
    stepTrack(1);
  }
}

function toggleAssignToSlot(slotId) {
  if (!CURRENT_KEY) {
    showToast('请先在左侧点击选择一条音效');
    return;
  }
  const list = STATE.slots[slotId] || [];
  const existIdx = list.findIndex((it) => it.key === CURRENT_KEY || it.originKey === CURRENT_KEY);
  const labelMap = getSlotLabelMap();

  if (existIdx >= 0) {
    list.splice(existIdx, 1);
    STATE.slots[slotId] = list;
    showToast(`已从【${labelMap[slotId] || slotId}】移除`);
  } else {
    const note = $('noteInput').value.trim();
    const track = TRACKS.find((t) => t.key === CURRENT_KEY);
    const defaultLabel = note || `${labelMap[slotId] || slotId} #${list.length + 1}`;
    if (note) {
      STATE.notes = STATE.notes || {};
      STATE.notes[CURRENT_KEY] = note;
    }
    // 如果之前标过跳过，自动取消跳过
    STATE.skipped = (STATE.skipped || []).filter((k) => k !== CURRENT_KEY);
    list.push({
      key: CURRENT_KEY,
      label: defaultLabel,
      originKey: CURRENT_KEY,
      sourceName: track ? track.name : CURRENT_KEY,
    });
    STATE.slots[slotId] = list;
    INSPECT_SLOT = slotId;
    showToast(`✓ 已加入【${labelMap[slotId] || slotId}】(${list.length}条)`);
    if ($('chkAutoNext').checked) {
      setTimeout(() => stepTrack(1), 80);
    }
  }

  renderSlotWall();
  renderInspector();
  renderTrackList();
  scheduleSaveState();
}

function renderSlotWall() {
  const wall = $('slotWall');
  wall.innerHTML = '';
  const assignedSet = new Set(CURRENT_KEY ? getAssignedSlotsForKey(CURRENT_KEY) : []);

  const groups = [...BOOT.slotGroups];
  const builtinIds = new Set(groups.flatMap((g) => g.slots.map((s) => s.id)));
  const customSlots = Object.keys(STATE.slots || {})
    .filter((sid) => !builtinIds.has(sid))
    .map((sid) => ({ id: sid, label: (STATE.customSlotLabels || {})[sid] || sid }));
  if (customSlots.length > 0) {
    groups.push({ group: '自定义槽位', protected: false, slots: customSlots });
  }

  for (const g of groups) {
    const box = document.createElement('div');
    box.className = 'group-box';
    const isCollapsed = COLLAPSED_GROUPS.has(g.group);
    const groupTotal = g.slots.reduce((acc, s) => acc + (STATE.slots[s.id]?.length || 0), 0);

    const head = document.createElement('div');
    head.className = 'group-head';
    head.innerHTML = `
      <span>${isCollapsed ? '▶' : '▼'} ${g.group}${g.protected ? ' <span class="pill gray">已保留组</span>' : ''}</span>
      <span style="font-size:11px; color:var(--muted);">共 ${groupTotal} 条</span>
    `;
    head.onclick = () => {
      if (COLLAPSED_GROUPS.has(g.group)) COLLAPSED_GROUPS.delete(g.group);
      else COLLAPSED_GROUPS.add(g.group);
      renderSlotWall();
    };
    box.appendChild(head);

    if (!isCollapsed) {
      const grid = document.createElement('div');
      grid.className = 'slot-grid';
      for (const s of g.slots) {
        const cnt = (STATE.slots[s.id] || []).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'slot-btn' +
          (assignedSet.has(s.id) ? ' assigned' : '') +
          (INSPECT_SLOT === s.id ? ' inspecting' : '');
        btn.innerHTML = `
          <div class="slot-btn-top">
            <span>${s.label}</span>
            <span class="slot-count ${cnt === 0 ? 'zero' : ''}">${cnt}</span>
          </div>
          <div class="slot-btn-sub">${s.id}</div>
        `;
        btn.onclick = () => toggleAssignToSlot(s.id);
        btn.oncontextmenu = (ev) => {
          ev.preventDefault();
          INSPECT_SLOT = s.id;
          renderSlotWall();
          renderInspector();
        };
        grid.appendChild(btn);
      }
      box.appendChild(grid);
    }
    wall.appendChild(box);
  }
}

function renderInspector() {
  const sel = $('inspectSlotSelect');
  const allSlots = getAllSlotsFlat();
  sel.innerHTML = allSlots
    .map((s) => {
      const c = (STATE.slots[s.id] || []).length;
      return `<option value="${s.id}" ${s.id === INSPECT_SLOT ? 'selected' : ''}>[${s.group}] ${s.label} (${c}条)</option>`;
    })
    .join('');

  const items = STATE.slots[INSPECT_SLOT] || [];
  $('inspectCount').textContent = `当前槽位：${items.length} 条`;

  const list = $('inspectorList');
  list.innerHTML = '';
  if (items.length === 0) {
    list.innerHTML = '<div style="padding:18px; color:var(--muted); text-align:center;">该槽位暂无音频，请在左侧试听后点击中间对应槽位加入。</div>';
    return;
  }

  items.forEach((it, idx) => {
    const row = document.createElement('div');
    row.className = 'inspector-item';
    row.innerHTML = `
      <button class="btn sm" title="试听">▶</button>
      <div style="flex:1; min-width:0;">
        <input type="text" value="${(it.label || '').replace(/"/g, '&quot;')}" />
        <div class="inspector-sub" title="${it.key}">${it.key}</div>
      </div>
      <button class="btn sm danger" title="移出此槽位">✕</button>
    `;
    const [btnPlay, inp, btnDel] = [
      row.querySelectorAll('button')[0],
      row.querySelector('input'),
      row.querySelectorAll('button')[1],
    ];
    btnPlay.onclick = () => playAudioUrl(it.key);
    inp.onchange = () => {
      items[idx].label = inp.value.trim() || items[idx].label;
      scheduleSaveState();
    };
    btnDel.onclick = () => {
      items.splice(idx, 1);
      STATE.slots[INSPECT_SLOT] = items;
      renderInspector();
      renderSlotWall();
      renderTrackList();
      scheduleSaveState();
    };
    list.appendChild(row);
  });
}

$('searchInput').oninput = () => { PAGE = 1; applyFilters(); };
$('durFilter').onchange = () => { PAGE = 1; applyFilters(); };
$('statusFilter').onchange = () => { PAGE = 1; applyFilters(); };
$('sortSelect').onchange = () => { PAGE = 1; applyFilters(); };
$('btnPrevPage').onclick = () => { if (PAGE > 1) { PAGE -= 1; renderTrackList(); } };
$('btnNextPage').onclick = () => { PAGE += 1; renderTrackList(); };
$('btnPrevTrack').onclick = () => stepTrack(-1);
$('btnNextTrack').onclick = () => stepTrack(1);
$('btnReplay').onclick = () => { if (CURRENT_KEY) playAudioUrl(CURRENT_KEY); };
$('btnLoop').onclick = () => {
  LOOP_MODE = !LOOP_MODE;
  audio.loop = LOOP_MODE;
  $('btnLoop').className = 'btn sm' + (LOOP_MODE ? ' active' : '');
};
$('btnSkip').onclick = () => skipCurrentAndNext();
$('volSlider').oninput = () => { audio.volume = Number($('volSlider').value); };
$('noteInput').onchange = () => {
  if (!CURRENT_KEY) return;
  STATE.notes = STATE.notes || {};
  STATE.notes[CURRENT_KEY] = $('noteInput').value.trim();
  scheduleSaveState();
};
$('inspectSlotSelect').onchange = () => {
  INSPECT_SLOT = $('inspectSlotSelect').value;
  renderInspector();
  renderSlotWall();
};
$('btnClearSlot').onclick = () => {
  const labelMap = getSlotLabelMap();
  if (!confirm(`确定清空【${labelMap[INSPECT_SLOT] || INSPECT_SLOT}】内的全部音频吗？`)) return;
  STATE.slots[INSPECT_SLOT] = [];
  renderInspector();
  renderSlotWall();
  renderTrackList();
  scheduleSaveState();
  showToast('已清空当前槽位');
};
$('btnClearCombat').onclick = () => {
  if (!confirm('将清空除「UI与助手 / 掷骰判定 / 受击与危机 / 唤声泥颅」外的全部战斗与交互槽位，方便你完全从零自选。确定吗？')) return;
  for (const g of BOOT.slotGroups) {
    if (g.protected) continue;
    for (const s of g.slots) {
      STATE.slots[s.id] = [];
    }
  }
  renderSlotWall();
  renderInspector();
  renderTrackList();
  scheduleSaveState();
  showToast('已清空所有非保留战斗槽位，可以开始自由挑音了！', 3500);
};
$('btnNewSlot').onclick = () => {
  const label = prompt('输入新自定义槽位的中文名称（如：深潜者低吼 / 钟声预警）：');
  if (!label || !label.trim()) return;
  const sid = 'user_' + Date.now().toString(36);
  STATE.slots[sid] = [];
  STATE.customSlotLabels = STATE.customSlotLabels || {};
  STATE.customSlotLabels[sid] = label.trim();
  INSPECT_SLOT = sid;
  renderSlotWall();
  renderInspector();
  scheduleSaveState();
  showToast(`已新建自定义槽位【${label.trim()}】`);
};
$('btnJumpLast').onclick = () => {
  if (!STATE.lastKey) return showToast('还没有上次试听记录');
  const idx = FILTERED.findIndex((t) => t.key === STATE.lastKey);
  if (idx < 0) return showToast('上次试听项不在当前筛选结果内（可切回「全部」）');
  PAGE = Math.floor(idx / PAGE_SIZE) + 1;
  selectTrack(FILTERED[idx], false);
};
$('btnApply').onclick = async () => {
  const btn = $('btnApply');
  btn.disabled = true;
  btn.textContent = '⏳ 正在写入项目...';
  try {
    const res = await api('/api/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(STATE),
    });
    STATE = res.state;
    const warn = res.emptySlots.length ? `（注意：有 ${res.emptySlots.length} 个空槽位）` : '';
    showToast(`✅ 已同步到 public/sfx_pack/：新入库 ${res.copied} 条，清理 ${res.removed} 条，共 ${res.uniqueFiles} 文件 (${res.totalMb} MB)${warn}`, 5000);
    renderSlotWall();
    renderInspector();
    renderTrackList();
  } catch (e) {
    showToast('❌ 应用失败：' + e.message, 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 应用到项目 public/sfx_pack/';
  }
};

document.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  } else if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    if (CURRENT_KEY) playAudioUrl(CURRENT_KEY);
  } else if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
    e.preventDefault();
    stepTrack(1);
  } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
    e.preventDefault();
    stepTrack(-1);
  } else if (e.key === 'x' || e.key === 'X') {
    e.preventDefault();
    skipCurrentAndNext();
  } else if (e.key === 'l' || e.key === 'L') {
    e.preventDefault();
    $('btnLoop').click();
  }
});

(async function init() {
  BOOT = await api('/api/boot');
  STATE = BOOT.state;
  CURRENT_SOURCE = STATE.lastSource || 'sfx';
  renderSourceTabs();
  renderSlotWall();
  renderInspector();
  await switchSource(CURRENT_SOURCE);
})();
</script>
</body>
</html>
"""


class PickerHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, obj: Any, status: int = 200) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> Any:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(body.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path == "/" or path == "/index.html":
            raw = HTML_PAGE.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if path == "/api/boot":
            with LOCK:
                state = load_state()
                sources = {}
                for k, (label, root) in SOURCE_DIRS.items():
                    cnt = (
                        sum(1 for p in root.rglob("*") if p.is_file() and p.suffix.lower() in AUDIO_EXTS)
                        if root.exists()
                        else 0
                    )
                    sources[k] = {"label": label, "count": cnt}
            self._send_json({"slotGroups": SLOT_GROUPS, "sources": sources, "state": state})
            return

        if path == "/api/list":
            src = (qs.get("source") or ["sfx"])[0]
            with LOCK:
                items = build_or_load_index(src)
            self._send_json({"source": src, "items": items})
            return

        if path == "/audio":
            akey = (qs.get("key") or [""])[0]
            fp = resolve_audio_key(akey)
            if not fp:
                self.send_error(HTTPStatus.NOT_FOUND, "Audio not found")
                return
            data = fp.read_bytes()
            mime = mimetypes.guess_type(fp.name)[0] or "audio/ogg"
            if fp.suffix.lower() == ".ogg":
                mime = "audio/ogg"
            elif fp.suffix.lower() == ".mp3":
                mime = "audio/mpeg"
            elif fp.suffix.lower() == ".wav":
                mime = "audio/wav"

            # 支持 Range 请求以便浏览器进度条拖动
            range_hdr = self.headers.get("Range")
            total = len(data)
            if range_hdr and range_hdr.startswith("bytes="):
                m = re.match(r"bytes=(\d*)-(\d*)", range_hdr)
                if m:
                    start = int(m.group(1)) if m.group(1) else 0
                    end = int(m.group(2)) if m.group(2) else total - 1
                    start = max(0, min(start, total - 1))
                    end = max(start, min(end, total - 1))
                    chunk = data[start : end + 1]
                    self.send_response(HTTPStatus.PARTIAL_CONTENT)
                    self.send_header("Content-Type", mime)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                    self.send_header("Content-Length", str(len(chunk)))
                    self.end_headers()
                    self.wfile.write(chunk)
                    return

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(total))
            self.end_headers()
            self.wfile.write(data)
            return

        self.send_error(HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/state":
            try:
                body = self._read_json()
                with LOCK:
                    save_state(body)
                self._send_json({"ok": True, "ts": int(time.time())})
            except Exception as e:
                self._send_json({"error": str(e)}, status=400)
            return

        if parsed.path == "/api/apply":
            try:
                body = self._read_json()
                with LOCK:
                    save_state(body)
                    res = apply_state_to_project(body)
                    res["state"] = load_state()
                self._send_json(res)
            except Exception as e:
                self._send_json({"error": str(e)}, status=500)
            return

        self.send_error(HTTPStatus.NOT_FOUND)


def main() -> None:
    parser = argparse.ArgumentParser(description="Local SFX Picker & Workbench")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    # 预热 sound/音效 索引（仅读文件头，约 0.5 秒）
    print(f"[sfx-picker] Indexing {SOUND_ROOT / '音效'} ...", flush=True)
    t0 = time.time()
    items = build_or_load_index("sfx")
    print(
        f"[sfx-picker] Ready: {len(items)} sfx indexed in {time.time() - t0:.2f}s. "
        f"Open http://{args.host}:{args.port}",
        flush=True,
    )
    server = ThreadingHTTPServer((args.host, args.port), PickerHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
