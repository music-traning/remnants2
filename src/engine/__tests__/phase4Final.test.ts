import { describe, expect, it } from 'vitest';
import { ALL_PASSIVES } from '../../data/passivesV2';
import { en } from '../../locales/en';
import { ja } from '../../locales/ja';
import type { MemoryItemV2, PlayerV2 } from '../../types/gameV2';
import { AudioManagerV2, type SoundEffectType } from '../../utils/audioV2';
import {
  ADD_BUCKET_CAP,
  OVERDRIVE_ADD_BUCKET_CAP,
  calculatePhysicalDamage,
  getActiveResonances,
} from '../combatCalculatorV2';
import {
  BOSS_INTENT_ROTATION,
  createCombatState,
  determineNextIntent,
  executeCombatTurn,
} from '../combatEngine';
import { createBossDropMemory } from '../exploreEngine';
import { createEnemyForDepth, createInitialPlayer } from '../townEngine';

function makeEndgameMemory(overrides: Partial<MemoryItemV2> = {}): MemoryItemV2 {
  return {
    id: overrides.id ?? 'end-1',
    templateId: overrides.templateId ?? 'phy_001',
    isIdentified: true,
    category: overrides.category ?? 'Physical',
    rarity: overrides.rarity ?? 'Legendary',
    toneTag: overrides.toneTag ?? 'Dark',
    cost: overrides.cost ?? 5,
    statModifiers: overrides.statModifiers ?? {},
    hasCurse: overrides.hasCurse ?? false,
    curseDamagePerTurn: overrides.curseDamagePerTurn ?? 0,
    baseValue: 600,
    attachedSpell: overrides.attachedSpell,
    passive: overrides.passive,
    isLocked: false,
    isSealedUntilTurn: overrides.isSealedUntilTurn,
    flavorText: {
      itemName: '終盤記憶',
      originText: '由来',
      priestMemo: 'メモ',
      itemNameEn: 'Endgame Memory',
      originTextEn: 'Origin',
      priestMemoEn: 'Memo',
    },
  };
}

function makeEndgamePlayer(
  installedMemories: MemoryItemV2[],
  overrides: Partial<PlayerV2> = {},
): PlayerV2 {
  return {
    ...createInitialPlayer(),
    level: 25,
    maxHP: 900,
    currentHP: 900,
    maxMP: 260,
    currentMP: 260,
    totalCapacity: 30,
    maxSlots: 6,
    currentEn: 10000,
    installedMemories,
    inventory: [],
    ...overrides,
  };
}

function createDeterministicRng(seed = 12345): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('Phase 4: 完全バイリンガル自動検証（i18n品質保証）', () => {
  it('ja.ts / en.ts のキー完全一致、{param} 完全一致、{{param}} ゼロ、en.ts への日本語文字混入ゼロを検証する', () => {
    const jaKeys = Object.keys(ja).sort();
    const enKeys = Object.keys(en).sort();

    expect(jaKeys.filter((k) => !(k in en))).toEqual([]);
    expect(enKeys.filter((k) => !(k in ja))).toEqual([]);

    const japaneseCharRe = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
    const legacyPlaceholderRe = /\{\{|\}\}|%s|\$\{/;
    const extractParams = (s: string) =>
      [...s.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

    const enWithJapanese: string[] = [];

    for (const key of jaKeys) {
      const jaVal = ja[key]!;
      const enVal = en[key]!;

      expect(jaVal.length).toBeGreaterThan(0);
      expect(enVal.length).toBeGreaterThan(0);
      expect(jaVal).not.toMatch(legacyPlaceholderRe);
      expect(enVal).not.toMatch(legacyPlaceholderRe);
      expect(extractParams(enVal)).toEqual(extractParams(jaVal));

      if (japaneseCharRe.test(enVal)) {
        enWithJapanese.push(`${key}: ${enVal}`);
      }
    }

    expect(enWithJapanese).toEqual([]);
  });
});

describe('Phase 4: ラスボス『失われた「俺」の影』・固有ドロップ『俺が失った記憶』・4大ビルド検証', () => {
  it('深度30ラスボスのステータスと構造化予兆ローテーション（CHARGE→HEAVY・CORRUPT・GLITCH）が仕様通り', () => {
    const boss = createEnemyForDepth(30, 80, () => 0.5, true);
    expect(boss.isBoss).toBe(true);
    expect(boss.cannotEscape).toBe(true);
    expect(boss.maxHp).toBe(13500);
    expect(boss.attack).toBe(185);
    expect(boss.defense).toBe(95);

    const sequence = BOSS_INTENT_ROTATION.map((_, idx) => {
      const prev = idx > 0 ? BOSS_INTENT_ROTATION[idx - 1] : undefined;
      return determineNextIntent(
        { ...boss, patternIndex: idx },
        30,
        80,
        () => 0.5,
        prev,
      ).type;
    });

    expect(sequence).toEqual([...BOSS_INTENT_ROTATION]);
    expect(sequence).toContain('CHARGE');
    expect(sequence).toContain('HEAVY_ATTACK');
    expect(sequence).toContain('CORRUPT_SLOT');
    expect(sequence).toContain('GLITCH_PULSE');
  });

  it('ボス固有ドロップ『俺が失った記憶』（Cost 10 / 呪い自傷50 / REMNANT_OVERDRIVE）が AddBucket上限3.50解放＆自傷100%反射を行う', () => {
    const bossDrop = createBossDropMemory(() => 'boss-drop-1');
    expect(bossDrop.cost).toBe(10);
    expect(bossDrop.hasCurse).toBe(true);
    expect(bossDrop.curseDamagePerTurn).toBe(50);
    expect(bossDrop.passive?.id).toBe('REMNANT_OVERDRIVE');

    // REMNANT_OVERDRIVE あり -> AddBucket 3.80 が 3.50 へキャップ（通常2.50より1.0高い）
    const withOverdrive = calculatePhysicalDamage({
      attackerAttack: 200,
      enemyDefense: 100,
      enemyVulnerableTurns: 0,
      installedMemories: [bossDrop],
      extraAddBucket: 3.8,
    });
    expect(withOverdrive.cappedAddBucket).toBe(OVERDRIVE_ADD_BUCKET_CAP);
    expect(withOverdrive.finalDamage).toBe(450); // floor(100 * (1 + 3.50))

    // 封印中は通常キャップ 2.50 へ戻る
    const sealedOverdrive = calculatePhysicalDamage({
      attackerAttack: 200,
      enemyDefense: 100,
      enemyVulnerableTurns: 0,
      installedMemories: [{ ...bossDrop, isSealedUntilTurn: 5 }],
      currentTurn: 2,
      extraAddBucket: 3.8,
    });
    expect(sealedOverdrive.cappedAddBucket).toBe(ADD_BUCKET_CAP);
    expect(sealedOverdrive.finalDamage).toBe(350);

    // ON_CURSE_TICK で呪い自傷50が100%敵へ固定反射される
    const player = makeEndgamePlayer([bossDrop]);
    const boss = createEnemyForDepth(30, 50, () => 0.5, true);
    const s0 = createCombatState(player, boss, 30);
    const s1 = executeCombatTurn(s0, { type: 'GUARD' }, () => 0.99);
    expect(
      s1.logs.some(
        (l) => l.type === 'REMNANT_OVERDRIVE_REFLECT' && l.value === 50,
      ),
    ).toBe(true);
    expect(s1.enemy.hp).toBeLessThanOrEqual(boss.maxHp - 50);
  });

  it('4大ビルド（呪い特化・背水反転・回避魔導・防御要塞）すべてが深度30ラスボス戦で正常機能し大ダメージを与えられる', () => {
    const runBossSimulation = (
      player: PlayerV2,
      strategy: (turnState: ReturnType<typeof createCombatState>) => 'FIGHT' | 'GUARD' | 'MAGIC',
      maxTurns = 12,
    ) => {
      const rng = createDeterministicRng(2026);
      const boss = createEnemyForDepth(30, 60, rng, true);
      let state = createCombatState(player, boss, 30);

      for (let t = 0; t < maxTurns && state.status === 'ONGOING'; t += 1) {
        const move = strategy(state);
        if (move === 'MAGIC') {
          const spellMem = state.player.installedMemories.find(
            (m) =>
              m.attachedSpell?.type === 'MagicAttack' &&
              (m.isSealedUntilTurn === undefined ||
                state.turn > m.isSealedUntilTurn),
          );
          if (spellMem?.attachedSpell && state.player.currentMP >= 15) {
            state = executeCombatTurn(
              state,
              {
                type: 'MAGIC',
                spellId: spellMem.attachedSpell.id,
                sourceMemoryId: spellMem.id,
              },
              rng,
            );
            continue;
          }
        }
        state = executeCombatTurn(
          state,
          move === 'GUARD' ? { type: 'GUARD' } : { type: 'FIGHT' },
          rng,
        );
      }

      return {
        state,
        totalDamageDealt: boss.maxHp - state.enemy.hp,
      };
    };

    // 1) 呪い特化ビルド
    const curseBuild = makeEndgamePlayer([
      makeEndgameMemory({
        id: 'c1',
        hasCurse: true,
        curseDamagePerTurn: 25,
        statModifiers: { attack: 55, defense: 15 },
        passive: ALL_PASSIVES.CURSE_DMG_AMP,
      }),
      makeEndgameMemory({
        id: 'c2',
        hasCurse: true,
        curseDamagePerTurn: 25,
        statModifiers: { attack: 50, defense: 15 },
        passive: ALL_PASSIVES.CURSE_TO_ATK,
      }),
      makeEndgameMemory({
        id: 'c3',
        hasCurse: true,
        curseDamagePerTurn: 25,
        statModifiers: { attack: 45, maxHP: 120 },
        passive: ALL_PASSIVES.CURSE_REFLECT,
      }),
      makeEndgameMemory({
        id: 'c4',
        category: 'Healing',
        statModifiers: { maxHP: 160, defense: 30 },
        passive: ALL_PASSIVES.CURSE_VESSEL,
      }),
    ]);
    expect(getActiveResonances(curseBuild.installedMemories)).toContain('RES_KARMA');
    const simCurse = runBossSimulation(curseBuild, (s) =>
      s.enemy.nextIntent.type === 'HEAVY_ATTACK' ? 'GUARD' : 'FIGHT',
    );
    expect(simCurse.totalDamageDealt).toBeGreaterThan(4000);
    expect(simCurse.state.logs.some((l) => l.type === 'RES_KARMA_REFLECT')).toBe(true);

    // 2) 背水反転ビルド
    const lowHpBuild = makeEndgamePlayer(
      [
        makeEndgameMemory({
          id: 'l1',
          category: 'Physical',
          statModifiers: { attack: 60, defense: -40 },
          passive: ALL_PASSIVES.INVERT_NEGATIVES,
        }),
        makeEndgameMemory({
          id: 'l2',
          category: 'Physical',
          statModifiers: { attack: 60, defense: -35 },
          passive: ALL_PASSIVES.LOW_HP_AMP,
        }),
        makeEndgameMemory({
          id: 'l3',
          category: 'Physical',
          statModifiers: { attack: 55, speed: 30 },
          passive: ALL_PASSIVES.GLASS_CANNON,
        }),
        makeEndgameMemory({
          id: 'l4',
          category: 'Physical',
          statModifiers: { speed: 40 },
          passive: ALL_PASSIVES.CRIT_DEF_BREAK,
        }),
        makeEndgameMemory({
          id: 'l5',
          category: 'Healing',
          statModifiers: { maxHP: 200 },
          passive: ALL_PASSIVES.CRIT_LIFESTEAL,
        }),
      ],
      { maxHP: 1200, currentHP: 360 }, // 30% <= 35% で INVERT_NEGATIVES 発動
    );
    expect(getActiveResonances(lowHpBuild.installedMemories)).toContain('RES_SLAUGHTER');
    const simLowHp = runBossSimulation(lowHpBuild, (s) =>
      s.enemy.nextIntent.type === 'HEAVY_ATTACK' ? 'GUARD' : 'FIGHT',
    );
    expect(simLowHp.totalDamageDealt).toBeGreaterThan(5000);

    // 3) 回避魔導ビルド
    const evadeMagicBuild = makeEndgamePlayer([
      makeEndgameMemory({
        id: 'e1',
        category: 'Magic',
        cost: 5,
        statModifiers: { maxMP: 90, speed: 30 },
        attachedSpell: {
          id: 'sp-nova',
          type: 'MagicAttack',
          nameKey: 'spell.magic_attack',
          powerMultiplier: 1.0,
          mpCost: 25,
        },
        passive: ALL_PASSIVES.SPELL_EFFICIENT,
      }),
      makeEndgameMemory({
        id: 'e2',
        category: 'Magic',
        cost: 5,
        statModifiers: { maxMP: 90, attack: 55 },
        passive: ALL_PASSIVES.MP_OVERFLOW,
      }),
      makeEndgameMemory({
        id: 'e3',
        category: 'Support',
        statModifiers: { speed: 50, defense: 35 },
        passive: ALL_PASSIVES.EVADE_AUTO_CAST,
      }),
      makeEndgameMemory({
        id: 'e4',
        category: 'Support',
        statModifiers: { speed: 40, defense: 35 },
        passive: ALL_PASSIVES.EVADE_CRIT_STACK,
      }),
    ]);
    expect(getActiveResonances(evadeMagicBuild.installedMemories)).toContain('RES_ECHO');
    const simEvade = runBossSimulation(evadeMagicBuild, (s) =>
      s.enemy.nextIntent.type === 'HEAVY_ATTACK' ? 'GUARD' : 'MAGIC',
    );
    expect(simEvade.totalDamageDealt).toBeGreaterThan(4000);

    // 4) 防御要塞ビルド
    const fortressBuild = makeEndgamePlayer([
      makeEndgameMemory({
        id: 'f1',
        category: 'Defense',
        statModifiers: { defense: 80, maxHP: 150 },
        passive: ALL_PASSIVES.GUARD_REFLECT,
      }),
      makeEndgameMemory({
        id: 'f2',
        category: 'Defense',
        statModifiers: { defense: 80, attack: 30 },
        passive: ALL_PASSIVES.DEF_TO_ATK,
      }),
      makeEndgameMemory({
        id: 'f3',
        category: 'Healing',
        statModifiers: { maxHP: 200, defense: 30 },
        passive: ALL_PASSIVES.GUARD_RECOVERY,
      }),
      makeEndgameMemory({
        id: 'f4',
        category: 'Physical',
        statModifiers: { attack: 50, defense: 25 },
        passive: ALL_PASSIVES.GUARD_NEXT_AMP,
      }),
    ]);
    expect(getActiveResonances(fortressBuild.installedMemories)).toContain('RES_FORTRESS');
    const simFortress = runBossSimulation(fortressBuild, (s) =>
      s.enemy.nextIntent.type === 'HEAVY_ATTACK' ||
      s.enemy.nextIntent.type === 'DRAIN_EN'
        ? 'GUARD'
        : 'FIGHT',
    );
    expect(simFortress.totalDamageDealt).toBeGreaterThan(2000);
    expect(
      simFortress.state.logs.some((l) => l.type === 'RES_FORTRESS_GUARD'),
    ).toBe(true);
    expect(
      simFortress.state.logs.some((l) => l.type === 'GUARD_REFLECT'),
    ).toBe(true);
    expect(simFortress.state.status).not.toBe('DEFEAT');
  });

  it('AudioManagerV2 は Node/非ブラウザ環境・未配置ファイルでも例外を出さず安全にフォールバックする', () => {
    const audio = new AudioManagerV2();
    audio.setSettings(true, true);
    audio.unlockAudio();
    audio.setBgmTrack('town');
    audio.setBgmTrack('dungeon');
    audio.setBgmTrack('battle');
    audio.setBgmTrack('lastbattle');
    expect(audio.getCurrentTrack()).toBe('lastbattle');

    const seList: SoundEffectType[] = [
      'step',
      'encounter',
      'bossWarn',
      'event',
      'return',
      'karma',
      'attack',
      'hit',
      'critical',
      'evade',
      'guard',
      'magic',
      'magicHeal',
      'passive',
      'glitch',
      'run',
      'victory',
      'wipeout',
      'click',
      'cancel',
      'equip',
      'unequip',
      'identify',
      'curse',
      'purify',
      'coin',
      'inn',
      'save',
      'error',
    ];
    for (const se of seList) {
      expect(() => audio.playSe(se)).not.toThrow();
    }

    audio.setSettings(false, false);
    audio.setBgmTrack(null);
    expect(audio.getCurrentTrack()).toBeNull();
  });
});
