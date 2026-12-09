const DEFAULT_THRESHOLDS = Object.freeze({
  noiseFloor: 0.015,
  dekVanThreshold: 0.06,
  dekVanPeak: 0.25,
  barkThreshold: 0.12,
  barkCooldownMs: 180,
});

const HPF_HZ = 200;
const LPF_HZ = 3000;
const ANALYSER_FFT_SIZE = 1024;
const SUSTAIN_RAMP_SEC = 2.2;
const SUSTAIN_DECAY_SEC = 0.65;
const RHYTHM_MIN_MS = 250;
const RHYTHM_MAX_MS = 670;
const RHYTHM_TOLERANCE = 0.20;
const RHYTHM_BREAK_MS = 1200;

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
 * Web Audio microphone capture and voice/sound feature detector for
 * Dek Van (sustained revving) and Soi Dog (percussive bark onset + rhythm).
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
    this._simBarkSpikeUntil = 0;
    this._simBarkLevel = 0;
    this._simBarkPendingFrame = false;

    this._micDekVanActive = false;
    this._prevFilteredRms = 0;
    this._barkArmed = true;
    this._lastMicBarkTs = 0;
    this._lastAnyBarkTs = 0;
    this._prevIntervalMs = 0;

    this._metrics = {
      rawRms: 0,
      filteredRms: 0,
      normalizedLevel: 0,
      dekVanActive: false,
      dekVanSustainPct: 0,
      barkDetected: false,
      barkCount: 0,
      barkIntervalMs: 0,
      isRhythmic: false,
      rhythmCombo: 0,
    };

    this._dekVanListeners = new Set();
    this._barkListeners = new Set();
    this._frameListeners = new Set();
  }

  /**
   * Request microphone permission and build the 200Hz-3000Hz bandpass analysis graph.
   */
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

  /**
   * Stop microphone tracks, disconnect audio nodes, and stop the processing loop.
   */
  stop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    if (this._source) {
      try {
        this._source.disconnect();
      } catch (_) {
        // Ignore already-disconnected errors.
      }
      this._source = null;
    }
    if (this._highpass) {
      try {
        this._highpass.disconnect();
      } catch (_) {
        // Ignore.
      }
      this._highpass = null;
    }
    if (this._lowpass) {
      try {
        this._lowpass.disconnect();
      } catch (_) {
        // Ignore.
      }
      this._lowpass = null;
    }

    this._analyser = null;
    this._rawAnalyser = null;

    if (this._stream) {
      this._stream.getTracks().forEach((track) => track.stop());
      this._stream = null;
    }

    this._micActive = false;
    this._micDekVanActive = false;
    this._simDekVan = false;
    this._lastFrameTs = 0;

    if (this._metrics.dekVanActive) {
      this._metrics.dekVanActive = false;
      this._emitDekVanChange(false);
    }
    this._metrics.rawRms = 0;
    this._metrics.filteredRms = 0;
    this._metrics.normalizedLevel = 0;
    this._metrics.barkDetected = false;
  }

  /**
   * Resume the AudioContext if mobile Safari/Chrome suspended it.
   */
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
      next.noiseFloor = clamp(partial.noiseFloor, 0.001, 0.5);
    }
    if (Number.isFinite(partial.dekVanThreshold)) {
      next.dekVanThreshold = clamp(partial.dekVanThreshold, 0.005, 0.8);
    }
    if (Number.isFinite(partial.dekVanPeak)) {
      next.dekVanPeak = clamp(partial.dekVanPeak, 0.02, 1.0);
    }
    if (Number.isFinite(partial.barkThreshold)) {
      next.barkThreshold = clamp(partial.barkThreshold, 0.01, 0.9);
    }
    if (Number.isFinite(partial.barkCooldownMs)) {
      next.barkCooldownMs = clamp(partial.barkCooldownMs, 50, 1000);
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
    this._lastAnyBarkTs = 0;
    this._prevIntervalMs = 0;
    this._metrics.barkDetected = false;
    this._metrics.barkCount = 0;
    this._metrics.barkIntervalMs = 0;
    this._metrics.isRhythmic = false;
    this._metrics.rhythmCombo = 0;
    this._metrics.dekVanSustainPct = 0;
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
   * Toggle simulated sustained "แง๊นนน" input for QA and mic-less play.
   */
  setSimulatedDekVan(active) {
    const next = Boolean(active);
    if (this._simDekVan === next) return;
    this._simDekVan = next;
    this._ensureLoop();
    this._syncDekVanState();
  }

  /**
   * Trigger a simulated percussive "โฮ่ง!" bark onset for QA and mic-less play.
   */
  triggerSimulatedBark() {
    const nowMs = performance.now();
    this._simBarkLevel = Math.max(this._thresholds.barkThreshold * 1.35, 0.22);
    this._simBarkSpikeUntil = nowMs + 110;
    this._simBarkPendingFrame = true;
    this._recordBark(nowMs, this._simBarkLevel, true);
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
    const dtSec = this._lastFrameTs > 0
      ? clamp((nowMs - this._lastFrameTs) / 1000, 0.001, 0.1)
      : 1 / 60;
    this._lastFrameTs = nowMs;

    let rawRms = 0;
    let filteredRms = 0;

    if (this._micActive && this._analyser && this._rawAnalyser) {
      rawRms = computeRms(this._rawAnalyser, this._rawFloatBuf, this._byteBuf);
      filteredRms = computeRms(this._analyser, this._floatBuf, this._byteBuf);
    }

    // Add synthetic meter signal when simulation buttons are used so meters stay responsive.
    if (this._simDekVan) {
      const jitter = 0.94 + Math.sin(nowMs * 0.04) * 0.06;
      const simLevel = Math.max(this._thresholds.dekVanPeak * 0.82, this._thresholds.dekVanThreshold * 1.6) * jitter;
      filteredRms = Math.max(filteredRms, simLevel);
      rawRms = Math.max(rawRms, simLevel * 1.1);
    }
    if (nowMs < this._simBarkSpikeUntil) {
      const decay = (this._simBarkSpikeUntil - nowMs) / 110;
      const spike = this._simBarkLevel * decay;
      filteredRms = Math.max(filteredRms, spike);
      rawRms = Math.max(rawRms, spike * 1.15);
    }

    const { noiseFloor, dekVanThreshold, dekVanPeak, barkThreshold, barkCooldownMs } = this._thresholds;
    const span = Math.max(0.02, dekVanPeak - noiseFloor);
    const normalizedLevel = clamp((filteredRms - noiseFloor) / span, 0, 1);

    // Dek Van sustain detection with hysteresis to prevent edge chatter.
    const releaseThreshold = dekVanThreshold * 0.75;
    if (this._micActive) {
      if (this._micDekVanActive) {
        this._micDekVanActive = filteredRms >= releaseThreshold;
      } else {
        this._micDekVanActive = filteredRms >= dekVanThreshold;
      }
    } else {
      this._micDekVanActive = false;
    }

    this._metrics.rawRms = rawRms;
    this._metrics.filteredRms = filteredRms;
    this._metrics.normalizedLevel = normalizedLevel;

    this._syncDekVanState();

    // Update Dek Van sustain percentage (0-100%).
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

    // Clear previous frame's barkDetected unless a simulated bark is waiting to be delivered on-frame.
    let barkDetectedThisFrame = false;
    if (this._simBarkPendingFrame) {
      barkDetectedThisFrame = true;
      this._simBarkPendingFrame = false;
    }

    // Mic bark onset detection.
    if (this._micActive) {
      if (filteredRms < barkThreshold * 0.65) {
        this._barkArmed = true;
      }
      const delta = filteredRms - this._prevFilteredRms;
      const hasOnsetSpike = this._barkArmed || delta >= Math.max(0.015, barkThreshold * 0.25);
      if (
        filteredRms >= barkThreshold &&
        hasOnsetSpike &&
        nowMs - this._lastMicBarkTs >= barkCooldownMs
      ) {
        this._lastMicBarkTs = nowMs;
        this._barkArmed = false;
        this._recordBark(nowMs, filteredRms, false);
        barkDetectedThisFrame = true;
      }
    }

    this._metrics.barkDetected = barkDetectedThisFrame;
    this._prevFilteredRms = filteredRms;

    // Reset rhythm streak if player stops barking for too long.
    if (
      this._lastAnyBarkTs > 0 &&
      nowMs - this._lastAnyBarkTs > RHYTHM_BREAK_MS &&
      (this._metrics.isRhythmic || this._metrics.rhythmCombo > 0)
    ) {
      this._metrics.isRhythmic = false;
      this._metrics.rhythmCombo = 0;
      this._prevIntervalMs = 0;
    }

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
    const nextActive = this._simDekVan || this._micDekVanActive;
    if (nextActive !== this._metrics.dekVanActive) {
      this._metrics.dekVanActive = nextActive;
      this._emitDekVanChange(nextActive);
    }
  }

  _emitDekVanChange(active) {
    for (const cb of this._dekVanListeners) {
      try {
        cb(active);
      } catch (err) {
        console.error('[MicEngine] onDekVanChange listener error:', err);
      }
    }
  }

  _recordBark(nowMs, level, simulated) {
    let intervalMs = 0;
    if (this._lastAnyBarkTs > 0) {
      intervalMs = Math.round(nowMs - this._lastAnyBarkTs);
    }
    this._lastAnyBarkTs = nowMs;

    let isRhythmic = false;
    let combo = this._metrics.rhythmCombo;

    if (intervalMs >= RHYTHM_MIN_MS && intervalMs <= RHYTHM_MAX_MS) {
      if (this._prevIntervalMs > 0) {
        const diff = Math.abs(intervalMs - this._prevIntervalMs);
        if (diff <= this._prevIntervalMs * RHYTHM_TOLERANCE) {
          combo += 1;
          isRhythmic = true;
        } else {
          combo = 1;
          isRhythmic = false;
        }
      } else {
        combo = 1;
        isRhythmic = false;
      }
      this._prevIntervalMs = intervalMs;
    } else {
      combo = 0;
      isRhythmic = false;
      this._prevIntervalMs = 0;
    }

    this._metrics.barkDetected = true;
    this._metrics.barkCount += 1;
    this._metrics.barkIntervalMs = intervalMs;
    this._metrics.isRhythmic = isRhythmic;
    this._metrics.rhythmCombo = combo;

    const eventData = {
      timestamp: nowMs,
      count: this._metrics.barkCount,
      intervalMs,
      isRhythmic,
      rhythmCombo: combo,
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
