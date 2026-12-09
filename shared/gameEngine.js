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
      loud: false,
      lastInputMs: 0,
      supermanMs: 0,
      supermanCooldownMs: 0,
      continuousSustainSec: 0,
      wheelieReady: false,
      wheelieMs: 0,
      supermanCount: 0,
      wheelieCount: 0,
    };

    this.dog = {
      pos: this.config.DOG_START,
      speed: this.config.DOG_BASE_SPEED,
      stamina: this.config.DOG_STAMINA_MAX,
      comboStacks: 0,
      isCombo: false,
      exhaustedMs: 0,
      lastBarkMs: null,
      leapMs: 0,
      barkCount: 0,
      comboBarkCount: 0,
      leapCount: 0,
    };
  }

  _tryActivateSuperman() {
    const cfg = this.config;
    if (
      this.dekvan.active &&
      this.dekvan.loud &&
      this.dekvan.supermanMs <= 0 &&
      this.dekvan.supermanCooldownMs <= 0
    ) {
      this.dekvan.supermanMs = cfg.DEKVAN_SUPERMAN_DURATION_MS;
      this.dekvan.supermanCount += 1;
      return true;
    }
    return false;
  }

  setDekVanInput(active, nowMs = this.elapsedMs, loud = false) {
    if (this.status !== 'racing') {
      return this.dekvan.active;
    }
    this.dekvan.active = Boolean(active);
    this.dekvan.loud = this.dekvan.active ? Boolean(loud) : false;
    this.dekvan.lastInputMs = nowMs;

    this._tryActivateSuperman();
    return this.dekvan.active;
  }

  triggerDekVanWheelie(nowMs = this.elapsedMs) {
    const cfg = this.config;
    if (this.status !== 'racing') {
      return { accepted: false, wheelieMs: 0 };
    }
    if (!this.dekvan.wheelieReady || this.dekvan.wheelieMs > 0) {
      return { accepted: false, wheelieMs: this.dekvan.wheelieMs };
    }
    this.dekvan.wheelieReady = false;
    this.dekvan.continuousSustainSec = 0;
    this.dekvan.wheelieMs = cfg.DEKVAN_WHEELIE_DURATION_MS;
    this.dekvan.wheelieCount += 1;
    this.dekvan.lastInputMs = nowMs;
    return {
      accepted: true,
      wheelieMs: this.dekvan.wheelieMs,
    };
  }

  triggerDogBark(nowMs = this.elapsedMs, isCombo = false) {
    const cfg = this.config;

    if (this.status !== 'racing') {
      return {
        accepted: false,
        isCombo: false,
        comboStacks: this.dog.comboStacks,
        leapReady: this.dog.comboStacks >= cfg.DOG_LEAP_STACKS_REQUIRED,
        exhausted: this.dog.exhaustedMs > 0,
      };
    }

    if (this.dog.exhaustedMs > 0) {
      return {
        accepted: false,
        isCombo: false,
        comboStacks: this.dog.comboStacks,
        leapReady: this.dog.comboStacks >= cfg.DOG_LEAP_STACKS_REQUIRED,
        exhausted: true,
      };
    }

    if (
      this.dog.lastBarkMs !== null &&
      nowMs - this.dog.lastBarkMs < cfg.DOG_MIN_BARK_COOLDOWN_MS
    ) {
      return {
        accepted: false,
        isCombo: this.dog.isCombo,
        comboStacks: this.dog.comboStacks,
        leapReady: this.dog.comboStacks >= cfg.DOG_LEAP_STACKS_REQUIRED,
        exhausted: false,
      };
    }

    const hitCombo = Boolean(isCombo);
    if (hitCombo) {
      this.dog.comboStacks = Math.min(
        cfg.DOG_LEAP_STACKS_REQUIRED,
        this.dog.comboStacks + 1
      );
      this.dog.comboBarkCount += 1;
    }
    this.dog.isCombo = hitCombo;

    const cost = hitCombo
      ? cfg.DOG_COMBO_STAMINA_COST
      : cfg.DOG_BARK_STAMINA_COST;
    this.dog.stamina = Math.max(0, this.dog.stamina - cost);

    let exhausted = false;
    if (this.dog.stamina <= 0) {
      exhausted = true;
      this.dog.exhaustedMs = cfg.DOG_EXHAUST_DURATION_MS;
      this.dog.isCombo = false;
      // Note: comboStacks persist across soft barks and exhaustion per v2 spec!
    }

    const comboMultiplier = hitCombo
      ? cfg.DOG_COMBO_BONUS_MULT * (1 + Math.min(this.dog.comboStacks, 5) * 0.04)
      : 1;
    const impulse = cfg.DOG_BARK_IMPULSE * comboMultiplier;
    const speedCap =
      this.dog.leapMs > 0 ? cfg.DOG_MAX_SPEED + 18 : cfg.DOG_MAX_SPEED;
    this.dog.speed = Math.min(speedCap, this.dog.speed + impulse);
    this.dog.lastBarkMs = nowMs;
    this.dog.barkCount += 1;

    return {
      accepted: true,
      isCombo: hitCombo,
      comboStacks: this.dog.comboStacks,
      leapReady: this.dog.comboStacks >= cfg.DOG_LEAP_STACKS_REQUIRED,
      exhausted,
    };
  }

  triggerDogLeap(nowMs = this.elapsedMs) {
    const cfg = this.config;
    if (this.status !== 'racing') {
      return { accepted: false, leapMs: 0, comboStacks: this.dog.comboStacks };
    }
    if (
      this.dog.exhaustedMs > 0 ||
      this.dog.leapMs > 0 ||
      this.dog.comboStacks < cfg.DOG_LEAP_STACKS_REQUIRED
    ) {
      return {
        accepted: false,
        leapMs: this.dog.leapMs,
        comboStacks: this.dog.comboStacks,
      };
    }

    this.dog.comboStacks = 0;
    this.dog.leapMs = cfg.DOG_LEAP_DURATION_MS;
    this.dog.speed = Math.min(
      cfg.DOG_MAX_SPEED + 18,
      this.dog.speed + cfg.DOG_LEAP_IMPULSE
    );
    this.dog.leapCount += 1;
    this.dog.lastBarkMs = nowMs;

    return {
      accepted: true,
      leapMs: this.dog.leapMs,
      comboStacks: this.dog.comboStacks,
    };
  }

  step(dtSec, _nowMs = undefined) {
    if (this.status !== 'racing' || dtSec <= 0) {
      return this.getState();
    }

    const cfg = this.config;
    const dt = Math.min(dtSec, 0.25);
    const dtMs = dt * 1000;
    this.elapsedMs += dtMs;

    // 1. Dek Van timers (Superman pose + cooldown, Wheelie boost)
    if (this.dekvan.supermanMs > 0) {
      this.dekvan.supermanMs = Math.max(0, this.dekvan.supermanMs - dtMs);
      if (this.dekvan.supermanMs === 0) {
        this.dekvan.supermanCooldownMs = cfg.DEKVAN_SUPERMAN_COOLDOWN_MS;
      }
    } else if (this.dekvan.supermanCooldownMs > 0) {
      this.dekvan.supermanCooldownMs = Math.max(
        0,
        this.dekvan.supermanCooldownMs - dtMs
      );
      this._tryActivateSuperman();
    } else {
      this._tryActivateSuperman();
    }

    if (this.dekvan.wheelieMs > 0) {
      this.dekvan.wheelieMs = Math.max(0, this.dekvan.wheelieMs - dtMs);
    }

    // 2. Dek Van sustain, wheelie charging, and physics
    const wheelieMult =
      this.dekvan.wheelieMs > 0 ? cfg.DEKVAN_WHEELIE_SPEED_MULT : 1;

    if (this.dekvan.active) {
      this.dekvan.sustain = Math.min(
        1,
        this.dekvan.sustain + dt / cfg.DEKVAN_SUSTAIN_RAMP_SEC
      );

      if (!this.dekvan.wheelieReady && this.dekvan.wheelieMs <= 0) {
        this.dekvan.continuousSustainSec = Math.min(
          cfg.DEKVAN_WHEELIE_CHARGE_SEC,
          this.dekvan.continuousSustainSec + dt
        );
        if (this.dekvan.continuousSustainSec >= cfg.DEKVAN_WHEELIE_CHARGE_SEC) {
          this.dekvan.wheelieReady = true;
        }
      }

      const baseTarget =
        cfg.DEKVAN_BASE_SPEED +
        (cfg.DEKVAN_MAX_SPEED - cfg.DEKVAN_BASE_SPEED) * this.dekvan.sustain;
      const targetSpeed = baseTarget * wheelieMult;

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
      if (!this.dekvan.wheelieReady) {
        this.dekvan.continuousSustainSec = 0;
      }
      if (this.dekvan.wheelieMs > 0) {
        const minWheelieCruise = cfg.DEKVAN_BASE_SPEED * wheelieMult;
        this.dekvan.speed = Math.max(
          minWheelieCruise,
          this.dekvan.speed * Math.exp(-cfg.DEKVAN_COAST_DRAG * 0.4 * dt)
        );
      } else {
        this.dekvan.speed *= Math.exp(-cfg.DEKVAN_COAST_DRAG * dt);
        if (this.dekvan.speed < 0.01) {
          this.dekvan.speed = 0;
        }
      }
    }

    // 3. Dog leap & speed physics
    if (this.dog.leapMs > 0) {
      this.dog.leapMs = Math.max(0, this.dog.leapMs - dtMs);
    }

    if (this.dog.exhaustedMs > 0) {
      this.dog.exhaustedMs = Math.max(0, this.dog.exhaustedMs - dtMs);
      const pantSpeed = cfg.DOG_BASE_SPEED * 0.65;
      this.dog.speed =
        pantSpeed +
        (this.dog.speed - pantSpeed) *
          Math.exp(-cfg.DOG_SPEED_DECAY_RATE * 1.5 * dt);
    } else {
      const decayFactor = this.dog.leapMs > 0 ? 0.5 : 1;
      this.dog.speed =
        cfg.DOG_BASE_SPEED +
        (this.dog.speed - cfg.DOG_BASE_SPEED) *
          Math.exp(-cfg.DOG_SPEED_DECAY_RATE * decayFactor * dt);
    }

    this.dog.stamina = Math.min(
      cfg.DOG_STAMINA_MAX,
      this.dog.stamina + cfg.DOG_STAMINA_REGEN_PER_SEC * dt
    );

    // 4. Integrate positions
    this.dekvan.pos += this.dekvan.speed * dt;
    this.dog.pos += this.dog.speed * dt;

    // 5. 2D Hitbox contact check (tail of bike vs dog height)
    const contactPoint = this.dekvan.pos - cfg.CONTACT_DISTANCE;
    const horizontalTouch = this.dog.pos >= contactPoint;
    const dekvanHigh = this.dekvan.supermanMs > 0;
    const dogAirborne = this.dog.leapMs > 0;

    if (horizontalTouch) {
      if (!dekvanHigh || dogAirborne) {
        this.dog.pos = Math.min(this.dog.pos, contactPoint + 4);
        this.status = 'finished';
        this.winner = 'dog';
        this.winReason = 'caught';
      } else {
        // Superman pose lifts Dek Van above ground dog; prevent passing through bike
        this.dog.pos = Math.min(this.dog.pos, contactPoint - 2);
      }
    }

    if (this.status === 'racing' && this.dekvan.pos >= cfg.TRACK_LENGTH) {
      this.dekvan.pos = cfg.TRACK_LENGTH;
      this.status = 'finished';
      this.winner = 'dekvan';
      this.winReason = 'redlight';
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
        loud: this.dekvan.loud,
        supermanMs: this.dekvan.supermanMs,
        supermanCooldownMs: this.dekvan.supermanCooldownMs,
        continuousSustainSec: this.dekvan.continuousSustainSec,
        wheelieReady: this.dekvan.wheelieReady,
        wheelieMs: this.dekvan.wheelieMs,
      },
      dog: {
        pos: this.dog.pos,
        speed: this.dog.speed,
        stamina: this.dog.stamina,
        maxStamina: this.config.DOG_STAMINA_MAX,
        comboStacks: this.dog.comboStacks,
        isCombo: this.dog.isCombo,
        exhaustedMs: this.dog.exhaustedMs,
        lastBarkMs: this.dog.lastBarkMs,
        leapMs: this.dog.leapMs,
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

    this.baseBeatMs = 340 + this.rng() * 140;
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
      this.phaseDurationMs = 3100 + this.rng() * 1300;
    }

    const gap = state.dekvan.pos - state.dog.pos;
    if (nowMs - this.phaseStartMs >= this.phaseDurationMs) {
      this.phaseStartMs = nowMs;
      this.dekvanActive = !this.dekvanActive;
      if (this.dekvanActive) {
        const urgency = gap < 110 ? 800 : 0;
        this.phaseDurationMs = 2600 + this.rng() * 1700 + urgency;
      } else {
        const maxPause = gap < 110 ? 400 : 750;
        this.phaseDurationMs = 500 + this.rng() * maxPause;
      }
    }

    // Trigger Superman loud shout when dog approaches close
    const wantLoud =
      this.dekvanActive &&
      gap < GAME_CONFIG.CONTACT_DISTANCE + 42 &&
      state.dekvan.supermanMs <= 0 &&
      state.dekvan.supermanCooldownMs <= 0 &&
      this.rng() < 0.55;

    engine.setDekVanInput(this.dekvanActive, nowMs, wantLoud);

    let wheelied = false;
    if (state.dekvan.wheelieReady && state.dekvan.wheelieMs <= 0) {
      const wRes = engine.triggerDekVanWheelie(nowMs);
      wheelied = wRes.accepted;
    }

    return { active: this.dekvanActive, loud: wantLoud, wheelied, barked: false };
  }

  #updateDog(engine, state, nowMs) {
    if (state.dog.exhaustedMs > 0) {
      this.recovering = true;
      this.nextBarkMs = nowMs + 250;
      return { active: false, barked: false };
    }

    if (this.recovering) {
      if (state.dog.stamina < 34) {
        return { active: false, barked: false };
      }
      this.recovering = false;
      this.nextBarkMs = nowMs;
    }

    // Leap when 5 stacks are charged and within useful range (or Dek Van near finish)
    const gap = state.dekvan.pos - state.dog.pos;
    if (
      state.dog.comboStacks >= GAME_CONFIG.DOG_LEAP_STACKS_REQUIRED &&
      state.dog.leapMs <= 0 &&
      (gap < 170 || state.dekvan.pos > state.trackLength - 220)
    ) {
      const leapRes = engine.triggerDogLeap(nowMs);
      if (leapRes.accepted) {
        this.nextBarkMs = nowMs + 260;
        return { active: true, barked: false, leaped: true };
      }
    }

    const dekvanNearFinish = state.dekvan.pos > state.trackLength - 200;
    if (!dekvanNearFinish && state.dog.stamina < 16) {
      this.recovering = true;
      return { active: false, barked: false };
    }

    if (this.nextBarkMs === null) {
      this.nextBarkMs = nowMs + 120 + this.rng() * 140;
      return { active: false, barked: false };
    }

    if (nowMs >= this.nextBarkMs) {
      const isCombo = this.rng() < 0.62;
      const result = engine.triggerDogBark(nowMs, isCombo);
      const interval = 280 + this.rng() * 260;
      this.nextBarkMs = nowMs + interval;
      return { active: result.accepted, barked: result.accepted, ...result };
    }

    return { active: false, barked: false };
  }
}
