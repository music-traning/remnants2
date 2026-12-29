import { useI18n } from '../contexts/I18nContext';

interface ManualModalProps {
  onClose: () => void;
}

const SECTION_KEYS = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;

export function ManualModal({ onClose }: ManualModalProps) {
  const { t } = useI18n();

  return (
    <div className="modal-backdrop">
      <div className="modal-window">
        <div className="retro-box-title">
          <span className="text-accent">{t('manual.title')}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {SECTION_KEYS.map((sec) => (
            <div key={sec} className="memory-card">
              <strong className="text-warn">{t(`manual.${sec}.title`)}</strong>
              <div style={{ fontSize: 13 }}>{t(`manual.${sec}.body`)}</div>
            </div>
          ))}
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn-primary" onClick={onClose}>
            {t('common.close')} [Esc]
          </button>
        </div>
      </div>
    </div>
  );
}
