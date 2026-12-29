import { useI18n } from '../contexts/I18nContext';
import type { RunSummaryData } from '../types/gameV2';

interface RunSummaryModalProps {
  summary: RunSummaryData;
  onClose: () => void;
}

function formatPlayTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function RunSummaryModal({ summary, onClose }: RunSummaryModalProps) {
  const { t, getMemoryText } = useI18n();
  const isVictory = summary.outcome === 'BOSS_VICTORY';

  const erosionText =
    summary.erosion.type === 'NONE'
      ? t('header.erosion.none')
      : t(`header.erosion.${summary.erosion.type.toLowerCase()}`, {
          level: summary.erosion.level,
        });

  return (
    <div className="modal-backdrop">
      <div
        className={`modal-window summary-card ${
          isVictory ? 'summary-victory' : 'summary-wipeout'
        }`}
      >
        <div className="retro-box-title">
          <span className={isVictory ? 'text-good' : 'text-danger'}>
            {isVictory ? t('summary.titleBoss') : t('summary.titleWipeout')}
          </span>
          <span className="muted">{t('app.title')}</span>
        </div>

        <div className="status-grid-fixed">
          <div className="stat-cell">
            <span className="stat-label">{t('summary.reachedDepth')}</span>
            <span className="stat-value">
              {summary.reachedDepth} / 30
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('summary.maxHeat')}</span>
            <span className="stat-value text-warn">{summary.maxHeat}</span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('summary.level')}</span>
            <span className="stat-value">Lv.{summary.playerLevel}</span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('summary.playTime')}</span>
            <span className="stat-value">
              {formatPlayTime(summary.playTimeSeconds)}
            </span>
          </div>
          <div className="stat-cell" style={{ gridColumn: 'span 2' }}>
            <span className="stat-label">{t('summary.erosion')}</span>
            <span className="stat-value text-accent">{erosionText}</span>
          </div>
        </div>

        {!isVictory &&
          summary.keptWedgeCount !== undefined &&
          summary.lostCacheCount !== undefined && (
            <div className="text-warn" style={{ fontSize: 12 }}>
              {t('summary.wipeoutCache', {
                kept: summary.keptWedgeCount,
                lost: summary.lostCacheCount,
              })}
            </div>
          )}

        {summary.bossDropMemory && (
          <div className="memory-card is-protected">
            <div className="text-good" style={{ fontWeight: 'bold' }}>
              {t('summary.bossDrop')}:{' '}
              {getMemoryText(summary.bossDropMemory.flavorText).itemName}
            </div>
            <div style={{ fontSize: 12 }}>
              <span className="badge badge-passive">
                {t('passive.REMNANT_OVERDRIVE.name')}
              </span>
              {t('passive.REMNANT_OVERDRIVE.desc')}
            </div>
          </div>
        )}

        <div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
            {t('summary.resonances')}:
          </div>
          <div className="row">
            {summary.activeResonances.length === 0 ? (
              <span className="muted">{t('common.none')}</span>
            ) : (
              summary.activeResonances.map((resId) => (
                <span key={resId} className="badge badge-resonance">
                  【{t(`resonance.${resId}.name`)}】
                </span>
              ))
            )}
          </div>
        </div>

        <div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
            {t('summary.equipped')} ({summary.installedMemories.length}):
          </div>
          {summary.installedMemories.length === 0 ? (
            <div className="muted">{t('common.none')}</div>
          ) : (
            <div className="memory-list" style={{ maxHeight: 160 }}>
              {summary.installedMemories.map((m) => (
                <div key={m.id} className="memory-card" style={{ padding: 6 }}>
                  <div className="row-between">
                    <strong>{getMemoryText(m.flavorText).itemName}</strong>
                    <span>
                      {m.hasCurse && (
                        <span className="badge badge-curse">
                          {t('common.curseShort', { damage: m.curseDamagePerTurn })}
                        </span>
                      )}
                      {m.passive && (
                        <span className="badge badge-passive">
                          {t(`passive.${m.passive.id}.name`)}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="row-between">
          <span className="muted" style={{ fontSize: 11 }}>
            {t('summary.shareHint')}
          </span>
          <button type="button" className="btn-primary" onClick={onClose}>
            {t('common.close')} [Esc]
          </button>
        </div>
      </div>
    </div>
  );
}
