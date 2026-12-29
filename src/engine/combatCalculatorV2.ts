import type {
  EffectiveStats,
  MemoryItemV2,
  MemoryPassive,
  PlayerV2,
  ResonanceId,
  RngFn,
  Spell,
} from '../types/gameV2';

// --- バランス定数（設計書 3準拠） ---
export const ADD_BUCKET_CAP = 2.5;
export const OVERDRIVE_ADD_BUCKET_CAP = 3.5;
export const REMNANT_OVERDRIVE_REFLECT_MULTIPLIER = 1.0;
export const CURSE_DMG_AMP_PER_CURSE = 0.3;
export const CURSE_DMG_AMP_MAX = 1.8;
export const CURSE_TO_ATK_MULTIPLIER = 1.5;
export const CURSE_REFLECT_MULTIPLIER = 2.0;
export const CURSE_VESSEL_HP_PER_CURSE = 0.12;
export const CURSE_VESSEL_HEAL_PENALTY = 0.1;

export const INVERT_NEGATIVES_HP_THRESHOLD = 0.35;
export const LOW_HP_AMP_PER_PERCENT = 0.012;
export const GLASS_CANNON_DEF_MULTIPLIER = 0.6;
export const GLASS_CANNON_ADD_BONUS = 0.45;
export const EN_SACRIFICE_ADD_BONUS = 0.35;

export const EVADE_AUTO_CAST_FALLBACK_MULTIPLIER = 0.8;
export const EVADE_CRIT_STACK_STEP = 0.1;
export const EVADE_CRIT_STACK_MAX = 0.4;

export const CRIT_DEF_BREAK_TURNS = 2;
export const CRIT_LIFESTEAL_RATIO = 0.12;

export const GUARD_REFLECT_MULTIPLIER = 1.5;
export const GUARD_NEXT_AMP_BONUS = 0.6;
export const GUARD_RECOVERY_MP_RATIO = 0.25;
export const GUARD_RECOVERY_HP_RATIO = 0.08;
export const DEF_TO_ATK_RATIO = 0.35;

export const HIT_MP_DRAIN_NORMAL = 5;
export const HIT_MP_DRAIN_CRIT = 12;
export const SPELL_EFFICIENT_MP_MULTIPLIER = 0.7;
export const SPELL_EFFICIENT_POWER_BONUS = 0.25;
export const MP_OVERFLOW_THRESHOLD = 0.9;
export const MP_OVERFLOW_FLAT_MULTIPLIER = 4;

export const GLITCH_DEF_SWAP_CHANCE = 0.2;
export const GLITCH_DEF_SWAP_MULTIPLIER = 2.5;

// --- 共鳴定数 ---
export const RES_SLAUGHTER_CRIT_MULTIPLIER = 2.2;
export const RES_SLAUGHTER_HEAL_MULTIPLIER = 0.7;
export const RES_ECHO_CHANCE = 0.3;
export const RES_FORTRESS_HEAL_RATIO = 0.15;
export const RES_KARMA_REFLECT_MULTIPLIER = 3.0;

export const BASE_CRIT_RATE = 0.05;
export const MAX_CRIT_RATE = 0.75;
export const BASE_CRIT_MULTIPLIER = 1.5;
export const VULNERABLE_DAMAGE_MULTIPLIER = 1.25;
export const VULNERABLE_DEF_MULTIPLIER = 0.8;

export const BASE_EVADE_CAP = 0.35;
export const ABSOLUTE_EVADE_CAP = 0.6;

export const BUFF_STAT_MULTIPLIER = 1.3;
export const GLITCH_DEBUFF_MULTIPLIER = 0.8;
export const RETURN_SPELL_MP_COST = 50;

export interface BaseCombatStats {
  attack: number;
  defense: number;
  speed: number;
}

/**
 * レベルに基づく基礎戦闘ステータス
 */
export function getBaseCombatStatsForLevel(level: number): BaseCombatStats {
  const lv = Math.max(1, Math.floor(level));
  return {
    attack: 10 + (lv - 1) * 3,
    defense: 5 + (lv - 1) * 2,
    speed: 10 + (lv - 1) * 2,
  };
}

/**
 * 指定ターンにおいて記憶が封印中かどうかを判定する。
 * isSealedUntilTurn >= currentTurn の間は封印扱い。
 */
export function isMemorySealed(memory: MemoryItemV2, currentTurn: number): boolean {
  return (
    memory.isSealedUntilTurn !== undefined &&
    currentTurn <= memory.isSealedUntilTurn
  );
}

/**
 * 封印されていない装備中記憶一覧を返す。
 */
export function getUnsealedMemories(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): MemoryItemV2[] {
  return installedMemories.filter((m) => !isMemorySealed(m, currentTurn));
}

/**
 * パッシブ運用鉄則1: 同一 passive.id の重複禁止。
 * 封印中でない装備記憶から、同一IDを1つに重複排除した有効パッシブ一覧を返す。
 */
export function getActivePassives(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): MemoryPassive[] {
  const seen = new Set<string>();
  const active: MemoryPassive[] = [];

  for (const memory of installedMemories) {
    if (isMemorySealed(memory, currentTurn)) continue;
    if (!memory.passive) continue;
    if (seen.has(memory.passive.id)) continue;

    seen.add(memory.passive.id);
    active.push(memory.passive);
  }

  return active;
}

export function hasActivePassive(
  activePassives: readonly MemoryPassive[],
  passiveId: string,
): boolean {
  return activePassives.some((p) => p.id === passiveId);
}

export function getActivePassive(
  activePassives: readonly MemoryPassive[],
  passiveId: string,
): MemoryPassive | undefined {
  return activePassives.find((p) => p.id === passiveId);
}

/**
 * AddBucket 上限を算出する（通常 2.50、固有パッシブ REMNANT_OVERDRIVE 装備時は 3.50）
 */
export function getEffectiveAddBucketCap(
  activePassives: readonly MemoryPassive[],
): number {
  return hasActivePassive(activePassives, 'REMNANT_OVERDRIVE')
    ? OVERDRIVE_ADD_BUCKET_CAP
    : ADD_BUCKET_CAP;
}

/**
 * 記憶の共鳴（セット効果 5種）を判定する。
 * 封印中の記憶はカウントから除外される。
 */
export function getActiveResonances(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): ResonanceId[] {
  const unsealed = getUnsealedMemories(installedMemories, currentTurn);
  let physical = 0;
  let magic = 0;
  let defense = 0;
  let healing = 0;
  let support = 0;
  let cursed = 0;
  let meta = 0;

  for (const m of unsealed) {
    switch (m.category) {
      case 'Physical':
        physical += 1;
        break;
      case 'Magic':
        magic += 1;
        break;
      case 'Defense':
        defense += 1;
        break;
      case 'Healing':
        healing += 1;
        break;
      case 'Support':
        support += 1;
        break;
    }
    if (m.hasCurse) cursed += 1;
    if (m.toneTag === 'Meta') meta += 1;
  }

  const active: ResonanceId[] = [];
  if (physical >= 3) active.push('RES_SLAUGHTER');
  if (magic >= 2 && support >= 1) active.push('RES_ECHO');
  if (defense >= 2 && healing >= 1) active.push('RES_FORTRESS');
  if (cursed >= 3) active.push('RES_KARMA');
  if (meta >= 2) active.push('RES_GLITCH');

  return active;
}

export function hasActiveResonance(
  activeResonances: readonly ResonanceId[],
  resonanceId: ResonanceId,
): boolean {
  return activeResonances.includes(resonanceId);
}

/**
 * パッシブ運用鉄則2: 1ターン1回上限（maxTriggersPerTurn、原則1）の判定。
 */
export function canTriggerPassiveThisTurn(
  passive: MemoryPassive,
  turnTriggeredPassives: Readonly<Record<string, number>>,
): boolean {
  const limit = passive.maxTriggersPerTurn ?? 1;
  const used = turnTriggeredPassives[passive.id] ?? 0;
  return used < limit;
}

export interface EffectiveStatsOptions {
  currentTurn?: number;
  currentStep?: number;
  tempDisableNegatives?: boolean;
  tempMaxHpPenaltyRatio?: number;
  glitchDebuffActive?: boolean;
  curseBonusAttack?: number;
  baseStatsOverride?: Partial<BaseCombatStats>;
}

/**
 * プレイヤーの実効ステータスを算出する。
 * - INVERT_NEGATIVES（逆転の器）: HP 35%以下でマイナス補正をプラス反転
 * - CURSE_VESSEL（歪んだ器）: 呪い記憶1つにつき maxHP +12%
 * - GLASS_CANNON（脆き凶刃）: 最終 DEF -40%
 * - DEF_TO_ATK（鋼の質量）: 現在 DEF の 35% を EffATK に加算
 * - CURSE_TO_ATK（痛覚の転倒）: curseBonusAttack を EffATK に加算
 */
export function calculateEffectiveStats(
  player: PlayerV2,
  options: EffectiveStatsOptions = {},
): EffectiveStats {
  const currentTurn = options.currentTurn ?? 0;
  const currentStep = options.currentStep ?? 0;
  const unsealed = getUnsealedMemories(player.installedMemories, currentTurn);
  const activePassives = getActivePassives(player.installedMemories, currentTurn);
  const cursedCount = unsealed.filter((m) => m.hasCurse).length;

  // 反転判定用の基準MaxHPを先に算出（循環参照を避ける）
  const rawHpMod = unsealed.reduce((sum, m) => sum + (m.statModifiers.maxHP ?? 0), 0);
  let rawMaxHP = Math.max(1, player.maxHP + rawHpMod);
  if (hasActivePassive(activePassives, 'CURSE_VESSEL') && cursedCount > 0) {
    rawMaxHP = Math.floor(
      (rawMaxHP * (100 + cursedCount * Math.round(CURSE_VESSEL_HP_PER_CURSE * 100))) /
        100,
    );
  }
  const hpRatio = player.currentHP / Math.max(1, rawMaxHP);

  const invertNegativesActive =
    hasActivePassive(activePassives, 'INVERT_NEGATIVES') &&
    hpRatio <= INVERT_NEGATIVES_HP_THRESHOLD;

  const resolveModifier = (value: number | undefined): number => {
    if (value === undefined) return 0;
    if (value < 0) {
      if (invertNegativesActive) return Math.abs(value);
      if (options.tempDisableNegatives) return 0;
    }
    return value;
  };

  const levelBase = getBaseCombatStatsForLevel(player.level);
  let maxHP = player.maxHP;
  let maxMP = player.maxMP;
  let attack = options.baseStatsOverride?.attack ?? levelBase.attack;
  let defense = options.baseStatsOverride?.defense ?? levelBase.defense;
  let speed = options.baseStatsOverride?.speed ?? levelBase.speed;

  for (const memory of unsealed) {
    maxHP += resolveModifier(memory.statModifiers.maxHP);
    maxMP += resolveModifier(memory.statModifiers.maxMP);
    attack += resolveModifier(memory.statModifiers.attack);
    defense += resolveModifier(memory.statModifiers.defense);
    speed += resolveModifier(memory.statModifiers.speed);
  }

  // CURSE_VESSEL: 呪い記憶1つにつき maxHP +12%
  if (hasActivePassive(activePassives, 'CURSE_VESSEL') && cursedCount > 0) {
    maxHP = Math.floor(
      (maxHP * (100 + cursedCount * Math.round(CURSE_VESSEL_HP_PER_CURSE * 100))) /
        100,
    );
  }

  if (options.tempMaxHpPenaltyRatio && options.tempMaxHpPenaltyRatio > 0) {
    maxHP = Math.floor(maxHP * (1 - options.tempMaxHpPenaltyRatio));
  }

  if (player.buffs.attackExpiresAtStep > currentStep) {
    attack = Math.floor(attack * BUFF_STAT_MULTIPLIER);
  }
  if (player.buffs.defenseExpiresAtStep > currentStep) {
    defense = Math.floor(defense * BUFF_STAT_MULTIPLIER);
  }
  if (player.buffs.speedExpiresAtStep > currentStep) {
    speed = Math.floor(speed * BUFF_STAT_MULTIPLIER);
  }

  if (options.glitchDebuffActive) {
    attack = Math.floor(attack * GLITCH_DEBUFF_MULTIPLIER);
    defense = Math.floor(defense * GLITCH_DEBUFF_MULTIPLIER);
  }

  // GLASS_CANNON: 最終DEF -40%
  if (hasActivePassive(activePassives, 'GLASS_CANNON')) {
    defense = Math.floor(defense * GLASS_CANNON_DEF_MULTIPLIER);
  }

  const finalDefense = Math.max(0, Math.floor(defense));

  // DEF_TO_ATK: 現在DEFの35%を常時 EffATK に加算
  if (hasActivePassive(activePassives, 'DEF_TO_ATK') && finalDefense > 0) {
    attack += Math.floor(finalDefense * DEF_TO_ATK_RATIO);
  }

  // CURSE_TO_ATK: 前ターンの呪い自傷由来ボーナス
  if (options.curseBonusAttack && options.curseBonusAttack > 0) {
    attack += Math.floor(options.curseBonusAttack);
  }

  return {
    maxHP: Math.max(1, Math.floor(maxHP)),
    maxMP: Math.max(0, Math.floor(maxMP)),
    attack: Math.max(1, Math.floor(attack)),
    defense: finalDefense,
    speed: Math.max(1, Math.floor(speed)),
  };
}

/**
 * 魔法の消費MPを算出（Return は固定50、SPELL_EFFICIENT は -30%）
 */
export function calculateEffectiveSpellMpCost(
  spell: Spell,
  activePassives: readonly MemoryPassive[],
): number {
  if (spell.type === 'Return') {
    return RETURN_SPELL_MP_COST;
  }
  if (hasActivePassive(activePassives, 'SPELL_EFFICIENT')) {
    return Math.max(1, Math.floor(spell.mpCost * SPELL_EFFICIENT_MP_MULTIPLIER));
  }
  return spell.mpCost;
}

/**
 * 回復量の実効値算出:
 * - 魔法回復時: SPELL_EFFICIENT (+25%), CURSE_VESSEL (-10%)
 * - 全回復共通: RES_SLAUGHTER (-30%)
 */
export function calculateEffectiveHealAmount(
  baseHeal: number,
  activePassives: readonly MemoryPassive[],
  activeResonances: readonly ResonanceId[],
  isMagicHeal: boolean,
): number {
  if (baseHeal <= 0) return 0;
  let multiplier = 1.0;

  if (isMagicHeal) {
    if (hasActivePassive(activePassives, 'SPELL_EFFICIENT')) {
      multiplier += SPELL_EFFICIENT_POWER_BONUS;
    }
    if (hasActivePassive(activePassives, 'CURSE_VESSEL')) {
      multiplier -= CURSE_VESSEL_HEAL_PENALTY;
    }
  }

  if (hasActiveResonance(activeResonances, 'RES_SLAUGHTER')) {
    multiplier *= RES_SLAUGHTER_HEAL_MULTIPLIER;
  }

  return Math.max(1, Math.floor(baseHeal * Math.max(0.1, multiplier)));
}

/**
 * 回避率計算: 基本上限 35% (SPD * 0.5%)、バフ・パッシブ込み絶対上限 60%
 */
export function calculateEvadeChance(effSpeed: number, bonusEvade = 0): number {
  const baseEvade = Math.min(BASE_EVADE_CAP, Math.max(0, effSpeed) * 0.005);
  return Math.min(ABSOLUTE_EVADE_CAP, Math.max(0, baseEvade + bonusEvade));
}

/**
 * クリティカル率計算: 基本 5% + max(0, 攻撃SPD - 防御SPD) * 0.5%、絶対上限 75%
 */
export function calculateCritChance(
  attackerSpeed: number,
  defenderSpeed: number,
  bonusCrit = 0,
): number {
  const speedBonus = Math.max(0, attackerSpeed - defenderSpeed) * 0.005;
  return Math.min(MAX_CRIT_RATE, Math.max(0, BASE_CRIT_RATE + speedBonus + bonusCrit));
}

/**
 * 装備中（非封印）の呪い記憶数を数える。
 */
export function countUnsealedCursedMemories(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): number {
  return getUnsealedMemories(installedMemories, currentTurn).filter((m) => m.hasCurse)
    .length;
}

/**
 * 装備中（非封印）の呪い記憶による毎ターン自傷ダメージ合計を算出する。
 */
export function calculateCurseSlipDamage(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): number {
  return getUnsealedMemories(installedMemories, currentTurn).reduce(
    (sum, m) => (m.hasCurse ? sum + Math.max(0, m.curseDamagePerTurn) : sum),
    0,
  );
}

/**
 * EN_SACRIFICE の消費 En 計算: max(5, depth * 5)
 */
export function calculateEnSacrificeCost(depth: number): number {
  return Math.max(5, Math.floor(Math.max(0, depth)) * 5);
}

export interface PhysicalDamageInput {
  attackerAttack: number;
  enemyDefense: number;
  enemyVulnerableTurns: number;
  installedMemories: readonly MemoryItemV2[];
  currentTurn?: number;
  depth?: number;
  playerCurrentHP?: number;
  playerMaxHP?: number;
  playerCurrentMP?: number;
  playerMaxMP?: number;
  playerCurrentEn?: number;
  isCritical?: boolean;
  critMultiplierOverride?: number;
  resonanceMultiplier?: number;
  activeResonances?: readonly ResonanceId[];
  minFloor?: number;
  flatBonus?: number;
  guardNextAmpActive?: boolean;
  extraAddBucket?: number;
  turnTriggeredPassives?: Readonly<Record<string, number>>;
  rng?: RngFn;
}

export interface PhysicalDamageResult {
  finalDamage: number;
  base: number;
  rawAddBucket: number;
  cappedAddBucket: number;
  critMult: number;
  resonanceMult: number;
  vulnMult: number;
  minFloor: number;
  flatBonus: number;
  glitchDefSwapped: boolean;
  enConsumedBySacrifice: number;
  mpConsumedByOverflow: number;
  triggeredPassiveIds: string[];
}

/**
 * 4バケツ方式 物理ダメージ計算（プレイヤー → 敵）
 * FinalDamage = max(MinFloor, floor(Base * (1 + min(AddBucket, 2.50)) * CritMult * ResonanceMult * VulnMult)) + FlatBonus
 */
export function calculatePhysicalDamage(
  input: PhysicalDamageInput,
): PhysicalDamageResult {
  const currentTurn = input.currentTurn ?? 0;
  const turnTriggered = input.turnTriggeredPassives ?? {};
  const rng = input.rng ?? (() => 1);

  const isVulnerable = input.enemyVulnerableTurns > 0;
  const effectiveEnemyDef = Math.floor(
    input.enemyDefense * (isVulnerable ? VULNERABLE_DEF_MULTIPLIER : 1.0),
  );

  let base = Math.max(1, input.attackerAttack - effectiveEnemyDef);
  const activePassives = getActivePassives(input.installedMemories, currentTurn);
  const activeResonances =
    input.activeResonances ??
    getActiveResonances(input.installedMemories, currentTurn);
  const triggeredPassiveIds: string[] = [];

  // GLITCH_DEF_SWAP（境界エラー / ON_BEFORE_ATTACK）: 20%で Base = max(Base, floor(EnemyDEF * 2.5))
  let glitchDefSwapped = false;
  const glitchPassive = getActivePassive(activePassives, 'GLITCH_DEF_SWAP');
  if (glitchPassive && canTriggerPassiveThisTurn(glitchPassive, turnTriggered)) {
    if (rng() < GLITCH_DEF_SWAP_CHANCE) {
      const swappedBase = Math.floor(input.enemyDefense * GLITCH_DEF_SWAP_MULTIPLIER);
      base = Math.max(base, swappedBase);
      glitchDefSwapped = true;
      triggeredPassiveIds.push(glitchPassive.id);
    }
  }

  // AddBucket 集計（重複禁止済みの activePassives を使用）
  let rawAddBucket = input.extraAddBucket ?? 0;

  // GLASS_CANNON（脆き凶刃 / PASSIVE_STAT）: 常時 AddBucket +0.45
  if (hasActivePassive(activePassives, 'GLASS_CANNON')) {
    rawAddBucket += GLASS_CANNON_ADD_BONUS;
  }

  // CURSE_DMG_AMP（業火の受容 / ON_BEFORE_ATTACK）: 呪い記憶数 × +0.30（最大 +1.80）
  const curseAmpPassive = getActivePassive(activePassives, 'CURSE_DMG_AMP');
  if (curseAmpPassive && canTriggerPassiveThisTurn(curseAmpPassive, turnTriggered)) {
    const cursedCount = countUnsealedCursedMemories(
      input.installedMemories,
      currentTurn,
    );
    if (cursedCount > 0) {
      rawAddBucket += Math.min(
        CURSE_DMG_AMP_MAX,
        cursedCount * CURSE_DMG_AMP_PER_CURSE,
      );
      triggeredPassiveIds.push(curseAmpPassive.id);
    }
  }

  // LOW_HP_AMP（死線の研ぎ澄まし / ON_BEFORE_ATTACK）: 減少HP割合1%につき AddBucket +0.012
  const lowHpPassive = getActivePassive(activePassives, 'LOW_HP_AMP');
  if (
    lowHpPassive &&
    canTriggerPassiveThisTurn(lowHpPassive, turnTriggered) &&
    input.playerMaxHP !== undefined &&
    input.playerCurrentHP !== undefined &&
    input.playerMaxHP > 0 &&
    input.playerCurrentHP < input.playerMaxHP
  ) {
    const missingPct =
      ((input.playerMaxHP - Math.max(0, input.playerCurrentHP)) /
        input.playerMaxHP) *
      100;
    rawAddBucket += missingPct * LOW_HP_AMP_PER_PERCENT;
    triggeredPassiveIds.push(lowHpPassive.id);
  }

  // EN_SACRIFICE（買命の刃 / ON_BEFORE_ATTACK）: 手持ちEn max(5, depth*5) 消費で AddBucket +0.35
  let enConsumedBySacrifice = 0;
  const enSacrificePassive = getActivePassive(activePassives, 'EN_SACRIFICE');
  if (
    enSacrificePassive &&
    canTriggerPassiveThisTurn(enSacrificePassive, turnTriggered) &&
    input.playerCurrentEn !== undefined
  ) {
    const cost = calculateEnSacrificeCost(input.depth ?? 0);
    if (input.playerCurrentEn >= cost) {
      enConsumedBySacrifice = cost;
      rawAddBucket += EN_SACRIFICE_ADD_BONUS;
      triggeredPassiveIds.push(enSacrificePassive.id);
    }
  }

  // GUARD_NEXT_AMP（溜め込む憎悪）: 前ターン「耐える」で付与された +0.60
  if (input.guardNextAmpActive) {
    rawAddBucket += GUARD_NEXT_AMP_BONUS;
  }

  // MP_OVERFLOW（オーバーフロー / ON_BEFORE_ATTACK）: MP90%以上で現在MPの半分消費し 消費MP×4 を FlatBonus
  let mpConsumedByOverflow = 0;
  let flatBonus = input.flatBonus ?? 0;
  const mpOverflowPassive = getActivePassive(activePassives, 'MP_OVERFLOW');
  if (
    mpOverflowPassive &&
    canTriggerPassiveThisTurn(mpOverflowPassive, turnTriggered) &&
    input.playerMaxMP !== undefined &&
    input.playerCurrentMP !== undefined &&
    input.playerMaxMP > 0 &&
    input.playerCurrentMP / input.playerMaxMP >= MP_OVERFLOW_THRESHOLD
  ) {
    const spent = Math.floor(input.playerCurrentMP / 2);
    if (spent > 0) {
      mpConsumedByOverflow = spent;
      flatBonus += spent * MP_OVERFLOW_FLAT_MULTIPLIER;
      triggeredPassiveIds.push(mpOverflowPassive.id);
    }
  }

  const addBucketCap = getEffectiveAddBucketCap(activePassives);
  const cappedAddBucket = Math.min(Math.max(0, rawAddBucket), addBucketCap);

  // RES_SLAUGHTER: クリティカル倍率 1.5 -> 2.2
  const defaultCritMult = hasActiveResonance(activeResonances, 'RES_SLAUGHTER')
    ? RES_SLAUGHTER_CRIT_MULTIPLIER
    : BASE_CRIT_MULTIPLIER;
  const critMult = input.isCritical
    ? (input.critMultiplierOverride ?? defaultCritMult)
    : 1.0;

  const resonanceMult = input.resonanceMultiplier ?? 1.0;
  const vulnMult = isVulnerable ? VULNERABLE_DAMAGE_MULTIPLIER : 1.0;

  // RES_GLITCH: 最低保証ダメージを Math.max(1, depth * 10) へ書き換え
  const glitchMinFloor = hasActiveResonance(activeResonances, 'RES_GLITCH')
    ? Math.max(1, Math.floor(Math.max(0, input.depth ?? 0)) * 10)
    : 1;
  const minFloor = Math.max(input.minFloor ?? 1, glitchMinFloor);

  const scaled = Math.floor(
    base * (1 + cappedAddBucket) * critMult * resonanceMult * vulnMult,
  );
  const finalDamage = Math.max(minFloor, scaled) + flatBonus;

  return {
    finalDamage,
    base,
    rawAddBucket,
    cappedAddBucket,
    critMult,
    resonanceMult,
    vulnMult,
    minFloor,
    flatBonus,
    glitchDefSwapped,
    enConsumedBySacrifice,
    mpConsumedByOverflow,
    triggeredPassiveIds,
  };
}

export interface MagicDamageInput {
  memoryCost: number;
  playerLevel: number;
  playerMaxMP: number;
  enemyVulnerableTurns: number;
  spellBonus?: number;
  addBucket?: number;
  powerMultiplier?: number;
  activePassives?: readonly MemoryPassive[];
}

/**
 * 攻撃魔法ダメージ計算（MagicAttack）
 * MagicDamage = floor((cost * 55 + Lv * 6 + maxMP * 0.8) * (1 + SpellBonus + min(AddBucket, 2.50) * 0.5) * VulnMult)
 */
export function calculateMagicDamage(input: MagicDamageInput): number {
  const activePassives = input.activePassives ?? [];
  let spellBonus = input.spellBonus ?? 0;
  let rawAddBucket = input.addBucket ?? 0;

  if (hasActivePassive(activePassives, 'SPELL_EFFICIENT')) {
    spellBonus += SPELL_EFFICIENT_POWER_BONUS;
  }
  if (hasActivePassive(activePassives, 'GLASS_CANNON')) {
    rawAddBucket += GLASS_CANNON_ADD_BONUS;
  }

  const addBucketCap = getEffectiveAddBucketCap(activePassives);
  const cappedAddBucket = Math.min(Math.max(0, rawAddBucket), addBucketCap);
  const vulnMult =
    input.enemyVulnerableTurns > 0 ? VULNERABLE_DAMAGE_MULTIPLIER : 1.0;
  const powerMult = input.powerMultiplier ?? 1.0;

  const baseMagic =
    input.memoryCost * 55 + input.playerLevel * 6 + input.playerMaxMP * 0.8;

  return Math.max(
    1,
    Math.floor(
      baseMagic *
        powerMult *
        (1 + spellBonus + cappedAddBucket * 0.5) *
        vulnMult,
    ),
  );
}

export interface IncomingDamageResult {
  finalDamage: number;
  unmitigatedDamage: number;
  mitigatedDamage: number;
}

/**
 * 被ダメージ計算（敵 → プレイヤー）
 * IncomingDamage = max(1, floor((EnemyATK * IntentMult - EffDEF) * (isGuarding ? 0.5 : 1.0)))
 */
export function calculateIncomingDamage(
  enemyAttack: number,
  intentMultiplier: number,
  defenderDefense: number,
  isGuarding: boolean,
): IncomingDamageResult {
  if (intentMultiplier <= 0) {
    return {
      finalDamage: 0,
      unmitigatedDamage: 0,
      mitigatedDamage: 0,
    };
  }

  const rawDiff = enemyAttack * intentMultiplier - defenderDefense;
  const unmitigatedDamage = Math.max(1, Math.floor(rawDiff));
  const finalDamage = Math.max(
    1,
    Math.floor(rawDiff * (isGuarding ? 0.5 : 1.0)),
  );
  const mitigatedDamage = isGuarding
    ? Math.max(0, unmitigatedDamage - finalDamage)
    : 0;

  return {
    finalDamage,
    unmitigatedDamage,
    mitigatedDamage,
  };
}

/**
 * 敵予兆の予測ダメージ理論値（敵ATK×倍率 − プレイヤーEffDEF）
 */
export function calculatePredictedDamage(
  enemyAttack: number,
  intentMultiplier: number,
  playerEffDef: number,
): number | undefined {
  if (intentMultiplier <= 0) return undefined;
  return Math.max(1, Math.floor(enemyAttack * intentMultiplier - playerEffDef));
}

/**
 * GUARD_REFLECT（反撃の楔）の固定反撃ダメージ: 防御軽減ダメージの 150%
 */
export function calculateGuardReflectDamage(mitigatedDamage: number): number {
  if (mitigatedDamage <= 0) return 0;
  return Math.floor(mitigatedDamage * GUARD_REFLECT_MULTIPLIER);
}

/**
 * EVADE_AUTO_CAST の魔法なし時フォールバック反撃ダメージ: EffATK × 0.8
 */
export function calculateEvadeFallbackCounterDamage(effAttack: number): number {
  return Math.max(1, Math.floor(effAttack * EVADE_AUTO_CAST_FALLBACK_MULTIPLIER));
}
