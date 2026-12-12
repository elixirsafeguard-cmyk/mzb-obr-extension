import { describe, expect, it, vi } from 'vitest';

vi.mock('@owlbear-rodeo/sdk', () => ({
  default: { isAvailable: false },
  isImage: (it: { type?: string }) => it?.type === 'IMAGE',
  isLine: (it: { type?: string }) => it?.type === 'LINE',
  isCurve: (it: { type?: string }) => it?.type === 'CURVE',
  isPath: (it: { type?: string }) => it?.type === 'PATH',
  isShape: (it: { type?: string }) => it?.type === 'SHAPE',
}));
import { createInitialTokenCombat, createSampleInvestigator } from '../src/rules/constants';
import {
  computeJumpProfile,
  evaluateJumpLanding,
  sampleJumpArcPoints,
} from '../src/rules/jumpRules';
import {
  assessCrossFloorShot,
  computeCrossFloorVisionProjections,
  evaluateCrossFloorLineOfSight,
  evaluateTargetActionReach,
  getShortFloorLabel,
  inferFloorLevelFromName,
  projectPointBetweenFloors,
  selectCameraFloorZones,
} from '../src/geometry/floorDistance';
import {
  formatCompactLogEntry,
  partitionModalResultLines,
} from '../src/rules/logSummaryFormatter';
import { getThreatRange } from '../src/geometry/gridMath';
import { shouldIncomingModalPreempt } from '../src/obr/modalConflictGuard';
import { buildAggroTargetSummaries, getBestiaryAggroSecrecy } from '../src/rules/aggroRules';
import { computeActionsMeta, deriveTurnLimits } from '../src/rules/actionStateMachine';
import { TACTICAL_BADGE_BY_KEY } from '../src/rules/pixelAssets';
import {
  applyPhaseBreakToToken,
  clearTemporaryDirtyTrickStatuses,
  inferMonsterAbilitySpec,
} from '../src/rules/monsterAbilities';
import { diagnoseSfxPlanFromLogEntry } from '../src/rules/sfxEngine';
import { computeUnifiedTacticalModifiers } from '../src/rules/tacticalModifiers';
import { extractSceneEnvironment, type WallSegment } from '../src/geometry/parasiticAdapter';

describe('BG3 风格跳跃规则 (jumpRules)', () => {
  it('根据 STR、跳跃技能与跑酷大师计算安全跳距与极限跳距，并拦截俯卧/擒抱/5尺快步', () => {
    const pc = createSampleInvestigator();
    pc.stats.str = 65;
    pc.stats.mov = 8;
    pc.skills.jump = 50;
    const st = createInitialTokenCombat(pc);

    const base = computeJumpProfile(pc, st);
    expect(base.canJump).toBe(true);
    expect(base.safeGrids).toBe(4);
    expect(base.maxGrids).toBe(6);
    expect(base.bonusDice).toBe(0);

    // 习得跑酷大师：安全跳距 +1 且跳跃检定 +1 奖励骰
    const parkourPc = { ...pc, feats: ['parkour_vault' as const] };
    const pk = computeJumpProfile(parkourPc, st);
    expect(pk.safeGrids).toBe(5);
    expect(pk.bonusDice).toBe(1);

    // 俯卧/擒抱/5尺快步互斥禁跳
    const proneSt = { ...st, statuses: [{ id: 'prone' as const, label: '俯卧', source: 'test' }] };
    expect(computeJumpProfile(pc, proneSt).canJump).toBe(false);

    const stepSt = { ...st, turn: { ...st.turn, fiveFootStepUsed: true } };
    expect(computeJumpProfile(pc, stepSt).canJump).toBe(false);

    // 状态机中的 jump_act 同步受俯卧/5尺快步约束
    const metaProne = computeActionsMeta({ token: proneSt, profile: pc });
    const jumpActProne = metaProne.actions.find((a) => a.id === 'jump_act');
    expect(jumpActProne?.enabled).toBe(false);
  });

  it('允许凌空越过矮墙(low_wall)但禁止飞穿实体高墙(solid)或落到被占格', () => {
    const pc = createSampleInvestigator();
    pc.stats.str = 65;
    pc.skills.jump = 60;
    const st = createInitialTokenCombat(pc);
    const jp = computeJumpProfile(pc, st);

    const lowWall: WallSegment = {
      id: 'w_low',
      itemId: 'i1',
      ax: 150,
      ay: 0,
      bx: 150,
      by: 300,
      kind: 'low_wall',
      source: 'mzb_tag',
    };
    const solidWall: WallSegment = {
      ...lowWall,
      id: 'w_solid',
      kind: 'solid',
    };

    const overLow = evaluateJumpLanding({
      startAnchor: { x: 0, y: 0 },
      targetAnchor: { x: 2, y: 0 },
      startCenter: { x: 75, y: 75 },
      targetCenter: { x: 375, y: 75 },
      jumpProfile: jp,
      walls: [lowWall],
      occupiedCellKeys: new Set(),
      moverSpan: 1,
    });
    expect(overLow.valid).toBe(true);
    expect(overLow.vaultedLowObstacle).toBe(true);
    expect(overLow.requiresCheck).toBe(false);

    const overSolid = evaluateJumpLanding({
      startAnchor: { x: 0, y: 0 },
      targetAnchor: { x: 2, y: 0 },
      startCenter: { x: 75, y: 75 },
      targetCenter: { x: 375, y: 75 },
      jumpProfile: jp,
      walls: [solidWall],
      occupiedCellKeys: new Set(),
      moverSpan: 1,
    });
    expect(overSolid.valid).toBe(false);
    expect(overSolid.blockedReason).toContain('高墙');

    const ontoOccupied = evaluateJumpLanding({
      startAnchor: { x: 0, y: 0 },
      targetAnchor: { x: 2, y: 0 },
      startCenter: { x: 75, y: 75 },
      targetCenter: { x: 375, y: 75 },
      jumpProfile: jp,
      walls: [],
      occupiedCellKeys: new Set(['2,0']),
      moverSpan: 1,
    });
    expect(ontoOccupied.valid).toBe(false);
    expect(ontoOccupied.blockedReason).toContain('占据');

    // 超安全距 2 格（6格）需过跳跃检定且承受远距 +1 惩骰，并生成中途迫降格
    const farJump = evaluateJumpLanding({
      startAnchor: { x: 0, y: 0 },
      targetAnchor: { x: 6, y: 0 },
      startCenter: { x: 75, y: 75 },
      targetCenter: { x: 975, y: 75 },
      jumpProfile: jp,
      walls: [],
      occupiedCellKeys: new Set(),
      moverSpan: 1,
    });
    expect(farJump.valid).toBe(true);
    expect(farJump.requiresCheck).toBe(true);
    expect(farJump.penaltyDice).toBe(1);
    expect(farJump.failLandingAnchor).toEqual({ x: 3, y: 0 });

    const arc = sampleJumpArcPoints({ x: 75, y: 75 }, { x: 375, y: 75 }, 150, 10);
    expect(arc.length).toBe(11);
    // 抛物线中点 Y 明显高于两端（屏幕向上 Y 更小）
    expect(arc[5].y).toBeLessThan(75 - 50);
  });
});

describe('平铺多楼层跨层射击立体测距 (floorDistance)', () => {
  it('能通过坠落区锚点把平铺的树屋 3F 与后院精准对齐并识别高打低', () => {
    expect(inferFloorLevelFromName('Treehouse 3F').elevationFeet).toBe(30);
    expect(inferFloorLevelFromName('Laura House Day').elevationFeet).toBe(0);

    const floorZones = [
      {
        id: 'map_yard',
        name: 'Custom Yard Ground',
        minX: 0,
        minY: 0,
        maxX: 3000,
        maxY: 3000,
        floorLevel: 0,
        elevationFeet: 0,
      },
      {
        id: 'map_3f',
        name: 'Watchtower 3F',
        minX: 6000,
        minY: 0,
        maxX: 7500,
        maxY: 1500,
        floorLevel: 3,
        elevationFeet: 30,
      },
    ];
    // 3F 边缘 (6300, 600) 坠落 20ft 对应后院 (1500, 1200)
    const floorLinks = [
      {
        fromPos: { x: 6300, y: 600 },
        toPos: { x: 1500, y: 1200 },
        heightFeet: 20,
        kind: 'fall_zone' as const,
      },
    ];

    // 卡门在 3F (6300, 600)，目标在后院 (1950, 1200) -> 水平 3 格，垂直 4 格 => 3D 距离 5 格！（而非平铺 30 格）
    const res = assessCrossFloorShot({
      attackerPos: { x: 6300, y: 600 },
      targetPos: { x: 1950, y: 1200 },
      dpi: 150,
      floorZones,
      floorLinks,
    });
    expect(res).not.toBeNull();
    expect(res?.isCrossFloor).toBe(true);
    expect(res?.alignedByAnchor).toBe(true);
    expect(res?.horizontalGrids).toBe(3);
    expect(res?.verticalGrids).toBe(4);
    expect(res?.estimatedDistanceGrids).toBe(5);
    expect(res?.isHighToLow).toBe(true);

    // 同楼层返回 null（走常规 2D 距离）
    const sameFloor = assessCrossFloorShot({
      attackerPos: { x: 1500, y: 1200 },
      targetPos: { x: 1950, y: 1200 },
      dpi: 150,
      floorZones,
      floorLinks,
    });
    expect(sameFloor).toBeNull();
  });
});

describe('仇恨研判窗口展示潜行隐匿态 (aggroRules)', () => {
  it('处于 ambushReady 潜行态的调查员会在仇恨行标出 isStealthed 并列入脱仇标签', () => {
    const pc1 = createSampleInvestigator();
    const stStealth = { ...createInitialTokenCombat(pc1), ambushReady: true };
    const stNormal = createInitialTokenCombat(pc1);

    const { rows } = buildAggroTargetSummaries({
      monsterTokenId: 'boss_1',
      monsterReachGrids: 1,
      candidates: [
        {
          tokenId: 'pc_stealth',
          charId: 'c1',
          name: '潜行比尔',
          kind: 'pc',
          state: stStealth,
          distanceGrids: 2,
        },
        {
          tokenId: 'pc_open',
          charId: 'c2',
          name: '显形卡门',
          kind: 'pc',
          state: stNormal,
          distanceGrids: 3,
        },
      ],
      events: [],
      sinceTs: 0,
    });

    const stealthRow = rows.find((r) => r.tokenId === 'pc_stealth');
    const openRow = rows.find((r) => r.tokenId === 'pc_open');
    expect(stealthRow?.isStealthed).toBe(true);
    expect(stealthRow?.deaggroTags.some((t) => t.includes('潜行'))).toBe(true);
    expect(openRow?.isStealthed).toBe(false);
    // 潜行者仇恨参考分应低于暴露目标
    expect((stealthRow?.referenceScore ?? 0)).toBeLessThan(openRow?.referenceScore ?? 0);
  });
});

describe('飞行状态与无视地面困难地形 (flying)', () => {
  it('飞行态完全不计算困难地形减速、不禁用冲锋/奔跑/5尺快步，且已注册像素圆徽章与动作按钮', () => {
    expect(TACTICAL_BADGE_BY_KEY.flying?.file).toBe('flying.png');

    const pc = createSampleInvestigator();
    pc.stats.mov = 8;
    const groundDifficult = {
      ...createInitialTokenCombat(pc),
      inDifficultTerrain: true,
      flying: false,
    };
    const flyingDifficult = {
      ...groundDifficult,
      flying: true,
    };

    const limGround = deriveTurnLimits({
      token: groundDifficult,
      profile: pc,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });
    const limFlying = deriveTurnLimits({
      token: flyingDifficult,
      profile: pc,
      nearbyHumanAllies: 0,
      isSurpriseRound: false,
    });

    expect(limGround.slowdownCount).toBe(1);
    expect(limFlying.slowdownCount).toBe(0);
    expect(limFlying.maxAllowedMoveNow).toBeGreaterThan(limGround.maxAllowedMoveNow);

    const metaGround = computeActionsMeta({ token: groundDifficult, profile: pc });
    const metaFlying = computeActionsMeta({ token: flyingDifficult, profile: pc });
    expect(metaGround.actions.find((a) => a.id === 'charge')?.enabled).toBe(false);
    expect(metaGround.actions.find((a) => a.id === 'five_foot_step')?.enabled).toBe(false);
    expect(metaFlying.actions.find((a) => a.id === 'charge')?.enabled).toBe(true);
    expect(metaFlying.actions.find((a) => a.id === 'five_foot_step')?.enabled).toBe(true);
    expect(metaFlying.actions.find((a) => a.id === 'fly_toggle_act')?.enabled).toBe(true);
  });

  it('报幕员全场AOE绑定罐头笑声、书包套头同时附加擒抱+目盲、干地卧倒不误播水声', () => {
    const aoeSpec = inferMonsterAbilitySpec(
      {
        id: 'w_aoe',
        name: '紧急插播',
        category: 'unarmed',
        skill: 'fighting_brawl',
        damage: '0',
        baseRangeGrids: 12,
        impale: false,
      },
      { name: '报幕员' }
    );
    expect(aoeSpec?.sfxSlot).toBe('act1_canned_laugh');

    const bagSpec = inferMonsterAbilitySpec(
      {
        id: 'w_bag',
        name: '扑脸套头',
        category: 'unarmed',
        skill: 'fighting_brawl',
        damage: '1d3',
        baseRangeGrids: 1,
        impale: false,
      },
      { name: '活化拉链书包' }
    );
    expect(bagSpec?.onHitStatuses).toEqual(['grappled', 'blinded']);
    expect(bagSpec?.onHitHoodTarget).toBe(true);
    expect(bagSpec?.sfxSlot).toBe('act1_zipper_bag');

    const proneSfx = diagnoseSfxPlanFromLogEntry({
      kind: 'status',
      title: '比尔 执行【主动卧倒】',
      detail: '已附加【俯卧】',
    });
    expect(proneSfx.cues.map((c) => c.slot)).toContain('move_stance');
    expect(proneSfx.cues.map((c) => c.slot)).not.toContain('move_water');

    const waterSfx = diagnoseSfxPlanFromLogEntry({
      kind: 'status',
      title: '比尔 涉水移动',
      detail: '踩入积水区',
    });
    expect(waterSfx.cues.map((c) => c.slot)).toContain('move_water');
  });

  it('跨层飞行投影能把 2F 窗边坐标按水桶锚点精确水平镜像至 1F 与后院对应上空', () => {
    expect(getShortFloorLabel('Laura House Day')).toBe('后院(白天)');
    expect(getShortFloorLabel('Treehouse 2F')).toBe('树屋2F');

    const dpi = 150;
    const floorZones = [
      {
        id: 'yard',
        name: 'Laura House 446 Sandy St Oct10AM Day',
        minX: 0,
        minY: 0,
        maxX: 44 * dpi,
        maxY: 34 * dpi,
        floorLevel: 0,
        elevationFeet: 0,
      },
      {
        id: 'f1',
        name: 'Treehouse 1F Oct10AM Day',
        minX: 7000,
        minY: 0,
        maxX: 7000 + 16 * dpi,
        maxY: 14 * dpi,
        floorLevel: 1,
        elevationFeet: 10,
      },
      {
        id: 'f2',
        name: 'Treehouse 2F Oct10AM Day',
        minX: 10000,
        minY: 0,
        maxX: 10000 + 16 * dpi,
        maxY: 14 * dpi,
        floorLevel: 2,
        elevationFeet: 20,
      },
      {
        id: 'f3',
        name: 'Treehouse 3F Oct10AM Day',
        minX: 13000,
        minY: 0,
        maxX: 13000 + 16 * dpi,
        maxY: 14 * dpi,
        floorLevel: 3,
        elevationFeet: 30,
      },
    ];

    // 1. 2F 水桶 (5.6, 11.1) 严格对齐到 1F 水桶 (13.7, 10.6)
    const bucket2fPos = { x: 10000 + 5.6 * dpi, y: 11.1 * dpi };
    const projTo1f = projectPointBetweenFloors({
      pos: bucket2fPos,
      targetZone: floorZones[1],
      dpi,
      floorZones,
      currentAltitudeFeet: 10,
    });
    expect(projTo1f.alignedByAnchor).toBe(true);
    expect(projTo1f.destPos).toEqual({
      x: Math.round(7000 + 13.7 * dpi),
      y: Math.round(10.6 * dpi),
    });

    // 2. 水平镜像校验：2F 往右移 2 格 (7.6, 11.1) -> 1F 应往左移 2 格 (11.7, 10.6)！
    const right2GridsOn2f = { x: 10000 + 7.6 * dpi, y: 11.1 * dpi };
    const projMirrored = projectPointBetweenFloors({
      pos: right2GridsOn2f,
      targetZone: floorZones[1],
      dpi,
      floorZones,
      currentAltitudeFeet: 10,
    });
    expect(projMirrored.destPos).toEqual({
      x: Math.round(7000 + 11.7 * dpi),
      y: Math.round(10.6 * dpi),
    });

    // 3. 3F 经由 2F 复合投影至 1F，同样保持相对 1F 水平镜像
    const f3Center = { x: 13000 + 8.1 * dpi, y: 6.8 * dpi };
    const f3Right2 = { x: 13000 + 10.1 * dpi, y: 6.8 * dpi };
    const p3a = projectPointBetweenFloors({ pos: f3Center, targetZone: floorZones[1], dpi, floorZones });
    const p3b = projectPointBetweenFloors({ pos: f3Right2, targetZone: floorZones[1], dpi, floorZones });
    expect(p3b.destPos.x - p3a.destPos.x).toBe(-2 * dpi);
    expect(p3b.destPos.y - p3a.destPos.y).toBe(0);
  });

  it('方案 C 极简战报格式化器能提炼加粗重点芯片并拆分长详情', () => {
    const res = formatCompactLogEntry({
      id: 'log_1',
      ts: Date.now(),
      senderName: 'KP',
      kind: 'damage',
      title: '[第2轮] 近战格斗：比尔 VS 活化书包 => 比尔 胜出',
      detail:
        '攻方 格斗(60%) 掷出 11 [极难成功] VS 守方 闪避(35%) 失败；伤害掷骰 1d8+1d4=9（护甲抵消 0，实际掉血 9 点）；血条已同步：当前伤势「重伤」；命中自动附加【出血】状态',
    });
    expect(res.headline).not.toContain('[第2轮]');
    expect(res.chips.map((c) => c.text)).toEqual(
      expect.arrayContaining(['极难', '-9 HP', '重伤', '出血'])
    );
    expect(res.hasExtraDetail).toBe(true);

    const part = partitionModalResultLines([
      '攻方 格斗 11/60 极难成功',
      '【消防斧】命中，实际掉血 9 点（重伤）',
      '命中自动附加【出血】状态',
      '本轮移动步数与半速留余状态已更新',
    ]);
    expect(part.primaryLines.length).toBe(2);
    expect(part.detailLines.length).toBe(2);
  });

  it('活化道具全部次招精确区分、无借机活化道具与失压水管不产生威胁格、只读旁观窗可顺畅切换', () => {
    // 书包第 2 招：喷吐弹珠粉笔灰 -> 目眩 + 散落弹珠困难地形（不再误挂套头擒抱）
    const marbleSpec = inferMonsterAbilitySpec(
      {
        id: 'w_marble',
        name: '喷吐弹珠粉笔灰(2格)',
        category: 'thrown',
        skill: 'throw',
        damage: '1d4',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化2F拉链书包' }
    );
    expect(marbleSpec?.onHitStatus).toBe('dazzled');
    expect(marbleSpec?.onHitHoodTarget).toBeUndefined();
    expect(marbleSpec?.onHitSpawnDifficultLabel).toContain('弹珠');

    // 水管两招区分：蛇缠擒抱 -> grappled + entangled；铜嘴鞭抽 -> 极难纠缠
    const hoseGrab = inferMonsterAbilitySpec(
      {
        id: 'w_hose_grab',
        name: '白手蛇缠擒抱(10尺)',
        category: 'melee_reach',
        skill: 'fighting_brawl',
        damage: '1d4',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化花园水管' }
    );
    expect(hoseGrab?.onHitStatuses).toEqual(['grappled', 'entangled']);

    const hoseWhip = inferMonsterAbilitySpec(
      {
        id: 'w_hose_whip',
        name: '铜嘴白手鞭抽(10尺)',
        category: 'melee_reach',
        skill: 'fighting_brawl',
        damage: '1d6+1',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化花园水管' }
    );
    expect(hoseWhip?.onHitExtremeStatus).toBe('entangled');
    expect(hoseWhip?.onHitStatus).toBeUndefined();

    // BBQ 第 2 招炙热铁盖 -> 极难着火；玩具车车头猛顶无击退；割草机底盘顶撞无流血
    const lidSpec = inferMonsterAbilitySpec(
      {
        id: 'w_lid',
        name: '炙热铁盖砸击',
        category: 'melee_blunt',
        skill: 'fighting_brawl',
        damage: '1d6+2',
        baseRangeGrids: 1,
        impale: false,
      },
      { name: '活化BBQ炭炉' }
    );
    expect(lidSpec?.onHitExtremeStatus).toBe('burning');

    const carHead = inferMonsterAbilitySpec(
      {
        id: 'w_head',
        name: '车头猛顶',
        category: 'melee_blunt',
        skill: 'fighting_brawl',
        damage: '1d6+1',
        baseRangeGrids: 1,
        impale: false,
      },
      { name: '活化红黄玩具车' }
    );
    expect(carHead?.onHitKnockbackGrids).toBeUndefined();

    // 2×2 玩具车默认无借机威胁；花园水管未失压有威胁，水泵打爆挂 noAoO 后失去威胁
    const baseSt = createInitialTokenCombat(createSampleInvestigator(), 'enemy');
    const toyCarGeo = {
      id: 't_car',
      name: '活化红黄玩具车',
      position: { x: 0, y: 0 },
      gx: 0,
      gy: 0,
      sizeGrids: 2,
      visualSpanGrids: 2,
      faction: 'enemy' as const,
      state: baseSt,
      cells: [{ x: 0, y: 0 }],
    };
    expect(getThreatRange(toyCarGeo).active).toBe(false);

    const hoseGeo = {
      ...toyCarGeo,
      id: 't_hose',
      name: '活化花园水管',
      sizeGrids: 1,
      visualSpanGrids: 1,
      state: { ...baseSt, noAoO: false },
    };
    expect(getThreatRange(hoseGeo).active).toBe(true);
    expect(getThreatRange({ ...hoseGeo, state: { ...baseSt, noAoO: true } }).active).toBe(false);

    // 跨端只读旁观窗不应被另一旧只读旁观窗阻塞
    const now = Date.now();
    expect(
      shouldIncomingModalPreempt(
        { modal: 'opposed_roll', readOnly: true, updatedAt: now },
        { modal: 'weakness_analyze', readOnly: true },
        now + 1000
      )
    ).toBe(true);
  });

  it('强光/望远镜破虚化同时强制打断飞行坠地并施加 1 轮目眩与纠缠失衡', () => {
    const boss = createSampleInvestigator();
    boss.name = '报幕员';
    const phasedFlying = {
      ...createInitialTokenCombat(boss, 'enemy'),
      flying: true,
      flyAltitudeFeet: 15,
      statuses: [{ id: 'invisible' as const }],
      extraBadges: ['phase_glitch', 'flying'],
    };

    const res = applyPhaseBreakToToken(phasedFlying);
    expect(res.hadPhase).toBe(true);
    expect(res.brokeFlight).toBe(true);
    expect(res.nextToken.flying).toBe(false);
    expect(res.nextToken.flyAltitudeFeet).toBeUndefined();
    expect(res.nextToken.statuses.some((s) => s.id === 'invisible')).toBe(false);
    expect(res.nextToken.statuses.find((s) => s.id === 'dazzled')?.remainingRounds).toBe(1);
    expect(res.nextToken.statuses.find((s) => s.id === 'entangled')?.remainingRounds).toBe(1);
    expect(res.nextToken.extraBadges).toContain('weakspot');
    expect(res.nextToken.extraBadges).not.toContain('phase_glitch');
    expect(res.nextToken.extraBadges).not.toContain('flying');
    expect(res.summaryNote).toContain('坠落地面');

    // 未飞行时破虚不会误报打断飞行，但仍挂 1 轮目眩与纠缠失衡
    const groundedRes = applyPhaseBreakToToken({
      ...phasedFlying,
      flying: false,
      flyAltitudeFeet: undefined,
      extraBadges: ['phase_glitch'],
    });
    expect(groundedRes.brokeFlight).toBe(false);
    expect(groundedRes.nextToken.statuses.find((s) => s.id === 'dazzled')?.remainingRounds).toBe(1);
    expect(groundedRes.nextToken.statuses.find((s) => s.id === 'entangled')?.remainingRounds).toBe(1);
    expect(groundedRes.summaryNote).not.toContain('坠落地面');
  });

  it('切楼层镜头精准过滤隐藏夜晚底图、去重叠图并仅留白天院子与树屋 1F/2F/3F', () => {
    const mkMap = (id: string, name: string, x: number, y: number, w: number, h: number, visible = true) =>
      ({
        id,
        type: 'IMAGE',
        layer: 'MAP',
        name,
        visible,
        position: { x, y },
        scale: { x: 1, y: 1 },
        rotation: 0,
        image: { width: w, height: h, mime: 'image/png', url: '' },
        grid: { dpi: 150, offset: { x: 0, y: 0 } },
        metadata: {},
      }) as unknown as import('@owlbear-rodeo/sdk').Item;

    const env = extractSceneEnvironment(
      [
        mkMap('m_yard_day', 'Laura House Day', 0, 0, 6600, 5100, true),
        mkMap('m_yard_night_hid', 'Laura House Night', 0, 0, 6600, 5100, false),
        mkMap('m_yard_night_vis', 'Laura House Night Overlay', 20, 10, 6600, 5100, true),
        mkMap('m_bsmt', 'Laura Basement', 0, 6000, 2400, 2100, true),
        mkMap('m_house_1f', 'Laura House 1F', 3000, 6000, 2400, 2100, true),
        mkMap('m_house_2f', 'Laura House 2F', 6000, 6000, 2400, 2100, true),
        mkMap('m_tree_1f', 'Treehouse 1F Day', 8000, 0, 2400, 2100, true),
        mkMap('m_tree_1f_night', 'Treehouse 1F Night', 8000, 0, 2400, 2100, false),
        mkMap('m_tree_2f', 'Treehouse 2F Day', 11000, 0, 2400, 2100, true),
        mkMap('m_tree_3f', 'Treehouse 3F Day', 14000, 0, 2400, 2100, true),
      ],
      150
    );

    // 隐藏夜晚底图被剔除，同位置可见夜晚叠图也被白天版去重
    expect(env.floorZones?.some((z) => z.id === 'm_yard_night_hid')).toBe(false);
    expect(env.floorZones?.some((z) => z.id === 'm_yard_night_vis')).toBe(false);
    expect(env.floorZones?.some((z) => z.id === 'm_tree_1f_night')).toBe(false);

    // 切楼层镜头只留 4 个：白天院子 + 树屋 1F / 2F / 3F
    const camFloors = selectCameraFloorZones(env.floorZones);
    expect(camFloors.map((z) => z.id)).toEqual(['m_yard_day', 'm_tree_1f', 'm_tree_2f', 'm_tree_3f']);
    expect(camFloors.map((z) => getShortFloorLabel(z.name))).toEqual([
      '后院(白天)',
      '树屋1F',
      '树屋2F',
      '树屋3F',
    ]);
  });

  it('树屋 3F/2F阳台与窗边/1F吊桥自动生成向白天后院精确投影的 Dynamic Fog 跨层视野', () => {
    const floorZones = [
      { id: 'yard', name: 'Laura House Day', minX: 0, minY: 0, maxX: 6600, maxY: 5100, floorLevel: 0, elevationFeet: 0 },
      { id: 't1', name: 'Treehouse 1F', minX: 8000, minY: 0, maxX: 10400, maxY: 2100, floorLevel: 1, elevationFeet: 10 },
      { id: 't2', name: 'Treehouse 2F', minX: 11000, minY: 0, maxX: 13400, maxY: 2100, floorLevel: 2, elevationFeet: 20 },
      { id: 't3', name: 'Treehouse 3F', minX: 14000, minY: 0, maxX: 16400, maxY: 2100, floorLevel: 3, elevationFeet: 30 },
    ];
    const at = (z: (typeof floorZones)[number], gx: number, gy: number) => ({
      x: z.minX + gx * 150,
      y: z.minY + gy * 150,
    });

    const projs = computeCrossFloorVisionProjections({
      dpi: 150,
      floorZones,
      tokens: [
        // 3F 望远镜台 (gx=2.5, gy=6.5) -> 22 格
        { tokenId: 'pc_scope', position: at(floorZones[3], 2.5, 6.5), faction: 'pc', hp: 10 },
        // 3F 紧靠中央树干 (gx=8.1, gy=6.8) -> 16 格且自动外推离开树干中心防止被墙闷黑
        { tokenId: 'pc_trunk', position: at(floorZones[3], 8.1, 6.8), faction: 'pc', hp: 10 },
        // 2F 南侧露天阳台 (gx=8, gy=11) -> 14 格
        { tokenId: 'pc_2f_balcony', position: at(floorZones[2], 8, 11), faction: 'pc', hp: 10 },
        // 2F 室内正中央 (gx=8, gy=6) -> 不触发
        { tokenId: 'pc_2f_indoor', position: at(floorZones[2], 8, 6), faction: 'pc', hp: 10 },
        // 1F 横向吊桥 (gx=8, gy=4) -> 12 格
        { tokenId: 'pc_1f_bridge', position: at(floorZones[1], 8, 4), faction: 'pc', hp: 10 },
        // 1F 左侧室内中心 (gx=3.5, gy=5) -> 不触发
        { tokenId: 'pc_1f_indoor', position: at(floorZones[1], 3.5, 5), faction: 'pc', hp: 10 },
        // 目盲的 3F 角色 -> 不触发
        { tokenId: 'pc_blind', position: at(floorZones[3], 6, 6), faction: 'pc', hp: 10, blinded: true },
        // 敌方单位 -> 不触发
        { tokenId: 'enemy_3f', position: at(floorZones[3], 6, 6), faction: 'enemy', hp: 18 },
      ],
    });

    const bySource = new Map(projs.map((p) => [p.sourceTokenId, p]));
    expect(bySource.get('pc_scope')?.rangeGrids).toBe(22);
    expect(bySource.get('pc_trunk')?.rangeGrids).toBe(16);
    expect(bySource.get('pc_2f_balcony')?.rangeGrids).toBe(14);
    expect(bySource.get('pc_1f_bridge')?.rangeGrids).toBe(12);
    expect(bySource.has('pc_2f_indoor')).toBe(false);
    expect(bySource.has('pc_1f_indoor')).toBe(false);
    expect(bySource.has('pc_blind')).toBe(false);
    expect(bySource.has('enemy_3f')).toBe(false);

    // 紧贴 3F 树干的视点被自动外推离后院树心 (21.5*150, 8.1*150) >= 1.7 格
    const trunkProj = bySource.get('pc_trunk')!;
    const yardTrunkX = 21.5 * 150;
    const yardTrunkY = 8.1 * 150;
    expect(Math.hypot(trunkProj.destPos.x - yardTrunkX, trunkProj.destPos.y - yardTrunkY)).toBeGreaterThanOrEqual(
      150 * 1.7
    );
  });

  it('书包粉笔灰目眩 1d3 轮、水管鞭抽极难纠缠 1d2 轮，且移动动作解除阴招仅清除带轮数临时状态', () => {
    const spitSpec = inferMonsterAbilitySpec(
      {
        id: 'w_bag_spit',
        name: '喷吐弹珠粉笔灰(2格)',
        category: 'thrown',
        skill: 'throw',
        damage: '1d4',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化2F拉链书包' }
    );
    expect(spitSpec?.onHitStatus).toBe('dazzled');
    expect(spitSpec?.onHitStatusRoundsFormula).toBe('1d3');

    const whipSpec = inferMonsterAbilitySpec(
      {
        id: 'w_hs1',
        name: '铜嘴白手鞭抽(10尺)',
        category: 'melee_reach',
        skill: 'fighting_brawl',
        damage: '1d6+1',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化花园水管' }
    );
    expect(whipSpec?.onHitExtremeStatus).toBe('entangled');
    expect(whipSpec?.onHitExtremeStatusRoundsFormula).toBe('1d2');

    const pc = createSampleInvestigator();
    const st = {
      ...createInitialTokenCombat(pc, 'pc'),
      hoodedByTokenId: 'bag_1',
      statuses: [
        { id: 'dazzled' as const, remainingRounds: 2 },
        { id: 'deafened' as const }, // 无轮数 = 50% 压力重伤生理创伤，不可误清
        { id: 'blinded' as const, remainingRounds: 1 }, // 套头绑死，不可由移动动作擦除
      ],
    };

    const res = clearTemporaryDirtyTrickStatuses(st);
    expect(res.clearedIds).toEqual(['dazzled']);
    expect(res.nextToken.statuses.some((s) => s.id === 'dazzled')).toBe(false);
    expect(res.nextToken.statuses.some((s) => s.id === 'deafened')).toBe(true);
    expect(res.nextToken.statuses.some((s) => s.id === 'blinded')).toBe(true);
  });

  it('回归护航：隐匿静物无借机、书包改名仍识弹珠1d3目眩、仇恨窗尊重改写文案、吊桥不锁死0/0、后院飞3F精准落3F', () => {
    // 1. 隐匿未唤醒静物(hiddenFromPlayers)绝不触发借机威胁
    const baseSt = createInitialTokenCombat(createSampleInvestigator(), 'enemy');
    expect(
      getThreatRange({
        id: 't_hose_hidden',
        name: '活化花园水管',
        position: { x: 0, y: 0 },
        gx: 0,
        gy: 0,
        sizeGrids: 1,
        visualSpanGrids: 1,
        faction: 'enemy',
        state: { ...baseSt, hiddenFromPlayers: true, noAoO: false },
        cells: [{ x: 0, y: 0 }],
      }).active
    ).toBe(false);

    // 2. 房主把书包第二招改名为「倒在地上！」后仍精准触发 1d3 目眩 + 散落弹珠困难地形
    const renamedBag = inferMonsterAbilitySpec(
      {
        id: 'w_bag_spit',
        name: '倒在地上！',
        category: 'thrown_fragile',
        skill: 'throw',
        damage: '1d4',
        baseRangeGrids: 2,
        impale: false,
      },
      { name: '活化2F拉链书包' }
    );
    expect(renamedBag?.onHitStatus).toBe('dazzled');
    expect(renamedBag?.onHitStatusRoundsFormula).toBe('1d3');
    expect(renamedBag?.onHitSpawnDifficultLabel).toBeTruthy();

    // 3. AggroCheckModal 看破后优先展示用户改写好的 categoryTexts.aggro_mechanism，绝不吐出旧 KP aggroDetail
    const bossProf = createSampleInvestigator();
    bossProf.id = 'npc_puppet_17';
    bossProf.intel = {
      aggroDetail: '地精首领AI(同场<=3件);旧KP内部备注',
      categoryTexts: {
        aggro_mechanism: '造成伤害最多者；最有可能造成威胁者；成年人',
      },
    };
    const sec = getBestiaryAggroSecrecy(bossProf, {
      version: 1,
      entries: {
        npc_puppet_17: { charId: 'npc_puppet_17', unlockedIds: ['aggro_mechanism'], attemptedBy: {} },
      },
    });
    expect(sec.aggroUnlocked).toBe(true);
    expect(sec.aggroText).toBe('造成伤害最多者；最有可能造成威胁者；成年人');

    // 4. 吊桥同时标困难地形 + 狭窄受限合并计 1 项地形减速，不再 0/0 锁死路易莎移动
    const luisa = createSampleInvestigator();
    luisa.stats.mov = 7;
    const luisaSt = {
      ...createInitialTokenCombat(luisa, 'pc'),
      inDifficultTerrain: true,
      statuses: [{ id: 'squeezing_half' as const }],
    };
    const lim = deriveTurnLimits({ token: luisaSt, profile: luisa, nearbyHumanAllies: 0 });
    expect(lim.isMultipleSlowdown).toBe(false);
    expect(lim.remainingMoveGrids).toBeGreaterThanOrEqual(3);

    // 5. 后院 -> 树屋 3F 即使存在近似 fall_zone 捷径也坚持走精确水桶镜像链，精准落进 3F 绝不回后院灌木丛
    const zones = [
      { id: 'yard', name: 'Laura House Day', minX: 0, minY: 0, maxX: 6600, maxY: 5100, floorLevel: 0, elevationFeet: 0 },
      { id: 't1', name: 'Treehouse 1F', minX: 8000, minY: 0, maxX: 10400, maxY: 2100, floorLevel: 1, elevationFeet: 10 },
      { id: 't2', name: 'Treehouse 2F', minX: 11000, minY: 0, maxX: 13400, maxY: 2100, floorLevel: 2, elevationFeet: 20 },
      { id: 't3', name: 'Treehouse 3F', minX: 14000, minY: 0, maxX: 16400, maxY: 2100, floorLevel: 3, elevationFeet: 30 },
    ];
    const proj3f = projectPointBetweenFloors({
      pos: { x: 21.5 * 150, y: 9 * 150 },
      targetZone: zones[3],
      dpi: 150,
      floorZones: zones,
      floorLinks: [
        {
          fromPos: { x: 14300, y: 1200 },
          toPos: { x: 5600, y: 1200 },
          heightFeet: 25,
          kind: 'fall_zone',
        },
      ],
    });
    expect(proj3f.destPos.x).toBeGreaterThanOrEqual(zones[3].minX);
    expect(proj3f.destPos.x).toBeLessThanOrEqual(zones[3].maxX);
    expect(proj3f.destPos.y).toBeGreaterThanOrEqual(zones[3].minY);
    expect(proj3f.destPos.y).toBeLessThanOrEqual(zones[3].maxY);
  });

  it('树屋 3F 顶层向地面视野内目标远程射击正常可选，超射程/无视线/跨层近战全部置灰不可选', () => {
    const dpi = 150;
    const zones = [
      { id: 'yard', name: 'Laura House Day', minX: 0, minY: 0, maxX: 6600, maxY: 5100, floorLevel: 0, elevationFeet: 0 },
      { id: 't1', name: 'Treehouse 1F', minX: 8000, minY: 0, maxX: 10400, maxY: 2100, floorLevel: 1, elevationFeet: 10 },
      { id: 't2', name: 'Treehouse 2F', minX: 11000, minY: 0, maxX: 13400, maxY: 2100, floorLevel: 2, elevationFeet: 20 },
      { id: 't3', name: 'Treehouse 3F', minX: 14000, minY: 0, maxX: 16400, maxY: 2100, floorLevel: 3, elevationFeet: 30 },
    ];
    // 在平铺画布中间（树屋 2F 外墙处 x=11000）放一道实心墙，验证跨层俯射绝不会被画布中间的其他楼层墙线误挡
    const walls: WallSegment[] = [
      { id: 'w_2f_wall', ax: 11000, ay: 0, bx: 11000, by: 2500, kind: 'solid' },
      // 后院地面左下角封闭工具棚（完全四面实墙封死 (300,300)-(600,600)）
      { id: 'shed_n', ax: 300, ay: 300, bx: 600, by: 300, kind: 'solid' },
      { id: 'shed_s', ax: 300, ay: 600, bx: 600, by: 600, kind: 'solid' },
      { id: 'shed_w', ax: 300, ay: 300, bx: 300, by: 600, kind: 'solid' },
      { id: 'shed_e', ax: 600, ay: 300, bx: 600, by: 600, kind: 'solid' },
    ];

    // 卡门站在树屋 3F 顶层 (gx=6, gy=8 => x=14900, y=1200)，地面目标在后院大树南侧草地 (21.5格, 15格 => x=3225, y=2250)
    const carmen3F = { x: 14000 + 6 * dpi, y: 8 * dpi };
    const yardEnemyInSight = { x: 21.5 * dpi, y: 15 * dpi };

    // 1. 树屋 3F 持手枪(最大 18 格) / 步枪(最大 60 格) 射击后院视野内目标 => reachable = true！
    const shotFrom3F = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 18,
      attackerPos: carmen3F,
      targetPos: yardEnemyInSight,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(shotFrom3F.isCrossFloor).toBe(true);
    expect(shotFrom3F.reachable).toBe(true);
    expect(shotFrom3F.distanceGrids).toBeLessThanOrEqual(14);
    expect(shotFrom3F.tagText).toContain('跨层');

    // 2. 双向对称：地面敌人仰视树屋 3F 露天台上的卡门同样有视线
    const reverseLos = evaluateCrossFloorLineOfSight({
      attackerPos: yardEnemyInSight,
      targetPos: carmen3F,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(reverseLos.hasLineOfSight).toBe(true);

    // 3. 若武器最大射程不足（如锯短霰弹最大 6 格，而跨层立体距离 > 6 格）=> 变灰不可选（超出射程）
    const shortGunFrom3F = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 5,
      attackerPos: carmen3F,
      targetPos: yardEnemyInSight,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(shortGunFrom3F.reachable).toBe(false);
    expect(shortGunFrom3F.reason).toContain('超出射程');

    // 4. 树屋 3F 对地面目标尝试近战 / 冲锋 / 抵近射击 => 全部因不在同一楼层而变灰禁选
    for (const m of ['melee', 'charge', 'point_blank'] as const) {
      const res = evaluateTargetActionReach({
        mode: m,
        maxRangeGrids: 13,
        attackerPos: carmen3F,
        targetPos: yardEnemyInSight,
        dpi,
        floorZones: zones,
        walls,
      });
      expect(res.reachable).toBe(false);
      expect(res.reason).toBe('不在同一楼层');
    }

    // 5. 躲在树屋 2F 封闭卧室中央 (gx=8, gy=6) 向后院射击 => 跨层视线受阻禁选；走到 2F 南侧露天阳台 (gx=8, gy=11) => 可选
    const indoor2F = { x: 11000 + 8 * dpi, y: 6 * dpi };
    const balcony2F = { x: 11000 + 8 * dpi, y: 11 * dpi };
    const shotFromIndoor2F = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 30,
      attackerPos: indoor2F,
      targetPos: yardEnemyInSight,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(shotFromIndoor2F.reachable).toBe(false);
    expect(shotFromIndoor2F.reason).toBe('跨层视线受阻');

    const shotFromBalcony2F = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 30,
      attackerPos: balcony2F,
      targetPos: yardEnemyInSight,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(shotFromBalcony2F.reachable).toBe(true);

    // 6. 地面封闭工具棚内的目标被后院本地实墙封死（或超出俯瞰圈）=> 不可选
    const hiddenInShed = { x: 450, y: 450 };
    const shotToShed = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 60,
      attackerPos: { x: 14000 + 3 * dpi, y: 6 * dpi }, // 望远镜位 22 格视野
      targetPos: hiddenInShed,
      dpi,
      floorZones: zones,
      walls,
    });
    expect(shotToShed.reachable).toBe(false);

    // 7. 同楼层近战超触及、冲锋过近、实墙全掩蔽与跳弹豁免
    const pA = { x: 1500, y: 1500 };
    const pNear = { x: 1650, y: 1500 }; // 1 格
    const pMid = { x: 1950, y: 1500 }; // 3 格
    expect(
      evaluateTargetActionReach({ mode: 'melee', maxRangeGrids: 1, attackerPos: pA, targetPos: pNear, dpi }).reachable
    ).toBe(true);
    expect(
      evaluateTargetActionReach({ mode: 'melee', maxRangeGrids: 1, attackerPos: pA, targetPos: pMid, dpi }).reachable
    ).toBe(false);
    expect(
      evaluateTargetActionReach({ mode: 'charge', maxRangeGrids: 12, attackerPos: pA, targetPos: pNear, dpi }).reachable
    ).toBe(false);
    expect(
      evaluateTargetActionReach({ mode: 'charge', maxRangeGrids: 12, attackerPos: pA, targetPos: pMid, dpi }).reachable
    ).toBe(true);

    const blockingWall: WallSegment[] = [{ id: 'bw', ax: 1800, ay: 1200, bx: 1800, by: 1800, kind: 'solid' }];
    expect(
      evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: 18,
        attackerPos: pA,
        targetPos: pMid,
        dpi,
        walls: blockingWall,
        allowRicochet: false,
      }).reachable
    ).toBe(false);
    expect(
      evaluateTargetActionReach({
        mode: 'ranged',
        maxRangeGrids: 18,
        attackerPos: pA,
        targetPos: pMid,
        dpi,
        walls: blockingWall,
        allowRicochet: true,
      }).reachable
    ).toBe(true);

    // 8. 真实房间蓝图场景：后院中央大树心圆形 solid 墙位于 3F 瞭望台脚底，绝不误挡 3F 北侧收音机位俯射树南侧草坪
    const trunkCx = 21.75 * dpi;
    const trunkCy = 8.0 * dpi;
    const trunkR = 1.1 * dpi;
    const yardTrunkCircleWalls: WallSegment[] = [
      { id: 'tk_n', itemId: 'tk', ax: trunkCx - trunkR, ay: trunkCy - trunkR, bx: trunkCx + trunkR, by: trunkCy - trunkR, kind: 'solid', source: 'mzb_tag' },
      { id: 'tk_s', itemId: 'tk', ax: trunkCx - trunkR, ay: trunkCy + trunkR, bx: trunkCx + trunkR, by: trunkCy + trunkR, kind: 'solid', source: 'mzb_tag' },
      { id: 'tk_w', itemId: 'tk', ax: trunkCx - trunkR, ay: trunkCy - trunkR, bx: trunkCx - trunkR, by: trunkCy + trunkR, kind: 'solid', source: 'mzb_tag' },
      { id: 'tk_e', itemId: 'tk', ax: trunkCx + trunkR, ay: trunkCy - trunkR, bx: trunkCx + trunkR, by: trunkCy + trunkR, kind: 'solid', source: 'mzb_tag' },
    ];
    // 卡门在树屋 3F 北侧收音机观测桌前 (gx=8.1, gy=4.8)，投影在后院树干正北；报幕员在后院大树正南侧草坪 (21.6, 12.0)
    const carmen3FNorth = { x: 14000 + 8.1 * dpi, y: 4.8 * dpi };
    const bossSouthLawn = { x: 21.6 * dpi, y: 12.0 * dpi };
    const overTrunkShot = evaluateTargetActionReach({
      mode: 'ranged',
      maxRangeGrids: 18,
      attackerPos: carmen3FNorth,
      targetPos: bossSouthLawn,
      dpi,
      floorZones: zones,
      walls: [...walls, ...yardTrunkCircleWalls],
    });
    expect(overTrunkShot.isCrossFloor).toBe(true);
    expect(overTrunkShot.reachable).toBe(true);

    // 9. computeUnifiedTacticalModifiers 跨楼层原生消除平铺画布假掩蔽/假软掩蔽，并赋予真实 3D 距离与高打低 +1 奖励骰
    const pcProf = createSampleInvestigator();
    const attackerGeo = {
      id: 'tok_carmen',
      name: '卡门',
      position: carmen3FNorth,
      gx: Math.floor(carmen3FNorth.x / dpi),
      gy: Math.floor(carmen3FNorth.y / dpi),
      sizeGrids: 1,
      visualSpanGrids: 1,
      faction: 'pc' as const,
      state: createInitialTokenCombat(pcProf, 'pc'),
      profile: pcProf,
      cells: [{ x: Math.floor(carmen3FNorth.x / dpi), y: Math.floor(carmen3FNorth.y / dpi) }],
    };
    const targetGeo = {
      id: 'tok_boss',
      name: '报幕员',
      position: bossSouthLawn,
      gx: Math.floor(bossSouthLawn.x / dpi),
      gy: Math.floor(bossSouthLawn.y / dpi),
      sizeGrids: 1,
      visualSpanGrids: 1,
      faction: 'enemy' as const,
      state: createInitialTokenCombat(pcProf, 'enemy'),
      cells: [{ x: Math.floor(bossSouthLawn.x / dpi), y: Math.floor(bossSouthLawn.y / dpi) }],
    };
    // 在平铺画布连线正中间（树屋 2F）放一个中间棋子，验证不会误触发跨图假软掩蔽
    const midX = (carmen3FNorth.x + bossSouthLawn.x) / 2;
    const midY = (carmen3FNorth.y + bossSouthLawn.y) / 2;
    const midOtherFloorGeo = {
      ...attackerGeo,
      id: 'tok_mid_2f',
      name: '2F中间棋子',
      position: { x: midX, y: midY },
      gx: Math.floor(midX / dpi),
      gy: Math.floor(midY / dpi),
      cells: [{ x: Math.floor(midX / dpi), y: Math.floor(midY / dpi) }],
    };
    const unified = computeUnifiedTacticalModifiers({
      attackerGeo,
      targetGeo,
      allGeos: [attackerGeo, targetGeo, midOtherFloorGeo],
      sceneEnv: {
        dpi,
        walls: [...walls, ...yardTrunkCircleWalls],
        lights: [],
        floorZones: zones,
      },
      ambientLight: 'normal',
      gridDpi: dpi,
      sharedTeamFeat: false,
    });
    expect(unified.effectiveCover).toBe('none');
    expect(unified.finalRangedPenalty).toBe(0);
    expect(unified.finalRangedBonus).toBe(1);
    expect(unified.base.distanceGrids).toBe(overTrunkShot.distanceGrids);
    expect(unified.base.distanceGrids).toBeLessThanOrEqual(14);
    expect(unified.rangedNotes.some((n) => n.includes('高打低'))).toBe(true);
  });
});
