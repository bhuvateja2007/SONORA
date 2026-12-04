import { AppSoundSettings, Track } from '../types/music';
import { AudioMetricsSnapshot, computeAudioTelemetry } from '../utils/motionSystem';

export const DEFAULT_APP_SOUND_SETTINGS: AppSoundSettings = {
  musicVolume: 0.75,
  gaplessPlayback: true,
  streamQuality: 'lossless',
  notificationSoundsEnabled: true,
  notificationVolume: 0.45,
  interactionSoundsEnabled: false,
  interactionVolume: 0.3,
  startupSoundEnabled: false,
  startupVolume: 0.4,
};

/**
 * SONORA — Personal Audio & DSP Engine (Phase 2 & Phase 3)
 * - Unwanted demo oscillator music generator (`startSynthForTrack`) has been removed.
 * - Music playback strictly plays real imported or authorized audio files (`track.audioUrl`)
 *   through the 5-band parametric EQ, noise-reduction stage, and spatial stereo widener.
 * - Provides 4 strictly separate, independently configurable audio channels:
 *   1. Music Playback
 *   2. Application Notification Sounds (never mixed into the music playlist)
 *   3. Interface Interaction Sounds
 *   4. Optional Startup Sound
 */
class SonoraAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  private noiseHighpass: BiquadFilterNode | null = null;
  private noiseLowpass: BiquadFilterNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private spatialSplitter: ChannelSplitterNode | null = null;
  private spatialDelay: DelayNode | null = null;
  private spatialWetGain: GainNode | null = null;
  private spatialDryGain: GainNode | null = null;
  private spatialMerger: ChannelMergerNode | null = null;
  private analyser: AnalyserNode | null = null;

  // Real audio element for personal music files & streams
  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private onDurationResolvedCb: ((trackId: string, durationSec: number) => void) | null = null;
  private onPlaybackErrorCb: ((trackId: string, reason: string) => void) | null = null;
  private onBufferingChangeCb: ((trackId: string, isBuffering: boolean) => void) | null = null;

  private currentTrack: Track | null = null;
  private playAttemptSeq = 0;
  private isPlaying = false;
  private isBufferingState = false;
  private volume = 0.75;
  private spatialOn = true;
  private noiseReductionOn = false;
  private bypassDsp = false;
  private eqGains: number[] = [1.5, 0.5, 0, 2.0, 1.5];

  // Independent Application Sound Settings (never mixed into music playlists)
  private soundSettings: AppSoundSettings = { ...DEFAULT_APP_SOUND_SETTINGS };

  public setPlaybackCallbacks(callbacks: {
    onDurationResolved?: (trackId: string, durationSec: number) => void;
    onPlaybackError?: (trackId: string, reason: string) => void;
    onBufferingChange?: (trackId: string, isBuffering: boolean) => void;
  }) {
    this.onDurationResolvedCb = callbacks.onDurationResolved ?? null;
    this.onPlaybackErrorCb = callbacks.onPlaybackError ?? null;
    this.onBufferingChangeCb = callbacks.onBufferingChange ?? null;
  }

  private ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();

    // Noise-reduction stage (high-pass rumble filter + low-pass hiss roll-off + dynamics compressor)
    this.noiseHighpass = this.ctx.createBiquadFilter();
    this.noiseHighpass.type = 'highpass';
    this.noiseHighpass.frequency.value = 18;
    this.noiseHighpass.Q.value = 0.707;

    this.noiseLowpass = this.ctx.createBiquadFilter();
    this.noiseLowpass.type = 'lowpass';
    this.noiseLowpass.frequency.value = 20000;
    this.noiseLowpass.Q.value = 0.707;

    this.compressorNode = this.ctx.createDynamicsCompressor();
    this.compressorNode.threshold.value = -24;
    this.compressorNode.knee.value = 18;
    this.compressorNode.ratio.value = 2.5;
    this.compressorNode.attack.value = 0.008;
    this.compressorNode.release.value = 0.18;

    // 5-band EQ
    const freqs = [60, 230, 910, 3600, 14000];
    this.eqNodes = freqs.map((freq, idx) => {
      const filter = this.ctx!.createBiquadFilter();
      filter.type = idx === 0 ? 'lowshelf' : idx === freqs.length - 1 ? 'highshelf' : 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.1;
      filter.gain.value = this.bypassDsp ? 0 : this.eqGains[idx] ?? 0;
      return filter;
    });

    this.noiseHighpass.connect(this.noiseLowpass);
    this.noiseLowpass.connect(this.compressorNode);
    this.compressorNode.connect(this.eqNodes[0]);

    for (let i = 0; i < this.eqNodes.length - 1; i++) {
      this.eqNodes[i].connect(this.eqNodes[i + 1]);
    }

    // Spatial Stereo Widener (Haas micro-delay + cross-blend)
    this.spatialDryGain = this.ctx.createGain();
    this.spatialWetGain = this.ctx.createGain();
    this.spatialSplitter = this.ctx.createChannelSplitter(2);
    this.spatialMerger = this.ctx.createChannelMerger(2);
    this.spatialDelay = this.ctx.createDelay(0.1);
    this.spatialDelay.delayTime.value = 0.014;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.82;

    const lastEq = this.eqNodes[this.eqNodes.length - 1];
    lastEq.connect(this.spatialDryGain);
    lastEq.connect(this.spatialSplitter);

    this.spatialSplitter.connect(this.spatialDelay, 1);
    this.spatialSplitter.connect(this.spatialMerger, 0, 0);
    this.spatialDelay.connect(this.spatialMerger, 0, 1);
    this.spatialMerger.connect(this.spatialWetGain);

    this.spatialDryGain.connect(this.masterGain);
    this.spatialWetGain.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.applyDspChainState();
  }

  private applyDspChainState() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // EQ gains (0 dB flat when bypassed)
    this.eqNodes.forEach((node, idx) => {
      const targetGain = this.bypassDsp ? 0 : this.eqGains[idx] ?? 0;
      node.gain.setTargetAtTime(targetGain, now, 0.03);
    });

    // Noise reduction filters
    if (this.noiseHighpass && this.noiseLowpass && this.compressorNode) {
      const activeNr = this.noiseReductionOn && !this.bypassDsp;
      this.noiseHighpass.frequency.setTargetAtTime(activeNr ? 75 : 18, now, 0.04);
      this.noiseLowpass.frequency.setTargetAtTime(activeNr ? 13500 : 20000, now, 0.04);
      this.compressorNode.ratio.setTargetAtTime(activeNr ? 4.0 : 1.5, now, 0.04);
    }

    // Spatial stereo widener
    if (this.spatialDryGain && this.spatialWetGain) {
      const activeSpatial = this.spatialOn && !this.bypassDsp;
      if (activeSpatial) {
        this.spatialDryGain.gain.setTargetAtTime(0.68, now, 0.04);
        this.spatialWetGain.gain.setTargetAtTime(0.42, now, 0.04);
      } else {
        this.spatialDryGain.gain.setTargetAtTime(1.0, now, 0.04);
        this.spatialWetGain.gain.setTargetAtTime(0.0, now, 0.04);
      }
    }
  }

  private stopMediaElement() {
    if (this.audioEl) {
      this.audioEl.pause();
    }
  }

  /**
   * Synchronously unlocks and resumes the Web Audio AudioContext and initializes
   * the HTMLAudioElement inside a direct user-gesture event handler (click/keydown)
   * before any asynchronous network requests execute.
   */
  public unlockOnUserGesture() {
    this.ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    this.ensureAudioElement();
  }

  private setBuffering(trackId: string | undefined, buffering: boolean) {
    this.isBufferingState = buffering;
    if (trackId) {
      this.onBufferingChangeCb?.(trackId, buffering);
    }
  }

  public isBuffering(): boolean {
    return this.isBufferingState;
  }

  private ensureAudioElement() {
    if (!this.ctx || !this.noiseHighpass) return;
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = 'auto';
      this.audioEl.muted = false;
      this.audioEl.volume = 1;
      const notifyResolvedDuration = () => {
        if (
          this.currentTrack &&
          this.audioEl &&
          Number.isFinite(this.audioEl.duration) &&
          this.audioEl.duration > 0
        ) {
          this.onDurationResolvedCb?.(this.currentTrack.id, Math.round(this.audioEl.duration));
        }
      };
      this.audioEl.onloadedmetadata = notifyResolvedDuration;
      this.audioEl.ondurationchange = notifyResolvedDuration;
      this.audioEl.onwaiting = () => {
        if (this.currentTrack) this.setBuffering(this.currentTrack.id, true);
      };
      this.audioEl.onstalled = () => {
        if (this.currentTrack && this.audioEl && this.audioEl.readyState < 3) {
          this.setBuffering(this.currentTrack.id, true);
        }
      };
      this.audioEl.oncanplay = () => {
        if (this.currentTrack) this.setBuffering(this.currentTrack.id, false);
      };
      this.audioEl.onplaying = () => {
        if (this.currentTrack) this.setBuffering(this.currentTrack.id, false);
      };
      this.audioEl.onerror = () => {
        if (!this.currentTrack) return;
        const srcAttr = this.audioEl?.getAttribute('src') || '';
        if (!srcAttr) return;
        const mediaErrCode = this.audioEl?.error?.code;
        const reason =
          mediaErrCode === 4
            ? 'This browser cannot natively decode this audio codec. Original file preserved without transcoding.'
            : mediaErrCode === 3
              ? 'Audio decoding error occurred while reading the media stream.'
              : 'Unable to load audio stream for playback.';
        this.isPlaying = false;
        this.setBuffering(this.currentTrack.id, false);
        this.onPlaybackErrorCb?.(this.currentTrack.id, reason);
      };
      this.mediaSource = this.ctx.createMediaElementSource(this.audioEl);
      this.mediaSource.connect(this.noiseHighpass);
    }
  }

  public async startTrack(
    track: Track | null,
    shouldPlay: boolean,
    seekSeconds = 0
  ): Promise<boolean> {
    const attemptId = ++this.playAttemptSeq;
    this.currentTrack = track;
    if (!track || !track.audioUrl || !shouldPlay) {
      this.pause();
      return false;
    }

    this.ensureContext();
    this.stopMediaElement();
    return this.startAudioElement(track.audioUrl, seekSeconds, track.id, attemptId);
  }

  private async startAudioElement(
    url: string,
    seekSeconds: number,
    trackId: string,
    attemptId: number
  ): Promise<boolean> {
    if (!this.ctx || !this.noiseHighpass) return false;
    this.ensureAudioElement();
    if (!this.audioEl) return false;

    this.audioEl.muted = false;
    this.audioEl.volume = 1;
    this.setBuffering(trackId, true);

    // Resume Web Audio Context concurrently without blocking HTMLAudioElement.play()
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    const currentSrcAttr = this.audioEl.getAttribute('src') || '';
    const srcChanged = currentSrcAttr !== url && this.audioEl.src !== url;
    if (srcChanged) {
      this.audioEl.preload = 'auto';
      this.audioEl.src = url;
    }

    if (Number.isFinite(seekSeconds) && seekSeconds > 0) {
      const targetSeek = seekSeconds;
      if (this.audioEl.readyState >= 1) {
        try {
          this.audioEl.currentTime = targetSeek;
        } catch {
          // Ignore seek error
        }
      } else {
        const applyPendingSeek = () => {
          this.audioEl?.removeEventListener('loadedmetadata', applyPendingSeek);
          if (this.audioEl && attemptId === this.playAttemptSeq) {
            try {
              this.audioEl.currentTime = targetSeek;
            } catch {
              // Ignore seek error
            }
          }
        };
        this.audioEl.addEventListener('loadedmetadata', applyPendingSeek, { once: true });
      }
    } else if (seekSeconds === 0 && !srcChanged && this.audioEl.readyState >= 1) {
      try {
        this.audioEl.currentTime = 0;
      } catch {
        // Ignore seek error
      }
    }

    try {
      await this.audioEl.play();
      if (attemptId !== this.playAttemptSeq) {
        // Track was skipped or paused while this play promise resolved
        this.audioEl.pause();
        return false;
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.isPlaying = true;
      this.setBuffering(trackId, false);
      if (
        this.currentTrack &&
        Number.isFinite(this.audioEl.duration) &&
        this.audioEl.duration > 0
      ) {
        this.onDurationResolvedCb?.(this.currentTrack.id, Math.round(this.audioEl.duration));
      }
      return true;
    } catch (err) {
      if (attemptId !== this.playAttemptSeq) {
        this.setBuffering(trackId, false);
        return false;
      }
      const errName = (err as { name?: string })?.name || '';
      const errMsg = err instanceof Error ? err.message : 'Unable to start audio playback.';
      // Suppress transient AbortError when user rapidly skips tracks or pauses mid-load
      if (
        errName === 'AbortError' ||
        /interrupted by a call to pause/i.test(errMsg) ||
        /interrupted by a new load request/i.test(errMsg)
      ) {
        this.setBuffering(trackId, false);
        return false;
      }
      this.isPlaying = false;
      this.setBuffering(trackId, false);
      if (this.currentTrack && this.currentTrack.id === trackId) {
        this.onPlaybackErrorCb?.(this.currentTrack.id, errMsg);
      }
      return false;
    }
  }

  public pause() {
    this.playAttemptSeq += 1;
    this.isPlaying = false;
    this.setBuffering(this.currentTrack?.id, false);
    this.stopMediaElement();
  }

  public seek(seconds: number) {
    if (this.currentTrack?.audioUrl && this.audioEl) {
      try {
        this.audioEl.currentTime = Math.max(0, seconds);
      } catch {
        // Ignore if stream is not yet seekable
      }
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.soundSettings.musicVolume = this.volume;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  public updateSoundSettings(next: Partial<AppSoundSettings>) {
    this.soundSettings = { ...this.soundSettings, ...next };
    if (typeof next.musicVolume === 'number') {
      this.setVolume(next.musicVolume);
    }
  }

  public getSoundSettings(): AppSoundSettings {
    return { ...this.soundSettings };
  }

  /**
   * 2. Application Notification Sound Channel
   * Strictly isolated from the music player & listening analytics.
   */
  public playNotificationSound() {
    if (!this.soundSettings.notificationSoundsEnabled) return;
    const vol = Math.max(0, Math.min(1, this.soundSettings.notificationVolume));
    if (vol <= 0) return;

    if (this.soundSettings.customNotificationSoundDataUrl) {
      const customAudio = new Audio(this.soundSettings.customNotificationSoundDataUrl);
      customAudio.volume = vol;
      void customAudio.play().catch(() => {});
      return;
    }

    try {
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880, now + 0.08); // A5
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(vol * 0.16, now + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(env);
      env.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch {
      // Ignore if AudioContext not yet unlocked
    }
  }

  /**
   * 3. Interface Interaction Sound Channel
   * Strictly isolated from the music player & listening analytics.
   */
  public playInteractionSound() {
    if (!this.soundSettings.interactionSoundsEnabled) return;
    const vol = Math.max(0, Math.min(1, this.soundSettings.interactionVolume));
    if (vol <= 0) return;

    if (this.soundSettings.customInteractionSoundDataUrl) {
      const customAudio = new Audio(this.soundSettings.customInteractionSoundDataUrl);
      customAudio.volume = vol;
      void customAudio.play().catch(() => {});
      return;
    }

    try {
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(320, now);
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(vol * 0.1, now + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      osc.connect(env);
      env.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch {
      // Ignore
    }
  }

  /**
   * 4. Optional Startup Sound Channel
   * Strictly isolated from the music player & listening analytics.
   */
  public playStartupSound() {
    if (!this.soundSettings.startupSoundEnabled) return;
    const vol = Math.max(0, Math.min(1, this.soundSettings.startupVolume));
    if (vol <= 0) return;

    if (this.soundSettings.customStartupSoundDataUrl) {
      const customAudio = new Audio(this.soundSettings.customStartupSoundDataUrl);
      customAudio.volume = vol;
      void customAudio.play().catch(() => {});
      return;
    }

    try {
      this.ensureContext();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      [293.66, 440, 659.25].forEach((freq, idx) => {
        const osc = this.ctx!.createOscillator();
        const env = this.ctx!.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.05);
        env.gain.setValueAtTime(0.0001, now + idx * 0.05);
        env.gain.exponentialRampToValueAtTime(vol * 0.09, now + idx * 0.05 + 0.04);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
        osc.connect(env);
        env.connect(this.ctx!.destination);
        osc.start(now + idx * 0.05);
        osc.stop(now + 0.6);
      });
    } catch {
      // Ignore
    }
  }

  public setSpatial(enabled: boolean) {
    this.spatialOn = enabled;
    this.applyDspChainState();
  }

  public setNoiseReduction(enabled: boolean) {
    this.noiseReductionOn = enabled;
    this.applyDspChainState();
  }

  public setBypassDsp(bypass: boolean) {
    this.bypassDsp = bypass;
    this.applyDspChainState();
  }

  public setEQBand(index: number, gainDb: number) {
    this.eqGains[index] = gainDb;
    this.applyDspChainState();
  }

  public setAllEQBands(gains: number[]) {
    this.eqGains = [...gains];
    this.applyDspChainState();
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser || !this.isPlaying) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  public getTimeDomainData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser || !this.isPlaying) return false;
    this.analyser.getByteTimeDomainData(target);
    return true;
  }

  public getTelemetrySnapshot(): AudioMetricsSnapshot {
    const freqBuffer = new Uint8Array(new ArrayBuffer(32));
    const timeBuffer = new Uint8Array(new ArrayBuffer(32));
    const hasFreq = this.getFrequencyData(freqBuffer);
    const hasTime = this.getTimeDomainData(timeBuffer);

    return computeAudioTelemetry(
      hasFreq ? freqBuffer : new Uint8Array(0),
      hasTime ? timeBuffer : new Uint8Array(0),
      {
        isPlaying: this.isPlaying,
        eqGains: this.eqGains,
        spatialOn: this.spatialOn,
        noiseReductionOn: this.noiseReductionOn,
        bypassDsp: this.bypassDsp,
      }
    );
  }

  public getMediaCurrentTime(): number | null {
    if (this.currentTrack?.audioUrl && this.audioEl) {
      return this.audioEl.currentTime;
    }
    return null;
  }

  public getMediaDuration(): number | null {
    if (
      this.currentTrack?.audioUrl &&
      this.audioEl &&
      Number.isFinite(this.audioEl.duration) &&
      this.audioEl.duration > 0
    ) {
      return Math.round(this.audioEl.duration);
    }
    return null;
  }

  public isMediaEnded(): boolean {
    if (this.currentTrack?.audioUrl && this.audioEl) {
      return Boolean(this.audioEl.ended);
    }
    return false;
  }
}

export const audioEngine = new SonoraAudioEngine();
