import { ALL_PASSIVES } from '../data/passivesV2';
import type {
  BuybackEntry,
  En,
  EnemyV2,
  InventoryFilterTab,
  LocalizedMessage,
  MemoryArchive,
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
  Rarity,
  RngFn,
} from '../types/gameV2';
import { recordIdentifiedMemory } from './archiveEngine';
import {
  RETURN_SPELL_MP_COST,
  calculateEffectiveStats,
} from './combatCalculatorV2';
import { determineNextIntent } from './combatEngine';
import { getLocalizedMemoryFlavor } from './erosionEngine';
import { RARITY_ORDER, getHeatRewardMultiplier } from './exploreEngine';

export const INN_BASE_COST: En = 30;
export const BUYBACK_MAX_ITEMS = 20;
export const STRIP_COST_PER_POINT: En = 500;
export const PURIFY_COST_PER_POINT: En = 1500;
export const IDENTIFY_COST_PER_POINT: En = 80;

// --- ハイブリッド拡張定数 ---
export const MAX_TRAINED_CAPACITY = 10;
export const MAX_TRAINED_SLOTS = 1;
export const MAX_INVENTORY_SIZE = 50;
export const INVENTORY_EXPANSION_STEP = 5;
export const INVENTORY_EXPANSION_COSTS: readonly En[] = [
  3000, 10000, 25000, 50000,
];
export const FINAL_SLOT_UNLOCK_COST: En = 50000;

/**
 * 脳の許容量（totalCapacity）ハイブリッド計算:
 * 10 + min(10, floor(level / 2)) + min(10, trainedCapacity)  (最大30)
 */
export function calculateTotalCapacity(
  level: number,
  trainedCapacity = 0,
): number {
  const naturalBonus = Math.min(10, Math.floor(Math.max(1, level) / 2));
  const trainedBonus = Math.min(
    MAX_TRAINED_CAPACITY,
    Math.max(0, Math.floor(trainedCapacity)),
  );
  return 10 + naturalBonus + trainedBonus;
}

/**
 * 記憶スロット（maxSlots）ハイブリッド計算:
 * 3 + min(2, floor(level / 5)) + min(1, trainedSlots)  (最大6)
 */
export function calculateMaxSlots(level: number, trainedSlots = 0): number {
  const naturalBonus = Math.min(2, Math.floor(Math.max(1, level) / 5));
  const trainedBonus = Math.min(
    MAX_TRAINED_SLOTS,
    Math.max(0, Math.floor(trainedSlots)),
  );
  return 3 + naturalBonus + trainedBonus;
}

/**
 * 閻魔の計量所：倉庫拡張（30→35: 3000 / 35→40: 10000 / 40→45: 25000 / 45→50: 50000）
 */
export function getInventoryExpansionCost(maxInventorySize: number): En | null {
  if (maxInventorySize >= MAX_INVENTORY_SIZE) return null;
  const stage = Math.max(
    0,
    Math.floor((maxInventorySize - 30) / INVENTORY_EXPANSION_STEP),
  );
  return INVENTORY_EXPANSION_COSTS[stage] ?? null;
}

/**
 * 破戒僧の庵：脳の許容量拡張費用（2,000 + trainedCapacity * 2,000 En、上限10回）
 */
export function getCapacityTrainingCost(trainedCapacity = 0): En | null {
  const trained = Math.max(0, Math.floor(trainedCapacity));
  if (trained >= MAX_TRAINED_CAPACITY) return null;
  return 2000 + trained * 2000;
}

/**
 * 破戒僧の庵：最終スロット解放（魂の楔）費用（50,000 En、1回限定）
 */
export function getFinalSlotUnlockCost(trainedSlots = 0): En | null {
  if (trainedSlots >= MAX_TRAINED_SLOTS) return null;
  return FINAL_SLOT_UNLOCK_COST;
}

function cloneMemory(m: MemoryItemV2): MemoryItemV2 {
  return {
    ...m,
    statModifiers: { ...m.statModifiers },
    attachedSpell: m.attachedSpell ? { ...m.attachedSpell } : undefined,
    passive: m.passive ? { ...m.passive } : undefined,
    flavorText: { ...m.flavorText },
  };
}

function clonePlayer(p: PlayerV2): PlayerV2 {
  return {
    ...p,
    installedMemories: p.installedMemories.map(cloneMemory),
    inventory: p.inventory.map(cloneMemory),
    buffs: { ...p.buffs },
  };
}

function memName(m: MemoryItemV2, language: 'ja' | 'en' = 'ja'): string {
  return getLocalizedMemoryFlavor(m.flavorText, language).itemName;
}

/**
 * 初期プレイヤー生成（日英完全対応フレーバー付）
 */
export function createInitialPlayer(): PlayerV2 {
  const starterGuardBlade: MemoryItemV2 = {
    id: 'starter_phy_001',
    templateId: 'phy_001',
    isIdentified: true,
    category: 'Physical',
    rarity: 'Uncommon',
    toneTag: 'Dark',
    cost: 2,
    statModifiers: { attack: 10 },
    hasCurse: false,
    curseDamagePerTurn: 0,
    baseValue: 240,
    passive: { ...ALL_PASSIVES.GUARD_NEXT_AMP },
    isLocked: false,
    flavorText: {
      itemName: '折れた鉄剣の残滓',
      originText: '盾を構えたまま息絶えた傭兵の記憶。',
      priestMemo: '耐えてから殴れ。単純だが生き残る奴はだいたいそうだ。',
      itemNameEn: 'Remnant of a Broken Blade',
      originTextEn: 'Memory of a mercenary who died bracing his shield.',
      priestMemoEn: 'Endure, then strike. Simple, yet it keeps fools alive.',
    },
  };

  const starterMagicMem: MemoryItemV2 = {
    id: 'starter_mag_001',
    templateId: 'mag_001',
    isIdentified: true,
    category: 'Magic',
    rarity: 'Uncommon',
    toneTag: 'Silence',
    cost: 2,
    statModifiers: { maxMP: 15 },
    hasCurse: false,
    curseDamagePerTurn: 0,
    baseValue: 240,
    attachedSpell: {
      id: 'spell_starter_bolt',
      type: 'MagicAttack',
      nameKey: 'spell.magic_attack',
      powerMultiplier: 1.0,
      mpCost: 12,
    },
    isLocked: false,
    flavorText: {
      itemName: '灰色の詠唱断片',
      originText: '最後の呪文だけを唱え終えた学徒の記憶。',
      priestMemo: 'MPの残量を見誤って干からびた阿呆の遺産だ。',
      itemNameEn: 'Fragment of Ash Chant',
      originTextEn: 'Memory of a scholar who finished one last incantation.',
      priestMemoEn: 'Legacy of an idiot who ran dry of MP.',
    },
  };

  const starterReflectShield: MemoryItemV2 = {
    id: 'starter_def_001',
    templateId: 'def_001',
    isIdentified: true,
    category: 'Defense',
    rarity: 'Rare',
    toneTag: 'Meta',
    cost: 2,
    statModifiers: { defense: 8 },
    hasCurse: false,
    curseDamagePerTurn: 0,
    baseValue: 300,
    passive: { ...ALL_PASSIVES.GUARD_REFLECT },
    isLocked: false,
    flavorText: {
      itemName: '反撃の鉄壁片',
      originText: '衝撃をそのまま跳ね返す姿勢を刻み込んだ衛兵の記憶。',
      priestMemo: '殴られるのが趣味ならお似合いだ。',
      itemNameEn: 'Shard of Counter Bulwark',
      originTextEn: 'Memory of a guard who returned every blow he absorbed.',
      priestMemoEn: 'Fits you well if taking hits is your hobby.',
    },
  };

  const starterUnidentifiedCurse: MemoryItemV2 = {
    id: 'starter_cursed_001',
    templateId: 'phy_002',
    isIdentified: false,
    category: 'Physical',
    rarity: 'Rare',
    toneTag: 'Madness',
    cost: 3,
    statModifiers: { attack: 20, defense: -4 },
    hasCurse: true,
    curseDamagePerTurn: 15,
    baseValue: 360,
    passive: { ...ALL_PASSIVES.CURSE_DMG_AMP },
    isLocked: false,
    flavorText: {
      itemName: '業火を宿す狂刃',
      originText: '己の血を燃料に斬り続けた狂戦士の残骸。',
      priestMemo: '呪われているが火力は確かだ。死ぬ前に使い切れ。',
      itemNameEn: 'Blazing Cursed Edge',
      originTextEn: 'Remains of a berserker fueled by his own blood.',
      priestMemoEn: 'Cursed, yes, but it cuts deep. Use it before you drop.',
    },
  };

  const starterReturnGuide: MemoryItemV2 = {
    id: 'starter_sup_001',
    templateId: 'sup_001',
    isIdentified: true,
    category: 'Support',
    rarity: 'Rare',
    toneTag: 'Silence',
    cost: 2,
    statModifiers: { speed: 6 },
    hasCurse: false,
    curseDamagePerTurn: 0,
    baseValue: 300,
    attachedSpell: {
      id: 'spell_starter_return',
      type: 'Return',
      nameKey: 'spell.return',
      powerMultiplier: 1.0,
      mpCost: RETURN_SPELL_MP_COST,
    },
    passive: { ...ALL_PASSIVES.EVADE_CRIT_STACK },
    isLocked: false,
    flavorText: {
      itemName: '帰還の道標片',
      originText: '出口の座標だけを握りしめて凍えた斥候の記憶。',
      priestMemo: '逃げ道だけはしっかり覚えている。賢明な臆病者だ。',
      itemNameEn: 'Shard of Return Beacon',
      originTextEn: 'Memory of a scout who froze clutching exit coordinates.',
      priestMemoEn: 'At least he remembered the way back. A wise coward.',
    },
  };

  return {
    level: 1,
    currentEXP: 0,
    maxHP: 120,
    currentHP: 120,
    maxMP: 50,
    currentMP: 65,
    totalCapacity: 10,
    maxSlots: 3,
    trainedCapacity: 0,
    trainedSlots: 0,
    maxInventorySize: 30,
    currentEn: 500,
    stashedEn: 0,
    installedMemories: [starterGuardBlade, starterMagicMem],
    inventory: [
      starterReflectShield,
      starterUnidentifiedCurse,
      starterReturnGuide,
    ],
    buffs: {
      attackExpiresAtStep: 0,
      defenseExpiresAtStep: 0,
      speedExpiresAtStep: 0,
    },
    playTimeSeconds: 0,
    maxReachedDepth: 0,
    totalDives: 0,
  };
}

export function getUsedCapacity(player: PlayerV2): number {
  return player.installedMemories.reduce((sum, m) => sum + m.cost, 0);
}

export function getIdentifyCost(
  memory: MemoryItemV2,
  discountRate = 0,
): En {
  return Math.max(
    1,
    Math.floor(memory.cost * IDENTIFY_COST_PER_POINT * (1 - discountRate)),
  );
}

export function getStripCost(memory: MemoryItemV2, discountRate = 0): En {
  return Math.max(
    1,
    Math.floor(memory.cost * STRIP_COST_PER_POINT * (1 - discountRate)),
  );
}

export function getPurifyCost(memory: MemoryItemV2, discountRate = 0): En {
  return Math.max(
    1,
    Math.floor(memory.cost * PURIFY_COST_PER_POINT * (1 - discountRate)),
  );
}

export function getSellPrice(memory: MemoryItemV2, sellBonusRate = 0): En {
  const base = memory.isIdentified
    ? memory.baseValue
    : Math.floor(memory.baseValue * 0.5);
  return Math.max(1, Math.floor(base * (1 + Math.max(0, sellBonusRate))));
}

export interface TownActionResult {
  ok: boolean;
  player: PlayerV2;
  message: LocalizedMessage;
  affectedMemory?: MemoryItemV2;
}

/**
 * 単体鑑定（破戒僧の庵）
 */
export function identifyMemory(
  player: PlayerV2,
  memoryId: string,
  options: { discountRate?: number; language?: 'ja' | 'en' } = {},
): TownActionResult {
  const next = clonePlayer(player);
  const target = next.inventory.find((m) => m.id === memoryId);
  if (!target) {
    return { ok: false, player, message: { key: 'townMsg.notFound' } };
  }
  if (target.isIdentified) {
    return { ok: false, player, message: { key: 'townMsg.alreadyIdentified' } };
  }
  const cost = getIdentifyCost(target, options.discountRate ?? 0);
  if (next.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }
  next.currentEn -= cost;
  target.isIdentified = true;
  return {
    ok: true,
    player: next,
    affectedMemory: cloneMemory(target),
    message: {
      key: 'townMsg.identified',
      params: { name: memName(target, options.language), cost },
    },
  };
}

export interface BulkIdentifyResultItem {
  memory: MemoryItemV2;
  cost: En;
  isNew: boolean;
  hasPassive: boolean;
  hasCurse: boolean;
}

export interface BulkIdentifyResult {
  ok: boolean;
  player: PlayerV2;
  archive: MemoryArchive;
  items: BulkIdentifyResultItem[];
  totalCost: En;
  message: LocalizedMessage;
}

/**
 * 一括鑑定: 所持Enで買える分だけ高レア気配順に自動鑑定し、書庫へ記録する。
 */
export function bulkIdentifyMemories(
  player: PlayerV2,
  archive: MemoryArchive,
  master: MemoryMasterV2,
  options: { discountRate?: number; now?: number } = {},
): BulkIdentifyResult {
  const discountRate = options.discountRate ?? 0;
  const now = options.now ?? Date.now();
  const nextPlayer = clonePlayer(player);
  let nextArchive = archive;

  const unidentified = nextPlayer.inventory
    .filter((m) => !m.isIdentified)
    .sort((a, b) => {
      const rarityDiff =
        RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity);
      if (rarityDiff !== 0) return rarityDiff;
      return b.cost - a.cost;
    });

  const items: BulkIdentifyResultItem[] = [];
  let totalCost = 0;

  for (const mem of unidentified) {
    const cost = getIdentifyCost(mem, discountRate);
    if (nextPlayer.currentEn < cost) continue;

    nextPlayer.currentEn -= cost;
    mem.isIdentified = true;
    totalCost += cost;

    const rec = recordIdentifiedMemory(nextArchive, mem, master, now);
    nextArchive = rec.archive;

    items.push({
      memory: cloneMemory(mem),
      cost,
      isNew: rec.isNew,
      hasPassive: Boolean(mem.passive),
      hasCurse: mem.hasCurse,
    });
  }

  if (items.length === 0) {
    return {
      ok: false,
      player,
      archive,
      items: [],
      totalCost: 0,
      message: { key: 'townMsg.bulkIdentifyNone' },
    };
  }

  return {
    ok: true,
    player: nextPlayer,
    archive: nextArchive,
    items,
    totalCost,
    message: {
      key: 'townMsg.bulkIdentifyDone',
      params: { count: items.length, cost: totalCost },
    },
  };
}

/**
 * 記憶のインストール（装備）
 */
export function equipMemory(
  player: PlayerV2,
  memoryId: string,
  language: 'ja' | 'en' = 'ja',
): TownActionResult {
  const next = clonePlayer(player);
  const idx = next.inventory.findIndex((m) => m.id === memoryId);
  if (idx === -1) {
    return { ok: false, player, message: { key: 'townMsg.notFound' } };
  }
  const target = next.inventory[idx]!;
  if (!target.isIdentified) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.needIdentifyBeforeEquip' },
    };
  }
  if (next.installedMemories.length >= next.maxSlots) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.slotLimit', params: { max: next.maxSlots } },
    };
  }
  const usedCap = getUsedCapacity(next);
  if (usedCap + target.cost > next.totalCapacity) {
    return {
      ok: false,
      player,
      message: {
        key: 'townMsg.capacityLimit',
        params: { needed: usedCap + target.cost, max: next.totalCapacity },
      },
    };
  }

  next.inventory.splice(idx, 1);
  target.isSealedUntilTurn = undefined;
  next.installedMemories.push(target);

  const eff = calculateEffectiveStats(next);
  next.currentHP = Math.min(next.currentHP, eff.maxHP);
  next.currentMP = Math.min(next.currentMP, eff.maxMP);

  return {
    ok: true,
    player: next,
    message: {
      key: 'townMsg.equipped',
      params: { name: memName(target, language) },
    },
  };
}

/**
 * 通常記憶のアンインストール（呪い記憶は破戒僧の剥離/浄化が必要）
 */
export function unequipMemory(
  player: PlayerV2,
  memoryId: string,
  language: 'ja' | 'en' = 'ja',
): TownActionResult {
  const next = clonePlayer(player);
  const idx = next.installedMemories.findIndex((m) => m.id === memoryId);
  if (idx === -1) {
    return { ok: false, player, message: { key: 'townMsg.notEquipped' } };
  }
  const target = next.installedMemories[idx]!;
  if (target.hasCurse) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.cursedCannotUnequip' },
    };
  }
  if (next.inventory.length >= next.maxInventorySize) {
    return { ok: false, player, message: { key: 'townMsg.warehouseFull' } };
  }

  const [removed] = next.installedMemories.splice(idx, 1);
  if (!removed) {
    return { ok: false, player, message: { key: 'townMsg.notEquipped' } };
  }
  removed.isSealedUntilTurn = undefined;
  next.inventory.push(removed);

  const eff = calculateEffectiveStats(next);
  next.currentHP = Math.min(next.currentHP, eff.maxHP);
  next.currentMP = Math.min(next.currentMP, eff.maxMP);

  return {
    ok: true,
    player: next,
    message: {
      key: 'townMsg.unequipped',
      params: { name: memName(removed, language) },
    },
  };
}

/**
 * 破戒僧メニュー「剥離（Cost × 500 En）」:
 * hasCurse: true のまま強制的に装備から外し倉庫へ戻す（呪いビルド組み替え用）。
 */
export function stripCursedMemory(
  player: PlayerV2,
  memoryId: string,
  options: { discountRate?: number; language?: 'ja' | 'en' } = {},
): TownActionResult {
  const next = clonePlayer(player);
  const idx = next.installedMemories.findIndex((m) => m.id === memoryId);
  if (idx === -1) {
    return { ok: false, player, message: { key: 'townMsg.notEquipped' } };
  }
  const target = next.installedMemories[idx]!;
  if (!target.hasCurse) {
    return { ok: false, player, message: { key: 'townMsg.notCursed' } };
  }
  if (next.inventory.length >= next.maxInventorySize) {
    return { ok: false, player, message: { key: 'townMsg.warehouseFull' } };
  }

  const cost = getStripCost(target, options.discountRate ?? 0);
  if (next.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }

  next.currentEn -= cost;
  const [removed] = next.installedMemories.splice(idx, 1);
  removed!.isSealedUntilTurn = undefined;
  // 呪い・自傷ダメージはそのまま維持する
  next.inventory.push(removed!);

  const eff = calculateEffectiveStats(next);
  next.currentHP = Math.min(next.currentHP, eff.maxHP);
  next.currentMP = Math.min(next.currentMP, eff.maxMP);

  return {
    ok: true,
    player: next,
    affectedMemory: cloneMemory(removed!),
    message: {
      key: 'townMsg.stripped',
      params: { name: memName(removed!, options.language), cost },
    },
  };
}

/**
 * 破戒僧メニュー「浄化（Cost × 1,500 En）」:
 * 装備中なら外して倉庫へ戻し（倉庫内ならそのまま）、hasCurse = false, curseDamagePerTurn = 0 に書き換える。
 */
export function purifyCursedMemory(
  player: PlayerV2,
  memoryId: string,
  options: { discountRate?: number; language?: 'ja' | 'en' } = {},
): TownActionResult {
  const next = clonePlayer(player);
  const eqIdx = next.installedMemories.findIndex((m) => m.id === memoryId);
  const invIdx =
    eqIdx === -1
      ? next.inventory.findIndex((m) => m.id === memoryId)
      : -1;

  if (eqIdx === -1 && invIdx === -1) {
    return { ok: false, player, message: { key: 'townMsg.notFound' } };
  }

  const target =
    eqIdx !== -1 ? next.installedMemories[eqIdx]! : next.inventory[invIdx]!;

  if (!target.hasCurse) {
    return { ok: false, player, message: { key: 'townMsg.notCursed' } };
  }
  if (eqIdx !== -1 && next.inventory.length >= next.maxInventorySize) {
    return { ok: false, player, message: { key: 'townMsg.warehouseFull' } };
  }

  const cost = getPurifyCost(target, options.discountRate ?? 0);
  if (next.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }

  next.currentEn -= cost;
  target.hasCurse = false;
  target.curseDamagePerTurn = 0;
  target.isSealedUntilTurn = undefined;

  if (eqIdx !== -1) {
    next.installedMemories.splice(eqIdx, 1);
    next.inventory.push(target);
  }

  const eff = calculateEffectiveStats(next);
  next.currentHP = Math.min(next.currentHP, eff.maxHP);
  next.currentMP = Math.min(next.currentMP, eff.maxMP);

  return {
    ok: true,
    player: next,
    affectedMemory: cloneMemory(target),
    message: {
      key: 'townMsg.purified',
      params: { name: memName(target, options.language), cost },
    },
  };
}

/**
 * 記憶ロック切替（誤売却・一括売却防止）
 */
export function toggleMemoryLock(
  player: PlayerV2,
  memoryId: string,
  language: 'ja' | 'en' = 'ja',
): TownActionResult {
  const next = clonePlayer(player);
  const target = next.inventory.find((m) => m.id === memoryId);
  if (!target) {
    return { ok: false, player, message: { key: 'townMsg.notFound' } };
  }
  target.isLocked = !target.isLocked;
  return {
    ok: true,
    player: next,
    message: {
      key: target.isLocked ? 'townMsg.locked' : 'townMsg.unlocked',
      params: { name: memName(target, language) },
    },
  };
}

export interface SellActionResult extends TownActionResult {
  buybackList: BuybackEntry[];
  earnedEn: En;
}

/**
 * 単体売却（閻魔の計量所）＋直近20件の買戻しリスト連携
 */
export function sellMemory(
  player: PlayerV2,
  memoryId: string,
  options: {
    sellBonusRate?: number;
    buybackList?: readonly BuybackEntry[];
    now?: number;
    language?: 'ja' | 'en';
  } = {},
): SellActionResult {
  const currentBuyback = [...(options.buybackList ?? [])];
  const next = clonePlayer(player);
  const idx = next.inventory.findIndex((m) => m.id === memoryId);
  if (idx === -1) {
    return {
      ok: false,
      player,
      buybackList: currentBuyback,
      earnedEn: 0,
      message: { key: 'townMsg.notFound' },
    };
  }
  const target = next.inventory[idx]!;
  if (target.isLocked) {
    return {
      ok: false,
      player,
      buybackList: currentBuyback,
      earnedEn: 0,
      message: { key: 'townMsg.lockedCannotSell' },
    };
  }

  const sellPrice = getSellPrice(target, options.sellBonusRate ?? 0);
  next.inventory.splice(idx, 1);
  next.currentEn += sellPrice;

  const soldCopy = cloneMemory(target);
  soldCopy.soldAtDiveCount = next.totalDives;
  const nextBuyback: BuybackEntry[] = [
    { memory: soldCopy, sellPrice, soldAt: options.now ?? Date.now() },
    ...currentBuyback,
  ].slice(0, BUYBACK_MAX_ITEMS);

  return {
    ok: true,
    player: next,
    buybackList: nextBuyback,
    earnedEn: sellPrice,
    message: target.isIdentified
      ? {
          key: 'townMsg.sold',
          params: { name: memName(target, options.language), price: sellPrice },
        }
      : {
          key: 'townMsg.soldUnidentified',
          params: { price: sellPrice },
        },
  };
}

export interface BulkSellFilter {
  excludePassive: boolean;
  excludeUnarchived: boolean;
  maxRarity: Rarity;
}

/**
 * 安全フィルタ付き一括売却の対象記憶を抽出する。
 * 常時除外：ロック済（isLocked）・未鑑定（!isIdentified）
 * 設定除外：パッシブ付・図鑑未登録・上限レアリティ超過
 */
export function getBulkSellCandidates(
  inventory: readonly MemoryItemV2[],
  archive: MemoryArchive,
  filter: BulkSellFilter,
): MemoryItemV2[] {
  const maxRarityIdx = RARITY_ORDER.indexOf(filter.maxRarity);
  return inventory.filter((m) => {
    if (m.isLocked) return false;
    if (!m.isIdentified) return false;
    if (filter.excludePassive && m.passive !== undefined) return false;
    if (filter.excludeUnarchived && archive.entries[m.templateId] === undefined) {
      return false;
    }
    if (RARITY_ORDER.indexOf(m.rarity) > maxRarityIdx) return false;
    return true;
  });
}

export interface BulkSellResult {
  ok: boolean;
  player: PlayerV2;
  buybackList: BuybackEntry[];
  soldCount: number;
  totalEn: En;
  message: LocalizedMessage;
}

/**
 * 安全フィルタ付き一括売却を実行し、直近20件を買戻しリストへ残す。
 */
export function bulkSellMemories(
  player: PlayerV2,
  archive: MemoryArchive,
  filter: BulkSellFilter,
  options: {
    sellBonusRate?: number;
    buybackList?: readonly BuybackEntry[];
    now?: number;
  } = {},
): BulkSellResult {
  const currentBuyback = [...(options.buybackList ?? [])];
  const candidates = getBulkSellCandidates(player.inventory, archive, filter);
  if (candidates.length === 0) {
    return {
      ok: false,
      player,
      buybackList: currentBuyback,
      soldCount: 0,
      totalEn: 0,
      message: { key: 'townMsg.bulkSellNone' },
    };
  }

  const candidateIds = new Set(candidates.map((m) => m.id));
  const next = clonePlayer(player);
  const now = options.now ?? Date.now();
  const bonus = options.sellBonusRate ?? 0;

  let totalEn = 0;
  const newlySold: BuybackEntry[] = [];

  next.inventory = next.inventory.filter((m) => {
    if (!candidateIds.has(m.id)) return true;
    const price = getSellPrice(m, bonus);
    totalEn += price;
    const copy = cloneMemory(m);
    copy.soldAtDiveCount = next.totalDives;
    newlySold.push({ memory: copy, sellPrice: price, soldAt: now });
    return false;
  });

  next.currentEn += totalEn;
  const nextBuyback = [...newlySold.reverse(), ...currentBuyback].slice(
    0,
    BUYBACK_MAX_ITEMS,
  );

  return {
    ok: true,
    player: next,
    buybackList: nextBuyback,
    soldCount: newlySold.length,
    totalEn,
    message: {
      key: 'townMsg.bulkSellDone',
      params: { count: newlySold.length, total: totalEn },
    },
  };
}

/**
 * 買戻しリストから記憶を1件買い戻す。
 */
export function buybackMemory(
  player: PlayerV2,
  buybackList: readonly BuybackEntry[],
  memoryId: string,
  language: 'ja' | 'en' = 'ja',
): {
  ok: boolean;
  player: PlayerV2;
  buybackList: BuybackEntry[];
  message: LocalizedMessage;
} {
  const idx = buybackList.findIndex((entry) => entry.memory.id === memoryId);
  if (idx === -1) {
    return {
      ok: false,
      player,
      buybackList: [...buybackList],
      message: { key: 'townMsg.buybackNotFound' },
    };
  }
  const target = buybackList[idx]!;
  if (player.inventory.length >= player.maxInventorySize) {
    return {
      ok: false,
      player,
      buybackList: [...buybackList],
      message: { key: 'townMsg.warehouseFull' },
    };
  }
  if (player.currentEn < target.sellPrice) {
    return {
      ok: false,
      player,
      buybackList: [...buybackList],
      message: {
        key: 'townMsg.insufficientEn',
        params: { cost: target.sellPrice },
      },
    };
  }

  const nextPlayer = clonePlayer(player);
  nextPlayer.currentEn -= target.sellPrice;
  nextPlayer.inventory.push(cloneMemory(target.memory));

  const nextBuyback = [...buybackList];
  nextBuyback.splice(idx, 1);

  return {
    ok: true,
    player: nextPlayer,
    buybackList: nextBuyback,
    message: {
      key: 'townMsg.boughtBack',
      params: {
        name: memName(target.memory, language),
        price: target.sellPrice,
      },
    },
  };
}

/**
 * 倉庫インベントリの1行タブフィルタ
 */
export function filterInventory(
  inventory: readonly MemoryItemV2[],
  tab: InventoryFilterTab,
): MemoryItemV2[] {
  switch (tab) {
    case 'ALL':
      return [...inventory];
    case 'PASSIVE':
      return inventory.filter((m) => m.isIdentified && m.passive !== undefined);
    case 'SPELL':
      return inventory.filter(
        (m) => m.isIdentified && m.attachedSpell !== undefined,
      );
    case 'CURSE':
      return inventory.filter((m) => m.isIdentified && m.hasCurse);
    case 'UNIDENTIFIED':
      return inventory.filter((m) => !m.isIdentified);
  }
}

/**
 * 閻魔の計量所：倉庫上限を +5 拡張する（最大 50）
 */
export function expandInventory(player: PlayerV2): TownActionResult {
  const cost = getInventoryExpansionCost(player.maxInventorySize);
  if (cost === null) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.inventoryAlreadyMax' },
    };
  }
  if (player.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }
  const next = clonePlayer(player);
  next.currentEn -= cost;
  next.maxInventorySize = Math.min(
    MAX_INVENTORY_SIZE,
    next.maxInventorySize + INVENTORY_EXPANSION_STEP,
  );
  return {
    ok: true,
    player: next,
    message: {
      key: 'townMsg.inventoryExpanded',
      params: { max: next.maxInventorySize, cost },
    },
  };
}

/**
 * 破戒僧の庵：肉体改造による脳の許容量拡張（+1、最大+10）
 */
export function trainCapacity(player: PlayerV2): TownActionResult {
  const currentTrained = player.trainedCapacity ?? 0;
  const cost = getCapacityTrainingCost(currentTrained);
  if (cost === null) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.capacityTrainAlreadyMax' },
    };
  }
  if (player.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }
  const next = clonePlayer(player);
  next.currentEn -= cost;
  next.trainedCapacity = currentTrained + 1;
  next.totalCapacity = calculateTotalCapacity(next.level, next.trainedCapacity);
  return {
    ok: true,
    player: next,
    message: {
      key: 'townMsg.capacityTrained',
      params: { total: next.totalCapacity, cost },
    },
  };
}

/**
 * 破戒僧の庵：最終スロット解放（魂の楔 +1、1回限定 50,000 En）
 */
export function unlockFinalSlot(player: PlayerV2): TownActionResult {
  const currentTrained = player.trainedSlots ?? 0;
  const cost = getFinalSlotUnlockCost(currentTrained);
  if (cost === null) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.finalSlotAlreadyUnlocked' },
    };
  }
  if (player.currentEn < cost) {
    return {
      ok: false,
      player,
      message: { key: 'townMsg.insufficientEn', params: { cost } },
    };
  }
  const next = clonePlayer(player);
  next.currentEn -= cost;
  next.trainedSlots = 1;
  next.maxSlots = calculateMaxSlots(next.level, next.trainedSlots);
  return {
    ok: true,
    player: next,
    message: {
      key: 'townMsg.finalSlotUnlocked',
      params: { max: next.maxSlots, cost },
    },
  };
}

/**
 * 宿屋（HP/MP全回復）
 */
export function restAtInn(player: PlayerV2): TownActionResult {
  const next = clonePlayer(player);
  const eff = calculateEffectiveStats(next);
  const cost = next.currentEn >= INN_BASE_COST ? INN_BASE_COST : 0;

  next.currentEn -= cost;
  next.currentHP = eff.maxHP;
  next.currentMP = eff.maxMP;

  return {
    ok: true,
    player: next,
    message:
      cost > 0
        ? { key: 'townMsg.innPaid', params: { cost } }
        : { key: 'townMsg.innFree' },
  };
}

/**
 * 倉庫Enへの預入
 */
export function depositEn(player: PlayerV2, amount: En): TownActionResult {
  const valid = Math.floor(amount);
  if (valid <= 0 || player.currentEn <= 0) {
    return { ok: false, player, message: { key: 'townMsg.depositNone' } };
  }
  const moved = Math.min(valid, player.currentEn);
  const next = clonePlayer(player);
  next.currentEn -= moved;
  next.stashedEn += moved;
  return {
    ok: true,
    player: next,
    message: { key: 'townMsg.deposited', params: { amount: moved } },
  };
}

/**
 * 倉庫Enからの引出
 */
export function withdrawEn(player: PlayerV2, amount: En): TownActionResult {
  const valid = Math.floor(amount);
  if (valid <= 0 || player.stashedEn <= 0) {
    return { ok: false, player, message: { key: 'townMsg.withdrawNone' } };
  }
  const moved = Math.min(valid, player.stashedEn);
  const next = clonePlayer(player);
  next.stashedEn -= moved;
  next.currentEn += moved;
  return {
    ok: true,
    player: next,
    message: { key: 'townMsg.withdrawn', params: { amount: moved } },
  };
}

const ENEMY_NAMES_BY_BAND: readonly string[] = [
  'enemy.hollow_wanderer',
  'enemy.rusted_sentinel',
  'enemy.weeping_husk',
  'enemy.abyssal_glitch',
];

export interface CreateEnemyOptions {
  cannotEscape?: boolean;
  buffRatio?: number;
}

/**
 * 深度に応じた敵個体を生成する。
 */
export function createEnemyForDepth(
  depth: number,
  playerEffDef: number,
  rng: RngFn,
  isBoss = false,
  options: CreateEnemyOptions = {},
): EnemyV2 {
  const d = Math.max(0, Math.floor(depth));
  const buffMult = 1 + Math.max(0, options.buffRatio ?? 0);

  if (isBoss) {
    const bossHp = Math.floor(13500 * buffMult);
    const boss: EnemyV2 = {
      id: `boss_d${d}_${Math.floor(rng() * 100000)}`,
      nameKey: 'enemy.boss_lost_shadow',
      hp: bossHp,
      maxHp: bossHp,
      attack: Math.floor(185 * buffMult),
      defense: 95,
      speed: 48,
      isBoss: true,
      cannotEscape: true,
      patternIndex: 0,
      nextIntent: { type: 'ATTACK', multiplier: 1.0 },
      vulnerableTurns: 0,
    };
    boss.nextIntent = determineNextIntent(boss, d, playerEffDef, rng);
    return boss;
  }

  const bandIdx = Math.min(
    ENEMY_NAMES_BY_BAND.length - 1,
    Math.floor(d / 8),
  );
  const rawHp = Math.floor(55 + d * 24 + rng() * (15 + d * 4));
  const maxHp = Math.floor(rawHp * buffMult);
  const attack = Math.floor(Math.floor(14 + d * 4.5) * buffMult);
  const defense = Math.floor(4 + d * 1.8);
  const speed = Math.floor(8 + d * 1.3);

  const enemy: EnemyV2 = {
    id: `enemy_d${d}_${Math.floor(rng() * 1_000_000)}`,
    nameKey: ENEMY_NAMES_BY_BAND[bandIdx] ?? 'enemy.hollow_wanderer',
    hp: maxHp,
    maxHp,
    attack,
    defense,
    speed,
    isBoss: false,
    cannotEscape: options.cannotEscape ?? false,
    patternIndex: 0,
    nextIntent: { type: 'ATTACK', multiplier: 1.0 },
    vulnerableTurns: 0,
  };
  enemy.nextIntent = determineNextIntent(enemy, d, playerEffDef, rng);
  return enemy;
}

export interface CombatRewardResult {
  player: PlayerV2;
  gainedExp: number;
  gainedEn: En;
  heatMultiplier: number;
  leveledUp: boolean;
}

/**
 * 戦闘勝利時の EXP / En 報酬（abyssalHeat 倍率込み）とレベルアップを適用する。
 */
export function applyCombatRewards(
  player: PlayerV2,
  enemy: EnemyV2,
  depth: number,
  abyssalHeat = 0,
): CombatRewardResult {
  const next = clonePlayer(player);
  const heatMultiplier = getHeatRewardMultiplier(abyssalHeat);
  const baseExp = enemy.isBoss ? 1500 : 25 + depth * 12;
  const baseEn = enemy.isBoss ? 3000 : 45 + depth * 20;

  const gainedExp = Math.floor(baseExp * heatMultiplier);
  const gainedEn = Math.floor(baseEn * heatMultiplier);

  next.currentEXP += gainedExp;
  next.currentEn += gainedEn;

  let leveledUp = false;
  while (next.currentEXP >= next.level * 100) {
    next.currentEXP -= next.level * 100;
    next.level += 1;
    next.maxHP += 15;
    next.currentHP += 15;
    next.maxMP += 5;
    next.currentMP += 5;
    next.totalCapacity = calculateTotalCapacity(
      next.level,
      next.trainedCapacity ?? 0,
    );
    next.maxSlots = calculateMaxSlots(next.level, next.trainedSlots ?? 0);
    leveledUp = true;
  }

  return {
    player: next,
    gainedExp,
    gainedEn,
    heatMultiplier,
    leveledUp,
  };
}
