import { describe, expect, it } from 'vitest';
import {
  AudioManagerV2,
  BGM_PATHS,
  BGM_TRACK_GAIN,
  DEFAULT_BGM_VOLUME,
  DEFAULT_SE_VOLUME,
  SE_THROTTLE_MS,
  calculateEffectiveBgmGain,
  resolveBgmTrackForState,
} from '../audioV2';

describe('audioV2: 4曲BGM切替・曲別ゲイン補正・ミュート・スロットリング', () => {
  it('ゲーム状態から4曲（town / dungeon / battle / lastbattle）へ正確にマッピングする', () => {
    expect(resolveBgmTrackForState('TOWN', false)).toBe('town');
    expect(resolveBgmTrackForState('TOWN', true)).toBe('town');
    expect(resolveBgmTrackForState('EXPLORE', false)).toBe('dungeon');
    expect(resolveBgmTrackForState('COMBAT', false)).toBe('battle');
    expect(resolveBgmTrackForState('COMBAT', true)).toBe('lastbattle');

    expect(BGM_PATHS).toEqual({
      town: '/audio/town.mp3',
      dungeon: '/audio/dungeon.mp3',
      battle: '/audio/battle.mp3',
      lastbattle: '/audio/lastbattle.mp3',
    });
  });

  it('曲別ゲイン補正とマスター音量・ミュート時無音が仕様通り計算される', () => {
    expect(DEFAULT_BGM_VOLUME).toBeCloseTo(0.4);
    expect(DEFAULT_SE_VOLUME).toBeCloseTo(0.85);
    expect(BGM_TRACK_GAIN).toEqual({
      town: 0.9,
      dungeon: 1.0,
      battle: 0.75,
      lastbattle: 0.65,
    });

    // デフォルトマスター音量 0.40 適用時
    expect(calculateEffectiveBgmGain('town', 0.4, true)).toBeCloseTo(0.36);
    expect(calculateEffectiveBgmGain('dungeon', 0.4, true)).toBeCloseTo(0.4);
    expect(calculateEffectiveBgmGain('battle', 0.4, true)).toBeCloseTo(0.3);
    expect(calculateEffectiveBgmGain('lastbattle', 0.4, true)).toBeCloseTo(0.26);

    // lastbattle は dungeon より低く補正される
    expect(calculateEffectiveBgmGain('lastbattle', 0.4, true)).toBeLessThan(
      calculateEffectiveBgmGain('dungeon', 0.4, true),
    );

    // ミュート時は常に 0
    expect(calculateEffectiveBgmGain('town', 1.0, false)).toBe(0);
    expect(calculateEffectiveBgmGain('dungeon', 1.0, false)).toBe(0);
    expect(calculateEffectiveBgmGain('battle', 1.0, false)).toBe(0);
    expect(calculateEffectiveBgmGain('lastbattle', 1.0, false)).toBe(0);

    // 範囲外マスター音量は [0, 1] へクランプ
    expect(calculateEffectiveBgmGain('dungeon', 2.0, true)).toBe(1);
    expect(calculateEffectiveBgmGain('dungeon', -0.5, true)).toBe(0);
  });

  it('syncBgmForScene とミュート・音量設定・SEスロットリング（45ms以内多重発火防止）が正しく動作する', () => {
    const audio = new AudioManagerV2();
    expect(audio.getVolumes()).toEqual({ bgmVolume: 0.4, seVolume: 0.85 });

    audio.syncBgmForScene('TOWN', false);
    expect(audio.getCurrentTrack()).toBe('town');
    audio.syncBgmForScene('EXPLORE', false);
    expect(audio.getCurrentTrack()).toBe('dungeon');
    audio.syncBgmForScene('COMBAT', false);
    expect(audio.getCurrentTrack()).toBe('battle');
    audio.syncBgmForScene('COMBAT', true);
    expect(audio.getCurrentTrack()).toBe('lastbattle');

    // ミュート設定＆音量更新
    audio.setSettings(false, false, 0.5, 0.6);
    expect(audio.isBgmEnabled()).toBe(false);
    expect(audio.isSeEnabled()).toBe(false);
    expect(audio.getVolumes()).toEqual({ bgmVolume: 0.5, seVolume: 0.6 });

    // 同一SEの短時間多重発火スロットリング検証
    expect(audio.shouldThrottleSe('step', 1000)).toBe(false);
    expect(audio.shouldThrottleSe('step', 1000 + SE_THROTTLE_MS - 1)).toBe(true);
    expect(audio.shouldThrottleSe('step', 1000 + SE_THROTTLE_MS)).toBe(false);
    // 別種SEは同時発火をブロックしない
    expect(audio.shouldThrottleSe('passive', 1000 + SE_THROTTLE_MS + 1)).toBe(
      false,
    );
  });
});
