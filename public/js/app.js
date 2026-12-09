import { GAME_CONFIG, SKINS } from '/shared/constants.js';
import { GameEngine, BotController } from '/shared/gameEngine.js';
import { MicEngine } from '/js/audio/micEngine.js';
import { CalibrationManager } from '/js/audio/calibration.js';
import { SfxEngine } from '/js/audio/sfxEngine.js';
import { SoiRenderer } from '/js/renderer.js';
import { NetClient } from '/js/netClient.js';

const SKINS_STORAGE_KEY = 'dekvan_dog_skins_v2';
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
  dekvanSkinList: $('dekvanSkinList'),
  dogSkinList: $('dogSkinList'),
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
  btnSkillAction: $('btnSkillAction'),
  btnHudMicToggle: $('btnHudMicToggle'),
  btnHudLeave: $('btnHudLeave'),
  micMeterTitle: $('micMeterTitle'),
  micLevelText: $('micLevelText'),
  micLevelFill: $('micLevelFill'),
  micThresholdMarker: $('micThresholdMarker'),
  micHighMarker: $('micHighMarker'),
  gaugeLabel: $('gaugeLabel'),
  gaugeValueText: $('gaugeValueText'),
  gaugeFill: $('gaugeFill'),
  hudSpeedPill: $('hudSpeedPill'),
  hudExtraPill: $('hudExtraPill'),
  hudSkillPill: $('hudSkillPill'),
  hudConnPill: $('hudConnPill'),
  simKeyHint: $('simKeyHint'),
  btnSimDekVan: $('btnSimDekVan'),
  btnSimDekVanLoud: $('btnSimDekVanLoud'),
  btnSimBark: $('btnSimBark'),
  btnSimBarkCombo: $('btnSimBarkCombo'),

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

function loadSavedSkins() {
  try {
    const raw = window.localStorage.getItem(SKINS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        dekvan: SKINS.dekvan[parsed?.dekvan] ? parsed.dekvan : 'pink_drag',
        dog: SKINS.dog[parsed?.dog] ? parsed.dog : 'stray',
      };
    }
  } catch (_) {}
  return { dekvan: 'pink_drag', dog: 'stray' };
}

function saveSkins(skins) {
  try {
    window.localStorage.setItem(SKINS_STORAGE_KEY, JSON.stringify(skins));
  } catch (_) {}
}

const appState = {
  screen: 'lobby', // 'lobby' | 'waiting' | 'countdown' | 'racing' | 'finished'
  mode: null,
  myRole: 'dekvan',
  selectedSkins: loadSavedSkins(),
  matchSkins: null,
  countdownText: '',
  goBannerUntilMs: 0,
  countdownTimers: [],
  prevSupermanMs: 0,

  localEngine: null,
  localBot: null,
  localStats: null,
  lastLoopTs: 0,
  rafId: null,

  calStepIndex: 0,
  calRunning: false,
  calAbort: null,
};

function renderSkinSelectors() {
  const buildChips = (container, roleKey, skinMap, colorKey) => {
    container.innerHTML = '';
    for (const skin of Object.values(skinMap)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skin-chip${appState.selectedSkins[roleKey] === skin.id ? ' selected' : ''}`;
      btn.dataset.skinId = skin.id;
      btn.innerHTML = `<span class="skin-swatch" style="background:${skin[colorKey]}"></span><span>${skin.name}</span>`;
      btn.addEventListener('click', () => {
        appState.selectedSkins[roleKey] = skin.id;
        saveSkins(appState.selectedSkins);
        renderSkinSelectors();
      });
      container.appendChild(btn);
    }
  };
  buildChips(dom.dekvanSkinList, 'dekvan', SKINS.dekvan, 'fairing');
  buildChips(dom.dogSkinList, 'dog', SKINS.dog, 'coat');
}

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
    dom.calStatusDetail.textContent = `Noise ${profile.noiseFloor} · แง๊น ${profile.dekVanThreshold} · เห่า ${profile.barkThreshold} / คอมโบ ${profile.barkComboThreshold}`;
  } else {
    dom.calStatusBadge.textContent = 'ยังไม่ได้ตั้งค่าไมค์';
    dom.calStatusBadge.classList.remove('calibrated');
    dom.calStatusBadge.classList.add('uncalibrated');
    dom.calStatusDetail.textContent = 'แนะนำให้ตั้งค่าไมค์ 3 ขั้นตอน หรือใช้โหมดจำลองเสียง';
  }
  updateThresholdMarkers();
}

function updateThresholdMarkers() {
  const t = micEngine.getThresholds();
  const meterMax = Math.max(
    0.04,
    t.dekVanPeak,
    t.dekVanLoudThreshold * 1.25,
    t.barkComboThreshold * 1.25
  );
  const span = Math.max(0.02, meterMax - t.noiseFloor);
  const baseThreshold = appState.myRole === 'dog' ? t.barkThreshold : t.dekVanThreshold;
  const highThreshold =
    appState.myRole === 'dog' ? t.barkComboThreshold : t.dekVanLoudThreshold;

  const pctBase = Math.min(92, Math.max(4, ((baseThreshold - t.noiseFloor) / span) * 100));
  const pctHigh = Math.min(96, Math.max(pctBase + 6, ((highThreshold - t.noiseFloor) / span) * 100));

  dom.micThresholdMarker.style.left = `${pctBase.toFixed(1)}%`;
  dom.micHighMarker.style.left = `${pctHigh.toFixed(1)}%`;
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
    appState.matchSkins = null;
    dom.visibilityBanner.classList.add('hidden');
    sfxEngine.updateEngine(0, false);
  }
}

function configureRoleHud(role, mode) {
  appState.myRole = role;
  appState.prevSupermanMs = 0;
  const isDekvan = role === 'dekvan';
  dom.hudRoleBadge.textContent = isDekvan ? '🏍️ เด็กแว้น' : '🐕 หมาจร';
  dom.hudRoleBadge.className = `hud-role-badge ${role}`;
  dom.hudRolePrompt.textContent = isDekvan
    ? 'ลาก "แง๊นนน!" 3 วิ ปลดล็อกยกล้อ · ตะโกนดังแตะเส้นแดง = นอนขับหลบหมา!'
    : 'เห่า "โฮ่ง!" แตะเส้นแดง = +1 สแตกคอมโบ · ครบ 5 สแตก กดโดดงับกลางอากาศ!';

  dom.micMeterTitle.textContent = isDekvan
    ? '🎙️ หลอดเสียง x3 (ส่งเสียงเติม · ค่อยๆ ลด)'
    : '🎙️ เสียงไมค์ (ขาว=เห่า · แดง=คอมโบ)';
  dom.gaugeLabel.textContent = isDekvan
    ? '🔥 พลังลากเสียง (Sustain)'
    : '🐾 สะสมสแตกโดด (Combo)';
  dom.simKeyHint.textContent = isDekvan
    ? 'Spacebar = แง๊นปกติ · E / ↑ = กดยกล้อ (เมื่อครบ 3 วิ)'
    : 'Spacebar = โฮ่ง! ปกติ · E / ↑ = กดโดด (เมื่อครบ 5 สแตก)';

  dom.btnSimDekVan.disabled = !isDekvan;
  dom.btnSimDekVanLoud.disabled = !isDekvan;
  dom.btnSimBark.disabled = isDekvan;
  dom.btnSimBarkCombo.disabled = isDekvan;

  dom.btnSkillAction.disabled = true;
  dom.btnSkillAction.classList.remove('ready');
  dom.btnSkillAction.textContent = isDekvan
    ? '🏍️ ยกล้อ (0.0/3.0วิ)'
    : '🐾 กดโดด (0/5)';

  const modeNames = {
    queue: 'ออนไลน์ (สุ่มจับคู่)',
    private: 'ห้องส่วนตัว',
    bot: 'VS Bot (เซิร์ฟเวอร์)',
    local: 'ฝึกซ้อมออฟไลน์',
  };
  dom.hudConnPill.textContent = `โหมด: ${modeNames[mode] || mode}`;
  updateThresholdMarkers();
}

function clearCountdownTimers() {
  for (const id of appState.countdownTimers) {
    clearTimeout(id);
  }
  appState.countdownTimers = [];
}

function syncInitialRaceInput() {
  if (appState.screen !== 'racing' || appState.myRole !== 'dekvan') return;
  const m = micEngine.getMetrics();
  if (!m.dekVanActive) return;
  if (appState.mode === 'local' && appState.localEngine) {
    appState.localEngine.setDekVanInput(true, appState.localEngine.elapsedMs, m.dekVanLoud);
  } else {
    netClient.sendDekVanInput(true, m.dekVanLoud);
  }
}

function startCountdown(countdownMs, onGo) {
  clearCountdownTimers();
  micEngine.resetStats();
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
    updateMicButtonUi();
  }
}

function showMobileVisibilityReminderIfNeeded() {
  if (window.innerWidth <= 768) {
    dom.visibilityBanner.classList.remove('hidden');
  }
}

function triggerActiveSkill() {
  if (appState.screen !== 'racing') return;
  if (appState.mode === 'local' && appState.localEngine) {
    if (appState.myRole === 'dog') {
      const res = appState.localEngine.triggerDogLeap(appState.localEngine.elapsedMs);
      if (res.accepted) sfxEngine.playLeap();
    } else {
      const res = appState.localEngine.triggerDekVanWheelie(appState.localEngine.elapsedMs);
      if (res.accepted) sfxEngine.playWheelie();
    }
  } else {
    netClient.sendSkill();
    if (appState.myRole === 'dog') sfxEngine.playLeap();
    else sfxEngine.playWheelie();
  }
}

function renderResultScreen({ winner, reason, stats }) {
  setScreen('finished');
  micEngine.setSimulatedDekVan(false, false);
  micEngine.resetStats();
  sfxEngine.updateEngine(0, false);

  const won = winner === appState.myRole;
  sfxEngine.playResult(won);

  dom.resultBadge.textContent = won ? 'VICTORY!' : 'DEFEAT';
  dom.resultBadge.className = `result-badge ${won ? 'win' : 'lose'}`;
  dom.resultHeadline.textContent = won ? '🏆 คุณชนะแล้ว!' : '💥 พ่ายแพ้ในซอยนี้!';

  const reasonMap = {
    caught: '🐕 หมาจรพุ่งเกาะขาเด็กแว้นได้สำเร็จ!',
    redlight: '🚦 เด็กแว้นซิ่งผ่านแยก! หมาติดไฟแดง!',
    finished: '🚦 เด็กแว้นซิ่งผ่านแยกไฟแดง!',
    disconnect: '🔌 คู่แข่งหลุดออกจากห้อง',
  };
  dom.resultSubline.textContent = reasonMap[reason] || 'จบการแข่งขัน';

  const sec = ((stats?.elapsedMs || 0) / 1000).toFixed(1);
  const items = [
    { label: 'เวลาที่ใช้', val: `${sec} วิ` },
    { label: 'ระยะเด็กแว้น', val: `${Math.round(stats?.dekvanPos || 0)} ม.` },
    { label: 'ระยะหมาจร', val: `${Math.round(stats?.dogPos || 0)} ม.` },
    {
      label: appState.myRole === 'dekvan' ? 'ท่าพิเศษ (นอนขับ / ยกล้อ)' : 'คอมโบ / โดดงับ',
      val:
        appState.myRole === 'dekvan'
          ? `นอน ${stats?.dekvanSupermanCount || 0} · ยกล้อ ${stats?.dekvanWheelieCount || 0}`
          : `คอมโบ ${stats?.dogComboBarks || 0} · โดด ${stats?.dogLeapCount || 0}`,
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

function updateRaceHudTelemetry(state) {
  if (!state) return;
  const isDekvan = appState.myRole === 'dekvan';
  const myUnit = isDekvan ? state.dekvan : state.dog;

  if (isDekvan) {
    if ((myUnit.supermanMs || 0) > 0 && appState.prevSupermanMs <= 0) {
      sfxEngine.playSuperman();
    }
    appState.prevSupermanMs = myUnit.supermanMs || 0;

    const pct = Math.round((myUnit.sustain || 0) * 100);
    dom.gaugeValueText.textContent = `${pct}%`;
    dom.gaugeFill.style.width = `${pct}%`;
    dom.gaugeFill.className = 'meter-fill gauge-fill';
    dom.hudSpeedPill.textContent = `ความเร็ว: ${Math.round(myUnit.speed || 0)} m/s`;

    if ((myUnit.supermanMs || 0) > 0) {
      dom.hudExtraPill.textContent = `ท่า: ซูเปอร์แมน! (${(myUnit.supermanMs / 1000).toFixed(1)}วิ)`;
    } else if ((myUnit.supermanCooldownMs || 0) > 0) {
      dom.hudExtraPill.textContent = `คูลดาวน์นอนขับ: ${(myUnit.supermanCooldownMs / 1000).toFixed(1)}วิ`;
    } else {
      dom.hudExtraPill.textContent = myUnit.active ? 'สถานะ: กำลังแง๊นนน!' : 'สถานะ: ผ่อน/หายใจ';
    }

    if ((myUnit.wheelieMs || 0) > 0) {
      dom.btnSkillAction.disabled = true;
      dom.btnSkillAction.classList.remove('ready');
      dom.btnSkillAction.textContent = `🔥 กำลังยกล้อ! (${(myUnit.wheelieMs / 1000).toFixed(1)}วิ)`;
      dom.hudSkillPill.textContent = 'ยกล้อ +25%!';
    } else if (myUnit.wheelieReady) {
      dom.btnSkillAction.disabled = false;
      dom.btnSkillAction.classList.add('ready');
      dom.btnSkillAction.textContent = '🔥 กดยกล้อเลย! [E/↑]';
      dom.hudSkillPill.textContent = 'ยกล้อ: พร้อม!';
    } else {
      const sec = Math.min(3, myUnit.continuousSustainSec || 0);
      dom.btnSkillAction.disabled = true;
      dom.btnSkillAction.classList.remove('ready');
      dom.btnSkillAction.textContent = `🏍️ ยกล้อ (${sec.toFixed(1)}/3.0วิ)`;
      dom.hudSkillPill.textContent = `ชาร์จยกล้อ: ${sec.toFixed(1)}/3.0วิ`;
    }
  } else {
    const stacks = myUnit.comboStacks || 0;
    const pct = Math.round((stacks / GAME_CONFIG.DOG_LEAP_STACKS_REQUIRED) * 100);
    dom.gaugeValueText.textContent = `${stacks}/${GAME_CONFIG.DOG_LEAP_STACKS_REQUIRED}`;
    dom.gaugeFill.style.width = `${pct}%`;
    dom.gaugeFill.className = `meter-fill gauge-fill${stacks >= 2 ? ' rhythm' : ''}`;
    dom.hudSpeedPill.textContent = `ความเร็ว: ${Math.round(myUnit.speed || 0)} m/s`;
    dom.hudExtraPill.textContent =
      stacks >= GAME_CONFIG.DOG_LEAP_STACKS_REQUIRED
        ? 'สแตกครบ 5/5! พร้อมโดด!'
        : `สแตกคอมโบ: ${stacks}/5`;

    if ((myUnit.leapMs || 0) > 0) {
      dom.btnSkillAction.disabled = true;
      dom.btnSkillAction.classList.remove('ready');
      dom.btnSkillAction.textContent = '🦘 กำลังโดดงับ!';
      dom.hudSkillPill.textContent = 'กำลังพุ่งกลางอากาศ!';
    } else if (stacks >= GAME_CONFIG.DOG_LEAP_STACKS_REQUIRED) {
      dom.btnSkillAction.disabled = false;
      dom.btnSkillAction.classList.add('ready');
      dom.btnSkillAction.textContent = '🦘 กดโดดเลย! (5/5) [E/↑]';
      dom.hudSkillPill.textContent = 'โดด: พร้อม 5/5!';
    } else {
      dom.btnSkillAction.disabled = true;
      dom.btnSkillAction.classList.remove('ready');
      dom.btnSkillAction.textContent = `🐾 กดโดด (${stacks}/5)`;
      dom.hudSkillPill.textContent = `สแตกโดด: ${stacks}/5`;
    }
  }

  const speedRatio = (state.dekvan?.speed || 0) / GAME_CONFIG.DEKVAN_MAX_SPEED;
  sfxEngine.updateEngine(speedRatio, appState.screen === 'racing');
}

function getPreviewIdleState() {
  return {
    status: 'lobby',
    elapsedMs: 0,
    trackLength: GAME_CONFIG.TRACK_LENGTH,
    dekvan: {
      pos: GAME_CONFIG.DEKVAN_START,
      speed: 0,
      sustain: 0,
      active: false,
      supermanMs: 0,
      wheelieMs: 0,
    },
    dog: {
      pos: GAME_CONFIG.DOG_START,
      speed: 0,
      comboStacks: 0,
      isCombo: false,
      lastBarkMs: null,
      leapMs: 0,
    },
  };
}

function mainLoop(nowMs) {
  appState.rafId = requestAnimationFrame(mainLoop);
  const dtSec =
    appState.lastLoopTs > 0
      ? Math.min(0.05, (nowMs - appState.lastLoopTs) / 1000)
      : 1 / 60;
  appState.lastLoopTs = nowMs;

  let renderState = null;

  if (appState.mode === 'local' && appState.localEngine) {
    if (appState.screen === 'racing') {
      const engine = appState.localEngine;
      if (appState.localBot) {
        const botRes = appState.localBot.update(engine, engine.elapsedMs);
        if (botRes?.barked) sfxEngine.playBark(Boolean(botRes.isCombo));
        if (botRes?.leaped) sfxEngine.playLeap();
        if (botRes?.wheelied) sfxEngine.playWheelie();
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
        renderState.dog.comboStacks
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
            dekvanSupermanCount: engine.dekvan.supermanCount,
            dekvanWheelieCount: engine.dekvan.wheelieCount,
            dogMaxSpeed: appState.localStats.dogMaxSpeed,
            dogMaxCombo: appState.localStats.dogMaxCombo,
            dogBarkCount: engine.dog.barkCount,
            dogComboBarks: engine.dog.comboBarkCount,
            dogLeapCount: engine.dog.leapCount,
          },
        });
      }
    } else {
      renderState = appState.localEngine.getState();
    }
  } else if (
    appState.mode &&
    appState.mode !== 'local' &&
    (appState.screen === 'countdown' ||
      appState.screen === 'racing' ||
      appState.screen === 'finished')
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
    skins: appState.matchSkins || appState.selectedSkins,
    countdownText: showCountdownText,
    nowMs,
  });

  if (appState.screen === 'racing' || appState.screen === 'countdown') {
    updateRaceHudTelemetry(renderState);
  }
}

// Audio Input Routing
micEngine.onFrame((metrics) => {
  const useDekVanGain = appState.myRole === 'dekvan' && !appState.calRunning;
  const level = useDekVanGain
    ? metrics.dekVanNormalizedLevel ?? metrics.normalizedLevel ?? 0
    : metrics.normalizedLevel ?? 0;
  const pct = Math.round(level * 100);
  dom.micLevelFill.style.width = `${pct}%`;
  dom.micLevelText.textContent = `${pct}%`;

  if (appState.calRunning) {
    dom.calLiveLevel.textContent = `${Math.round((metrics.normalizedLevel || 0) * 100)}%`;
  }
});

micEngine.onDekVanChange((active, loud) => {
  const isDekvan = appState.myRole === 'dekvan';
  dom.btnSimDekVan.classList.toggle('active', active && !loud && isDekvan);
  dom.btnSimDekVanLoud.classList.toggle('active', active && loud && isDekvan);

  if (appState.screen !== 'racing' || !isDekvan) return;

  if (appState.mode === 'local' && appState.localEngine) {
    appState.localEngine.setDekVanInput(active, appState.localEngine.elapsedMs, loud);
  } else {
    netClient.sendDekVanInput(active, loud);
  }
});

micEngine.onBark((ev) => {
  if (appState.screen !== 'racing' || appState.myRole !== 'dog') return;

  if (appState.mode === 'local' && appState.localEngine) {
    const res = appState.localEngine.triggerDogBark(
      appState.localEngine.elapsedMs,
      Boolean(ev.isCombo)
    );
    if (res.accepted) sfxEngine.playBark(res.isCombo);
  } else {
    netClient.sendBark(Boolean(ev.isCombo));
    sfxEngine.playBark(Boolean(ev.isCombo));
  }
});

function startLocalPractice(myRole) {
  showLobbyError('');
  clearCountdownTimers();
  appState.mode = 'local';
  appState.matchSkins = { ...appState.selectedSkins };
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
    if (appState.localEngine) appState.localEngine.reset();
    if (appState.localBot) appState.localBot.reset();
  });
}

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
  if (appState.screen === 'waiting') setScreen('lobby');
  showLobbyError(errMsg);
});

netClient.on('connect_error', ({ message }) => {
  if (appState.screen === 'waiting') setScreen('lobby');
  showLobbyError(message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
});

netClient.on('match:start', ({ role, mode, countdownMs, skins }) => {
  showLobbyError('');
  appState.mode = mode;
  appState.matchSkins = skins || { ...appState.selectedSkins };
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

// Calibration Wizard
const CAL_STEPS = [
  {
    key: 'silence',
    btn: 'เริ่มขั้นตอนที่ 1 (เงียบ 2 วิ)',
    text: 'ขั้นตอน 1/3: กรุณาเงียบประมาณ 2 วินาที เพื่อวัดระดับเสียงรบกวนในห้อง',
  },
  {
    key: 'dekvan',
    btn: 'เริ่มขั้นตอนที่ 2 (แง๊น 3 วิ)',
    text: 'ขั้นตอน 2/3: ร้องเสียง "แง๊นนนนนน!" ยาวๆ 3 วินาที (ตั้งเกณฑ์แง๊น + เส้นนอนขับ)',
  },
  {
    key: 'dog',
    btn: 'เริ่มขั้นตอนที่ 3 (เห่า 3 ครั้ง)',
    text: 'ขั้นตอน 3/3: เห่า "โฮ่ง!" 3 ครั้ง (ตั้งเพดานเห่าต่ำ + เส้นคอมโบ)',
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
        <strong>บันทึกโปรไฟล์ไมค์ v2 สำเร็จ:</strong><br/>
        • Noise: ${saved.noiseFloor} · แง๊น: ${saved.dekVanThreshold} · นอนขับ: ${saved.dekVanLoudThreshold}<br/>
        • เห่าปกติ: ${saved.barkThreshold} · เส้นคอมโบ: ${saved.barkComboThreshold}
      `;
      dom.calResultSummary.classList.remove('hidden');
      dom.calStepTimer.textContent = 'สำเร็จ ✓';
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      dom.calStepInstruction.textContent = `⚠️ ${err?.message || 'ไม่สามารถใช้งานไมโครโฟนได้'}`;
    }
  } finally {
    appState.calRunning = false;
    appState.calAbort = null;
    updateWizardStepUi();
  }
}

function bindEvents() {
  window.addEventListener('resize', () => renderer.resize());

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) micEngine.resumeIfSuspended().catch(() => {});
    if (appState.screen === 'countdown' || appState.screen === 'racing') {
      dom.visibilityBanner.classList.remove('hidden');
    }
  });

  dom.btnDismissVisibility.addEventListener('click', () => dom.visibilityBanner.classList.add('hidden'));

  dom.btnAudioMode.addEventListener('click', () => {
    const next = sfxEngine.getAudioMode() === 'speaker' ? 'headphone' : 'speaker';
    sfxEngine.setAudioMode(next);
    updateAudioUi();
  });

  dom.btnMute.addEventListener('click', () => {
    sfxEngine.setMuted(!sfxEngine.isMuted());
    updateAudioUi();
  });

  dom.btnQuickMatch.addEventListener('click', () => {
    showLobbyError('');
    netClient.joinQueue(appState.selectedSkins);
  });

  dom.btnCreateRoom.addEventListener('click', () => {
    showLobbyError('');
    netClient.createRoom(appState.selectedSkins);
  });

  dom.btnJoinRoom.addEventListener('click', () => {
    const code = dom.inputRoomCode.value.trim().toUpperCase();
    if (code.length !== 4) {
      showLobbyError('กรุณาใส่รหัสห้อง 4 ตัวอักษร');
      return;
    }
    showLobbyError('');
    netClient.joinRoom(code, appState.selectedSkins);
  });

  dom.inputRoomCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') dom.btnJoinRoom.click();
  });

  dom.btnStartBot.addEventListener('click', () => {
    showLobbyError('');
    const pref = getSelectedRadio('botRole', 'random');
    netClient.startBot(pref, appState.selectedSkins);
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
      setTimeout(() => { dom.btnCopyRoomCode.textContent = 'คัดลอกรหัส'; }, 1500);
    } catch {}
  });

  dom.btnCancelWait.addEventListener('click', () => {
    if (appState.mode === 'queue') netClient.leaveQueue();
    else netClient.leaveGame();
    setScreen('lobby');
  });

  dom.btnSkillAction.addEventListener('click', triggerActiveSkill);

  dom.btnHudMicToggle.addEventListener('click', async () => {
    if (micEngine.isRunning()) {
      micEngine.stop();
      updateMicButtonUi();
    } else {
      try {
        await micEngine.start();
        updateMicButtonUi();
      } catch {
        dom.hudExtraPill.textContent = 'ไมค์ไม่พร้อม: ใช้ปุ่มจำลองเสียงด้านล่าง';
      }
    }
  });

  dom.btnHudLeave.addEventListener('click', () => {
    clearCountdownTimers();
    micEngine.setSimulatedDekVan(false, false);
    micEngine.resetStats();
    if (appState.mode === 'local') {
      appState.localEngine = null;
      appState.localBot = null;
    } else {
      netClient.leaveGame();
    }
    setScreen('lobby');
  });

  // Simulated voice fallback buttons (normal + loud/combo)
  const stopSimRev = () => micEngine.setSimulatedDekVan(false, false);
  dom.btnSimDekVan.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    micEngine.setSimulatedDekVan(true, false);
  });
  dom.btnSimDekVanLoud.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    micEngine.setSimulatedDekVan(true, true);
  });
  for (const el of [dom.btnSimDekVan, dom.btnSimDekVanLoud]) {
    el.addEventListener('pointerup', stopSimRev);
    el.addEventListener('pointerleave', stopSimRev);
    el.addEventListener('pointercancel', stopSimRev);
  }
  window.addEventListener('pointerup', stopSimRev);

  dom.btnSimBark.addEventListener('click', () => micEngine.triggerSimulatedBark(false));
  dom.btnSimBarkCombo.addEventListener('click', () => micEngine.triggerSimulatedBark(true));

  // Keyboard shortcuts: Space = normal sim voice, E / Shift / ArrowUp = Skill
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      return;
    }
    if (appState.screen !== 'racing') return;

    if (e.code === 'KeyE' || e.code === 'ArrowUp' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      e.preventDefault();
      if (!e.repeat) triggerActiveSkill();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (e.repeat) return;
      if (appState.myRole === 'dekvan') {
        micEngine.setSimulatedDekVan(true, false);
      } else {
        micEngine.triggerSimulatedBark(false);
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && appState.screen === 'racing' && appState.myRole === 'dekvan') {
      micEngine.setSimulatedDekVan(false, false);
    }
  });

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
  renderSkinSelectors();
  updateAudioUi();
  updateCalibrationStatusUi();
  updateMicButtonUi();
  setScreen('lobby');
  bindEvents();
  appState.rafId = requestAnimationFrame(mainLoop);
}

init();
