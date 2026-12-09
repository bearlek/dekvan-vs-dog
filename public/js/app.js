import { GAME_CONFIG } from '/shared/constants.js';
import { GameEngine, BotController } from '/shared/gameEngine.js';
import { MicEngine } from '/js/audio/micEngine.js';
import { CalibrationManager } from '/js/audio/calibration.js';
import { SfxEngine } from '/js/audio/sfxEngine.js';
import { SoiRenderer } from '/js/renderer.js';
import { NetClient } from '/js/netClient.js';

const $ = (id) => document.getElementById(id);

const dom = {
  canvasStage: document.querySelector('.canvas-stage'),
  canvas: $('gameCanvas'),
  visibilityBanner: $('visibilityBanner'),
  btnDismissVisibility: $('btnDismissVisibility'),

  btnAudioMode: $('btnAudioMode'),
  audioModeIcon: $('audioModeIcon'),
  audioModeLabel: $('audioModeLabel'),
  btnMute: $('btnMute'),
  muteIcon: $('muteIcon'),
  muteLabel: $('muteLabel'),

  lobbyOverlay: $('lobbyOverlay'),
  calStatusBadge: $('calStatusBadge'),
  calStatusDetail: $('calStatusDetail'),
  btnOpenCalibration: $('btnOpenCalibration'),
  btnQuickMatch: $('btnQuickMatch'),
  btnCreateRoom: $('btnCreateRoom'),
  inputRoomCode: $('inputRoomCode'),
  btnJoinRoom: $('btnJoinRoom'),
  btnStartBot: $('btnStartBot'),
  btnStartLocal: $('btnStartLocal'),
  lobbyError: $('lobbyError'),

  waitingOverlay: $('waitingOverlay'),
  waitingTitle: $('waitingTitle'),
  waitingDesc: $('waitingDesc'),
  roomCodeDisplay: $('roomCodeDisplay'),
  roomCodeText: $('roomCodeText'),
  btnCopyRoomCode: $('btnCopyRoomCode'),
  btnCancelWait: $('btnCancelWait'),

  resultOverlay: $('resultOverlay'),
  resultBadge: $('resultBadge'),
  resultHeadline: $('resultHeadline'),
  resultSubline: $('resultSubline'),
  resultStats: $('resultStats'),
  rematchStatusText: $('rematchStatusText'),
  btnRematch: $('btnRematch'),
  btnBackLobby: $('btnBackLobby'),

  raceHud: $('raceHud'),
  hudRoleBadge: $('hudRoleBadge'),
  hudRolePrompt: $('hudRolePrompt'),
  btnHudMicToggle: $('btnHudMicToggle'),
  btnHudLeave: $('btnHudLeave'),
  micLevelText: $('micLevelText'),
  micLevelFill: $('micLevelFill'),
  micThresholdMarker: $('micThresholdMarker'),
  gaugeLabel: $('gaugeLabel'),
  gaugeValueText: $('gaugeValueText'),
  gaugeFill: $('gaugeFill'),
  hudSpeedPill: $('hudSpeedPill'),
  hudExtraPill: $('hudExtraPill'),
  hudConnPill: $('hudConnPill'),
  simKeyHint: $('simKeyHint'),
  btnSimDekVan: $('btnSimDekVan'),
  btnSimBark: $('btnSimBark'),

  calibrationModal: $('calibrationModal'),
  btnCloseCalibration: $('btnCloseCalibration'),
  calStepInstruction: $('calStepInstruction'),
  calProgressFill: $('calProgressFill'),
  calLiveLevel: $('calLiveLevel'),
  calStepTimer: $('calStepTimer'),
  calResultSummary: $('calResultSummary'),
  btnCalReset: $('btnCalReset'),
  btnCalAction: $('btnCalAction'),
};

const micEngine = new MicEngine();
const calibration = new CalibrationManager();
const sfxEngine = new SfxEngine();
const renderer = new SoiRenderer(dom.canvas);
const netClient = new NetClient();

const appState = {
  screen: 'lobby', // 'lobby' | 'waiting' | 'countdown' | 'racing' | 'finished'
  mode: null, // 'queue' | 'private' | 'bot' | 'local'
  myRole: 'dekvan', // 'dekvan' | 'dog'
  countdownText: '',
  goBannerUntilMs: 0,
  countdownTimers: [],

  // Local offline engine state
  localEngine: null,
  localBot: null,
  localStats: null,
  lastLoopTs: 0,
  rafId: null,

  // Calibration wizard state
  calStepIndex: 0, // 0: ready step1, 1: ready step2, 2: ready step3, 3: done
  calRunning: false,
  calAbort: null,
};

function showLobbyError(msg) {
  if (!msg) {
    dom.lobbyError.textContent = '';
    dom.lobbyError.classList.add('hidden');
    return;
  }
  dom.lobbyError.textContent = msg;
  dom.lobbyError.classList.remove('hidden');
}

function getSelectedRadio(name, fallback) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

function updateAudioUi() {
  const mode = sfxEngine.getAudioMode();
  const isHeadphone = mode === 'headphone';
  dom.audioModeIcon.textContent = isHeadphone ? '🎧' : '🔊';
  dom.audioModeLabel.textContent = isHeadphone ? 'หูฟัง (เสียงเต็ม)' : 'ลำโพง (กันหอน)';
  dom.btnAudioMode.classList.toggle('active-speaker', !isHeadphone);

  const muted = sfxEngine.isMuted();
  dom.muteIcon.textContent = muted ? '🔇' : '🔊';
  dom.muteLabel.textContent = muted ? 'ปิดเสียง' : 'SFX';
  dom.btnMute.classList.toggle('muted', muted);
}

function updateCalibrationStatusUi() {
  const profile = calibration.load();
  if (profile) {
    dom.calStatusBadge.textContent = 'ตั้งค่าไมค์แล้ว ✓';
    dom.calStatusBadge.classList.remove('uncalibrated');
    dom.calStatusBadge.classList.add('calibrated');
    dom.calStatusDetail.textContent = `Noise ${profile.noiseFloor} · แว้น ${profile.dekVanThreshold} · เห่า ${profile.barkThreshold}`;
  } else {
    dom.calStatusBadge.textContent = 'ยังไม่ได้ตั้งค่าไมค์';
    dom.calStatusBadge.classList.remove('calibrated');
    dom.calStatusBadge.classList.add('uncalibrated');
    dom.calStatusDetail.textContent = 'แนะนำให้ตั้งค่าไมค์ 3 ขั้นตอน หรือใช้โหมดจำลองเสียง';
  }
  updateThresholdMarker();
}

function updateThresholdMarker() {
  const t = micEngine.getThresholds();
  const span = Math.max(0.02, t.dekVanPeak - t.noiseFloor);
  const activeThreshold = appState.myRole === 'dog' ? t.barkThreshold : t.dekVanThreshold;
  const pct = Math.min(95, Math.max(5, ((activeThreshold - t.noiseFloor) / span) * 100));
  dom.micThresholdMarker.style.left = `${pct.toFixed(1)}%`;
}

function updateMicButtonUi() {
  const running = micEngine.isRunning();
  dom.btnHudMicToggle.textContent = running ? '🎙️ ไมค์เปิดอยู่' : '🎙️ เปิดไมค์';
  dom.btnHudMicToggle.classList.toggle('btn-accent', running);
  dom.btnHudMicToggle.classList.toggle('btn-secondary', !running);
}

function setScreen(screen) {
  appState.screen = screen;
  const isLobby = screen === 'lobby';
  const hasModalOverlay = isLobby || screen === 'waiting' || screen === 'finished';
  dom.canvasStage.classList.toggle('lobby-active', isLobby);
  dom.canvasStage.classList.toggle('overlay-active', hasModalOverlay);
  dom.lobbyOverlay.classList.toggle('hidden', !isLobby);
  dom.waitingOverlay.classList.toggle('hidden', screen !== 'waiting');
  dom.resultOverlay.classList.toggle('hidden', screen !== 'finished');

  const inMatch = screen === 'countdown' || screen === 'racing';
  dom.canvasStage.classList.toggle('match-active', inMatch);
  dom.raceHud.classList.toggle('hidden', !inMatch);

  if (screen === 'lobby') {
    dom.visibilityBanner.classList.add('hidden');
    sfxEngine.updateEngine(0, false);
  }
}

function configureRoleHud(role, mode) {
  appState.myRole = role;
  const isDekvan = role === 'dekvan';
  dom.hudRoleBadge.textContent = isDekvan ? '🏍️ เด็กแว้น' : '🐕 หมาปากซอย';
  dom.hudRoleBadge.className = `hud-role-badge ${role}`;
  dom.hudRolePrompt.textContent = isDekvan
    ? 'ลากเสียง "แง๊นนนน!" ต่อเนื่อง เพื่อเร่งเครื่องเข้าเส้นชัย!'
    : 'เห่า "โฮ่ง!" เป็นจังหวะ (0.25–0.67 วิ) เพื่อติดคอมโบพุ่งไล่กวด!';

  dom.gaugeLabel.textContent = isDekvan ? '🔥 พลังลากเสียง (Sustain)' : '⚡ พลังความอึด (Stamina)';
  dom.simKeyHint.textContent = isDekvan
    ? 'กดค้าง Spacebar หรือปุ่มด้านซ้ายเพื่อ "แง๊นนน"'
    : 'เคาะ Spacebar หรือแตะปุ่มด้านขวาเพื่อ "โฮ่ง!"';
  dom.btnSimDekVan.disabled = !isDekvan;
  dom.btnSimBark.disabled = isDekvan;

  const modeNames = {
    queue: 'ออนไลน์ (สุ่มจับคู่)',
    private: 'ห้องส่วนตัว',
    bot: 'VS Bot (เซิร์ฟเวอร์)',
    local: 'ฝึกซ้อมออฟไลน์',
  };
  dom.hudConnPill.textContent = `โหมด: ${modeNames[mode] || mode}`;
  updateThresholdMarker();
}

function clearCountdownTimers() {
  for (const id of appState.countdownTimers) {
    clearTimeout(id);
  }
  appState.countdownTimers = [];
}

function syncInitialRaceInput() {
  if (appState.screen !== 'racing' || appState.myRole !== 'dekvan') return;
  const active = Boolean(micEngine.getMetrics().dekVanActive);
  if (!active) return;
  if (appState.mode === 'local' && appState.localEngine) {
    appState.localEngine.setDekVanInput(true, appState.localEngine.elapsedMs);
  } else {
    netClient.sendDekVanInput(true);
  }
}

function startCountdown(countdownMs, onGo) {
  clearCountdownTimers();
  setScreen('countdown');
  renderer.resetEffects();

  const steps = Math.max(1, Math.round(countdownMs / 1000));
  for (let i = 0; i < steps; i += 1) {
    const num = steps - i;
    const t = setTimeout(() => {
      if (appState.screen !== 'countdown') return;
      appState.countdownText = String(num);
      sfxEngine.playCountdown(num);
    }, i * 1000);
    appState.countdownTimers.push(t);
  }

  const goTimer = setTimeout(() => {
    if (appState.screen !== 'countdown') return;
    appState.countdownText = 'GO!';
    appState.goBannerUntilMs = performance.now() + 650;
    sfxEngine.playCountdown('GO');
    setScreen('racing');
    if (typeof onGo === 'function') onGo();
    syncInitialRaceInput();
  }, countdownMs);
  appState.countdownTimers.push(goTimer);
}

async function tryEnsureMicDuringMatch() {
  if (micEngine.isRunning()) return;
  try {
    await micEngine.start();
    updateMicButtonUi();
  } catch {
    // Mic permission denied or unavailable: fallback simulated buttons remain ready
    updateMicButtonUi();
  }
}

function showMobileVisibilityReminderIfNeeded() {
  if (window.innerWidth <= 768) {
    dom.visibilityBanner.classList.remove('hidden');
  }
}

function renderResultScreen({ winner, reason, stats }) {
  setScreen('finished');
  micEngine.setSimulatedDekVan(false);
  sfxEngine.updateEngine(0, false);

  const won = winner === appState.myRole;
  sfxEngine.playResult(won);

  dom.resultBadge.textContent = won ? 'VICTORY!' : 'DEFEAT';
  dom.resultBadge.className = `result-badge ${won ? 'win' : 'lose'}`;
  dom.resultHeadline.textContent = won ? '🏆 คุณชนะแล้ว!' : '💥 พ่ายแพ้ในซอยนี้!';

  const reasonMap = {
    caught: '🐕 หมาปากซอยไล่กัดเด็กแว้นทัน!',
    finished: '🏍️ เด็กแว้นซิ่งทะลุเส้นชัย 1,000 ม.!',
    disconnect: '🔌 คู่แข่งหลุดออกจากห้อง',
  };
  dom.resultSubline.textContent = reasonMap[reason] || 'จบการแข่งขัน';

  const sec = ((stats?.elapsedMs || 0) / 1000).toFixed(1);
  const items = [
    { label: 'เวลาที่ใช้', val: `${sec} วิ` },
    { label: 'ระยะเด็กแว้น', val: `${Math.round(stats?.dekvanPos || 0)} ม.` },
    { label: 'ระยะหมาปากซอย', val: `${Math.round(stats?.dogPos || 0)} ม.` },
    {
      label: appState.myRole === 'dekvan' ? 'ความเร็วสูงสุดแว้น' : 'คอมโบเห่าสูงสุด',
      val:
        appState.myRole === 'dekvan'
          ? `${Math.round(stats?.dekvanMaxSpeed || 0)} m/s`
          : `x${stats?.dogMaxCombo || 0} (${stats?.dogBarkCount || 0} ครั้ง)`,
    },
  ];

  dom.resultStats.innerHTML = items
    .map(
      (it) =>
        `<div class="stat-item"><span class="stat-label">${it.label}</span><span class="stat-val">${it.val}</span></div>`
    )
    .join('');

  dom.rematchStatusText.classList.add('hidden');
  dom.rematchStatusText.textContent = '';
  dom.btnRematch.disabled = false;
}

// =========================================================
// Main 60fps Render + Local Practice Simulation Loop
// =========================================================
function updateRaceHudTelemetry(state) {
  if (!state) return;
  const isDekvan = appState.myRole === 'dekvan';
  const myUnit = isDekvan ? state.dekvan : state.dog;

  if (isDekvan) {
    const pct = Math.round((myUnit.sustain || 0) * 100);
    dom.gaugeValueText.textContent = `${pct}%`;
    dom.gaugeFill.style.width = `${pct}%`;
    dom.gaugeFill.className = 'meter-fill gauge-fill';
    dom.hudSpeedPill.textContent = `ความเร็ว: ${Math.round(myUnit.speed || 0)} m/s`;
    dom.hudExtraPill.textContent = myUnit.active ? 'สถานะ: กำลังแง๊นนน!' : 'สถานะ: ผ่อน/หายใจ';
  } else {
    const maxStam = myUnit.maxStamina || GAME_CONFIG.DOG_STAMINA_MAX;
    const pct = Math.round(((myUnit.stamina || 0) / maxStam) * 100);
    dom.gaugeValueText.textContent = `${pct}%`;
    dom.gaugeFill.style.width = `${pct}%`;
    const isExhausted = (myUnit.exhaustedMs || 0) > 0;
    const isRhythm = (myUnit.rhythmCombo || 0) >= 2;
    dom.gaugeFill.className = `meter-fill gauge-fill${isExhausted ? ' exhausted' : isRhythm ? ' rhythm' : ''}`;
    dom.hudSpeedPill.textContent = `ความเร็ว: ${Math.round(myUnit.speed || 0)} m/s`;
    dom.hudExtraPill.textContent = isExhausted
      ? `หอบแฮ่กๆ (${(myUnit.exhaustedMs / 1000).toFixed(1)}วิ)`
      : `คอมโบจังหวะ: x${myUnit.rhythmCombo || 0}`;
  }

  // Update engine SFX smoothly
  const speedRatio = (state.dekvan?.speed || 0) / GAME_CONFIG.DEKVAN_MAX_SPEED;
  sfxEngine.updateEngine(speedRatio, appState.screen === 'racing');
}

function getPreviewIdleState() {
  return {
    status: 'lobby',
    elapsedMs: 0,
    trackLength: GAME_CONFIG.TRACK_LENGTH,
    dekvan: { pos: GAME_CONFIG.DEKVAN_START, speed: 0, sustain: 0, active: false },
    dog: {
      pos: GAME_CONFIG.DOG_START,
      speed: 0,
      stamina: GAME_CONFIG.DOG_STAMINA_MAX,
      maxStamina: GAME_CONFIG.DOG_STAMINA_MAX,
      rhythmCombo: 0,
      isRhythmic: false,
      exhaustedMs: 0,
      lastBarkMs: null,
    },
  };
}

function mainLoop(nowMs) {
  appState.rafId = requestAnimationFrame(mainLoop);
  const dtSec = appState.lastLoopTs > 0 ? Math.min(0.05, (nowMs - appState.lastLoopTs) / 1000) : 1 / 60;
  appState.lastLoopTs = nowMs;

  let renderState = null;

  if (appState.mode === 'local' && appState.localEngine) {
    if (appState.screen === 'racing') {
      const engine = appState.localEngine;
      if (appState.localBot) {
        const botRes = appState.localBot.update(engine, engine.elapsedMs);
        if (botRes?.barked) {
          sfxEngine.playBark(Boolean(botRes.isRhythmic));
        }
      }
      renderState = engine.step(dtSec, engine.elapsedMs);

      appState.localStats.dekvanMaxSpeed = Math.max(
        appState.localStats.dekvanMaxSpeed,
        renderState.dekvan.speed
      );
      appState.localStats.dogMaxSpeed = Math.max(
        appState.localStats.dogMaxSpeed,
        renderState.dog.speed
      );
      appState.localStats.dogMaxCombo = Math.max(
        appState.localStats.dogMaxCombo,
        renderState.dog.rhythmCombo
      );

      if (renderState.status === 'finished') {
        renderResultScreen({
          winner: renderState.winner,
          reason: renderState.winReason,
          stats: {
            elapsedMs: Math.round(renderState.elapsedMs),
            dekvanPos: renderState.dekvan.pos,
            dogPos: renderState.dog.pos,
            dekvanMaxSpeed: appState.localStats.dekvanMaxSpeed,
            dogMaxSpeed: appState.localStats.dogMaxSpeed,
            dogMaxCombo: appState.localStats.dogMaxCombo,
            dogBarkCount: engine.dog.barkCount,
            dogRhythmicBarks: engine.dog.rhythmicBarkCount,
          },
        });
      }
    } else {
      renderState = appState.localEngine.getState();
    }
  } else if (
    appState.mode &&
    appState.mode !== 'local' &&
    (appState.screen === 'countdown' || appState.screen === 'racing' || appState.screen === 'finished')
  ) {
    const interp = netClient.getInterpolatedState(nowMs);
    renderState = interp
      ? { ...interp, status: appState.screen }
      : { ...getPreviewIdleState(), status: appState.screen };
  } else {
    renderState = getPreviewIdleState();
  }

  const showCountdownText =
    appState.screen === 'countdown'
      ? appState.countdownText
      : nowMs < appState.goBannerUntilMs
        ? 'GO!'
        : '';

  renderer.render(renderState, {
    myRole: appState.myRole,
    countdownText: showCountdownText,
    nowMs,
  });

  if (appState.screen === 'racing' || appState.screen === 'countdown') {
    updateRaceHudTelemetry(renderState);
  }
}

// =========================================================
// Audio Input Routing (Mic + Simulated Controls)
// =========================================================
micEngine.onFrame((metrics) => {
  const pct = Math.round((metrics.normalizedLevel || 0) * 100);
  dom.micLevelFill.style.width = `${pct}%`;
  dom.micLevelText.textContent = `${pct}%`;

  if (appState.calRunning) {
    dom.calLiveLevel.textContent = `${pct}%`;
  }
});

micEngine.onDekVanChange((active) => {
  dom.btnSimDekVan.classList.toggle('active', active && appState.myRole === 'dekvan');
  if (appState.screen !== 'racing' || appState.myRole !== 'dekvan') return;

  if (appState.mode === 'local' && appState.localEngine) {
    appState.localEngine.setDekVanInput(active, appState.localEngine.elapsedMs);
  } else {
    netClient.sendDekVanInput(active);
  }
});

micEngine.onBark((ev) => {
  if (appState.screen !== 'racing' || appState.myRole !== 'dog') return;

  if (appState.mode === 'local' && appState.localEngine) {
    const res = appState.localEngine.triggerDogBark(appState.localEngine.elapsedMs);
    if (res.accepted) {
      sfxEngine.playBark(res.isRhythmic);
    }
  } else {
    netClient.sendBark();
    sfxEngine.playBark(Boolean(ev.isRhythmic));
  }
});

// =========================================================
// Local Practice Mode (Phase 3 Offline)
// =========================================================
function startLocalPractice(myRole) {
  showLobbyError('');
  clearCountdownTimers();
  appState.mode = 'local';
  appState.localEngine = new GameEngine();
  appState.localBot = new BotController(myRole === 'dekvan' ? 'dog' : 'dekvan');
  appState.localStats = {
    dekvanMaxSpeed: 0,
    dogMaxSpeed: 0,
    dogMaxCombo: 0,
  };

  configureRoleHud(myRole, 'local');
  showMobileVisibilityReminderIfNeeded();
  tryEnsureMicDuringMatch();

  startCountdown(GAME_CONFIG.COUNTDOWN_MS, () => {
    if (appState.localEngine) {
      appState.localEngine.reset();
    }
    if (appState.localBot) {
      appState.localBot.reset();
    }
  });
}

// =========================================================
// Socket.IO Event Handlers
// =========================================================
netClient.on('queue:status', ({ waiting }) => {
  if (waiting) {
    appState.mode = 'queue';
    dom.waitingTitle.textContent = 'กำลังหาคู่แข่งออนไลน์...';
    dom.waitingDesc.textContent = 'กำลังจับคู่กับผู้เล่นอีกคนในซอย';
    dom.roomCodeDisplay.classList.add('hidden');
    setScreen('waiting');
  }
});

netClient.on('room:created', ({ code }) => {
  appState.mode = 'private';
  dom.waitingTitle.textContent = 'สร้างห้องส่วนตัวสำเร็จ!';
  dom.waitingDesc.textContent = 'ส่งรหัส 4 ตัวนี้ให้เพื่อนเพื่อเข้ามาดวลกัน';
  dom.roomCodeText.textContent = code;
  dom.roomCodeDisplay.classList.remove('hidden');
  setScreen('waiting');
});

netClient.on('room:error', ({ message }) => {
  const errMsg = message || 'เกิดข้อผิดพลาดในการเชื่อมต่อห้อง';
  if (appState.screen === 'finished') {
    dom.rematchStatusText.textContent = `⚠️ ${errMsg}`;
    dom.rematchStatusText.classList.remove('hidden');
    dom.btnRematch.disabled = true;
    return;
  }
  if (appState.screen === 'waiting') {
    setScreen('lobby');
  }
  showLobbyError(errMsg);
});

netClient.on('connect_error', ({ message }) => {
  if (appState.screen === 'waiting') {
    setScreen('lobby');
  }
  showLobbyError(message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
});

netClient.on('match:start', ({ role, mode, countdownMs }) => {
  showLobbyError('');
  appState.mode = mode;
  configureRoleHud(role, mode);
  showMobileVisibilityReminderIfNeeded();
  tryEnsureMicDuringMatch();

  startCountdown(countdownMs ?? GAME_CONFIG.COUNTDOWN_MS);
});

netClient.on('game:state', () => {
  if (appState.screen === 'countdown') {
    clearCountdownTimers();
    appState.countdownText = 'GO!';
    appState.goBannerUntilMs = performance.now() + 500;
    setScreen('racing');
    syncInitialRaceInput();
  }
});

netClient.on('game:over', ({ winner, reason, stats }) => {
  clearCountdownTimers();
  renderResultScreen({ winner, reason, stats });
});

netClient.on('rematch:status', ({ readyCount, needed }) => {
  dom.rematchStatusText.textContent = `พร้อมเล่นอีกรอบแล้ว ${readyCount} / ${needed} คน`;
  dom.rematchStatusText.classList.remove('hidden');
});

// =========================================================
// Calibration 3-Step Wizard
// =========================================================
const CAL_STEPS = [
  {
    key: 'silence',
    btn: 'เริ่มขั้นตอนที่ 1 (เงียบ 2 วิ)',
    text: 'ขั้นตอน 1/3: กรุณาเงียบประมาณ 2 วินาที เพื่อวัดระดับเสียงรบกวนในห้อง',
  },
  {
    key: 'dekvan',
    btn: 'เริ่มขั้นตอนที่ 2 (แง๊น 3 วิ)',
    text: 'ขั้นตอน 2/3: ร้องเสียง "แง๊นนนนนน!" ยาวๆ ต่อเนื่อง 3 วินาที',
  },
  {
    key: 'dog',
    btn: 'เริ่มขั้นตอนที่ 3 (เห่า 3 ครั้ง)',
    text: 'ขั้นตอน 3/3: เห่า "โฮ่ง!" สั้นๆ ชัดๆ 3 ครั้ง (หรือรอจนครบ 6 วินาที)',
  },
];

function updateWizardStepUi() {
  const stepEls = dom.calibrationModal.querySelectorAll('.wizard-step');
  stepEls.forEach((el, idx) => {
    el.classList.toggle('active', idx === appState.calStepIndex);
    el.classList.toggle('done', idx < appState.calStepIndex);
  });

  if (appState.calStepIndex < 3) {
    const cfg = CAL_STEPS[appState.calStepIndex];
    dom.calStepInstruction.textContent = cfg.text;
    dom.btnCalAction.textContent = cfg.btn;
    dom.btnCalAction.disabled = appState.calRunning;
  } else {
    dom.calStepInstruction.textContent = 'ตั้งค่าไมโครโฟนเสร็จสมบูรณ์และบันทึกแล้ว!';
    dom.btnCalAction.textContent = 'เสร็จสิ้น (ปิดหน้าต่าง)';
    dom.btnCalAction.disabled = false;
  }
}

async function openCalibrationModal() {
  appState.calStepIndex = 0;
  appState.calRunning = false;
  dom.calProgressFill.style.width = '0%';
  dom.calStepTimer.textContent = 'พร้อม';
  dom.calResultSummary.classList.add('hidden');
  updateWizardStepUi();
  dom.calibrationModal.classList.remove('hidden');
}

function closeCalibrationModal() {
  if (appState.calAbort) {
    appState.calAbort.abort();
    appState.calAbort = null;
  }
  appState.calRunning = false;
  dom.calibrationModal.classList.add('hidden');
}

async function handleCalibrationAction() {
  if (appState.calRunning) return;
  if (appState.calStepIndex >= 3) {
    closeCalibrationModal();
    return;
  }

  const stepCfg = CAL_STEPS[appState.calStepIndex];
  appState.calRunning = true;
  appState.calAbort = new AbortController();
  dom.btnCalAction.disabled = true;

  try {
    if (!micEngine.isRunning()) {
      dom.calStepTimer.textContent = 'กำลังขอสิทธิ์ไมค์...';
      try {
        await micEngine.start();
        updateMicButtonUi();
      } catch {
        // Proceed in no-mic / fallback mode so QA and mic-less users can complete calibration
        dom.calStepTimer.textContent = 'โหมดไม่มีไมค์ (ค่ามาตรฐาน)';
      }
    }

    await calibration.runStep(
      stepCfg.key,
      micEngine,
      (prog) => {
        const pct = Math.round((prog.progress || 0) * 100);
        dom.calProgressFill.style.width = `${pct}%`;
        if (stepCfg.key === 'dog') {
          dom.calStepTimer.textContent = `จับเสียงเห่า: ${prog.barkCount || 0}/3`;
        } else {
          const rem = Math.max(0, (prog.durationMs - prog.elapsedMs) / 1000).toFixed(1);
          dom.calStepTimer.textContent = `เหลือ ${rem} วิ`;
        }
      },
      appState.calAbort.signal
    );

    appState.calStepIndex += 1;
    if (appState.calStepIndex >= 3) {
      const saved = calibration.save(micEngine.getThresholds());
      updateCalibrationStatusUi();
      dom.calResultSummary.innerHTML = `
        <strong>บันทึกโปรไฟล์ไมค์สำเร็จ:</strong><br/>
        • Noise Floor: ${saved.noiseFloor}<br/>
        • Dek Van Threshold: ${saved.dekVanThreshold}<br/>
        • Dog Bark Threshold: ${saved.barkThreshold}
      `;
      dom.calResultSummary.classList.remove('hidden');
      dom.calStepTimer.textContent = 'สำเร็จ ✓';
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      dom.calStepInstruction.textContent = `⚠️ ${err?.message || 'ไม่สามารถใช้งานไมโครโฟนได้'} (คุณยังใช้โหมดจำลองเสียงเล่นได้)`;
    }
  } finally {
    appState.calRunning = false;
    appState.calAbort = null;
    updateWizardStepUi();
  }
}

// =========================================================
// UI Event Bindings
// =========================================================
function bindEvents() {
  window.addEventListener('resize', () => renderer.resize());

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      micEngine.resumeIfSuspended().catch(() => {});
    }
    if (
      appState.screen === 'countdown' ||
      appState.screen === 'racing'
    ) {
      dom.visibilityBanner.classList.remove('hidden');
    }
  });

  dom.btnDismissVisibility.addEventListener('click', () => {
    dom.visibilityBanner.classList.add('hidden');
  });

  dom.btnAudioMode.addEventListener('click', () => {
    const next = sfxEngine.getAudioMode() === 'speaker' ? 'headphone' : 'speaker';
    sfxEngine.setAudioMode(next);
    updateAudioUi();
  });

  dom.btnMute.addEventListener('click', () => {
    sfxEngine.setMuted(!sfxEngine.isMuted());
    updateAudioUi();
  });

  // Lobby modes
  dom.btnQuickMatch.addEventListener('click', () => {
    showLobbyError('');
    netClient.joinQueue();
  });

  dom.btnCreateRoom.addEventListener('click', () => {
    showLobbyError('');
    netClient.createRoom();
  });

  dom.btnJoinRoom.addEventListener('click', () => {
    const code = dom.inputRoomCode.value.trim().toUpperCase();
    if (code.length !== 4) {
      showLobbyError('กรุณาใส่รหัสห้อง 4 ตัวอักษร');
      return;
    }
    showLobbyError('');
    netClient.joinRoom(code);
  });

  dom.inputRoomCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      dom.btnJoinRoom.click();
    }
  });

  dom.btnStartBot.addEventListener('click', () => {
    showLobbyError('');
    const pref = getSelectedRadio('botRole', 'random');
    netClient.startBot(pref);
  });

  dom.btnStartLocal.addEventListener('click', () => {
    const role = getSelectedRadio('localRole', 'dekvan');
    startLocalPractice(role);
  });

  dom.btnCopyRoomCode.addEventListener('click', async () => {
    const code = dom.roomCodeText.textContent.trim();
    if (!code) return;
    try {
      await navigator.clipboard?.writeText(code);
      dom.btnCopyRoomCode.textContent = 'คัดลอกแล้ว ✓';
      setTimeout(() => {
        dom.btnCopyRoomCode.textContent = 'คัดลอกรหัส';
      }, 1500);
    } catch {
      // Ignore clipboard failures
    }
  });

  dom.btnCancelWait.addEventListener('click', () => {
    if (appState.mode === 'queue') {
      netClient.leaveQueue();
    } else {
      netClient.leaveGame();
    }
    setScreen('lobby');
  });

  // Active race controls
  dom.btnHudMicToggle.addEventListener('click', async () => {
    if (micEngine.isRunning()) {
      micEngine.stop();
      updateMicButtonUi();
    } else {
      try {
        await micEngine.start();
        updateMicButtonUi();
      } catch (err) {
        dom.hudExtraPill.textContent = 'ไมค์ไม่พร้อม: ใช้ปุ่มจำลองเสียงด้านล่าง';
      }
    }
  });

  dom.btnHudLeave.addEventListener('click', () => {
    clearCountdownTimers();
    micEngine.setSimulatedDekVan(false);
    if (appState.mode === 'local') {
      appState.localEngine = null;
      appState.localBot = null;
    } else {
      netClient.leaveGame();
    }
    setScreen('lobby');
  });

  // Simulated fallback buttons
  const startSimRev = (e) => {
    e.preventDefault();
    micEngine.setSimulatedDekVan(true);
  };
  const stopSimRev = () => {
    micEngine.setSimulatedDekVan(false);
  };
  dom.btnSimDekVan.addEventListener('pointerdown', startSimRev);
  dom.btnSimDekVan.addEventListener('pointerup', stopSimRev);
  dom.btnSimDekVan.addEventListener('pointerleave', stopSimRev);
  dom.btnSimDekVan.addEventListener('pointercancel', stopSimRev);

  dom.btnSimBark.addEventListener('click', () => {
    micEngine.triggerSimulatedBark();
  });

  // Spacebar keyboard fallback during race
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      return;
    }
    if (appState.screen !== 'racing') return;
    e.preventDefault();
    if (e.repeat) return;

    if (appState.myRole === 'dekvan') {
      micEngine.setSimulatedDekVan(true);
    } else {
      micEngine.triggerSimulatedBark();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    if (appState.screen === 'racing' && appState.myRole === 'dekvan') {
      micEngine.setSimulatedDekVan(false);
    }
  });

  // Result actions
  dom.btnRematch.addEventListener('click', () => {
    if (appState.mode === 'local') {
      startLocalPractice(appState.myRole);
    } else {
      dom.btnRematch.disabled = true;
      dom.rematchStatusText.textContent = 'ส่งคำขอเล่นอีกรอบแล้ว...';
      dom.rematchStatusText.classList.remove('hidden');
      netClient.requestRematch();
    }
  });

  dom.btnBackLobby.addEventListener('click', () => {
    clearCountdownTimers();
    if (appState.mode === 'local') {
      appState.localEngine = null;
      appState.localBot = null;
    } else {
      netClient.leaveGame();
    }
    setScreen('lobby');
  });

  // Calibration modal
  dom.btnOpenCalibration.addEventListener('click', openCalibrationModal);
  dom.btnCloseCalibration.addEventListener('click', closeCalibrationModal);
  dom.btnCalAction.addEventListener('click', handleCalibrationAction);
  dom.btnCalReset.addEventListener('click', () => {
    calibration.clear();
    micEngine.setThresholds(calibration.getDefaultProfile());
    updateCalibrationStatusUi();
    dom.calResultSummary.classList.add('hidden');
    appState.calStepIndex = 0;
    dom.calProgressFill.style.width = '0%';
    dom.calStepTimer.textContent = 'รีเซ็ตแล้ว';
    updateWizardStepUi();
  });
}

function init() {
  calibration.applyTo(micEngine);
  updateAudioUi();
  updateCalibrationStatusUi();
  updateMicButtonUi();
  setScreen('lobby');
  bindEvents();
  appState.rafId = requestAnimationFrame(mainLoop);
}

init();
