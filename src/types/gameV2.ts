export type En = number;
export type MemoryCategory = 'Physical' | 'Magic' | 'Defense' | 'Healing' | 'Support';
export type Rarity = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary';
export type ToneTag = 'Dark' | 'Madness' | 'Meta' | 'Silence';
export type SpellType = 'Heal' | 'AtkUp' | 'DefUp' | 'SpdUp' | 'MagicAttack' | 'Return';
export type ErosionType = 'NONE' | 'MADNESS' | 'META' | 'SILENCE';

export type RngFn = () => number;

export interface LocalizedMessage {
  key: string;
  params?: Record<string, string | number>;
}

export interface ErosionState {
  type: ErosionType;
  level: 0 | 1 | 2 | 3;
  counts: {
    Madness: number;
    Meta: number;
    Silence: number;
  };
}

export interface StatModifiers {
  maxHP?: number;
  maxMP?: number;
  attack?: number;
  defense?: number;
  speed?: number;
}

export interface FlavorText {
  itemName: string;
  originText: string;
  priestMemo: string;
  itemNameEn: string;
  originTextEn: string;
  priestMemoEn: string;
}

export interface Spell {
  id: string;
  type: SpellType;
  nameKey: string;
  powerMultiplier: number;
  mpCost: number;
}

// --- パッシブ・トリガー ---
export type TriggerType =
  | 'PASSIVE_STAT'
  | 'ON_TURN_START'
  | 'ON_CURSE_TICK'
  | 'ON_BEFORE_ATTACK'
  | 'ON_AFTER_ATTACK'
  | 'ON_CRITICAL'
  | 'ON_EVADE'
  | 'ON_GUARD'
  | 'ON_DAMAGE_TAKEN';

export type Phase1PassiveId =
  | 'CURSE_DMG_AMP'
  | 'INVERT_NEGATIVES'
  | 'EVADE_AUTO_CAST'
  | 'GUARD_REFLECT'
  | 'GUARD_NEXT_AMP'
  | 'GLITCH_DEF_SWAP';

export type PassiveId =
  | Phase1PassiveId
  | 'CURSE_TO_ATK'
  | 'CURSE_REFLECT'
  | 'CURSE_VESSEL'
  | 'LOW_HP_AMP'
  | 'GLASS_CANNON'
  | 'EN_SACRIFICE'
  | 'EVADE_CRIT_STACK'
  | 'CRIT_DEF_BREAK'
  | 'CRIT_LIFESTEAL'
  | 'GUARD_RECOVERY'
  | 'DEF_TO_ATK'
  | 'HIT_MP_DRAIN'
  | 'SPELL_EFFICIENT'
  | 'MP_OVERFLOW';

export type BossUniquePassiveId = 'REMNANT_OVERDRIVE';

export type AnyPassiveId = PassiveId | BossUniquePassiveId;

export type ResonanceId =
  | 'RES_SLAUGHTER'
  | 'RES_ECHO'
  | 'RES_FORTRESS'
  | 'RES_KARMA'
  | 'RES_GLITCH';

export interface ResonanceDefinition {
  id: ResonanceId;
  nameKey: string;
  descKey: string;
}

export interface MemoryPassive {
  id: string;                   // 同一IDは重複発動しない
  nameKey: string;
  descKey: string;
  trigger: TriggerType;
  value: number;
  maxTriggersPerTurn?: number;  // 原則 1
}

export interface MemoryItemV2 {
  id: string;                   // 個体UUID
  templateId: string;           // memoryMaster.json の不変ID (例: "phy_001")
  isIdentified: boolean;
  category: MemoryCategory;
  rarity: Rarity;
  toneTag: ToneTag;
  cost: number;                 // Common:1 ~ Legendary:5 (特殊ボス記憶は10)
  statModifiers: StatModifiers;
  hasCurse: boolean;
  curseDamagePerTurn: number;   // 呪い記憶は戦闘中毎ターン自傷 (基本: cost * 5, ボス記憶: 50)
  baseValue: En;
  attachedSpell?: Spell;
  passive?: MemoryPassive;
  isLocked: boolean;            // 一括売却・誤破棄防止
  isSealedUntilTurn?: number;   // 敵「記憶汚染」による一時封印
  soldAtDiveCount?: number;
  flavorText: FlavorText;
}

// --- マスタデータ型 ---
export interface MemoryMasterEntryV1 extends FlavorText {
  rarity: Rarity;
  cost: number;
}

export interface MemoryMasterEntryV2 extends MemoryMasterEntryV1 {
  templateId: string;
  toneTag: ToneTag;
}

export type MemoryMasterV1 = Record<MemoryCategory, MemoryMasterEntryV1[]>;
export type MemoryMasterV2 = Record<MemoryCategory, MemoryMasterEntryV2[]>;

// --- 敵と予兆 ---
export type EnemyIntentType =
  | 'ATTACK'
  | 'HEAVY_ATTACK'
  | 'CORRUPT_SLOT'
  | 'DRAIN_EN'
  | 'CHARGE'
  | 'GLITCH_PULSE';

export interface EnemyIntent {
  type: EnemyIntentType;
  multiplier: number;           // ATTACK:1.0, HEAVY:2.2, DRAIN_EN:0.6, 他:0
  predictedDamage?: number;
  targetSlotIndex?: number;
}

export interface EnemyV2 {
  id: string;
  nameKey: string;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  isBoss?: boolean;
  cannotEscape?: boolean;       // ガベージ領域強制戦闘などボス以外の逃走不可
  patternIndex: number;
  nextIntent: EnemyIntent;
  vulnerableTurns: number;      // >0 で被ダメ1.25倍 & DEF -20%
}

// --- 探索セッション（街へ帰還でリセット） ---
export type EventOptionId = 'RISK' | 'SAFE' | 'SPECIAL';

export type ExplorationEventId =
  | 'BROKEN_DEBUG_TERMINAL'
  | 'STRAY_PRIEST_PHANTOM'
  | 'BLOOD_SCALE'
  | 'EROSION_SPRING'
  | 'CURSE_RESONANCE_MONOLITH'
  | 'UNPROCESSED_GARBAGE'
  | 'CORPSE_POCKET'
  | 'RETURN_SHORTCUT';

export interface ExplorationEventOption {
  id: EventOptionId;
  labelKey: string;
  hintKey: string;              // リスク/リターン数値を明記
  disabledReasonKey?: string;
}

export interface ExplorationEvent {
  id: string;
  titleKey: string;
  descKey: string;
  minDepth: number;
  maxDepth: number;
  options: ExplorationEventOption[];
}

export interface DiveSession {
  startDepth: number;
  steps: number;
  currentDepth: number;         // Math.min(Math.floor(steps / 5), 30)
  abyssalHeat: number;          // 未帰還ブースト値
  cachedMemories: MemoryItemV2[];
  maxCacheSize: number;         // 初期 8
  protectedMemoryIds: string[]; // 全滅保護「楔」枠 (初期上限 1, 最大 2)
  hasFreeReturnTicket: boolean;
  usedReturnSpell: boolean;
  stepsSinceLastEvent: number;
  activeEvent: ExplorationEvent | null;
  pendingDropMemory: MemoryItemV2 | null; // キャッシュ満杯時の入替待ち
  pendingDropQueue?: MemoryItemV2[];      // 複数同時ドロップ溢れ時の待機列
  tempDisableNegatives: boolean;          // 浸食泉イベント用
  tempMaxHpPenaltyRatio: number;          // 浸食泉イベント用
  nextEnemyBuffRatio?: number;            // 死体の懐イベント用（次戦敵ATK/HP +20%）
  maxHeatInDive?: number;                 // 戦績リザルト用：潜行中の最大Heat
}

export interface RunSummaryData {
  outcome: 'BOSS_VICTORY' | 'WIPEOUT';
  reachedDepth: number;
  maxHeat: number;
  playerLevel: number;
  playTimeSeconds: number;
  installedMemories: MemoryItemV2[];
  activeResonances: ResonanceId[];
  erosion: ErosionState;
  bossDropMemory?: MemoryItemV2;
  lostCacheCount?: number;
  keptWedgeCount?: number;
}

// --- プレイヤー・図鑑・設定 ---
export interface PlayerV2 {
  level: number;
  currentEXP: number;
  maxHP: number;
  currentHP: number;
  maxMP: number;
  currentMP: number;
  totalCapacity: number;        // 初期10, 自然+10(Lv20) + 改造+10 = 上限30
  maxSlots: number;             // 初期3, 自然+2(Lv10) + 改造+1 = 上限6
  trainedCapacity?: number;     // 破戒僧の肉体改造による追加許容量 (初期0, 上限10)
  trainedSlots?: number;        // 破戒僧の魂の楔による追加スロット (初期0, 上限1)
  maxInventorySize: number;     // 初期30, 閻魔拡張4段階で上限50
  currentEn: En;
  stashedEn: En;
  installedMemories: MemoryItemV2[];
  inventory: MemoryItemV2[];    // 街の確定倉庫
  buffs: {
    attackExpiresAtStep: number;
    defenseExpiresAtStep: number;
    speedExpiresAtStep: number;
  };
  playTimeSeconds: number;
  maxReachedDepth: number;
  totalDives: number;
}

export interface ArchiveEntry {
  templateId: string;
  firstFoundAt: number;
  foundCount: number;
  seenCursed: boolean;
  seenWithPassive: boolean;
}

export interface MemoryArchive {
  version: number;
  entries: Record<string, ArchiveEntry>;
  unlockedTruthLogIds: string[];
  claimedMilestoneIds: string[];
  bossDefeated?: boolean;
}

export interface ArchiveBonuses {
  extraCacheSlots: number;
  identifyDiscountRate: number;
  sellBonusRate: number;
  curseServiceDiscountRate: number;
  extraProtectedSlots: number;
  trueRouteUnlocked: boolean;
}

export interface BuybackEntry {
  memory: MemoryItemV2;
  sellPrice: En;
  soldAt: number;
}

export type InventoryFilterTab =
  | 'ALL'
  | 'PASSIVE'
  | 'SPELL'
  | 'CURSE'
  | 'UNIDENTIFIED';

export type TownFacilityTab =
  | 'HUB'
  | 'PRIEST'
  | 'ENMA'
  | 'WAREHOUSE'
  | 'INN'
  | 'ARCHIVE'
  | 'SYSTEM';

export interface GameSettings {
  language: 'ja' | 'en';
  bgmEnabled: boolean;
  seEnabled: boolean;
  bgmVolume: number;            // 0.0 ~ 1.0 (デフォルト 0.40)
  seVolume: number;             // 0.0 ~ 1.0 (デフォルト 0.85)
  erosionUiEffects: boolean;
  autoAdvanceSpeedMs: number;   // 150 or 50
  bulkSellExcludePassive: boolean;
  bulkSellMaxRarity: Rarity;
}

export interface SaveSlotPayload {
  version: number;
  savedAt: number;
  player: PlayerV2;
  buybackList: BuybackEntry[];
  settings: GameSettings;
}

// --- 純粋関数エンジン用 補助型 ---
export interface EffectiveStats {
  maxHP: number;
  maxMP: number;
  attack: number;
  defense: number;
  speed: number;
}

export type CombatCommand =
  | { type: 'FIGHT' }
  | { type: 'GUARD' }
  | { type: 'MAGIC'; spellId: string; sourceMemoryId?: string }
  | { type: 'RUN' };

export type CombatStatus = 'ONGOING' | 'VICTORY' | 'DEFEAT' | 'ESCAPED';
