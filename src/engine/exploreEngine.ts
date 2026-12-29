import { EXPLORATION_EVENTS, EXPLORATION_EVENT_LIST } from '../data/eventsV2';
import { BOSS_UNIQUE_PASSIVES, rollPassiveV2 } from '../data/passivesV2';
import type {
  DiveSession,
  En,
  EventOptionId,
  ExplorationEvent,
  ExplorationEventId,
  LocalizedMessage,
  MemoryCategory,
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
  Rarity,
  RngFn,
  Spell,
  StatModifiers,
  ToneTag,
} from '../types/gameV2';
import {
  RETURN_SPELL_MP_COST,
  calculateEffectiveStats,
} from './combatCalculatorV2';

export const MAX_DEPTH = 30;
export const MAX_CHECKPOINT_DEPTH = 25;
export const CHECKPOINT_STEPS = [0, 5, 10, 15, 20, 25] as const;
export const STEPS_PER_DEPTH = 5;
export const DEFAULT_MAX_CACHE_SIZE = 8;
export const DEFAULT_MAX_PROTECTED_SLOTS = 1;
export const KARMA_SHORTFALL_MAX_HP_PENALTY = 5;
export const EVENT_COOLDOWN_STEPS = 2;
export const COMBAT_VICTORY_HEAT_GAIN = 5;

export const MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'Physical',
  'Magic',
  'Defense',
  'Healing',
  'Support',
];

export const RARITY_ORDER: readonly Rarity[] = [
  'Common',
  'Uncommon',
  'Rare',
  'Epic',
  'Legendary',
];

export interface DropTableBand {
  minDepth: number;
  maxDepth: number;
  weights: Record<Rarity, number>;
  basePassiveChance: number;
}

/**
 * 深度帯別ドロップテーブル（設計書 4準拠）
 */
export const DEPTH_DROP_TABLE: readonly DropTableBand[] = [
  {
    minDepth: 0,
    maxDepth: 5,
    weights: { Common: 65, Uncommon: 30, Rare: 5, Epic: 0, Legendary: 0 },
    basePassiveChance: 0.1,
  },
  {
    minDepth: 6,
    maxDepth: 14,
    weights: { Common: 30, Uncommon: 40, Rare: 22, Epic: 7, Legendary: 1 },
    basePassiveChance: 0.3,
  },
  {
    minDepth: 15,
    maxDepth: 22,
    weights: { Common: 10, Uncommon: 25, Rare: 35, Epic: 22, Legendary: 8 },
    basePassiveChance: 0.55,
  },
  {
    minDepth: 23,
    maxDepth: 30,
    weights: { Common: 0, Uncommon: 10, Rare: 30, Epic: 40, Legendary: 20 },
    basePassiveChance: 0.8,
  },
];

export type UnidentifiedAuraKey =
  | 'aura.faint'
  | 'aura.murky'
  | 'aura.madness_echo';

function cloneMemory(m: MemoryItemV2): MemoryItemV2 {
  return {
    ...m,
    statModifiers: { ...m.statModifiers },
    attachedSpell: m.attachedSpell ? { ...m.attachedSpell } : undefined,
    passive: m.passive ? { ...m.passive } : undefined,
    flavorText: { ...m.flavorText },
  };
}

function cloneMemoryWithoutSeal(m: MemoryItemV2): MemoryItemV2 {
  const cloned = cloneMemory(m);
  cloned.isSealedUntilTurn = undefined;
  return cloned;
}

function clonePlayer(p: PlayerV2): PlayerV2 {
  return {
    ...p,
    installedMemories: p.installedMemories.map(cloneMemory),
    inventory: p.inventory.map(cloneMemory),
    buffs: { ...p.buffs },
  };
}

function clearPlayerTemporarySeals(p: PlayerV2): PlayerV2 {
  return {
    ...p,
    installedMemories: p.installedMemories.map(cloneMemoryWithoutSeal),
    inventory: p.inventory.map(cloneMemoryWithoutSeal),
    buffs: { ...p.buffs },
  };
}

function cloneSession(s: DiveSession): DiveSession {
  return {
    ...s,
    cachedMemories: s.cachedMemories.map(cloneMemory),
    protectedMemoryIds: [...s.protectedMemoryIds],
    activeEvent: s.activeEvent
      ? {
          ...s.activeEvent,
          options: s.activeEvent.options.map((o) => ({ ...o })),
        }
      : null,
    pendingDropMemory: s.pendingDropMemory
      ? cloneMemory(s.pendingDropMemory)
      : null,
    pendingDropQueue: s.pendingDropQueue
      ? s.pendingDropQueue.map(cloneMemory)
      : [],
  };
}

/**
 * 歩数から現在深度を算出: Math.min(Math.floor(steps / 5), 30)
 */
export function calculateDepth(steps: number): number {
  return Math.min(Math.floor(Math.max(0, steps) / STEPS_PER_DEPTH), MAX_DEPTH);
}

/**
 * 到達最深部に応じて選択可能な開始チェックポイント一覧を返す（0, 5, 10, 15, 20, 25 / 上限25）
 */
export function getAvailableCheckpoints(maxReachedDepth: number): number[] {
  const cap = Math.min(MAX_CHECKPOINT_DEPTH, Math.max(0, Math.floor(maxReachedDepth)));
  return CHECKPOINT_STEPS.filter((cp) => cp <= cap);
}

/**
 * 未帰還ブースト（abyssalHeat）による報酬倍率: 1.0 + (Heat / 100) * 0.5
 */
export function getHeatRewardMultiplier(abyssalHeat: number): number {
  return 1.0 + (Math.max(0, abyssalHeat) / 100) * 0.5;
}

/**
 * 敵撃破時の Heat 加算（+5）および潜行中最大Heat更新
 */
export function addCombatVictoryHeat(session: DiveSession): DiveSession {
  const next = cloneSession(session);
  next.abyssalHeat += COMBAT_VICTORY_HEAT_GAIN;
  next.maxHeatInDive = Math.max(next.maxHeatInDive ?? 0, next.abyssalHeat);
  return next;
}

/**
 * 深度30ラスボス『失われた「俺」の影』固有ドロップ『俺が失った記憶』（Cost 10 / 呪い自傷50 / REMNANT_OVERDRIVE）
 */
export function createBossDropMemory(idGenerator?: () => string): MemoryItemV2 {
  return {
    id: idGenerator ? idGenerator() : `boss_mem_${Date.now()}`,
    templateId: 'boss_lost_memory',
    isIdentified: true,
    category: 'Physical',
    rarity: 'Legendary',
    toneTag: 'Meta',
    cost: 10,
    statModifiers: {
      maxHP: 80,
      maxMP: 40,
      attack: 60,
      defense: 30,
      speed: 20,
    },
    hasCurse: true,
    curseDamagePerTurn: 50,
    baseValue: 5000,
    passive: { ...BOSS_UNIQUE_PASSIVES.REMNANT_OVERDRIVE },
    isLocked: true,
    flavorText: {
      itemName: '俺が失った記憶',
      originText:
        '最初の起動時に切り落とされた、お前自身のオリジナル人格バックアップ。\nあらゆる制限値を振り切る暴走コードが刻まれている。',
      priestMemo:
        'ついにそこまで辿り着いたか。もう俺から説教できることは何もない。',
      itemNameEn: 'The Memory I Lost',
      originTextEn:
        'Your own original personality backup, severed upon first boot. Overclocked code breaking every system cap burns within.',
      priestMemoEn:
        '"So you finally reached the bottom. I have no more sermons left for you."',
    },
  };
}

/**
 * 次戦敵強化フラグ（死体の懐イベント用）を消費して値を返す。
 */
export function consumeNextEnemyBuffRatio(session: DiveSession): {
  session: DiveSession;
  buffRatio: number;
} {
  const next = cloneSession(session);
  const buffRatio = next.nextEnemyBuffRatio ?? 0;
  next.nextEnemyBuffRatio = 0;
  return { session: next, buffRatio };
}

/**
 * 未鑑定記憶の気配ラベルキーを返す。
 * Common/Uncommon=淡い念, Rare/Epic=濁った念, Legendary=狂気の残響
 */
export function getUnidentifiedAuraKey(rarity: Rarity): UnidentifiedAuraKey {
  if (rarity === 'Legendary') return 'aura.madness_echo';
  if (rarity === 'Rare' || rarity === 'Epic') return 'aura.murky';
  return 'aura.faint';
}

/**
 * 深度に対応するドロップ帯を取得する。
 */
export function getDropTableBand(depth: number): DropTableBand {
  const clamped = Math.max(0, Math.min(MAX_DEPTH, Math.floor(depth)));
  for (const band of DEPTH_DROP_TABLE) {
    if (clamped >= band.minDepth && clamped <= band.maxDepth) {
      return band;
    }
  }
  return DEPTH_DROP_TABLE[DEPTH_DROP_TABLE.length - 1]!;
}

/**
 * Heat補正込みのレアリティ重みを算出する。
 * Heat 100ごとに Rare 以下のウェイトを削り Epic / Legendary へシフトする。
 */
export function getRarityWeightsForDepth(
  depth: number,
  abyssalHeat = 0,
): Record<Rarity, number> {
  const band = getDropTableBand(depth);
  const weights: Record<Rarity, number> = { ...band.weights };

  const heatTiers = Math.floor(Math.max(0, abyssalHeat) / 100);
  if (heatTiers <= 0) {
    return weights;
  }

  let toShift = heatTiers * 6;
  let shifted = 0;

  for (const lowRarity of ['Common', 'Uncommon', 'Rare'] as const) {
    if (toShift <= 0) break;
    const take = Math.min(weights[lowRarity], toShift);
    weights[lowRarity] -= take;
    shifted += take;
    toShift -= take;
  }

  const epicGain = Math.ceil(shifted * 0.65);
  const legGain = shifted - epicGain;
  weights.Epic += epicGain;
  weights.Legendary += legGain;

  return weights;
}

/**
 * 深度帯と Heat に基づくパッシブ付与率（0.0 〜 1.0）
 * 深度23〜29は基礎80%（Heat 100以上で+20%）
 */
export function getPassiveChanceForDepth(
  depth: number,
  abyssalHeat = 0,
): number {
  const band = getDropTableBand(depth);
  let chance = band.basePassiveChance;
  if (depth >= 23 && abyssalHeat >= 100) {
    chance += 0.2;
  }
  return Math.min(1.0, Math.max(0, chance));
}

/**
 * 深度連動レアリティ抽選
 */
export function rollRarityByDepth(
  depth: number,
  rng: RngFn,
  abyssalHeat = 0,
): Rarity {
  const weights = getRarityWeightsForDepth(depth, abyssalHeat);
  const total = RARITY_ORDER.reduce((sum, r) => sum + weights[r], 0);
  const roll = rng() * total;
  let acc = 0;

  for (const rarity of RARITY_ORDER) {
    const w = weights[rarity];
    if (w <= 0) continue;
    acc += w;
    if (roll < acc) {
      return rarity;
    }
  }
  return 'Common';
}

function buildStatModifiers(
  category: MemoryCategory,
  cost: number,
  hasCurse: boolean,
): StatModifiers {
  const scale = hasCurse ? 1.4 : 1.0;
  const primary = Math.max(1, Math.floor(cost * 5 * scale));
  const minorPenalty = hasCurse ? -Math.max(1, Math.floor(cost * 2)) : 0;

  switch (category) {
    case 'Physical':
      return {
        attack: primary,
        ...(minorPenalty < 0 ? { defense: minorPenalty } : {}),
      };
    case 'Magic':
      return {
        maxMP: Math.floor(primary * 2),
        ...(minorPenalty < 0 ? { maxHP: minorPenalty * 2 } : {}),
      };
    case 'Defense':
      return {
        defense: primary,
        ...(minorPenalty < 0 ? { speed: minorPenalty } : {}),
      };
    case 'Healing':
      return {
        maxHP: Math.floor(primary * 3),
        ...(minorPenalty < 0 ? { attack: minorPenalty } : {}),
      };
    case 'Support':
      return {
        speed: primary,
        ...(minorPenalty < 0 ? { defense: minorPenalty } : {}),
      };
  }
}

function buildDefaultSpell(
  category: MemoryCategory,
  cost: number,
  templateId: string,
): Spell | undefined {
  if (category === 'Magic') {
    return {
      id: `spell_mag_${templateId}`,
      type: 'MagicAttack',
      nameKey: 'spell.magic_attack',
      powerMultiplier: 1.0,
      mpCost: Math.max(8, cost * 5),
    };
  }
  if (category === 'Healing') {
    return {
      id: `spell_hea_${templateId}`,
      type: 'Heal',
      nameKey: 'spell.heal',
      powerMultiplier: 1.0,
      mpCost: Math.max(8, cost * 4),
    };
  }
  if (category === 'Support') {
    if (cost >= 4) {
      return {
        id: `spell_ret_${templateId}`,
        type: 'Return',
        nameKey: 'spell.return',
        powerMultiplier: 1.0,
        mpCost: RETURN_SPELL_MP_COST,
      };
    }
    const mod = cost % 3;
    const type = mod === 0 ? 'AtkUp' : mod === 1 ? 'DefUp' : 'SpdUp';
    const nameKey =
      type === 'AtkUp'
        ? 'spell.atk_up'
        : type === 'DefUp'
          ? 'spell.def_up'
          : 'spell.spd_up';
    return {
      id: `spell_sup_${templateId}`,
      type,
      nameKey,
      powerMultiplier: 1.0,
      mpCost: Math.max(6, cost * 3),
    };
  }
  return undefined;
}

export interface GenerateDropOptions {
  abyssalHeat?: number;
  categoryOverride?: MemoryCategory;
  rarityOverride?: Rarity;
  minRarity?: Rarity;
  toneTagFilter?: ToneTag;
  forceCurse?: boolean;
  forcePassive?: boolean;
  idGenerator?: () => string;
}

/**
 * v2 マスタから深度連動ドロップ記憶を1つ生成する。
 */
export function generateDroppedMemory(
  master: MemoryMasterV2,
  depth: number,
  rng: RngFn,
  options: GenerateDropOptions = {},
): MemoryItemV2 {
  const abyssalHeat = options.abyssalHeat ?? 0;
  let rarity =
    options.rarityOverride ?? rollRarityByDepth(depth, rng, abyssalHeat);

  if (options.minRarity) {
    const minIdx = RARITY_ORDER.indexOf(options.minRarity);
    const curIdx = RARITY_ORDER.indexOf(rarity);
    if (curIdx < minIdx) {
      rarity = options.minRarity;
    }
  }

  const matchesFilter = (entry: { rarity: Rarity; toneTag: ToneTag }) => {
    const rarityOk = entry.rarity === rarity;
    const toneOk =
      options.toneTagFilter === undefined ||
      entry.toneTag === options.toneTagFilter;
    return rarityOk && toneOk;
  };

  const eligibleCategories = options.categoryOverride
    ? [options.categoryOverride]
    : MEMORY_CATEGORIES.filter((cat) => master[cat].some(matchesFilter));

  const fallbackCategories =
    eligibleCategories.length > 0
      ? eligibleCategories
      : options.toneTagFilter
        ? MEMORY_CATEGORIES.filter((cat) =>
            master[cat].some((e) => e.toneTag === options.toneTagFilter),
          )
        : MEMORY_CATEGORIES;

  const categoryPool =
    fallbackCategories.length > 0 ? fallbackCategories : MEMORY_CATEGORIES;

  const category =
    categoryPool[
      Math.min(categoryPool.length - 1, Math.floor(rng() * categoryPool.length))
    ]!;

  const exactEntries = master[category].filter(matchesFilter);
  const toneOnlyEntries =
    exactEntries.length > 0
      ? exactEntries
      : options.toneTagFilter
        ? master[category].filter((e) => e.toneTag === options.toneTagFilter)
        : master[category].filter((e) => e.rarity === rarity);
  const candidateEntries =
    toneOnlyEntries.length > 0 ? toneOnlyEntries : master[category];

  const template =
    candidateEntries[
      Math.min(
        candidateEntries.length - 1,
        Math.floor(rng() * candidateEntries.length),
      )
    ]!;

  // 呪い付与判定
  const curseChance = Math.min(0.45, 0.1 + depth * 0.01);
  const hasCurse = options.forceCurse ?? rng() < curseChance;
  const curseDamagePerTurn = hasCurse ? template.cost * 5 : 0;

  // パッシブ付与判定
  const passiveChance = getPassiveChanceForDepth(depth, abyssalHeat);
  const shouldAttachPassive = options.forcePassive ?? rng() < passiveChance;
  const effectiveRarity =
    options.minRarity &&
    RARITY_ORDER.indexOf(template.rarity) < RARITY_ORDER.indexOf(options.minRarity)
      ? options.minRarity
      : template.rarity;

  const passive = shouldAttachPassive
    ? rollPassiveV2(
        {
          category,
          rarity: effectiveRarity,
          toneTag: template.toneTag,
          hasCurse,
        },
        rng,
      )
    : undefined;

  const id = options.idGenerator
    ? options.idGenerator()
    : `mem_${template.templateId}_${Math.floor(rng() * 1_000_000_000)}`;

  return {
    id,
    templateId: template.templateId,
    isIdentified: false,
    category,
    rarity: effectiveRarity,
    toneTag: template.toneTag,
    cost: template.cost,
    statModifiers: buildStatModifiers(category, template.cost, hasCurse),
    hasCurse,
    curseDamagePerTurn,
    baseValue: template.cost * 120,
    attachedSpell: buildDefaultSpell(category, template.cost, template.templateId),
    passive,
    isLocked: false,
    flavorText: {
      itemName: template.itemName,
      originText: template.originText,
      priestMemo: template.priestMemo,
      itemNameEn: template.itemNameEn,
      originTextEn: template.originTextEn,
      priestMemoEn: template.priestMemoEn,
    },
  };
}

/**
 * 新規探索セッションを生成する。
 */
export function createDiveSession(
  startDepth = 0,
  maxCacheSize = DEFAULT_MAX_CACHE_SIZE,
): DiveSession {
  const clampedStart = Math.max(0, Math.min(MAX_DEPTH, Math.floor(startDepth)));
  return {
    startDepth: clampedStart,
    steps: clampedStart * STEPS_PER_DEPTH,
    currentDepth: clampedStart,
    abyssalHeat: 0,
    cachedMemories: [],
    maxCacheSize,
    protectedMemoryIds: [],
    hasFreeReturnTicket: false,
    usedReturnSpell: false,
    stepsSinceLastEvent: EVENT_COOLDOWN_STEPS,
    activeEvent: null,
    pendingDropMemory: null,
    pendingDropQueue: [],
    tempDisableNegatives: false,
    tempMaxHpPenaltyRatio: 0,
    nextEnemyBuffRatio: 0,
    maxHeatInDive: 0,
  };
}

export interface AddCacheResult {
  session: DiveSession;
  status: 'ADDED' | 'CACHE_FULL';
}

/**
 * ドロップ記憶を脳内キャッシュに追加する。
 * 満杯時は pendingDropMemory（既に待ちがあれば pendingDropQueue）へ退避する。
 */
export function addMemoryToCache(
  session: DiveSession,
  memory: MemoryItemV2,
): AddCacheResult {
  const next = cloneSession(session);
  const clonedMem = cloneMemory(memory);

  if (next.cachedMemories.length < next.maxCacheSize) {
    next.cachedMemories.push(clonedMem);
    return { session: next, status: 'ADDED' };
  }

  if (!next.pendingDropMemory) {
    next.pendingDropMemory = clonedMem;
  } else {
    next.pendingDropQueue = [...(next.pendingDropQueue ?? []), clonedMem];
  }
  return { session: next, status: 'CACHE_FULL' };
}

export type PendingDropAction =
  | { type: 'DISCARD_NEW' }
  | { type: 'REPLACE'; replaceMemoryId: string };

/**
 * キャッシュ満杯時の入替待ち（pendingDropMemory）を解決する。
 * 待機列に後続ドロップがあれば次を自動で pendingDropMemory へ繰り上げる。
 */
export function resolvePendingDrop(
  session: DiveSession,
  action: PendingDropAction,
): DiveSession {
  const next = cloneSession(session);
  if (!next.pendingDropMemory) return next;

  if (action.type === 'REPLACE') {
    const idx = next.cachedMemories.findIndex(
      (m) => m.id === action.replaceMemoryId,
    );
    if (idx === -1) {
      return next;
    }
    next.cachedMemories.splice(idx, 1, next.pendingDropMemory);
    next.protectedMemoryIds = next.protectedMemoryIds.filter(
      (id) => id !== action.replaceMemoryId,
    );
  }

  const queue = next.pendingDropQueue ?? [];
  if (queue.length > 0) {
    const [nextDrop, ...rest] = queue;
    next.pendingDropMemory = nextDrop ?? null;
    next.pendingDropQueue = rest;
  } else {
    next.pendingDropMemory = null;
  }

  return next;
}

export interface ToggleProtectionResult {
  session: DiveSession;
  changed: boolean;
  isProtected: boolean;
  reason?: 'NOT_IN_CACHE' | 'MAX_PROTECTED_REACHED';
}

/**
 * 脳内キャッシュ内の記憶に対して、全滅保護「楔」枠の指定/解除をトグルする。
 */
export function toggleProtectedMemory(
  session: DiveSession,
  memoryId: string,
  maxProtectedSlots = DEFAULT_MAX_PROTECTED_SLOTS,
): ToggleProtectionResult {
  const next = cloneSession(session);
  const exists = next.cachedMemories.some((m) => m.id === memoryId);
  if (!exists) {
    return {
      session: next,
      changed: false,
      isProtected: false,
      reason: 'NOT_IN_CACHE',
    };
  }

  const existingIdx = next.protectedMemoryIds.indexOf(memoryId);
  if (existingIdx !== -1) {
    next.protectedMemoryIds.splice(existingIdx, 1);
    return { session: next, changed: true, isProtected: false };
  }

  if (next.protectedMemoryIds.length >= maxProtectedSlots) {
    return {
      session: next,
      changed: false,
      isProtected: false,
      reason: 'MAX_PROTECTED_REACHED',
    };
  }

  next.protectedMemoryIds.push(memoryId);
  return { session: next, changed: true, isProtected: true };
}

/**
 * 深度・呪い装備状態に応じて悪魔的二択イベントを1つ抽選する。
 * - RETURN_SHORTCUT は深度15以上限定
 * - CURSE_RESONANCE_MONOLITH は呪い記憶装備中に出現ウェイト3倍
 */
export function rollExplorationEvent(
  depth: number,
  rng: RngFn,
  hasInstalledCurse = false,
): ExplorationEvent {
  const eligible = EXPLORATION_EVENT_LIST.filter(
    (e) => depth >= e.minDepth && depth <= e.maxDepth,
  );
  const weighted = eligible.map((event) => ({
    event,
    weight:
      event.id === 'CURSE_RESONANCE_MONOLITH' && hasInstalledCurse ? 3 : 1,
  }));
  const total = weighted.reduce((sum, w) => sum + w.weight, 0);
  const roll = rng() * total;
  let acc = 0;
  for (const item of weighted) {
    acc += item.weight;
    if (roll < acc) {
      return {
        ...item.event,
        options: item.event.options.map((o) => ({ ...o })),
      };
    }
  }
  const fallback = weighted[weighted.length - 1]!.event;
  return {
    ...fallback,
    options: fallback.options.map((o) => ({ ...o })),
  };
}

export interface AdvanceStepOptions {
  hasInstalledCurse?: boolean;
}

export interface ExploreStepResult {
  session: DiveSession;
  outcome: 'BOSS_ENCOUNTER' | 'COMBAT' | 'EVENT' | 'QUIET';
  event?: ExplorationEvent;
}

/**
 * 1歩進める（設計書 4準拠）:
 * - 深度30（150歩）到達時は強制ボス戦
 * - それ以外は 戦闘 30% / イベント 20%（前回イベントから2歩未満なら0%）/ 静寂 50%
 */
export function advanceExploreStep(
  session: DiveSession,
  rng: RngFn,
  options: AdvanceStepOptions = {},
): ExploreStepResult {
  const next = cloneSession(session);
  const prevDepth = next.currentDepth;
  next.steps += 1;
  next.currentDepth = calculateDepth(next.steps);
  next.stepsSinceLastEvent += 1;

  if (next.currentDepth > prevDepth) {
    next.abyssalHeat += (next.currentDepth - prevDepth) * 10;
    next.maxHeatInDive = Math.max(next.maxHeatInDive ?? 0, next.abyssalHeat);
  }

  if (next.currentDepth >= MAX_DEPTH) {
    return { session: next, outcome: 'BOSS_ENCOUNTER' };
  }

  const roll = rng();
  if (roll < 0.3) {
    return { session: next, outcome: 'COMBAT' };
  }

  if (next.stepsSinceLastEvent >= EVENT_COOLDOWN_STEPS && roll < 0.5) {
    const event = rollExplorationEvent(
      next.currentDepth,
      rng,
      options.hasInstalledCurse ?? false,
    );
    next.activeEvent = event;
    next.stepsSinceLastEvent = 0;
    return { session: next, outcome: 'EVENT', event };
  }

  return { session: next, outcome: 'QUIET' };
}

export interface EventResolutionResult {
  ok: boolean;
  player: PlayerV2;
  session: DiveSession;
  message: LocalizedMessage;
  forcedCombat?: { depth: number; cannotEscape: boolean };
  returnedToTown?: ReturnToTownResult;
}

/**
 * 悪魔的二択イベント8種の選択肢を実行する純粋関数（辞書キー＋パラメータ返却）。
 */
export function resolveExplorationEvent(
  player: PlayerV2,
  session: DiveSession,
  optionId: EventOptionId,
  master: MemoryMasterV2,
  rng: RngFn,
): EventResolutionResult {
  const activeEvent = session.activeEvent;
  if (!activeEvent) {
    return {
      ok: false,
      player,
      session,
      message: { key: 'eventRes.noActive' },
    };
  }

  const nextPlayer = clonePlayer(player);
  let nextSession = cloneSession(session);
  const eventId = activeEvent.id as ExplorationEventId;
  const eff = calculateEffectiveStats(nextPlayer, {
    currentStep: nextSession.steps,
    tempDisableNegatives: nextSession.tempDisableNegatives,
    tempMaxHpPenaltyRatio: nextSession.tempMaxHpPenaltyRatio,
  });

  const finish = (
    message: LocalizedMessage,
    extra: {
      forcedCombat?: { depth: number; cannotEscape: boolean };
      returnedToTown?: ReturnToTownResult;
    } = {},
  ): EventResolutionResult => {
    nextSession.maxHeatInDive = Math.max(
      nextSession.maxHeatInDive ?? 0,
      nextSession.abyssalHeat,
    );
    if (!extra.returnedToTown) {
      nextSession.activeEvent = null;
    }
    return {
      ok: true,
      player: extra.returnedToTown ? extra.returnedToTown.player : nextPlayer,
      session: extra.returnedToTown
        ? extra.returnedToTown.session
        : nextSession,
      message,
      forcedCombat: extra.forcedCombat,
      returnedToTown: extra.returnedToTown,
    };
  };

  switch (eventId) {
    case 'BROKEN_DEBUG_TERMINAL': {
      if (optionId === 'RISK') {
        const hpCost = Math.max(1, Math.floor(eff.maxHP * 0.25));
        nextPlayer.currentHP = Math.max(1, nextPlayer.currentHP - hpCost);
        nextSession.abyssalHeat += 25;
        const metaMem = generateDroppedMemory(
          master,
          nextSession.currentDepth,
          rng,
          {
            abyssalHeat: nextSession.abyssalHeat,
            toneTagFilter: 'Meta',
            minRarity: 'Epic',
          },
        );
        const added = addMemoryToCache(nextSession, metaMem);
        nextSession = added.session;
        return finish({
          key: 'eventRes.debugRisk',
          params: { hp: hpCost, rarity: metaMem.rarity },
        });
      }
      const mpHeal = Math.max(1, Math.floor(eff.maxMP * 0.3));
      const enGain = 30 + nextSession.currentDepth * 15;
      nextPlayer.currentMP = Math.min(eff.maxMP, nextPlayer.currentMP + mpHeal);
      nextPlayer.currentEn += enGain;
      return finish({
        key: 'eventRes.debugSafe',
        params: { mp: mpHeal, en: enGain },
      });
    }

    case 'STRAY_PRIEST_PHANTOM': {
      if (optionId === 'RISK') {
        const target = nextSession.cachedMemories.find((m) => !m.isIdentified);
        if (!target) {
          return {
            ok: false,
            player,
            session,
            message: { key: 'eventRes.priestNoTarget' },
          };
        }
        target.isIdentified = true;
        nextSession.abyssalHeat += 15;
        const cursedApplied = rng() < 0.5;
        if (cursedApplied) {
          target.hasCurse = true;
          target.curseDamagePerTurn = Math.max(
            target.curseDamagePerTurn,
            target.cost * 5,
          );
        }
        return finish({
          key: cursedApplied
            ? 'eventRes.priestRiskCursed'
            : 'eventRes.priestRiskClean',
        });
      }
      return finish({ key: 'eventRes.priestSafe' });
    }

    case 'BLOOD_SCALE': {
      if (optionId === 'RISK') {
        if (nextSession.cachedMemories.length === 0) {
          return {
            ok: false,
            player,
            session,
            message: { key: 'eventRes.scaleNoCache' },
          };
        }
        const protectedSet = new Set(nextSession.protectedMemoryIds);
        const sacrificeIdx = nextSession.cachedMemories.findIndex(
          (m) => !protectedSet.has(m.id),
        );
        const removeIdx = sacrificeIdx !== -1 ? sacrificeIdx : 0;
        const [removed] = nextSession.cachedMemories.splice(removeIdx, 1);
        if (removed) {
          nextSession.protectedMemoryIds =
            nextSession.protectedMemoryIds.filter((id) => id !== removed.id);
        }
        nextSession.hasFreeReturnTicket = true;
        nextSession.abyssalHeat += 15;
        return finish({ key: 'eventRes.scaleRisk' });
      }
      return finish({ key: 'eventRes.scaleSafe' });
    }

    case 'EROSION_SPRING': {
      if (optionId === 'RISK') {
        const enLost = Math.floor(nextPlayer.currentEn * 0.3);
        nextPlayer.currentEn = Math.max(0, nextPlayer.currentEn - enLost);
        nextSession.tempDisableNegatives = true;
        nextSession.tempMaxHpPenaltyRatio = Math.min(
          0.5,
          nextSession.tempMaxHpPenaltyRatio + 0.15,
        );
        nextSession.abyssalHeat += 20;
        const nextEff = calculateEffectiveStats(nextPlayer, {
          currentStep: nextSession.steps,
          tempDisableNegatives: nextSession.tempDisableNegatives,
          tempMaxHpPenaltyRatio: nextSession.tempMaxHpPenaltyRatio,
        });
        nextPlayer.currentHP = nextEff.maxHP;
        nextPlayer.currentMP = nextEff.maxMP;
        return finish({
          key: 'eventRes.springRisk',
          params: { en: enLost },
        });
      }
      const hpHeal = Math.max(1, Math.floor(eff.maxHP * 0.3));
      nextPlayer.currentHP = Math.min(eff.maxHP, nextPlayer.currentHP + hpHeal);
      return finish({
        key: 'eventRes.springSafe',
        params: { hp: hpHeal },
      });
    }

    case 'CURSE_RESONANCE_MONOLITH': {
      if (optionId === 'RISK') {
        const cursedTarget = nextPlayer.installedMemories.find(
          (m) => m.hasCurse,
        );
        if (!cursedTarget) {
          return {
            ok: false,
            player,
            session,
            message: { key: 'eventRes.monolithNoCurse' },
          };
        }
        const mods = cursedTarget.statModifiers;
        for (const key of [
          'maxHP',
          'maxMP',
          'attack',
          'defense',
          'speed',
        ] as const) {
          const val = mods[key];
          if (val !== undefined && val > 0) {
            mods[key] = val + Math.max(1, Math.floor(val * 0.2));
          }
        }
        cursedTarget.curseDamagePerTurn = Math.max(
          1,
          cursedTarget.curseDamagePerTurn * 2,
        );
        nextSession.abyssalHeat += 20;
        return finish({
          key: 'eventRes.monolithRisk',
          params: { damage: cursedTarget.curseDamagePerTurn },
        });
      }
      nextSession.abyssalHeat = Math.max(0, nextSession.abyssalHeat - 20);
      return finish({ key: 'eventRes.monolithSafe' });
    }

    case 'UNPROCESSED_GARBAGE': {
      if (optionId === 'RISK') {
        for (let i = 0; i < 3; i += 1) {
          const drop = generateDroppedMemory(
            master,
            nextSession.currentDepth,
            rng,
            { abyssalHeat: nextSession.abyssalHeat },
          );
          nextSession = addMemoryToCache(nextSession, drop).session;
        }
        nextSession.abyssalHeat += 20;
        const combatDepth = Math.min(MAX_DEPTH, nextSession.currentDepth + 3);
        return finish(
          { key: 'eventRes.garbageRisk', params: { depth: combatDepth } },
          { forcedCombat: { depth: combatDepth, cannotEscape: true } },
        );
      }
      if (nextSession.cachedMemories.length === 0) {
        return {
          ok: false,
          player,
          session,
          message: { key: 'eventRes.garbageNoCache' },
        };
      }
      const protectedSet = new Set(nextSession.protectedMemoryIds);
      const discardIdx = nextSession.cachedMemories.findIndex(
        (m) => !protectedSet.has(m.id),
      );
      const removeIdx = discardIdx !== -1 ? discardIdx : 0;
      const [removed] = nextSession.cachedMemories.splice(removeIdx, 1);
      if (removed) {
        nextSession.protectedMemoryIds = nextSession.protectedMemoryIds.filter(
          (id) => id !== removed.id,
        );
      }
      nextPlayer.currentMP = eff.maxMP;
      return finish({ key: 'eventRes.garbageSafe' });
    }

    case 'CORPSE_POCKET': {
      if (optionId === 'RISK') {
        const mem = generateDroppedMemory(
          master,
          nextSession.currentDepth,
          rng,
          {
            abyssalHeat: nextSession.abyssalHeat,
            forcePassive: true,
          },
        );
        nextSession = addMemoryToCache(nextSession, mem).session;
        nextSession.nextEnemyBuffRatio = 0.2;
        nextSession.abyssalHeat += 20;
        return finish({ key: 'eventRes.corpseRisk' });
      }
      const enGain = 40 + nextSession.currentDepth * 20;
      nextPlayer.currentEn += enGain;
      return finish({
        key: 'eventRes.corpseSafe',
        params: { en: enGain },
      });
    }

    case 'RETURN_SHORTCUT': {
      if (optionId === 'RISK') {
        const protectedSet = new Set(nextSession.protectedMemoryIds);
        const unprotectedIndices: number[] = [];
        nextSession.cachedMemories.forEach((m, idx) => {
          if (!protectedSet.has(m.id)) {
            unprotectedIndices.push(idx);
          }
        });

        let lostOne = false;
        if (unprotectedIndices.length > 0) {
          const pick = Math.min(
            unprotectedIndices.length - 1,
            Math.floor(rng() * unprotectedIndices.length),
          );
          const removeIdx = unprotectedIndices[pick]!;
          nextSession.cachedMemories.splice(removeIdx, 1);
          lostOne = true;
        }

        nextSession.hasFreeReturnTicket = true;
        nextSession.activeEvent = null;
        const ret = returnToTown(nextPlayer, nextSession);
        return finish(
          {
            key: lostOne
              ? 'eventRes.shortcutRiskLost'
              : 'eventRes.shortcutRiskSafe',
            params: { count: ret.returnedMemories.length },
          },
          { returnedToTown: ret },
        );
      }
      nextSession.abyssalHeat += 30;
      return finish({ key: 'eventRes.shortcutSafe' });
    }
  }
}

/**
 * 帰還コスト算出: floor(depth * 100 * (1 + Heat / 200))（無料手形所持時は 0）
 */
export function calculateReturnCost(
  depth: number,
  abyssalHeat: number,
  hasFreeReturnTicket = false,
): En {
  if (hasFreeReturnTicket) return 0;
  return Math.floor(
    Math.max(0, depth) * 100 * (1 + Math.max(0, abyssalHeat) / 200),
  );
}

export interface ReturnToTownOptions {
  costMultiplier?: number;
}

export interface ReturnToTownResult {
  outcome: 'NORMAL_RETURN' | 'KARMA_DEBT';
  player: PlayerV2;
  session: DiveSession;
  returnCost: En;
  paidEn: En;
  returnedMemories: MemoryItemV2[];
  confiscatedMemories: MemoryItemV2[];
  maxHpPenalty: number;
}

/**
 * 街への帰還処理（通常帰還 / 業の取り立て）。
 */
export function returnToTown(
  player: PlayerV2,
  session: DiveSession,
  options: ReturnToTownOptions = {},
): ReturnToTownResult {
  const nextPlayer = clearPlayerTemporarySeals(clonePlayer(player));
  const rawReturnCost = calculateReturnCost(
    session.currentDepth,
    session.abyssalHeat,
    session.hasFreeReturnTicket,
  );
  const returnCost = Math.floor(rawReturnCost * (options.costMultiplier ?? 1.0));

  nextPlayer.totalDives += 1;
  nextPlayer.maxReachedDepth = Math.max(
    nextPlayer.maxReachedDepth,
    session.currentDepth,
  );

  const resetSession = createDiveSession(0, session.maxCacheSize);

  if (nextPlayer.currentEn >= returnCost) {
    nextPlayer.currentEn -= returnCost;
    const returnedMemories = session.cachedMemories.map(cloneMemoryWithoutSeal);
    nextPlayer.inventory.push(...returnedMemories);

    return {
      outcome: 'NORMAL_RETURN',
      player: nextPlayer,
      session: resetSession,
      returnCost,
      paidEn: returnCost,
      returnedMemories,
      confiscatedMemories: [],
      maxHpPenalty: 0,
    };
  }

  // 業の取り立て（費用不足）
  const paidEn = nextPlayer.currentEn;
  nextPlayer.currentEn = 0;

  const protectedSet = new Set(session.protectedMemoryIds);
  const unprotected = session.cachedMemories
    .filter((m) => !protectedSet.has(m.id))
    .map(cloneMemoryWithoutSeal);
  const protectedMems = session.cachedMemories
    .filter((m) => protectedSet.has(m.id))
    .map(cloneMemoryWithoutSeal);

  const orderedForConfiscation = [...unprotected, ...protectedMems];
  const requiredConfiscations = Math.ceil(Math.max(0, session.currentDepth) / 2);

  const confiscatedMemories = orderedForConfiscation.slice(
    0,
    requiredConfiscations,
  );
  const returnedMemories = orderedForConfiscation.slice(requiredConfiscations);

  const shortfall = Math.max(
    0,
    requiredConfiscations - confiscatedMemories.length,
  );
  const maxHpPenalty = shortfall * KARMA_SHORTFALL_MAX_HP_PENALTY;
  if (maxHpPenalty > 0) {
    nextPlayer.maxHP = Math.max(1, nextPlayer.maxHP - maxHpPenalty);
    nextPlayer.currentHP = Math.min(nextPlayer.currentHP, nextPlayer.maxHP);
  }

  nextPlayer.inventory.push(...returnedMemories);

  return {
    outcome: 'KARMA_DEBT',
    player: nextPlayer,
    session: resetSession,
    returnCost,
    paidEn,
    returnedMemories,
    confiscatedMemories,
    maxHpPenalty,
  };
}

export interface CastReturnSpellResult {
  ok: boolean;
  reason?: 'ALREADY_USED' | 'INSUFFICIENT_MP' | 'NO_RETURN_SPELL';
  player: PlayerV2;
  session: DiveSession;
  returnResult?: ReturnToTownResult;
}

/**
 * 魔法「帰還の道標（Return）」実行（設計書 4準拠）:
 * - 1潜行につき1回限定（session.usedReturnSpell）
 * - MP 50 消費
 * - abyssalHeat を 0 へリセット
 * - 帰還コストを半額（端数切捨）にして即時帰還
 */
export function castReturnSpell(
  player: PlayerV2,
  session: DiveSession,
): CastReturnSpellResult {
  if (session.usedReturnSpell) {
    return { ok: false, reason: 'ALREADY_USED', player, session };
  }

  const hasReturnSpell = player.installedMemories.some(
    (m) => m.attachedSpell?.type === 'Return',
  );
  if (!hasReturnSpell) {
    return { ok: false, reason: 'NO_RETURN_SPELL', player, session };
  }

  if (player.currentMP < RETURN_SPELL_MP_COST) {
    return { ok: false, reason: 'INSUFFICIENT_MP', player, session };
  }

  const nextPlayer = clonePlayer(player);
  nextPlayer.currentMP -= RETURN_SPELL_MP_COST;

  const nextSession = cloneSession(session);
  nextSession.usedReturnSpell = true;
  nextSession.abyssalHeat = 0;

  const returnResult = returnToTown(nextPlayer, nextSession, {
    costMultiplier: 0.5,
  });

  return {
    ok: true,
    player: returnResult.player,
    session: returnResult.session,
    returnResult,
  };
}

export interface WipeoutResult {
  outcome: 'WIPEOUT';
  player: PlayerV2;
  session: DiveSession;
  returnedMemories: MemoryItemV2[];
  lostMemories: MemoryItemV2[];
  lostEn: En;
}

/**
 * 全滅（Wipeout）処理:
 * - 保護枠以外の脳内キャッシュはすべて消失（保護枠のみ倉庫へ持ち帰り）
 * - 手持ちEn半減（倉庫En stashedEn は安全）
 * - 追加ペナルティなし
 */
export function handleWipeout(
  player: PlayerV2,
  session: DiveSession,
): WipeoutResult {
  const nextPlayer = clearPlayerTemporarySeals(clonePlayer(player));
  const protectedSet = new Set(session.protectedMemoryIds);

  const returnedMemories = session.cachedMemories
    .filter((m) => protectedSet.has(m.id))
    .map(cloneMemoryWithoutSeal);
  const lostMemories = session.cachedMemories
    .filter((m) => !protectedSet.has(m.id))
    .map(cloneMemoryWithoutSeal);

  const remainingEn = Math.floor(nextPlayer.currentEn / 2);
  const lostEn = nextPlayer.currentEn - remainingEn;
  nextPlayer.currentEn = remainingEn;

  nextPlayer.inventory.push(...returnedMemories);
  nextPlayer.currentHP = nextPlayer.maxHP;
  nextPlayer.currentMP = nextPlayer.maxMP;
  nextPlayer.totalDives += 1;
  nextPlayer.maxReachedDepth = Math.max(
    nextPlayer.maxReachedDepth,
    session.currentDepth,
  );

  const resetSession = createDiveSession(0, session.maxCacheSize);

  return {
    outcome: 'WIPEOUT',
    player: nextPlayer,
    session: resetSession,
    returnedMemories,
    lostMemories,
    lostEn,
  };
}

export { EXPLORATION_EVENTS };
