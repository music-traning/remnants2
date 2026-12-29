export type BgmTrack = 'town' | 'dungeon' | 'battle' | 'lastbattle';

export type GameAudioScene = 'TOWN' | 'EXPLORE' | 'COMBAT';

export type SoundEffectType =
  // A. 探索・進行系
  | 'step'
  | 'encounter'
  | 'bossWarn'
  | 'event'
  | 'return'
  | 'karma'
  // B. 戦闘アクション系
  | 'attack'
  | 'hit'
  | 'critical'
  | 'evade'
  | 'guard'
  | 'magic'
  | 'magicHeal'
  | 'passive'
  | 'glitch'
  | 'run'
  | 'victory'
  | 'wipeout'
  // C. 街・UI・管理アクション系
  | 'click'
  | 'cancel'
  | 'equip'
  | 'unequip'
  | 'identify'
  | 'curse'
  | 'purify'
  | 'coin'
  | 'inn'
  | 'save'
  | 'error';

export const DEFAULT_BGM_VOLUME = 0.4;
export const DEFAULT_SE_VOLUME = 0.85;
export const BGM_FADE_DURATION_MS = 300;
export const SE_THROTTLE_MS = 45;

/**
 * 曲別ゲイン補正係数（dungeon は静か、lastbattle は音圧高めのため吸収）
 */
export const BGM_TRACK_GAIN: Record<BgmTrack, number> = {
  town: 0.9,
  dungeon: 1.0,
  battle: 0.75,
  lastbattle: 0.65,
};

export const BGM_PATHS: Record<BgmTrack, string> = {
  town: '/audio/town.mp3',
  dungeon: '/audio/dungeon.mp3',
  battle: '/audio/battle.mp3',
  lastbattle: '/audio/lastbattle.mp3',
};

/**
 * ゲーム状態から再生すべき BGM トラックを決定する純粋関数（4曲構成のみ）
 */
export function resolveBgmTrackForState(
  scene: GameAudioScene,
  isBoss = false,
): BgmTrack {
  if (scene === 'TOWN') return 'town';
  if (scene === 'EXPLORE') return 'dungeon';
  return isBoss ? 'lastbattle' : 'battle';
}

/**
 * 曲別ゲイン補正込みの実効 BGM 音量を算出する純粋関数（ミュート時は 0）
 */
export function calculateEffectiveBgmGain(
  track: BgmTrack,
  masterVolume: number,
  bgmEnabled: boolean,
): number {
  if (!bgmEnabled) return 0;
  const clampedMaster = Math.max(0, Math.min(1, masterVolume));
  return Math.max(0, Math.min(1, clampedMaster * BGM_TRACK_GAIN[track]));
}

interface ToneStep {
  freq: number;
  duration: number;
  delay?: number;
  type?: OscillatorType;
  gain?: number;
  freqEnd?: number;
}

/**
 * Phase 4 完全サウンド基盤:
 * - BGM 4曲構成（曲別ゲイン補正・300msフェード切替・同曲継続・Autoplay対策＆安全フォールバック）
 * - Web Audio API 8bit SE（全行動対応・45msスロットリング・DynamicsCompressor・確実なstop/disconnect）
 */
export class AudioManagerV2 {
  private ctx: AudioContext | null = null;
  private seMasterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  private bgmEnabled = true;
  private seEnabled = true;
  private bgmVolume = DEFAULT_BGM_VOLUME;
  private seVolume = DEFAULT_SE_VOLUME;

  private currentTrack: BgmTrack | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private fadeIntervals = new Set<ReturnType<typeof setInterval>>();
  private failedTracks = new Set<BgmTrack>();
  private pendingPlay = false;

  private lastSePlayedAt = new Map<SoundEffectType, number>();

  public setSettings(
    bgmEnabled: boolean,
    seEnabled: boolean,
    bgmVolume = this.bgmVolume,
    seVolume = this.seVolume,
  ): void {
    const prevBgmEnabled = this.bgmEnabled;
    this.bgmEnabled = bgmEnabled;
    this.seEnabled = seEnabled;
    this.bgmVolume = Math.max(0, Math.min(1, bgmVolume));
    this.seVolume = Math.max(0, Math.min(1, seVolume));

    if (this.seMasterGain && this.ctx) {
      this.seMasterGain.gain.setValueAtTime(
        this.seEnabled ? this.seVolume : 0,
        this.ctx.currentTime,
      );
    }

    if (!bgmEnabled && prevBgmEnabled) {
      this.fadeOutAndStop(this.bgmAudio, BGM_FADE_DURATION_MS);
      this.bgmAudio = null;
      this.pendingPlay = false;
    } else if (bgmEnabled && !prevBgmEnabled && this.currentTrack) {
      this.startTrackWithFadeIn(this.currentTrack);
    } else if (bgmEnabled && this.bgmAudio && this.currentTrack) {
      // 再生中BGMへ即時音量反映
      this.bgmAudio.volume = calculateEffectiveBgmGain(
        this.currentTrack,
        this.bgmVolume,
        this.bgmEnabled,
      );
    }
  }

  public getCurrentTrack(): BgmTrack | null {
    return this.currentTrack;
  }

  public isBgmEnabled(): boolean {
    return this.bgmEnabled;
  }

  public isSeEnabled(): boolean {
    return this.seEnabled;
  }

  public getVolumes(): { bgmVolume: number; seVolume: number } {
    return { bgmVolume: this.bgmVolume, seVolume: this.seVolume };
  }

  /**
   * 最初のクリック／キー入力で AudioContext を resume し、保留中BGMを再開する。
   */
  public unlockAudio(): void {
    const ctx = this.ensureAudioGraph();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (this.pendingPlay && this.bgmEnabled && this.currentTrack) {
      this.startTrackWithFadeIn(this.currentTrack);
    }
  }

  /**
   * 状態に応じてBGMを切替（同一トラックが続く遷移では途切れさせず継続再生）
   */
  public setBgmTrack(track: BgmTrack | null): void {
    if (this.currentTrack === track) {
      if (this.bgmEnabled && this.pendingPlay && track) {
        this.startTrackWithFadeIn(track);
      }
      return;
    }

    const outgoing = this.bgmAudio;
    this.bgmAudio = null;
    this.currentTrack = track;
    this.pendingPlay = false;

    if (outgoing) {
      this.fadeOutAndStop(outgoing, BGM_FADE_DURATION_MS);
    }

    if (track && this.bgmEnabled) {
      this.startTrackWithFadeIn(track);
    }
  }

  public syncBgmForScene(scene: GameAudioScene, isBoss = false): void {
    this.setBgmTrack(resolveBgmTrackForState(scene, isBoss));
  }

  /**
   * 同一SEの多重発火スロットリング判定（テスト容易性のため公開）
   */
  public shouldThrottleSe(type: SoundEffectType, nowMs: number): boolean {
    const prev = this.lastSePlayedAt.get(type);
    if (prev !== undefined && nowMs - prev < SE_THROTTLE_MS) {
      return true;
    }
    this.lastSePlayedAt.set(type, nowMs);
    return false;
  }

  public playSe(type: SoundEffectType, nowMs = Date.now()): void {
    if (!this.seEnabled || this.seVolume <= 0) return;
    if (this.shouldThrottleSe(type, nowMs)) return;

    const ctx = this.ensureAudioGraph();
    if (!ctx || !this.seMasterGain) return;

    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      switch (type) {
        // --- A. 探索・進行系 ---
        case 'step':
          this.playSequence(ctx, [
            { freq: 118, freqEnd: 82, duration: 0.036, type: 'triangle', gain: 0.12 },
          ]);
          break;

        case 'encounter':
          this.playSequence(ctx, [
            { freq: 659.25, duration: 0.06, delay: 0, type: 'square', gain: 0.22 },
            { freq: 523.25, duration: 0.06, delay: 0.055, type: 'square', gain: 0.22 },
            { freq: 440.0, duration: 0.06, delay: 0.11, type: 'square', gain: 0.22 },
            { freq: 329.63, duration: 0.14, delay: 0.165, type: 'sawtooth', gain: 0.24 },
          ]);
          break;

        case 'bossWarn':
          this.playSequence(ctx, [
            { freq: 110, freqEnd: 146.83, duration: 0.18, delay: 0, type: 'sawtooth', gain: 0.28 },
            { freq: 110, freqEnd: 146.83, duration: 0.18, delay: 0.2, type: 'sawtooth', gain: 0.28 },
            { freq: 98, freqEnd: 73.42, duration: 0.3, delay: 0.4, type: 'square', gain: 0.26 },
          ]);
          break;

        case 'event':
          this.playSequence(ctx, [
            { freq: 587.33, duration: 0.09, delay: 0, type: 'triangle', gain: 0.22 },
            { freq: 830.61, duration: 0.16, delay: 0.095, type: 'square', gain: 0.18 },
          ]);
          break;

        case 'return':
          this.playSequence(ctx, [
            { freq: 392.0, duration: 0.06, delay: 0, type: 'triangle', gain: 0.22 },
            { freq: 523.25, duration: 0.06, delay: 0.055, type: 'triangle', gain: 0.22 },
            { freq: 659.25, duration: 0.07, delay: 0.11, type: 'triangle', gain: 0.23 },
            { freq: 783.99, duration: 0.07, delay: 0.17, type: 'triangle', gain: 0.23 },
            { freq: 1046.5, duration: 0.16, delay: 0.235, type: 'triangle', gain: 0.24 },
          ]);
          break;

        case 'karma':
          this.playSequence(ctx, [
            { freq: 155.56, freqEnd: 92.5, duration: 0.3, delay: 0, type: 'sawtooth', gain: 0.25 },
            { freq: 146.83, freqEnd: 87.31, duration: 0.32, delay: 0.03, type: 'square', gain: 0.2 },
          ]);
          break;

        // --- B. 戦闘アクション系 ---
        case 'attack':
          this.playSequence(ctx, [
            { freq: 240, freqEnd: 92, duration: 0.085, type: 'square', gain: 0.24 },
          ]);
          this.playNoiseBurst(ctx, 0.055, 0.18);
          break;

        case 'hit':
          this.playSequence(ctx, [
            { freq: 165, freqEnd: 62, duration: 0.1, type: 'square', gain: 0.26 },
          ]);
          this.playNoiseBurst(ctx, 0.075, 0.22);
          break;

        case 'critical':
          this.playSequence(ctx, [
            { freq: 783.99, duration: 0.045, delay: 0, type: 'square', gain: 0.24 },
            { freq: 1046.5, duration: 0.055, delay: 0.04, type: 'square', gain: 0.25 },
            { freq: 1396.91, duration: 0.12, delay: 0.09, type: 'square', gain: 0.26 },
          ]);
          this.playNoiseBurst(ctx, 0.09, 0.24);
          break;

        case 'evade':
          this.playSequence(ctx, [
            { freq: 360, freqEnd: 1020, duration: 0.11, type: 'triangle', gain: 0.24 },
          ]);
          break;

        case 'guard':
          this.playSequence(ctx, [
            { freq: 260, freqEnd: 185, duration: 0.075, type: 'triangle', gain: 0.26 },
            { freq: 540, freqEnd: 485, duration: 0.09, delay: 0.025, type: 'square', gain: 0.18 },
          ]);
          break;

        case 'magic':
          this.playSequence(ctx, [
            { freq: 440, duration: 0.05, delay: 0, type: 'square', gain: 0.2 },
            { freq: 659.25, duration: 0.05, delay: 0.045, type: 'square', gain: 0.21 },
            { freq: 880, duration: 0.055, delay: 0.09, type: 'square', gain: 0.22 },
            { freq: 1174.66, duration: 0.11, delay: 0.14, type: 'square', gain: 0.22 },
          ]);
          break;

        case 'magicHeal':
          this.playSequence(ctx, [
            { freq: 523.25, duration: 0.06, delay: 0, type: 'triangle', gain: 0.24 },
            { freq: 659.25, duration: 0.06, delay: 0.055, type: 'triangle', gain: 0.24 },
            { freq: 783.99, duration: 0.065, delay: 0.11, type: 'triangle', gain: 0.24 },
            { freq: 1046.5, duration: 0.14, delay: 0.17, type: 'triangle', gain: 0.26 },
          ]);
          break;

        case 'passive':
          this.playSequence(ctx, [
            { freq: 880, duration: 0.045, delay: 0, type: 'square', gain: 0.17 },
            { freq: 1318.51, duration: 0.08, delay: 0.045, type: 'square', gain: 0.18 },
          ]);
          break;

        case 'glitch':
          this.playSequence(ctx, [
            { freq: 135, duration: 0.035, delay: 0, type: 'sawtooth', gain: 0.2 },
            { freq: 640, duration: 0.03, delay: 0.035, type: 'square', gain: 0.19 },
            { freq: 92, duration: 0.05, delay: 0.065, type: 'sawtooth', gain: 0.2 },
          ]);
          this.playNoiseBurst(ctx, 0.085, 0.18);
          break;

        case 'run':
          this.playSequence(ctx, [
            { freq: 300, duration: 0.04, delay: 0, type: 'triangle', gain: 0.2 },
            { freq: 380, duration: 0.04, delay: 0.045, type: 'triangle', gain: 0.2 },
            { freq: 470, duration: 0.04, delay: 0.09, type: 'triangle', gain: 0.2 },
            { freq: 600, duration: 0.06, delay: 0.135, type: 'triangle', gain: 0.2 },
          ]);
          break;

        case 'victory':
          this.playSequence(ctx, [
            { freq: 523.25, duration: 0.07, delay: 0, type: 'square', gain: 0.2 },
            { freq: 659.25, duration: 0.07, delay: 0.075, type: 'square', gain: 0.2 },
            { freq: 783.99, duration: 0.08, delay: 0.15, type: 'square', gain: 0.21 },
            { freq: 1046.5, duration: 0.2, delay: 0.23, type: 'square', gain: 0.23 },
          ]);
          break;

        case 'wipeout':
          this.playSequence(ctx, [
            { freq: 392.0, duration: 0.13, delay: 0, type: 'square', gain: 0.22 },
            { freq: 369.99, duration: 0.13, delay: 0.14, type: 'square', gain: 0.22 },
            { freq: 349.23, duration: 0.13, delay: 0.28, type: 'square', gain: 0.22 },
            { freq: 329.63, duration: 0.15, delay: 0.42, type: 'square', gain: 0.22 },
            { freq: 261.63, freqEnd: 220, duration: 0.34, delay: 0.58, type: 'sawtooth', gain: 0.24 },
          ]);
          break;

        // --- C. 街・UI・管理アクション系 ---
        case 'click':
          this.playSequence(ctx, [
            { freq: 980, duration: 0.025, type: 'square', gain: 0.11 },
          ]);
          break;

        case 'cancel':
          this.playSequence(ctx, [
            { freq: 290, freqEnd: 205, duration: 0.045, type: 'triangle', gain: 0.18 },
          ]);
          break;

        case 'equip':
          this.playSequence(ctx, [
            { freq: 440, duration: 0.045, delay: 0, type: 'square', gain: 0.18 },
            { freq: 659.25, duration: 0.075, delay: 0.045, type: 'square', gain: 0.2 },
          ]);
          break;

        case 'unequip':
          this.playSequence(ctx, [
            { freq: 520, duration: 0.04, delay: 0, type: 'triangle', gain: 0.18 },
            { freq: 330, duration: 0.065, delay: 0.04, type: 'triangle', gain: 0.18 },
          ]);
          break;

        case 'identify':
          this.playSequence(ctx, [
            { freq: 523.25, duration: 0.065, delay: 0, type: 'triangle', gain: 0.22 },
            { freq: 659.25, duration: 0.065, delay: 0.065, type: 'triangle', gain: 0.22 },
            { freq: 987.77, duration: 0.14, delay: 0.13, type: 'triangle', gain: 0.24 },
          ]);
          break;

        case 'curse':
          this.playSequence(ctx, [
            { freq: 185, freqEnd: 165, duration: 0.22, delay: 0, type: 'sawtooth', gain: 0.2 },
            { freq: 196, freqEnd: 172, duration: 0.24, delay: 0.02, type: 'square', gain: 0.16 },
          ]);
          break;

        case 'purify':
          this.playSequence(ctx, [
            { freq: 587.33, duration: 0.07, delay: 0, type: 'triangle', gain: 0.22 },
            { freq: 880.0, duration: 0.075, delay: 0.07, type: 'triangle', gain: 0.22 },
            { freq: 1174.66, duration: 0.18, delay: 0.145, type: 'triangle', gain: 0.24 },
          ]);
          break;

        case 'coin':
          this.playSequence(ctx, [
            { freq: 987.77, duration: 0.06, delay: 0, type: 'square', gain: 0.19 },
            { freq: 1318.51, duration: 0.16, delay: 0.06, type: 'square', gain: 0.21 },
          ]);
          break;

        case 'inn':
          this.playSequence(ctx, [
            { freq: 523.25, duration: 0.08, delay: 0, type: 'triangle', gain: 0.22 },
            { freq: 659.25, duration: 0.08, delay: 0.085, type: 'triangle', gain: 0.22 },
            { freq: 783.99, duration: 0.08, delay: 0.17, type: 'triangle', gain: 0.22 },
            { freq: 987.77, duration: 0.08, delay: 0.255, type: 'triangle', gain: 0.22 },
            { freq: 1046.5, duration: 0.22, delay: 0.34, type: 'triangle', gain: 0.24 },
          ]);
          break;

        case 'save':
          this.playSequence(ctx, [
            { freq: 659.25, duration: 0.055, delay: 0, type: 'square', gain: 0.17 },
            { freq: 880.0, duration: 0.11, delay: 0.06, type: 'square', gain: 0.19 },
          ]);
          break;

        case 'error':
          this.playSequence(ctx, [
            { freq: 130, duration: 0.11, type: 'square', gain: 0.22 },
          ]);
          break;
      }
    } catch {
      // ブラウザ制約・再生失敗時は安全に無視
    }
  }

  private ensureAudioGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx && this.seMasterGain && this.compressor) return this.ctx;

    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-12, ctx.currentTime);
      compressor.knee.setValueAtTime(18, ctx.currentTime);
      compressor.ratio.setValueAtTime(8, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.12, ctx.currentTime);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(
        this.seEnabled ? this.seVolume : 0,
        ctx.currentTime,
      );

      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.seMasterGain = masterGain;
      this.compressor = compressor;
      return ctx;
    } catch {
      return null;
    }
  }

  private playSequence(ctx: AudioContext, steps: ToneStep[]): void {
    const dest = this.seMasterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    for (const step of steps) {
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();
      const start = now + (step.delay ?? 0);
      const end = start + step.duration;

      osc.type = step.type ?? 'square';
      osc.frequency.setValueAtTime(step.freq, start);
      if (step.freqEnd !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, step.freqEnd),
          end,
        );
      }

      const peak = step.gain ?? 0.18;
      noteGain.gain.setValueAtTime(0.0001, start);
      noteGain.gain.linearRampToValueAtTime(peak, start + 0.006);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(noteGain);
      noteGain.connect(dest);

      osc.onended = () => {
        try {
          osc.disconnect();
          noteGain.disconnect();
        } catch {
          // ignore
        }
      };

      osc.start(start);
      osc.stop(end + 0.012);
    }
  }

  private playNoiseBurst(
    ctx: AudioContext,
    duration: number,
    volume: number,
  ): void {
    const dest = this.seMasterGain;
    if (!dest) return;

    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const noteGain = ctx.createGain();
    const now = ctx.currentTime;
    noteGain.gain.setValueAtTime(volume, now);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(noteGain);
    noteGain.connect(dest);

    source.onended = () => {
      try {
        source.disconnect();
        noteGain.disconnect();
      } catch {
        // ignore
      }
    };

    source.start(now);
    source.stop(now + duration + 0.012);
  }

  private startTrackWithFadeIn(track: BgmTrack): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    if (this.failedTracks.has(track)) return;

    try {
      const audio = new Audio(BGM_PATHS[track]);
      audio.loop = true;
      audio.volume = 0;
      audio.onerror = () => {
        this.failedTracks.add(track);
        this.pendingPlay = false;
        if (this.bgmAudio === audio) {
          this.bgmAudio = null;
        }
      };

      this.bgmAudio = audio;
      const playPromise = audio.play();

      const beginFadeIn = () => {
        this.pendingPlay = false;
        const targetVol = calculateEffectiveBgmGain(
          track,
          this.bgmVolume,
          this.bgmEnabled,
        );
        this.fadeVolume(audio, 0, targetVol, BGM_FADE_DURATION_MS);
      };

      if (playPromise && typeof playPromise.then === 'function') {
        playPromise.then(beginFadeIn).catch(() => {
          // 自動再生制限時は安全に保留し、次回操作で再開
          this.pendingPlay = true;
        });
      } else {
        beginFadeIn();
      }
    } catch {
      this.pendingPlay = false;
    }
  }

  private fadeOutAndStop(
    audio: HTMLAudioElement | null,
    durationMs: number,
  ): void {
    if (!audio) return;
    const startVol = audio.volume;
    if (startVol <= 0.001) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore
      }
      return;
    }
    this.fadeVolume(audio, startVol, 0, durationMs, () => {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore
      }
    });
  }

  private fadeVolume(
    audio: HTMLAudioElement,
    from: number,
    to: number,
    durationMs: number,
    onDone?: () => void,
  ): void {
    const steps = 10;
    const stepMs = Math.max(15, Math.floor(durationMs / steps));
    let currentStep = 0;

    const timer = setInterval(() => {
      currentStep += 1;
      const ratio = Math.min(1, currentStep / steps);
      try {
        audio.volume = Math.max(0, Math.min(1, from + (to - from) * ratio));
      } catch {
        // ignore
      }
      if (ratio >= 1) {
        clearInterval(timer);
        this.fadeIntervals.delete(timer);
        onDone?.();
      }
    }, stepMs);

    this.fadeIntervals.add(timer);
  }
}

export const audioV2 = new AudioManagerV2();
