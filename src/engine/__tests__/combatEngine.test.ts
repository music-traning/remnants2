import { describe, expect, it } from 'vitest';
import { PHASE1_PASSIVES } from '../../data/passivesV2';
import type { EnemyV2, MemoryItemV2, PlayerV2, RngFn } from '../../types/gameV2';
import {
  createCombatState,
  determineNextIntent,
  executeCombatTurn,
} from '../combatEngine';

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
    id: overrides.id ?? 'mem-1',
    templateId: overrides.templateId ?? 'def_001',
    isIdentified: true,
    category: overrides.category ?? 'Defense',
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
      originText: 'テスト由来',
      priestMemo: 'テストメモ',
      itemNameEn: 'Test',
      originTextEn: 'Origin',
      priestMemoEn: 'Memo',
    },
  };
}

function makePlayer(overrides: Partial<PlayerV2> = {}): PlayerV2 {
  return {
    level: 5,
    currentEXP: 0,
    maxHP: 300,
    currentHP: 300,
    maxMP: 100,
    currentMP: 50,
    totalCapacity: 15,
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

function makeEnemy(overrides: Partial<EnemyV2> = {}): EnemyV2 {
  return {
    id: 'enemy-1',
    nameKey: 'enemy.test',
    hp: 500,
    maxHp: 500,
    attack: 50,
    defense: 10,
    speed: 10,
    isBoss: false,
    patternIndex: 0,
    nextIntent: {
      type: 'ATTACK',
      multiplier: 1.0,
    },
    vulnerableTurns: 0,
    ...overrides,
  };
}

describe('combatEngine', () => {
  describe('耐える（GUARD）コマンド & GUARD_REFLECT / GUARD_NEXT_AMP', () => {
    it('被ダメ50%軽減・MP最大値10%回復・GUARD_REFLECT(軽減分150%固定反撃)・GUARD_NEXT_AMP(次ターンAddBucket+0.60)が連動する', () => {
      const player = makePlayer({
        currentMP: 40,
        maxMP: 100,
        installedMemories: [
          makeMemory({
            id: 'm-reflect',
            statModifiers: { defense: 7 }, // Lv5基礎DEF13 + 7 = 20
            passive: PHASE1_PASSIVES.GUARD_REFLECT,
          }),
          makeMemory({
            id: 'm-amp',
            statModifiers: { attack: 28 }, // Lv5基礎ATK22 + 28 = 50
            passive: PHASE1_PASSIVES.GUARD_NEXT_AMP,
          }),
        ],
      });
      // EnemyATK 50 * 2.2 (HEAVY_ATTACK) - EffDEF 20 = 90 -> Guard で 45, 軽減45 -> 反射 floor(45*1.5)=67
      const enemy = makeEnemy({
        hp: 500,
        attack: 50,
        defense: 10,
        nextIntent: { type: 'HEAVY_ATTACK', multiplier: 2.2 },
      });

      const state0 = createCombatState(player, enemy, 5);
      // Turn 1: GUARD（末尾の次インテント抽選に 0.0 を渡し、Turn 2 は ATTACK にする）
      const state1 = executeCombatTurn(state0, { type: 'GUARD' }, () => 0.0);

      // 被ダメ45、MP +10 (40 -> 50)
      expect(state1.player.currentHP).toBe(300 - 45);
      expect(state1.player.currentMP).toBe(50);
      // GUARD_REFLECT 67固定反撃
      expect(state1.enemy.hp).toBe(500 - 67);
      // HEAVY_ATTACK 実行後、敵に vulnerableTurns = 1 が付与されている
      expect(state1.enemy.vulnerableTurns).toBe(1);
      expect(state1.enemy.nextIntent.type).toBe('ATTACK');
      // GUARD_NEXT_AMP が次ターン向けに有効化されている
      expect(state1.guardNextAmpActive).toBe(true);
      // イミュータビリティ確認（元の state0 は不変）
      expect(state0.player.currentHP).toBe(300);
      expect(state0.enemy.hp).toBe(500);

      // 次ターン通常攻撃: Base = 50 - floor(10 * 0.8) = 42
      // AddBucket = +0.60 (GUARD_NEXT_AMP), VulnMult = 1.25, 非クリティカル
      // floor(42 * 1.6 * 1.25) = floor(84) = 84
      const state2 = executeCombatTurn(
        state1,
        { type: 'FIGHT' },
        createSequenceRng([0.99, 0.99, 0.0]),
      );
      expect(state2.enemy.hp).toBe(500 - 67 - 84);
      expect(state2.guardNextAmpActive).toBe(false);
      // vulnerableTurns は消費されて0に戻る
      expect(state2.enemy.vulnerableTurns).toBe(0);
    });
  });

  describe('敵の予兆（インテント）6種', () => {
    it('DRAIN_EN: 通常時は0.6倍攻撃＋手持ちEn10%奪取、「耐える」時はEn奪取無効化', () => {
      const player = makePlayer({ currentEn: 1000 });
      const enemy = makeEnemy({
        attack: 50, // 50 * 0.6 = 30, EffDEF = 13 -> 17ダメ
        nextIntent: { type: 'DRAIN_EN', multiplier: 0.6 },
      });

      // 通常コマンド（FIGHT）では 100 En 奪われる
      const stateFight = executeCombatTurn(
        createCombatState(player, enemy, 5),
        { type: 'FIGHT' },
        () => 0.99,
      );
      expect(stateFight.player.currentEn).toBe(900);

      // 「耐える」コマンドでは En 奪取が無効化される
      const stateGuard = executeCombatTurn(
        createCombatState(player, enemy, 5),
        { type: 'GUARD' },
        () => 0.99,
      );
      expect(stateGuard.player.currentEn).toBe(1000);
      expect(
        stateGuard.logs.some((l) => l.type === 'DRAIN_EN_BLOCKED'),
      ).toBe(true);
    });

    it('CHARGE の次ターンは確定で HEAVY_ATTACK になる', () => {
      const enemy = makeEnemy({
        attack: 40,
        nextIntent: { type: 'CHARGE', multiplier: 0 },
      });
      const state0 = createCombatState(makePlayer(), enemy, 5);
      const state1 = executeCombatTurn(state0, { type: 'FIGHT' }, () => 0.99);

      expect(state1.enemy.nextIntent.type).toBe('HEAVY_ATTACK');
      expect(state1.enemy.nextIntent.multiplier).toBe(2.2);
      expect(state1.player.currentHP).toBe(300); // CHARGE ターンは攻撃なし
    });

    it('CORRUPT_SLOT は装備記憶を2ターン封印し、期間経過後に自動解除される', () => {
      const player = makePlayer({
        installedMemories: [
          makeMemory({ id: 'slot-0', statModifiers: { attack: 30 } }),
        ],
      });
      const enemy = makeEnemy({
        attack: 20,
        nextIntent: { type: 'CORRUPT_SLOT', multiplier: 0 },
      });

      // Turn 1: CORRUPT_SLOT で isSealedUntilTurn = 1 + 2 = 3 に封印
      const t1 = executeCombatTurn(
        createCombatState(player, enemy, 5),
        { type: 'FIGHT' },
        () => 0.0,
      );
      expect(t1.player.installedMemories[0]?.isSealedUntilTurn).toBe(3);

      // Turn 2, Turn 3: まだ封印中
      const t2 = executeCombatTurn(
        {
          ...t1,
          enemy: { ...t1.enemy, nextIntent: { type: 'CHARGE', multiplier: 0 } },
        },
        { type: 'GUARD' },
        () => 0.99,
      );
      expect(t2.player.installedMemories[0]?.isSealedUntilTurn).toBe(3);

      const t3 = executeCombatTurn(
        {
          ...t2,
          enemy: { ...t2.enemy, nextIntent: { type: 'CHARGE', multiplier: 0 } },
        },
        { type: 'GUARD' },
        () => 0.99,
      );
      expect(t3.player.installedMemories[0]?.isSealedUntilTurn).toBe(3);

      // Turn 4: 4 > 3 となり自動封印解除
      const t4 = executeCombatTurn(
        {
          ...t3,
          enemy: { ...t3.enemy, nextIntent: { type: 'CHARGE', multiplier: 0 } },
        },
        { type: 'GUARD' },
        () => 0.99,
      );
      expect(t4.player.installedMemories[0]?.isSealedUntilTurn).toBeUndefined();
    });

    it('GLITCH_PULSE は深度20以降限定で抽選され、HP/MP割合干渉または一時デバフを発生させる', () => {
      const enemy = makeEnemy();
      // 深度19ではどんな rng 値でも GLITCH_PULSE は出ない
      for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
        const intent = determineNextIntent(enemy, 19, 10, () => r);
        expect(intent.type).not.toBe('GLITCH_PULSE');
      }
      // 深度20では rng = 0.99 で GLITCH_PULSE が出る
      const deepIntent = determineNextIntent(enemy, 20, 10, () => 0.99);
      expect(deepIntent.type).toBe('GLITCH_PULSE');

      // 実行検証（割合干渉パス: rng = 0.1 < 0.5）
      const sDrain = executeCombatTurn(
        createCombatState(
          makePlayer({ currentHP: 200, currentMP: 100 }),
          makeEnemy({ nextIntent: { type: 'GLITCH_PULSE', multiplier: 0 } }),
          20,
        ),
        { type: 'FIGHT' },
        createSequenceRng([0.99, 0.1, 0.1]),
      );
      expect(sDrain.player.currentHP).toBe(200 - Math.floor(200 * 0.15));
      expect(sDrain.player.currentMP).toBe(100 - Math.floor(100 * 0.2));

      // 実行検証（一時デバフパス: rng = 0.8 >= 0.5）
      const sDebuff = executeCombatTurn(
        createCombatState(
          makePlayer({ currentHP: 200, currentMP: 100 }),
          makeEnemy({ nextIntent: { type: 'GLITCH_PULSE', multiplier: 0 } }),
          20,
        ),
        { type: 'FIGHT' },
        createSequenceRng([0.99, 0.8, 0.1]),
      );
      expect(sDebuff.glitchDebuffTurns).toBe(2);
    });
  });

  describe('回避時パッシブ（EVADE_AUTO_CAST）＆呪い自傷トリガー分離＆逃走制限', () => {
    it('EVADE_AUTO_CAST: 回避時に装備中 MagicAttack を MP0 発動し、無ければ ATK×0.8 反撃する', () => {
      // 1) MagicAttack 記憶がある場合 -> MP消費0で自動発動
      const magicMem = makeMemory({
        id: 'mag-auto',
        category: 'Magic',
        cost: 3,
        attachedSpell: {
          id: 'spell-bolt',
          type: 'MagicAttack',
          nameKey: 'spell.bolt',
          powerMultiplier: 1.0,
          mpCost: 25,
        },
        passive: PHASE1_PASSIVES.EVADE_AUTO_CAST,
      });
      const playerWithMagic = makePlayer({
        level: 5,
        maxMP: 100,
        currentMP: 10, // 通常ならMP不足でもMP0で発動できる
        installedMemories: [magicMem],
      });
      const enemy1 = makeEnemy({
        hp: 1000,
        nextIntent: { type: 'ATTACK', multiplier: 1.0 },
      });

      // rng: [0.99(非クリ), 0.0(回避成功), 0.5(次インテント)]
      const resMagic = executeCombatTurn(
        createCombatState(playerWithMagic, enemy1, 5),
        { type: 'FIGHT' },
        createSequenceRng([0.99, 0.0, 0.5]),
      );
      expect(resMagic.player.currentHP).toBe(300); // 回避したので無傷
      expect(resMagic.player.currentMP).toBe(10); // MP消費 0
      expect(
        resMagic.logs.some((l) => l.type === 'EVADE_AUTO_CAST_SPELL'),
      ).toBe(true);

      // 2) MagicAttack が無い場合 -> floor(EffATK * 0.8) 反撃
      const evadeMem = makeMemory({
        id: 'sup-evade',
        category: 'Support',
        statModifiers: { attack: 28 }, // Lv5基礎ATK22 + 28 = 50 -> 反撃 floor(50*0.8)=40
        passive: PHASE1_PASSIVES.EVADE_AUTO_CAST,
      });
      const resCounter = executeCombatTurn(
        createCombatState(
          makePlayer({ installedMemories: [evadeMem] }),
          makeEnemy({ hp: 500, defense: 10 }),
          5,
        ),
        { type: 'FIGHT' },
        createSequenceRng([0.99, 0.0, 0.5]),
      );
      const counterLog = resCounter.logs.find(
        (l) => l.type === 'EVADE_AUTO_CAST_COUNTER',
      );
      expect(counterLog?.value).toBe(40);
    });

    it('呪いスリップダメージは ON_CURSE_TICK で処理され、ON_DAMAGE_TAKEN を発火させない', () => {
      const cursed = makeMemory({
        id: 'cursed-1',
        hasCurse: true,
        curseDamagePerTurn: 15,
      });
      const state0 = createCombatState(
        makePlayer({ installedMemories: [cursed] }),
        makeEnemy({ nextIntent: { type: 'CHARGE', multiplier: 0 } }),
        5,
      );

      const state1 = executeCombatTurn(state0, { type: 'GUARD' }, () => 0.5);
      expect(state1.player.currentHP).toBe(300 - 15);
      expect(state1.curseTickEventCount).toBe(1);
      expect(state1.damageTakenEventCount).toBe(0);
    });

    it('ボス戦では RUN（逃げる）が失敗し、通常戦では成功できる', () => {
      const bossState = executeCombatTurn(
        createCombatState(
          makePlayer(),
          makeEnemy({ isBoss: true, nextIntent: { type: 'CHARGE', multiplier: 0 } }),
          30,
        ),
        { type: 'RUN' },
        () => 0.0,
      );
      expect(bossState.status).toBe('ONGOING');
      expect(bossState.logs.some((l) => l.type === 'RUN_FAILED_BOSS')).toBe(true);

      const normalState = executeCombatTurn(
        createCombatState(makePlayer(), makeEnemy({ isBoss: false }), 5),
        { type: 'RUN' },
        () => 0.0,
      );
      expect(normalState.status).toBe('ESCAPED');
    });
  });

  describe('戦闘終了・逃走・敗北時の状態クリーンアップ保証', () => {
    it('勝利時に一時スロット封印(isSealedUntilTurn)・防御チャージ・一時デバフがリセットされる', () => {
      const sealedMem = makeMemory({
        id: 'sealed-slot',
        isSealedUntilTurn: 9,
      });
      const state0 = {
        ...createCombatState(
          makePlayer({ installedMemories: [sealedMem] }),
          makeEnemy({ hp: 5, defense: 0 }),
          5,
        ),
        guardNextAmpActive: true,
        glitchDebuffTurns: 2,
      };

      const won = executeCombatTurn(state0, { type: 'FIGHT' }, () => 0.99);
      expect(won.status).toBe('VICTORY');
      expect(won.player.installedMemories[0]?.isSealedUntilTurn).toBeUndefined();
      expect(won.guardNextAmpActive).toBe(false);
      expect(won.glitchDebuffTurns).toBe(0);
    });

    it('逃走時に一時スロット封印(isSealedUntilTurn)・防御チャージ・一時デバフがリセットされる', () => {
      const sealedMem = makeMemory({
        id: 'sealed-slot',
        isSealedUntilTurn: 9,
      });
      const state0 = {
        ...createCombatState(
          makePlayer({ installedMemories: [sealedMem] }),
          makeEnemy({ isBoss: false }),
          5,
        ),
        guardNextAmpActive: true,
        glitchDebuffTurns: 2,
      };

      const escaped = executeCombatTurn(state0, { type: 'RUN' }, () => 0.0);
      expect(escaped.status).toBe('ESCAPED');
      expect(
        escaped.player.installedMemories[0]?.isSealedUntilTurn,
      ).toBeUndefined();
      expect(escaped.guardNextAmpActive).toBe(false);
      expect(escaped.glitchDebuffTurns).toBe(0);
    });

    it('敗北時に一時スロット封印(isSealedUntilTurn)・防御チャージ・一時デバフがリセットされる', () => {
      const sealedMem = makeMemory({
        id: 'sealed-slot',
        isSealedUntilTurn: 9,
      });
      const state0 = {
        ...createCombatState(
          makePlayer({
            currentHP: 1,
            installedMemories: [sealedMem],
          }),
          makeEnemy({
            attack: 500,
            nextIntent: { type: 'ATTACK', multiplier: 1.0 },
          }),
          5,
        ),
        guardNextAmpActive: true,
        glitchDebuffTurns: 2,
      };

      const defeated = executeCombatTurn(state0, { type: 'GUARD' }, () => 0.99);
      expect(defeated.status).toBe('DEFEAT');
      expect(
        defeated.player.installedMemories[0]?.isSealedUntilTurn,
      ).toBeUndefined();
      expect(defeated.guardNextAmpActive).toBe(false);
      expect(defeated.glitchDebuffTurns).toBe(0);
    });
  });
});
