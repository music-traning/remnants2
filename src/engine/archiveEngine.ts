import type {
  ArchiveBonuses,
  ArchiveEntry,
  MemoryArchive,
  MemoryItemV2,
  MemoryMasterEntryV2,
  MemoryMasterV2,
} from '../types/gameV2';

export const ARCHIVE_STORAGE_KEY = 'remnants2_archive';
export const ARCHIVE_VERSION = 1;

export type MilestoneId =
  | 'MS_15_FOUND'
  | 'MS_40_FOUND'
  | 'MS_10_META'
  | 'MS_10_CURSED'
  | 'MS_100_FOUND'
  | 'MS_180_BOSS';

export type TruthLogId =
  | 'LOG_001'
  | 'LOG_002'
  | 'LOG_003'
  | 'LOG_004'
  | 'LOG_005'
  | 'LOG_006';

export interface MilestoneStatus {
  id: MilestoneId;
  truthLogId: TruthLogId;
  titleKey: string;
  rewardKey: string;
  current: number;
  target: number;
  achieved: boolean;
}

export interface ArchiveEvaluation {
  discoveredCount: number;
  totalMasterCount: number;
  discoveredMetaCount: number;
  discoveredCursedCount: number;
  milestones: MilestoneStatus[];
  unlockedTruthLogIds: TruthLogId[];
  bonuses: ArchiveBonuses;
}

export function createEmptyArchive(): MemoryArchive {
  return {
    version: ARCHIVE_VERSION,
    entries: {},
    unlockedTruthLogIds: [],
    claimedMilestoneIds: [],
    bossDefeated: false,
  };
}

export function flattenMasterEntries(
  master: MemoryMasterV2,
): Array<MemoryMasterEntryV2 & { category: keyof MemoryMasterV2 }> {
  const out: Array<MemoryMasterEntryV2 & { category: keyof MemoryMasterV2 }> = [];
  for (const [category, list] of Object.entries(master) as Array<
    [keyof MemoryMasterV2, MemoryMasterEntryV2[]]
  >) {
    for (const entry of list) {
      out.push({ ...entry, category });
    }
  }
  return out;
}

/**
 * 記憶の書庫のマイルストーン・隠しログ・運用ボーナスを算出する純粋関数。
 * - 15種: キャッシュ上限 +1 (LOG_001)
 * - 40種: 鑑定費 -15% (LOG_002)
 * - Meta10種: 売却額 +10% (LOG_003)
 * - 呪い10種: 剥離・浄化費 -20% (LOG_004)
 * - 100種: 保護枠（楔） +1 (LOG_005)
 * - 180種＋ボス撃破: 裏ルートフラグ解放 (LOG_006)
 */
export function evaluateArchive(
  archive: MemoryArchive,
  master: MemoryMasterV2,
): ArchiveEvaluation {
  const allEntries = flattenMasterEntries(master);
  const templateToneMap = new Map<string, string>();
  for (const entry of allEntries) {
    templateToneMap.set(entry.templateId, entry.toneTag);
  }

  const discoveredList = Object.values(archive.entries);
  const discoveredCount = discoveredList.length;

  let discoveredMetaCount = 0;
  let discoveredCursedCount = 0;

  for (const entry of discoveredList) {
    if (templateToneMap.get(entry.templateId) === 'Meta') {
      discoveredMetaCount += 1;
    }
    if (entry.seenCursed) {
      discoveredCursedCount += 1;
    }
  }

  const bossDefeated = Boolean(archive.bossDefeated);

  const milestones: MilestoneStatus[] = [
    {
      id: 'MS_15_FOUND',
      truthLogId: 'LOG_001',
      titleKey: 'archive.milestone.MS_15_FOUND.title',
      rewardKey: 'archive.milestone.MS_15_FOUND.reward',
      current: discoveredCount,
      target: 15,
      achieved: discoveredCount >= 15,
    },
    {
      id: 'MS_40_FOUND',
      truthLogId: 'LOG_002',
      titleKey: 'archive.milestone.MS_40_FOUND.title',
      rewardKey: 'archive.milestone.MS_40_FOUND.reward',
      current: discoveredCount,
      target: 40,
      achieved: discoveredCount >= 40,
    },
    {
      id: 'MS_10_META',
      truthLogId: 'LOG_003',
      titleKey: 'archive.milestone.MS_10_META.title',
      rewardKey: 'archive.milestone.MS_10_META.reward',
      current: discoveredMetaCount,
      target: 10,
      achieved: discoveredMetaCount >= 10,
    },
    {
      id: 'MS_10_CURSED',
      truthLogId: 'LOG_004',
      titleKey: 'archive.milestone.MS_10_CURSED.title',
      rewardKey: 'archive.milestone.MS_10_CURSED.reward',
      current: discoveredCursedCount,
      target: 10,
      achieved: discoveredCursedCount >= 10,
    },
    {
      id: 'MS_100_FOUND',
      truthLogId: 'LOG_005',
      titleKey: 'archive.milestone.MS_100_FOUND.title',
      rewardKey: 'archive.milestone.MS_100_FOUND.reward',
      current: discoveredCount,
      target: 100,
      achieved: discoveredCount >= 100,
    },
    {
      id: 'MS_180_BOSS',
      truthLogId: 'LOG_006',
      titleKey: 'archive.milestone.MS_180_BOSS.title',
      rewardKey: 'archive.milestone.MS_180_BOSS.reward',
      current: discoveredCount,
      target: 180,
      achieved: discoveredCount >= 180 && bossDefeated,
    },
  ];

  const achievedSet = new Set(
    milestones.filter((m) => m.achieved).map((m) => m.id),
  );
  const unlockedTruthLogIds = milestones
    .filter((m) => m.achieved)
    .map((m) => m.truthLogId);

  const bonuses: ArchiveBonuses = {
    extraCacheSlots: achievedSet.has('MS_15_FOUND') ? 1 : 0,
    identifyDiscountRate: achievedSet.has('MS_40_FOUND') ? 0.15 : 0,
    sellBonusRate: achievedSet.has('MS_10_META') ? 0.1 : 0,
    curseServiceDiscountRate: achievedSet.has('MS_10_CURSED') ? 0.2 : 0,
    extraProtectedSlots: achievedSet.has('MS_100_FOUND') ? 1 : 0,
    trueRouteUnlocked: achievedSet.has('MS_180_BOSS'),
  };

  return {
    discoveredCount,
    totalMasterCount: allEntries.length,
    discoveredMetaCount,
    discoveredCursedCount,
    milestones,
    unlockedTruthLogIds,
    bonuses,
  };
}

export interface RecordArchiveResult {
  archive: MemoryArchive;
  isNew: boolean;
}

/**
 * 鑑定完了時に templateId 単位で記憶の書庫へ永続記録し、マイルストーンと真相ログを同期する。
 */
export function recordIdentifiedMemory(
  archive: MemoryArchive,
  memory: MemoryItemV2,
  master: MemoryMasterV2,
  now = Date.now(),
): RecordArchiveResult {
  const existing = archive.entries[memory.templateId];
  const isNew = existing === undefined;

  const updatedEntry: ArchiveEntry = existing
    ? {
        ...existing,
        foundCount: existing.foundCount + 1,
        seenCursed: existing.seenCursed || memory.hasCurse,
        seenWithPassive: existing.seenWithPassive || Boolean(memory.passive),
      }
    : {
        templateId: memory.templateId,
        firstFoundAt: now,
        foundCount: 1,
        seenCursed: memory.hasCurse,
        seenWithPassive: Boolean(memory.passive),
      };

  const nextEntries: Record<string, ArchiveEntry> = {
    ...archive.entries,
    [memory.templateId]: updatedEntry,
  };

  const draft: MemoryArchive = {
    ...archive,
    entries: nextEntries,
  };

  const evalRes = evaluateArchive(draft, master);
  const unlockedTruthLogIds = Array.from(
    new Set([...archive.unlockedTruthLogIds, ...evalRes.unlockedTruthLogIds]),
  );
  const claimedMilestoneIds = Array.from(
    new Set([
      ...archive.claimedMilestoneIds,
      ...evalRes.milestones.filter((m) => m.achieved).map((m) => m.id),
    ]),
  );

  return {
    archive: {
      ...draft,
      unlockedTruthLogIds,
      claimedMilestoneIds,
    },
    isNew,
  };
}

/**
 * 深度30ボス撃破フラグを記憶の書庫へ記録する。
 */
export function recordBossDefeatedInArchive(
  archive: MemoryArchive,
  master: MemoryMasterV2,
): MemoryArchive {
  const draft: MemoryArchive = {
    ...archive,
    bossDefeated: true,
  };
  const evalRes = evaluateArchive(draft, master);
  return {
    ...draft,
    unlockedTruthLogIds: Array.from(
      new Set([...archive.unlockedTruthLogIds, ...evalRes.unlockedTruthLogIds]),
    ),
    claimedMilestoneIds: Array.from(
      new Set([
        ...archive.claimedMilestoneIds,
        ...evalRes.milestones.filter((m) => m.achieved).map((m) => m.id),
      ]),
    ),
  };
}

export function loadArchiveFromStorage(
  storage?: Pick<Storage, 'getItem'>,
): MemoryArchive {
  const target =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!target) return createEmptyArchive();
  try {
    const raw = target.getItem(ARCHIVE_STORAGE_KEY);
    if (!raw) return createEmptyArchive();
    const parsed = JSON.parse(raw) as Partial<MemoryArchive>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) {
      return createEmptyArchive();
    }
    return {
      version: parsed.version ?? ARCHIVE_VERSION,
      entries: parsed.entries,
      unlockedTruthLogIds: Array.isArray(parsed.unlockedTruthLogIds)
        ? parsed.unlockedTruthLogIds
        : [],
      claimedMilestoneIds: Array.isArray(parsed.claimedMilestoneIds)
        ? parsed.claimedMilestoneIds
        : [],
      bossDefeated: Boolean(parsed.bossDefeated),
    };
  } catch {
    return createEmptyArchive();
  }
}

export function saveArchiveToStorage(
  archive: MemoryArchive,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const target =
    storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!target) return;
  try {
    target.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(archive));
  } catch {
    // ストレージ容量超過時は安全に無視
  }
}
