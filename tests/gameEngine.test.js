import test from 'node:test';
import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { GAME_CONFIG, SKINS } from '../shared/constants.js';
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
  assert.equal(s0.dog.comboStacks, 0);
  assert.equal(s0.dekvan.supermanMs, 0);
  assert.equal(s0.dekvan.wheelieReady, false);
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

test('Dek Van ramps sustain, coasts on pause, and charges 3s Wheelie persistently', () => {
  const engine = new GameEngine();
  engine.setDekVanInput(true, 0, false);

  // Step 1.1s (~50% sustain)
  for (let i = 1; i <= 33; i += 1) {
    engine.step(1 / 30, (i * 1000) / 30);
  }
  const mid = engine.getState();
  assert.ok(mid.dekvan.sustain > 0.45 && mid.dekvan.sustain < 0.56);
  assert.equal(mid.dekvan.wheelieReady, false);

  // Step to 3.1s continuous sustain -> wheelieReady = true
  for (let i = 34; i <= 93; i += 1) {
    engine.step(1 / 30, (i * 1000) / 30);
  }
  const full = engine.getState();
  assert.equal(full.dekvan.sustain, 1);
  assert.equal(full.dekvan.wheelieReady, true);
  assert.ok(full.dekvan.speed > GAME_CONFIG.DEKVAN_MAX_SPEED * 0.94);

  // Breath pause: speed coasts smoothly and wheelieReady stays true
  engine.setDekVanInput(false, 3100);
  const speedBeforeCoast = full.dekvan.speed;
  engine.step(0.25, 3350);
  const coasting = engine.getState();
  assert.ok(coasting.dekvan.sustain < full.dekvan.sustain);
  assert.ok(coasting.dekvan.speed > speedBeforeCoast * 0.65);
  assert.equal(coasting.dekvan.wheelieReady, true);

  // Trigger Wheelie boost -> faster than normal DEKVAN_MAX_SPEED
  engine.setDekVanInput(true, 3400);
  const wRes = engine.triggerDekVanWheelie(3400);
  assert.equal(wRes.accepted, true);
  assert.equal(wRes.wheelieMs, GAME_CONFIG.DEKVAN_WHEELIE_DURATION_MS);
  for (let i = 0; i < 30; i += 1) {
    engine.step(1 / 30);
  }
  const wheelieState = engine.getState();
  assert.equal(wheelieState.dekvan.wheelieReady, false);
  assert.ok(wheelieState.dekvan.wheelieMs > 0);
  assert.ok(wheelieState.dekvan.speed > GAME_CONFIG.DEKVAN_MAX_SPEED * 1.05);
});

test('Dog loudness combo stacks 0->5 persistently, boosts impulse, and enables Leap', () => {
  const engine = new GameEngine();

  // Normal soft bark (not touching combo line) -> accepted, comboStacks stays 0
  const b1 = engine.triggerDogBark(0, false);
  assert.equal(b1.accepted, true);
  assert.equal(b1.isCombo, false);
  assert.equal(b1.comboStacks, 0);
  assert.equal(
    engine.getState().dog.stamina,
    GAME_CONFIG.DOG_STAMINA_MAX - GAME_CONFIG.DOG_BARK_STAMINA_COST
  );

  // Too fast (< 180ms cooldown) -> rejected
  assert.equal(engine.triggerDogBark(100, true).accepted, false);

  // Loud combo barks build persistent stacks regardless of timing gap
  const staminaBefore = engine.getState().dog.stamina;
  const speedBefore = engine.getState().dog.speed;
  const c1 = engine.triggerDogBark(1200, true);
  assert.equal(c1.accepted, true);
  assert.equal(c1.isCombo, true);
  assert.equal(c1.comboStacks, 1);
  assert.equal(
    engine.getState().dog.stamina,
    staminaBefore - GAME_CONFIG.DOG_COMBO_STAMINA_COST
  );
  assert.ok(
    engine.getState().dog.speed - speedBefore > GAME_CONFIG.DOG_BARK_IMPULSE * 1.2
  );

  // Soft bark in between must NOT reset comboStacks
  const softMid = engine.triggerDogBark(1500, false);
  assert.equal(softMid.accepted, true);
  assert.equal(softMid.comboStacks, 1);

  // Build up to 5 stacks
  let t = 2000;
  for (let s = 2; s <= 5; s += 1) {
    engine.step(0.6);
    t += 600;
    const res = engine.triggerDogBark(t, true);
    assert.equal(res.accepted, true);
    assert.equal(res.comboStacks, s);
  }
  assert.equal(engine.getState().dog.comboStacks, 5);

  // Leap consumes 5->0 stacks and launches dog forward
  const preLeapSpeed = engine.getState().dog.speed;
  const leapRes = engine.triggerDogLeap(t + 100);
  assert.equal(leapRes.accepted, true);
  assert.equal(leapRes.comboStacks, 0);
  assert.equal(leapRes.leapMs, GAME_CONFIG.DOG_LEAP_DURATION_MS);
  assert.ok(engine.getState().dog.speed > preLeapSpeed);
});

test('Dog stamina depletion locks out barking for 1500ms but keeps comboStacks', () => {
  const engine = new GameEngine();
  engine.triggerDogBark(0, true); // 1 stack
  let t = 250;
  let exhaustResult = null;

  for (let i = 0; i < 12; i += 1) {
    const res = engine.triggerDogBark(t, false);
    if (res.exhausted) {
      exhaustResult = res;
      break;
    }
    t += 220;
    engine.step(0.22);
  }

  assert.ok(exhaustResult !== null && exhaustResult.exhausted === true);
  assert.equal(
    engine.getState().dog.exhaustedMs,
    GAME_CONFIG.DOG_EXHAUST_DURATION_MS
  );
  assert.equal(engine.getState().dog.comboStacks, 1);

  const blocked = engine.triggerDogBark(t + 300, true);
  assert.equal(blocked.accepted, false);
  assert.equal(blocked.exhausted, true);

  for (let i = 0; i < 16; i += 1) {
    engine.step(0.1);
  }
  assert.equal(engine.getState().dog.exhaustedMs, 0);

  const recovered = engine.triggerDogBark(t + 1700, true);
  assert.equal(recovered.accepted, true);
  assert.equal(recovered.comboStacks, 2);
});

test('2D contact hitbox: ground dog caught on touch, Superman dodges 0.5s (+2s CD), leaping dog catches Superman', () => {
  // Case A: Normal touch at CONTACT_DISTANCE ends game immediately
  const touchEngine = new GameEngine();
  touchEngine.dog.pos = touchEngine.dekvan.pos - GAME_CONFIG.CONTACT_DISTANCE - 1;
  touchEngine.step(0.1);
  assert.equal(touchEngine.getState().status, 'finished');
  assert.equal(touchEngine.getState().winner, 'dog');
  assert.equal(touchEngine.getState().winReason, 'caught');

  // Case B: Superman dodges ground dog for 0.5s, then 2.0s cooldown applies
  const dodgeEngine = new GameEngine();
  dodgeEngine.dog.pos = dodgeEngine.dekvan.pos - GAME_CONFIG.CONTACT_DISTANCE + 2;
  dodgeEngine.setDekVanInput(true, 0, true);
  assert.equal(dodgeEngine.getState().dekvan.supermanMs, 500);

  dodgeEngine.step(0.25); // still in Superman (250ms left)
  assert.equal(dodgeEngine.getState().status, 'racing');
  assert.ok(dodgeEngine.getState().dekvan.supermanMs > 0);

  // Finish remaining Superman duration -> enters 2000ms cooldown
  dodgeEngine.step(0.25);
  assert.equal(dodgeEngine.getState().dekvan.supermanMs, 0);
  assert.equal(dodgeEngine.getState().dekvan.supermanCooldownMs, 2000);

  // Ground dog touches after Superman ends -> caught!
  dodgeEngine.dog.pos = dodgeEngine.dekvan.pos - GAME_CONFIG.CONTACT_DISTANCE + 1;
  dodgeEngine.step(0.05);
  assert.equal(dodgeEngine.getState().status, 'finished');
  assert.equal(dodgeEngine.getState().winner, 'dog');

  // Case C: Dog Leaping catches Dek Van even during Superman pose!
  const leapCatchEngine = new GameEngine();
  leapCatchEngine.dog.comboStacks = 5;
  leapCatchEngine.triggerDogLeap(0);
  leapCatchEngine.setDekVanInput(true, 0, true); // Superman active
  leapCatchEngine.dog.pos = leapCatchEngine.dekvan.pos - GAME_CONFIG.CONTACT_DISTANCE + 1;
  leapCatchEngine.step(0.05);
  assert.equal(leapCatchEngine.getState().status, 'finished');
  assert.equal(leapCatchEngine.getState().winner, 'dog');
  assert.equal(leapCatchEngine.getState().winReason, 'caught');
});

test('Dek Van reaching 1000m ends with winReason redlight', () => {
  const finishEngine = new GameEngine();
  finishEngine.setDekVanInput(true, 0, false);
  let t = 0;
  while (finishEngine.getState().status === 'racing' && t < 30000) {
    t += 50;
    finishEngine.step(0.05, t);
  }
  const finishState = finishEngine.getState();
  assert.equal(finishState.status, 'finished');
  assert.equal(finishState.winner, 'dekvan');
  assert.equal(finishState.winReason, 'redlight');
  assert.equal(finishState.dekvan.pos, GAME_CONFIG.TRACK_LENGTH);
});

test('BotController simulates v2 Dek Van and Dog behaviors', () => {
  const engine = new GameEngine();
  const dekvanBot = new BotController('dekvan');
  const dogBot = new BotController('dog');

  let sawTrue = false;
  let sawFalse = false;
  let barkedCount = 0;
  let comboCount = 0;

  let t = 0;
  for (let step = 0; step < 360; step += 1) {
    t += 1000 / 30;
    const dOut = dekvanBot.update(engine, t);
    if (dOut.active) sawTrue = true;
    else sawFalse = true;

    const dogOut = dogBot.update(engine, t);
    if (dogOut.barked) {
      barkedCount += 1;
      if (dogOut.isCombo) comboCount += 1;
    }

    const st = engine.step(1 / 30, t);
    if (st.status === 'finished') break;
  }

  assert.equal(sawTrue, true);
  assert.equal(sawFalse, true);
  assert.ok(barkedCount >= 5);
  assert.ok(comboCount >= 1);
});

test('Server integration: skins, v2 inputs/skills, matchmaking, rooms, bot, and disconnect win', async () => {
  const srv = createAppServer({ countdownMs: 60, tickRate: 30 });
  const { port } = await srv.listen(0);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 204);

    const constantsRes = await fetch(`${baseUrl}/shared/constants.js`);
    assert.equal(constantsRes.status, 200);
    const constantsBody = await constantsRes.text();
    assert.ok(constantsBody.includes('SKINS'));

    // Quick Match with skins
    const c1 = createClient(baseUrl, { transports: ['websocket'] });
    const c2 = createClient(baseUrl, { transports: ['websocket'] });
    await Promise.all([
      waitForEvent(c1, 'connect'),
      waitForEvent(c2, 'connect'),
    ]);

    const m1Promise = waitForEvent(c1, 'match:start');
    const m2Promise = waitForEvent(c2, 'match:start');
    c1.emit('queue:join', { skins: { dekvan: 'black_gold', dog: 'seven' } });
    c2.emit('queue:join', { skins: { dekvan: 'neon_green', dog: 'stray' } });
    const [m1, m2] = await Promise.all([m1Promise, m2Promise]);

    assert.equal(m1.mode, 'queue');
    assert.notEqual(m1.role, m2.role);
    assert.ok(Object.keys(SKINS.dekvan).includes(m1.skins.dekvan));
    assert.ok(Object.keys(SKINS.dog).includes(m1.skins.dog));
    assert.deepEqual(m1.skins, m2.skins);

    const disconnectWinPromise = waitForEvent(c1, 'game:over');
    c2.disconnect();
    const disconnectWin = await disconnectWinPromise;
    assert.equal(disconnectWin.winner, m1.role);
    assert.equal(disconnectWin.reason, 'disconnect');

    c1.emit('game:leave');

    // Private Room creation & join
    const c3 = createClient(baseUrl, { transports: ['websocket'] });
    await waitForEvent(c3, 'connect');

    const createdPromise = waitForEvent(c1, 'room:created');
    c1.emit('room:create', { skins: { dekvan: 'blue_race', dog: 'ibo' } });
    const { code } = await createdPromise;
    assert.match(code, /^[A-Z0-9]{4}$/);

    const p1Promise = waitForEvent(c1, 'match:start');
    const p2Promise = waitForEvent(c3, 'match:start');
    c3.emit('room:join', { code, skins: { dekvan: 'pink_drag', dog: 'black' } });
    const [pm1, pm3] = await Promise.all([p1Promise, p2Promise]);
    assert.equal(pm1.mode, 'private');
    assert.notEqual(pm1.role, pm3.role);
    c3.disconnect();
    await waitForEvent(c1, 'game:over');

    // VS Bot as Dog: test loudness combo barks -> 5 stacks -> input:skill leap
    c1.emit('game:leave');
    const botStartPromise = waitForEvent(c1, 'match:start');
    c1.emit('bot:start', {
      preferredRole: 'dog',
      skins: { dekvan: 'pink_drag', dog: 'stray' },
    });
    const botMatch = await botStartPromise;
    assert.equal(botMatch.role, 'dog');
    assert.equal(botMatch.skins.dog, 'stray');

    await waitForEvent(c1, 'game:state'); // racing started
    c1.emit('input:bark', { isCombo: true });
    await new Promise((r) => setTimeout(r, 80));
    const afterBark = await waitForEvent(c1, 'game:state');
    assert.ok(afterBark.dog.comboStacks >= 1);

    c1.emit('game:leave');
    c1.disconnect();
  } finally {
    await srv.close();
  }
});
