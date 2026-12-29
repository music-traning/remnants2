import { describe, expect, it } from 'vitest';
import { ALL_PASSIVES, ALL_PASSIVE_LIST } from '../../data/passivesV2';
import type { EnemyV2, MemoryItemV2, PlayerV2, RngFn } from '../../types/gameV2';
import {
  calculateEffectiveHealAmount,
  calculateEffectiveSpellMpCost,
  calculateEffectiveStats,
  calculatePhysicalDamage,
  getActiveResonances,
} from '../combatCalculatorV2';
import { createCombatState, executeCombatTurn } from '../combatEngine';

function createSequenceRng(values: number[]): RngFn {
  let idx = 0;
  return () => {
    const v = values[idx] ?? values[values.length - 1] ?? 0.5;
    idx += 1;
    return v;
  };
}

function makeMemory(overrides: Partial<MemoryItemV2> = {}): MemoryItemV2 {
  return {
    id: overrides.id ?? 'm-1',
    templateId: overrides.templateId ?? 'phy_001',
    isIdentified: true,
    category: overrides.category ?? 'Physical',
    rarity: overrides.rarity ?? 'Rare',
    toneTag: overrides.toneTag ?? 'Dark',
    cost: overrides.cost ?? 3,
    statModifiers: overrides.statModifiers ?? {},
    hasCurse: overrides.hasCurse ?? false,
    curseDamagePerTurn: overrides.curseDamagePerTurn ?? 0,
    baseValue: 300,
    attachedSpell: overrides.attachedSpell,
    passive: overrides.passive,
    isLocked: false,
    isSealedUntilTurn: overrides.isSealedUntilTurn,
    flavorText: {
      itemName: 'テスト記憶',
      originText: '由来',
      priestMemo: 'メモ',
      itemNameEn: 'Test',
      originTextEn: 'Origin',
      priestMemoEn: 'Memo',
    },
  };
}

function makePlayer(overrides: Partial<PlayerV2> = {}): PlayerV2 {
  return {
    level: 10,
    currentEXP: 0,
    maxHP: 400,
    currentHP: 400,
    maxMP: 100,
    currentMP: 100,
    totalCapacity: 25,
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
    maxReachedDepth: 20,
    totalDives: 3,
    ...overrides,
  };
}

function makeEnemy(overrides: Partial<EnemyV2> = {}): EnemyV2 {
  return {
    id: 'enemy-p2',
    nameKey: 'enemy.test',
    hp: 2000,
    maxHp: 2000,
    attack: 60,
    defense: 20,
    speed: 10,
    isBoss: false,
    patternIndex: 0,
    nextIntent: { type: 'CHARGE', multiplier: 0 },
    vulnerableTurns: 0,
    ...overrides,
  };
}

describe('Phase 2: 汎用パッシブ全20種 & 共鳴5種 & 4大ビルド連動テスト', () => {
  it('汎用パッシブが全20種揃っている', () => {
    expect(ALL_PASSIVE_LIST).toHaveLength(20);
    expect(Object.keys(ALL_PASSIVES)).toHaveLength(20);
  });

  it('共鳴5種の条件判定が正しく、封印中記憶を除外する', () => {
    // 封印されていない状態で全条件を確認
    const slaughterMems = [
      makeMemory({ id: 'p1', category: 'Physical' }),
      makeMemory({ id: 'p2', category: 'Physical' }),
      makeMemory({ id: 'p3', category: 'Physical', isSealedUntilTurn: 3 }),
    ];
    // Turn 2 は p3 が封印中 -> Physical 2個なので RES_SLAUGHTER 未発動
    expect(getActiveResonances(slaughterMems, 2)).not.toContain('RES_SLAUGHTER');
    // Turn 4 は封印解除 -> RES_SLAUGHTER 発動
    expect(getActiveResonances(slaughterMems, 4)).toContain('RES_SLAUGHTER');

    // RES_GLITCH: Meta 2つ以上 -> 物理最低保証ダメージ depth * 10
    const glitchMems = [
      makeMemory({ id: 'g1', toneTag: 'Meta' }),
      makeMemory({ id: 'g2', toneTag: 'Meta' }),
    ];
    expect(getActiveResonances(glitchMems, 1)).toContain('RES_GLITCH');
    const glitchDmg = calculatePhysicalDamage({
      attackerAttack: 10,
      enemyDefense: 999,
      enemyVulnerableTurns: 0,
      installedMemories: glitchMems,
      depth: 25,
    });
    expect(glitchDmg.minFloor).toBe(250);
    expect(glitchDmg.finalDamage).toBe(250);
  });

  it('ビルド1【呪い特化】: CURSE_VESSEL / CURSE_TO_ATK / CURSE_REFLECT / CURSE_DMG_AMP / RES_KARMA が連動する', () => {
    const memories = [
      makeMemory({
        id: 'c1',
        hasCurse: true,
        curseDamagePerTurn: 20,
        passive: ALL_PASSIVES.CURSE_DMG_AMP,
      }),
      makeMemory({
        id: 'c2',
        hasCurse: true,
        curseDamagePerTurn: 20,
        passive: ALL_PASSIVES.CURSE_TO_ATK,
      }),
      makeMemory({
        id: 'c3',
        hasCurse: true,
        curseDamagePerTurn: 20,
        passive: ALL_PASSIVES.CURSE_REFLECT,
      }),
      makeMemory({
        id: 'c4',
        category: 'Healing',
        hasCurse: false,
        passive: ALL_PASSIVES.CURSE_VESSEL,
      }),
    ];

    const player = makePlayer({
      maxHP: 500,
      currentHP: 500,
      installedMemories: memories,
    });

    // CURSE_VESSEL: 呪い3つ × +12% = +36% -> floor(500 * 1.36) = 680
    const eff = calculateEffectiveStats(player, { currentTurn: 1 });
    expect(eff.maxHP).toBe(680);
    expect(getActiveResonances(memories, 1)).toContain('RES_KARMA');

    // Turn 1: 呪い自傷 60 -> CURSE_REFLECT 120(200%) + RES_KARMA 180(300%) = 300 固定ダメージ
    // CURSE_TO_ATK: 次ターン EffATK に floor(60 * 1.5) = +90 加算
    const state0 = createCombatState(
      player,
      makeEnemy({ hp: 2000, defense: 10 }),
      10,
    );
    const state1 = executeCombatTurn(state0, { type: 'GUARD' }, () => 0.99);
    expect(state1.player.currentHP).toBe(500 - 60);
    expect(state1.enemy.hp).toBe(2000 - 300);
    expect(state1.curseAtkBonus).toBe(90);
    expect(state1.curseTickEventCount).toBe(1);
    expect(state1.damageTakenEventCount).toBe(0);

    // Turn 2: EffATK に +90 が乗り、CURSE_DMG_AMP (+0.90) も乗って大ダメージ
    const effT2 = calculateEffectiveStats(state1.player, {
      currentTurn: state1.turn,
      curseBonusAttack: state1.curseAtkBonus,
    });
    expect(effT2.attack).toBe(eff.attack + 90);
  });

  it('ビルド2【背水反転】: INVERT_NEGATIVES / LOW_HP_AMP / GLASS_CANNON / EN_SACRIFICE / CRIT_DEF_BREAK / CRIT_LIFESTEAL / RES_SLAUGHTER', () => {
    const memories = [
      makeMemory({
        id: 'b1',
        category: 'Physical',
        statModifiers: { attack: 30, defense: -20 },
        passive: ALL_PASSIVES.INVERT_NEGATIVES,
      }),
      makeMemory({
        id: 'b2',
        category: 'Physical',
        passive: ALL_PASSIVES.LOW_HP_AMP,
      }),
      makeMemory({
        id: 'b3',
        category: 'Physical',
        passive: ALL_PASSIVES.GLASS_CANNON,
      }),
      makeMemory({
        id: 'b4',
        category: 'Support',
        passive: ALL_PASSIVES.EN_SACRIFICE,
      }),
      makeMemory({
        id: 'b5',
        category: 'Physical',
        passive: ALL_PASSIVES.CRIT_DEF_BREAK,
      }),
      makeMemory({
        id: 'b6',
        category: 'Healing',
        passive: ALL_PASSIVES.CRIT_LIFESTEAL,
      }),
    ];

    // HP 100 / 400 (25% <= 35%): INVERT_NEGATIVES 発動 + LOW_HP_AMP (75% * 0.012 = +0.90)
    // GLASS_CANNON: DEF -40%, AddBucket +0.45
    // EN_SACRIFICE: depth 10 -> En 50 消費で AddBucket +0.35
    // RES_SLAUGHTER: Physical 4個 -> クリ倍率 2.2、被回復 -30%
    const player = makePlayer({
      maxHP: 400,
      currentHP: 100,
      currentEn: 500,
      installedMemories: memories,
    });
    const eff = calculateEffectiveStats(player, { currentTurn: 1 });
    // Lv10基礎DEF 23 + |-20| = 43, GLASS_CANNON -40% -> floor(43 * 0.6) = 25
    expect(eff.defense).toBe(25);
    expect(getActiveResonances(memories, 1)).toContain('RES_SLAUGHTER');

    const state0 = createCombatState(
      player,
      makeEnemy({ hp: 3000, defense: 10 }),
      10,
    );
    // rng = 0.0 -> クリティカル確定
    const state1 = executeCombatTurn(state0, { type: 'FIGHT' }, () => 0.0);
    // EN_SACRIFICE により En 50 消費
    expect(state1.player.currentEn).toBe(450);
    // CRIT_DEF_BREAK により vulnerableTurns = 2 付与
    expect(state1.enemy.vulnerableTurns).toBe(2);
    // CRIT_LIFESTEAL 発動（RES_SLAUGHTER -30% 込みで回復している）
    expect(state1.player.currentHP).toBeGreaterThan(100);
    expect(state1.logs.some((l) => l.type === 'CRIT_LIFESTEAL')).toBe(true);
    expect(state1.logs.some((l) => l.type === 'CRIT_DEF_BREAK')).toBe(true);
  });

  it('ビルド3【回避魔導】: EVADE_AUTO_CAST / EVADE_CRIT_STACK / HIT_MP_DRAIN / SPELL_EFFICIENT / MP_OVERFLOW / RES_ECHO', () => {
    const boltSpell = {
      id: 'spell-arc',
      type: 'MagicAttack' as const,
      nameKey: 'spell.magic_attack',
      powerMultiplier: 1.0,
      mpCost: 20,
    };
    const memories = [
      makeMemory({
        id: 'e1',
        category: 'Magic',
        cost: 3,
        attachedSpell: boltSpell,
        passive: ALL_PASSIVES.SPELL_EFFICIENT,
      }),
      makeMemory({
        id: 'e2',
        category: 'Magic',
        passive: ALL_PASSIVES.MP_OVERFLOW,
      }),
      makeMemory({
        id: 'e3',
        category: 'Support',
        statModifiers: { speed: 40 },
        passive: ALL_PASSIVES.EVADE_AUTO_CAST,
      }),
      makeMemory({
        id: 'e4',
        category: 'Support',
        passive: ALL_PASSIVES.EVADE_CRIT_STACK,
      }),
      makeMemory({
        id: 'e5',
        category: 'Support',
        passive: ALL_PASSIVES.HIT_MP_DRAIN,
      }),
    ];

    expect(getActiveResonances(memories, 1)).toContain('RES_ECHO');
    // SPELL_EFFICIENT: MP 20 -> floor(20 * 0.7) = 14
    expect(
      calculateEffectiveSpellMpCost(boltSpell, [ALL_PASSIVES.SPELL_EFFICIENT]),
    ).toBe(14);

    // 1) RES_ECHO 発動: 魔法使用時に 30% で MP消費0 ＋ 通常攻撃追撃（MP90%以上なのでMP_OVERFLOW＆HIT_MP_DRAINも連動）
    const player = makePlayer({
      maxMP: 100,
      currentMP: 100,
      installedMemories: memories,
    });
    const state0 = createCombatState(
      player,
      makeEnemy({
        hp: 3000,
        nextIntent: { type: 'ATTACK', multiplier: 1.0 },
      }),
      10,
    );

    // rng: [0.1(RES_ECHO発動<0.3), 0.99(追撃非クリ), 0.0(敵攻撃を回避成功), 0.5(次インテント)]
    const state1 = executeCombatTurn(
      state0,
      { type: 'MAGIC', spellId: 'spell-arc', sourceMemoryId: 'e1' },
      createSequenceRng([0.1, 0.99, 0.0, 0.5]),
    );
    expect(state1.logs.some((l) => l.type === 'RES_ECHO_FREE_CAST')).toBe(true);
    expect(state1.logs.some((l) => l.type === 'RES_ECHO_FOLLOWUP')).toBe(true);
    // MP_OVERFLOW で 50 MP消費 + HIT_MP_DRAIN で +5 -> 55 MP
    expect(state1.player.currentMP).toBe(55);
    // 回避成功 -> EVADE_CRIT_STACK +10% & EVADE_AUTO_CAST 発動
    expect(state1.evadeCritBonus).toBeCloseTo(0.1);
    expect(state1.logs.some((l) => l.type === 'EVADE_AUTO_CAST_SPELL')).toBe(
      true,
    );
  });

  it('ビルド4【防御要塞】: GUARD_REFLECT / GUARD_NEXT_AMP / GUARD_RECOVERY / DEF_TO_ATK / RES_FORTRESS', () => {
    const memories = [
      makeMemory({
        id: 'f1',
        category: 'Defense',
        statModifiers: { defense: 50 },
        passive: ALL_PASSIVES.GUARD_REFLECT,
      }),
      makeMemory({
        id: 'f2',
        category: 'Defense',
        statModifiers: { defense: 27 }, // Lv10基礎DEF23 + 50 + 27 = 100
        passive: ALL_PASSIVES.DEF_TO_ATK,
      }),
      makeMemory({
        id: 'f3',
        category: 'Healing',
        passive: ALL_PASSIVES.GUARD_RECOVERY,
      }),
      makeMemory({
        id: 'f4',
        category: 'Physical',
        isSealedUntilTurn: 5, // 封印中の記憶（RES_FORTRESSで1つ解除される）
        passive: ALL_PASSIVES.GUARD_NEXT_AMP,
      }),
    ];

    const player = makePlayer({
      maxHP: 400,
      currentHP: 200,
      maxMP: 100,
      currentMP: 20,
      installedMemories: memories,
    });

    expect(getActiveResonances(memories, 1)).toContain('RES_FORTRESS');
    const eff = calculateEffectiveStats(player, { currentTurn: 1 });
    // DEF = 100 -> DEF_TO_ATK で EffATK に +35 加算（Lv10基礎ATK37 + 35 = 72）
    expect(eff.defense).toBe(100);
    expect(eff.attack).toBe(37 + 35);

    const state0 = createCombatState(
      player,
      makeEnemy({
        hp: 2000,
        attack: 100, // HEAVY_ATTACK: 100*2.2 - 100 = 120 -> Guard で 60, 軽減60 -> 反射90
        nextIntent: { type: 'HEAVY_ATTACK', multiplier: 2.2 },
      }),
      10,
    );

    const state1 = executeCombatTurn(state0, { type: 'GUARD' }, () => 0.0);
    // GUARD_RECOVERY: MP 20 + 25 = 45, HP +32 (8%)
    // RES_FORTRESS: HP +60 (15%) & 封印スロット f4 を1つ解除！
    // 被ダメ 60 -> HP: 200 + 32 + 60 - 60 = 232
    expect(state1.player.currentMP).toBe(45);
    expect(state1.player.currentHP).toBe(232);
    expect(
      state1.player.installedMemories.find((m) => m.id === 'f4')
        ?.isSealedUntilTurn,
    ).toBeUndefined();
    // GUARD_REFLECT 90 固定反撃
    expect(state1.enemy.hp).toBe(2000 - 90);
  });

  it('回復補正（SPELL_EFFICIENT +25% / CURSE_VESSEL -10% / RES_SLAUGHTER -30%）と強制戦闘の逃走不可・終了クリーンアップ', () => {
    // 魔法回復: 100 * (1 + 0.25 - 0.10) * 0.70 = 80.5 -> 80
    const heal = calculateEffectiveHealAmount(
      100,
      [ALL_PASSIVES.SPELL_EFFICIENT, ALL_PASSIVES.CURSE_VESSEL],
      ['RES_SLAUGHTER'],
      true,
    );
    expect(heal).toBe(80);

    // cannotEscape 敵からの RUN は失敗する
    const forcedEnemy = makeEnemy({ isBoss: false, cannotEscape: true });
    const res = executeCombatTurn(
      createCombatState(makePlayer(), forcedEnemy, 10),
      { type: 'RUN' },
      () => 0.0,
    );
    expect(res.status).toBe('ONGOING');

    // 戦闘終了時に curseAtkBonus / evadeCritBonus も確実にリセットされる
    const stateWithStacks = {
      ...createCombatState(
        makePlayer(),
        makeEnemy({ hp: 5, defense: 0 }),
        10,
      ),
      curseAtkBonus: 90,
      evadeCritBonus: 0.3,
    };
    const won = executeCombatTurn(stateWithStacks, { type: 'FIGHT' }, () => 0.99);
    expect(won.status).toBe('VICTORY');
    expect(won.curseAtkBonus).toBe(0);
    expect(won.evadeCritBonus).toBe(0);
  });
});
