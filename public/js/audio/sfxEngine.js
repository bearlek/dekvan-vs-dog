function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Procedural Web Audio synthesizer for motorbike engine rev, bark pops,
 * skills (Leap, Wheelie, Superman), countdown beeps, and win/lose jingles.
 */
export class SfxEngine {
  constructor() {
    this._ctx = null;
    this._masterGain = null;
    this._muted = false;
    this._audioMode = 'speaker'; // 'speaker' | 'headphone'

    this._engineOsc = null;
    this._engineSubOsc = null;
    this._engineFilter = null;
    this._engineGain = null;
    this._engineActive = false;
    this._lastSpeedRatio = 0;
    this._lastIsRacing = false;
  }

  _ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this._ctx || this._ctx.state === 'closed') {
      try {
        this._ctx = new AudioCtx();
        this._masterGain = this._ctx.createGain();
        this._masterGain.gain.value = this._muted ? 0 : 0.7;
        this._masterGain.connect(this._ctx.destination);
      } catch (_) {
        this._ctx = null;
        return null;
      }
    }

    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  _ensureEngineNodes() {
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return null;
    if (this._engineActive && this._engineOsc) return ctx;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 58;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 29;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    filter.Q.value = 2.2;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;

    osc.connect(filter);
    subOsc.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(this._masterGain);

    osc.start();
    subOsc.start();

    this._engineOsc = osc;
    this._engineSubOsc = subOsc;
    this._engineFilter = filter;
    this._engineGain = engineGain;
    this._engineActive = true;
    return ctx;
  }

  setAudioMode(mode) {
    if (mode !== 'speaker' && mode !== 'headphone') return;
    this._audioMode = mode;
    this._applyEngineGain();
  }

  getAudioMode() {
    return this._audioMode;
  }

  setMuted(muted) {
    this._muted = Boolean(muted);
    if (this._ctx && this._masterGain) {
      this._masterGain.gain.setTargetAtTime(
        this._muted ? 0 : 0.7,
        this._ctx.currentTime,
        0.02
      );
    }
    this._applyEngineGain();
  }

  isMuted() {
    return this._muted;
  }

  updateEngine(speedRatio = 0, isRacing = false) {
    this._lastSpeedRatio = clamp(Number(speedRatio) || 0, 0, 1.5);
    this._lastIsRacing = Boolean(isRacing);

    const shouldPlayEngine =
      this._lastIsRacing && !this._muted && this._audioMode === 'headphone';

    if (!shouldPlayEngine && !this._engineActive) {
      return;
    }

    const ctx = shouldPlayEngine ? this._ensureEngineNodes() : this._ctx;
    if (!ctx || !this._engineActive) return;

    const now = ctx.currentTime;
    const baseFreq = 56 + this._lastSpeedRatio * 118;
    const filterFreq = 320 + this._lastSpeedRatio * 780;

    this._engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this._engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.05);
    this._engineFilter.frequency.setTargetAtTime(filterFreq, now, 0.05);
    this._applyEngineGain();
  }

  _applyEngineGain() {
    if (!this._ctx || !this._engineGain) return;
    const now = this._ctx.currentTime;
    const shouldPlay =
      this._lastIsRacing && !this._muted && this._audioMode === 'headphone';
    const targetGain = shouldPlay
      ? 0.06 + clamp(this._lastSpeedRatio, 0, 1) * 0.1
      : 0;
    this._engineGain.gain.setTargetAtTime(targetGain, now, 0.04);
  }

  playCountdown(n) {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;

    const isGo = n === 0 || n === 'GO' || n === 'go';
    const now = ctx.currentTime;

    if (isGo) {
      this._playTone(ctx, 660, 'triangle', now, 0.12, 0.24);
      this._playTone(ctx, 990, 'triangle', now + 0.09, 0.24, 0.28);
    } else {
      this._playTone(ctx, 520, 'sine', now, 0.14, 0.22);
    }
  }

  playBark(isCombo = false) {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isCombo ? 410 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isCombo ? 0.34 : 0.28, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(this._masterGain);
    osc.start(now);
    osc.stop(now + 0.11);

    this._playNoiseBurst(ctx, now, 0.065, 950, 0.16);

    if (isCombo) {
      this._playTone(ctx, 660, 'sine', now + 0.01, 0.08, 0.15);
      this._playTone(ctx, 880, 'sine', now + 0.05, 0.11, 0.15);
    }
  }

  playLeap() {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(720, now + 0.18);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this._masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  playWheelie() {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this._masterGain);
    osc.start(now);
    osc.stop(now + 0.33);
  }

  playSuperman() {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;
    const now = ctx.currentTime;
    this._playTone(ctx, 520, 'triangle', now, 0.09, 0.18);
    this._playTone(ctx, 780, 'triangle', now + 0.06, 0.14, 0.2);
  }

  playResult(won) {
    if (this._muted) return;
    const ctx = this._ensureContext();
    if (!ctx || !this._masterGain) return;

    this.updateEngine(0, false);

    const now = ctx.currentTime;
    const notes = won
      ? [
          { freq: 523.25, delay: 0, dur: 0.12 },
          { freq: 659.25, delay: 0.1, dur: 0.12 },
          { freq: 783.99, delay: 0.2, dur: 0.14 },
          { freq: 1046.5, delay: 0.32, dur: 0.32 },
        ]
      : [
          { freq: 392.0, delay: 0, dur: 0.16 },
          { freq: 369.99, delay: 0.16, dur: 0.16 },
          { freq: 349.23, delay: 0.32, dur: 0.18 },
          { freq: 293.66, delay: 0.5, dur: 0.36 },
        ];

    for (const note of notes) {
      this._playTone(
        ctx,
        note.freq,
        won ? 'triangle' : 'sawtooth',
        now + note.delay,
        note.dur,
        won ? 0.22 : 0.14
      );
    }
  }

  _playTone(ctx, freq, type, startTime, duration, peakGain) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(this._masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  _playNoiseBurst(ctx, startTime, duration, centerFreq, peakGain) {
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = centerFreq;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this._masterGain);
    src.start(startTime);
    src.stop(startTime + duration + 0.01);
  }
}
