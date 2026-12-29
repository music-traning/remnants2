import { describe, expect, it } from 'vitest';
import { EXPLORATION_EVENTS } from '../../data/eventsV2';
import memoryMasterV2Json from '../../data/memoryMasterV2.json';
import type {
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
  RngFn,
} from '../../types/gameV2';
import {
  addCombatVictoryHeat,
  addMemoryToCache,
  advanceExploreStep,
  calculateReturnCost,
  castReturnSpell,
  createDiveSession,
  getAvailableCheckpoints,
  getHeatRewardMultiplier,
  getRarityWeightsForDepth,
  resolveExplorationEvent,
  resolvePendingDrop,
  rollExplorationEvent,
  toggleProtectedMemory,
} from '../exploreEngine';
import { applyCombatRewards, createEnemyForDepth } from '../townEngine';

const memoryMasterV2 = memoryMasterV2Json as MemoryMasterV2;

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
    templateId: 'phy_001',
    isIdentified: overrides.isIdentified ?? false,
    category: overrides.category ?? 'Physical',
    rarity: overrides.rarity ?? 'Rare',
    toneTag: overrides.toneTag ?? 'Dark',
    cost: overrides.cost ?? 3,
    statModifiers: overrides.statModifiers ?? { attack: 20, defense: -5 },
    hasCurse: overrides.hasCurse ?? false,
    curseDamagePerTurn: overrides.curseDamagePerTurn ?? 0,
    baseValue: 360,
    attachedSpell: overrides.attachedSpell,
    passive: overrides.passive,
    isLocked: false,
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
    level: 5,
    currentEXP: 0,
    maxHP: 200,
    currentHP: 160,
    maxMP: 100,
    currentMP: 80,
    totalCapacity: 15,
    maxSlots: 4,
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

describe('Phase 2: Heat・悪魔的二択イベント8種・Return魔法・チェックポイント', () => {
  describe('未帰還ブースト（abyssalHeat）＆チェックポイント', () => {
    it('Heat 蓄積・報酬倍率・帰還コスト補正・高レア抽選シフトが仕様通り機能する', () => {
      let session = createDiveSession(0);
      // 5歩進んで深度0->1 (+10 Heat)
      for (let i = 0; i < 5; i += 1) {
        session = advanceExploreStep(session, () => 0.99).session;
      }
      expect(session.currentDepth).toBe(1);
      expect(session.abyssalHeat).toBe(10);

      // 敵撃破で +5 Heat
      session = addCombatVictoryHeat(session);
      expect(session.abyssalHeat).toBe(15);

      // 報酬倍率: Heat 100 -> 1.5倍, Heat 200 -> 2.0倍
      expect(getHeatRewardMultiplier(0)).toBe(1.0);
      expect(getHeatRewardMultiplier(100)).toBe(1.5);
      expect(getHeatRewardMultiplier(200)).toBe(2.0);

      const enemy = createEnemyForDepth(10, 10, () => 0.5);
      const r0 = applyCombatRewards(makePlayer(), enemy, 10, 0);
      const r200 = applyCombatRewards(makePlayer(), enemy, 10, 200);
      expect(r200.gainedExp).toBe(r0.gainedExp * 2);
      expect(r200.gainedEn).toBe(r0.gainedEn * 2);

      // 帰還コスト補正: depth 10, Heat 200 -> floor(10 * 100 * 2.0) = 2000
      expect(calculateReturnCost(10, 0, false)).toBe(1000);
      expect(calculateReturnCost(10, 200, false)).toBe(2000);

      // 高レア抽選シフト: Heat 200 では Epic/Legendary 合計ウェイトが増加
      const w0 = getRarityWeightsForDepth(10, 0);
      const w200 = getRarityWeightsForDepth(10, 200);
      expect(w200.Epic + w200.Legendary).toBeGreaterThan(w0.Epic + w0.Legendary);
      expect(w200.Common).toBeLessThan(w0.Common);
    });

    it('チェックポイントは到達最深部に応じて 0, 5, 10, 15, 20, 25（上限25）を返す', () => {
      expect(getAvailableCheckpoints(0)).toEqual([0]);
      expect(getAvailableCheckpoints(4)).toEqual([0]);
      expect(getAvailableCheckpoints(12)).toEqual([0, 5, 10]);
      expect(getAvailableCheckpoints(25)).toEqual([0, 5, 10, 15, 20, 25]);
      expect(getAvailableCheckpoints(30)).toEqual([0, 5, 10, 15, 20, 25]);
    });
  });

  describe('悪魔的二択イベント8種 & クールダウン', () => {
    it('イベント発生後2歩未満はイベントが発生しない（クールダウン検証）', () => {
      let session = createDiveSession(5);
      // 1歩目: roll = 0.40 (0.30 <= r < 0.50) -> EVENT 発生、stepsSinceLastEvent = 0
      const e1 = advanceExploreStep(session, createSequenceRng([0.4, 0.1]));
      expect(e1.outcome).toBe('EVENT');
      expect(e1.session.activeEvent).not.toBeNull();
      expect(e1.session.stepsSinceLastEvent).toBe(0);

      // イベント解決後に次の1歩目（stepsSinceLastEvent が 0->1 < 2）: 同じ roll 0.40 でも QUIET になる
      const afterClear = { ...e1.session, activeEvent: null };
      const stepCooldown = advanceExploreStep(afterClear, () => 0.4);
      expect(stepCooldown.outcome).toBe('QUIET');
      expect(stepCooldown.session.stepsSinceLastEvent).toBe(1);

      // さらに次の歩（1->2 >= 2）: roll 0.40 で再び EVENT 発生可能
      const stepReady = advanceExploreStep(
        stepCooldown.session,
        createSequenceRng([0.4, 0.1]),
      );
      expect(stepReady.outcome).toBe('EVENT');
    });

    it('1) 壊れたデバッグ端末: RISK(HP-25%→Meta Epic↑+Heat+25) / SAFE(MP+30%+En)', () => {
      const baseSession = {
        ...createDiveSession(8),
        activeEvent: EXPLORATION_EVENTS.BROKEN_DEBUG_TERMINAL,
      };
      const risk = resolveExplorationEvent(
        makePlayer({ maxHP: 200, currentHP: 200 }),
        baseSession,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.ok).toBe(true);
      expect(risk.player.currentHP).toBe(150);
      expect(risk.session.abyssalHeat).toBe(25);
      expect(risk.session.cachedMemories).toHaveLength(1);
      expect(risk.session.cachedMemories[0]?.toneTag).toBe('Meta');
      expect(['Epic', 'Legendary']).toContain(
        risk.session.cachedMemories[0]?.rarity,
      );

      const safe = resolveExplorationEvent(
        makePlayer({ maxMP: 100, currentMP: 40, currentEn: 100 }),
        baseSession,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.player.currentMP).toBe(70);
      expect(safe.player.currentEn).toBeGreaterThan(100);
    });

    it('2) 野良の破戒僧: RISK(キャッシュ未鑑定を無料鑑定・50%呪い付与) / SAFE(無視)', () => {
      let session = createDiveSession(5);
      session = addMemoryToCache(
        session,
        makeMemory({ id: 'u1', isIdentified: false, hasCurse: false, cost: 3 }),
      ).session;
      session = {
        ...session,
        activeEvent: EXPLORATION_EVENTS.STRAY_PRIEST_PHANTOM,
      };

      // rng = 0.2 < 0.5 -> 呪い付与
      const cursedRes = resolveExplorationEvent(
        makePlayer(),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.2,
      );
      expect(cursedRes.ok).toBe(true);
      expect(cursedRes.session.cachedMemories[0]?.isIdentified).toBe(true);
      expect(cursedRes.session.cachedMemories[0]?.hasCurse).toBe(true);
      expect(cursedRes.session.cachedMemories[0]?.curseDamagePerTurn).toBe(15);

      // SAFE
      const safeRes = resolveExplorationEvent(
        makePlayer(),
        session,
        'SAFE',
        memoryMasterV2,
        () => 0.2,
      );
      expect(safeRes.session.cachedMemories[0]?.isIdentified).toBe(false);
    });

    it('3) 血濡れの天秤: RISK(キャッシュ1枠捧げて無料帰還手形獲得) / SAFE(立ち去る)', () => {
      let session = createDiveSession(10);
      session = addMemoryToCache(session, makeMemory({ id: 'sac-1' })).session;
      session = { ...session, activeEvent: EXPLORATION_EVENTS.BLOOD_SCALE };

      const risk = resolveExplorationEvent(
        makePlayer(),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.ok).toBe(true);
      expect(risk.session.cachedMemories).toHaveLength(0);
      expect(risk.session.hasFreeReturnTicket).toBe(true);
      expect(calculateReturnCost(10, 50, risk.session.hasFreeReturnTicket)).toBe(0);
    });

    it('4) 記憶の浸食泉: RISK(HP/MP全回復+マイナス無効+En-30%+MaxHP-15%) / SAFE(HP+30%)', () => {
      const session = {
        ...createDiveSession(10),
        activeEvent: EXPLORATION_EVENTS.EROSION_SPRING,
      };
      const risk = resolveExplorationEvent(
        makePlayer({ maxHP: 200, currentHP: 50, maxMP: 100, currentMP: 10, currentEn: 1000 }),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.player.currentEn).toBe(700);
      expect(risk.session.tempDisableNegatives).toBe(true);
      expect(risk.session.tempMaxHpPenaltyRatio).toBeCloseTo(0.15);
      expect(risk.player.currentHP).toBe(170); // floor(200 * 0.85)
      expect(risk.player.currentMP).toBe(100);

      const safe = resolveExplorationEvent(
        makePlayer({ maxHP: 200, currentHP: 50 }),
        session,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.player.currentHP).toBe(110);
    });

    it('5) 呪いの共鳴碑: RISK(呪い記憶の正ステ恒久+20%＆自傷2倍) / SAFE(Heat-20)', () => {
      const cursedMem = makeMemory({
        id: 'c-inst',
        isIdentified: true,
        hasCurse: true,
        curseDamagePerTurn: 15,
        statModifiers: { attack: 20, defense: -5 },
      });
      const session = {
        ...createDiveSession(10),
        abyssalHeat: 50,
        activeEvent: EXPLORATION_EVENTS.CURSE_RESONANCE_MONOLITH,
      };

      const risk = resolveExplorationEvent(
        makePlayer({ installedMemories: [cursedMem] }),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.ok).toBe(true);
      expect(risk.player.installedMemories[0]?.statModifiers.attack).toBe(24);
      expect(risk.player.installedMemories[0]?.statModifiers.defense).toBe(-5); // 負ステはそのまま
      expect(risk.player.installedMemories[0]?.curseDamagePerTurn).toBe(30);

      const safe = resolveExplorationEvent(
        makePlayer({ installedMemories: [cursedMem] }),
        session,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.session.abyssalHeat).toBe(30);
    });

    it('6) 未処理のガベージ領域: RISK(未鑑定3つ獲得＋深度+3逃走不可強制戦闘) / SAFE(キャッシュ1破棄でMP全回復)', () => {
      let session = createDiveSession(10, 2); // 満杯キューテストも兼ねて上限2
      session = {
        ...session,
        activeEvent: EXPLORATION_EVENTS.UNPROCESSED_GARBAGE,
      };

      const risk = resolveExplorationEvent(
        makePlayer(),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.ok).toBe(true);
      expect(risk.session.cachedMemories).toHaveLength(2);
      expect(risk.session.pendingDropMemory).not.toBeNull();
      expect(risk.forcedCombat).toEqual({ depth: 13, cannotEscape: true });

      // pendingDrop 解消確認
      const resolved = resolvePendingDrop(risk.session, { type: 'DISCARD_NEW' });
      expect(resolved.pendingDropMemory).toBeNull();

      // SAFE
      let sessionForSafe = addMemoryToCache(
        createDiveSession(10),
        makeMemory({ id: 'drop-me' }),
      ).session;
      sessionForSafe = {
        ...sessionForSafe,
        activeEvent: EXPLORATION_EVENTS.UNPROCESSED_GARBAGE,
      };
      const safe = resolveExplorationEvent(
        makePlayer({ maxMP: 100, currentMP: 10 }),
        sessionForSafe,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.session.cachedMemories).toHaveLength(0);
      expect(safe.player.currentMP).toBe(100);
    });

    it('7) 死体の懐: RISK(パッシブ確定記憶＋次戦敵ATK/HP+20%) / SAFE(少量En)', () => {
      const session = {
        ...createDiveSession(12),
        activeEvent: EXPLORATION_EVENTS.CORPSE_POCKET,
      };
      const risk = resolveExplorationEvent(
        makePlayer(),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.5,
      );
      expect(risk.ok).toBe(true);
      expect(risk.session.cachedMemories[0]?.passive).toBeDefined();
      expect(risk.session.nextEnemyBuffRatio).toBeCloseTo(0.2);

      // 次戦敵強化の適用確認
      const baseEnemy = createEnemyForDepth(12, 10, () => 0.5, false, {
        buffRatio: 0,
      });
      const buffedEnemy = createEnemyForDepth(12, 10, () => 0.5, false, {
        buffRatio: risk.session.nextEnemyBuffRatio,
      });
      expect(buffedEnemy.maxHp).toBe(Math.floor(baseEnemy.maxHp * 1.2));
      expect(buffedEnemy.attack).toBe(Math.floor(baseEnemy.attack * 1.2));

      const safe = resolveExplorationEvent(
        makePlayer({ currentEn: 100 }),
        session,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.player.currentEn).toBeGreaterThan(100);
    });

    it('8) 帰還の抜け道: 深度15以降限定、RISK(無料即時帰還＋非保護1枠ロスト) / SAFE(見送りHeat+30)', () => {
      // 深度14では出現しない
      for (const r of [0, 0.2, 0.5, 0.8, 0.99]) {
        expect(rollExplorationEvent(14, () => r).id).not.toBe('RETURN_SHORTCUT');
      }
      // 深度15では出現する
      expect(rollExplorationEvent(15, () => 0.99).id).toBe('RETURN_SHORTCUT');

      let session = createDiveSession(15);
      session = addMemoryToCache(session, makeMemory({ id: 'keep-wedge' })).session;
      session = addMemoryToCache(session, makeMemory({ id: 'lose-me' })).session;
      session = toggleProtectedMemory(session, 'keep-wedge', 1).session;
      session = {
        ...session,
        activeEvent: EXPLORATION_EVENTS.RETURN_SHORTCUT,
      };

      const risk = resolveExplorationEvent(
        makePlayer({ currentEn: 0 }),
        session,
        'RISK',
        memoryMasterV2,
        () => 0.0,
      );
      expect(risk.ok).toBe(true);
      expect(risk.returnedToTown?.outcome).toBe('NORMAL_RETURN');
      expect(risk.returnedToTown?.paidEn).toBe(0);
      expect(risk.player.inventory.map((m) => m.id)).toEqual(['keep-wedge']);

      const safe = resolveExplorationEvent(
        makePlayer(),
        session,
        'SAFE',
        memoryMasterV2,
        () => 0.5,
      );
      expect(safe.session.abyssalHeat).toBe(30);
    });
  });

  describe('魔法「帰還の道標（Return）」バランス調整', () => {
    it('1潜行1回限定・MP50消費・Heatリセット・帰還コスト半額（端数切捨）で即時帰還する', () => {
      const returnMem = makeMemory({
        id: 'ret-mem',
        isIdentified: true,
        category: 'Support',
        attachedSpell: {
          id: 'spell-return',
          type: 'Return',
          nameKey: 'spell.return',
          powerMultiplier: 1.0,
          mpCost: 50,
        },
      });
      const player = makePlayer({
        currentMP: 60,
        currentEn: 1000,
        installedMemories: [returnMem],
      });

      // depth 5, Heat 200 -> 通常帰還費 1000 En。Return使用で Heat=0 (base 500) -> 半額 250 En！
      let session = createDiveSession(5);
      session = { ...session, abyssalHeat: 200 };
      session = addMemoryToCache(session, makeMemory({ id: 'loot-1' })).session;

      const castRes = castReturnSpell(player, session);
      expect(castRes.ok).toBe(true);
      expect(castRes.returnResult?.outcome).toBe('NORMAL_RETURN');
      expect(castRes.returnResult?.paidEn).toBe(250);
      expect(castRes.player.currentMP).toBe(10); // 60 - 50
      expect(castRes.player.currentEn).toBe(750); // 1000 - 250
      expect(castRes.player.inventory.map((m) => m.id)).toEqual(['loot-1']);

      // 既に usedReturnSpell = true の潜行では2回目不可
      const secondTry = castReturnSpell(player, {
        ...session,
        usedReturnSpell: true,
      });
      expect(secondTry.ok).toBe(false);
      expect(secondTry.reason).toBe('ALREADY_USED');

      // MP不足（49以下）では不可
      const lowMpTry = castReturnSpell(
        { ...player, currentMP: 49 },
        session,
      );
      expect(lowMpTry.ok).toBe(false);
      expect(lowMpTry.reason).toBe('INSUFFICIENT_MP');
    });
  });
});
