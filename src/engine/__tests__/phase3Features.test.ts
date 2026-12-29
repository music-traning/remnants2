import { describe, expect, it } from 'vitest';
import memoryMasterV2Json from '../../data/memoryMasterV2.json';
import { ALL_PASSIVES } from '../../data/passivesV2';
import { en } from '../../locales/en';
import { ja } from '../../locales/ja';
import type {
  BuybackEntry,
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
} from '../../types/gameV2';
import {
  ARCHIVE_STORAGE_KEY,
  createEmptyArchive,
  evaluateArchive,
  flattenMasterEntries,
  loadArchiveFromStorage,
  recordBossDefeatedInArchive,
  recordIdentifiedMemory,
  saveArchiveToStorage,
} from '../archiveEngine';
import {
  calculateErosionState,
  getErosionCssClass,
  getLocalizedMemoryFlavor,
  resolveLocalizedText,
} from '../erosionEngine';
import {
  buildSavePayload,
  createDefaultSettings,
  deleteSaveSlot,
  listSaveSlotSummaries,
  readSaveSlot,
  writeSaveSlot,
} from '../saveEngine';
import {
  BUYBACK_MAX_ITEMS,
  bulkIdentifyMemories,
  bulkSellMemories,
  buybackMemory,
  createInitialPlayer,
  filterInventory,
  getBulkSellCandidates,
  getPurifyCost,
  getStripCost,
  purifyCursedMemory,
  sellMemory,
  stripCursedMemory,
  toggleMemoryLock,
} from '../townEngine';

const memoryMasterV2 = memoryMasterV2Json as MemoryMasterV2;

function createMockStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeMemory(overrides: Partial<MemoryItemV2> = {}): MemoryItemV2 {
  return {
    id: overrides.id ?? 'm-1',
    templateId: overrides.templateId ?? 'phy_001',
    isIdentified: overrides.isIdentified ?? true,
    category: overrides.category ?? 'Physical',
    rarity: overrides.rarity ?? 'Common',
    toneTag: overrides.toneTag ?? 'Dark',
    cost: overrides.cost ?? 2,
    statModifiers: overrides.statModifiers ?? { attack: 10 },
    hasCurse: overrides.hasCurse ?? false,
    curseDamagePerTurn: overrides.curseDamagePerTurn ?? 0,
    baseValue: overrides.baseValue ?? 240,
    attachedSpell: overrides.attachedSpell,
    passive: overrides.passive,
    isLocked: overrides.isLocked ?? false,
    isSealedUntilTurn: overrides.isSealedUntilTurn,
    flavorText: {
      itemName: '日本語名',
      originText: '日本語由来',
      priestMemo: '日本語メモ',
      itemNameEn: 'English Name',
      originTextEn: 'English Origin',
      priestMemoEn: 'English Memo',
    },
  };
}

function makePlayer(overrides: Partial<PlayerV2> = {}): PlayerV2 {
  return {
    ...createInitialPlayer(),
    currentEn: 20000,
    installedMemories: [],
    inventory: [],
    ...overrides,
  };
}

describe('Phase 3: バイリンガル辞書整合性 & 人格侵食', () => {
  it('ja.ts と en.ts のキーが100%完全一致し、プレースホルダ {param} も全キーで一致する', () => {
    const jaKeys = Object.keys(ja).sort();
    const enKeys = Object.keys(en).sort();

    const missingInEn = jaKeys.filter((k) => !(k in en));
    const missingInJa = enKeys.filter((k) => !(k in ja));
    expect(missingInEn).toEqual([]);
    expect(missingInJa).toEqual([]);

    const extractParams = (str: string) =>
      [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();

    for (const key of jaKeys) {
      const jaVal = ja[key]!;
      const enVal = en[key]!;
      // 旧式プレースホルダ記法が混入していないこと
      expect(jaVal).not.toMatch(/%s|\$\{|\{\{/);
      expect(enVal).not.toMatch(/%s|\$\{|\{\{/);
      // 日英でプレースホルダ変数名が完全一致すること
      expect(extractParams(enVal)).toEqual(extractParams(jaVal));
    }
  });

  it('人格侵食判定（呪い=Madness+1・同数優先順 Meta > Madness > Silence・封印除外）と辞書フォールバックが機能する', () => {
    // 呪い1つ（Madness+1）+ Meta2つ -> Meta 2 vs Madness 1 -> META Lv1
    const e1 = calculateErosionState([
      makeMemory({ id: '1', toneTag: 'Meta' }),
      makeMemory({ id: '2', toneTag: 'Meta' }),
      makeMemory({ id: '3', toneTag: 'Dark', hasCurse: true }),
    ]);
    expect(e1.type).toBe('META');
    expect(e1.level).toBe(1);

    // 同数優先順: Meta 3 vs Madness 3 -> META Lv2
    const eTie = calculateErosionState([
      makeMemory({ id: '1', toneTag: 'Meta' }),
      makeMemory({ id: '2', toneTag: 'Meta' }),
      makeMemory({ id: '3', toneTag: 'Meta' }),
      makeMemory({ id: '4', toneTag: 'Madness', hasCurse: true }), // Madness +2
      makeMemory({ id: '5', toneTag: 'Madness' }), // Madness +1 -> total 3
    ]);
    expect(eTie.type).toBe('META');
    expect(eTie.level).toBe(2);

    // Lv2 以上でサフィックス解決され、未定義キーは通常キーへフォールバック（日英両方）
    expect(resolveLocalizedText(ja, 'app.scene.town', undefined, eTie)).toBe(
      ja['app.scene.town_meta'],
    );
    expect(resolveLocalizedText(en, 'app.scene.town', undefined, eTie)).toBe(
      en['app.scene.town_meta'],
    );
    // サフィックス未定義のキーは通常キーへフォールバック
    expect(resolveLocalizedText(ja, 'header.hp', undefined, eTie)).toBe(
      ja['header.hp'],
    );
    expect(resolveLocalizedText(en, 'header.hp', undefined, eTie)).toBe(
      en['header.hp'],
    );

    // Lv1 ではサフィックス適用されない
    expect(resolveLocalizedText(ja, 'app.scene.town', undefined, e1)).toBe(
      ja['app.scene.town'],
    );

    // 視覚演出クラス ON/OFF
    expect(getErosionCssClass(eTie, true)).toBe('erosion-meta-lv2');
    expect(getErosionCssClass(eTie, false)).toBe('');

    // フレーバーテキスト日英切替
    const sample = makeMemory();
    expect(getLocalizedMemoryFlavor(sample.flavorText, 'ja').itemName).toBe(
      '日本語名',
    );
    expect(getLocalizedMemoryFlavor(sample.flavorText, 'en').itemName).toBe(
      'English Name',
    );
  });
});

describe('Phase 3: 記憶の書庫（Archive）× マイルストーン6段階 × 真相ログ6通', () => {
  it('鑑定記録・マイルストーン6段階特典・真相ログ6通・remnants2_archive 永続化が動作する', () => {
    const allTemplates = flattenMasterEntries(memoryMasterV2);
    let archive = createEmptyArchive();

    // 180種（うちMeta 10種以上・呪い10種以上を含む）を鑑定記録
    for (let i = 0; i < 180; i += 1) {
      const tpl = allTemplates[i]!;
      const mem = makeMemory({
        id: `id-${i}`,
        templateId: tpl.templateId,
        category: tpl.category,
        rarity: tpl.rarity,
        toneTag: tpl.toneTag,
        hasCurse: i < 15,
        passive: i % 2 === 0 ? ALL_PASSIVES.CURSE_DMG_AMP : undefined,
      });
      const rec = recordIdentifiedMemory(archive, mem, memoryMasterV2, 1000 + i);
      expect(rec.isNew).toBe(true);
      archive = rec.archive;
    }

    // 同じ templateId の再鑑定は isNew: false かつ foundCount = 2
    const dup = recordIdentifiedMemory(
      archive,
      makeMemory({ templateId: allTemplates[0]!.templateId }),
      memoryMasterV2,
      5000,
    );
    expect(dup.isNew).toBe(false);
    expect(dup.archive.entries[allTemplates[0]!.templateId]?.foundCount).toBe(2);
    archive = dup.archive;

    // ボス未撃破時点では MS_180_BOSS 未達成、他5段階は達成
    const beforeBoss = evaluateArchive(archive, memoryMasterV2);
    expect(beforeBoss.bonuses.extraCacheSlots).toBe(1);
    expect(beforeBoss.bonuses.identifyDiscountRate).toBeCloseTo(0.15);
    expect(beforeBoss.bonuses.sellBonusRate).toBeCloseTo(0.1);
    expect(beforeBoss.bonuses.curseServiceDiscountRate).toBeCloseTo(0.2);
    expect(beforeBoss.bonuses.extraProtectedSlots).toBe(1);
    expect(beforeBoss.bonuses.trueRouteUnlocked).toBe(false);
    expect(beforeBoss.unlockedTruthLogIds).toEqual([
      'LOG_001',
      'LOG_002',
      'LOG_003',
      'LOG_004',
      'LOG_005',
    ]);

    // ボス撃破記録で MS_180_BOSS & LOG_006 解放
    archive = recordBossDefeatedInArchive(archive, memoryMasterV2);
    const afterBoss = evaluateArchive(archive, memoryMasterV2);
    expect(afterBoss.bonuses.trueRouteUnlocked).toBe(true);
    expect(afterBoss.unlockedTruthLogIds).toContain('LOG_006');

    // localStorage (remnants2_archive) 永続化確認
    const storage = createMockStorage();
    saveArchiveToStorage(archive, storage);
    expect(storage.getItem(ARCHIVE_STORAGE_KEY)).not.toBeNull();
    const reloaded = loadArchiveFromStorage(storage);
    expect(Object.keys(reloaded.entries)).toHaveLength(180);
    expect(reloaded.bossDefeated).toBe(true);
  });
});

describe('Phase 3: 破戒僧（剥離/浄化・一括鑑定）・閻魔（安全フィルタ一括売却/買戻し）・二重セーブ', () => {
  it('破戒僧の剥離(Cost×500)と浄化(Cost×1500)が呪い維持/消去を分離し、割引も適用される', () => {
    const cursed = makeMemory({
      id: 'curse-eq',
      cost: 4,
      hasCurse: true,
      curseDamagePerTurn: 20,
    });
    expect(getStripCost(cursed, 0)).toBe(2000);
    expect(getStripCost(cursed, 0.2)).toBe(1600);
    expect(getPurifyCost(cursed, 0)).toBe(6000);
    expect(getPurifyCost(cursed, 0.2)).toBe(4800);

    const p0 = makePlayer({ currentEn: 10000, installedMemories: [cursed] });

    // 剥離: 呪い維持のまま装備から倉庫へ
    const stripped = stripCursedMemory(p0, 'curse-eq', { discountRate: 0.2 });
    expect(stripped.ok).toBe(true);
    expect(stripped.player.currentEn).toBe(10000 - 1600);
    expect(stripped.player.installedMemories).toHaveLength(0);
    const strippedMem = stripped.player.inventory.find((m) => m.id === 'curse-eq');
    expect(strippedMem?.hasCurse).toBe(true);
    expect(strippedMem?.curseDamagePerTurn).toBe(20);

    // 浄化: 倉庫内の呪いを完全消去
    const purified = purifyCursedMemory(stripped.player, 'curse-eq', {
      discountRate: 0.2,
    });
    expect(purified.ok).toBe(true);
    expect(purified.player.currentEn).toBe(10000 - 1600 - 4800);
    const cleanMem = purified.player.inventory.find((m) => m.id === 'curse-eq');
    expect(cleanMem?.hasCurse).toBe(false);
    expect(cleanMem?.curseDamagePerTurn).toBe(0);
  });

  it('一括鑑定は高レア気配順に予算内のみ鑑定し、書庫記録＆[NEW]判定を返す', () => {
    const p0 = makePlayer({
      currentEn: 450, // Legendary(cost5=400) を鑑定後、残50では Common(cost1=80) が買えない
      inventory: [
        makeMemory({ id: 'c1', templateId: 'phy_010', isIdentified: false, rarity: 'Common', cost: 1 }),
        makeMemory({ id: 'l1', templateId: 'phy_001', isIdentified: false, rarity: 'Legendary', cost: 5, passive: ALL_PASSIVES.CURSE_DMG_AMP }),
      ],
    });
    const res = bulkIdentifyMemories(p0, createEmptyArchive(), memoryMasterV2);
    expect(res.ok).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.memory.id).toBe('l1');
    expect(res.items[0]?.isNew).toBe(true);
    expect(res.items[0]?.hasPassive).toBe(true);
    expect(res.player.currentEn).toBe(50);
    expect(res.archive.entries['phy_001']).toBeDefined();
  });

  it('安全フィルタ付き一括売却はロック・未鑑定・パッシブ付・図鑑未登録を除外し、買戻しは直近20件を保持する', () => {
    let archive = createEmptyArchive();
    archive = recordIdentifiedMemory(
      archive,
      makeMemory({ templateId: 'phy_001' }),
      memoryMasterV2,
    ).archive;

    const inv: MemoryItemV2[] = [
      makeMemory({ id: 'sell-ok', templateId: 'phy_001', rarity: 'Common', isIdentified: true }),
      makeMemory({ id: 'locked', templateId: 'phy_001', rarity: 'Common', isIdentified: true, isLocked: true }),
      makeMemory({ id: 'unid', templateId: 'phy_001', rarity: 'Common', isIdentified: false }),
      makeMemory({ id: 'with-p', templateId: 'phy_001', rarity: 'Common', isIdentified: true, passive: ALL_PASSIVES.DEF_TO_ATK }),
      makeMemory({ id: 'unarchived', templateId: 'phy_002', rarity: 'Common', isIdentified: true }),
      makeMemory({ id: 'too-rare', templateId: 'phy_001', rarity: 'Rare', isIdentified: true }),
    ];

    const candidates = getBulkSellCandidates(inv, archive, {
      excludePassive: true,
      excludeUnarchived: true,
      maxRarity: 'Uncommon',
    });
    expect(candidates.map((m) => m.id)).toEqual(['sell-ok']);

    // 一括売却＆買戻し確認
    const p0 = makePlayer({ inventory: inv, currentEn: 100 });
    const bulkRes = bulkSellMemories(
      p0,
      archive,
      { excludePassive: true, excludeUnarchived: true, maxRarity: 'Uncommon' },
      { sellBonusRate: 0.1 },
    );
    expect(bulkRes.ok).toBe(true);
    expect(bulkRes.soldCount).toBe(1);
    expect(bulkRes.buybackList).toHaveLength(1);

    const bb = buybackMemory(bulkRes.player, bulkRes.buybackList, 'sell-ok');
    expect(bb.ok).toBe(true);
    expect(bb.buybackList).toHaveLength(0);
    expect(bb.player.inventory.some((m) => m.id === 'sell-ok')).toBe(true);

    // 25件連続売却しても買戻しリストは直近20件にキャップされる
    let pMany = makePlayer({
      inventory: Array.from({ length: 25 }, (_, i) =>
        makeMemory({ id: `s-${i}`, templateId: 'phy_001' }),
      ),
    });
    let list: BuybackEntry[] = [];
    for (let i = 0; i < 25; i += 1) {
      const s = sellMemory(pMany, `s-${i}`, { buybackList: list });
      pMany = s.player;
      list = s.buybackList;
    }
    expect(list).toHaveLength(BUYBACK_MAX_ITEMS);
    expect(list[0]?.memory.id).toBe('s-24');

    // ロックトグルと1行フィルタタブ検証
    const lockedRes = toggleMemoryLock(
      makePlayer({ inventory: [makeMemory({ id: 'k1' })] }),
      'k1',
    );
    expect(lockedRes.player.inventory[0]?.isLocked).toBe(true);

    expect(filterInventory(inv, 'UNIDENTIFIED').map((m) => m.id)).toEqual(['unid']);
    expect(filterInventory(inv, 'PASSIVE').map((m) => m.id)).toEqual(['with-p']);
  });

  it('二重セーブ（AUTOSAVE＋手動5スロット）の保存・一覧・読込・削除が動作する', () => {
    const storage = createMockStorage();
    const p = makePlayer({ level: 7, maxReachedDepth: 15, currentEn: 999 });
    const settings = createDefaultSettings();

    expect(
      writeSaveSlot('AUTOSAVE', buildSavePayload(p, [], settings, 1000), storage),
    ).toBe(true);
    expect(
      writeSaveSlot(2, buildSavePayload(p, [], settings, 2000), storage),
    ).toBe(true);

    const summaries = listSaveSlotSummaries(storage);
    expect(summaries).toHaveLength(6); // AUTOSAVE + 5 manual
    expect(summaries[0]?.exists).toBe(true);
    expect(summaries[2]?.exists).toBe(true);
    expect(summaries[1]?.exists).toBe(false);

    const loaded = readSaveSlot(2, storage);
    expect(loaded?.player.level).toBe(7);
    expect(loaded?.player.maxReachedDepth).toBe(15);

    deleteSaveSlot(2, storage);
    expect(readSaveSlot(2, storage)).toBeNull();
  });
});
