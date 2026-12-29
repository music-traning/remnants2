import { describe, expect, it } from 'vitest';
import { getManualSlotStorageKey, readSaveSlot } from '../saveEngine';
import {
  applyCombatRewards,
  calculateMaxSlots,
  calculateTotalCapacity,
  createEnemyForDepth,
  createInitialPlayer,
  depositEn,
  equipMemory,
  expandInventory,
  getCapacityTrainingCost,
  getFinalSlotUnlockCost,
  getIdentifyCost,
  getInventoryExpansionCost,
  identifyMemory,
  purifyCursedMemory,
  restAtInn,
  sellMemory,
  stripCursedMemory,
  trainCapacity,
  unequipMemory,
  unlockFinalSlot,
  withdrawEn,
} from '../townEngine';

describe('townEngine (Phase 1-3)', () => {
  it('単体鑑定・装備・通常解除・呪い剥離/浄化・単体売却が一貫して動作する', () => {
    const p0 = { ...createInitialPlayer(), currentEn: 10000 };
    const unid = p0.inventory.find((m) => !m.isIdentified)!;
    expect(unid).toBeDefined();

    // 未鑑定のまま装備は不可
    const eqFail = equipMemory(p0, unid.id);
    expect(eqFail.ok).toBe(false);
    expect(eqFail.message.key).toBe('townMsg.needIdentifyBeforeEquip');

    // 単体鑑定
    const idCost = getIdentifyCost(unid);
    const idRes = identifyMemory(p0, unid.id);
    expect(idRes.ok).toBe(true);
    expect(idRes.player.currentEn).toBe(p0.currentEn - idCost);
    expect(
      idRes.player.inventory.find((m) => m.id === unid.id)?.isIdentified,
    ).toBe(true);

    // 装備（スロット3枠・キャパ10以内）
    const eqRes = equipMemory(idRes.player, unid.id);
    expect(eqRes.ok).toBe(true);
    expect(eqRes.player.installedMemories).toHaveLength(3);

    // 呪い記憶は通常の unequipMemory では外せない
    const cursedUnequipFail = unequipMemory(eqRes.player, unid.id);
    expect(cursedUnequipFail.ok).toBe(false);
    expect(cursedUnequipFail.message.key).toBe('townMsg.cursedCannotUnequip');

    // 非呪い記憶は通常解除でき、封印フラグが残っていてもクリアされる
    const nonCursed = eqRes.player.installedMemories.find((m) => !m.hasCurse)!;
    const withSeal = {
      ...eqRes.player,
      installedMemories: eqRes.player.installedMemories.map((m) => ({
        ...m,
        isSealedUntilTurn: 5,
      })),
    };
    const uneqRes = unequipMemory(withSeal, nonCursed.id);
    expect(uneqRes.ok).toBe(true);
    expect(
      uneqRes.player.inventory.find((m) => m.id === nonCursed.id)
        ?.isSealedUntilTurn,
    ).toBeUndefined();

    // 呪い記憶を「剥離」で呪い維持のまま倉庫へ戻し、「浄化」で呪い消去
    const stripRes = stripCursedMemory(uneqRes.player, unid.id);
    expect(stripRes.ok).toBe(true);
    expect(
      stripRes.player.inventory.find((m) => m.id === unid.id)?.hasCurse,
    ).toBe(true);

    const purifyRes = purifyCursedMemory(stripRes.player, unid.id);
    expect(purifyRes.ok).toBe(true);
    expect(
      purifyRes.player.inventory.find((m) => m.id === unid.id)?.hasCurse,
    ).toBe(false);

    // 単体売却
    const beforeEn = purifyRes.player.currentEn;
    const sellRes = sellMemory(purifyRes.player, unid.id);
    expect(sellRes.ok).toBe(true);
    expect(sellRes.player.currentEn).toBe(beforeEn + unid.baseValue);
    expect(sellRes.player.inventory.some((m) => m.id === unid.id)).toBe(false);
  });

  it('宿屋と倉庫Enの預入・引出が正しく動作する', () => {
    const p0 = createInitialPlayer();
    const damaged = { ...p0, currentHP: 10, currentMP: 0 };

    const rested = restAtInn(damaged);
    expect(rested.ok).toBe(true);
    expect(rested.player.currentHP).toBe(120);
    expect(rested.player.currentMP).toBe(65);
    expect(rested.player.currentEn).toBe(p0.currentEn - 30);

    const dep = depositEn(rested.player, 200);
    expect(dep.ok).toBe(true);
    expect(dep.player.stashedEn).toBe(200);
    expect(dep.player.currentEn).toBe(rested.player.currentEn - 200);

    const wd = withdrawEn(dep.player, 150);
    expect(wd.ok).toBe(true);
    expect(wd.player.stashedEn).toBe(50);
    expect(wd.player.currentEn).toBe(dep.player.currentEn + 150);
  });

  it('敵生成と戦闘勝利報酬（レベルアップ含む）が動作する', () => {
    const p0 = createInitialPlayer();
    const enemy = createEnemyForDepth(5, 10, () => 0.2);
    expect(enemy.maxHp).toBeGreaterThan(0);
    expect(enemy.nextIntent.type).toBeDefined();

    const reward = applyCombatRewards({ ...p0, currentEXP: 80 }, enemy, 5);
    expect(reward.leveledUp).toBe(true);
    expect(reward.player.level).toBe(2);
    expect(reward.player.currentEn).toBe(p0.currentEn + reward.gainedEn);
  });

  it('閻魔の倉庫拡張4段階（30→35→40→45→50）の費用と上限が仕様通り動作する', () => {
    expect(getInventoryExpansionCost(30)).toBe(3000);
    expect(getInventoryExpansionCost(35)).toBe(10000);
    expect(getInventoryExpansionCost(40)).toBe(25000);
    expect(getInventoryExpansionCost(45)).toBe(50000);
    expect(getInventoryExpansionCost(50)).toBeNull();

    // En不足時は失敗
    const poor = { ...createInitialPlayer(), currentEn: 2999 };
    const failRes = expandInventory(poor);
    expect(failRes.ok).toBe(false);
    expect(failRes.message.key).toBe('townMsg.insufficientEn');

    // 4段階フル拡張（計 88,000 En）
    let p = { ...createInitialPlayer(), currentEn: 100000 };
    const expectedSizes = [35, 40, 45, 50];
    const expectedCosts = [3000, 10000, 25000, 50000];

    for (let i = 0; i < 4; i += 1) {
      const prevEn = p.currentEn;
      const res = expandInventory(p);
      expect(res.ok).toBe(true);
      expect(res.player.maxInventorySize).toBe(expectedSizes[i]);
      expect(res.player.currentEn).toBe(prevEn - expectedCosts[i]!);
      p = res.player;
    }

    // 上限50到達後は拡張不可
    const overRes = expandInventory(p);
    expect(overRes.ok).toBe(false);
    expect(overRes.message.key).toBe('townMsg.inventoryAlreadyMax');
  });

  it('ハイブリッド設計: 破戒僧の肉体改造枠とレベル自然成長枠が重複・上書きされずに合算される', () => {
    // 費用テーブル検証（1回目 2,000 〜 10回目 20,000、魂の楔 50,000）
    expect(getCapacityTrainingCost(0)).toBe(2000);
    expect(getCapacityTrainingCost(1)).toBe(4000);
    expect(getCapacityTrainingCost(9)).toBe(20000);
    expect(getCapacityTrainingCost(10)).toBeNull();
    expect(getFinalSlotUnlockCost(0)).toBe(50000);
    expect(getFinalSlotUnlockCost(1)).toBeNull();

    // Lv.1 の時点で先に肉体改造（キャパ+3、魂の楔+1）を実行
    let p = { ...createInitialPlayer(), level: 1, currentEn: 300000 };
    for (let i = 0; i < 3; i += 1) {
      const res = trainCapacity(p);
      expect(res.ok).toBe(true);
      p = res.player;
    }
    const slotRes = unlockFinalSlot(p);
    expect(slotRes.ok).toBe(true);
    p = slotRes.player;

    expect(p.trainedCapacity).toBe(3);
    expect(p.trainedSlots).toBe(1);
    expect(p.totalCapacity).toBe(13); // 10 + 0(Lv1) + 3
    expect(p.maxSlots).toBe(4); // 3 + 0(Lv1) + 1

    // 魂の楔は1回限定
    expect(unlockFinalSlot(p).ok).toBe(false);

    // そのままレベルアップしても肉体改造枠が消えず、自然成長枠が正しく合算される
    const boss = createEnemyForDepth(30, 10, () => 0.5, true);
    // Lv.1 -> Lv.5 以上へ上昇させる
    const lv5Reward = applyCombatRewards({ ...p, currentEXP: 1000 }, boss, 30);
    const pLv = lv5Reward.player;
    expect(pLv.level).toBeGreaterThanOrEqual(5);
    expect(pLv.trainedCapacity).toBe(3);
    expect(pLv.trainedSlots).toBe(1);
    expect(pLv.totalCapacity).toBe(
      calculateTotalCapacity(pLv.level, 3),
    );
    expect(pLv.maxSlots).toBe(calculateMaxSlots(pLv.level, 1));

    // Lv.20 時点で自然成長完走 (+10 / +2) + 改造残り7回で最大 30 / 6 に到達
    let p20 = {
      ...pLv,
      level: 20,
      totalCapacity: calculateTotalCapacity(20, pLv.trainedCapacity ?? 0),
      maxSlots: calculateMaxSlots(20, pLv.trainedSlots ?? 0),
      currentEn: 300000,
    };
    expect(p20.totalCapacity).toBe(23); // 10 + 10 + 3
    expect(p20.maxSlots).toBe(6); // 3 + 2 + 1

    for (let i = 0; i < 7; i += 1) {
      const res = trainCapacity(p20);
      expect(res.ok).toBe(true);
      p20 = res.player;
    }
    expect(p20.trainedCapacity).toBe(10);
    expect(p20.totalCapacity).toBe(30);
    expect(trainCapacity(p20).ok).toBe(false);
  });

  it('既存セーブデータに trainedCapacity / trainedSlots が無くても 0 にフォールバックしてロードできる', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    };

    const legacyPlayer = { ...createInitialPlayer() };
    delete legacyPlayer.trainedCapacity;
    delete legacyPlayer.trainedSlots;

    storage.setItem(
      getManualSlotStorageKey(1),
      JSON.stringify({
        version: 1,
        savedAt: 123456,
        player: legacyPlayer,
        buybackList: [],
      }),
    );

    const loaded = readSaveSlot(1, storage);
    expect(loaded).not.toBeNull();
    expect(loaded?.player.trainedCapacity).toBe(0);
    expect(loaded?.player.trainedSlots).toBe(0);
    expect(loaded?.player.maxInventorySize).toBe(30);
  });
});
