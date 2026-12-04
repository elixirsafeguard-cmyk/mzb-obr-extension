import OBR from '@owlbear-rodeo/sdk';
import type { AggroEventKind, AggroEventRecord } from '../types/metadata';
import { extractSceneCombat, writeSceneCombat } from './storage';

const MAX_AGGRO_EVENTS = 60;

export interface NewAggroEventInput {
  actorTokenId: string;
  actorName: string;
  targetTokenId?: string;
  targetName?: string;
  kind: AggroEventKind;
  amount: number;
  summary: string;
}

export async function recordAggroEventsBatch(
  inputs: NewAggroEventInput[]
): Promise<void> {
  if (!OBR.isAvailable || inputs.length === 0) return;
  try {
    const ready = await OBR.scene.isReady();
    if (!ready) return;
    const meta = await OBR.scene.getMetadata();
    const combat = extractSceneCombat(meta);
    if (!combat.active) return;

    const now = Date.now();
    const newItems: AggroEventRecord[] = inputs.map((inp, idx) => ({
      id: `ag_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      ts: now + idx,
      round: combat.round,
      actorTokenId: inp.actorTokenId,
      actorName: inp.actorName,
      targetTokenId: inp.targetTokenId,
      targetName: inp.targetName,
      kind: inp.kind,
      amount: inp.amount,
      summary: inp.summary,
    }));

    const prev = combat.aggroEvents ?? [];
    const merged = [...prev, ...newItems].slice(-MAX_AGGRO_EVENTS);
    await writeSceneCombat({
      ...combat,
      aggroEvents: merged,
    });
  } catch {
    // 非关键辅助采集，静默兜底不影响主流程
  }
}

export async function recordAggroEvent(input: NewAggroEventInput): Promise<void> {
  await recordAggroEventsBatch([input]);
}
