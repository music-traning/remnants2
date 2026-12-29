import { useI18n } from '../contexts/I18nContext';
import type {
  DiveSession,
  EventOptionId,
  ExplorationEvent,
  ExplorationEventId,
  PlayerV2,
} from '../types/gameV2';

interface EventViewProps {
  event: ExplorationEvent;
  player: PlayerV2;
  session: DiveSession;
  onSelectOption: (optionId: EventOptionId) => void;
}

function getDisabledReasonKey(
  eventId: ExplorationEventId,
  optionId: EventOptionId,
  player: PlayerV2,
  session: DiveSession,
): string | null {
  if (eventId === 'STRAY_PRIEST_PHANTOM' && optionId === 'RISK') {
    if (!session.cachedMemories.some((m) => !m.isIdentified)) {
      return 'event.disabled.noUnidentified';
    }
  }
  if (eventId === 'BLOOD_SCALE' && optionId === 'RISK') {
    if (session.cachedMemories.length === 0) {
      return 'event.disabled.noCache';
    }
  }
  if (eventId === 'CURSE_RESONANCE_MONOLITH' && optionId === 'RISK') {
    if (!player.installedMemories.some((m) => m.hasCurse)) {
      return 'event.disabled.noCurseEquipped';
    }
  }
  if (eventId === 'UNPROCESSED_GARBAGE' && optionId === 'SAFE') {
    if (session.cachedMemories.length === 0) {
      return 'event.disabled.noCache';
    }
  }
  return null;
}

export function EventView({
  event,
  player,
  session,
  onSelectOption,
}: EventViewProps) {
  const { t } = useI18n();
  const eventId = event.id as ExplorationEventId;

  const riskDisabledKey = getDisabledReasonKey(eventId, 'RISK', player, session);
  const safeDisabledKey = getDisabledReasonKey(eventId, 'SAFE', player, session);

  return (
    <section
      className="retro-box event-panel-shell"
      style={{ borderColor: '#ffcc44' }}
    >
      <div className="event-body-scroll">
        <div className="retro-box-title">
          <span className="text-warn">
            {t('event.banner', { title: t(event.titleKey) })}
          </span>
          <span className="muted">
            {t('event.depth', { depth: session.currentDepth })}
          </span>
        </div>
        <p className="event-desc">{t(event.descKey)}</p>
      </div>

      <div className="event-options-footer">
        <button
          type="button"
          className="event-option-btn btn-danger"
          disabled={riskDisabledKey !== null}
          onClick={() => onSelectOption('RISK')}
        >
          <span>
            [1] {t(`event.${eventId}.risk.label`)}
            {riskDisabledKey
              ? t('event.disabledPrefix', { reason: t(riskDisabledKey) })
              : ''}
          </span>
          <span className="event-option-hint">
            {t(`event.${eventId}.risk.hint`)}
          </span>
        </button>

        <button
          type="button"
          className="event-option-btn btn-primary"
          disabled={safeDisabledKey !== null}
          onClick={() => onSelectOption('SAFE')}
        >
          <span>
            [2] {t(`event.${eventId}.safe.label`)}
            {safeDisabledKey
              ? t('event.disabledPrefix', { reason: t(safeDisabledKey) })
              : ''}
          </span>
          <span className="event-option-hint">
            {t(`event.${eventId}.safe.hint`)}
          </span>
        </button>

        <div className="shortcut-bar desktop-only" style={{ marginTop: 4 }}>
          {t('event.shortcutHint')}
        </div>
      </div>
    </section>
  );
}
