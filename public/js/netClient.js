function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export class NetClient {
  constructor() {
    this.socket = null;
    this.connected = false;
    this.listeners = new Map();
    this.snapshots = [];
    this.interpDelayMs = 45;
    this.lastDekVanSent = null;
    this.lastDekVanLoudSent = null;
  }

  connect() {
    if (this.socket) {
      if (!this.socket.connected) {
        this.socket.connect();
      }
      return this.socket;
    }

    if (typeof window.io !== 'function') {
      throw new Error(
        'Socket.IO client library (/socket.io/socket.io.js) is not loaded'
      );
    }

    const socket = window.io();
    this.socket = socket;

    socket.on('connect', () => {
      this.connected = true;
      this._emit('connect', { id: socket.id });
    });

    socket.on('disconnect', (reason) => {
      this.connected = false;
      this._emit('disconnect', { reason });
    });

    socket.on('connect_error', (err) => {
      this._emit('connect_error', {
        message: err?.message || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้',
      });
    });

    const serverEvents = [
      'queue:status',
      'room:created',
      'room:error',
      'match:start',
      'game:over',
      'rematch:status',
    ];

    for (const evt of serverEvents) {
      socket.on(evt, (payload) => {
        if (evt === 'match:start') {
          this.resetInterpolation();
        }
        this._emit(evt, payload);
      });
    }

    socket.on('game:state', (state) => {
      this._pushSnapshot(state);
      this._emit('game:state', state);
    });

    return socket;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.connected = false;
    this.resetInterpolation();
  }

  on(event, cb) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }

  _emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(payload);
      } catch (err) {
        console.error(`[NetClient] Listener error for ${event}:`, err);
      }
    }
  }

  _ensureConnected() {
    if (!this.socket || !this.socket.connected) {
      this.connect();
    }
    return this.socket;
  }

  joinQueue(skins) {
    this._ensureConnected().emit('queue:join', { skins });
  }

  leaveQueue() {
    if (this.socket) {
      this.socket.emit('queue:leave');
    }
  }

  createRoom(skins) {
    this._ensureConnected().emit('room:create', { skins });
  }

  joinRoom(code, skins) {
    const normalized = String(code || '').trim().toUpperCase();
    this._ensureConnected().emit('room:join', { code: normalized, skins });
  }

  startBot(preferredRole = 'random', skins) {
    this._ensureConnected().emit('bot:start', { preferredRole, skins });
  }

  sendDekVanInput(active, loud = false) {
    const next = Boolean(active);
    const nextLoud = next && Boolean(loud);
    if (next === this.lastDekVanSent && nextLoud === this.lastDekVanLoudSent) {
      return;
    }
    this.lastDekVanSent = next;
    this.lastDekVanLoudSent = nextLoud;
    if (this.socket && this.connected) {
      this.socket.emit('input:dekvan', { active: next, loud: nextLoud });
    }
  }

  sendBark(isCombo = false) {
    if (this.socket && this.connected) {
      this.socket.emit('input:bark', { isCombo: Boolean(isCombo) });
    }
  }

  sendSkill() {
    if (this.socket && this.connected) {
      this.socket.emit('input:skill');
    }
  }

  requestRematch() {
    if (this.socket && this.connected) {
      this.socket.emit('game:rematch');
    }
  }

  leaveGame() {
    this.lastDekVanSent = null;
    this.lastDekVanLoudSent = null;
    this.resetInterpolation();
    if (this.socket && this.connected) {
      this.socket.emit('game:leave');
    }
  }

  resetInterpolation() {
    this.snapshots = [];
    this.lastDekVanSent = null;
    this.lastDekVanLoudSent = null;
  }

  _pushSnapshot(state) {
    if (!state || !state.dekvan || !state.dog) return;
    const nowMs = performance.now();
    this.snapshots.push({
      recvMs: nowMs,
      state,
    });
    if (this.snapshots.length > 10) {
      this.snapshots.shift();
    }
  }

  getInterpolatedState(nowMs = performance.now()) {
    const len = this.snapshots.length;
    if (len === 0) return null;
    if (len === 1) return this.snapshots[0].state;

    const targetMs = nowMs - this.interpDelayMs;
    if (targetMs <= this.snapshots[0].recvMs) {
      return this.snapshots[0].state;
    }

    for (let i = 0; i < len - 1; i += 1) {
      const a = this.snapshots[i];
      const b = this.snapshots[i + 1];
      if (targetMs >= a.recvMs && targetMs <= b.recvMs) {
        const span = Math.max(1, b.recvMs - a.recvMs);
        const t = clamp((targetMs - a.recvMs) / span, 0, 1);
        return this._interpolatePair(a.state, b.state, t);
      }
    }

    const latest = this.snapshots[len - 1];
    const dtSec = clamp((targetMs - latest.recvMs) / 1000, 0, 0.05);
    const s = latest.state;
    const isRacing = !s.status || s.status === 'racing';
    if (!isRacing || dtSec <= 0) {
      return s;
    }

    return {
      ...s,
      elapsedMs: s.elapsedMs + dtSec * 1000,
      dekvan: {
        ...s.dekvan,
        pos: Math.min(s.trackLength || 1000, s.dekvan.pos + s.dekvan.speed * dtSec),
      },
      dog: {
        ...s.dog,
        pos: Math.min(s.dekvan.pos, s.dog.pos + s.dog.speed * dtSec),
      },
    };
  }

  _interpolatePair(a, b, t) {
    return {
      ...b,
      elapsedMs: lerp(a.elapsedMs || 0, b.elapsedMs || 0, t),
      dekvan: {
        ...b.dekvan,
        pos: lerp(a.dekvan.pos, b.dekvan.pos, t),
        speed: lerp(a.dekvan.speed, b.dekvan.speed, t),
        sustain: lerp(a.dekvan.sustain || 0, b.dekvan.sustain || 0, t),
        continuousSustainSec: lerp(
          a.dekvan.continuousSustainSec || 0,
          b.dekvan.continuousSustainSec || 0,
          t
        ),
        supermanMs: lerp(a.dekvan.supermanMs || 0, b.dekvan.supermanMs || 0, t),
        wheelieMs: lerp(a.dekvan.wheelieMs || 0, b.dekvan.wheelieMs || 0, t),
      },
      dog: {
        ...b.dog,
        pos: lerp(a.dog.pos, b.dog.pos, t),
        speed: lerp(a.dog.speed, b.dog.speed, t),
        stamina: lerp(a.dog.stamina, b.dog.stamina, t),
        leapMs: lerp(a.dog.leapMs || 0, b.dog.leapMs || 0, t),
      },
    };
  }
}
