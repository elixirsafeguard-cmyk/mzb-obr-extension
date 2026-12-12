import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
}));

import { FEAT_CATALOG } from '../src/rules/featCatalog';
import { SFX_SLOTS } from '../src/rules/sfxEngine';
import { getBottomHudMetrics, getClippyBaseMetrics } from '../src/rules/uiScale';

const SRC_ROOT = path.resolve(__dirname, '../src');
const SFX_PACK_ROOT = path.resolve(__dirname, '../public/sfx_pack');
const ICONS_ROOT = path.resolve(__dirname, '../public/icons');

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      out.push(full);
    }
  }
  return out;
}

function toRelSrc(filePath: string): string {
  return path.relative(SRC_ROOT, filePath).replace(/\\/g, '/');
}

describe('第 1 层静态架构红线门禁 (Architecture Guard)', () => {
  const allSrcFiles = collectSourceFiles(SRC_ROOT);
  const fileContents = new Map<string, string>(
    allSrcFiles.map((f) => [toRelSrc(f), fs.readFileSync(f, 'utf8')])
  );

  it('红线 1：FEAT_CATALOG 全部 62 项专长均须在业务代码中有精确 ID 引用（杜绝 0 引用孤儿专长）', () => {
    const nonCatalogFiles = [...fileContents.entries()].filter(
      ([rel]) => rel !== 'rules/featCatalog.ts' && rel !== 'types/rules.ts'
    );

    const orphanFeats: string[] = [];
    for (const feat of FEAT_CATALOG) {
      const escaped = feat.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`['"]${escaped}['"]`);
      const matched = nonCatalogFiles.some(([, content]) => pattern.test(content));
      if (!matched) {
        orphanFeats.push(feat.id);
      }
    }

    expect(orphanFeats).toEqual([]);
  });

  it('红线 2：所有直接调用 applyDamageToToken 的业务文件必须处理 damoclesShouldActivate', () => {
    const violations: string[] = [];
    for (const [rel, content] of fileContents.entries()) {
      if (rel === 'rules/statusRules.ts' || rel === 'obr/damagePipeline.ts') continue;
      if (!/\bapplyDamageToToken\s*\(/.test(content)) continue;

      const handlesDamocles =
        content.includes('damoclesShouldActivate') ||
        content.includes('activateDamoclesInRoster') ||
        content.includes('activateDamoclesIfNeeded');
      if (!handlesDamocles) {
        violations.push(rel);
      }
    }

    expect(violations).toEqual([]);
  });

  it('红线 3：所有 commitDamageToToken 调用均须显式传入 fromEnemyAttack 防止误判第六感与红刀', () => {
    const violations: string[] = [];
    for (const [rel, content] of fileContents.entries()) {
      if (rel === 'obr/damagePipeline.ts') continue;
      const callRegex = /commitDamageToToken\s*\(\s*\{([\s\S]*?)\}\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = callRegex.exec(content)) !== null) {
        const body = match[1];
        if (!/\bfromEnemyAttack\s*:/.test(body)) {
          const line = content.slice(0, match.index).split('\n').length;
          violations.push(`${rel}:${line}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('红线 4：急救与伤害副作用收口检查（BottomActionBar 必须使用 applyHealToToken 且自残不可在落盘前抢跑广播濒死）', () => {
    const bar = fileContents.get('views/BottomActionBar.tsx') ?? '';
    expect(bar).toContain('applyHealToToken(');

    // 确认自残分支内不再直接调用 sendBroadcast(PROMPT_DYING_CHECK)
    const selfHarmIdx = bar.indexOf("action.id === 'self_harm_free'");
    const gambleIdx = bar.indexOf("action.id === 'desperate_gamble_free'");
    expect(selfHarmIdx).toBeGreaterThan(-1);
    expect(gambleIdx).toBeGreaterThan(selfHarmIdx);
    const selfHarmSlice = bar.slice(selfHarmIdx, gambleIdx);
    expect(selfHarmSlice).not.toContain('PROMPT_DYING_CHECK');
  });

  it('红线 5：局部场景战斗统计与仇恨写入必须经由 patchSceneCombat 串行锁', () => {
    const aggro = fileContents.get('obr/aggroTracker.ts') ?? '';
    const stats = fileContents.get('obr/combatStatsTracker.ts') ?? '';
    expect(aggro).toContain('patchSceneCombat');
    expect(aggro).not.toMatch(/\bwriteSceneCombat\s*\(/);
    expect(stats).toContain('patchSceneCombat');
    expect(stats).not.toMatch(/\bwriteSceneCombat\s*\(/);
  });

  it('红线 6：禁止在核心模块用正则反向扫描日志关键词施加状态或扣血', () => {
    const damagePipeline = fileContents.get('obr/damagePipeline.ts') ?? '';
    const turnSettlement = fileContents.get('obr/turnSettlement.ts') ?? '';
    expect(damagePipeline).not.toContain('broadcastLog');
    expect(turnSettlement).not.toContain('logText.match');
  });

  it('红线 7：音频包 manifest.json 全部磁盘文件 0 缺失且全部内置槽位均有音频绑定', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(SFX_PACK_ROOT, 'manifest.json'), 'utf8')
    ) as { variants: Record<string, string[]> };

    const missingFiles: string[] = [];
    let total = 0;
    for (const [slot, files] of Object.entries(manifest.variants)) {
      for (const f of files) {
        total += 1;
        if (!fs.existsSync(path.join(SFX_PACK_ROOT, f))) {
          missingFiles.push(`${slot} -> ${f}`);
        }
      }
    }
    expect(total).toBeGreaterThan(200);
    expect(missingFiles).toEqual([]);
    for (const builtin of SFX_SLOTS) {
      expect(manifest.variants[builtin.id]?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('红线 8：程序化移动棋子坐标必须调用 markProgrammaticTokenMove 豁免 SceneGuard 弹回', () => {
    const bar = fileContents.get('views/BottomActionBar.tsx') ?? '';
    const moveTool = fileContents.get('obr/moveTool.ts') ?? '';
    expect(bar).toContain('markProgrammaticTokenMove(');
    expect(moveTool).toContain('markProgrammaticTokenMove(');
    const barCalls = (bar.match(/markProgrammaticTokenMove\(/g) ?? []).length;
    // 冲锋 + 抱起/拖行 + 放下队友 + 换位掩护(双棋子) 至少 5 处豁免调用
    expect(barCalls).toBeGreaterThanOrEqual(5);
  });

  it('红线 9：战后重置必须经由 clearRedCircleFromToken 同步清除 redCircleLocked 与每战限次标记', () => {
    const summaryModal = fileContents.get('components/PostCombatSummaryModal.tsx') ?? '';
    const tracker = fileContents.get('components/InitiativeTracker.tsx') ?? '';
    expect(summaryModal).toContain('clearRedCircleFromToken(');
    expect(summaryModal).toContain('usedSixthSense: false');
    expect(tracker).toContain('clearRedCircleFromToken(');
    expect(tracker).toContain('usedSixthSense: false');
  });

  it('红线 10：全桌伤害广播必须接入敌方血量迷雾（isEnemyHpRevealed + getWoundFogTier）防止剧透精确 HP', () => {
    for (const rel of [
      'obr/turnSettlement.ts',
      'components/DiceRollerPanel.tsx',
      'components/TerrainMacroPanel.tsx',
    ]) {
      const content = fileContents.get(rel) ?? '';
      expect(content, `${rel} 缺少 isEnemyHpRevealed`).toContain('isEnemyHpRevealed');
      expect(content, `${rel} 缺少 getWoundFogTier`).toContain('getWoundFogTier');
    }
  });

  it('红线 11：Owlbear 图标 SVG 不得包含实心满铺底板 rect，防止 mask-image 渲染成纯白方块', () => {
    const svgFiles = fs.readdirSync(ICONS_ROOT).filter((f) => f.endsWith('.svg'));
    expect(svgFiles.length).toBeGreaterThanOrEqual(3);
    for (const f of svgFiles) {
      const content = fs.readFileSync(path.join(ICONS_ROOT, f), 'utf8');
      expect(content, `${f} 包含实心背景矩形会导致 OBR mask-image 变实心白块`).not.toMatch(
        /<rect[^>]*fill=['"]#[0-9a-fA-F]{3,6}['"]/
      );
    }
  });

  it('红线 12：1280x850 桌面视口下底部动作栏与展开态/菜单态 Clippy 水平区域严格 0px 重叠', () => {
    const hud = getBottomHudMetrics(1280, 850);
    const clippyExpanded = getClippyBaseMetrics(1280, 850, 232, 492);
    const clippyMenu = getClippyBaseMetrics(1280, 850, 296, 492);
    const hudRight = hud.anchorPosition.left + hud.width / 2;
    expect(hudRight).toBeLessThan(clippyExpanded.anchorPosition.left - clippyExpanded.width);
    expect(hudRight).toBeLessThan(clippyMenu.anchorPosition.left - clippyMenu.width);
  });

  it('红线 13：开战持械/突袭/开局SC 必须走 writeTokensCombatBatch 合批写盘且禁止循环调用 syncTokenHud，防止大团撞 RateLimitHit', () => {
    for (const rel of [
      'components/CombatLoadoutModal.tsx',
      'components/OpeningScModal.tsx',
      'components/SurpriseCheckModal.tsx',
    ]) {
      const content = fileContents.get(rel) ?? '';
      expect(content, `${rel} 必须使用 writeTokensCombatBatch`).toContain('writeTokensCombatBatch(');
      expect(content, `${rel} 不得在开战循环中逐个调 syncTokenHud`).not.toContain('syncTokenHud(');
    }
  });

  it('红线 14：红圈外环无论皮肤包均必须渲染 MZB-RED-RING；先攻卡片 key 必须绑定视角(isGm)且含索引防止重复 Key 幽灵 DOM 穿透迷雾', () => {
    const hudRenderer = fileContents.get('obr/tokenHudRenderer.ts') ?? '';
    expect(hudRenderer).not.toContain('skinHasBuiltInRedRing');
    expect(hudRenderer).toContain("name('MZB-RED-RING')");

    const tracker = fileContents.get('components/InitiativeTracker.tsx') ?? '';
    expect(tracker).toContain("key={`${isGm ? 'gm' : 'pc'}_${entry.tokenId}_${entry.turnSlot ?? 1}_${idx}`}");
  });

  it('红线 15：全分辨率（半屏 640x700 / 1280x850 / 1920x1080 / 4K）下 Clippy 与底栏均严格落在可视视口内且接入枪反反击', () => {
    const viewports: Array<[number, number]> = [
      [640, 700],
      [800, 600],
      [1280, 850],
      [1920, 1080],
      [3840, 2160],
    ];
    for (const [vw, vh] of viewports) {
      const clipCompact = getClippyBaseMetrics(vw, vh, 152, 152);
      const clipExp = getClippyBaseMetrics(vw, vh, 232, 492);
      const hud = getBottomHudMetrics(vw, vh);

      expect(clipCompact.anchorPosition.left).toBeLessThanOrEqual(vw);
      expect(clipCompact.anchorPosition.left - clipCompact.width).toBeGreaterThanOrEqual(0);
      expect(clipCompact.anchorPosition.top).toBeLessThanOrEqual(vh);
      expect(clipCompact.anchorPosition.top - clipCompact.height).toBeGreaterThanOrEqual(0);

      expect(clipExp.anchorPosition.left).toBeLessThanOrEqual(vw);
      expect(clipExp.anchorPosition.left - clipExp.width).toBeGreaterThanOrEqual(0);
      expect(clipExp.anchorPosition.top).toBeLessThanOrEqual(vh);
      expect(clipExp.anchorPosition.top - clipExp.height).toBeGreaterThanOrEqual(0);

      expect(hud.anchorPosition.left - hud.width / 2).toBeGreaterThanOrEqual(0);
      expect(hud.anchorPosition.left + hud.width / 2).toBeLessThanOrEqual(vw);
      expect(hud.anchorPosition.top).toBeLessThanOrEqual(vh);
    }

    const bg = fileContents.get('obr/background.ts') ?? '';
    expect(bg).toContain('syncPopoversOnViewportChange');
    const opposed = fileContents.get('components/OpposedCombatModal.tsx') ?? '';
    expect(opposed).toContain('defenderGunParryWeapons');
    expect(opposed).toContain('枪反打断');
  });

  it('红线 16：借机拦截必须过滤 0 HP/失能死尸、动作栏跨回合清空残留横幅、极窄半屏 Clippy 上移避让底栏', () => {
    const opposed = fileContents.get('components/OpposedCombatModal.tsx') ?? '';
    expect(opposed).toContain('attackerIncapacitatedForAoO');
    const bar = fileContents.get('views/BottomActionBar.tsx') ?? '';
    expect(bar).toContain('setPendingChargeAfterBrace(null)');
    expect(bar).toContain('setPendingPostAoOAttack(null)');
    expect(bar).toContain('setPendingAoOTrigger(null)');
    const turnSettle = fileContents.get('obr/turnSettlement.ts') ?? '';
    expect(turnSettle).toContain('advanceTurnInFlight');
    const store = fileContents.get('store/useExtensionStore.ts') ?? '';
    expect(store).toContain('sceneReady: true');

    // 640x700 极窄半屏下紧凑 Clippy 底部应高于底部动作栏顶边（不遮挡结束回合/音效列）
    const hud640 = getBottomHudMetrics(640, 700);
    const clip640 = getClippyBaseMetrics(640, 700, 152, 152);
    const hudTop = hud640.anchorPosition.top - hud640.height;
    expect(clip640.anchorPosition.top).toBeLessThanOrEqual(hudTop);

    // openBottomHudPopover 与 openClippyPopover 必须显式指定 anchorReference: 'POSITION'，
    // 否则 OBR 底层 MUI Popover 会忽略 anchorPosition 并退回默认视口右下角定位
    const bg = fileContents.get('obr/background.ts') ?? '';
    const posMatches = bg.match(/anchorReference:\s*'POSITION'/g) ?? [];
    expect(posMatches.length).toBeGreaterThanOrEqual(2);
  });

  it('红线 17：光荣谢幕真实落盘防重投、突袭检定串行合批、准备窗内联技能与 16KB 裁剪守护', () => {
    const router = fileContents.get('views/ModalRouter.tsx') ?? '';
    expect(router).toContain('disabled={busy || Boolean(resultText)}');
    expect(router).toContain("extraBadges: nextBadges");
    expect(router).toContain("'dead'");

    const turnSettle = fileContents.get('obr/turnSettlement.ts') ?? '';
    expect(turnSettle).toContain("includes('dead')");

    const surprise = fileContents.get('components/SurpriseCheckModal.tsx') ?? '';
    expect(surprise).toContain('patchSceneCombat(');
    expect(surprise).not.toContain('writeSceneCombat(');

    const ready = fileContents.get('components/ReadyTriggerModal.tsx') ?? '';
    expect(ready).toContain('resolveWeaponSkillValue(');
  });

  it('红线 18：借机/被借机与多端交互弹窗必须严格执行主客权限分离与未看破敌方数值/静物迷雾门禁', () => {
    const opposed = fileContents.get('components/OpposedCombatModal.tsx') ?? '';
    expect(opposed).toContain('resolveOpposedModalAuth(');
    expect(opposed).toContain('modalAuth.isDefenderOnlyInAoO');
    expect(opposed).toContain('modalAuth.canPassCurrentAoO');
    expect(opposed).toContain('modalAuth.canPassAllAoOAndResume');
    expect(opposed).toContain('modalAuth.hideAttackerStats');
    expect(opposed).toContain('modalAuth.hideDefenderStats');

    const aoe = fileContents.get('components/AoeDodgeModal.tsx') ?? '';
    expect(aoe).toContain('filterVisibleAoeCandidateTokens(');
    expect(aoe).toContain('hideEnemyDodge');

    const router = fileContents.get('views/ModalRouter.tsx') ?? '';
    expect(router).toContain('canOperatePersonalModal(');

    const fall = fileContents.get('components/FallDamageModal.tsx') ?? '';
    expect(fall).toContain('canOperatePersonalModal(');

    const ready = fileContents.get('components/ReadyTriggerModal.tsx') ?? '';
    expect(ready).toContain('hideWatcherStats');

    const moveTool = fileContents.get('obr/moveTool.ts') ?? '';
    expect(moveTool).toContain('moveSessionSeq');
    expect(moveTool).toContain('exitTacticalMoveToolIfActive');

    const hudRenderer = fileContents.get('obr/tokenHudRenderer.ts') ?? '';
    expect(hudRenderer).toContain('startHudIntegrityWatcher');
    expect(hudRenderer).toContain('stampHudBatchMeta');
    const plGuard = fileContents.get('obr/plGuardRuntime.ts') ?? '';
    expect(plGuard).toContain('syncTokensHudBatch');
  });
});
