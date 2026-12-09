# mzb-obr-extension 开发规范与架构备忘

## 1. 项目概览
- **目标**：《孟子的战斗轮规则》Owlbear Rodeo 2.0 战术扩展（TypeScript + React + Vite + Vitest）。
- **语言约定**：文件名、代码标识符、Git commit 使用英文；规则文案、日志、UI 提示与协作沟通使用中文。
- **验证门禁**：每次提交前必须依次通过 `npm run lint`、`npm test`、`npm run build`。

## 2. 核心架构红线（严禁回退）
1. **禁止“只写战报不改状态”的假结算**：所有规则结果必须由状态变更驱动日志输出，禁止只往聊天框推提示文案让 KP 手动补操作。
2. **禁止反向扫描日志关键词施加状态或播音效**：数据变更决定日志内容，不可用正则扫聊天文案反推伤害、开火或状态挂载。
3. **所有 HP 伤害必须走统一管线**：
   - 纯规则层：`src/rules/statusRules.ts` 的 `applyDamageToToken`（负责护甲、第六感、红刀叠层、达摩克里斯激活判定、重伤自动 CON 检定与失败自动挂载 `prone` + `bleeding`、0 HP 濒死与递增濒死检定）。
   - 副作用层：`src/obr/damagePipeline.ts` 的 `commitDamageToToken`（统一处理棋子落盘、HUD 同步、达摩克里斯写回名册、攻守双向仇恨写入与 `PROMPT_DYING_CHECK` 广播）。
   - 严禁在弹窗或组件里手写重复的扣血/重伤/濒死/仇恨逻辑；且写盘必须发生在广播 `PROMPT_DYING_CHECK` 之前，防止弹窗抢跑读到旧血量。
4. **场景战斗状态写入必须串行**：涉及 `SceneCombatMetadata` 的局部更新（仇恨流 `aggroTracker.ts`、战报统计 `combatStatsTracker.ts` 等）必须走 `src/obr/storage.ts` 的 `patchSceneCombat` 串行锁，防止并发覆盖。
5. **仇恨游标与战报隔离**：
   - 怪物仇恨游标 `aggroCursorByMonster` 必须在怪物回合**开始并生成完本次研判窗口之后**推进（见 `src/obr/turnSettlement.ts`），确保怪物回合内吃到的反击、借机、迎击伤害不被时间窗切掉。
   - 开战初始化必须清空 `aggroEvents` 与 `combatStats`；战后大屏（`PostCombatSummaryModal.tsx`）按 `charId` 合并同角色统计，防止换棋子出现同名重卡。
6. **契约测试护航**：新增或修改核心战斗规则（伤害、状态、仇恨、专长、动作状态机）时，必须在 `tests/combat-contract.test.ts` 补齐对应的回归断言。

## 3. 当前进度（截至 Batch 36）
- **Batch 33**：修复准备动作插队按钮锁死（`readySingleActionOnly`），支持 `ReadyTriggerModal` 窗内直射/对抗/技能检定并自动交回回合。
- **Batch 34**：重伤自动过 CON 检定挂 `prone` + `bleeding`；接入 `patchSceneCombat` 串行锁；修复怪物反击仇恨游标；清空并按 `charId` 合并战报；对齐专长 ID（`play_dead`、`retaliate`，合并冗余 `brace_expert`）；建立 `tests/combat-contract.test.ts`。
- **Batch 35**：将 `AoeDodgeModal`、`DiceRollerPanel`、`ReadyTriggerModal`、`BottomActionBar`（单发/双枪/自残）及 `turnSettlement.ts`（持续伤与达摩克里斯）全面收口至统一管线并消除末回合濒死广播竞态。
- **Batch 36**：接通第一、二档专长与状态自动化，包括 `gun_parry`（准备窗枪反打断+晕眩）、`play_dead_free`（装死脱仇）、`suppressive_fire_act`（扣弹并自动挂 `suppressed`）、`retaliate`（闪避极难/大成功免费反击）、`quick_draw`、`double_tap`、`dirty_fighter`、`guardian_body`、`grenadier`、`parkour_vault`、`nerves_of_steel`，以及恐吓极难自动升级 `frightened`。
- **Batch 37**：
  - **伤害/急救与串行锁堵漏**：在 `damagePipeline.ts` 新增 `activateDamoclesInRoster` 与 `applyDyingRuptureInTransaction`，彻底修复 `OpposedCombatModal`（近战/反击/Retaliate/濒死崩裂）与 `BottomActionBar`（急救大失败/濒死崩裂/双枪旧闭包）漏激活达摩克里斯的问题；急救回血收口至 `applyHealToToken`（同步清除 `dying` + `paralyzed` 并维护拉起次数上限）；修复 `self_harm_free` 濒死广播早于落盘的竞态；将 `turnSettlement.ts`（`advanceCombatTurn` / `executeReadyJumpInTurn` / `executeBlockSwapTurn`）全部收口至 `patchSceneCombat`，根除旧快照覆盖并发仇恨/战报统计的隐患。
  - **专长全目录 100% 业务接线**：接通漏接线的 `grenadier`（投掷/碎裂投掷射程 ×1.5 + 偏移减半）、`ricochet_shot`（跳弹破全掩蔽禁选 + 减 1 级掩蔽惩骰）、`team_tactical_swap`（5 尺内清醒同伴真实互换棋子坐标且免借机）、`team_vanguard_step`（邻接同伴全速 +1 格）、`trip_disarm_pro`（绊摔/缴械免借机）、`grapple_master`（擒抱/压制免自身措手不及）、`improvised_brawler`（精确 ID + 碎裂投掷免非熟练惩骰）与 `scavenger_luck` 精确 ID 收口。
  - **7 项特殊状态收口**：补齐 `panicked`（恐慌禁主动进攻、恐吓极难叠加 `frightened` → `panicked` 阶梯升级）与 `frightened`/`panicked`/`exhausted` 攻防减益，并将 `fatigued`/`frightened`/`panicked`/`invisible`/`incorporeal` 全部纳入 `DiceRollerPanel` KP 快捷控制；`confused`、`cowering`、`fascinated`、`invisible`、`incorporeal` 已有核心效果约束，保留由怪物技能或 KP 手控挂载。
  - **两层全自动体检体系上线**：建立 `tests/architecture-guard.test.ts`（第 1 层静态架构红线门禁：62 项专长 0 孤儿检查、达摩克里斯与 `fromEnemyAttack` 传参门禁、串行锁与落盘顺序审计）以及 `tests/virtual-obr-harness.ts` + `tests/combat-e2e-simulation.test.ts`（第 2 层内存虚拟枭熊沙盒：6 大端到端实战剧本 + 60 轮随机蒙特卡洛战斗模拟器与全局不变量校验）。
- **Batch 38（多端联机稳定性 + 音效/Clippy 升级 + 几何/战局测试 + 红队巡检加固）**：
  - **音效系统修复与全矩阵测试**：修复急救普通失败误播治愈音、持续出血/自残误播 `melee_blunt` 闷棍声、受击声线函数误早退 `dice_roll`、双枪齐射硬编码手枪音且晚于日志广播 4 处真实 bug；`weapon_pickup` 接通音频包内 `custom_22.ogg`；建立 `sfxEngine.test.ts` 全场景触发矩阵（10 组）及 `manifest.json` 237 音频磁盘零缺失门禁。
  - **Clippy 桌面助手体验升级**：在 `clippyBrain.ts` 新增 10 篇深度规则专题（`CLIPPY_DEEP_GUIDES`）与二级关联跳转，修复 4 处点击“查阅规则”反而跳回初始目录（`open_dict`）的按钮，新增 `shouldIncomingBubbleReplace` 阅读锁防止用户阅读讲解时被常规自动冒泡顶掉。
  - **多端窗口冲突、权限降级与防作弊豁免**：新增 `src/obr/modalConflictGuard.ts` 实现 `MODAL_ROUTER` 优先级防顶掉仲裁与 `eventId` 幂等防重锁；`writeRoomRoster` 增加真 PL 端无房间写权限安全降级兜底；`writeSceneCombat` 新增 `pruneSceneCombatForSizeLimit` 16 KB 自动滑动裁剪（保留活跃怪物游标后新仇恨）；`BottomActionBar` 4 处程序化位移（冲锋、抱起/拖行、放下队友、换位掩护）全部补齐 `markProgrammaticTokenMove` 豁免 `SceneGuard`；`turnSettlement.ts` 切回合自动跳过已删除与已阵亡敌方棋子；`shotgunConeTool.ts` 锥形射击状态补齐 `roomId` 与 5 分钟自动过期防跨房残留。
  - **红队巡检新修 4 大隐藏隐患**：堵死 `turnSettlement.ts` / `DiceRollerPanel.tsx` / `TerrainMacroPanel.tsx` 全桌广播泄露未看破怪物精确 HP 的迷雾漏洞；修复 `PostCombatSummaryModal.tsx` 与 `InitiativeTracker.tsx` 战后重置漏清 `redCircleLocked` 与全部“每战限次”标记的问题；将 `DiceRollerPanel`、`TerrainMacroPanel`、`AggroCheckModal`、`WeaknessAnalyzeModal`、`PostCombatSummaryModal`、`BottomActionBar` 战斗中局部写盘全部升级为 `patchSceneCombat` 串行锁。
  - **自动化体检扩充**：新增 `tests/tactical-geometry-and-rules.test.ts`、`src/rules/clippyBrain.test.ts`，将 `tests/architecture-guard.test.ts` 扩展至 10 条静态红线门禁，`tests/combat-e2e-simulation.test.ts` 扩展至 9 大端到端实战剧本（含突袭轮、多动 Boss 单次流血+迷雾防剧透、死怪/删棋子容错、真 PL 权限降级与 60 轮蒙特卡洛模拟器）。
- **Batch 39（真实 Owlbear Rodeo 房真机实测 UI/交互专项修复）**：
  - **OBR SVG 图标透明底重绘**：重绘 `public/icons/app-icon.svg`、`move-tool.svg`、`shotgun-cone.svg` 移除不透明底板 `<rect>`，解决 OBR `mask-image` 将全部工具/扩展/右键图标渲染为纯白实心方块的问题。
  - **Clippy 与底部动作栏零重叠与体验修复**：重构 `uiScale.ts` `getBottomHudMetrics` / `getClippyBaseMetrics` 在桌面宽度下为 Clippy 预留专属走廊彻底不吞「结束回合 ▶」点击；修复刷新后 `ActionSidebar` 顶栏按钮与 Clippy 真实挂载态同步（`mzb_clippy_alive` + `background.ts` 二次保底拉起）；新增二级关联跳转自动 `scrollTop = 0`、空态深度专题入口、切回 KP 自动收起观战气泡。
  - **HUD / 图鉴 / 战后大屏 / 控制台排版修复**：`.aoo-dot`/`.surplus-dot`/`.rupture-dot` 改为行内紧凑徽章不再遮字；`.hud-empty` 加 `grid-column: 1 / -1` 居中铺满；`.bg3-center-col` 消除多余垂直空白；`WeaknessAnalyzeModal` 孤立棋子提示不再矛盾；`PostCombatSummaryModal` 蓝底标题栏副标题改为高对比 `.sub`；修复先攻卡片 `.init-name`/`.init-stats` 间距、顶栏防折行、`.btn-xs` 防裁切及 `SfxStudioModal` 满高消除底部 80px 灰边；在 `architecture-guard.test.ts` 固化 SVG 透明底与 1280×850 零重叠 2 条新门禁（共 12 条）。
- **Batch 40（10 单位大阵真机实跑专项修复：防限流合批 + 幂等先攻防迷雾穿透 + 红圈光圈与首动仇恨 + 武器/急救/Clippy 精修）**：
  - **大团开战防限流合批与重试**：`storage.ts` 新增 `withObrRetry`（`RateLimitHit` 指数退避自动重试）、`writeTokensCombatBatch`（单次合批写入全部棋子状态）与 `dedupeInitiativeEntries`；`tokenHudRenderer.ts` 新增真正合批的 `syncTokensHudBatch`（1 次拉图 + 1 次删旧 + 分块写新）；`CombatLoadoutModal` / `OpeningScModal` / `SurpriseCheckModal` 与 `applyBossAmbientStress` 全面迁至合批写入 + 单次全场 HUD 同步，10 单位满编开战 OBR API 请求从 ~170 次骤降至 ~5 次并补齐 `catch` 防按钮卡死。
  - **幂等先攻去重 + 防止重复 Key 穿透 `预览PC` 迷雾**：`extractSceneCombat`/`writeSceneCombat` 自动按 `(tokenId, turnSlot)` 去重；`InitiativeTracker.tsx` 与 `ActionSidebar.tsx` 全部先攻变更收口走 `patchSceneCombat`；先攻卡片 `key` 绑定视角与索引 `${isGm ? 'gm' : 'pc'}_${entry.tokenId}_${entry.turnSlot ?? 1}_${idx}`，彻底消除失败重试翻倍与幽灵 DOM 泄漏 KP 态 HP/按钮的问题。
  - **多动 Boss / 红圈光圈 / 首动仇恨研判**：`CombatLoadoutModal` 按 `tokenId` 去重展示与播报多动单位；`tokenHudRenderer.ts` 无论皮肤包均叠加醒目亮红矢量外环 `MZB-RED-RING`；`turnSettlement.ts` 将 `aggro_check` 弹窗提前至 `patchSceneCombat` 落盘后即刻触发（且开战首动为红圈怪时同步自动弹窗），避免被 HUD 刷新延迟或阻塞。
  - **武器技能代入 + 急救智能排序 + Clippy 与 UI 精修**：`handEquipment.ts` 新增 `parseInlineWeaponSkillPercent` / `resolveWeaponSkillValue` 与 `rankSupportTargets`，`OpposedCombatModal` 自动解析武器内联技能（如 `手斧 (斧60%)` → `60`）并严格去重武器下拉；`BottomActionBar` 急救默认优先选中相邻濒死/流血/受伤队友；`clippyBrain.ts` 困难地形禁用 `5尺快步` 时不再推荐快步按钮；`uiScale.ts`/`index.css`/`background.ts`/`OpeningScModal.tsx` 消除动作栏微裁、Clippy 296px 菜单态 0px 重叠、弹窗底部灰区与 `SAN` 缺空格；`architecture-guard.test.ts` 扩展至 14 条静态红线。
- **Batch 41（全分辨率/分屏 Clippy 自贴边 + 换位掩护实时换位 + 枪反近战反击 + 高台近战 + 撤回持械）**：
  - **全分辨率与分屏缩放自适应重锚**：`uiScale.ts` 全面加固 `getBottomHudMetrics`/`getClippyBaseMetrics` 在窄半屏（`640×700`）到 4K 下的严格视口内边界 clamp；`background.ts` 新增本地视口尺寸守卫 `syncPopoversOnViewportChange`（每 1.2s 检测 `(vw, vh)` 变更，0 服务端流量），窗口缩放/分屏后自动将 Clippy 与底部动作栏重锚贴回当前视口；`ClippyAssistant.tsx` 缓存展开尺寸、`BottomActionBar.tsx` 维护 `mzb_bottom_hud_alive`。
  - **换位掩护真实坐标互换 + 枪反近战反击 + 高台近战**：`BottomActionBar.tsx` `team_tactical_swap` 改由 OBR `drafts` 实时读取坐标互换、套用 `withObrRetry`、同步刷新同伴 HUD 并在日志输出交换后格坐标与同名区分；`OpposedCombatModal.tsx` 守方反击接入 `gun_parry`（持已上膛单手枪/霰弹自动带射击技能、耗 1 弹、胜出无伤打断并挂 `dazed` 1 轮）并消除攻守双方「徒手」下拉重复；`gridMath.ts` 为高台近战高打低补齐 `+1` 奖励骰。
  - **撤回持械回滚 + 战技/近战自动优选触及目标 + Clippy 跑酷感知**：`actionStateMachine.ts` 扩展 `equippedHandsSnapshot` 与 `undoTurnActionWithHands` 使拔武撤回一并回滚手部状态；`BottomActionBar.tsx` 切到战技/近战子面板时自动从超距目标切换至触及内最近敌人；`clippyBrain.ts` 困难地形提示感知 `parkour_vault`；`architecture-guard.test.ts` 扩展至 15 条红线。
- **Batch 42（移动/借机全链路真机实测收口：5尺快步双向互斥 + 0HP禁借机 + sceneReady回填 + 横幅清理 + 窄屏避让）**：
  - **规则逻辑修复（P1）**：`actionStateMachine.ts` 将 `fiveFootStepUsed` 纳入 `isMoveLocked` 并禁用全部距离移动/二次移动/冲锋/奔跑/最小移动（非距离移动仍可用）；`BottomActionBar.tsx` `triggerAoOFromAction` 实时查询 OBR 最新 HP/状态过滤阵亡/失能单位，`OpposedCombatModal.tsx` 新增 `attackerIncapacitatedForAoO` 硬门禁彻底杜绝 0 HP 死尸执行借机攻击。
  - **状态同步与防重修复（P2）**：`useExtensionStore.ts` 在 `onMetadataChange`/`items.onChange` 及 1.2s 兜底重检中自动回填 `sceneReady: true`，根除侧栏地形/刷新全场条按钮偶发永久 `disabled`；`handEquipment.ts` 新增 `isUnarmedWeaponProfile` 统一去重 `OpposedCombatModal` 徒手下拉与 `BottomActionBar` 冲锋子栏 `[未拔出]` 徒手按钮；`BottomActionBar.tsx` 在切单位/切回合/迎击刹车后自动清空 `[迎击冲锋拦截]` 与 `[借机已触发]` 横幅；`turnSettlement.ts` 为 `advanceCombatTurn` 加 `advanceTurnInFlight` 防连点锁避免 CRDT 并发冲突。
  - **细节打磨（P3）**：`uiScale.ts` 在 `vw < 760` 极窄半屏自动抬高紧凑 Clippy 避开底栏最右列；`background.ts` `SoulsStatusBanner` 优先展示名册角色名而非素材原名；`moveTool.ts` 在起脚 0 格即被借机绊摔/擒抱截停时补扣 `moveUsed`；`architecture-guard.test.ts` 扩展至 16 条红线。
  - **Batch 42b 收尾与 Bonzi 移除（`bcfe853` / `44842eb`）**：补齐 `BottomActionBar.tsx` 跨回合清理 `pendingPostAoOAttack`、`ActionLampBar.tsx` `5尺快步` 后禁用 `路径移动`、`OpposedCombatModal.tsx` 任意借机类型联动 0 HP 禁借机、`background.ts` 视口缩放 `close→40ms→open` 强制重锚 Clippy；按用户要求彻底移除 Bonzi 彩蛋相关代码、样式与 `public/clippy/bonzi/` 素材。
- **Batch 43（盲区 #1~#7 全量真机联机实测 + 17 张 NumPy 像素掉落物重绘 + 全链路缺陷闭环：`8cd4d8f` ~ 最新）**：
  - **极窄半屏定位与按钮统一（`8cd4d8f`）**：`background.ts` `openBottomHudPopover`/`openClippyPopover` 补齐 `anchorReference: 'POSITION'`，修复 `640×700` 半屏 Clippy 未上移避底栏（复验 18px 净空 0 遮挡）；统一 `.accent`/`.danger` 禁用态灰字样式。
  - **光照/手电/夜视仪/灭火生蒸汽闭环（`7bbe210` / `ec26fb9`）**：丢手电继承手持罗盘朝向；关闭夜视仪同步解除过载目盲并隐藏 IR 按钮；新增 `fireExtinguish.ts` 实现 `火遇积水` 与 `+灭火器` 真删火海+原位生成 20% 隐蔽蒸汽区；`parasiticAdapter.ts` 排除 `HP条:fog` 附件防误匹配；`handEquipment.ts` 与 `InventoryModal.tsx` 自愈/清理丢弃背包道具的脏手槽 ID。
  - **17 张 NumPy 32×32→128×128 像素掉落物重绘与缩放修复（`af32bb3`）**：新增 `scripts/generate_drop_icons.py` 重绘全品类 17 张掉落物（含朝正东对齐光锥的亮/灭手电、照明弹、打火机、头灯、夜视仪、急救包、灭火器、手铐、麻绳与全系武器）；修复 `droppedWeapons.ts` 错乘 `safeDpi / 64` 导致图标大至 1.27 格的 Bug，改为 `0.38~0.55` 格精确缩放并补齐 `tests/dropped-weapons.test.ts`。
  - **盲区 #4~#7 实测与全链路加固（`a0a5527` / `a72ad05` / 本次）**：`ModalRouter.tsx` 濒死检定投完即锁防无限重投、`光荣谢幕` 真落盘 `dead` 阵亡态与邻接纠缠/援助并自动跳过阵亡 PC（`turnSettlement.ts`、`initiativeBlocks.ts`、`AggroCheckModal.tsx`）；`SurpriseCheckModal.tsx` 全链路 `patchSceneCombat` + `busy` 串行锁防 OBR JSON-Patch 竞态；`InitiativeTracker.tsx` 移除 `准备插队已结算` 误判残留 `插队` 按钮；`actionStateMachine.ts` 突袭轮耗标准动作同步锁定 `路径移动`；`BottomActionBar.tsx` 隐藏动物压力条、修复 `handleDropCarriedAlly`（`delete d.attachedTo` + `delete carryingAlly` + 重试防卡死）及 `handleUndo` 同步解绑携行队友；`handEquipment.ts` `isUnarmedWeaponProfile` 放行动物天生武器（`撕咬` 等）；`storage.ts` 16 KB 裁剪清理过期向导快照；补齐红线 17 与 `tests/blindspot7-xlsx-and-storage.test.ts`（24 个测试文件 / 146 条测试全绿）。

## 4. 后续待办清单（Backlog）
- 可选进阶（第 3 层体检）：如后续需要自动点测 React 弹窗/按钮交互与布局，可增加开发模式 `?sandbox=1` 离屏 Mock OBR 入口并接入 Playwright UI 端到端冒烟脚本。
- 持续维护 `tests/architecture-guard.test.ts` 与 `tests/combat-e2e-simulation.test.ts`：后续每新增专长、伤害入口或跨回合机制，均同步补充虚拟沙盒剧本与红线守护。