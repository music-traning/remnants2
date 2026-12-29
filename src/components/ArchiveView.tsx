import { useState } from 'react';
import { useI18n } from '../contexts/I18nContext';
import {
  evaluateArchive,
  flattenMasterEntries,
  type TruthLogId,
} from '../engine/archiveEngine';
import type {
  MemoryArchive,
  MemoryCategory,
  MemoryMasterV2,
} from '../types/gameV2';
import { audioV2 } from '../utils/audioV2';

interface ArchiveViewProps {
  archive: MemoryArchive;
  master: MemoryMasterV2;
}

const TRUTH_LOG_IDS: readonly TruthLogId[] = [
  'LOG_001',
  'LOG_002',
  'LOG_003',
  'LOG_004',
  'LOG_005',
  'LOG_006',
];

const CATEGORIES: readonly ('ALL' | MemoryCategory)[] = [
  'ALL',
  'Physical',
  'Magic',
  'Defense',
  'Healing',
  'Support',
];

export function ArchiveView({ archive, master }: ArchiveViewProps) {
  const { t, getMemoryText } = useI18n();
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | MemoryCategory>(
    'ALL',
  );

  const evaluation = evaluateArchive(archive, master);
  const unlockedLogs = new Set(archive.unlockedTruthLogIds);
  const allTemplates = flattenMasterEntries(master);
  const filteredTemplates =
    selectedCategory === 'ALL'
      ? allTemplates
      : allTemplates.filter((entry) => entry.category === selectedCategory);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <section className="retro-box">
        <div className="retro-box-title">
          <span>{t('archive.title')}</span>
          <span className="row">
            <span className="text-accent">
              {t('archive.progress', {
                found: evaluation.discoveredCount,
                total: evaluation.totalMasterCount,
                meta: evaluation.discoveredMetaCount,
                cursed: evaluation.discoveredCursedCount,
              })}
            </span>
            {evaluation.bonuses.trueRouteUnlocked && (
              <span className="badge badge-resonance">
                {t('archive.trueRouteBadge')}
              </span>
            )}
          </span>
        </div>

        {/* マイルストーン6段階 */}
        <div className="grid-2">
          <div>
            <div style={{ fontWeight: 'bold', marginBottom: 6 }}>
              {t('archive.milestonesTitle')}
            </div>
            <div className="memory-list">
              {evaluation.milestones.map((ms) => (
                <div
                  key={ms.id}
                  className={`memory-card ${ms.achieved ? 'is-protected' : ''}`}
                >
                  <div className="row-between">
                    <strong>{t(ms.titleKey)}</strong>
                    <span>
                      {ms.achieved ? (
                        <span className="badge badge-passive">
                          {t('archive.achieved')}
                        </span>
                      ) : (
                        <span className="muted">
                          {Math.min(ms.current, ms.target)} / {ms.target}
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="text-accent" style={{ fontSize: 12 }}>
                    {t(ms.rewardKey)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 真相ログ6通 */}
          <div>
            <div style={{ fontWeight: 'bold', marginBottom: 6 }}>
              {t('archive.truthLogsTitle')}
            </div>
            <div className="memory-list">
              {TRUTH_LOG_IDS.map((logId) => {
                const isUnlocked =
                  unlockedLogs.has(logId) ||
                  evaluation.unlockedTruthLogIds.includes(logId);
                return (
                  <div
                    key={logId}
                    className={`memory-card ${isUnlocked ? 'is-protected' : ''}`}
                  >
                    <strong>{t(`truthLog.${logId}.title`)}</strong>
                    {isUnlocked ? (
                      <div style={{ fontSize: 12 }}>
                        {t(`truthLog.${logId}.body`)}
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {t('archive.lockedLog')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 全256種カタログ */}
      <section className="retro-box">
        <div className="retro-box-title">
          <span>{t('archive.entriesTitle')}</span>
          <div className="filter-tab-bar" style={{ marginBottom: 0 }}>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`btn-sm ${selectedCategory === cat ? 'btn-active' : ''}`}
                onClick={() => {
                  audioV2.playSe('click');
                  setSelectedCategory(cat);
                }}
              >
                {cat === 'ALL' ? t('archive.filterAll') : t(`category.${cat}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="memory-list" style={{ maxHeight: 360 }}>
          {filteredTemplates.map((tpl) => {
            const entry = archive.entries[tpl.templateId];
            if (!entry) {
              return (
                <div key={tpl.templateId} className="memory-card muted">
                  <div className="row-between">
                    <span>
                      [{tpl.templateId}] {t('archive.undiscovered')}
                    </span>
                    <span>
                      {t(`category.${tpl.category}`)} / {tpl.rarity}
                    </span>
                  </div>
                </div>
              );
            }

            const text = getMemoryText(tpl);
            return (
              <div key={tpl.templateId} className="memory-card">
                <div className="row-between">
                  <span>
                    <span className="muted">[{tpl.templateId}]</span>{' '}
                    <strong>{text.itemName}</strong>{' '}
                    <span className="muted">
                      ({t(`category.${tpl.category}`)} / {tpl.rarity} / {tpl.toneTag})
                    </span>
                  </span>
                  <span>
                    <span className="badge">
                      {t('archive.foundTimes', { count: entry.foundCount })}
                    </span>
                    {entry.seenCursed && (
                      <span className="badge badge-curse">
                        {t('archive.seenCurse')}
                      </span>
                    )}
                    {entry.seenWithPassive && (
                      <span className="badge badge-passive">
                        {t('archive.seenPassive')}
                      </span>
                    )}
                  </span>
                </div>
                <div style={{ fontSize: 12 }}>{text.originText}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {text.priestMemo}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
