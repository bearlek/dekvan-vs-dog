const DEFAULT_THRESHOLDS = Object.freeze({
  noiseFloor: 0.008,
  dekVanThreshold: 0.0225,
  dekVanPeak: 0.094,
  dekVanLoudThreshold: 0.056,
  barkThreshold: 0.03,
  barkComboThreshold: 0.065,
  barkCooldownMs: 180,
});

const HPF_HZ = 200;
const LPF_HZ = 3000;
const ANALYSER_FFT_SIZE = 1024;
const SUSTAIN_RAMP_SEC = 2.2;
const SUSTAIN_DECAY_SEC = 0.65;
const MAX_COMBO_STACKS = 5;
const DEKVAN_VOICE_GAIN = 3;
const DEKVAN_BAR_DRAIN_PER_SEC = 0.38;
const DEKVAN_BAR_SIM_FILL_PER_SEC = 2.0;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function computeRms(analyser, floatBuf, byteBuf) {
  if (!analyser) return 0;
  if (typeof analyser.getFloatTimeDomainData === 'function') {
    analyser.getFloatTimeDomainData(floatBuf);
    let sumSq = 0;
    for (let i = 0; i < floatBuf.length; i += 1) {
      const sample = floatBuf[i];
      sumSq += sample * sample;
    }
    return Math.sqrt(sumSq / floatBuf.length);
  }
  analyser.getByteTimeDomainData(byteBuf);
  let sumSq = 0;
  for (let i = 0; i < byteBuf.length; i += 1) {
    const sample = (byteBuf[i] - 128) / 128;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / byteBuf.length);
}

/**
 * Web Audio microphone capture and voice/sound feature detector for v2:
 * - Dek Van: sustained revving + loud Superman threshold
 * - Soi Dog: lowered bark onset threshold + loudness combo line (0..5 stacks)
 */
export class MicEngine {
  constructor(initialThresholds = {}) {
    this._thresholds = { ...DEFAULT_THRESHOLDS };
    this.setThresholds(initialThresholds);

    this._audioCtx = null;
    this._stream = null;
    this._source = null;
    this._highpass = null;
    this._lowpass = null;
    this._analyser = null;
    this._rawAnalyser = null;
    this._floatBuf = null;
    this._rawFloatBuf = null;
    this._byteBuf = null;

    this._rafId = null;
    this._lastFrameTs = 0;
    this._micActive = false;

    this._simDekVan = false;
    this._simDekVanLoud = false;
    this._simBarkSpikeUntil = 0;
    this._simBarkLevel = 0;
    this._simBarkPendingFrame = false;

    this._dekVanBar = 0;
    this._dekVanActive = false;
    this._dekVanLoud = false;
    this._prevFilteredRms = 0;
    this._barkArmed = true;
    this._lastMicBarkTs = 0;

    this._metrics = {
      rawRms: 0,
      filteredRms: 0,
      dekVanRms: 0,
      normalizedLevel: 0,
      dekVanNormalizedLevel: 0,
      dekVanGain: DEKVAN_VOICE_GAIN,
      dekVanActive: false,
      dekVanLoud: false,
      dekVanSustainPct: 0,
      barkDetected: false,
      barkCount: 0,
      isCombo: false,
      comboStacks: 0,
      comboBarkCount: 0,
    };

    this._dekVanListeners = new Set();
    this._barkListeners = new Set();
    this._frameListeners = new Set();
  }

  async start() {
    if (this._micActive) {
      await this.resumeIfSuspended();
      return;
    }

    if (!navigator?.mediaDevices?.getUserMedia) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการใช้งานไมโครโฟน (getUserMedia)');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('เบราว์เซอร์นี้ไม่รองรับ Web Audio API');
      }

      if (!this._audioCtx || this._audioCtx.state === 'closed') {
        this._audioCtx = new AudioCtx();
      }
      await this.resumeIfSuspended();

      const source = this._audioCtx.createMediaStreamSource(stream);

      const highpass = this._audioCtx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = HPF_HZ;
      highpass.Q.value = 0.707;

      const lowpass = this._audioCtx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = LPF_HZ;
      lowpass.Q.value = 0.707;

      const analyser = this._audioCtx.createAnalyser();
      analyser.fftSize = ANALYSER_FFT_SIZE;
      analyser.smoothingTimeConstant = 0.2;

      const rawAnalyser = this._audioCtx.createAnalyser();
      rawAnalyser.fftSize = ANALYSER_FFT_SIZE;
      rawAnalyser.smoothingTimeConstant = 0.2;

      source.connect(rawAnalyser);
      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(analyser);

      this._stream = stream;
      this._source = source;
      this._highpass = highpass;
      this._lowpass = lowpass;
      this._analyser = analyser;
      this._rawAnalyser = rawAnalyser;
      this._floatBuf = new Float32Array(analyser.fftSize);
      this._rawFloatBuf = new Float32Array(rawAnalyser.fftSize);
      this._byteBuf = new Uint8Array(analyser.fftSize);
      this._micActive = true;

      this._ensureLoop();
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop());
      throw err;
    }
  }

  stop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    if (this._source) {
      try {
        this._source.disconnect();
      } catch (_) {}
      this._source = null;
    }
    if (this._highpass) {
      try {
        this._highpass.disconnect();
      } catch (_) {}
      this._highpass = null;
    }
    if (this._lowpass) {
      try {
        this._lowpass.disconnect();
      } catch (_) {}
      this._lowpass = null;
    }

    this._analyser = null;
    this._rawAnalyser = null;

    if (this._stream) {
      this._stream.getTracks().forEach((track) => track.stop());
      this._stream = null;
    }

    this._micActive = false;
    this._dekVanBar = 0;
    this._dekVanActive = false;
    this._dekVanLoud = false;
    this._simDekVan = false;
    this._simDekVanLoud = false;
    this._lastFrameTs = 0;

    if (this._metrics.dekVanActive || this._metrics.dekVanLoud) {
      this._metrics.dekVanActive = false;
      this._metrics.dekVanLoud = false;
      this._emitDekVanChange(false, false);
    }
    this._metrics.rawRms = 0;
    this._metrics.filteredRms = 0;
    this._metrics.dekVanRms = 0;
    this._metrics.normalizedLevel = 0;
    this._metrics.dekVanNormalizedLevel = 0;
    this._metrics.barkDetected = false;
  }

  async resumeIfSuspended() {
    if (this._audioCtx && this._audioCtx.state === 'suspended') {
      await this._audioCtx.resume();
    }
  }

  isRunning() {
    return this._micActive;
  }

  setThresholds(partial = {}) {
    if (!partial || typeof partial !== 'object') return this.getThresholds();
    const next = { ...this._thresholds };
    if (Number.isFinite(partial.noiseFloor)) {
      next.noiseFloor = clamp(partial.noiseFloor, 0.001, 0.3);
    }
    if (Number.isFinite(partial.dekVanThreshold)) {
      next.dekVanThreshold = clamp(partial.dekVanThreshold, 0.004, 0.6);
    }
    if (Number.isFinite(partial.dekVanPeak)) {
      next.dekVanPeak = clamp(partial.dekVanPeak, 0.015, 1.0);
    }
    if (Number.isFinite(partial.dekVanLoudThreshold)) {
      next.dekVanLoudThreshold = clamp(partial.dekVanLoudThreshold, 0.01, 0.8);
    }
    if (Number.isFinite(partial.barkThreshold)) {
      next.barkThreshold = clamp(partial.barkThreshold, 0.004, 0.6);
    }
    if (Number.isFinite(partial.barkComboThreshold)) {
      next.barkComboThreshold = clamp(partial.barkComboThreshold, 0.012, 0.8);
    }
    if (Number.isFinite(partial.barkCooldownMs)) {
      next.barkCooldownMs = clamp(partial.barkCooldownMs, 50, 1000);
    }
    // Keep high lines above base lines
    if (next.barkComboThreshold < next.barkThreshold + 0.008) {
      next.barkComboThreshold = clamp(next.barkThreshold + 0.02, 0.015, 0.95);
    }
    if (next.dekVanLoudThreshold < next.dekVanThreshold + 0.008) {
      next.dekVanLoudThreshold = clamp(next.dekVanThreshold + 0.025, 0.015, 0.95);
    }
    this._thresholds = next;
    return this.getThresholds();
  }

  getThresholds() {
    return { ...this._thresholds };
  }

  getMetrics() {
    return { ...this._metrics };
  }

  resetStats() {
    this._lastMicBarkTs = 0;
    this._dekVanBar = 0;
    this._dekVanActive = false;
    this._dekVanLoud = false;
    this._metrics.barkDetected = false;
    this._metrics.barkCount = 0;
    this._metrics.isCombo = false;
    this._metrics.comboStacks = 0;
    this._metrics.comboBarkCount = 0;
    this._metrics.dekVanSustainPct = 0;
    this._metrics.dekVanNormalizedLevel = 0;
    this._syncDekVanState();
  }

  onDekVanChange(cb) {
    if (typeof cb !== 'function') return () => {};
    this._dekVanListeners.add(cb);
    return () => this._dekVanListeners.delete(cb);
  }

  onBark(cb) {
    if (typeof cb !== 'function') return () => {};
    this._barkListeners.add(cb);
    return () => this._barkListeners.delete(cb);
  }

  onFrame(cb) {
    if (typeof cb !== 'function') return () => {};
    this._frameListeners.add(cb);
    return () => this._frameListeners.delete(cb);
  }

  /**
   * Toggle simulated sustained "แง๊นนน" input (normal or loud Superman pose).
   */
  setSimulatedDekVan(active, loud = false) {
    const nextActive = Boolean(active);
    const nextLoud = nextActive && Boolean(loud);
    if (this._simDekVan === nextActive && this._simDekVanLoud === nextLoud) {
      return;
    }
    this._simDekVan = nextActive;
    this._simDekVanLoud = nextLoud;
    this._ensureLoop();
    this._syncDekVanState();
  }

  /**
   * Trigger a simulated percussive "โฮ่ง!" bark (normal or loud combo).
   */
  triggerSimulatedBark(isCombo = false) {
    const nowMs = performance.now();
    const hitCombo = Boolean(isCombo);
    this._simBarkLevel = hitCombo
      ? Math.max(this._thresholds.barkComboThreshold * 1.25, 0.11)
      : Math.max(this._thresholds.barkThreshold * 1.35, 0.045);
    this._simBarkSpikeUntil = nowMs + 110;
    this._simBarkPendingFrame = true;
    this._recordBark(nowMs, this._simBarkLevel, true, hitCombo);
    this._ensureLoop();
  }

  _ensureLoop() {
    if (this._rafId !== null) return;
    this._lastFrameTs = performance.now();
    const tick = (nowMs) => {
      this._rafId = requestAnimationFrame(tick);
      this._processFrame(nowMs);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _processFrame(nowMs) {
    const dtSec =
      this._lastFrameTs > 0
        ? clamp((nowMs - this._lastFrameTs) / 1000, 0.001, 0.1)
        : 1 / 60;
    this._lastFrameTs = nowMs;

    let rawRms = 0;
    let micFilteredRms = 0;

    if (this._micActive && this._analyser && this._rawAnalyser) {
      rawRms = computeRms(this._rawAnalyser, this._rawFloatBuf, this._byteBuf);
      micFilteredRms = computeRms(this._analyser, this._floatBuf, this._byteBuf);
    }

    const {
      noiseFloor,
      dekVanThreshold,
      dekVanPeak,
      dekVanLoudThreshold,
      barkThreshold,
      barkComboThreshold,
      barkCooldownMs,
    } = this._thresholds;

    let filteredRms = micFilteredRms;
    // Apply 3x voice gain multiplier above noise floor for Dek Van only
    const micDekVanRms =
      micFilteredRms > noiseFloor
        ? noiseFloor + (micFilteredRms - noiseFloor) * DEKVAN_VOICE_GAIN
        : micFilteredRms;
    let dekVanRms = micDekVanRms;

    if (this._simDekVan) {
      const jitter = 0.94 + Math.sin(nowMs * 0.04) * 0.06;
      const simLevel = this._simDekVanLoud
        ? Math.max(dekVanLoudThreshold * 1.25, 0.09) * jitter
        : clamp(
            (dekVanThreshold + dekVanLoudThreshold) * 0.52,
            dekVanThreshold * 1.35,
            dekVanLoudThreshold * 0.86
          ) * jitter;
      dekVanRms = Math.max(dekVanRms, simLevel);
      filteredRms = Math.max(filteredRms, simLevel);
      rawRms = Math.max(rawRms, simLevel * 1.1);
    }
    if (nowMs < this._simBarkSpikeUntil) {
      const decay = (this._simBarkSpikeUntil - nowMs) / 110;
      const spike = this._simBarkLevel * decay;
      filteredRms = Math.max(filteredRms, spike);
      rawRms = Math.max(rawRms, spike * 1.15);
    }

    const meterMax = Math.max(
      0.02,
      dekVanPeak,
      dekVanLoudThreshold * 1.25,
      barkComboThreshold * 1.25
    );
    const span = Math.max(0.01, meterMax - noiseFloor);
    const normalizedLevel = clamp((filteredRms - noiseFloor) / span, 0, 1);

    // Dek Van voice bar: gradually drains when quiet, refills when shouting
    const whiteRatio = clamp((dekVanThreshold - noiseFloor) / span, 0.04, 0.92);
    const redRatio = clamp(
      (dekVanLoudThreshold - noiseFloor) / span,
      whiteRatio + 0.06,
      0.96
    );
    const instantDekVan = clamp((micDekVanRms - noiseFloor) / span, 0, 1.5);

    if (this._micActive && micDekVanRms >= dekVanThreshold * 0.65) {
      this._dekVanBar = clamp(
        this._dekVanBar + (0.45 + instantDekVan * 1.35) * dtSec,
        0,
        1
      );
    } else if (this._simDekVan) {
      const simCap = this._simDekVanLoud
        ? 1.0
        : clamp((whiteRatio + redRatio) * 0.52, whiteRatio + 0.08, redRatio - 0.06);
      if (this._dekVanBar < simCap) {
        this._dekVanBar = Math.min(
          simCap,
          this._dekVanBar + DEKVAN_BAR_SIM_FILL_PER_SEC * dtSec
        );
      } else {
        this._dekVanBar = Math.max(
          simCap,
          this._dekVanBar - DEKVAN_BAR_DRAIN_PER_SEC * dtSec
        );
      }
    } else {
      this._dekVanBar = Math.max(
        0,
        this._dekVanBar - DEKVAN_BAR_DRAIN_PER_SEC * dtSec
      );
    }

    const dekVanNormalizedLevel = this._dekVanBar;

    // Drive active + loud Superman states from the draining/refilling bar
    this._dekVanActive = this._dekVanActive
      ? this._dekVanBar >= whiteRatio * 0.85
      : this._dekVanBar >= whiteRatio;
    this._dekVanLoud =
      this._dekVanActive &&
      (this._dekVanLoud
        ? this._dekVanBar >= redRatio * 0.9
        : this._dekVanBar >= redRatio);

    this._metrics.rawRms = rawRms;
    this._metrics.filteredRms = filteredRms;
    this._metrics.dekVanRms = dekVanRms;
    this._metrics.normalizedLevel = normalizedLevel;
    this._metrics.dekVanNormalizedLevel = dekVanNormalizedLevel;

    this._syncDekVanState();

    // Update Dek Van sustain percentage (0-100%)
    if (this._metrics.dekVanActive) {
      this._metrics.dekVanSustainPct = clamp(
        this._metrics.dekVanSustainPct + (dtSec / SUSTAIN_RAMP_SEC) * 100,
        0,
        100
      );
    } else {
      this._metrics.dekVanSustainPct = clamp(
        this._metrics.dekVanSustainPct - (dtSec / SUSTAIN_DECAY_SEC) * 100,
        0,
        100
      );
    }

    let barkDetectedThisFrame = false;
    if (this._simBarkPendingFrame) {
      barkDetectedThisFrame = true;
      this._simBarkPendingFrame = false;
    }

    // Mic bark onset detection (lowered ceiling + loudness combo line)
    if (this._micActive) {
      if (filteredRms < barkThreshold * 0.65) {
        this._barkArmed = true;
      }
      const delta = filteredRms - this._prevFilteredRms;
      const hasOnsetSpike =
        this._barkArmed || delta >= Math.max(0.005, barkThreshold * 0.2);
      if (
        filteredRms >= barkThreshold &&
        hasOnsetSpike &&
        nowMs - this._lastMicBarkTs >= barkCooldownMs
      ) {
        this._lastMicBarkTs = nowMs;
        this._barkArmed = false;
        const isCombo = filteredRms >= barkComboThreshold;
        this._recordBark(nowMs, filteredRms, false, isCombo);
        barkDetectedThisFrame = true;
      }
    }

    this._metrics.barkDetected = barkDetectedThisFrame;
    this._prevFilteredRms = filteredRms;

    const snapshot = this.getMetrics();
    for (const cb of this._frameListeners) {
      try {
        cb(snapshot);
      } catch (err) {
        console.error('[MicEngine] onFrame listener error:', err);
      }
    }
  }

  _syncDekVanState() {
    const nextActive = this._dekVanActive;
    const nextLoud = nextActive && this._dekVanLoud;
    if (
      nextActive !== this._metrics.dekVanActive ||
      nextLoud !== this._metrics.dekVanLoud
    ) {
      this._metrics.dekVanActive = nextActive;
      this._metrics.dekVanLoud = nextLoud;
      this._emitDekVanChange(nextActive, nextLoud);
    }
  }

  _emitDekVanChange(active, loud) {
    for (const cb of this._dekVanListeners) {
      try {
        cb(active, loud);
      } catch (err) {
        console.error('[MicEngine] onDekVanChange listener error:', err);
      }
    }
  }

  _recordBark(nowMs, level, simulated, explicitCombo = null) {
    const isCombo =
      explicitCombo !== null
        ? Boolean(explicitCombo)
        : level >= this._thresholds.barkComboThreshold;

    if (isCombo) {
      this._metrics.comboStacks = Math.min(
        MAX_COMBO_STACKS,
        this._metrics.comboStacks + 1
      );
      this._metrics.comboBarkCount += 1;
    }

    this._metrics.barkDetected = true;
    this._metrics.barkCount += 1;
    this._metrics.isCombo = isCombo;

    const eventData = {
      timestamp: nowMs,
      count: this._metrics.barkCount,
      isCombo,
      comboStacks: this._metrics.comboStacks,
      level,
      simulated,
    };

    for (const cb of this._barkListeners) {
      try {
        cb(eventData);
      } catch (err) {
        console.error('[MicEngine] onBark listener error:', err);
      }
    }
  }
}
