import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CombatView } from './components/CombatView';
import { ExploreView } from './components/ExploreView';
import { ManualModal } from './components/ManualModal';
import { RunSummaryModal } from './components/RunSummaryModal';
import { StatusHeader } from './components/StatusHeader';
import { TownView } from './components/TownView';
import { DICTIONARIES, I18nProvider, type Language } from './contexts/I18nContext';
import memoryMasterV2Json from './data/memoryMasterV2.json';
import {
  evaluateArchive,
  loadArchiveFromStorage,
  recordBossDefeatedInArchive,
  recordIdentifiedMemory,
  saveArchiveToStorage,
} from './engine/archiveEngine';
import {
  calculateEffectiveStats,
  getActiveResonances,
} from './engine/combatCalculatorV2';
import {
  clearTemporaryCombatEffects,
  createCombatState,
  executeCombatTurn,
  type CombatLogEntry,
  type CombatState,
} from './engine/combatEngine';
import {
  calculateErosionState,
  getErosionCssClass,
  resolveLocalizedText,
} from './engine/erosionEngine';
import {
  DEFAULT_MAX_CACHE_SIZE,
  DEFAULT_MAX_PROTECTED_SLOTS,
  MAX_DEPTH,
  addCombatVictoryHeat,
  addMemoryToCache,
  advanceExploreStep,
  castReturnSpell,
  consumeNextEnemyBuffRatio,
  createBossDropMemory,
  createDiveSession,
  generateDroppedMemory,
  getUnidentifiedAuraKey,
  handleWipeout,
  resolveExplorationEvent,
  resolvePendingDrop,
  returnToTown,
  toggleProtectedMemory,
} from './engine/exploreEngine';
import {
  buildSavePayload,
  deleteSaveSlot,
  listSaveSlotSummaries,
  loadSettingsFromStorage,
  readSaveSlot,
  saveSettingsToStorage,
  writeSaveSlot,
  type SaveSlotSummary,
} from './engine/saveEngine';
import {
  applyCombatRewards,
  bulkIdentifyMemories,
  bulkSellMemories,
  buybackMemory,
  createEnemyForDepth,
  createInitialPlayer,
  depositEn,
  equipMemory,
  expandInventory,
  identifyMemory,
  purifyCursedMemory,
  restAtInn,
  sellMemory,
  stripCursedMemory,
  toggleMemoryLock,
  trainCapacity,
  unequipMemory,
  unlockFinalSlot,
  withdrawEn,
  type BulkIdentifyResultItem,
  type BulkSellFilter,
} from './engine/townEngine';
import type {
  BuybackEntry,
  CombatCommand,
  DiveSession,
  EventOptionId,
  GameSettings,
  LocalizedMessage,
  MemoryArchive,
  MemoryMasterV2,
  PlayerV2,
  RunSummaryData,
} from './types/gameV2';
import { audioV2 } from './utils/audioV2';

const memoryMasterV2 = memoryMasterV2Json as MemoryMasterV2;

type Scene = 'TOWN' | 'EXPLORE' | 'COMBAT';

function playCombatTurnSe(newLogs: readonly CombatLogEntry[]): void {
  if (newLogs.length === 0) return;
  const types = new Set(newLogs.map((l) => l.type));

  // エラー系（MP不足・使用不可・逃走失敗）
  if (
    types.has('MAGIC_INSUFFICIENT_MP') ||
    types.has('MAGIC_UNAVAILABLE') ||
    types.has('RUN_FAILED') ||
    types.has('RUN_FAILED_BOSS')
  ) {
    audioV2.playSe('error');
  }

  // グリッチ・記憶汚染・境界エラー系
  const hasGlitchPassive = newLogs.some(
    (l) => l.type === 'PASSIVE_TRIGGER' && l.passiveId === 'GLITCH_DEF_SWAP',
  );
  if (
    hasGlitchPassive ||
    types.has('ENEMY_GLITCH_PULSE_DRAIN') ||
    types.has('ENEMY_GLITCH_PULSE_DEBUFF') ||
    types.has('ENEMY_CORRUPT_SLOT')
  ) {
    audioV2.playSe('glitch');
  }

  // プレイヤー主行動SE
  if (types.has('PLAYER_CRITICAL_ATTACK')) {
    audioV2.playSe('critical');
  } else if (types.has('PLAYER_HEAL')) {
    audioV2.playSe('magicHeal');
  } else if (
    types.has('PLAYER_MAGIC_ATTACK') ||
    types.has('PLAYER_BUFF_ATK') ||
    types.has('PLAYER_BUFF_DEF') ||
    types.has('PLAYER_BUFF_SPD')
  ) {
    audioV2.playSe('magic');
  } else if (types.has('GUARD') || types.has('GUARD_REFLECT')) {
    audioV2.playSe('guard');
  } else if (types.has('PLAYER_ATTACK') || types.has('RES_ECHO_FOLLOWUP')) {
    audioV2.playSe('attack');
  }

  // 回避・被弾SE
  if (types.has('PLAYER_EVADED')) {
    audioV2.playSe('evade');
  } else if (
    types.has('ENEMY_ATTACK') ||
    types.has('ENEMY_HEAVY_ATTACK') ||
    types.has('ENEMY_DRAIN_EN')
  ) {
    audioV2.playSe('hit');
  }

  // パッシブ／共鳴発火アクセント（DynamicsCompressor保護下で同時再生可）
  if (
    types.has('PASSIVE_TRIGGER') ||
    types.has('CURSE_TO_ATK') ||
    types.has('CURSE_REFLECT') ||
    types.has('RES_KARMA_REFLECT') ||
    types.has('REMNANT_OVERDRIVE_REFLECT') ||
    types.has('RES_ECHO_FREE_CAST') ||
    types.has('RES_FORTRESS_GUARD') ||
    types.has('GUARD_RECOVERY') ||
    types.has('EVADE_CRIT_STACK') ||
    types.has('EVADE_AUTO_CAST_SPELL') ||
    types.has('EVADE_AUTO_CAST_COUNTER') ||
    types.has('CRIT_DEF_BREAK') ||
    types.has('CRIT_LIFESTEAL') ||
    types.has('HIT_MP_DRAIN')
  ) {
    audioV2.playSe('passive');
  }
}

export function App() {
  const [scene, setScene] = useState<Scene>('TOWN');
  const [settings, setSettings] = useState<GameSettings>(() =>
    loadSettingsFromStorage(),
  );
  const [archive, setArchive] = useState<MemoryArchive>(() =>
    loadArchiveFromStorage(),
  );
  const [player, setPlayer] = useState<PlayerV2>(() => createInitialPlayer());
  const [buybackList, setBuybackList] = useState<BuybackEntry[]>([]);
  const [session, setSession] = useState<DiveSession>(() => createDiveSession(0));
  const [combat, setCombat] = useState<CombatState | null>(null);
  const [showMagicMenu, setShowMagicMenu] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [runSummary, setRunSummary] = useState<RunSummaryData | null>(null);
  const [isAutoAdvancing, setIsAutoAdvancing] = useState(false);
  const [townNotice, setTownNotice] = useState<LocalizedMessage | null>({
    key: 'town.welcome',
  });
  const [exploreLogs, setExploreLogs] = useState<LocalizedMessage[]>([]);
  const [bulkIdentifySummary, setBulkIdentifySummary] = useState<{
    items: BulkIdentifyResultItem[];
    totalCost: number;
  } | null>(null);
  const [saveSummaries, setSaveSummaries] = useState<SaveSlotSummary[]>(() =>
    listSaveSlotSummaries(),
  );

  // プレイ時間トラッキング（毎秒再レンダーせず、セーブ・リザルト時に反映）
  const playTimeRef = useRef<number>(player.playTimeSeconds);
  useEffect(() => {
    const id = window.setInterval(() => {
      playTimeRef.current += 1;
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Audio設定・BGMトラック同期（4曲構成のみ）
  useEffect(() => {
    audioV2.setSettings(
      settings.bgmEnabled,
      settings.seEnabled,
      settings.bgmVolume,
      settings.seVolume,
    );
  }, [
    settings.bgmEnabled,
    settings.seEnabled,
    settings.bgmVolume,
    settings.seVolume,
  ]);

  useEffect(() => {
    audioV2.syncBgmForScene(scene, Boolean(combat?.enemy.isBoss));
  }, [combat?.enemy.isBoss, scene]);

  useEffect(() => {
    const unlock = () => audioV2.unlockAudio();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const archiveEval = useMemo(
    () => evaluateArchive(archive, memoryMasterV2),
    [archive],
  );
  const archiveBonuses = archiveEval.bonuses;
  const maxCacheSize = DEFAULT_MAX_CACHE_SIZE + archiveBonuses.extraCacheSlots;
  const maxProtectedSlots =
    DEFAULT_MAX_PROTECTED_SLOTS + archiveBonuses.extraProtectedSlots;

  const erosion = useMemo(
    () => calculateErosionState(player.installedMemories, combat?.turn ?? 0),
    [player.installedMemories, combat?.turn],
  );
  const erosionClass = getErosionCssClass(erosion, settings.erosionUiEffects);

  const refreshSaveSummaries = useCallback(() => {
    setSaveSummaries(listSaveSlotSummaries());
  }, []);

  const withLatestPlayTime = useCallback(
    (p: PlayerV2): PlayerV2 => ({
      ...p,
      playTimeSeconds: playTimeRef.current,
    }),
    [],
  );

  const performAutosave = useCallback(
    (
      nextPlayer: PlayerV2,
      nextBuyback: BuybackEntry[] = buybackList,
      nextSettings: GameSettings = settings,
    ) => {
      writeSaveSlot(
        'AUTOSAVE',
        buildSavePayload(withLatestPlayTime(nextPlayer), nextBuyback, nextSettings),
      );
      refreshSaveSummaries();
    },
    [buybackList, refreshSaveSummaries, settings, withLatestPlayTime],
  );

  const persistArchive = useCallback((nextArchive: MemoryArchive) => {
    setArchive(nextArchive);
    saveArchiveToStorage(nextArchive);
  }, []);

  const updateSettings = useCallback((patch: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettingsToStorage(next);
      return next;
    });
  }, []);

  const handleChangeLanguage = useCallback(
    (lang: Language) => {
      updateSettings({ language: lang });
    },
    [updateSettings],
  );

  const tRaw = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      resolveLocalizedText(DICTIONARIES[settings.language], key, params, erosion),
    [erosion, settings.language],
  );

  const appendExploreLog = useCallback((entry: LocalizedMessage) => {
    setExploreLogs((prev) => [...prev, entry].slice(-80));
  }, []);

  // --- 街アクション ---
  const handleStartDive = (startDepth: number) => {
    audioV2.playSe('click');
    const cleanPlayer = clearTemporaryCombatEffects(withLatestPlayTime(player));
    setPlayer(cleanPlayer);
    setSession(createDiveSession(startDepth, maxCacheSize));
    setCombat(null);
    setShowMagicMenu(false);
    setIsAutoAdvancing(false);
    setExploreLogs([
      { key: 'exploreLog.diveStart', params: { depth: startDepth } },
    ]);
    setScene('EXPLORE');
  };

  const applyTownResult = useCallback(
    (
      res: { ok: boolean; player: PlayerV2; message: LocalizedMessage },
      nextBuyback?: BuybackEntry[],
    ) => {
      const updated = withLatestPlayTime(res.player);
      setPlayer(updated);
      setTownNotice(res.message);
      if (nextBuyback !== undefined) {
        setBuybackList(nextBuyback);
      }
      if (res.ok) {
        performAutosave(updated, nextBuyback ?? buybackList);
      }
    },
    [buybackList, performAutosave, withLatestPlayTime],
  );

  const handleRestAtInn = () => {
    const res = restAtInn(player);
    audioV2.playSe(res.ok ? 'inn' : 'error');
    applyTownResult(res);
  };
  const handleDepositEn = (amount: number) => {
    const res = depositEn(player, amount);
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res);
  };
  const handleWithdrawEn = (amount: number) => {
    const res = withdrawEn(player, amount);
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res);
  };
  const handleEquip = (memoryId: string) => {
    const res = equipMemory(player, memoryId, settings.language);
    audioV2.playSe(res.ok ? 'equip' : 'error');
    applyTownResult(res);
  };
  const handleUnequip = (memoryId: string) => {
    const res = unequipMemory(player, memoryId, settings.language);
    audioV2.playSe(res.ok ? 'unequip' : 'error');
    applyTownResult(res);
  };
  const handleToggleLock = (memoryId: string) => {
    const res = toggleMemoryLock(player, memoryId, settings.language);
    audioV2.playSe(res.ok ? 'click' : 'error');
    applyTownResult(res);
  };

  const handleIdentify = (memoryId: string) => {
    const res = identifyMemory(player, memoryId, {
      discountRate: archiveBonuses.identifyDiscountRate,
      language: settings.language,
    });
    if (res.ok && res.affectedMemory) {
      audioV2.playSe(res.affectedMemory.hasCurse ? 'curse' : 'identify');
      const rec = recordIdentifiedMemory(
        archive,
        res.affectedMemory,
        memoryMasterV2,
      );
      persistArchive(rec.archive);
    } else {
      audioV2.playSe('error');
    }
    applyTownResult(res);
  };

  const handleBulkIdentify = () => {
    const res = bulkIdentifyMemories(player, archive, memoryMasterV2, {
      discountRate: archiveBonuses.identifyDiscountRate,
    });
    setBulkIdentifySummary({ items: res.items, totalCost: res.totalCost });
    if (res.ok) {
      audioV2.playSe('identify');
      if (res.items.some((item) => item.hasCurse)) {
        audioV2.playSe('curse');
      }
      persistArchive(res.archive);
    } else {
      audioV2.playSe('error');
    }
    applyTownResult(res);
  };

  const handleStripCurse = (memoryId: string) => {
    const res = stripCursedMemory(player, memoryId, {
      discountRate: archiveBonuses.curseServiceDiscountRate,
      language: settings.language,
    });
    audioV2.playSe(res.ok ? 'unequip' : 'error');
    applyTownResult(res);
  };

  const handlePurifyCurse = (memoryId: string) => {
    const res = purifyCursedMemory(player, memoryId, {
      discountRate: archiveBonuses.curseServiceDiscountRate,
      language: settings.language,
    });
    audioV2.playSe(res.ok ? 'purify' : 'error');
    applyTownResult(res);
  };

  const handleSell = (memoryId: string) => {
    const res = sellMemory(player, memoryId, {
      sellBonusRate: archiveBonuses.sellBonusRate,
      buybackList,
      language: settings.language,
    });
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res, res.buybackList);
  };

  const handleBulkSell = (filter: BulkSellFilter) => {
    const res = bulkSellMemories(player, archive, filter, {
      sellBonusRate: archiveBonuses.sellBonusRate,
      buybackList,
    });
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res, res.buybackList);
  };

  const handleBuyback = (memoryId: string) => {
    const res = buybackMemory(player, buybackList, memoryId, settings.language);
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res, res.buybackList);
  };

  const handleExpandInventory = () => {
    const res = expandInventory(player);
    audioV2.playSe(res.ok ? 'coin' : 'error');
    applyTownResult(res);
  };

  const handleTrainCapacity = () => {
    const res = trainCapacity(player);
    audioV2.playSe(res.ok ? 'equip' : 'error');
    applyTownResult(res);
  };

  const handleUnlockFinalSlot = () => {
    const res = unlockFinalSlot(player);
    audioV2.playSe(res.ok ? 'equip' : 'error');
    applyTownResult(res);
  };

  // --- 手動セーブ / ロード / 削除 ---
  const handleSaveManual = (slot: number) => {
    audioV2.playSe('save');
    writeSaveSlot(
      slot,
      buildSavePayload(withLatestPlayTime(player), buybackList, settings),
    );
    refreshSaveSummaries();
    setTownNotice({ key: 'system.savedNotice', params: { slot } });
  };

  const handleLoadSlot = (slotId: 'AUTOSAVE' | number) => {
    const loaded = readSaveSlot(slotId);
    if (!loaded) {
      audioV2.playSe('error');
      return;
    }
    audioV2.playSe('save');
    playTimeRef.current = loaded.player.playTimeSeconds ?? 0;
    setPlayer(clearTemporaryCombatEffects(loaded.player));
    setBuybackList(loaded.buybackList);
    setSettings(loaded.settings);
    saveSettingsToStorage(loaded.settings);
    setSession(createDiveSession(0, maxCacheSize));
    setCombat(null);
    setScene('TOWN');
    setTownNotice({
      key: 'system.loadedNotice',
      params: { slot: String(slotId) },
    });
  };

  const handleDeleteSlot = (slotId: 'AUTOSAVE' | number) => {
    audioV2.playSe('cancel');
    deleteSaveSlot(slotId);
    refreshSaveSummaries();
    setTownNotice({
      key: 'system.deletedNotice',
      params: { slot: String(slotId) },
    });
  };

  // --- 戦闘開始ヘルパー ---
  const startEncounter = useCallback(
    (
      curPlayer: PlayerV2,
      curSession: DiveSession,
      encounterDepth: number,
      isBoss: boolean,
      cannotEscape: boolean,
    ) => {
      const { session: nextSession, buffRatio } =
        consumeNextEnemyBuffRatio(curSession);
      const eff = calculateEffectiveStats(curPlayer, {
        currentStep: nextSession.steps,
        tempDisableNegatives: nextSession.tempDisableNegatives,
        tempMaxHpPenaltyRatio: nextSession.tempMaxHpPenaltyRatio,
      });
      const enemy = createEnemyForDepth(
        encounterDepth,
        eff.defense,
        Math.random,
        isBoss,
        { cannotEscape, buffRatio },
      );

      appendExploreLog({
        key: 'exploreLog.encounter',
        params: {
          depth: encounterDepth,
          prefix: isBoss
            ? tRaw('combat.bossPrefix')
            : cannotEscape
              ? tRaw('combat.forcedPrefix')
              : '',
          enemy: tRaw(enemy.nameKey),
          buff: buffRatio > 0 ? tRaw('exploreLog.enemyBuffTag') : '',
        },
      });

      audioV2.playSe(isBoss ? 'bossWarn' : 'encounter');

      setSession(nextSession);
      setIsAutoAdvancing(false);
      setShowMagicMenu(false);
      setCombat(
        createCombatState(
          curPlayer,
          enemy,
          encounterDepth,
          nextSession.steps,
          undefined,
          {
            tempDisableNegatives: nextSession.tempDisableNegatives,
            tempMaxHpPenaltyRatio: nextSession.tempMaxHpPenaltyRatio,
          },
        ),
      );
      setScene('COMBAT');
    },
    [appendExploreLog, tRaw],
  );

  // --- 探索アクション ---
  const handleAdvanceStep = useCallback(() => {
    if (session.activeEvent || session.pendingDropMemory) {
      setIsAutoAdvancing(false);
      return;
    }

    const hasInstalledCurse = player.installedMemories.some((m) => m.hasCurse);
    const stepRes = advanceExploreStep(session, Math.random, {
      hasInstalledCurse,
    });
    setSession(stepRes.session);

    if (stepRes.outcome === 'QUIET') {
      audioV2.playSe('step');
      appendExploreLog({
        key: 'exploreLog.quiet',
        params: {
          depth: stepRes.session.currentDepth,
          steps: stepRes.session.steps,
        },
      });
      if (stepRes.session.currentDepth >= MAX_DEPTH) {
        setIsAutoAdvancing(false);
      }
      return;
    }

    if (stepRes.outcome === 'EVENT' && stepRes.event) {
      setIsAutoAdvancing(false);
      audioV2.playSe('event');
      appendExploreLog({
        key: 'exploreLog.eventFound',
        params: {
          depth: stepRes.session.currentDepth,
          title: tRaw(stepRes.event.titleKey),
        },
      });
      return;
    }

    const isBoss = stepRes.outcome === 'BOSS_ENCOUNTER';
    startEncounter(
      player,
      stepRes.session,
      stepRes.session.currentDepth,
      isBoss,
      isBoss,
    );
  }, [appendExploreLog, player, session, startEncounter, tRaw]);

  const handleSelectEventOption = useCallback(
    (optionId: EventOptionId) => {
      if (!session.activeEvent) return;
      const res = resolveExplorationEvent(
        player,
        session,
        optionId,
        memoryMasterV2,
        Math.random,
      );
      if (!res.ok) {
        audioV2.playSe('error');
        appendExploreLog(res.message);
        return;
      }

      if (res.message.key === 'eventRes.priestRiskCursed') {
        audioV2.playSe('curse');
      } else if (res.message.key === 'eventRes.priestRiskClean') {
        audioV2.playSe('identify');
      } else if (
        res.message.key === 'eventRes.corpseSafe' ||
        res.message.key === 'eventRes.debugSafe'
      ) {
        audioV2.playSe('coin');
      } else if (!res.returnedToTown && !res.forcedCombat) {
        audioV2.playSe('click');
      }

      setPlayer(res.player);
      setSession(res.session);
      appendExploreLog(res.message);

      if (res.returnedToTown) {
        audioV2.playSe('return');
        setIsAutoAdvancing(false);
        setCombat(null);
        setScene('TOWN');
        setTownNotice(res.message);
        performAutosave(res.player);
        return;
      }

      if (res.forcedCombat) {
        audioV2.playSe('glitch');
        startEncounter(
          res.player,
          res.session,
          res.forcedCombat.depth,
          false,
          res.forcedCombat.cannotEscape,
        );
      }
    },
    [appendExploreLog, performAutosave, player, session, startEncounter],
  );

  const handleToggleProtect = (memoryId: string) => {
    const res = toggleProtectedMemory(session, memoryId, maxProtectedSlots);
    setSession(res.session);
    if (!res.changed && res.reason === 'MAX_PROTECTED_REACHED') {
      audioV2.playSe('error');
      appendExploreLog({
        key: 'exploreLog.wedgeMax',
        params: { max: maxProtectedSlots },
      });
    } else if (res.changed) {
      audioV2.playSe(res.isProtected ? 'equip' : 'unequip');
    }
  };

  const handleReplacePending = (replaceMemoryId: string) => {
    audioV2.playSe('equip');
    setSession((prev) =>
      resolvePendingDrop(prev, { type: 'REPLACE', replaceMemoryId }),
    );
    appendExploreLog({ key: 'exploreLog.cacheReplaced' });
  };

  const handleDiscardPending = useCallback(() => {
    audioV2.playSe('cancel');
    setSession((prev) => resolvePendingDrop(prev, { type: 'DISCARD_NEW' }));
    appendExploreLog({ key: 'exploreLog.cacheDiscarded' });
  }, [appendExploreLog]);

  const finishReturnToTown = useCallback(
    (res: ReturnType<typeof returnToTown>, usedReturnSpellPrefix = false) => {
      audioV2.playSe(res.outcome === 'NORMAL_RETURN' ? 'return' : 'karma');
      const updatedPlayer = withLatestPlayTime(res.player);
      setPlayer(updatedPlayer);
      setSession(res.session);
      setCombat(null);
      setShowMagicMenu(false);
      setIsAutoAdvancing(false);
      setScene('TOWN');
      performAutosave(updatedPlayer);

      const prefix = usedReturnSpellPrefix
        ? tRaw('townMsg.returnSpellPrefix')
        : '';

      if (res.outcome === 'NORMAL_RETURN') {
        setTownNotice({
          key: 'townMsg.normalReturn',
          params: {
            prefix,
            paid: res.paidEn,
            count: res.returnedMemories.length,
          },
        });
      } else {
        setTownNotice({
          key: 'townMsg.karmaDebt',
          params: {
            prefix,
            paid: res.paidEn,
            confiscated: res.confiscatedMemories.length,
            returned: res.returnedMemories.length,
            hpPenalty:
              res.maxHpPenalty > 0
                ? tRaw('townMsg.karmaHpPenalty', { penalty: res.maxHpPenalty })
                : '',
          },
        });
      }
    },
    [performAutosave, tRaw, withLatestPlayTime],
  );

  const handleReturnToTown = () => {
    finishReturnToTown(returnToTown(player, session), false);
  };

  const handleCastReturnSpell = useCallback(
    (targetPlayer: PlayerV2 = player) => {
      const castRes = castReturnSpell(targetPlayer, session);
      if (!castRes.ok || !castRes.returnResult) {
        audioV2.playSe('error');
        const key =
          castRes.reason === 'ALREADY_USED'
            ? 'exploreLog.returnSpell.alreadyUsed'
            : castRes.reason === 'INSUFFICIENT_MP'
              ? 'exploreLog.returnSpell.insufficientMp'
              : 'exploreLog.returnSpell.noSpell';
        appendExploreLog({ key });
        return;
      }
      finishReturnToTown(castRes.returnResult, true);
    },
    [appendExploreLog, finishReturnToTown, player, session],
  );

  // --- 戦闘アクション ---
  const handleCombatCommand = useCallback(
    (command: CombatCommand) => {
      if (!combat) return;

      const prevLogCount = combat.logs.length;
      const nextCombat = executeCombatTurn(combat, command, Math.random);
      const newLogs = nextCombat.logs.slice(prevLogCount);
      playCombatTurnSe(newLogs);

      if (nextCombat.status === 'ONGOING') {
        setCombat(nextCombat);
        setPlayer(nextCombat.player);
        return;
      }

      if (nextCombat.returnSpellRequested) {
        handleCastReturnSpell(nextCombat.player);
        return;
      }

      if (nextCombat.status === 'VICTORY') {
        audioV2.playSe('victory');
        const heatedSession = addCombatVictoryHeat(session);
        const reward = applyCombatRewards(
          nextCombat.player,
          nextCombat.enemy,
          nextCombat.depth,
          heatedSession.abyssalHeat,
        );

        let rewardPlayer = withLatestPlayTime(reward.player);
        let cacheRes = { session: heatedSession, status: 'ADDED' as 'ADDED' | 'CACHE_FULL' };

        if (nextCombat.enemy.isBoss) {
          const bossDrop = createBossDropMemory();
          rewardPlayer = {
            ...rewardPlayer,
            inventory: [...rewardPlayer.inventory, bossDrop],
            maxReachedDepth: Math.max(rewardPlayer.maxReachedDepth, 30),
          };
          const nextArch = recordBossDefeatedInArchive(archive, memoryMasterV2);
          persistArchive(nextArch);
          appendExploreLog({ key: 'exploreLog.bossDefeated' });

          setRunSummary({
            outcome: 'BOSS_VICTORY',
            reachedDepth: 30,
            maxHeat: Math.max(
              heatedSession.maxHeatInDive ?? 0,
              heatedSession.abyssalHeat,
            ),
            playerLevel: rewardPlayer.level,
            playTimeSeconds: playTimeRef.current,
            installedMemories: rewardPlayer.installedMemories,
            activeResonances: getActiveResonances(
              rewardPlayer.installedMemories,
              0,
            ),
            erosion: calculateErosionState(rewardPlayer.installedMemories, 0),
            bossDropMemory: bossDrop,
          });
        } else {
          const dropped = generateDroppedMemory(
            memoryMasterV2,
            nextCombat.depth,
            Math.random,
            { abyssalHeat: heatedSession.abyssalHeat },
          );
          cacheRes = addMemoryToCache(heatedSession, dropped);
          appendExploreLog({
            key:
              cacheRes.status === 'ADDED'
                ? 'exploreLog.dropAdded'
                : 'exploreLog.dropFull',
            params: {
              aura: tRaw(getUnidentifiedAuraKey(dropped.rarity)),
              cost: dropped.cost,
            },
          });
        }

        setPlayer(rewardPlayer);
        setSession(cacheRes.session);
        setCombat(null);
        setShowMagicMenu(false);
        setScene('EXPLORE');
        performAutosave(rewardPlayer);

        appendExploreLog({
          key: 'exploreLog.victory',
          params: {
            exp: reward.gainedExp,
            en: reward.gainedEn,
            heat: cacheRes.session.abyssalHeat,
            mult: reward.heatMultiplier.toFixed(2),
            levelUp: reward.leveledUp
              ? tRaw('exploreLog.levelUpTag', { level: rewardPlayer.level })
              : '',
          },
        });
        return;
      }

      if (nextCombat.status === 'ESCAPED') {
        audioV2.playSe('run');
        const updatedPlayer = withLatestPlayTime(nextCombat.player);
        setPlayer(updatedPlayer);
        setCombat(null);
        setShowMagicMenu(false);
        setScene('EXPLORE');
        performAutosave(updatedPlayer);
        appendExploreLog({ key: 'exploreLog.escaped' });
        return;
      }

      // DEFEAT -> 全滅（Wipeout）＋戦績リザルトカード表示
      audioV2.playSe('wipeout');
      const wipe = handleWipeout(nextCombat.player, session);
      const updatedPlayer = withLatestPlayTime(wipe.player);
      setPlayer(updatedPlayer);
      setSession(wipe.session);
      setCombat(null);
      setShowMagicMenu(false);
      setIsAutoAdvancing(false);
      setScene('TOWN');
      performAutosave(updatedPlayer);

      setRunSummary({
        outcome: 'WIPEOUT',
        reachedDepth: session.currentDepth,
        maxHeat: Math.max(session.maxHeatInDive ?? 0, session.abyssalHeat),
        playerLevel: updatedPlayer.level,
        playTimeSeconds: playTimeRef.current,
        installedMemories: updatedPlayer.installedMemories,
        activeResonances: getActiveResonances(updatedPlayer.installedMemories, 0),
        erosion: calculateErosionState(updatedPlayer.installedMemories, 0),
        keptWedgeCount: wipe.returnedMemories.length,
        lostCacheCount: wipe.lostMemories.length,
      });

      setTownNotice({
        key: 'townMsg.wipeout',
        params: {
          kept: wipe.returnedMemories.length,
          lost: wipe.lostMemories.length,
          lostEn: wipe.lostEn,
          stashed: updatedPlayer.stashedEn,
        },
      });
    },
    [
      appendExploreLog,
      archive,
      combat,
      handleCastReturnSpell,
      performAutosave,
      persistArchive,
      session,
      tRaw,
      withLatestPlayTime,
    ],
  );

  // --- オート進行 ---
  useEffect(() => {
    if (!isAutoAdvancing) return;
    if (
      scene !== 'EXPLORE' ||
      session.activeEvent !== null ||
      session.pendingDropMemory !== null ||
      session.currentDepth >= MAX_DEPTH ||
      showManual ||
      runSummary !== null
    ) {
      setIsAutoAdvancing(false);
      return;
    }

    const timer = window.setTimeout(() => {
      handleAdvanceStep();
    }, settings.autoAdvanceSpeedMs);

    return () => window.clearTimeout(timer);
  }, [
    handleAdvanceStep,
    isAutoAdvancing,
    runSummary,
    scene,
    session.activeEvent,
    session.currentDepth,
    session.pendingDropMemory,
    settings.autoAdvanceSpeedMs,
    showManual,
  ]);

  // --- キーボードショートカット ---
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (showManual) {
          audioV2.playSe('cancel');
          setShowManual(false);
          return;
        }
        if (runSummary) {
          audioV2.playSe('cancel');
          setRunSummary(null);
          return;
        }
        if (bulkIdentifySummary) {
          audioV2.playSe('cancel');
          setBulkIdentifySummary(null);
          return;
        }
        if (isAutoAdvancing) {
          audioV2.playSe('cancel');
          setIsAutoAdvancing(false);
          return;
        }
        if (scene === 'COMBAT' && showMagicMenu) {
          audioV2.playSe('cancel');
          setShowMagicMenu(false);
          return;
        }
        if (scene === 'EXPLORE' && session.pendingDropMemory) {
          handleDiscardPending();
          return;
        }
        return;
      }

      if (showManual || runSummary || bulkIdentifySummary) return;

      if (scene === 'EXPLORE') {
        if (session.activeEvent) {
          if (e.key === '1') {
            e.preventDefault();
            handleSelectEventOption('RISK');
          } else if (e.key === '2') {
            e.preventDefault();
            handleSelectEventOption('SAFE');
          }
          return;
        }
        if (
          !session.pendingDropMemory &&
          !isAutoAdvancing &&
          (e.key === ' ' || e.key === 'Enter')
        ) {
          e.preventDefault();
          handleAdvanceStep();
        }
        return;
      }

      if (scene === 'COMBAT' && combat) {
        if (e.key === ' ' || e.key === 'Enter') {
          if (!showMagicMenu) {
            e.preventDefault();
            handleCombatCommand({ type: 'FIGHT' });
          }
        } else if (e.key === '1') {
          e.preventDefault();
          handleCombatCommand({ type: 'FIGHT' });
        } else if (e.key === '2') {
          e.preventDefault();
          handleCombatCommand({ type: 'GUARD' });
        } else if (e.key === '3') {
          e.preventDefault();
          setShowMagicMenu((prev) => !prev);
        } else if (e.key === '4') {
          if (!combat.enemy.isBoss && !combat.enemy.cannotEscape) {
            e.preventDefault();
            handleCombatCommand({ type: 'RUN' });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    bulkIdentifySummary,
    combat,
    handleAdvanceStep,
    handleCombatCommand,
    handleDiscardPending,
    handleSelectEventOption,
    isAutoAdvancing,
    runSummary,
    scene,
    session.activeEvent,
    session.pendingDropMemory,
    showMagicMenu,
    showManual,
  ]);

  return (
    <I18nProvider
      language={settings.language}
      onChangeLanguage={handleChangeLanguage}
      erosion={erosion}
    >
      <main
        className={`app-shell ${erosionClass} ${
          scene !== 'TOWN' ? 'mobile-viewport-lock' : ''
        }`}
      >
        <StatusHeader
          player={player}
          settings={settings}
          scene={scene}
          currentDepth={session.currentDepth}
          currentTurn={combat?.turn ?? 0}
          currentStep={session.steps}
          glitchDebuffActive={(combat?.glitchDebuffTurns ?? 0) > 0}
          curseBonusAttack={combat?.curseAtkBonus ?? 0}
          tempDisableNegatives={session.tempDisableNegatives}
          tempMaxHpPenaltyRatio={session.tempMaxHpPenaltyRatio}
          onToggleBgm={() =>
            updateSettings({ bgmEnabled: !settings.bgmEnabled })
          }
          onToggleSe={() => updateSettings({ seEnabled: !settings.seEnabled })}
          onOpenManual={() => setShowManual(true)}
        />

        {scene === 'TOWN' && (
          <TownView
            player={player}
            archive={archive}
            archiveBonuses={archiveBonuses}
            master={memoryMasterV2}
            buybackList={buybackList}
            settings={settings}
            saveSummaries={saveSummaries}
            notice={townNotice}
            bulkIdentifySummary={bulkIdentifySummary}
            onCloseBulkIdentifySummary={() => {
              audioV2.playSe('cancel');
              setBulkIdentifySummary(null);
            }}
            onStartDive={handleStartDive}
            onRestAtInn={handleRestAtInn}
            onDepositEn={handleDepositEn}
            onWithdrawEn={handleWithdrawEn}
            onIdentify={handleIdentify}
            onBulkIdentify={handleBulkIdentify}
            onStripCurse={handleStripCurse}
            onPurifyCurse={handlePurifyCurse}
            onEquip={handleEquip}
            onUnequip={handleUnequip}
            onToggleLock={handleToggleLock}
            onSell={handleSell}
            onBulkSell={handleBulkSell}
            onBuyback={handleBuyback}
            onExpandInventory={handleExpandInventory}
            onTrainCapacity={handleTrainCapacity}
            onUnlockFinalSlot={handleUnlockFinalSlot}
            onUpdateSettings={updateSettings}
            onSaveManual={handleSaveManual}
            onLoadSlot={handleLoadSlot}
            onDeleteSlot={handleDeleteSlot}
          />
        )}

        {scene === 'EXPLORE' && (
          <ExploreView
            player={player}
            session={session}
            maxProtectedSlots={maxProtectedSlots}
            autoAdvanceSpeedMs={settings.autoAdvanceSpeedMs}
            erosionUiEffects={settings.erosionUiEffects}
            logs={exploreLogs}
            isAutoAdvancing={isAutoAdvancing}
            onAdvanceStep={handleAdvanceStep}
            onToggleAutoAdvance={() => setIsAutoAdvancing((prev) => !prev)}
            onReturnToTown={handleReturnToTown}
            onCastReturnSpell={() => handleCastReturnSpell(player)}
            onSelectEventOption={handleSelectEventOption}
            onToggleProtect={handleToggleProtect}
            onReplacePending={handleReplacePending}
            onDiscardPending={handleDiscardPending}
          />
        )}

        {scene === 'COMBAT' && combat && (
          <CombatView
            combat={combat}
            usedReturnSpell={session.usedReturnSpell}
            showMagicMenu={showMagicMenu}
            onToggleMagicMenu={(open) =>
              setShowMagicMenu((prev) => (open === undefined ? !prev : open))
            }
            onCommand={handleCombatCommand}
          />
        )}

        {showManual && (
          <ManualModal
            onClose={() => {
              audioV2.playSe('cancel');
              setShowManual(false);
            }}
          />
        )}
        {runSummary && (
          <RunSummaryModal
            summary={runSummary}
            onClose={() => {
              audioV2.playSe('cancel');
              setRunSummary(null);
            }}
          />
        )}
      </main>
    </I18nProvider>
  );
}

export default App;
