import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../contexts/I18nContext';
import { RETURN_SPELL_MP_COST } from '../engine/combatCalculatorV2';
import {
  calculateReturnCost,
  getHeatRewardMultiplier,
  getUnidentifiedAuraKey,
} from '../engine/exploreEngine';
import type {
  DiveSession,
  EventOptionId,
  LocalizedMessage,
  MemoryItemV2,
  PlayerV2,
} from '../types/gameV2';
import { audioV2 } from '../utils/audioV2';
import { EventView } from './EventView';
import { WireframeDungeon } from './WireframeDungeon';

interface ExploreViewProps {
  player: PlayerV2;
  session: DiveSession;
  maxProtectedSlots: number;
  autoAdvanceSpeedMs: number;
  erosionUiEffects: boolean;
  logs: LocalizedMessage[];
  isAutoAdvancing: boolean;
  onAdvanceStep: () => void;
  onToggleAutoAdvance: () => void;
  onReturnToTown: () => void;
  onCastReturnSpell: () => void;
  onSelectEventOption: (optionId: EventOptionId) => void;
  onToggleProtect: (memoryId: string) => void;
  onReplacePending: (replaceMemoryId: string) => void;
  onDiscardPending: () => void;
}

export function ExploreView({
  player,
  session,
  maxProtectedSlots,
  autoAdvanceSpeedMs,
  erosionUiEffects,
  logs,
  isAutoAdvancing,
  onAdvanceStep,
  onToggleAutoAdvance,
  onReturnToTown,
  onCastReturnSpell,
  onSelectEventOption,
  onToggleProtect,
  onReplacePending,
  onDiscardPending,
}: ExploreViewProps) {
  const { t, tMsg, getMemoryText, erosion } = useI18n();
  const [cacheModalOpen, setCacheModalOpen] = useState(false);
  const desktopLogRef = useRef<HTMLDivElement | null>(null);
  const mobileLogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (desktopLogRef.current) {
      desktopLogRef.current.scrollTop = desktopLogRef.current.scrollHeight;
    }
    if (mobileLogRef.current) {
      mobileLogRef.current.scrollTop = mobileLogRef.current.scrollHeight;
    }
  }, [logs.length]);

  const formatCachedMemoryLabel = (m: MemoryItemV2): string => {
    if (m.isIdentified) {
      const name = getMemoryText(m.flavorText).itemName;
      return `[${t('common.identified')}] ${name} (${t('common.cost', { cost: m.cost })}${
        m.hasCurse ? ` / ${t('warehouse.filter.CURSE')}` : ''
      })`;
    }
    const aura = t(getUnidentifiedAuraKey(m.rarity));
    return `[${t('common.unidentified')}] ${aura} (${t('common.cost', { cost: m.cost })})`;
  };

  const returnCost = calculateReturnCost(
    session.currentDepth,
    session.abyssalHeat,
    session.hasFreeReturnTicket,
  );
  const heatRewardMult = getHeatRewardMultiplier(session.abyssalHeat);
  const canAffordReturn = player.currentEn >= returnCost;
  const protectedSet = new Set(session.protectedMemoryIds);
  const hasPending = session.pendingDropMemory !== null;
  const hasEvent = session.activeEvent !== null;
  const blocked = hasPending || hasEvent;

  const hasReturnSpell = player.installedMemories.some(
    (m) => m.attachedSpell?.type === 'Return',
  );
  const returnSpellCost = session.hasFreeReturnTicket
    ? 0
    : Math.floor(calculateReturnCost(session.currentDepth, 0, false) * 0.5);
  const canCastReturn =
    hasReturnSpell &&
    !session.usedReturnSpell &&
    player.currentMP >= RETURN_SPELL_MP_COST &&
    !blocked;

  const pendingQueueCount = session.pendingDropQueue?.length ?? 0;

  const renderCacheList = () =>
    session.cachedMemories.length === 0 ? (
      <div className="muted">{t('explore.cacheEmpty')}</div>
    ) : (
      <div className="memory-list">
        {session.cachedMemories.map((m) => {
          const isProtected = protectedSet.has(m.id);
          const maxReached =
            !isProtected &&
            session.protectedMemoryIds.length >= maxProtectedSlots;
          return (
            <div
              key={m.id}
              className={`memory-card ${isProtected ? 'is-protected' : ''}`}
            >
              <div className="row-between">
                <span>
                  {isProtected && (
                    <span className="badge badge-spell">
                      {t('explore.wedgeActive')}
                    </span>
                  )}
                  {formatCachedMemoryLabel(m)}
                </span>
                <button
                  type="button"
                  className={`btn-sm ${isProtected ? 'btn-primary' : ''}`}
                  disabled={maxReached || isAutoAdvancing}
                  onClick={() => onToggleProtect(m.id)}
                >
                  {isProtected
                    ? t('explore.wedgeRemove')
                    : t('explore.wedgeSet')}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );

  return (
    <div className="scene-viewport-body explore-layout">
      {/* 1. ワイヤーフレームSVG（モバイルでは高さ84pxに圧縮） */}
      <WireframeDungeon
        depth={session.currentDepth}
        steps={session.steps}
        abyssalHeat={session.abyssalHeat}
        erosion={erosion}
        erosionUiEffects={erosionUiEffects}
        hasEvent={hasEvent}
      />

      {/* 2a. PC版: フル探索コントロールパネル */}
      <section className="retro-box desktop-only">
        <div className="retro-box-title">
          <span>
            {t('explore.title', {
              depth: session.currentDepth,
              steps: session.steps,
            })}
          </span>
          <span className="row">
            <span
              className={session.abyssalHeat >= 100 ? 'text-danger' : 'text-warn'}
            >
              {t('explore.heat', {
                heat: session.abyssalHeat,
                mult: heatRewardMult.toFixed(2),
              })}
            </span>
            <span className={canAffordReturn ? 'text-good' : 'text-danger'}>
              {t('explore.returnCost', { cost: returnCost })}
              {session.hasFreeReturnTicket ? t('explore.freeTicketTag') : ''}
            </span>
          </span>
        </div>

        {(session.tempDisableNegatives || (session.nextEnemyBuffRatio ?? 0) > 0) && (
          <div className="row" style={{ marginBottom: 8 }}>
            {session.tempDisableNegatives && (
              <span className="badge badge-passive">
                {t('explore.springBadge', {
                  pct: Math.round(session.tempMaxHpPenaltyRatio * 100),
                })}
              </span>
            )}
            {(session.nextEnemyBuffRatio ?? 0) > 0 && (
              <span className="badge badge-curse">
                {t('explore.enemyBuffBadge', {
                  pct: Math.round((session.nextEnemyBuffRatio ?? 0) * 100),
                })}
              </span>
            )}
          </div>
        )}

        <div className="row-between">
          <div className="row">
            <button
              type="button"
              className="btn-primary"
              disabled={blocked || isAutoAdvancing}
              onClick={onAdvanceStep}
            >
              {t('explore.stepBtn')}
            </button>
            <button
              type="button"
              className={isAutoAdvancing ? 'btn-danger' : 'btn-warn'}
              disabled={blocked}
              onClick={onToggleAutoAdvance}
            >
              {isAutoAdvancing
                ? t('explore.autoStopBtn')
                : t('explore.autoBtn', { ms: autoAdvanceSpeedMs })}
            </button>
            <button
              type="button"
              className={canAffordReturn ? 'btn-warn' : 'btn-danger'}
              disabled={blocked || isAutoAdvancing}
              onClick={onReturnToTown}
            >
              {canAffordReturn
                ? t('explore.returnBtn', { cost: returnCost })
                : t('explore.returnDebtBtn')}
            </button>
            {hasReturnSpell && (
              <button
                type="button"
                className="btn-primary"
                disabled={!canCastReturn || isAutoAdvancing}
                onClick={onCastReturnSpell}
              >
                {session.usedReturnSpell
                  ? t('explore.returnSpellUsed')
                  : t('explore.returnSpellBtn', {
                      mp: RETURN_SPELL_MP_COST,
                      cost: returnSpellCost,
                    })}
              </button>
            )}
          </div>
          {!canAffordReturn && (
            <div className="text-danger" style={{ fontSize: 12 }}>
              {t('explore.debtWarning', {
                count: Math.ceil(session.currentDepth / 2),
              })}
            </div>
          )}
        </div>
        <div className="shortcut-bar" style={{ marginTop: 6 }}>
          {t('explore.shortcutHint')}
        </div>
      </section>

      {/* 2b. モバイル版: 1行キャッシュ＆Heat情報バー */}
      <section className="retro-box mobile-only mobile-compact-bar">
        <div className="mobile-compact-left">
          <span
            className={session.abyssalHeat >= 100 ? 'text-danger' : 'text-warn'}
            style={{ fontSize: 11 }}
          >
            H:{session.abyssalHeat}(x{heatRewardMult.toFixed(1)})
          </span>
          <span
            className={canAffordReturn ? 'text-good' : 'text-danger'}
            style={{ fontSize: 11 }}
          >
            {returnCost}En
          </span>
          {session.tempDisableNegatives && (
            <span className="badge badge-passive">{t('explore.springShort')}</span>
          )}
          {(session.nextEnemyBuffRatio ?? 0) > 0 && (
            <span className="badge badge-curse">+20%</span>
          )}
        </div>
        <button
          type="button"
          className="btn-sm mobile-bar-btn"
          onClick={() => {
            audioV2.playSe('click');
            setCacheModalOpen(true);
          }}
        >
          {t('explore.mobileCacheBtn', {
            count: session.cachedMemories.length,
            max: session.maxCacheSize,
            wedge: session.protectedMemoryIds.length,
            wedgeMax: maxProtectedSlots,
          })}
        </button>
      </section>

      {/* 3a. PC版: イベント＋2カラム（キャッシュ＆ログ） */}
      <div className="desktop-only" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {session.activeEvent && (
          <EventView
            event={session.activeEvent}
            player={player}
            session={session}
            onSelectOption={onSelectEventOption}
          />
        )}

        <div className="grid-2">
          <section className="retro-box">
            <div className="retro-box-title">
              <span>
                {t('explore.cacheTitle', {
                  count: session.cachedMemories.length,
                  max: session.maxCacheSize,
                })}
              </span>
              <span className="text-accent">
                {t('explore.wedgeTitle', {
                  count: session.protectedMemoryIds.length,
                  max: maxProtectedSlots,
                })}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
              {t('explore.cacheHint')}
            </div>
            {renderCacheList()}
          </section>

          <section className="retro-box">
            <div className="retro-box-title">
              <span>{t('explore.logTitle')}</span>
            </div>
            <div className="log-box" ref={desktopLogRef}>
              {logs.length === 0 ? (
                <div className="muted">{t('explore.logEmpty')}</div>
              ) : (
                logs.map((entry, i) => <div key={i}>{tMsg(entry)}</div>)
              )}
            </div>
          </section>
        </div>
      </div>

      {/* 3b. モバイル版: 中央可変ログ＋最下部固定アクション／イベント選択肢 */}
      <div className="mobile-only mobile-explore-main">
        {session.activeEvent ? (
          <EventView
            event={session.activeEvent}
            player={player}
            session={session}
            onSelectOption={onSelectEventOption}
          />
        ) : (
          <>
            <section className="retro-box explore-log-panel">
              <div className="log-box flex-log-box" ref={mobileLogRef}>
                {logs.length === 0 ? (
                  <div className="muted">{t('explore.logEmpty')}</div>
                ) : (
                  logs.map((entry, i) => <div key={i}>{tMsg(entry)}</div>)
                )}
              </div>
            </section>

            <section className="retro-box explore-command-panel">
              <div className="explore-mobile-grid">
                <button
                  type="button"
                  className="btn-primary cmd-btn"
                  disabled={blocked || isAutoAdvancing}
                  onClick={onAdvanceStep}
                >
                  {t('explore.stepBtnShort')}
                </button>
                <button
                  type="button"
                  className={`${isAutoAdvancing ? 'btn-danger' : 'btn-warn'} cmd-btn`}
                  disabled={blocked}
                  onClick={onToggleAutoAdvance}
                >
                  {isAutoAdvancing
                    ? t('explore.autoStopBtnShort')
                    : t('explore.autoBtnShort')}
                </button>
                <button
                  type="button"
                  className={`${canAffordReturn ? 'btn-warn' : 'btn-danger'} cmd-btn ${
                    hasReturnSpell ? '' : 'span-2'
                  }`}
                  disabled={blocked || isAutoAdvancing}
                  onClick={onReturnToTown}
                >
                  {canAffordReturn
                    ? t('explore.returnBtnShort', { cost: returnCost })
                    : t('explore.returnDebtBtnShort')}
                </button>
                {hasReturnSpell && (
                  <button
                    type="button"
                    className="btn-primary cmd-btn"
                    disabled={!canCastReturn || isAutoAdvancing}
                    onClick={onCastReturnSpell}
                  >
                    {session.usedReturnSpell
                      ? t('explore.returnSpellUsed')
                      : t('explore.returnSpellBtnShort', {
                          cost: returnSpellCost,
                        })}
                  </button>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {/* モバイル版: キャッシュ・楔管理モーダル */}
      {cacheModalOpen && (
        <div className="modal-backdrop mobile-only">
          <div className="modal-window">
            <div className="retro-box-title">
              <span>{t('explore.mobileCacheTitle')}</span>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('cancel');
                  setCacheModalOpen(false);
                }}
              >
                {t('common.close')}
              </button>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {t('explore.cacheHint')}
            </div>
            {renderCacheList()}
          </div>
        </div>
      )}

      {/* キャッシュ満杯時 入替モーダル */}
      {session.pendingDropMemory && (
        <div className="modal-backdrop">
          <div className="modal-window">
            <div className="retro-box-title">
              <span className="text-warn">
                {t('explore.pendingTitle')}
                {pendingQueueCount > 0
                  ? t('explore.pendingQueue', { count: pendingQueueCount })
                  : ''}
              </span>
              <span>
                ({session.cachedMemories.length}/{session.maxCacheSize})
              </span>
            </div>
            <div>
              {t('explore.pendingFound')}
              <strong className="text-accent">
                {formatCachedMemoryLabel(session.pendingDropMemory)}
              </strong>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {t('explore.pendingHint')}
            </div>
            <div className="memory-list">
              {session.cachedMemories.map((m) => {
                const isProtected = protectedSet.has(m.id);
                return (
                  <div
                    key={m.id}
                    className={`memory-card ${isProtected ? 'is-protected' : ''}`}
                  >
                    <div className="row-between">
                      <span>
                        {isProtected && (
                          <span className="badge badge-spell">
                            {t('explore.wedgeActive')}
                          </span>
                        )}
                        {formatCachedMemoryLabel(m)}
                      </span>
                      <button
                        type="button"
                        className="btn-sm btn-warn"
                        onClick={() => onReplacePending(m.id)}
                      >
                        {t('explore.pendingReplace')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-danger"
                onClick={onDiscardPending}
              >
                {t('explore.pendingDiscard')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
