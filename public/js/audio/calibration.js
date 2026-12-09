const STORAGE_KEY = 'dekvan_dog_calibration_v4';

const STEP_DURATIONS_MS = Object.freeze({
  silence: 2000,
  dekvan: 3000,
  dog: 6000,
});

const DEFAULT_PROFILE = Object.freeze({
  version: 4,
  noiseFloor: 0.008,
  dekVanThreshold: 0.0225,
  dekVanPeak: 0.094,
  dekVanLoudThreshold: 0.056,
  barkThreshold: 0.03,
  barkComboThreshold: 0.065,
  barkCooldownMs: 180,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function percentile(sortedValues, p) {
  if (!sortedValues.length) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.floor((sortedValues.length - 1) * p)
  );
  return sortedValues[idx];
}

/**
 * Manages 3-step microphone calibration (silence -> dekvan -> dog) and
 * localStorage persistence under STORAGE_KEY = 'dekvan_dog_calibration_v2'.
 */
export class CalibrationManager {
  static STORAGE_KEY = STORAGE_KEY;

  constructor() {
    this.STORAGE_KEY = STORAGE_KEY;
  }

  getDefaultProfile() {
    return { ...DEFAULT_PROFILE };
  }

  load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        ...DEFAULT_PROFILE,
        ...parsed,
      };
    } catch (_) {
      return null;
    }
  }

  save(profile) {
    const current = this.load() || this.getDefaultProfile();
    const merged = {
      ...current,
      ...(profile && typeof profile === 'object' ? profile : {}),
      version: 4,
      updatedAt: Date.now(),
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch (err) {
      console.warn('[CalibrationManager] Failed to save calibration profile:', err);
    }
    return merged;
  }

  clear() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }

  hasSavedProfile() {
    return this.load() !== null;
  }

  applyTo(micEngine) {
    const profile = this.load();
    if (!profile || !micEngine?.setThresholds) return false;
    micEngine.setThresholds(profile);
    return true;
  }

  /**
   * Run one calibration step:
   * - 'silence' (2000ms -> noiseFloor)
   * - 'dekvan'  (3000ms -> dekVanPeak, dekVanThreshold & dekVanLoudThreshold)
   * - 'dog'     (3 barks or up to 6000ms -> lowered barkThreshold & barkComboThreshold)
   */
  runStep(stepName, micEngine, onProgress, abortSignal) {
    if (!['silence', 'dekvan', 'dog'].includes(stepName)) {
      return Promise.reject(new Error(`Unknown calibration step: ${stepName}`));
    }
    if (!micEngine || typeof micEngine.getMetrics !== 'function') {
      return Promise.reject(new Error('Valid MicEngine instance is required'));
    }

    const durationMs = STEP_DURATIONS_MS[stepName];
    const startTs = performance.now();
    const baseThresholds = micEngine.getThresholds();

    return new Promise((resolve, reject) => {
      const samples = [];
      const barkPeaks = [];
      let lastCapturedBarkTs = 0;
      let prevRms = 0;
      let finished = false;
      let intervalId = null;
      let unsubBark = () => {};

      const cleanup = () => {
        if (intervalId !== null) {
          clearInterval(intervalId);
          intervalId = null;
        }
        unsubBark();
        if (abortSignal) {
          abortSignal.removeEventListener('abort', handleAbort);
        }
      };

      const finish = () => {
        if (finished) return;
        finished = true;
        cleanup();

        const sorted = [...samples].sort((a, b) => a - b);
        const avgRms = samples.length
          ? samples.reduce((acc, v) => acc + v, 0) / samples.length
          : 0;
        const maxRms = sorted.length ? sorted[sorted.length - 1] : 0;

        let result;
        if (stepName === 'silence') {
          const p90 = percentile(sorted, 0.9);
          const noiseFloor = Number(
            clamp(Math.max(avgRms * 1.4, p90 * 1.15), 0.003, 0.08).toFixed(4)
          );
          micEngine.setThresholds({ noiseFloor });
          result = {
            step: 'silence',
            noiseFloor,
            avgRms: Number(avgRms.toFixed(4)),
            maxRms: Number(maxRms.toFixed(4)),
          };
        } else if (stepName === 'dekvan') {
          const noiseFloor =
            baseThresholds.noiseFloor || DEFAULT_PROFILE.noiseFloor;
          const p85 = percentile(sorted, 0.85);
          const measuredPeak = Math.max(p85, maxRms * 0.85);
          const dekVanPeak = Number(
            clamp(
              measuredPeak > noiseFloor + 0.008
                ? measuredPeak
                : Math.max(noiseFloor * 4, 0.094),
              0.025,
              0.95
            ).toFixed(4)
          );
          const dekVanThreshold = Number(
            clamp(
              noiseFloor + (dekVanPeak - noiseFloor) * 0.11,
              noiseFloor + 0.005,
              dekVanPeak * 0.6
            ).toFixed(4)
          );
          const dekVanLoudThreshold = Number(
            clamp(
              noiseFloor + (dekVanPeak - noiseFloor) * 0.29,
              dekVanThreshold + 0.01,
              Math.max(dekVanPeak * 0.85, dekVanThreshold + 0.02)
            ).toFixed(4)
          );
          micEngine.setThresholds({
            dekVanPeak,
            dekVanThreshold,
            dekVanLoudThreshold,
          });
          result = {
            step: 'dekvan',
            dekVanPeak,
            dekVanThreshold,
            dekVanLoudThreshold,
            maxRms: Number(maxRms.toFixed(4)),
          };
        } else {
          const noiseFloor =
            baseThresholds.noiseFloor || DEFAULT_PROFILE.noiseFloor;
          const avgPeak = barkPeaks.length
            ? barkPeaks.reduce((acc, v) => acc + v, 0) / barkPeaks.length
            : Math.max(maxRms * 0.85, noiseFloor * 4, 0.065);

          // 50%-lowered bark ceiling (~14% above noise floor) + combo line (~36% above)
          const barkThreshold = Number(
            clamp(
              noiseFloor + (avgPeak - noiseFloor) * 0.14,
              noiseFloor + 0.006,
              Math.max(avgPeak * 0.5, noiseFloor + 0.015)
            ).toFixed(4)
          );
          const barkComboThreshold = Number(
            clamp(
              noiseFloor + (avgPeak - noiseFloor) * 0.36,
              barkThreshold + 0.012,
              Math.max(avgPeak * 0.9, barkThreshold + 0.025)
            ).toFixed(4)
          );
          micEngine.setThresholds({ barkThreshold, barkComboThreshold });
          result = {
            step: 'dog',
            barkThreshold,
            barkComboThreshold,
            capturedBarks: barkPeaks.length,
            avgBarkPeak: Number(avgPeak.toFixed(4)),
          };
        }

        if (typeof onProgress === 'function') {
          onProgress({
            step: stepName,
            progress: 1,
            elapsedMs: durationMs,
            durationMs,
            rms: maxRms,
            barkCount: barkPeaks.length,
            done: true,
          });
        }
        resolve(result);
      };

      const handleAbort = () => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new DOMException('Calibration step aborted', 'AbortError'));
      };

      if (abortSignal) {
        if (abortSignal.aborted) {
          handleAbort();
          return;
        }
        abortSignal.addEventListener('abort', handleAbort, { once: true });
      }

      if (stepName === 'dog') {
        unsubBark = micEngine.onBark((ev) => {
          const now = performance.now();
          if (now - lastCapturedBarkTs < 120) return;
          lastCapturedBarkTs = now;
          const level = Math.max(
            ev.level || 0,
            baseThresholds.barkThreshold,
            0.05
          );
          barkPeaks.push(level);
          if (barkPeaks.length >= 3) {
            setTimeout(finish, 120);
          }
        });
      }

      const sampleIntervalMs = 40;
      intervalId = setInterval(() => {
        const now = performance.now();
        const elapsedMs = now - startTs;
        const metrics = micEngine.getMetrics();
        const rms = metrics.filteredRms || 0;
        samples.push(rms);

        if (stepName === 'dog') {
          const candidateFloor = Math.max(
            (baseThresholds.noiseFloor || 0.008) * 1.6,
            0.018
          );
          const rising = rms - prevRms >= 0.005;
          if (
            rms >= candidateFloor &&
            rising &&
            now - lastCapturedBarkTs >= 220
          ) {
            lastCapturedBarkTs = now;
            barkPeaks.push(rms);
            if (barkPeaks.length >= 3) {
              setTimeout(finish, 120);
            }
          }
        }
        prevRms = rms;

        if (typeof onProgress === 'function') {
          onProgress({
            step: stepName,
            progress: clamp(elapsedMs / durationMs, 0, 0.99),
            elapsedMs: Math.min(elapsedMs, durationMs),
            durationMs,
            rms,
            barkCount: barkPeaks.length,
            done: false,
          });
        }

        if (elapsedMs >= durationMs) {
          finish();
        }
      }, sampleIntervalMs);
    });
  }
}
