import test from 'node:test';
import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { GAME_CONFIG } from '../shared/constants.js';
import { BotController, GameEngine } from '../shared/gameEngine.js';
import { createAppServer } from '../server/index.js';

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for event "${eventName}"`));
    }, timeoutMs);
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

test('GameEngine initializes with expected defaults and reset()', () => {
  const engine = new GameEngine();
  const s0 = engine.getState();

  assert.equal(s0.status, 'racing');
  assert.equal(s0.trackLength, GAME_CONFIG.TRACK_LENGTH);
  assert.equal(s0.dekvan.pos, GAME_CONFIG.DEKVAN_START);
  assert.equal(s0.dog.pos, GAME_CONFIG.DOG_START);
  assert.equal(s0.dog.stamina, GAME_CONFIG.DOG_STAMINA_MAX);
  assert.equal(s0.winner, null);

  engine.setDekVanInput(true, 0);
  engine.step(0.5, 500);
  assert.ok(engine.getState().dekvan.pos > GAME_CONFIG.DEKVAN_START);

  engine.reset();
  const s1 = engine.getState();
  assert.equal(s1.dekvan.pos, GAME_CONFIG.DEKVAN_START);
  assert.equal(s1.dekvan.speed, 0);
  assert.equal(s1.dekvan.sustain, 0);
  assert.equal(s1.elapsedMs, 0);
});

test('Dek Van ramps sustain over ~2.2s and coasts smoothly on breath pause', () => {
  const engine = new GameEngine();
  engine.setDekVanInput(true, 0);

  // Step 1.1s (~50% sustain)
  for (let i = 1; i <= 33; i += 1) {
    engine.step(1 / 30, (i * 1000) / 30);
  }
  const mid = engine.getState();
  assert.ok(mid.dekvan.sustain > 0.45 && mid.dekvan.sustain < 0.56);

  // Step another 1.2s -> 100% sustain and near max speed
  for (let i = 34; i <= 70; i += 1) {
    engine.step(1 / 30, (i * 1000) / 30);
  }
  const full = engine.getState();
  assert.equal(full.dekvan.sustain, 1);
  assert.ok(full.dekvan.speed > GAME_CONFIG.DEKVAN_MAX_SPEED * 0.92);

  // Breath pause: sustain drops quickly, but speed coasts smoothly (not instant 0)
  engine.setDekVanInput(false, 2400);
  const speedBeforeCoast = full.dekvan.speed;
  engine.step(0.25, 2650);
  const coasting = engine.getState();
  assert.ok(coasting.dekvan.sustain < full.dekvan.sustain);
  assert.ok(coasting.dekvan.speed > speedBeforeCoast * 0.65);
  assert.ok(coasting.dekvan.speed < speedBeforeCoast);
});

test('Dog bark cooldown, rhythmic combo bonus, tolerance break, and stamina cost', () => {
  const engine = new GameEngine();

  // First bark at t=0
  const b1 = engine.triggerDogBark(0);
  assert.equal(b1.accepted, true);
  assert.equal(b1.isRhythmic, false);
  assert.equal(b1.combo, 0);
  assert.equal(
    engine.getState().dog.stamina,
    GAME_CONFIG.DOG_STAMINA_MAX - GAME_CONFIG.DOG_BARK_STAMINA_COST
  );

  // Too fast (100ms < 180ms cooldown) -> rejected
  const tooSoon = engine.triggerDogBark(100);
  assert.equal(tooSoon.accepted, false);

  // Second bark at t=400ms (in [250, 670]) -> rhythmic combo 1, lower stamina cost
  const staminaBeforeRhythm = engine.getState().dog.stamina;
  const speedBeforeRhythm = engine.getState().dog.speed;
  const b2 = engine.triggerDogBark(400);
  assert.equal(b2.accepted, true);
  assert.equal(b2.isRhythmic, true);
  assert.equal(b2.combo, 1);
  assert.equal(
    engine.getState().dog.stamina,
    staminaBeforeRhythm - GAME_CONFIG.DOG_RHYTHM_STAMINA_COST
  );
  assert.ok(
    engine.getState().dog.speed - speedBeforeRhythm >
      GAME_CONFIG.DOG_BARK_IMPULSE * 1.1
  );

  // Third bark at t=820ms (interval=420ms, +5% within 20% tolerance) -> combo 2
  const b3 = engine.triggerDogBark(820);
  assert.equal(b3.accepted, true);
  assert.equal(b3.isRhythmic, true);
  assert.equal(b3.combo, 2);

  // Fourth bark at t=1470ms (interval=650ms, >20% off ~406ms baseline) -> rhythm broken
  const b4 = engine.triggerDogBark(1470);
  assert.equal(b4.accepted, true);
  assert.equal(b4.isRhythmic, false);
  assert.equal(b4.combo, 0);
});

test('Dog stamina depletion triggers exhaustion lockout and recovers after 1500ms', () => {
  const engine = new GameEngine();
  let t = 0;
  let exhaustResult = null;

  // Non-rhythmic rapid barks at 200ms (outside 250-670ms rhythm window) drain 16 stamina each
  for (let i = 0; i < 12; i += 1) {
    const res = engine.triggerDogBark(t);
    if (res.exhausted) {
      exhaustResult = res;
      break;
    }
    t += 200;
    engine.step(0.2, t);
  }

  assert.ok(exhaustResult !== null && exhaustResult.exhausted === true);
  assert.equal(
    engine.getState().dog.exhaustedMs,
    GAME_CONFIG.DOG_EXHAUST_DURATION_MS
  );

  // Bark rejected while exhausted
  const blocked = engine.triggerDogBark(t + 300);
  assert.equal(blocked.accepted, false);
  assert.equal(blocked.exhausted, true);

  // Advance past 1500ms exhaust duration
  for (let i = 0; i < 16; i += 1) {
    t += 100;
    engine.step(0.1, t);
  }
  assert.equal(engine.getState().dog.exhaustedMs, 0);

  const recovered = engine.triggerDogBark(t + 100);
  assert.equal(recovered.accepted, true);
  assert.equal(recovered.exhausted, false);
});

test('Win conditions: dog catches Dek Van vs Dek Van crosses finish line', () => {
  // Case 1: Dek Van stays idle -> Dog catches up
  const catchEngine = new GameEngine();
  let t = 0;
  while (catchEngine.getState().status === 'racing' && t < 30000) {
    t += 50;
    catchEngine.step(0.05, t);
  }
  const catchState = catchEngine.getState();
  assert.equal(catchState.status, 'finished');
  assert.equal(catchState.winner, 'dog');
  assert.equal(catchState.winReason, 'caught');
  assert.ok(catchState.dog.pos >= catchState.dekvan.pos);

  // Case 2: Dek Van holds full throttle, Dog does not bark -> Dek Van finishes
  const finishEngine = new GameEngine();
  finishEngine.setDekVanInput(true, 0);
  t = 0;
  while (finishEngine.getState().status === 'racing' && t < 30000) {
    t += 50;
    finishEngine.step(0.05, t);
  }
  const finishState = finishEngine.getState();
  assert.equal(finishState.status, 'finished');
  assert.equal(finishState.winner, 'dekvan');
  assert.equal(finishState.winReason, 'finished');
  assert.equal(finishState.dekvan.pos, GAME_CONFIG.TRACK_LENGTH);
});

test('BotController simulates realistic Dek Van and Dog behaviors', () => {
  const engine = new GameEngine();
  const dekvanBot = new BotController('dekvan');
  const dogBot = new BotController('dog');

  let sawTrue = false;
  let sawFalse = false;
  let barkedCount = 0;
  let rhythmicCount = 0;

  let t = 0;
  for (let step = 0; step < 300; step += 1) {
    t += 1000 / 30;
    const dOut = dekvanBot.update(engine, t);
    if (dOut.active) sawTrue = true;
    else sawFalse = true;

    const dogOut = dogBot.update(engine, t);
    if (dogOut.barked) {
      barkedCount += 1;
      if (dogOut.isRhythmic) rhythmicCount += 1;
    }

    const st = engine.step(1 / 30, t);
    if (st.status === 'finished') break;
  }

  assert.equal(sawTrue, true);
  assert.equal(sawFalse, true);
  assert.ok(barkedCount >= 5);
  assert.ok(rhythmicCount >= 2);
});

test('Server integration: health, static routes, matchmaking, rooms, bot, and disconnect win', async () => {
  const srv = createAppServer({ countdownMs: 60, tickRate: 30 });
  const { port } = await srv.listen(0);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Health, favicon & shared static serving
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 204);

    const constantsRes = await fetch(`${baseUrl}/shared/constants.js`);
    assert.equal(constantsRes.status, 200);
    const constantsBody = await constantsRes.text();
    assert.ok(constantsBody.includes('TRACK_LENGTH'));

    // Quick Match queue join/leave + 2-player pairing
    const c1 = createClient(baseUrl, { transports: ['websocket'] });
    const c2 = createClient(baseUrl, { transports: ['websocket'] });
    await Promise.all([
      waitForEvent(c1, 'connect'),
      waitForEvent(c2, 'connect'),
    ]);

    const qWait = waitForEvent(c1, 'queue:status');
    c1.emit('queue:join');
    assert.deepEqual(await qWait, { waiting: true });

    const qLeave = waitForEvent(c1, 'queue:status');
    c1.emit('queue:leave');
    assert.deepEqual(await qLeave, { waiting: false });

    const m1Promise = waitForEvent(c1, 'match:start');
    const m2Promise = waitForEvent(c2, 'match:start');
    c1.emit('queue:join');
    c2.emit('queue:join');
    const [m1, m2] = await Promise.all([m1Promise, m2Promise]);

    assert.equal(m1.mode, 'queue');
    assert.equal(m1.opponentType, 'human');
    assert.equal(m1.roomId, m2.roomId);
    assert.notEqual(m1.role, m2.role);

    // Wait for racing state packet, then disconnect c2 -> c1 wins by disconnect
    await waitForEvent(c1, 'game:state');
    const disconnectWinPromise = waitForEvent(c1, 'game:over');
    c2.disconnect();
    const disconnectWin = await disconnectWinPromise;
    assert.equal(disconnectWin.winner, m1.role);
    assert.equal(disconnectWin.reason, 'disconnect');

    c1.emit('game:leave');

    // Private Room creation, error on invalid code, and join
    const c3 = createClient(baseUrl, { transports: ['websocket'] });
    await waitForEvent(c3, 'connect');

    const badRoomErr = waitForEvent(c3, 'room:error');
    c3.emit('room:join', { code: 'ZZZZ' });
    const errPayload = await badRoomErr;
    assert.ok(typeof errPayload.message === 'string' && errPayload.message.length > 0);

    const createdPromise = waitForEvent(c1, 'room:created');
    c1.emit('room:create');
    const { code } = await createdPromise;
    assert.match(code, /^[A-Z0-9]{4}$/);

    const p1Promise = waitForEvent(c1, 'match:start');
    const p2Promise = waitForEvent(c3, 'match:start');
    c3.emit('room:join', { code });
    const [pm1, pm3] = await Promise.all([p1Promise, p2Promise]);
    assert.equal(pm1.mode, 'private');
    assert.equal(pm1.roomId, pm3.roomId);
    assert.notEqual(pm1.role, pm3.role);

    // Disconnect during countdown also awards win
    const countdownDisconnectPromise = waitForEvent(c1, 'game:over');
    c3.disconnect();
    const countdownWin = await countdownDisconnectPromise;
    assert.equal(countdownWin.winner, pm1.role);
    assert.equal(countdownWin.reason, 'disconnect');

    // VS Bot + input + rematch
    c1.emit('game:leave');
    const botStartPromise = waitForEvent(c1, 'match:start');
    c1.emit('bot:start', { preferredRole: 'dekvan' });
    const botMatch = await botStartPromise;
    assert.equal(botMatch.mode, 'bot');
    assert.equal(botMatch.role, 'dekvan');
    assert.equal(botMatch.opponentType, 'bot');

    const statePacket = await waitForEvent(c1, 'game:state');
    assert.equal(typeof statePacket.dekvan.pos, 'number');
    assert.equal(typeof statePacket.dog.pos, 'number');

    // Leave active bot match cleanly
    c1.emit('game:leave');
    c1.disconnect();
  } finally {
    await srv.close();
  }
});
