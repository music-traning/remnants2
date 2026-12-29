import type {
  BossUniquePassiveId,
  MemoryCategory,
  MemoryPassive,
  PassiveId,
  Phase1PassiveId,
  Rarity,
  ResonanceDefinition,
  ResonanceId,
  RngFn,
  ToneTag,
} from '../types/gameV2';

/**
 * 汎用パッシブ全20種（設計書 3 確定スペック準拠）
 */
export const ALL_PASSIVES: Record<PassiveId, MemoryPassive> = {
  // 1
  CURSE_DMG_AMP: {
    id: 'CURSE_DMG_AMP',
    nameKey: 'passive.CURSE_DMG_AMP.name',
    descKey: 'passive.CURSE_DMG_AMP.desc',
    trigger: 'ON_BEFORE_ATTACK',
    value: 0.3, // 呪い記憶数 × AddBucket +0.30（最大 +1.80）
    maxTriggersPerTurn: 1,
  },
  // 2
  CURSE_TO_ATK: {
    id: 'CURSE_TO_ATK',
    nameKey: 'passive.CURSE_TO_ATK.name',
    descKey: 'passive.CURSE_TO_ATK.desc',
    trigger: 'ON_CURSE_TICK',
    value: 1.5, // 呪い自傷ダメージの150%を次ターン EffATK に加算
    maxTriggersPerTurn: 1,
  },
  // 3
  CURSE_REFLECT: {
    id: 'CURSE_REFLECT',
    nameKey: 'passive.CURSE_REFLECT.name',
    descKey: 'passive.CURSE_REFLECT.desc',
    trigger: 'ON_CURSE_TICK',
    value: 2.0, // 呪い自傷ダメージの200%を敵へ固定ダメージ
    maxTriggersPerTurn: 1,
  },
  // 4
  CURSE_VESSEL: {
    id: 'CURSE_VESSEL',
    nameKey: 'passive.CURSE_VESSEL.name',
    descKey: 'passive.CURSE_VESSEL.desc',
    trigger: 'PASSIVE_STAT',
    value: 0.12, // 呪い記憶1つにつき maxHP +12%（魔法回復量 -10%）
    maxTriggersPerTurn: 1,
  },
  // 5
  INVERT_NEGATIVES: {
    id: 'INVERT_NEGATIVES',
    nameKey: 'passive.INVERT_NEGATIVES.name',
    descKey: 'passive.INVERT_NEGATIVES.desc',
    trigger: 'PASSIVE_STAT',
    value: 0.35, // HP 35%以下の時、全装備記憶のマイナス補正をプラス反転
    maxTriggersPerTurn: 1,
  },
  // 6
  LOW_HP_AMP: {
    id: 'LOW_HP_AMP',
    nameKey: 'passive.LOW_HP_AMP.name',
    descKey: 'passive.LOW_HP_AMP.desc',
    trigger: 'ON_BEFORE_ATTACK',
    value: 0.012, // 減少HP割合1%につき AddBucket +0.012
    maxTriggersPerTurn: 1,
  },
  // 7
  GLASS_CANNON: {
    id: 'GLASS_CANNON',
    nameKey: 'passive.GLASS_CANNON.name',
    descKey: 'passive.GLASS_CANNON.desc',
    trigger: 'PASSIVE_STAT',
    value: 0.45, // 最終DEF -40%、常時 AddBucket +0.45
    maxTriggersPerTurn: 1,
  },
  // 8
  EN_SACRIFICE: {
    id: 'EN_SACRIFICE',
    nameKey: 'passive.EN_SACRIFICE.name',
    descKey: 'passive.EN_SACRIFICE.desc',
    trigger: 'ON_BEFORE_ATTACK',
    value: 0.35, // 手持ちEn max(5, depth*5) 消費で AddBucket +0.35
    maxTriggersPerTurn: 1,
  },
  // 9
  EVADE_AUTO_CAST: {
    id: 'EVADE_AUTO_CAST',
    nameKey: 'passive.EVADE_AUTO_CAST.name',
    descKey: 'passive.EVADE_AUTO_CAST.desc',
    trigger: 'ON_EVADE',
    value: 0.8, // 回避時、装備中 MagicAttack をMP0発動（無ければ ATK×0.8 反撃）
    maxTriggersPerTurn: 1,
  },
  // 10
  EVADE_CRIT_STACK: {
    id: 'EVADE_CRIT_STACK',
    nameKey: 'passive.EVADE_CRIT_STACK.name',
    descKey: 'passive.EVADE_CRIT_STACK.desc',
    trigger: 'ON_EVADE',
    value: 0.1, // 回避ごとに戦闘中クリ率 +10% 累積（最大 +40%）
    maxTriggersPerTurn: 1,
  },
  // 11
  CRIT_DEF_BREAK: {
    id: 'CRIT_DEF_BREAK',
    nameKey: 'passive.CRIT_DEF_BREAK.name',
    descKey: 'passive.CRIT_DEF_BREAK.desc',
    trigger: 'ON_CRITICAL',
    value: 2, // クリティカル時、敵に vulnerableTurns = 2 付与
    maxTriggersPerTurn: 1,
  },
  // 12
  CRIT_LIFESTEAL: {
    id: 'CRIT_LIFESTEAL',
    nameKey: 'passive.CRIT_LIFESTEAL.name',
    descKey: 'passive.CRIT_LIFESTEAL.desc',
    trigger: 'ON_CRITICAL',
    value: 0.12, // クリティカル時、最終与ダメの12% HP回復
    maxTriggersPerTurn: 1,
  },
  // 13
  GUARD_REFLECT: {
    id: 'GUARD_REFLECT',
    nameKey: 'passive.GUARD_REFLECT.name',
    descKey: 'passive.GUARD_REFLECT.desc',
    trigger: 'ON_GUARD',
    value: 1.5, // 防御軽減ダメージの150%を敵へ固定反撃
    maxTriggersPerTurn: 1,
  },
  // 14
  GUARD_NEXT_AMP: {
    id: 'GUARD_NEXT_AMP',
    nameKey: 'passive.GUARD_NEXT_AMP.name',
    descKey: 'passive.GUARD_NEXT_AMP.desc',
    trigger: 'ON_GUARD',
    value: 0.6, // 「耐える」実行時、次ターン攻撃に AddBucket +0.60
    maxTriggersPerTurn: 1,
  },
  // 15
  GUARD_RECOVERY: {
    id: 'GUARD_RECOVERY',
    nameKey: 'passive.GUARD_RECOVERY.name',
    descKey: 'passive.GUARD_RECOVERY.desc',
    trigger: 'ON_GUARD',
    value: 0.25, // 防御時MP回復 10%→25%＋HP最大値の8%回復
    maxTriggersPerTurn: 1,
  },
  // 16
  DEF_TO_ATK: {
    id: 'DEF_TO_ATK',
    nameKey: 'passive.DEF_TO_ATK.name',
    descKey: 'passive.DEF_TO_ATK.desc',
    trigger: 'PASSIVE_STAT',
    value: 0.35, // 現在DEFの35%を常時 EffATK に加算
    maxTriggersPerTurn: 1,
  },
  // 17
  HIT_MP_DRAIN: {
    id: 'HIT_MP_DRAIN',
    nameKey: 'passive.HIT_MP_DRAIN.name',
    descKey: 'passive.HIT_MP_DRAIN.desc',
    trigger: 'ON_AFTER_ATTACK',
    value: 5, // 通常攻撃ヒット時 MP +5（クリ時 +12）
    maxTriggersPerTurn: 1,
  },
  // 18
  SPELL_EFFICIENT: {
    id: 'SPELL_EFFICIENT',
    nameKey: 'passive.SPELL_EFFICIENT.name',
    descKey: 'passive.SPELL_EFFICIENT.desc',
    trigger: 'PASSIVE_STAT',
    value: 0.25, // 魔法消費MP -30%、魔法威力・回復 +25%
    maxTriggersPerTurn: 1,
  },
  // 19
  MP_OVERFLOW: {
    id: 'MP_OVERFLOW',
    nameKey: 'passive.MP_OVERFLOW.name',
    descKey: 'passive.MP_OVERFLOW.desc',
    trigger: 'ON_BEFORE_ATTACK',
    value: 4, // MP90%以上で攻撃時、現在MPの半分消費し 消費MP×4 を FlatBonus
    maxTriggersPerTurn: 1,
  },
  // 20
  GLITCH_DEF_SWAP: {
    id: 'GLITCH_DEF_SWAP',
    nameKey: 'passive.GLITCH_DEF_SWAP.name',
    descKey: 'passive.GLITCH_DEF_SWAP.desc',
    trigger: 'ON_BEFORE_ATTACK',
    value: 2.5, // 20%の確率で Base = max(Base, floor(EnemyDEF * 2.5))
    maxTriggersPerTurn: 1,
  },
};

export const ALL_PASSIVE_LIST: readonly MemoryPassive[] = Object.values(ALL_PASSIVES);

/**
 * 深度30ラスボス『失われた「俺」の影』ドロップ『俺が失った記憶』専用固有パッシブ
 */
export const BOSS_UNIQUE_PASSIVES: Record<BossUniquePassiveId, MemoryPassive> = {
  REMNANT_OVERDRIVE: {
    id: 'REMNANT_OVERDRIVE',
    nameKey: 'passive.REMNANT_OVERDRIVE.name',
    descKey: 'passive.REMNANT_OVERDRIVE.desc',
    trigger: 'ON_CURSE_TICK',
    value: 3.5, // AddBucket上限 2.50 -> 3.50 解放 ＋ 呪い自傷100%を敵へ固定反射
    maxTriggersPerTurn: 1,
  },
};

/**
 * Phase 1 互換エクスポート（初期パッシブ6種）
 */
export const PHASE1_PASSIVES: Record<Phase1PassiveId, MemoryPassive> = {
  CURSE_DMG_AMP: ALL_PASSIVES.CURSE_DMG_AMP,
  INVERT_NEGATIVES: ALL_PASSIVES.INVERT_NEGATIVES,
  EVADE_AUTO_CAST: ALL_PASSIVES.EVADE_AUTO_CAST,
  GUARD_REFLECT: ALL_PASSIVES.GUARD_REFLECT,
  GUARD_NEXT_AMP: ALL_PASSIVES.GUARD_NEXT_AMP,
  GLITCH_DEF_SWAP: ALL_PASSIVES.GLITCH_DEF_SWAP,
};

export const PHASE1_PASSIVE_LIST: readonly MemoryPassive[] = Object.values(PHASE1_PASSIVES);

/**
 * 記憶の共鳴（セット効果 5種）
 */
export const RESONANCES: Record<ResonanceId, ResonanceDefinition> = {
  RES_SLAUGHTER: {
    id: 'RES_SLAUGHTER',
    nameKey: 'resonance.RES_SLAUGHTER.name',
    descKey: 'resonance.RES_SLAUGHTER.desc',
  },
  RES_ECHO: {
    id: 'RES_ECHO',
    nameKey: 'resonance.RES_ECHO.name',
    descKey: 'resonance.RES_ECHO.desc',
  },
  RES_FORTRESS: {
    id: 'RES_FORTRESS',
    nameKey: 'resonance.RES_FORTRESS.name',
    descKey: 'resonance.RES_FORTRESS.desc',
  },
  RES_KARMA: {
    id: 'RES_KARMA',
    nameKey: 'resonance.RES_KARMA.name',
    descKey: 'resonance.RES_KARMA.desc',
  },
  RES_GLITCH: {
    id: 'RES_GLITCH',
    nameKey: 'resonance.RES_GLITCH.name',
    descKey: 'resonance.RES_GLITCH.desc',
  },
};

const RARE_OR_HIGHER: ReadonlySet<Rarity> = new Set(['Rare', 'Epic', 'Legendary']);

export interface PassiveRollContext {
  category: MemoryCategory;
  rarity: Rarity;
  toneTag: ToneTag;
  hasCurse: boolean;
}

/**
 * 記憶のカテゴリ・レアリティ・ToneTag・呪い状態に応じて、
 * 全20種から仕様書の付与傾向に沿って1つ抽選する。
 */
export function rollPassiveV2(
  context: PassiveRollContext,
  rng: RngFn,
): MemoryPassive {
  const weighted: Array<{ passive: MemoryPassive; weight: number }> = [];
  const push = (id: PassiveId, weight: number) => {
    weighted.push({ passive: ALL_PASSIVES[id], weight });
  };

  // 呪い系（1〜4）
  if (context.hasCurse || context.category === 'Physical') {
    push('CURSE_DMG_AMP', context.hasCurse ? 3 : 1);
  }
  if (context.hasCurse) {
    push('CURSE_TO_ATK', 3); // 呪い限定
  }
  if (context.hasCurse || context.category === 'Magic') {
    push('CURSE_REFLECT', context.hasCurse ? 3 : 1);
  }
  if (context.hasCurse || context.category === 'Healing') {
    push('CURSE_VESSEL', context.hasCurse ? 3 : 1);
  }

  // 背水・汎用火力系（5〜8）
  if (RARE_OR_HIGHER.has(context.rarity)) {
    push('INVERT_NEGATIVES', 2);
  }
  if (context.category === 'Physical') {
    push('LOW_HP_AMP', 2);
    push('CRIT_DEF_BREAK', 2);
  }
  if (context.category === 'Physical' || context.category === 'Magic') {
    push('GLASS_CANNON', 2);
  }
  if (context.category === 'Support' || context.category === 'Physical') {
    push('EN_SACRIFICE', 2);
  }

  // 回避・クリティカル系（9〜12）
  if (context.category === 'Magic' || context.category === 'Support') {
    push('EVADE_AUTO_CAST', 2);
    push('HIT_MP_DRAIN', 2);
  }
  if (context.category === 'Support') {
    push('EVADE_CRIT_STACK', 3);
  }
  if (context.category === 'Physical' || context.category === 'Healing') {
    push('CRIT_LIFESTEAL', 2);
  }

  // 防御系（13〜16）
  if (context.category === 'Defense') {
    push('GUARD_REFLECT', 3);
    push('DEF_TO_ATK', 3);
  }
  if (context.category === 'Defense' || context.category === 'Physical') {
    push('GUARD_NEXT_AMP', 2);
  }
  if (context.category === 'Healing' || context.category === 'Defense') {
    push('GUARD_RECOVERY', 2);
  }

  // 魔導系（17〜19）
  if (context.category === 'Magic' || context.category === 'Healing') {
    push('SPELL_EFFICIENT', 2);
  }
  if (context.category === 'Magic') {
    push('MP_OVERFLOW', 2);
  }

  // Meta限定（20）
  if (context.toneTag === 'Meta') {
    push('GLITCH_DEF_SWAP', 4);
  }

  const pool =
    weighted.length > 0
      ? weighted
      : [{ passive: ALL_PASSIVES.GUARD_NEXT_AMP, weight: 1 }];

  const totalWeight = pool.reduce((sum, entry) => sum + entry.weight, 0);
  const roll = rng() * totalWeight;
  let acc = 0;
  for (const entry of pool) {
    acc += entry.weight;
    if (roll < acc) {
      return { ...entry.passive };
    }
  }
  return { ...pool[pool.length - 1]!.passive };
}

// 既存コード互換エイリアス
export const rollPhase1Passive = rollPassiveV2;
