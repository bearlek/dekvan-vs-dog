import { GAME_CONFIG } from './constants.js';

export class GameEngine {
  constructor(config = GAME_CONFIG) {
    this.config = { ...GAME_CONFIG, ...config };
    this.reset();
  }

  reset() {
    this.status = 'racing';
    this.elapsedMs = 0;
    this.winner = null;
    this.winReason = null;

    this.dekvan = {
      pos: this.config.DEKVAN_START,
      speed: 0,
      sustain: 0,
      active: false,
      lastInputMs: 0,
    };

    this.dog = {
      pos: this.config.DOG_START,
      speed: this.config.DOG_BASE_SPEED,
      stamina: this.config.DOG_STAMINA_MAX,
      rhythmCombo: 0,
      isRhythmic: false,
      exhaustedMs: 0,
      lastBarkMs: null,
      rhythmTargetIntervalMs: null,
      barkCount: 0,
      rhythmicBarkCount: 0,
    };
  }

  setDekVanInput(active, nowMs = this.elapsedMs) {
    if (this.status !== 'racing') {
      return this.dekvan.active;
    }
    this.dekvan.active = Boolean(active);
    this.dekvan.lastInputMs = nowMs;
    return this.dekvan.active;
  }

  triggerDogBark(nowMs = this.elapsedMs) {
    const cfg = this.config;

    if (this.status !== 'racing') {
      return {
        accepted: false,
        isRhythmic: false,
        combo: 0,
        exhausted: this.dog.exhaustedMs > 0,
      };
    }

    if (this.dog.exhaustedMs > 0) {
      return {
        accepted: false,
        isRhythmic: false,
        combo: 0,
        exhausted: true,
      };
    }

    if (
      this.dog.lastBarkMs !== null &&
      nowMs - this.dog.lastBarkMs < cfg.DOG_MIN_BARK_COOLDOWN_MS
    ) {
      return {
        accepted: false,
        isRhythmic: this.dog.isRhythmic,
        combo: this.dog.rhythmCombo,
        exhausted: false,
      };
    }

    let isRhythmic = false;
    const interval =
      this.dog.lastBarkMs !== null ? nowMs - this.dog.lastBarkMs : null;

    if (
      interval !== null &&
      interval >= cfg.DOG_RHYTHM_MIN_INTERVAL_MS &&
      interval <= cfg.DOG_RHYTHM_MAX_INTERVAL_MS
    ) {
      if (this.dog.rhythmTargetIntervalMs === null) {
        isRhythmic = true;
        this.dog.rhythmCombo = 1;
        this.dog.rhythmTargetIntervalMs = interval;
      } else {
        const diffRatio =
          Math.abs(interval - this.dog.rhythmTargetIntervalMs) /
          this.dog.rhythmTargetIntervalMs;
        if (diffRatio <= cfg.DOG_RHYTHM_TOLERANCE) {
          isRhythmic = true;
          this.dog.rhythmCombo += 1;
          this.dog.rhythmTargetIntervalMs =
            this.dog.rhythmTargetIntervalMs * 0.7 + interval * 0.3;
        } else {
          isRhythmic = false;
          this.dog.rhythmCombo = 0;
          this.dog.rhythmTargetIntervalMs = interval;
        }
      }
    } else {
      isRhythmic = false;
      this.dog.rhythmCombo = 0;
      this.dog.rhythmTargetIntervalMs = null;
    }

    const cost = isRhythmic
      ? cfg.DOG_RHYTHM_STAMINA_COST
      : cfg.DOG_BARK_STAMINA_COST;
    this.dog.stamina = Math.max(0, this.dog.stamina - cost);

    let exhausted = false;
    if (this.dog.stamina <= 0) {
      exhausted = true;
      this.dog.exhaustedMs = cfg.DOG_EXHAUST_DURATION_MS;
      this.dog.rhythmCombo = 0;
      this.dog.isRhythmic = false;
      this.dog.rhythmTargetIntervalMs = null;
    } else {
      this.dog.isRhythmic = isRhythmic;
    }

    const comboMultiplier = isRhythmic
      ? cfg.DOG_RHYTHM_BONUS_MULT *
        (1 + Math.min(this.dog.rhythmCombo, 5) * 0.04)
      : 1;
    const impulse = cfg.DOG_BARK_IMPULSE * comboMultiplier;
    this.dog.speed = Math.min(cfg.DOG_MAX_SPEED, this.dog.speed + impulse);
    this.dog.lastBarkMs = nowMs;
    this.dog.barkCount += 1;
    if (isRhythmic) {
      this.dog.rhythmicBarkCount += 1;
    }

    return {
      accepted: true,
      isRhythmic,
      combo: this.dog.rhythmCombo,
      exhausted,
    };
  }

  step(dtSec, nowMs = undefined) {
    if (this.status !== 'racing' || dtSec <= 0) {
      return this.getState();
    }

    const cfg = this.config;
    const dt = Math.min(dtSec, 0.25);
    this.elapsedMs += dt * 1000;
    const currentMs = nowMs !== undefined ? nowMs : this.elapsedMs;

    // Dek Van physics
    if (this.dekvan.active) {
      this.dekvan.sustain = Math.min(
        1,
        this.dekvan.sustain + dt / cfg.DEKVAN_SUSTAIN_RAMP_SEC
      );
      const targetSpeed =
        cfg.DEKVAN_BASE_SPEED +
        (cfg.DEKVAN_MAX_SPEED - cfg.DEKVAN_BASE_SPEED) * this.dekvan.sustain;
      if (this.dekvan.speed < targetSpeed) {
        this.dekvan.speed +=
          (targetSpeed - this.dekvan.speed) *
          Math.min(1, dt * cfg.DEKVAN_ACCEL_RESPONSE);
      } else {
        this.dekvan.speed = targetSpeed;
      }
    } else {
      this.dekvan.sustain = Math.max(
        0,
        this.dekvan.sustain - cfg.DEKVAN_SUSTAIN_DECAY_RATE * dt
      );
      this.dekvan.speed *= Math.exp(-cfg.DEKVAN_COAST_DRAG * dt);
      if (this.dekvan.speed < 0.01) {
        this.dekvan.speed = 0;
      }
    }

    // Dog physics
    if (this.dog.exhaustedMs > 0) {
      this.dog.exhaustedMs = Math.max(0, this.dog.exhaustedMs - dt * 1000);
      const pantSpeed = cfg.DOG_BASE_SPEED * 0.65;
      this.dog.speed =
        pantSpeed +
        (this.dog.speed - pantSpeed) *
          Math.exp(-cfg.DOG_SPEED_DECAY_RATE * 1.5 * dt);
    } else {
      this.dog.speed =
        cfg.DOG_BASE_SPEED +
        (this.dog.speed - cfg.DOG_BASE_SPEED) *
          Math.exp(-cfg.DOG_SPEED_DECAY_RATE * dt);
    }

    this.dog.stamina = Math.min(
      cfg.DOG_STAMINA_MAX,
      this.dog.stamina + cfg.DOG_STAMINA_REGEN_PER_SEC * dt
    );

    if (
      this.dog.lastBarkMs !== null &&
      currentMs - this.dog.lastBarkMs > cfg.DOG_RHYTHM_MAX_INTERVAL_MS
    ) {
      this.dog.isRhythmic = false;
      this.dog.rhythmCombo = 0;
      this.dog.rhythmTargetIntervalMs = null;
    }

    // Integrate positions
    this.dekvan.pos += this.dekvan.speed * dt;
    this.dog.pos += this.dog.speed * dt;

    // Check win conditions
    if (this.dog.pos >= this.dekvan.pos) {
      this.dog.pos = this.dekvan.pos;
      this.status = 'finished';
      this.winner = 'dog';
      this.winReason = 'caught';
    } else if (this.dekvan.pos >= cfg.TRACK_LENGTH) {
      this.dekvan.pos = cfg.TRACK_LENGTH;
      this.status = 'finished';
      this.winner = 'dekvan';
      this.winReason = 'finished';
    }

    return this.getState();
  }

  getState() {
    return {
      status: this.status,
      elapsedMs: this.elapsedMs,
      trackLength: this.config.TRACK_LENGTH,
      winner: this.winner,
      winReason: this.winReason,
      dekvan: {
        pos: this.dekvan.pos,
        speed: this.dekvan.speed,
        sustain: this.dekvan.sustain,
        active: this.dekvan.active,
      },
      dog: {
        pos: this.dog.pos,
        speed: this.dog.speed,
        stamina: this.dog.stamina,
        maxStamina: this.config.DOG_STAMINA_MAX,
        rhythmCombo: this.dog.rhythmCombo,
        isRhythmic: this.dog.isRhythmic,
        exhaustedMs: this.dog.exhaustedMs,
        lastBarkMs: this.dog.lastBarkMs,
      },
    };
  }
}

export class BotController {
  constructor(role = 'dog', rng = Math.random) {
    if (role !== 'dekvan' && role !== 'dog') {
      throw new Error(`Invalid BotController role: ${role}`);
    }
    this.role = role;
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.phaseStartMs = null;
    this.phaseDurationMs = 0;
    this.dekvanActive = true;

    this.baseBeatMs = 390 + this.rng() * 70; // 390..460ms natural rhythm
    this.nextBarkMs = null;
    this.recovering = false;
  }

  update(engine, nowMs) {
    const state = engine.getState();
    if (state.status !== 'racing') {
      return { active: false, barked: false };
    }

    if (this.role === 'dekvan') {
      return this.#updateDekVan(engine, state, nowMs);
    }
    return this.#updateDog(engine, state, nowMs);
  }

  #updateDekVan(engine, state, nowMs) {
    if (this.phaseStartMs === null) {
      this.phaseStartMs = nowMs;
      this.dekvanActive = true;
      this.phaseDurationMs = 2600 + this.rng() * 1800; // 2.6-4.4s sustain
      engine.setDekVanInput(true, nowMs);
      return { active: true, barked: false };
    }

    const gap = state.dekvan.pos - state.dog.pos;
    if (nowMs - this.phaseStartMs >= this.phaseDurationMs) {
      this.phaseStartMs = nowMs;
      this.dekvanActive = !this.dekvanActive;
      if (this.dekvanActive) {
        // Push harder if dog is close
        const urgency = gap < 110 ? 700 : 0;
        this.phaseDurationMs = 2400 + this.rng() * 1900 + urgency;
      } else {
        // Shorter breath if dog is close
        const maxPause = gap < 110 ? 450 : 750;
        this.phaseDurationMs = 550 + this.rng() * maxPause;
      }
    }

    engine.setDekVanInput(this.dekvanActive, nowMs);
    return { active: this.dekvanActive, barked: false };
  }

  #updateDog(engine, state, nowMs) {
    if (state.dog.exhaustedMs > 0) {
      this.recovering = true;
      this.nextBarkMs = nowMs + 250;
      return { active: false, barked: false };
    }

    if (this.recovering) {
      if (state.dog.stamina < 36) {
        return { active: false, barked: false };
      }
      this.recovering = false;
      this.baseBeatMs = 390 + this.rng() * 70;
      this.nextBarkMs = nowMs;
    }

    const dekvanNearFinish = state.dekvan.pos > state.trackLength - 180;
    if (!dekvanNearFinish && state.dog.stamina < 18) {
      this.recovering = true;
      return { active: false, barked: false };
    }

    if (this.nextBarkMs === null) {
      this.nextBarkMs = nowMs + 120 + this.rng() * 140;
      return { active: false, barked: false };
    }

    if (nowMs >= this.nextBarkMs) {
      const result = engine.triggerDogBark(nowMs);
      // Natural variance: mostly within ±10% tolerance, rare ~12% slip
      const jitter = (this.rng() - 0.5) * 0.18;
      const interval = Math.max(
        GAME_CONFIG.DOG_RHYTHM_MIN_INTERVAL_MS + 15,
        Math.min(
          GAME_CONFIG.DOG_RHYTHM_MAX_INTERVAL_MS - 15,
          this.baseBeatMs * (1 + jitter)
        )
      );
      this.nextBarkMs = nowMs + interval;
      return { active: result.accepted, barked: result.accepted, ...result };
    }

    return { active: false, barked: false };
  }
}
