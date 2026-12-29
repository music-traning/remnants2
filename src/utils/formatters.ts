import type { CombatLogEntry } from '../engine/combatEngine';
import type { EnemyIntent, StatModifiers } from '../types/gameV2';

type TranslateFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export function formatIntentText(intent: EnemyIntent, t: TranslateFn): string {
  return t(`intent.${intent.type}`, {
    damage: intent.predictedDamage ?? '?',
  });
}

export function formatStatModifiersText(
  mods: StatModifiers,
  t: TranslateFn,
): string {
  const parts: string[] = [];
  if (mods.maxHP) parts.push(`HP${mods.maxHP > 0 ? '+' : ''}${mods.maxHP}`);
  if (mods.maxMP) parts.push(`MP${mods.maxMP > 0 ? '+' : ''}${mods.maxMP}`);
  if (mods.attack) parts.push(`ATK${mods.attack > 0 ? '+' : ''}${mods.attack}`);
  if (mods.defense)
    parts.push(`DEF${mods.defense > 0 ? '+' : ''}${mods.defense}`);
  if (mods.speed) parts.push(`SPD${mods.speed > 0 ? '+' : ''}${mods.speed}`);
  return parts.length > 0 ? parts.join(' / ') : t('common.noMods');
}

export function formatCombatLogText(
  entry: CombatLogEntry,
  t: TranslateFn,
): string {
  if (entry.type === 'RES_FORTRESS_GUARD') {
    const key =
      entry.detail && entry.detail !== 'no_seal'
        ? 'combatLog.RES_FORTRESS_GUARD_UNSEAL'
        : 'combatLog.RES_FORTRESS_GUARD';
    return t(key, { turn: entry.turn, value: entry.value ?? 0 });
  }

  if (entry.type === 'PASSIVE_TRIGGER') {
    const passiveName = entry.passiveId
      ? t(`passive.${entry.passiveId}.name`)
      : '';
    return t('combatLog.PASSIVE_TRIGGER', {
      turn: entry.turn,
      passive: passiveName,
    });
  }

  const key = `combatLog.${entry.type}`;
  return t(key, {
    turn: entry.turn,
    value: entry.value ?? 0,
    detail: entry.detail ?? '',
  });
}
