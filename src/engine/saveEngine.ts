import type {
  BuybackEntry,
  GameSettings,
  PlayerV2,
  SaveSlotPayload,
} from '../types/gameV2';

export const AUTOSAVE_STORAGE_KEY = 'remnants2_autosave';
export const MANUAL_SLOT_COUNT = 5;
export const SETTINGS_STORAGE_KEY = 'remnants2_settings';
export const SAVE_VERSION = 1;

export function getManualSlotStorageKey(slotIndex: number): string {
  return `remnants2_save_slot_${slotIndex}`;
}

export function createDefaultSettings(): GameSettings {
  return {
    language: 'ja',
    bgmEnabled: true,
    seEnabled: true,
    bgmVolume: 0.4,
    seVolume: 0.85,
    erosionUiEffects: true,
    autoAdvanceSpeedMs: 150,
    bulkSellExcludePassive: true,
    bulkSellMaxRarity: 'Uncommon',
  };
}

export interface SaveSlotSummary {
  slotId: 'AUTOSAVE' | number;
  exists: boolean;
  savedAt?: number;
  level?: number;
  maxReachedDepth?: number;
  currentEn?: number;
  stashedEn?: number;
  totalDives?: number;
}

function getStorage(
  custom?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined {
  if (custom) return custom;
  return typeof window !== 'undefined' ? window.localStorage : undefined;
}

export function buildSavePayload(
  player: PlayerV2,
  buybackList: BuybackEntry[],
  settings: GameSettings,
  now = Date.now(),
): SaveSlotPayload {
  return {
    version: SAVE_VERSION,
    savedAt: now,
    player,
    buybackList,
    settings,
  };
}

export function writeSaveSlot(
  slotId: 'AUTOSAVE' | number,
  payload: SaveSlotPayload,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): boolean {
  const target = getStorage(storage);
  if (!target) return false;
  const key =
    slotId === 'AUTOSAVE'
      ? AUTOSAVE_STORAGE_KEY
      : getManualSlotStorageKey(slotId);
  try {
    target.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function readSaveSlot(
  slotId: 'AUTOSAVE' | number,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): SaveSlotPayload | null {
  const target = getStorage(storage);
  if (!target) return null;
  const key =
    slotId === 'AUTOSAVE'
      ? AUTOSAVE_STORAGE_KEY
      : getManualSlotStorageKey(slotId);
  try {
    const raw = target.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SaveSlotPayload>;
    if (!parsed || !parsed.player) return null;
    return {
      version: parsed.version ?? SAVE_VERSION,
      savedAt: parsed.savedAt ?? 0,
      player: {
        ...parsed.player,
        trainedCapacity: parsed.player.trainedCapacity ?? 0,
        trainedSlots: parsed.player.trainedSlots ?? 0,
        maxInventorySize: parsed.player.maxInventorySize ?? 30,
      },
      buybackList: Array.isArray(parsed.buybackList) ? parsed.buybackList : [],
      settings: {
        ...createDefaultSettings(),
        ...(parsed.settings ?? {}),
      },
    };
  } catch {
    return null;
  }
}

export function deleteSaveSlot(
  slotId: 'AUTOSAVE' | number,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): void {
  const target = getStorage(storage);
  if (!target) return;
  const key =
    slotId === 'AUTOSAVE'
      ? AUTOSAVE_STORAGE_KEY
      : getManualSlotStorageKey(slotId);
  try {
    target.removeItem(key);
  } catch {
    // ignore
  }
}

export function listSaveSlotSummaries(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): SaveSlotSummary[] {
  const slots: Array<'AUTOSAVE' | number> = ['AUTOSAVE', 1, 2, 3, 4, 5];
  return slots.map((slotId) => {
    const data = readSaveSlot(slotId, storage);
    if (!data) {
      return { slotId, exists: false };
    }
    return {
      slotId,
      exists: true,
      savedAt: data.savedAt,
      level: data.player.level,
      maxReachedDepth: data.player.maxReachedDepth,
      currentEn: data.player.currentEn,
      stashedEn: data.player.stashedEn,
      totalDives: data.player.totalDives,
    };
  });
}

export function loadSettingsFromStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): GameSettings {
  const target = getStorage(storage);
  const defaults = createDefaultSettings();
  if (!target) return defaults;
  try {
    const raw = target.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveSettingsToStorage(
  settings: GameSettings,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): void {
  const target = getStorage(storage);
  if (!target) return;
  try {
    target.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}
