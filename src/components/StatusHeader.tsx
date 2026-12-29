import { useState } from 'react';
import { useI18n } from '../contexts/I18nContext';
import { calculateEffectiveStats } from '../engine/combatCalculatorV2';
import { getUsedCapacity } from '../engine/townEngine';
import type { GameSettings, PlayerV2 } from '../types/gameV2';
import { audioV2 } from '../utils/audioV2';

interface StatusHeaderProps {
  player: PlayerV2;
  settings: GameSettings;
  scene: 'TOWN' | 'EXPLORE' | 'COMBAT';
  currentDepth: number;
  currentTurn?: number;
  currentStep?: number;
  glitchDebuffActive?: boolean;
  curseBonusAttack?: number;
  tempDisableNegatives?: boolean;
  tempMaxHpPenaltyRatio?: number;
  onToggleBgm: () => void;
  onToggleSe: () => void;
  onOpenManual: () => void;
}

export function StatusHeader({
  player,
  settings,
  scene,
  currentDepth,
  currentTurn = 0,
  currentStep = 0,
  glitchDebuffActive = false,
  curseBonusAttack = 0,
  tempDisableNegatives = false,
  tempMaxHpPenaltyRatio = 0,
  onToggleBgm,
  onToggleSe,
  onOpenManual,
}: StatusHeaderProps) {
  const { language, toggleLanguage, erosion, t } = useI18n();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const eff = calculateEffectiveStats(player, {
    currentTurn,
    currentStep,
    glitchDebuffActive,
    curseBonusAttack,
    tempDisableNegatives,
    tempMaxHpPenaltyRatio,
  });
  const usedCap = getUsedCapacity(player);

  const sceneLabel =
    scene === 'TOWN'
      ? t('app.scene.town')
      : scene === 'COMBAT'
        ? t('app.scene.combat', { depth: currentDepth })
        : t('app.scene.explore', { depth: currentDepth });

  const mobileSceneLabel =
    scene === 'TOWN'
      ? t('header.mobileScene.town')
      : scene === 'COMBAT'
        ? t('header.mobileScene.combat', { depth: currentDepth })
        : t('header.mobileScene.explore', { depth: currentDepth });

  const erosionText =
    erosion.type === 'NONE'
      ? t('header.erosion.none')
      : t(`header.erosion.${erosion.type.toLowerCase()}`, {
          level: erosion.level,
        });

  const erosionBadgeClass =
    erosion.level >= 2
      ? erosion.type === 'MADNESS'
        ? 'badge-curse'
        : erosion.type === 'META'
          ? 'badge-spell'
          : 'badge-warn'
      : '';

  const isLowHp = player.currentHP / eff.maxHP <= 0.35;

  return (
    <>
      {/* PC版（641px以上）: 従来のフルヘッダー */}
      <header className="retro-box header-desktop">
        <div className="retro-box-title">
          <span className="row">
            <span>
              {t('app.title')} [{t('app.phaseBadge')}]
            </span>
            <span className="text-accent">{sceneLabel}</span>
          </span>
          <span className="row">
            <span className={`badge ${erosionBadgeClass}`}>
              {t('header.erosion')}: {erosionText}
            </span>
            <button
              type="button"
              className={`btn-sm ${settings.bgmEnabled ? 'btn-primary' : ''}`}
              onClick={() => {
                audioV2.playSe('click');
                onToggleBgm();
              }}
            >
              {t('header.bgm')}:
              {settings.bgmEnabled ? t('system.on') : t('system.off')}
            </button>
            <button
              type="button"
              className={`btn-sm ${settings.seEnabled ? 'btn-primary' : ''}`}
              onClick={() => {
                audioV2.playSe('click');
                onToggleSe();
              }}
            >
              {t('header.se')}:
              {settings.seEnabled ? t('system.on') : t('system.off')}
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => {
                audioV2.playSe('click');
                onOpenManual();
              }}
            >
              [ {t('header.manual')} ]
            </button>
            <button
              type="button"
              className="btn-sm btn-primary"
              onClick={() => {
                audioV2.playSe('click');
                toggleLanguage();
              }}
              aria-label="Toggle Language"
            >
              {language === 'ja' ? '[ EN ]' : '[ JP ]'}
            </button>
          </span>
        </div>

        <div className="status-grid-fixed">
          <div className="stat-cell">
            <span className="stat-label">{t('header.lvExp')}</span>
            <span className="stat-value">
              Lv.{player.level} ({player.currentEXP}/{player.level * 100})
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('header.hp')}</span>
            <span className={`stat-value ${isLowHp ? 'text-danger' : ''}`}>
              {player.currentHP} / {eff.maxHP}
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('header.mp')}</span>
            <span className="stat-value">
              {player.currentMP} / {eff.maxMP}
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('header.stats')}</span>
            <span className="stat-value">
              {eff.attack}/{eff.defense}/{eff.speed}
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('header.capSlots')}</span>
            <span className="stat-value">
              {usedCap}/{player.totalCapacity}・{player.installedMemories.length}/
              {player.maxSlots}
            </span>
          </div>
          <div className="stat-cell">
            <span className="stat-label">{t('header.en')}</span>
            <span className="stat-value">
              {player.currentEn}/
              <span className="text-accent">{player.stashedEn}</span>
            </span>
          </div>
        </div>
      </header>

      {/* モバイル版（max-width: 640px）: 高さ約60pxの2行超圧縮ヘッダー */}
      <header className="retro-box header-mobile">
        <div className="mobile-header-row1">
          <span className="mobile-header-left">
            <strong className="text-accent">{mobileSceneLabel}</strong>
            <span className={`badge ${erosionBadgeClass}`}>{erosionText}</span>
          </span>
          <button
            type="button"
            className="btn-sm btn-primary mobile-menu-btn"
            onClick={() => {
              audioV2.playSe('click');
              setMobileMenuOpen(true);
            }}
          >
            {t('header.menuBtn')}
          </button>
        </div>
        <div className="mobile-header-row2">
          <span>Lv.{player.level}</span>
          <span className={isLowHp ? 'text-danger' : ''}>
            HP {player.currentHP}/{eff.maxHP}
          </span>
          <span>
            MP {player.currentMP}/{eff.maxMP}
          </span>
          <span className="text-warn">En {player.currentEn}</span>
        </div>
      </header>

      {/* モバイル専用メニュー＆詳細ステータスドロワー */}
      {mobileMenuOpen && (
        <div className="modal-backdrop">
          <div className="modal-window">
            <div className="retro-box-title">
              <span>{t('header.menuTitle')}</span>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('cancel');
                  setMobileMenuOpen(false);
                }}
              >
                {t('common.close')}
              </button>
            </div>

            <div className="row">
              <button
                type="button"
                className={`btn-sm ${settings.bgmEnabled ? 'btn-primary' : ''}`}
                onClick={() => {
                  audioV2.playSe('click');
                  onToggleBgm();
                }}
              >
                {t('header.bgm')}:
                {settings.bgmEnabled ? t('system.on') : t('system.off')}
              </button>
              <button
                type="button"
                className={`btn-sm ${settings.seEnabled ? 'btn-primary' : ''}`}
                onClick={() => {
                  audioV2.playSe('click');
                  onToggleSe();
                }}
              >
                {t('header.se')}:
                {settings.seEnabled ? t('system.on') : t('system.off')}
              </button>
              <button
                type="button"
                className="btn-sm btn-primary"
                onClick={() => {
                  audioV2.playSe('click');
                  toggleLanguage();
                }}
              >
                {language === 'ja' ? '[ EN ]' : '[ JP ]'}
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => {
                  audioV2.playSe('click');
                  setMobileMenuOpen(false);
                  onOpenManual();
                }}
              >
                [ {t('header.manual')} ]
              </button>
            </div>

            <div className="mobile-detail-stats">
              <div className="stat-cell">
                <span className="stat-label">{t('header.lvExp')}</span>
                <span className="stat-value">
                  Lv.{player.level} ({player.currentEXP}/{player.level * 100})
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">{t('header.stats')}</span>
                <span className="stat-value">
                  {eff.attack} / {eff.defense} / {eff.speed}
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">{t('header.capSlots')}</span>
                <span className="stat-value">
                  {usedCap}/{player.totalCapacity} ・{' '}
                  {player.installedMemories.length}/{player.maxSlots}
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">{t('header.en')}</span>
                <span className="stat-value">
                  {player.currentEn} /{' '}
                  <span className="text-accent">{player.stashedEn}</span>
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-label">{t('header.erosion')}</span>
                <span className="stat-value">{erosionText}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
