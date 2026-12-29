import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../contexts/I18nContext';
import {
  calculateEffectiveSpellMpCost,
  getActivePassives,
  getActiveResonances,
  getUnsealedMemories,
  isMemorySealed,
} from '../engine/combatCalculatorV2';
import type { CombatLogEntry, CombatState } from '../engine/combatEngine';
import type { CombatCommand } from '../types/gameV2';
import { audioV2 } from '../utils/audioV2';
import { formatCombatLogText, formatIntentText } from '../utils/formatters';

interface CombatViewProps {
  combat: CombatState;
  usedReturnSpell: boolean;
  showMagicMenu: boolean;
  onToggleMagicMenu: (open?: boolean) => void;
  onCommand: (command: CombatCommand) => void;
}

const HIGHLIGHT_LOG_TYPES = new Set([
  'PASSIVE_TRIGGER',
  'CURSE_TO_ATK',
  'CURSE_REFLECT',
  'RES_KARMA_REFLECT',
  'REMNANT_OVERDRIVE_REFLECT',
  'RES_ECHO_FREE_CAST',
  'RES_ECHO_FOLLOWUP',
  'RES_FORTRESS_GUARD',
  'EVADE_AUTO_CAST_SPELL',
  'EVADE_AUTO_CAST_COUNTER',
  'EVADE_CRIT_STACK',
  'GUARD_REFLECT',
  'GUARD_RECOVERY',
  'CRIT_DEF_BREAK',
  'CRIT_LIFESTEAL',
  'HIT_MP_DRAIN',
  'PLAYER_CRITICAL_ATTACK',
]);

function detectShakeLevel(
  logs: readonly CombatLogEntry[],
  lastTurn: number,
  playerMaxHp: number,
): 'NONE' | 'LIGHT' | 'HEAVY' {
  const recent = logs.filter((l) => l.turn === lastTurn);
  if (recent.length === 0) return 'NONE';

  for (const entry of recent) {
    if (entry.type === 'ENEMY_HEAVY_ATTACK') return 'HEAVY';
    if (
      (entry.type === 'ENEMY_ATTACK' || entry.type === 'ENEMY_DRAIN_EN') &&
      (entry.value ?? 0) >= Math.max(25, Math.floor(playerMaxHp * 0.25))
    ) {
      return 'HEAVY';
    }
  }

  for (const entry of recent) {
    if (
      entry.type === 'ENEMY_ATTACK' ||
      entry.type === 'ENEMY_DRAIN_EN' ||
      entry.type === 'PLAYER_CRITICAL_ATTACK' ||
      entry.type === 'ENEMY_GLITCH_PULSE_DRAIN'
    ) {
      return 'LIGHT';
    }
  }
  return 'NONE';
}

export function CombatView({
  combat,
  usedReturnSpell,
  showMagicMenu,
  onToggleMagicMenu,
  onCommand,
}: CombatViewProps) {
  const { t, getMemoryText } = useI18n();
  const [equipModalOpen, setEquipModalOpen] = useState(false);
  const logBoxRef = useRef<HTMLDivElement | null>(null);

  const { enemy, player, turn } = combat;
  const enemyName = t(enemy.nameKey);
  const hpPercent = Math.max(
    0,
    Math.min(100, Math.round((enemy.hp / Math.max(1, enemy.maxHp)) * 100)),
  );
  const isDangerIntent =
    enemy.nextIntent.type === 'HEAVY_ATTACK' ||
    enemy.nextIntent.type === 'CHARGE';
  const cannotRun = Boolean(enemy.isBoss || enemy.cannotEscape);

  const activePassives = getActivePassives(player.installedMemories, turn);
  const activeResonances = getActiveResonances(player.installedMemories, turn);
  const spellMemories = getUnsealedMemories(player.installedMemories, turn).filter(
    (m) => m.attachedSpell !== undefined,
  );
  const hasAnySealed = player.installedMemories.some((m) =>
    isMemorySealed(m, turn),
  );

  // 最新ログへ常に自動スクロール
  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [combat.logs.length]);

  const lastExecutedTurn = turn > 1 ? turn - 1 : 1;
  const shakeLevel = detectShakeLevel(
    combat.logs,
    lastExecutedTurn,
    player.maxHP,
  );
  const recentLogs = combat.logs.filter((l) => l.turn === lastExecutedTurn);
  const triggeredPassiveIdsLastTurn = new Set(
    recentLogs.map((l) => l.passiveId).filter((id): id is string => Boolean(id)),
  );
  const resonanceFlashedLastTurn = recentLogs.some(
    (l) =>
      l.type === 'RES_KARMA_REFLECT' ||
      l.type === 'RES_ECHO_FREE_CAST' ||
      l.type === 'RES_FORTRESS_GUARD',
  );

  const handleAction = (cmd: CombatCommand) => {
    onToggleMagicMenu(false);
    onCommand(cmd);
  };

  const resonanceSummaryText =
    activeResonances.length === 0
      ? t('common.none')
      : activeResonances.map((id) => t(`resonance.${id}.name`)).join(' / ');

  const renderConditionCards = () => (
    <>
      <div className="row" style={{ marginBottom: 6 }}>
        {combat.guardNextAmpActive && (
          <span className="badge badge-passive badge-flash">
            {t('combat.buff.guardNextAmp')}
          </span>
        )}
        {combat.curseAtkBonus > 0 && (
          <span className="badge badge-passive badge-flash">
            {t('combat.buff.curseAtk', { value: combat.curseAtkBonus })}
          </span>
        )}
        {combat.evadeCritBonus > 0 && (
          <span className="badge badge-passive badge-flash">
            {t('combat.buff.evadeCrit', {
              value: Math.round(combat.evadeCritBonus * 100),
            })}
          </span>
        )}
        {combat.glitchDebuffTurns > 0 && (
          <span className="badge badge-curse">
            {t('combat.buff.glitchDebuff', {
              turns: combat.glitchDebuffTurns,
            })}
          </span>
        )}
      </div>

      <div
        className="resonance-bar"
        style={{
          marginTop: 0,
          paddingTop: 0,
          borderTop: 'none',
          marginBottom: 8,
        }}
      >
        <span className="muted">{t('resonance.title')}:</span>
        {activeResonances.length === 0 ? (
          <span className="muted">{t('common.none')}</span>
        ) : (
          activeResonances.map((resId) => (
            <span
              key={`${resId}-${resonanceFlashedLastTurn ? combat.logs.length : 'idle'}`}
              className={`badge badge-resonance ${
                resonanceFlashedLastTurn ? 'badge-flash' : ''
              }`}
            >
              【{t(`resonance.${resId}.name`)}】{t(`resonance.${resId}.desc`)}
            </span>
          ))
        )}
      </div>

      {player.installedMemories.length === 0 ? (
        <div className="muted">{t('combat.noEquipped')}</div>
      ) : (
        <div className="row">
          {player.installedMemories.map((m) => {
            const sealed = isMemorySealed(m, turn);
            const remainingSeal =
              sealed && m.isSealedUntilTurn !== undefined
                ? m.isSealedUntilTurn - turn + 1
                : 0;
            const flavor = getMemoryText(m.flavorText);
            const pName = m.passive ? t(`passive.${m.passive.id}.name`) : null;
            const passiveFlashed =
              m.passive !== undefined &&
              triggeredPassiveIdsLastTurn.has(m.passive.id);

            return (
              <div
                key={m.id}
                className={`memory-card ${sealed ? 'is-sealed' : m.hasCurse ? 'is-cursed' : ''}`}
                style={{ flex: '1 1 200px' }}
              >
                <div>
                  <strong>{flavor.itemName}</strong>
                  {sealed && (
                    <span className="badge badge-warn" style={{ marginLeft: 6 }}>
                      {t('common.sealedBadge', { turns: remainingSeal })}
                    </span>
                  )}
                  {m.hasCurse && (
                    <span className="badge badge-curse" style={{ marginLeft: 6 }}>
                      {t('common.curseShort', { damage: m.curseDamagePerTurn })}
                    </span>
                  )}
                </div>
                {pName && (
                  <div
                    key={passiveFlashed ? `pf-${combat.logs.length}` : 'pf-idle'}
                    className={`text-good ${passiveFlashed ? 'badge-flash' : ''}`}
                    style={{ fontSize: 12 }}
                  >
                    {t('common.passiveShort', { name: pName })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  const renderSpellButtons = () =>
    spellMemories.length === 0 ? (
      <div className="muted">{t('combat.noSpells')}</div>
    ) : (
      <div className="row">
        {spellMemories.map((m) => {
          const spell = m.attachedSpell!;
          const spellLabel = t(spell.nameKey);
          const memLabel = getMemoryText(m.flavorText).itemName;
          const mpCost = calculateEffectiveSpellMpCost(spell, activePassives);
          const returnBlocked = spell.type === 'Return' && usedReturnSpell;
          const canCast = !returnBlocked && player.currentMP >= mpCost;
          return (
            <button
              key={m.id}
              type="button"
              className="btn-sm btn-primary"
              disabled={!canCast}
              onClick={() =>
                handleAction({
                  type: 'MAGIC',
                  spellId: spell.id,
                  sourceMemoryId: m.id,
                })
              }
            >
              {spellLabel} ({memLabel} / MP {mpCost}
              {returnBlocked ? ` / ${t('combat.spellUsed')}` : ''})
            </button>
          );
        })}
      </div>
    );

  return (
    <div className="scene-viewport-body combat-layout">
      {/* 1. 敵パネル（頭上に予兆バナー、ビジュアル枠のみ軽量シェイク） */}
      <section className="enemy-stage">
        <div
          className={`intent-banner ${isDangerIntent ? 'is-heavy' : ''}`}
          data-testid="enemy-intent-banner"
        >
          {formatIntentText(enemy.nextIntent, t)}
        </div>

        <div
          key={`shake-${combat.logs.length}-${shakeLevel}`}
          className={
            shakeLevel === 'HEAVY'
              ? 'enemy-visual-shake shake-heavy'
              : shakeLevel === 'LIGHT'
                ? 'enemy-visual-shake shake-light'
                : 'enemy-visual-shake'
          }
        >
          <div className="enemy-name">
            {enemy.isBoss
              ? t('combat.bossPrefix')
              : enemy.cannotEscape
                ? t('combat.forcedPrefix')
                : ''}
            {enemyName}
          </div>
          <div className="muted desktop-only" style={{ fontSize: 12 }}>
            {t('combat.enemyStats', {
              turn,
              depth: combat.depth,
              atk: enemy.attack,
              def: enemy.defense,
              spd: enemy.speed,
            })}
          </div>
          <div className="muted mobile-only enemy-stats-compact">
            {t('combat.enemyStatsCompact', {
              turn,
              atk: enemy.attack,
              def: enemy.defense,
              spd: enemy.speed,
            })}
          </div>

          <div className="hp-bar-outer">
            <div className="hp-bar-inner" style={{ width: `${hpPercent}%` }} />
          </div>
          <div className="enemy-hp-row">
            <span>
              HP: <strong>{enemy.hp}</strong>/{enemy.maxHp}
            </span>
            {enemy.vulnerableTurns > 0 && (
              <span className="badge badge-warn">
                {t('combat.vulnerableBadge', { turns: enemy.vulnerableTurns })}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* 2a. PC版: フルコンディション＆装備記憶パネル */}
      <section className="retro-box desktop-only">
        <div className="retro-box-title">
          <span>{t('combat.conditionTitle')}</span>
        </div>
        {renderConditionCards()}
      </section>

      {/* 2b. モバイル版: 1行コンパクトコンディションバー（タップで詳細モーダル） */}
      <section className="retro-box mobile-only mobile-compact-bar">
        <div className="mobile-compact-left">
          <span
            className={`mobile-res-text ${
              activeResonances.length > 0 ? 'text-resonance' : 'muted'
            } ${resonanceFlashedLastTurn ? 'badge-flash' : ''}`}
          >
            {t('combat.mobileResonance', { text: resonanceSummaryText })}
          </span>
          {hasAnySealed && (
            <span className="badge badge-curse">
              {t('combat.mobileSealedAlert')}
            </span>
          )}
          {combat.guardNextAmpActive && (
            <span className="badge badge-passive">+60%</span>
          )}
        </div>
        <button
          type="button"
          className="btn-sm mobile-bar-btn"
          onClick={() => {
            audioV2.playSe('click');
            setEquipModalOpen(true);
          }}
        >
          {t('combat.mobileEquipBtn', {
            count: player.installedMemories.length,
          })}
        </button>
      </section>

      {/* 3. 戦闘ログ（モバイルでは中央可変 flex:1、常に最新へ自動スクロール） */}
      <section className="retro-box combat-log-panel">
        <div className="retro-box-title desktop-only">
          <span>{t('combat.logTitle')}</span>
        </div>
        <div className="log-box flex-log-box" ref={logBoxRef}>
          {combat.logs.length === 0 ? (
            <div className="muted">
              {t('combat.intro', { enemy: enemyName })}
            </div>
          ) : (
            combat.logs.map((entry, idx) => {
              const isHighlight = HIGHLIGHT_LOG_TYPES.has(entry.type);
              const isRecent = entry.turn === lastExecutedTurn;
              return (
                <div
                  key={idx}
                  className={
                    isHighlight
                      ? `log-line-highlight ${isRecent ? 'log-flash' : ''}`
                      : undefined
                  }
                >
                  {formatCombatLogText(entry, t)}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 4. コマンド枠（モバイル最下部・親指ゾーン固定、見出し・ショートカット案内はPCのみ） */}
      <section className="retro-box combat-command-panel">
        <div className="retro-box-title desktop-only">
          <span>{t('combat.commandTitle')}</span>
          <span className="muted">{t('combat.commandHint')}</span>
        </div>
        <div className="command-grid">
          <button
            type="button"
            className="btn-primary cmd-btn"
            onClick={() => handleAction({ type: 'FIGHT' })}
          >
            <span className="desktop-only">{t('combat.cmd.fight')}</span>
            <span className="mobile-only">{t('combat.cmd.fightShort')}</span>
          </button>
          <button
            type="button"
            className="btn-warn cmd-btn"
            onClick={() => handleAction({ type: 'GUARD' })}
          >
            <span className="desktop-only">{t('combat.cmd.guard')}</span>
            <span className="mobile-only">{t('combat.cmd.guardShort')}</span>
          </button>
          <button
            type="button"
            className="cmd-btn"
            onClick={() => {
              audioV2.playSe(showMagicMenu ? 'cancel' : 'click');
              onToggleMagicMenu(!showMagicMenu);
            }}
          >
            <span className="desktop-only">
              {t('combat.cmd.magic', { count: spellMemories.length })}
            </span>
            <span className="mobile-only">
              {t('combat.cmd.magicShort', { count: spellMemories.length })}
            </span>
          </button>
          <button
            type="button"
            className="btn-danger cmd-btn"
            disabled={cannotRun}
            onClick={() => handleAction({ type: 'RUN' })}
          >
            <span className="desktop-only">
              {cannotRun ? t('combat.cmd.runDisabled') : t('combat.cmd.run')}
            </span>
            <span className="mobile-only">
              {cannotRun
                ? t('combat.cmd.runShortDisabled')
                : t('combat.cmd.runShort')}
            </span>
          </button>
        </div>

        {/* PC版: インライン魔法選択 */}
        {showMagicMenu && (
          <div
            className="desktop-only"
            style={{ marginTop: 10, borderTop: '1px solid #666', paddingTop: 8 }}
          >
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="text-accent">{t('combat.magicSelectPrompt')}</span>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('cancel');
                  onToggleMagicMenu(false);
                }}
              >
                {t('common.close')} [Esc]
              </button>
            </div>
            {renderSpellButtons()}
          </div>
        )}
      </section>

      {/* モバイル版: 魔法選択モーダル（100dvhを押し出さない） */}
      {showMagicMenu && (
        <div className="modal-backdrop mobile-only">
          <div className="modal-window">
            <div className="retro-box-title">
              <span className="text-accent">{t('combat.magicSelectPrompt')}</span>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('cancel');
                  onToggleMagicMenu(false);
                }}
              >
                {t('common.close')}
              </button>
            </div>
            {renderSpellButtons()}
          </div>
        </div>
      )}

      {/* モバイル版: 装備・コンディション詳細モーダル */}
      {equipModalOpen && (
        <div className="modal-backdrop mobile-only">
          <div className="modal-window">
            <div className="retro-box-title">
              <span>{t('combat.mobileEquipTitle')}</span>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('cancel');
                  setEquipModalOpen(false);
                }}
              >
                {t('common.close')}
              </button>
            </div>
            {renderConditionCards()}
          </div>
        </div>
      )}
    </div>
  );
}
