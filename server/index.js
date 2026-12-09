import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { GAME_CONFIG } from '../shared/constants.js';
import { BotController, GameEngine } from '../shared/gameEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existingRooms) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
    }
    if (!existingRooms.has(code)) {
      return code;
    }
  }
  return `${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export function createAppServer(options = {}) {
  const countdownMs = options.countdownMs ?? GAME_CONFIG.COUNTDOWN_MS;
  const tickRate = options.tickRate ?? GAME_CONFIG.TICK_RATE;
  const tickIntervalMs = Math.max(10, Math.round(1000 / tickRate));

  const app = express();
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' },
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.use('/shared', express.static(path.join(ROOT_DIR, 'shared')));
  app.use(express.static(path.join(ROOT_DIR, 'public')));

  const queue = [];
  const privateRooms = new Map(); // code -> { code, hostSocketId, createdAt }
  const matches = new Map(); // roomId -> match state
  const socketToMatch = new Map(); // socketId -> roomId
  const socketToRoomCode = new Map(); // socketId -> waiting private room code

  let matchSeq = 0;

  function removeFromQueue(socket) {
    const idx = queue.indexOf(socket.id);
    if (idx !== -1) {
      queue.splice(idx, 1);
      socket.emit('queue:status', { waiting: false });
    }
  }

  function removeWaitingRoom(socket) {
    const code = socketToRoomCode.get(socket.id);
    if (code) {
      privateRooms.delete(code);
      socketToRoomCode.delete(socket.id);
    }
  }

  function cleanupMatch(roomId) {
    const match = matches.get(roomId);
    if (!match) return;
    if (match.countdownTimer) {
      clearTimeout(match.countdownTimer);
      match.countdownTimer = null;
    }
    if (match.tickTimer) {
      clearInterval(match.tickTimer);
      match.tickTimer = null;
    }
    for (const player of match.players) {
      if (player.socketId) {
        if (socketToMatch.get(player.socketId) === roomId) {
          socketToMatch.delete(player.socketId);
        }
        const sock = io.sockets.sockets.get(player.socketId);
        if (sock) {
          sock.leave(roomId);
        }
      }
    }
    matches.delete(roomId);
  }

  function buildStats(match, state) {
    return {
      elapsedMs: Math.round(state.elapsedMs),
      dekvanPos: Number(state.dekvan.pos.toFixed(1)),
      dogPos: Number(state.dog.pos.toFixed(1)),
      dekvanMaxSpeed: Number(match.stats.dekvanMaxSpeed.toFixed(1)),
      dogMaxSpeed: Number(match.stats.dogMaxSpeed.toFixed(1)),
      dogMaxCombo: match.stats.dogMaxCombo,
      dogBarkCount: match.stats.dogBarkCount,
      dogRhythmicBarks: match.stats.dogRhythmicBarks,
    };
  }

  function serializeState(state) {
    return {
      elapsedMs: Math.round(state.elapsedMs),
      trackLength: state.trackLength,
      dekvan: {
        pos: Number(state.dekvan.pos.toFixed(2)),
        speed: Number(state.dekvan.speed.toFixed(2)),
        sustain: Number(state.dekvan.sustain.toFixed(3)),
        active: state.dekvan.active ? 1 : 0,
      },
      dog: {
        pos: Number(state.dog.pos.toFixed(2)),
        speed: Number(state.dog.speed.toFixed(2)),
        stamina: Number(state.dog.stamina.toFixed(2)),
        maxStamina: state.dog.maxStamina,
        rhythmCombo: state.dog.rhythmCombo,
        isRhythmic: state.dog.isRhythmic ? 1 : 0,
        exhaustedMs: Math.round(state.dog.exhaustedMs),
        lastBarkMs: state.dog.lastBarkMs !== null ? Math.round(state.dog.lastBarkMs) : null,
      },
    };
  }

  function finishMatch(match, winner, reason) {
    if (match.phase === 'finished') return;
    match.phase = 'finished';
    if (match.countdownTimer) {
      clearTimeout(match.countdownTimer);
      match.countdownTimer = null;
    }
    if (match.tickTimer) {
      clearInterval(match.tickTimer);
      match.tickTimer = null;
    }
    const state = match.engine.getState();
    io.to(match.roomId).emit('game:over', {
      winner,
      reason,
      stats: buildStats(match, state),
    });
  }

  function startMatchLoop(match) {
    match.phase = 'countdown';
    match.engine.reset();
    if (match.bot) {
      match.bot.reset();
    }
    match.readyForRematch.clear();
    match.stats = {
      dekvanMaxSpeed: 0,
      dogMaxSpeed: 0,
      dogMaxCombo: 0,
      dogBarkCount: 0,
      dogRhythmicBarks: 0,
    };

    for (const player of match.players) {
      if (!player.isBot && player.socketId) {
        const sock = io.sockets.sockets.get(player.socketId);
        if (sock) {
          sock.emit('match:start', {
            roomId: match.roomId,
            role: player.role,
            mode: match.mode,
            countdownMs,
            opponentType: match.mode === 'bot' ? 'bot' : 'human',
          });
        }
      }
    }

    match.countdownTimer = setTimeout(() => {
      match.countdownTimer = null;
      if (match.phase !== 'countdown') return;
      match.phase = 'racing';
      let lastTickAt = Date.now();

      match.tickTimer = setInterval(() => {
        if (match.phase !== 'racing') return;
        const now = Date.now();
        const dtSec = Math.max(0.001, (now - lastTickAt) / 1000);
        lastTickAt = now;

        if (match.bot) {
          match.bot.update(match.engine, match.engine.elapsedMs);
        }

        const state = match.engine.step(dtSec, match.engine.elapsedMs);

        match.stats.dekvanMaxSpeed = Math.max(
          match.stats.dekvanMaxSpeed,
          state.dekvan.speed
        );
        match.stats.dogMaxSpeed = Math.max(
          match.stats.dogMaxSpeed,
          state.dog.speed
        );
        match.stats.dogMaxCombo = Math.max(
          match.stats.dogMaxCombo,
          state.dog.rhythmCombo
        );
        match.stats.dogBarkCount = match.engine.dog.barkCount;
        match.stats.dogRhythmicBarks = match.engine.dog.rhythmicBarkCount;

        io.to(match.roomId).emit('game:state', serializeState(state));

        if (state.status === 'finished') {
          finishMatch(match, state.winner, state.winReason);
        }
      }, tickIntervalMs);
    }, countdownMs);
  }

  function createMatch({ mode, players }) {
    matchSeq += 1;
    const roomId = `match-${matchSeq}-${Date.now().toString(36)}`;
    const botPlayer = players.find((p) => p.isBot);

    const match = {
      roomId,
      mode,
      players,
      engine: new GameEngine(),
      bot: botPlayer ? new BotController(botPlayer.role) : null,
      phase: 'countdown',
      countdownTimer: null,
      tickTimer: null,
      readyForRematch: new Set(),
      stats: null,
    };

    for (const p of players) {
      if (!p.isBot && p.socketId) {
        socketToMatch.set(p.socketId, roomId);
        const sock = io.sockets.sockets.get(p.socketId);
        if (sock) {
          sock.join(roomId);
        }
      }
    }

    matches.set(roomId, match);
    startMatchLoop(match);
    return match;
  }

  function handlePlayerLeaveMatch(socket, isDisconnect = false) {
    const roomId = socketToMatch.get(socket.id);
    if (!roomId) return;
    const match = matches.get(roomId);
    socketToMatch.delete(socket.id);
    socket.leave(roomId);

    if (!match) return;

    const leavingPlayer = match.players.find((p) => p.socketId === socket.id);
    const remainingHuman = match.players.find(
      (p) => !p.isBot && p.socketId && p.socketId !== socket.id
    );

    if (
      remainingHuman &&
      (match.phase === 'countdown' || match.phase === 'racing')
    ) {
      finishMatch(match, remainingHuman.role, 'disconnect');
    } else if (match.mode === 'bot' || !remainingHuman) {
      cleanupMatch(roomId);
      return;
    }

    if (leavingPlayer) {
      leavingPlayer.socketId = null;
    }
    if (isDisconnect && match.phase === 'finished') {
      // Notify remaining player that rematch is no longer possible if they are still in room
      if (!remainingHuman) {
        cleanupMatch(roomId);
      }
    }
  }

  io.on('connection', (socket) => {
    let lastDekvanInputAt = 0;
    let lastDekvanActive = null;
    let lastBarkInputAt = 0;

    socket.on('queue:join', () => {
      if (socketToMatch.has(socket.id)) return;
      removeWaitingRoom(socket);
      if (!queue.includes(socket.id)) {
        queue.push(socket.id);
      }

      if (queue.length >= 2) {
        const idA = queue.shift();
        const idB = queue.shift();
        const sockA = io.sockets.sockets.get(idA);
        const sockB = io.sockets.sockets.get(idB);

        if (!sockA || !sockB) {
          if (sockA) {
            queue.unshift(idA);
            sockA.emit('queue:status', { waiting: true });
          }
          if (sockB) {
            queue.unshift(idB);
            sockB.emit('queue:status', { waiting: true });
          }
          return;
        }

        sockA.emit('queue:status', { waiting: false });
        sockB.emit('queue:status', { waiting: false });

        const aIsDekvan = Math.random() < 0.5;
        createMatch({
          mode: 'queue',
          players: [
            { socketId: idA, role: aIsDekvan ? 'dekvan' : 'dog', isBot: false },
            { socketId: idB, role: aIsDekvan ? 'dog' : 'dekvan', isBot: false },
          ],
        });
      } else {
        socket.emit('queue:status', { waiting: true });
      }
    });

    socket.on('queue:leave', () => {
      removeFromQueue(socket);
    });

    socket.on('room:create', () => {
      if (socketToMatch.has(socket.id)) {
        handlePlayerLeaveMatch(socket);
      }
      removeFromQueue(socket);
      removeWaitingRoom(socket);

      const code = generateRoomCode(privateRooms);
      privateRooms.set(code, {
        code,
        hostSocketId: socket.id,
        createdAt: Date.now(),
      });
      socketToRoomCode.set(socket.id, code);
      socket.emit('room:created', { code });
    });

    socket.on('room:join', (payload = {}) => {
      const code = String(payload?.code || '')
        .trim()
        .toUpperCase();
      if (!code || !privateRooms.has(code)) {
        socket.emit('room:error', { message: 'ไม่พบห้องนี้ (Room not found)' });
        return;
      }

      const room = privateRooms.get(code);
      if (room.hostSocketId === socket.id) {
        socket.emit('room:error', { message: 'คุณอยู่ในห้องนี้แล้ว' });
        return;
      }

      const hostSocket = io.sockets.sockets.get(room.hostSocketId);
      if (!hostSocket) {
        privateRooms.delete(code);
        socket.emit('room:error', { message: 'เจ้าของห้องออฟไลน์แล้ว' });
        return;
      }

      if (socketToMatch.has(socket.id)) {
        handlePlayerLeaveMatch(socket);
      }
      removeFromQueue(socket);
      removeWaitingRoom(socket);
      privateRooms.delete(code);
      socketToRoomCode.delete(room.hostSocketId);

      const hostIsDekvan = Math.random() < 0.5;
      createMatch({
        mode: 'private',
        players: [
          {
            socketId: room.hostSocketId,
            role: hostIsDekvan ? 'dekvan' : 'dog',
            isBot: false,
          },
          {
            socketId: socket.id,
            role: hostIsDekvan ? 'dog' : 'dekvan',
            isBot: false,
          },
        ],
      });
    });

    socket.on('bot:start', (payload = {}) => {
      if (socketToMatch.has(socket.id)) {
        handlePlayerLeaveMatch(socket);
      }
      removeFromQueue(socket);
      removeWaitingRoom(socket);

      const pref = payload?.preferredRole;
      const humanRole =
        pref === 'dekvan' || pref === 'dog'
          ? pref
          : Math.random() < 0.5
            ? 'dekvan'
            : 'dog';
      const botRole = humanRole === 'dekvan' ? 'dog' : 'dekvan';

      createMatch({
        mode: 'bot',
        players: [
          { socketId: socket.id, role: humanRole, isBot: false },
          { socketId: null, role: botRole, isBot: true },
        ],
      });
    });

    socket.on('input:dekvan', (payload = {}) => {
      const roomId = socketToMatch.get(socket.id);
      if (!roomId) return;
      const match = matches.get(roomId);
      if (!match || match.phase !== 'racing') return;

      const player = match.players.find((p) => p.socketId === socket.id);
      if (!player || player.role !== 'dekvan') return;

      const active = Boolean(payload?.active);
      const now = Date.now();
      // Allow state transitions immediately, rate-limit repeated identical packets
      if (active === lastDekvanActive && now - lastDekvanInputAt < 16) {
        return;
      }
      lastDekvanInputAt = now;
      lastDekvanActive = active;
      match.engine.setDekVanInput(active, match.engine.elapsedMs);
    });

    socket.on('input:bark', () => {
      const roomId = socketToMatch.get(socket.id);
      if (!roomId) return;
      const match = matches.get(roomId);
      if (!match || match.phase !== 'racing') return;

      const player = match.players.find((p) => p.socketId === socket.id);
      if (!player || player.role !== 'dog') return;

      const now = Date.now();
      if (now - lastBarkInputAt < GAME_CONFIG.DOG_MIN_BARK_COOLDOWN_MS) {
        return;
      }
      lastBarkInputAt = now;
      match.engine.triggerDogBark(match.engine.elapsedMs);
    });

    socket.on('game:rematch', () => {
      const roomId = socketToMatch.get(socket.id);
      if (!roomId) return;
      const match = matches.get(roomId);
      if (!match || match.phase !== 'finished') return;

      const activeHumans = match.players.filter(
        (p) => !p.isBot && p.socketId && io.sockets.sockets.has(p.socketId)
      );
      const needed = match.mode === 'bot' ? 1 : 2;
      if (activeHumans.length < needed) {
        socket.emit('room:error', {
          message: 'คู่แข่งออกจากห้องแล้ว กรุณากลับหน้าหลัก',
        });
        return;
      }

      match.readyForRematch.add(socket.id);
      const readyCount = match.readyForRematch.size;
      io.to(roomId).emit('rematch:status', { readyCount, needed });

      if (readyCount >= needed) {
        startMatchLoop(match);
      }
    });

    socket.on('game:leave', () => {
      removeFromQueue(socket);
      removeWaitingRoom(socket);
      handlePlayerLeaveMatch(socket, false);
    });

    socket.on('disconnect', () => {
      removeFromQueue(socket);
      removeWaitingRoom(socket);
      handlePlayerLeaveMatch(socket, true);
    });
  });

  async function listen(port = process.env.PORT || 3000) {
    await new Promise((resolve) => {
      httpServer.listen(port, resolve);
    });
    const addr = httpServer.address();
    return {
      port: typeof addr === 'object' && addr ? addr.port : port,
      httpServer,
      io,
      app,
    };
  }

  async function close() {
    for (const roomId of Array.from(matches.keys())) {
      cleanupMatch(roomId);
    }
    await new Promise((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  }

  return { app, httpServer, io, listen, close };
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isEntryPoint) {
  const server = createAppServer();
  const port = Number(process.env.PORT) || 3000;
  server.listen(port).then(({ port: boundPort }) => {
    console.log(`Dek Van vs Dog server listening on http://localhost:${boundPort}`);
  });
}
