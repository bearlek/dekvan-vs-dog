import { MicEngine } from '/js/audio/micEngine.js';
import { CalibrationManager } from '/js/audio/calibration.js';
import { SfxEngine } from '/js/audio/sfxEngine.js';

const METER_FULL_SCALE_RMS = 0.225;

const mic = new MicEngine();
const calibration = new CalibrationManager();
const sfx = new SfxEngine();
sfx.setAudioMode('headphone');

const el = {
  errorBanner: document.getElementById('error-banner'),
  micBadge: document.getElementById('mic-status-badge'),
  btnStartMic: document.getElementById('btn-start-mic'),
  btnSimDekVan: document.getElementById('btn-sim-dekvan'),
  btnSimDekVanLoud: document.getElementById('btn-sim-dekvan-loud'),
  btnSimBark: document.getElementById('btn-sim-bark'),
  btnSimBarkCombo: document.getElementById('btn-sim-bark-combo'),
  btnSfxToggle: document.getElementById('btn-sfx-toggle'),

  meterRawFill: document.getElementById('meter-raw-fill'),
  meterFilteredFill: document.getElementById('meter-filtered-fill'),
  valRawRms: document.getElementById('val-raw-rms'),
  valFilteredRms: document.getElementById('val-filtered-rms'),
  valNormalized: document.getElementById('val-normalized'),
  markerNoise: document.getElementById('marker-noise'),
  markerDekVan: document.getElementById('marker-dekvan'),
  markerDekVanLoud: document.getElementById('marker-dekvan-loud'),
  markerBark: document.getElementById('marker-bark'),
  markerBarkCombo: document.getElementById('marker-bark-combo'),

  dekVanBadge: document.getElementById('dekvan-status-badge'),
  dekVanVoiceBar: document.getElementById('dekvan-voice-bar'),
  dekVanVoicePct: document.getElementById('dekvan-voice-pct'),
  dekVanSustainBar: document.getElementById('dekvan-sustain-bar'),
  dekVanSustainPct: document.getElementById('dekvan-sustain-pct'),
  dekVanDuration: document.getElementById('dekvan-duration'),
  dekVanLoudState: document.getElementById('dekvan-loud-state'),

  barkFlashBox: document.getElementById('bark-flash-box'),
  barkCount: document.getElementById('bark-count'),
  btnResetBark: document.getElementById('btn-reset-bark'),
  comboBadge: document.getElementById('combo-badge'),
  comboStacks: document.getElementById('combo-stacks'),
  comboHits: document.getElementById('combo-hits'),

  sliderNoise: document.getElementById('slider-noiseFloor'),
  sliderDekVan: document.getElementById('slider-dekVanThreshold'),
  sliderDekVanLoud: document.getElementById('slider-dekVanLoudThreshold'),
  sliderBark: document.getElementById('slider-barkThreshold'),
  sliderBarkCombo: document.getElementById('slider-barkComboThreshold'),
  sliderCooldown: document.getElementById('slider-barkCooldownMs'),
  numNoise: document.getElementById('num-noiseFloor'),
  numDekVan: document.getElementById('num-dekVanThreshold'),
  numDekVanLoud: document.getElementById('num-dekVanLoudThreshold'),
  numBark: document.getElementById('num-barkThreshold'),
  numBarkCombo: document.getElementById('num-barkComboThreshold'),
  numCooldown: document.getElementById('num-barkCooldownMs'),
  btnResetThresholds: document.getElementById('btn-reset-thresholds'),

  calSavedBadge: document.getElementById('cal-saved-badge'),
  calProgressBar: document.getElementById('cal-progress-bar'),
  calStatusText: document.getElementById('cal-status-text'),
  calBoxSilence: document.getElementById('cal-box-silence'),
  calBoxDekVan: document.getElementById('cal-box-dekvan'),
  calBoxDog: document.getElementById('cal-box-dog'),
  btnCalSilence: document.getElementById('btn-cal-silence'),
  btnCalDekVan: document.getElementById('btn-cal-dekvan'),
  btnCalDog: document.getElementById('btn-cal-dog'),
  btnCalRunAll: document.getElementById('btn-cal-run-all'),
  btnCalSave: document.getElementById('btn-cal-save'),
  btnCalClear: document.getElementById('btn-cal-clear'),
};

let dekVanActiveSince = 0;
let barkFlashTimer = null;
let calBusy = false;

function rmsToPercent(rms) {
  return Math.min(100, Math.max(0, (rms / METER_FULL_SCALE_RMS) * 100));
}

function showError(msg) {
  if (!msg) {
    el.errorBanner.textContent = '';
    el.errorBanner.classList.remove('visible');
    return;
  }
  el.errorBanner.textContent = msg;
  el.errorBanner.classList.add('visible');
}

function syncThresholdUI() {
  const t = mic.getThresholds();
  el.sliderNoise.value = String(t.noiseFloor);
  el.sliderDekVan.value = String(t.dekVanThreshold);
  el.sliderDekVanLoud.value = String(t.dekVanLoudThreshold);
  el.sliderBark.value = String(t.barkThreshold);
  el.sliderBarkCombo.value = String(t.barkComboThreshold);
  el.sliderCooldown.value = String(t.barkCooldownMs);

  el.numNoise.textContent = t.noiseFloor.toFixed(3);
  el.numDekVan.textContent = t.dekVanThreshold.toFixed(3);
  el.numDekVanLoud.textContent = t.dekVanLoudThreshold.toFixed(3);
  el.numBark.textContent = t.barkThreshold.toFixed(3);
  el.numBarkCombo.textContent = t.barkComboThreshold.toFixed(3);
  el.numCooldown.textContent = `${Math.round(t.barkCooldownMs)} ms`;

  el.markerNoise.style.left = `${rmsToPercent(t.noiseFloor)}%`;
  el.markerDekVan.style.left = `${rmsToPercent(t.dekVanThreshold)}%`;
  el.markerDekVanLoud.style.left = `${rmsToPercent(t.dekVanLoudThreshold)}%`;
  el.markerBark.style.left = `${rmsToPercent(t.barkThreshold)}%`;
  el.markerBarkCombo.style.left = `${rmsToPercent(t.barkComboThreshold)}%`;
}

function syncSavedBadge() {
  const profile = calibration.load();
  if (profile) {
    el.calSavedBadge.textContent = 'พบค่าที่บันทึกไว้ใน localStorage (v2)';
    el.calSavedBadge.classList.add('active-good');
  } else {
    el.calSavedBadge.textContent = 'ยังไม่มีค่าที่บันทึกไว้';
    el.calSavedBadge.classList.remove('active-good');
  }
}

function renderMetrics(m) {
  el.meterRawFill.style.width = `${rmsToPercent(m.rawRms)}%`;
  el.meterFilteredFill.style.width = `${rmsToPercent(m.filteredRms)}%`;
  el.valRawRms.textContent = m.rawRms.toFixed(3);
  el.valFilteredRms.textContent = m.filteredRms.toFixed(3);
  el.valNormalized.textContent = `ระดับสุทธิ: ${Math.round(m.normalizedLevel * 100)}% (หลอดแว้น: ${Math.round((m.dekVanNormalizedLevel ?? m.normalizedLevel) * 100)}%)`;

  const voicePct = Math.round((m.dekVanNormalizedLevel ?? m.normalizedLevel ?? 0) * 100);
  el.dekVanVoiceBar.style.width = `${voicePct}%`;
  el.dekVanVoicePct.textContent = `${voicePct}%`;

  const sustainPct = Math.round(m.dekVanSustainPct);
  el.dekVanSustainBar.style.width = `${sustainPct}%`;
  el.dekVanSustainPct.textContent = `${sustainPct}%`;

  if (m.dekVanActive) {
    if (dekVanActiveSince === 0) {
      dekVanActiveSince = performance.now();
    }
    const sec = (performance.now() - dekVanActiveSince) / 1000;
    el.dekVanDuration.textContent = `${sec.toFixed(2)} วินาที${sec >= 3 ? ' (พร้อมยกล้อ!)' : ''}`;
    if (m.dekVanLoud) {
      el.dekVanBadge.textContent = 'แง๊นดัง! นอนขับ!';
      el.dekVanBadge.className = 'badge active-loud';
      el.dekVanLoudState.textContent = 'แตะเส้นนอนขับ (Hitbox สูงขึ้น)';
    } else {
      el.dekVanBadge.textContent = 'กำลังแง๊นนนน!';
      el.dekVanBadge.className = 'badge active-dekvan';
      el.dekVanLoudState.textContent = 'กำลังบิดปกติ';
    }
  } else {
    dekVanActiveSince = 0;
    el.dekVanDuration.textContent = '0.00 วินาที';
    el.dekVanBadge.textContent = 'พักหายใจ';
    el.dekVanBadge.className = 'badge';
    el.dekVanLoudState.textContent = 'ปกติ';
  }

  el.barkCount.textContent = String(m.barkCount);
  el.comboStacks.textContent = `${m.comboStacks} / 5`;
  el.comboHits.textContent = `${m.comboBarkCount} ครั้ง`;

  if (m.comboStacks >= 5) {
    el.comboBadge.textContent = 'ครบ 5 สแตก! พร้อมกดโดด!';
    el.comboBadge.className = 'badge active-good';
  } else if (m.isCombo) {
    el.comboBadge.textContent = `แตะเส้นคอมโบ! (${m.comboStacks}/5)`;
    el.comboBadge.className = 'badge active-dog';
  } else if (m.barkCount > 0) {
    el.comboBadge.textContent = `สแตกค้างไว้: ${m.comboStacks}/5`;
    el.comboBadge.className = 'badge';
  } else {
    el.comboBadge.textContent = 'รอเห่า';
    el.comboBadge.className = 'badge';
  }
}

function flashBark(isCombo) {
  el.barkFlashBox.classList.remove('lit', 'lit-combo');
  el.barkFlashBox.classList.add(isCombo ? 'lit-combo' : 'lit');
  el.barkFlashBox.textContent = isCombo ? 'COMBO!' : 'โฮ่ง!';
  if (barkFlashTimer !== null) clearTimeout(barkFlashTimer);
  barkFlashTimer = setTimeout(() => {
    el.barkFlashBox.classList.remove('lit', 'lit-combo');
    el.barkFlashBox.textContent = 'โฮ่ง!';
  }, 200);
  sfx.playBark(isCombo);
}

mic.onFrame((metrics) => renderMetrics(metrics));
mic.onBark((ev) => {
  flashBark(ev.isCombo);
  renderMetrics(mic.getMetrics());
});
mic.onDekVanChange((active) => {
  if (!active) dekVanActiveSince = 0;
  else if (dekVanActiveSince === 0) dekVanActiveSince = performance.now();
  renderMetrics(mic.getMetrics());
});

el.btnStartMic.addEventListener('click', async () => {
  showError('');
  if (mic.isRunning()) {
    mic.stop();
    el.btnStartMic.textContent = 'เปิดไมโครโฟน';
    el.btnStartMic.classList.remove('mic-on');
    el.micBadge.textContent = 'ไมโครโฟน: ปิดอยู่';
    el.micBadge.classList.remove('active-good');
    renderMetrics(mic.getMetrics());
    return;
  }

  el.btnStartMic.disabled = true;
  try {
    await mic.start();
    el.btnStartMic.textContent = 'ปิดไมโครโฟน';
    el.btnStartMic.classList.add('mic-on');
    el.micBadge.textContent = 'ไมโครโฟน: กำลังรับเสียง (200Hz–3kHz)';
    el.micBadge.classList.add('active-good');
  } catch (err) {
    showError(`ไม่สามารถเปิดไมโครโฟนได้: ${err?.message || err} (ใช้ปุ่มจำลองเสียงได้ทันที)`);
    el.micBadge.textContent = 'ไมโครโฟน: ไม่พร้อมใช้งาน';
  } finally {
    el.btnStartMic.disabled = false;
  }
});

function setSimDekVan(active, loud) {
  mic.setSimulatedDekVan(active, loud);
  el.btnSimDekVan.classList.toggle('holding', active && !loud);
  el.btnSimDekVanLoud.classList.toggle('holding', active && loud);
}

el.btnSimDekVan.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  setSimDekVan(true, false);
});
el.btnSimDekVanLoud.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  setSimDekVan(true, true);
});
window.addEventListener('pointerup', () => setSimDekVan(false, false));
window.addEventListener('pointercancel', () => setSimDekVan(false, false));

el.btnSimBark.addEventListener('click', () => mic.triggerSimulatedBark(false));
el.btnSimBarkCombo.addEventListener('click', () => mic.triggerSimulatedBark(true));

el.btnSfxToggle.addEventListener('click', () => {
  const nextMuted = !sfx.isMuted();
  sfx.setMuted(nextMuted);
  el.btnSfxToggle.textContent = nextMuted ? 'เสียง SFX: ปิด' : 'เสียง SFX: เปิด';
});

el.btnResetBark.addEventListener('click', () => {
  mic.resetStats();
  renderMetrics(mic.getMetrics());
});

function bindSlider(slider, key) {
  slider.addEventListener('input', () => {
    mic.setThresholds({ [key]: Number(slider.value) });
    syncThresholdUI();
  });
}

bindSlider(el.sliderNoise, 'noiseFloor');
bindSlider(el.sliderDekVan, 'dekVanThreshold');
bindSlider(el.sliderDekVanLoud, 'dekVanLoudThreshold');
bindSlider(el.sliderBark, 'barkThreshold');
bindSlider(el.sliderBarkCombo, 'barkComboThreshold');
bindSlider(el.sliderCooldown, 'barkCooldownMs');

el.btnResetThresholds.addEventListener('click', () => {
  mic.setThresholds(calibration.getDefaultProfile());
  syncThresholdUI();
});

const STEP_LABELS = {
  silence: 'ขั้นที่ 1/3: กรุณาเงียบ 2 วินาที เพื่อวัดเสียงพื้นหลัง...',
  dekvan: 'ขั้นที่ 2/3: ลากเสียง "แง๊นนนน" ต่อเนื่อง 3 วินาที...',
  dog: 'ขั้นที่ 3/3: เห่า "โฮ่ง!" 3 ครั้ง (ตั้งเพดานเห่าต่ำ + เส้นคอมโบ)...',
};
const STEP_BOXES = {
  silence: el.calBoxSilence,
  dekvan: el.calBoxDekVan,
  dog: el.calBoxDog,
};

function setCalibrationButtonsDisabled(disabled) {
  calBusy = disabled;
  el.btnCalRunAll.disabled = disabled;
  el.btnCalSilence.disabled = disabled;
  el.btnCalDekVan.disabled = disabled;
  el.btnCalDog.disabled = disabled;
}

async function executeCalibrationSteps(steps, saveAfter) {
  if (calBusy) return;
  showError('');
  setCalibrationButtonsDisabled(true);
  Object.values(STEP_BOXES).forEach((box) => box.classList.remove('running', 'done'));

  try {
    for (const stepName of steps) {
      const box = STEP_BOXES[stepName];
      box.classList.add('running');
      el.calStatusText.textContent = STEP_LABELS[stepName];
      el.calProgressBar.style.width = '0%';

      await calibration.runStep(stepName, mic, (prog) => {
        el.calProgressBar.style.width = `${Math.round(prog.progress * 100)}%`;
        if (stepName === 'dog' && prog.barkCount > 0) {
          el.calStatusText.textContent = `${STEP_LABELS.dog} (${prog.barkCount}/3)`;
        }
      });

      box.classList.remove('running');
      box.classList.add('done');
      syncThresholdUI();
    }

    if (saveAfter) {
      calibration.save(mic.getThresholds());
      syncSavedBadge();
      el.calStatusText.textContent = 'คาลิเบรตครบ 3 ขั้นตอนและบันทึกลง localStorage (v2) แล้ว!';
    } else {
      el.calStatusText.textContent = 'ทดสอบคาลิเบรตขั้นตอนนี้เสร็จสิ้น';
    }
  } catch (err) {
    showError(`การคาลิเบรตขัดข้อง: ${err?.message || err}`);
  } finally {
    setCalibrationButtonsDisabled(false);
  }
}

el.btnCalRunAll.addEventListener('click', () => executeCalibrationSteps(['silence', 'dekvan', 'dog'], true));
el.btnCalSilence.addEventListener('click', () => executeCalibrationSteps(['silence'], false));
el.btnCalDekVan.addEventListener('click', () => executeCalibrationSteps(['dekvan'], false));
el.btnCalDog.addEventListener('click', () => executeCalibrationSteps(['dog'], false));

el.btnCalSave.addEventListener('click', () => {
  calibration.save(mic.getThresholds());
  syncSavedBadge();
  el.calStatusText.textContent = `บันทึกค่าลง localStorage (${CalibrationManager.STORAGE_KEY}) แล้ว!`;
});

el.btnCalClear.addEventListener('click', () => {
  calibration.clear();
  syncSavedBadge();
  el.calStatusText.textContent = 'ล้างค่าที่บันทึกใน localStorage แล้ว';
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    mic.resumeIfSuspended().catch(() => {});
  }
});

if (calibration.hasSavedProfile()) {
  calibration.applyTo(mic);
}
syncThresholdUI();
syncSavedBadge();
renderMetrics(mic.getMetrics());
