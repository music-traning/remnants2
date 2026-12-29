import { describe, expect, it } from 'vitest';
import memoryMasterV2Json from '../../data/memoryMasterV2.json';
import type {
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
  RngFn,
} from '../../types/gameV2';
import {
  addMemoryToCache,
  advanceExploreStep,
  calculateDepth,
  calculateReturnCost,
  createDiveSession,
  generateDroppedMemory,
  getPassiveChanceForDepth,
  getUnidentifiedAuraKey,
  handleWipeout,
  resolvePendingDrop,
  returnToTown,
  rollRarityByDepth,
  toggleProtectedMemory,
} from '../exploreEngine';

const memoryMasterV2 = memoryMasterV2Json as MemoryMasterV2;

function createSequenceRng(values: number[]): RngFn {
  let idx = 0;
  return () => {
    const v = values[idx] ?? values[values.length - 1] ?? 0.5;
    idx += 1;
    return v;
  };
}

function makeMemory(id: string): MemoryItemV2 {
  return {
    id,
    templateId: 'phy_001',
    isIdentified: false,
    category: 'Physical',
    rarity: 'Rare',
    toneTag: 'Dark',
    cost: 3,
    statModifiers: { attack: 15 },
    hasCurse: false,
    curseDamagePerTurn: 0,
    baseValue: 360,
    isLocked: false,
    flavorText: {
      itemName: `記憶-${id}`,
      originText: '由来',
      priestMemo: 'メモ',
      itemNameEn: `Memory-${id}`,
      originTextEn: 'Origin',
      priestMemoEn: 'Memo',
    },
  };
}

function makePlayer(overrides: Partial<PlayerV2> = {}): PlayerV2 {
  return {
    level: 5,
    currentEXP: 0,
    maxHP: 100,
    currentHP: 80,
    maxMP: 50,
    currentMP: 30,
    totalCapacity: 15,
    maxSlots: 4,
    maxInventorySize: 30,
    currentEn: 1000,
    stashedEn: 2000,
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

describe('memoryMasterV2 移行データ検証', () => {
  it('全256種に不変の templateId と有効な toneTag が付与されている', () => {
    const validTones = new Set(['Dark', 'Madness', 'Meta', 'Silence']);
    const seenIds = new Set<string>();
    let count = 0;

    for (const entries of Object.values(memoryMasterV2)) {
      for (const entry of entries) {
        expect(entry.templateId).toMatch(/^(phy|mag|def|hea|sup)_\d{3}$/);
        expect(seenIds.has(entry.templateId)).toBe(false);
        seenIds.add(entry.templateId);
        expect(validTones.has(entry.toneTag)).toBe(true);
        count += 1;
      }
    }

    expect(count).toBe(256);
  });
});

describe('exploreEngine', () => {
  describe('深度計算 & 深度連動ドロップテーブル', () => {
    it('歩数から深度を Math.min(Math.floor(steps / 5), 30) で算出し、深度30でボス戦になる', () => {
      expect(calculateDepth(0)).toBe(0);
      expect(calculateDepth(4)).toBe(0);
      expect(calculateDepth(5)).toBe(1);
      expect(calculateDepth(149)).toBe(29);
      expect(calculateDepth(150)).toBe(30);
      expect(calculateDepth(200)).toBe(30);

      let session = createDiveSession(29);
      session = { ...session, steps: 149, currentDepth: 29 };
      const stepRes = advanceExploreStep(session, () => 0.9);
      expect(stepRes.session.currentDepth).toBe(30);
      expect(stepRes.outcome).toBe('BOSS_ENCOUNTER');
    });

    it('深度帯別のレアリティ境界とパッシブ付与率が仕様通り動作する', () => {
      // 深度0〜5: Common 65% / Uncommon 30% / Rare 5% / Epic 0% / Legendary 0%
      expect(rollRarityByDepth(0, () => 0.0)).toBe('Common');
      expect(rollRarityByDepth(5, () => 0.64)).toBe('Common');
      expect(rollRarityByDepth(5, () => 0.65)).toBe('Uncommon');
      expect(rollRarityByDepth(5, () => 0.94)).toBe('Uncommon');
      expect(rollRarityByDepth(5, () => 0.95)).toBe('Rare');
      expect(rollRarityByDepth(5, () => 0.999)).toBe('Rare');

      // 深度23〜29: Common 0% / Uncommon 10% / Rare 30% / Epic 40% / Legendary 20%
      expect(rollRarityByDepth(25, () => 0.0)).toBe('Uncommon');
      expect(rollRarityByDepth(25, () => 0.1)).toBe('Rare');
      expect(rollRarityByDepth(25, () => 0.4)).toBe('Epic');
      expect(rollRarityByDepth(25, () => 0.8)).toBe('Legendary');

      // パッシブ付与率
      expect(getPassiveChanceForDepth(3, 0)).toBeCloseTo(0.1);
      expect(getPassiveChanceForDepth(10, 0)).toBeCloseTo(0.3);
      expect(getPassiveChanceForDepth(18, 0)).toBeCloseTo(0.55);
      expect(getPassiveChanceForDepth(25, 0)).toBeCloseTo(0.8);
      expect(getPassiveChanceForDepth(25, 100)).toBeCloseTo(1.0);

      // 未鑑定気配ラベル
      expect(getUnidentifiedAuraKey('Common')).toBe('aura.faint');
      expect(getUnidentifiedAuraKey('Uncommon')).toBe('aura.faint');
      expect(getUnidentifiedAuraKey('Rare')).toBe('aura.murky');
      expect(getUnidentifiedAuraKey('Epic')).toBe('aura.murky');
      expect(getUnidentifiedAuraKey('Legendary')).toBe('aura.madness_echo');
    });

    it('v2 マスタから未鑑定記憶を生成し、GLITCH_DEF_SWAP は Meta タグ記憶にのみ付与される', () => {
      const dropped = generateDroppedMemory(
        memoryMasterV2,
        25,
        createSequenceRng([0.85, 0.2, 0.0, 0.99, 0.0, 0.99]),
        { idGenerator: () => 'drop-001' },
      );

      expect(dropped.id).toBe('drop-001');
      expect(dropped.isIdentified).toBe(false);
      expect(dropped.rarity).toBe('Legendary');
      expect(dropped.templateId).toMatch(/^(phy|mag|def|hea|sup)_\d{3}$/);
      expect(dropped.passive).toBeDefined();

      // 非Meta記憶で GLITCH_DEF_SWAP が付かないことを確認
      for (let i = 0; i < 30; i++) {
        const mem = generateDroppedMemory(
          memoryMasterV2,
          25,
          createSequenceRng([0.5, 0.0, i / 30, 0.99, 0.0, (i % 10) / 10]),
          { forcePassive: true },
        );
        if (mem.toneTag !== 'Meta') {
          expect(mem.passive?.id).not.toBe('GLITCH_DEF_SWAP');
        }
      }
    });
  });

  describe('脳内キャッシュ制 & 保護枠（楔）', () => {
    it('上限8枠を超えると pendingDropMemory へ退避し、入替または見送りができる', () => {
      let session = createDiveSession(1, 8);
      for (let i = 1; i <= 8; i++) {
        const res = addMemoryToCache(session, makeMemory(`m${i}`));
        expect(res.status).toBe('ADDED');
        session = res.session;
      }
      expect(session.cachedMemories).toHaveLength(8);

      // 9個目でキャッシュ満杯 -> pendingDropMemory
      const fullRes = addMemoryToCache(session, makeMemory('m9'));
      expect(fullRes.status).toBe('CACHE_FULL');
      expect(fullRes.session.pendingDropMemory?.id).toBe('m9');

      // 見送り
      const discarded = resolvePendingDrop(fullRes.session, {
        type: 'DISCARD_NEW',
      });
      expect(discarded.pendingDropMemory).toBeNull();
      expect(discarded.cachedMemories).toHaveLength(8);

      // 既存1枠（保護枠含む）と入替
      const protectedState = toggleProtectedMemory(fullRes.session, 'm1', 1);
      expect(protectedState.isProtected).toBe(true);

      const replaced = resolvePendingDrop(protectedState.session, {
        type: 'REPLACE',
        replaceMemoryId: 'm1',
      });
      expect(replaced.pendingDropMemory).toBeNull();
      expect(replaced.cachedMemories.some((m) => m.id === 'm9')).toBe(true);
      expect(replaced.cachedMemories.some((m) => m.id === 'm1')).toBe(false);
      expect(replaced.protectedMemoryIds).not.toContain('m1');
    });

    it('保護枠は初期上限1枠まで指定可能', () => {
      let session = createDiveSession(1);
      session = addMemoryToCache(session, makeMemory('m1')).session;
      session = addMemoryToCache(session, makeMemory('m2')).session;

      const r1 = toggleProtectedMemory(session, 'm1', 1);
      expect(r1.changed).toBe(true);
      expect(r1.session.protectedMemoryIds).toEqual(['m1']);

      const r2 = toggleProtectedMemory(r1.session, 'm2', 1);
      expect(r2.changed).toBe(false);
      expect(r2.reason).toBe('MAX_PROTECTED_REACHED');
      expect(r2.session.protectedMemoryIds).toEqual(['m1']);
    });
  });

  describe('帰還・業の取り立て・全滅（Wipeout）', () => {
    it('通常帰還: 帰還費を支払い、脳内キャッシュ全量が倉庫へ定着する', () => {
      let session = createDiveSession(4);
      session = { ...session, abyssalHeat: 100 }; // cost = floor(4 * 100 * 1.5) = 600
      session = addMemoryToCache(session, makeMemory('m1')).session;
      session = addMemoryToCache(session, makeMemory('m2')).session;

      expect(calculateReturnCost(4, 100, false)).toBe(600);
      expect(calculateReturnCost(4, 100, true)).toBe(0);

      const result = returnToTown(makePlayer({ currentEn: 1000 }), session);
      expect(result.outcome).toBe('NORMAL_RETURN');
      expect(result.paidEn).toBe(600);
      expect(result.player.currentEn).toBe(400);
      expect(result.player.inventory.map((m) => m.id)).toEqual(['m1', 'm2']);
      expect(result.session.cachedMemories).toHaveLength(0);
    });

    it('業の取り立て（費用不足）: 所持En全額没収・ceil(depth/2)個没収(保護枠は最後尾)・不足分は最大HP永続-5(最低1)', () => {
      // depth = 5 -> 没収数 ceil(5/2) = 3個
      let session = createDiveSession(5);
      session = addMemoryToCache(session, makeMemory('p1')).session;
      session = addMemoryToCache(session, makeMemory('u1')).session;
      session = addMemoryToCache(session, makeMemory('u2')).session;
      session = addMemoryToCache(session, makeMemory('u3')).session;
      // p1 を保護枠に指定 -> u1, u2, u3 の非保護3個が没収され、p1 が生き残る
      session = toggleProtectedMemory(session, 'p1', 1).session;

      const debtRes = returnToTown(
        makePlayer({ currentEn: 100, stashedEn: 2000, maxHP: 100 }),
        session,
      );
      expect(debtRes.outcome).toBe('KARMA_DEBT');
      expect(debtRes.player.currentEn).toBe(0);
      expect(debtRes.player.stashedEn).toBe(2000); // 倉庫En安全
      expect(debtRes.confiscatedMemories.map((m) => m.id)).toEqual([
        'u1',
        'u2',
        'u3',
      ]);
      expect(debtRes.returnedMemories.map((m) => m.id)).toEqual(['p1']);
      expect(debtRes.player.inventory.map((m) => m.id)).toEqual(['p1']);
      expect(debtRes.maxHpPenalty).toBe(0);

      // 没収不足のテスト: depth = 10 (必要5個) なのにキャッシュ1個のみ -> 4個不足 -> maxHP -20
      let shortSession = createDiveSession(10);
      shortSession = addMemoryToCache(shortSession, makeMemory('only-1')).session;
      const shortRes = returnToTown(
        makePlayer({ currentEn: 0, maxHP: 15, currentHP: 15 }),
        shortSession,
      );
      expect(shortRes.maxHpPenalty).toBe(20);
      expect(shortRes.player.maxHP).toBe(1); // 最低1でクランプ
      expect(shortRes.player.currentHP).toBe(1);
    });

    it('全滅（Wipeout）: 保護枠以外のキャッシュはすべて消失し、保護枠のみ倉庫へ持ち帰る＋手持ちEn半減（倉庫En安全）', () => {
      let session = createDiveSession(12);
      session = addMemoryToCache(session, makeMemory('keep-wedge')).session;
      session = addMemoryToCache(session, makeMemory('lost-1')).session;
      session = addMemoryToCache(session, makeMemory('lost-2')).session;
      session = addMemoryToCache(session, makeMemory('lost-3')).session;
      session = toggleProtectedMemory(session, 'keep-wedge', 1).session;

      const player = makePlayer({
        maxHP: 120,
        currentHP: 0,
        currentEn: 501,
        stashedEn: 3000,
      });

      const wipeout = handleWipeout(player, session);

      expect(wipeout.outcome).toBe('WIPEOUT');
      // 保護枠のみ持ち帰り、それ以外は全消失
      expect(wipeout.returnedMemories.map((m) => m.id)).toEqual(['keep-wedge']);
      expect(wipeout.lostMemories.map((m) => m.id)).toEqual([
        'lost-1',
        'lost-2',
        'lost-3',
      ]);
      expect(wipeout.player.inventory.map((m) => m.id)).toEqual(['keep-wedge']);
      // 手持ちEn半減（floor(501/2)=250）、倉庫Enは安全
      expect(wipeout.player.currentEn).toBe(250);
      expect(wipeout.lostEn).toBe(251);
      expect(wipeout.player.stashedEn).toBe(3000);
      // 最大HPペナルティなし
      expect(wipeout.player.maxHP).toBe(120);
      expect(wipeout.session.cachedMemories).toHaveLength(0);
    });

    it('帰還・全滅のいずれでも装備記憶・倉庫記憶の一時封印(isSealedUntilTurn)が必ずリセットされる', () => {
      const sealedInstalled: MemoryItemV2 = {
        ...makeMemory('inst-1'),
        isSealedUntilTurn: 7,
      };
      let session = createDiveSession(2);
      session = addMemoryToCache(session, {
        ...makeMemory('cached-1'),
        isSealedUntilTurn: 5,
      }).session;
      session = toggleProtectedMemory(session, 'cached-1', 1).session;

      const ret = returnToTown(
        makePlayer({
          currentEn: 1000,
          installedMemories: [sealedInstalled],
        }),
        session,
      );
      expect(ret.player.installedMemories[0]?.isSealedUntilTurn).toBeUndefined();
      expect(ret.player.inventory[0]?.isSealedUntilTurn).toBeUndefined();

      const wipe = handleWipeout(
        makePlayer({
          currentEn: 1000,
          installedMemories: [sealedInstalled],
        }),
        session,
      );
      expect(wipe.player.installedMemories[0]?.isSealedUntilTurn).toBeUndefined();
      expect(wipe.player.inventory[0]?.isSealedUntilTurn).toBeUndefined();
    });
  });
});
