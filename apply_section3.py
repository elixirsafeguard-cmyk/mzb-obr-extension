import os
import sys

if not os.path.exists("package.json"):
    print("错误：请先 cd 到 D:\\信噪比\\token\\mzb-obr-extension 目录再运行！")
    sys.exit(1)

# ============================================================================
# 1. 更新 src/components/CharacterRoster.tsx（档案库 JSON 导出 + 合并/覆盖导入）
# ============================================================================
p_roster = "src/components/CharacterRoster.tsx"
s_roster = open(p_roster, encoding="utf-8").read().replace("\r\n", "\n")

if "useRef" not in s_roster:
    s_roster = s_roster.replace(
        "import { useMemo, useState } from 'react';",
        "import { useMemo, useRef, useState } from 'react';",
        1,
    )

roster_json_helpers = """interface PendingRosterImport {
  fileName: string;
  characters: Record<string, CharacterProfile>;
  count: number;
  pcCount: number;
  animalCount: number;
  npcCount: number;
}

function normalizeImportedProfile(raw: unknown): CharacterProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return null;

  const rawKind = obj.kind;
  const kind: EntityKind =
    rawKind === 'pc' || rawKind === 'animal' || rawKind === 'npc' ? rawKind : 'npc';
  const base = createBlankProfile(kind);

  const rawSize = Number(obj.sizeGrids);
  const sizeGrids: 0.5 | 1 | 2 | 3 =
    rawSize === 0.5 || rawSize === 1 || rawSize === 2 || rawSize === 3 ? rawSize : 1;

  const rawVision = obj.vision;
  const vision: CharacterProfile['vision'] =
    rawVision === 'normal' || rawVision === 'low_light' || rawVision === 'darkvision'
      ? rawVision
      : 'normal';

  const rawDamocles = obj.damocles;
  const damocles: CharacterProfile['damocles'] =
    rawDamocles === 'inactive' ||
    rawDamocles === 'armed' ||
    rawDamocles === 'activated' ||
    rawDamocles === 'fallen'
      ? rawDamocles
      : 'inactive';

  const rawStats =
    obj.stats && typeof obj.stats === 'object'
      ? (obj.stats as Record<string, unknown>)
      : {};
  const numStat = (key: keyof CharacterProfile['stats'], fallback: number): number => {
    const v = Number(rawStats[key]);
    return Number.isFinite(v) ? v : fallback;
  };

  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `${kind === 'pc' ? 'pc' : kind === 'animal' ? 'pet' : 'npc'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const profile: CharacterProfile = {
    ...base,
    id,
    name,
    kind,
    sizeGrids,
    vision,
    damocles,
    stats: {
      str: numStat('str', base.stats.str),
      con: numStat('con', base.stats.con),
      siz: numStat('siz', base.stats.siz),
      dex: numStat('dex', base.stats.dex),
      app: numStat('app', base.stats.app),
      int: numStat('int', base.stats.int),
      pow: numStat('pow', base.stats.pow),
      edu: numStat('edu', base.stats.edu),
      mov: numStat('mov', base.stats.mov),
      maxHp: Math.max(1, numStat('maxHp', base.stats.maxHp)),
      san: Math.max(0, numStat('san', base.stats.san)),
      luck: Math.max(0, numStat('luck', base.stats.luck)),
      armor: Math.max(0, numStat('armor', base.stats.armor)),
      db: typeof rawStats.db === 'string' ? rawStats.db : base.stats.db,
    },
    skills:
      obj.skills && typeof obj.skills === 'object' && !Array.isArray(obj.skills)
        ? (obj.skills as CharacterProfile['skills'])
        : base.skills,
    weapons: Array.isArray(obj.weapons) ? (obj.weapons as WeaponProfile[]) : [],
    feats: Array.isArray(obj.feats) ? (obj.feats as FeatId[]) : [],
    bonds: Array.isArray(obj.bonds) ? (obj.bonds as CharacterProfile['bonds']) : [],
    featPoints:
      typeof obj.featPoints === 'number' && Number.isFinite(obj.featPoints)
        ? Math.max(0, Math.floor(obj.featPoints))
        : 0,
  };

  if (typeof obj.ownerCharId === 'string' && obj.ownerCharId) {
    profile.ownerCharId = obj.ownerCharId;
  }
  if (typeof obj.solidifiedAnomaly === 'string' && obj.solidifiedAnomaly) {
    profile.solidifiedAnomaly = obj.solidifiedAnomaly as AnomalyId;
  }
  if (typeof obj.skinKey === 'string' && obj.skinKey) {
    profile.skinKey = obj.skinKey;
  }
  if (typeof obj.quickReloadWeaponId === 'string' && obj.quickReloadWeaponId) {
    profile.quickReloadWeaponId = obj.quickReloadWeaponId;
  }
  if (typeof obj.expertSkill === 'string' && obj.expertSkill) {
    profile.expertSkill = obj.expertSkill as SkillKey;
  }
  if (typeof obj.immuneToDamage === 'boolean') {
    profile.immuneToDamage = obj.immuneToDamage;
  }

  return profile;
}

function parseImportedRosterJson(raw: unknown): Record<string, CharacterProfile> {
  const result: Record<string, CharacterProfile> = {};
  if (!raw || typeof raw !== 'object') return result;

  let candidates: unknown[] = [];
  if (Array.isArray(raw)) {
    candidates = raw;
  } else {
    const obj = raw as Record<string, unknown>;
    if (obj.characters && typeof obj.characters === 'object' && !Array.isArray(obj.characters)) {
      candidates = Object.values(obj.characters as Record<string, unknown>);
    } else if (typeof obj.name === 'string' && obj.stats && typeof obj.stats === 'object') {
      candidates = [obj];
    } else {
      candidates = Object.values(obj);
    }
  }

  for (const item of candidates) {
    const prof = normalizeImportedProfile(item);
    if (prof) {
      result[prof.id] = prof;
    }
  }
  return result;
}

function formatFileStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

"""

if "interface PendingRosterImport" not in s_roster:
    anchor_comp = "export function CharacterRoster("
    assert anchor_comp in s_roster, "未找到 CharacterRoster 组件定义"
    s_roster = s_roster.replace(anchor_comp, roster_json_helpers + anchor_comp, 1)

if "const [pendingImport, setPendingImport]" not in s_roster:
    anchor_busy = "  const [busy, setBusy] = useState(false);"
    assert anchor_busy in s_roster, "未找到 CharacterRoster busy state"
    s_roster = s_roster.replace(
        anchor_busy,
        """  const [busy, setBusy] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingRosterImport | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);""",
        1,
    )

roster_json_handlers = """  const handleExportRosterJson = () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      characters: roster.characters,
    };
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mzb-roster-${formatFileStamp()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    if (OBR.isAvailable) {
      void OBR.notification.show(`已导出 ${allList.length} 份角色档案 JSON`, 'INFO');
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const chars = parseImportedRosterJson(parsed);
      const list = Object.values(chars);
      if (list.length === 0) {
        await OBR.notification.show('未在 JSON 中解析到有效的角色档案', 'WARNING');
        return;
      }
      setPendingImport({
        fileName: file.name,
        characters: chars,
        count: list.length,
        pcCount: list.filter((c) => c.kind === 'pc').length,
        animalCount: list.filter((c) => c.kind === 'animal').length,
        npcCount: list.filter((c) => c.kind === 'npc').length,
      });
    } catch {
      await OBR.notification.show('JSON 文件读取或语法解析失败，请确认文件格式正确', 'WARNING');
    }
  };

  const handleCommitImport = async (mode: 'merge' | 'replace') => {
    if (!pendingImport || !isGm) return;
    const nextCharacters =
      mode === 'replace'
        ? { ...pendingImport.characters }
        : { ...roster.characters, ...pendingImport.characters };
    const nextRoster: RoomRosterMetadata = {
      ...roster,
      characters: nextCharacters,
    };
    const byteSize = new Blob([JSON.stringify(nextRoster)]).size;
    if (byteSize > 16000) {
      await OBR.notification.show(
        `导入后档案库体积约 ${byteSize}B，超出枭熊 16KB 元数据上限，请精简后再试`,
        'WARNING'
      );
      return;
    }

    setBusy(true);
    try {
      await writeRoomRoster(nextRoster);
      const modeLabel = mode === 'replace' ? '覆盖导入' : '合并导入';
      await broadcastLog(
        'system',
        `档案库${modeLabel}完成`,
        `从 ${pendingImport.fileName} 导入 ${pendingImport.count} 份档案，当前共 ${Object.keys(nextCharacters).length} 份（${byteSize}B）`
      );
      setPendingImport(null);
    } finally {
      setBusy(false);
    }
  };

"""

if "const handleExportRosterJson =" not in s_roster:
    anchor_bind = "  const handleBindSelected = async (profile: CharacterProfile) => {"
    assert anchor_bind in s_roster, "未找到 handleBindSelected 锚点"
    s_roster = s_roster.replace(anchor_bind, roster_json_handlers + anchor_bind, 1)

roster_json_ui_anchor = """            <button type="button" className="btn-xs" onClick={() => setEditing(createBlankProfile('npc'))}>
              + 敌方NPC
            </button>
          </div>
        </section>"""

roster_json_ui_new = """            <button type="button" className="btn-xs" onClick={() => setEditing(createBlankProfile('npc'))}>
              + 敌方NPC
            </button>
          </div>
          <div className="pill-row" style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn-xs"
              disabled={busy || allList.length === 0}
              onClick={handleExportRosterJson}
            >
              导出档案 JSON ({allList.length})
            </button>
            <button
              type="button"
              className="btn-xs"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              导入档案 JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportFileChange(e)}
            />
          </div>
          {pendingImport && (
            <div className="roster-card" style={{ marginTop: 8 }}>
              <div className="roster-top">
                <strong>待导入：{pendingImport.fileName}</strong>
                <span className="muted">共 {pendingImport.count} 份</span>
              </div>
              <div className="roster-meta">
                调查员 {pendingImport.pcCount} · 动物 {pendingImport.animalCount} · 敌方NPC {pendingImport.npcCount}
              </div>
              <div className="pill-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn-xs accent"
                  disabled={busy}
                  onClick={() => void handleCommitImport('merge')}
                >
                  合并导入
                </button>
                <button
                  type="button"
                  className="btn-xs danger"
                  disabled={busy}
                  onClick={() => void handleCommitImport('replace')}
                >
                  覆盖当前档案
                </button>
                <button
                  type="button"
                  className="btn-xs"
                  disabled={busy}
                  onClick={() => setPendingImport(null)}
                >
                  取消
                </button>
              </div>
            </div>
          )}
        </section>"""

if "导出档案 JSON" not in s_roster:
    assert roster_json_ui_anchor in s_roster, "未找到 CharacterRoster GM 顶部卡片锚点"
    s_roster = s_roster.replace(roster_json_ui_anchor, roster_json_ui_new, 1)

open(p_roster, "w", encoding="utf-8", newline="\n").write(s_roster)
print(f"已更新: {p_roster}（档案库 JSON 导入/导出 + 16KB 体积校验）")

# ============================================================================
# 2. 更新 src/components/CombatLogPanel.tsx（一键复制 Markdown / 纯文本战报）
# ============================================================================
p_log = "src/components/CombatLogPanel.tsx"
s_log = open(p_log, encoding="utf-8").read().replace("\r\n", "\n")

if "@owlbear-rodeo/sdk" not in s_log:
    s_log = s_log.replace(
        "import { useEffect, useRef, useState } from 'react';",
        "import { useEffect, useRef, useState } from 'react';\nimport OBR from '@owlbear-rodeo/sdk';",
        1,
    )

log_export_helpers = """const KIND_MD_LABEL: Record<string, string> = {
  roll: '检定',
  damage: '伤害',
  stress: '压力',
  red_circle: '红圈',
  status: '状态',
  turn: '回合',
  system: '系统',
};

function formatCombatReport(logs: CombatLogEntry[], format: 'md' | 'txt'): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateHeader = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# 孟子的战斗轮 · 战报记录 (${dateHeader})`);
    lines.push(`> 共 ${logs.length} 条记录`);
    lines.push('');
  } else {
    lines.push(`=== 孟子的战斗轮 · 战报记录 (${dateHeader} · 共 ${logs.length} 条) ===`);
  }

  for (const item of logs) {
    const time = formatTime(getEntryTimeMs(item));
    const isPlayerChat = item.kind === 'system' && item.title.startsWith('💬 ');
    if (isPlayerChat) {
      const sender = item.title.slice(3);
      if (format === 'md') {
        lines.push(`- \`[${time}]\` **${sender}**：${item.detail}`);
      } else {
        lines.push(`[${time}] <${sender}> ${item.detail}`);
      }
      continue;
    }

    if (format === 'md' && item.title.includes('══')) {
      const cleanTitle = item.title.replace(/═/g, '').trim();
      lines.push('');
      lines.push(`### ${cleanTitle} (${time})`);
      if (item.detail) lines.push(`> ${item.detail}`);
      lines.push('');
      continue;
    }

    if (format === 'md') {
      const tag = KIND_MD_LABEL[item.kind] ?? '系统';
      lines.push(
        `- \`[${time}]\` **【${tag}】** ${item.title}${item.detail ? ` — ${item.detail}` : ''}`
      );
    } else {
      const nick = KIND_NICK[item.kind] ?? '<频道>';
      lines.push(
        `[${time}] ${nick} ${item.title}${item.detail ? ` | ${item.detail}` : ''}`
      );
    }
  }

  return lines.join('\n').trim() + '\n';
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 枭熊 iframe 下若权限受限，继续走 execCommand 降级
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadReportFile(text: string, format: 'md' | 'txt'): void {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mzb-combat-log-${stamp}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

"""

if "function formatCombatReport(" not in s_log:
    anchor_fn = "export function CombatLogPanel("
    assert anchor_fn in s_log, "未找到 CombatLogPanel 定义"
    s_log = s_log.replace(anchor_fn, log_export_helpers + anchor_fn, 1)

if "const [copyHint, setCopyHint]" not in s_log:
    anchor_sending = "  const [sending, setSending] = useState(false);"
    assert anchor_sending in s_log, "未找到 CombatLogPanel sending state"
    s_log = s_log.replace(
        anchor_sending,
        """  const [sending, setSending] = useState(false);
  const [copyHint, setCopyHint] = useState<'md' | 'txt' | null>(null);""",
        1,
    )

copy_handler = """  const handleCopyReport = async (format: 'md' | 'txt') => {
    if (logs.length === 0) return;
    const text = formatCombatReport(logs, format);
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setCopyHint(format);
      window.setTimeout(() => setCopyHint(null), 1800);
      if (OBR.isAvailable) {
        void OBR.notification.show(
          `已复制 ${logs.length} 条${format === 'md' ? ' Markdown ' : '纯文本'}战报到剪贴板`,
          'INFO'
        );
      }
    } else {
      downloadReportFile(text, format);
      if (OBR.isAvailable) {
        void OBR.notification.show(
          '当前环境限制剪贴板写入，已自动下载战报文件',
          'INFO'
        );
      }
    }
  };

"""

if "const handleCopyReport =" not in s_log:
    anchor_return = "  return (\n    <div className=\"y2k-chat-panel\">"
    assert anchor_return in s_log, "未找到 CombatLogPanel return 锚点"
    s_log = s_log.replace(anchor_return, copy_handler + anchor_return, 1)

old_chat_hdr = """      <div className="card-title-row" style={{ marginBottom: 4 }}>
        <span>聊天室</span>
        {isGm && (
          <button type="button" className="btn-xs" onClick={onClear}>
            清屏
          </button>
        )}
      </div>"""

new_chat_hdr = """      <div className="card-title-row" style={{ marginBottom: 4 }}>
        <span>聊天室</span>
        <div className="pill-row">
          <button
            type="button"
            className="btn-xs"
            disabled={logs.length === 0}
            title="一键复制 Markdown 格式战报"
            onClick={() => void handleCopyReport('md')}
          >
            {copyHint === 'md' ? '已复制✓' : '复制MD'}
          </button>
          <button
            type="button"
            className="btn-xs"
            disabled={logs.length === 0}
            title="一键复制纯文本格式战报"
            onClick={() => void handleCopyReport('txt')}
          >
            {copyHint === 'txt' ? '已复制✓' : '复制文本'}
          </button>
          {isGm && (
            <button type="button" className="btn-xs" onClick={onClear}>
              清屏
            </button>
          )}
        </div>
      </div>"""

if "handleCopyReport('md')" not in s_log:
    assert old_chat_hdr in s_log, "未找到 CombatLogPanel 标题栏锚点"
    s_log = s_log.replace(old_chat_hdr, new_chat_hdr, 1)

open(p_log, "w", encoding="utf-8", newline="\n").write(s_log)
print(f"已更新: {p_log}（战报一键复制 MD/纯文本 + iframe 降级兼容）")

print("\n板块 3 写入完成！请运行 npm run build 验证。")