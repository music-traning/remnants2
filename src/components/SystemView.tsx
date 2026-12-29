import { useI18n } from '../contexts/I18nContext';
import type { SaveSlotSummary } from '../engine/saveEngine';
import type { GameSettings } from '../types/gameV2';

interface SystemViewProps {
  settings: GameSettings;
  saveSummaries: SaveSlotSummary[];
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onSaveManual: (slot: number) => void;
  onLoadSlot: (slotId: 'AUTOSAVE' | number) => void;
  onDeleteSlot: (slotId: 'AUTOSAVE' | number) => void;
}

export function SystemView({
  settings,
  saveSummaries,
  onUpdateSettings,
  onSaveManual,
  onLoadSlot,
  onDeleteSlot,
}: SystemViewProps) {
  const { t, setLanguage } = useI18n();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 環境設定 */}
      <section className="retro-box">
        <div className="retro-box-title">
          <span>{t('system.settingsTitle')}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row-between">
            <span>{t('system.languageLabel')}</span>
            <div className="row">
              <button
                type="button"
                className={`btn-sm ${settings.language === 'ja' ? 'btn-active' : ''}`}
                onClick={() => setLanguage('ja')}
              >
                日本語 (JP)
              </button>
              <button
                type="button"
                className={`btn-sm ${settings.language === 'en' ? 'btn-active' : ''}`}
                onClick={() => setLanguage('en')}
              >
                English (EN)
              </button>
            </div>
          </div>

          <div className="row-between">
            <span>{t('system.erosionFxLabel')}</span>
            <button
              type="button"
              className={`btn-sm ${settings.erosionUiEffects ? 'btn-primary' : ''}`}
              onClick={() =>
                onUpdateSettings({
                  erosionUiEffects: !settings.erosionUiEffects,
                })
              }
            >
              {settings.erosionUiEffects ? t('system.on') : t('system.off')}
            </button>
          </div>

          <div className="row-between">
            <span>{t('system.autoSpeedLabel')}</span>
            <div className="row">
              <button
                type="button"
                className={`btn-sm ${settings.autoAdvanceSpeedMs === 150 ? 'btn-active' : ''}`}
                onClick={() => onUpdateSettings({ autoAdvanceSpeedMs: 150 })}
              >
                150ms
              </button>
              <button
                type="button"
                className={`btn-sm ${settings.autoAdvanceSpeedMs === 50 ? 'btn-active' : ''}`}
                onClick={() => onUpdateSettings({ autoAdvanceSpeedMs: 50 })}
              >
                50ms
              </button>
            </div>
          </div>

          <div className="row-between">
            <span>{t('system.bgmLabel')}</span>
            <div className="row">
              <button
                type="button"
                className={`btn-sm ${settings.bgmEnabled ? 'btn-primary' : ''}`}
                onClick={() =>
                  onUpdateSettings({ bgmEnabled: !settings.bgmEnabled })
                }
              >
                {settings.bgmEnabled ? t('system.on') : t('system.off')}
              </button>
              <label className="row" style={{ gap: 6, fontSize: 12 }}>
                <span className="muted">
                  {t('system.bgmVolumeLabel', {
                    pct: Math.round((settings.bgmVolume ?? 0.4) * 100),
                  })}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round((settings.bgmVolume ?? 0.4) * 100)}
                  onChange={(e) =>
                    onUpdateSettings({
                      bgmVolume: Number(e.target.value) / 100,
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="row-between">
            <span>{t('system.seLabel')}</span>
            <div className="row">
              <button
                type="button"
                className={`btn-sm ${settings.seEnabled ? 'btn-primary' : ''}`}
                onClick={() =>
                  onUpdateSettings({ seEnabled: !settings.seEnabled })
                }
              >
                {settings.seEnabled ? t('system.on') : t('system.off')}
              </button>
              <label className="row" style={{ gap: 6, fontSize: 12 }}>
                <span className="muted">
                  {t('system.seVolumeLabel', {
                    pct: Math.round((settings.seVolume ?? 0.85) * 100),
                  })}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round((settings.seVolume ?? 0.85) * 100)}
                  onChange={(e) =>
                    onUpdateSettings({
                      seVolume: Number(e.target.value) / 100,
                    })
                  }
                />
              </label>
            </div>
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            {t('system.bgmHint')}
          </div>
        </div>
      </section>

      {/* 二重セーブ管理（AUTOSAVE + 手動5スロット） */}
      <section className="retro-box">
        <div className="retro-box-title">
          <span>{t('system.savesTitle')}</span>
        </div>
        <div className="memory-list">
          {saveSummaries.map((slot) => {
            const isAuto = slot.slotId === 'AUTOSAVE';
            const slotLabel = isAuto
              ? t('system.autosaveLabel')
              : t('system.manualSlotLabel', { slot: slot.slotId });
            const timeText = slot.savedAt
              ? new Date(slot.savedAt).toLocaleString()
              : '';
            return (
              <div
                key={String(slot.slotId)}
                className={`memory-card ${isAuto ? 'is-protected' : ''}`}
              >
                <div className="row-between">
                  <div>
                    <strong>{slotLabel}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {slot.exists
                        ? t('system.slotMeta', {
                            level: slot.level ?? 1,
                            depth: slot.maxReachedDepth ?? 0,
                            en: slot.currentEn ?? 0,
                            stash: slot.stashedEn ?? 0,
                            time: timeText,
                          })
                        : t('system.emptySlot')}
                    </div>
                  </div>
                  <div className="row">
                    {!isAuto && (
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        onClick={() => onSaveManual(slot.slotId as number)}
                      >
                        {t('system.saveBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm btn-warn"
                      disabled={!slot.exists}
                      onClick={() => onLoadSlot(slot.slotId)}
                    >
                      {t('system.loadBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-danger"
                      disabled={!slot.exists}
                      onClick={() => onDeleteSlot(slot.slotId)}
                    >
                      {t('system.deleteBtn')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
