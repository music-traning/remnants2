import type { ExplorationEvent, ExplorationEventId } from '../types/gameV2';

/**
 * 悪魔的二択イベント8種（設計書 4準拠）
 * UI原則：選択肢に必ずリスク・リターン数値を明記する。
 */
export const EXPLORATION_EVENTS: Record<ExplorationEventId, ExplorationEvent> = {
  BROKEN_DEBUG_TERMINAL: {
    id: 'BROKEN_DEBUG_TERMINAL',
    titleKey: 'event.BROKEN_DEBUG_TERMINAL.title',
    descKey: 'event.BROKEN_DEBUG_TERMINAL.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.BROKEN_DEBUG_TERMINAL.risk.label',
        hintKey: 'event.BROKEN_DEBUG_TERMINAL.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.BROKEN_DEBUG_TERMINAL.safe.label',
        hintKey: 'event.BROKEN_DEBUG_TERMINAL.safe.hint',
      },
    ],
  },
  STRAY_PRIEST_PHANTOM: {
    id: 'STRAY_PRIEST_PHANTOM',
    titleKey: 'event.STRAY_PRIEST_PHANTOM.title',
    descKey: 'event.STRAY_PRIEST_PHANTOM.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.STRAY_PRIEST_PHANTOM.risk.label',
        hintKey: 'event.STRAY_PRIEST_PHANTOM.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.STRAY_PRIEST_PHANTOM.safe.label',
        hintKey: 'event.STRAY_PRIEST_PHANTOM.safe.hint',
      },
    ],
  },
  BLOOD_SCALE: {
    id: 'BLOOD_SCALE',
    titleKey: 'event.BLOOD_SCALE.title',
    descKey: 'event.BLOOD_SCALE.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.BLOOD_SCALE.risk.label',
        hintKey: 'event.BLOOD_SCALE.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.BLOOD_SCALE.safe.label',
        hintKey: 'event.BLOOD_SCALE.safe.hint',
      },
    ],
  },
  EROSION_SPRING: {
    id: 'EROSION_SPRING',
    titleKey: 'event.EROSION_SPRING.title',
    descKey: 'event.EROSION_SPRING.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.EROSION_SPRING.risk.label',
        hintKey: 'event.EROSION_SPRING.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.EROSION_SPRING.safe.label',
        hintKey: 'event.EROSION_SPRING.safe.hint',
      },
    ],
  },
  CURSE_RESONANCE_MONOLITH: {
    id: 'CURSE_RESONANCE_MONOLITH',
    titleKey: 'event.CURSE_RESONANCE_MONOLITH.title',
    descKey: 'event.CURSE_RESONANCE_MONOLITH.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.CURSE_RESONANCE_MONOLITH.risk.label',
        hintKey: 'event.CURSE_RESONANCE_MONOLITH.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.CURSE_RESONANCE_MONOLITH.safe.label',
        hintKey: 'event.CURSE_RESONANCE_MONOLITH.safe.hint',
      },
    ],
  },
  UNPROCESSED_GARBAGE: {
    id: 'UNPROCESSED_GARBAGE',
    titleKey: 'event.UNPROCESSED_GARBAGE.title',
    descKey: 'event.UNPROCESSED_GARBAGE.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.UNPROCESSED_GARBAGE.risk.label',
        hintKey: 'event.UNPROCESSED_GARBAGE.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.UNPROCESSED_GARBAGE.safe.label',
        hintKey: 'event.UNPROCESSED_GARBAGE.safe.hint',
      },
    ],
  },
  CORPSE_POCKET: {
    id: 'CORPSE_POCKET',
    titleKey: 'event.CORPSE_POCKET.title',
    descKey: 'event.CORPSE_POCKET.desc',
    minDepth: 0,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.CORPSE_POCKET.risk.label',
        hintKey: 'event.CORPSE_POCKET.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.CORPSE_POCKET.safe.label',
        hintKey: 'event.CORPSE_POCKET.safe.hint',
      },
    ],
  },
  RETURN_SHORTCUT: {
    id: 'RETURN_SHORTCUT',
    titleKey: 'event.RETURN_SHORTCUT.title',
    descKey: 'event.RETURN_SHORTCUT.desc',
    minDepth: 15,
    maxDepth: 30,
    options: [
      {
        id: 'RISK',
        labelKey: 'event.RETURN_SHORTCUT.risk.label',
        hintKey: 'event.RETURN_SHORTCUT.risk.hint',
      },
      {
        id: 'SAFE',
        labelKey: 'event.RETURN_SHORTCUT.safe.label',
        hintKey: 'event.RETURN_SHORTCUT.safe.hint',
      },
    ],
  },
};

export const EXPLORATION_EVENT_LIST: readonly ExplorationEvent[] =
  Object.values(EXPLORATION_EVENTS);
