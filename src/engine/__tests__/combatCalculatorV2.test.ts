import { describe, expect, it } from 'vitest';
import { PHASE1_PASSIVES } from '../../data/passivesV2';
import type { MemoryItemV2, MemoryPassive, PlayerV2 } from '../../types/gameV2';
import {
  ADD_BUCKET_CAP,
  calculateCritChance,
  calculateCurseSlipDamage,
  calculateEffectiveStats,
  calculateEvadeChance,
  calculateGuardReflectDamage,
  calculateIncomingDamage,
  calculateMagicDamage,
  calculatePhysicalDamage,
  calculatePredictedDamage,
  canTriggerPassiveThisTurn,
  getActivePassives,
} from '../combatCalculatorV2';

function makeMemory(overrides: Partial<MemoryItemV2> = {}): MemoryItemV2 {
  return {
    id: overrides.id ?? 'mem-1',
    templateId: overrides.templateId ?? 'phy_001',
    isIdentified: true,
    category: overrides.category ?? 'Physical',
    rarity: overrides.rarity ?? 'Rare',
    toneTag: overrides.toneTag ?? 'Dark',
    cost: overrides.cost ?? 3,
    statModifiers: overrides.statModifiers ?? {},
    hasCurse: overrides.hasCurse ?? false,
    curseDamagePerTurn: overrides.curseDamagePerTurn ?? 0,
    baseValue: overrides.baseValue ?? 300,
    attachedSpell: overrides.attachedSpell,
    passive: overrides.passive,
    isLocked: false,
    isSealedUntilTurn: overrides.isSealedUntilTurn,
    flavorText: {
      itemName: 'テスト記憶',
      originText: 'テスト由来',
      priestMemo: 'テストメモ',
      itemNameEn: 'Test Memory',
      originTextEn: 'Test Origin',
      priestMemoEn: 'Test Memo',
    },
  };
}

function makePlayer(overrides: Partial<PlayerV2> = {}): PlayerV2 {
  return {
    level: 1,
    currentEXP: 0,
    maxHP: 100,
    currentHP: 100,
    maxMP: 50,
    currentMP: 50,
    totalCapacity: 10,
    maxSlots: 6,
    maxInventorySize: 30,
    currentEn: 1000,
    stashedEn: 500,
    installedMemories: [],
    inventory: [],
    buffs: {
      attackExpiresAtStep: 0,
      defenseExpiresAtStep: 0,
      speedExpiresAtStep: 0,
    },
    playTimeSeconds: 0,
    maxReachedDepth: 0,
    totalDives: 0,
    ...overrides,
  };
}

describe('combatCalculatorV2', () => {
  describe('4バケツ物理ダメージ計算式 & AddBucket上限 2.50', () => {
    it('Base / AddBucket / CritMult / ResonanceMult / VulnMult / FlatBonus を仕様通り計算する', () => {
      // Base = 100 - floor(50 * 0.8) = 100 - 40 = 60
      // AddBucket = 0.50 -> (1 + 0.50) = 1.50
      // CritMult = 1.5, ResonanceMult = 1.0, VulnMult = 1.25
      // floor(60 * 1.5 * 1.5 * 1.0 * 1.25) = floor(168.75) = 168, + FlatBonus 12 => 180
      const result = calculatePhysicalDamage({
        attackerAttack: 100,
        enemyDefense: 50,
        enemyVulnerableTurns: 1,
        installedMemories: [],
        isCritical: true,
        extraAddBucket: 0.5,
        flatBonus: 12,
      });

      expect(result.base).toBe(60);
      expect(result.cappedAddBucket).toBeCloseTo(0.5);
      expect(result.critMult).toBe(1.5);
      expect(result.vulnMult).toBe(1.25);
      expect(result.finalDamage).toBe(180);
    });

    it('AddBucket が 2.50 を超えた場合は上限 2.50 でキャップされる', () => {
      // 呪い記憶6個(CURSE_DMG_AMP = +1.80) + GUARD_NEXT_AMP(+0.60) + extra(+0.90) = 3.30 -> 2.50へキャップ
      const cursedMemories = Array.from({ length: 6 }, (_, i) =>
        makeMemory({
          id: `curse-${i}`,
          hasCurse: true,
          curseDamagePerTurn: 15,
          passive: i === 0 ? PHASE1_PASSIVES.CURSE_DMG_AMP : undefined,
        }),
      );

      const result = calculatePhysicalDamage({
        attackerAttack: 60,
        enemyDefense: 10,
        enemyVulnerableTurns: 0,
        installedMemories: cursedMemories,
        guardNextAmpActive: true,
        extraAddBucket: 0.9,
      });

      // Base = 50, rawAddBucket = 1.80 + 0.60 + 0.90 = 3.30, capped = 2.50
      // floor(50 * (1 + 2.50)) = 175
      expect(result.rawAddBucket).toBeCloseTo(3.3);
      expect(result.cappedAddBucket).toBe(ADD_BUCKET_CAP);
      expect(result.finalDamage).toBe(175);
    });

    it('MinFloor が適用され、Base が防御に負けても最低保証ダメージを下回らない', () => {
      const result = calculatePhysicalDamage({
        attackerAttack: 10,
        enemyDefense: 500,
        enemyVulnerableTurns: 0,
        installedMemories: [],
        minFloor: 50,
        flatBonus: 5,
      });

      expect(result.base).toBe(1);
      expect(result.finalDamage).toBe(55);
    });
  });

  describe('同一パッシブID重複禁止 & 封印除外 & 1ターン1回制限', () => {
    it('同一 passive.id を複数装備しても1つ分のみ有効化される', () => {
      const m1 = makeMemory({
        id: 'm1',
        hasCurse: true,
        passive: { ...PHASE1_PASSIVES.CURSE_DMG_AMP },
      });
      const m2 = makeMemory({
        id: 'm2',
        hasCurse: true,
        passive: { ...PHASE1_PASSIVES.CURSE_DMG_AMP },
      });
      const m3 = makeMemory({
        id: 'm3',
        hasCurse: true,
        passive: { ...PHASE1_PASSIVES.CURSE_DMG_AMP },
      });

      const active = getActivePassives([m1, m2, m3], 1);
      expect(active).toHaveLength(1);
      expect(active[0]?.id).toBe('CURSE_DMG_AMP');

      // 呪い記憶3個 × 0.30 = 0.90（3重装備でも 2.70 にならず 0.90 のみ）
      const result = calculatePhysicalDamage({
        attackerAttack: 110,
        enemyDefense: 10,
        enemyVulnerableTurns: 0,
        installedMemories: [m1, m2, m3],
        currentTurn: 1,
      });

      expect(result.rawAddBucket).toBeCloseTo(0.9);
      expect(result.finalDamage).toBe(190); // floor(100 * 1.9)
    });

    it('封印中（isSealedUntilTurn >= currentTurn）の記憶はパッシブも呪い数も除外される', () => {
      const sealedCurse = makeMemory({
        id: 'sealed',
        hasCurse: true,
        curseDamagePerTurn: 20,
        isSealedUntilTurn: 3,
        passive: { ...PHASE1_PASSIVES.CURSE_DMG_AMP },
      });
      const activeCurse = makeMemory({
        id: 'active',
        hasCurse: true,
        curseDamagePerTurn: 15,
      });

      expect(getActivePassives([sealedCurse, activeCurse], 2)).toHaveLength(0);
      expect(calculateCurseSlipDamage([sealedCurse, activeCurse], 2)).toBe(15);

      // ターン4では封印解除済み
      expect(getActivePassives([sealedCurse, activeCurse], 4)).toHaveLength(1);
      expect(calculateCurseSlipDamage([sealedCurse, activeCurse], 4)).toBe(35);
    });

    it('1ターン1回上限（maxTriggersPerTurn = 1）により同一ターン再発火しない', () => {
      const passive: MemoryPassive = { ...PHASE1_PASSIVES.CURSE_DMG_AMP };
      expect(canTriggerPassiveThisTurn(passive, {})).toBe(true);
      expect(canTriggerPassiveThisTurn(passive, { CURSE_DMG_AMP: 1 })).toBe(false);

      const cursed = makeMemory({
        hasCurse: true,
        passive: PHASE1_PASSIVES.CURSE_DMG_AMP,
      });
      const result = calculatePhysicalDamage({
        attackerAttack: 110,
        enemyDefense: 10,
        enemyVulnerableTurns: 0,
        installedMemories: [cursed],
        turnTriggeredPassives: { CURSE_DMG_AMP: 1 },
      });

      expect(result.rawAddBucket).toBe(0);
      expect(result.finalDamage).toBe(100);
    });
  });

  describe('初期パッシブ個別ロジック（CURSE_DMG_AMP / INVERT_NEGATIVES / GLITCH_DEF_SWAP / GUARD_REFLECT）', () => {
    it('CURSE_DMG_AMP は呪い記憶7個装備しても最大 +1.80 で打ち止めになる', () => {
      const memories = Array.from({ length: 7 }, (_, i) =>
        makeMemory({
          id: `c-${i}`,
          hasCurse: true,
          passive: i === 0 ? PHASE1_PASSIVES.CURSE_DMG_AMP : undefined,
        }),
      );

      const result = calculatePhysicalDamage({
        attackerAttack: 110,
        enemyDefense: 10,
        enemyVulnerableTurns: 0,
        installedMemories: memories,
      });

      expect(result.rawAddBucket).toBeCloseTo(1.8);
      expect(result.finalDamage).toBe(280);
    });

    it('INVERT_NEGATIVES（逆転の器）は HP 35% 以下の時のみ全装備記憶のマイナス補正をプラス反転する', () => {
      const invertMem = makeMemory({
        id: 'inv',
        statModifiers: { attack: 20, defense: -15, speed: -10 },
        passive: PHASE1_PASSIVES.INVERT_NEGATIVES,
      });

      // HP 36/100 (36%) -> 発動しない
      const above = calculateEffectiveStats(
        makePlayer({
          maxHP: 100,
          currentHP: 36,
          installedMemories: [invertMem],
        }),
        { baseStatsOverride: { attack: 10, defense: 20, speed: 20 } },
      );
      expect(above.attack).toBe(30);
      expect(above.defense).toBe(5);
      expect(above.speed).toBe(10);

      // HP 35/100 (35%) -> マイナス補正がプラス反転
      const atThreshold = calculateEffectiveStats(
        makePlayer({
          maxHP: 100,
          currentHP: 35,
          installedMemories: [invertMem],
        }),
        { baseStatsOverride: { attack: 10, defense: 20, speed: 20 } },
      );
      expect(atThreshold.attack).toBe(30);
      expect(atThreshold.defense).toBe(35); // 20 + |-15|
      expect(atThreshold.speed).toBe(30); // 20 + |-10|
    });

    it('GLITCH_DEF_SWAP（境界エラー）は 20% 確率で Base = max(Base, floor(EnemyDEF * 2.5)) を適用する', () => {
      const glitchMem = makeMemory({
        toneTag: 'Meta',
        passive: PHASE1_PASSIVES.GLITCH_DEF_SWAP,
      });

      // rng = 0.19 (< 0.20) -> 発動: floor(80 * 2.5) = 200
      const proc = calculatePhysicalDamage({
        attackerAttack: 50,
        enemyDefense: 80,
        enemyVulnerableTurns: 0,
        installedMemories: [glitchMem],
        rng: () => 0.19,
      });
      expect(proc.glitchDefSwapped).toBe(true);
      expect(proc.base).toBe(200);
      expect(proc.finalDamage).toBe(200);

      // rng = 0.20 (>= 0.20) -> 不発: max(1, 50 - 80) = 1
      const noProc = calculatePhysicalDamage({
        attackerAttack: 50,
        enemyDefense: 80,
        enemyVulnerableTurns: 0,
        installedMemories: [glitchMem],
        rng: () => 0.2,
      });
      expect(noProc.glitchDefSwapped).toBe(false);
      expect(noProc.base).toBe(1);
      expect(noProc.finalDamage).toBe(1);
    });

    it('攻撃魔法ダメージ・被ダメージ・予測ダメージ・GUARD_REFLECT・回避/クリ率上限が仕様通り', () => {
      // MagicDamage: floor((4*55 + 10*6 + 100*0.8) * (1 + 0 + min(3.0, 2.5)*0.5) * 1.25)
      // = floor((220 + 60 + 80) * 2.25 * 1.25) = floor(360 * 2.8125) = 1012
      const magicDmg = calculateMagicDamage({
        memoryCost: 4,
        playerLevel: 10,
        playerMaxMP: 100,
        enemyVulnerableTurns: 1,
        addBucket: 3.0, // 2.50 へキャップ
      });
      expect(magicDmg).toBe(1012);

      // IncomingDamage: EnemyATK 50 * 2.2 - EffDEF 30 = 80; Guarding -> 40; mitigated = 40
      const incoming = calculateIncomingDamage(50, 2.2, 30, true);
      expect(incoming.unmitigatedDamage).toBe(80);
      expect(incoming.finalDamage).toBe(40);
      expect(incoming.mitigatedDamage).toBe(40);
      expect(calculateGuardReflectDamage(incoming.mitigatedDamage)).toBe(60);

      // PredictedDamage
      expect(calculatePredictedDamage(50, 2.2, 30)).toBe(80);
      expect(calculatePredictedDamage(50, 0, 30)).toBeUndefined();

      // 回避率: 基本35%上限、バフ込み60%上限
      expect(calculateEvadeChance(100)).toBeCloseTo(0.35);
      expect(calculateEvadeChance(100, 0.5)).toBeCloseTo(0.6);

      // クリ率: 基本5% + 速度差*0.5%、上限75%
      expect(calculateCritChance(20, 10)).toBeCloseTo(0.1);
      expect(calculateCritChance(500, 10)).toBeCloseTo(0.75);
    });
  });
});
