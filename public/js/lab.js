import { MicEngine } from '/js/audio/micEngine.js';
import { CalibrationManager } from '/js/audio/calibration.js';
import { SfxEngine } from '/js/audio/sfxEngine.js';

const METER_FULL_SCALE_RMS = 0.5;

const mic = new MicEngine();
const calibration = new CalibrationManager();
const sfx = new SfxEngine();
sfx.setAudioMode('headphone');

const el = {
  errorBanner: document.getElementById('error-banner'),
  micBadge: document.getElementById('mic-status-badge'),
  btnStartMic: document.getElementById('btn-start-mic'),
  btnSimDekVan: document.getElementById('btn-sim-dekvan'),
  btnSimBark: document.getElementById('btn-sim-bark'),
  btnSfxToggle: document.getElementById('btn-sfx-toggle'),

  meterRawFill: document.getElementById('meter-raw-fill'),
  meterFilteredFill: document.getElementById('meter-filtered-fill'),
  valRawRms: document.getElementById('val-raw-rms'),
  valFilteredRms: document.getElementById('val-filtered-rms'),
  valNormalized: document.getElementById('val-normalized'),
  markerNoise: document.getElementById('marker-noise'),
  markerDekVan: document.getElementById('marker-dekvan'),
  markerBark: document.getElementById('marker-bark'),

  dekVanBadge: document.getElementById('dekvan-status-badge'),
  dekVanSustainBar: document.getElementById('dekvan-sustain-bar'),
  dekVanSustainPct: document.getElementById('dekvan-sustain-pct'),
  dekVanDuration: document.getElementById('dekvan-duration'),
  dekVanBestDuration: document.getElementById('dekvan-best-duration'),

  barkFlashBox: document.getElementById('bark-flash-box'),
  barkCount: document.getElementById('bark-count'),
  btnResetBark: document.getElementById('btn-reset-bark'),
  rhythmBadge: document.getElementById('rhythm-badge'),
  barkInterval: document.getElementById('bark-interval'),
  rhythmCombo: document.getElementById('rhythm-combo'),

  sliderNoise: document.getElementById('slider-noiseFloor'),
  sliderDekVan: document.getElementById('slider-dekVanThreshold'),
  sliderBark: document.getElementById('slider-barkThreshold'),
  sliderCooldown: document.getElementById('slider-barkCooldownMs'),
  numNoise: document.getElementById('num-noiseFloor'),
  numDekVan: document.getElementById('num-dekVanThreshold'),
  numBark: document.getElementById('num-barkThreshold'),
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
let bestSustainSec = 0;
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
  el.sliderBark.value = String(t.barkThreshold);
  el.sliderCooldown.value = String(t.barkCooldownMs);

  el.numNoise.textContent = t.noiseFloor.toFixed(3);
  el.numDekVan.textContent = t.dekVanThreshold.toFixed(3);
  el.numBark.textContent = t.barkThreshold.toFixed(3);
  el.numCooldown.textContent = `${Math.round(t.barkCooldownMs)} ms`;

  el.markerNoise.style.left = `${rmsToPercent(t.noiseFloor)}%`;
  el.markerDekVan.style.left = `${rmsToPercent(t.dekVanThreshold)}%`;
  el.markerBark.style.left = `${rmsToPercent(t.barkThreshold)}%`;
}

function syncSavedBadge() {
  const profile = calibration.load();
  if (profile) {
    el.calSavedBadge.textContent = 'พบค่าที่บันทึกไว้ใน localStorage';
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
  el.valNormalized.textContent = `ระดับสุทธิ: ${Math.round(m.normalizedLevel * 100)}%`;

  // Dek Van UI
  const sustainPct = Math.round(m.dekVanSustainPct);
  el.dekVanSustainBar.style.width = `${sustainPct}%`;
  el.dekVanSustainPct.textContent = `${sustainPct}%`;

  if (m.dekVanActive) {
    if (dekVanActiveSince === 0) {
      dekVanActiveSince = performance.now();
    }
    const sec = (performance.now() - dekVanActiveSince) / 1000;
    if (sec > bestSustainSec) {
      bestSustainSec = sec;
      el.dekVanBestDuration.textContent = `${bestSustainSec.toFixed(2)} วินาที`;
    }
    el.dekVanDuration.textContent = `${sec.toFixed(2)} วินาที`;
    el.dekVanBadge.textContent = 'กำลังแง๊นนนน!';
    el.dekVanBadge.classList.add('active-dekvan');
  } else {
    dekVanActiveSince = 0;
    el.dekVanDuration.textContent = '0.00 วินาที';
    el.dekVanBadge.textContent = 'พักหายใจ';
    el.dekVanBadge.classList.remove('active-dekvan');
  }

  // Dog UI
  el.barkCount.textContent = String(m.barkCount);
  el.barkInterval.textContent = m.barkIntervalMs > 0 ? `${m.barkIntervalMs} ms` : '- ms';
  el.rhythmCombo.textContent = `${m.rhythmCombo}x`;
  if (m.isRhythmic) {
    el.rhythmBadge.textContent = `จังหวะสม่ำเสมอ! (Combo ${m.rhythmCombo}x)`;
    el.rhythmBadge.classList.add('active-dog');
  } else {
    el.rhythmBadge.textContent = m.rhythmCombo > 0 ? 'เริ่มจับจังหวะ...' : 'รอจับจังหวะ';
    el.rhythmBadge.classList.remove('active-dog');
  }
}

function flashBark(isRhythmic) {
  el.barkFlashBox.classList.add('lit');
  if (barkFlashTimer !== null) clearTimeout(barkFlashTimer);
  barkFlashTimer = setTimeout(() => {
    el.barkFlashBox.classList.remove('lit');
  }, 180);
  sfx.playBark(isRhythmic);
}

mic.onFrame((metrics) => {
  renderMetrics(metrics);
});

mic.onBark((ev) => {
  flashBark(ev.isRhythmic);
  renderMetrics(mic.getMetrics());
});

mic.onDekVanChange((active) => {
  if (!active) {
    dekVanActiveSince = 0;
  } else if (dekVanActiveSince === 0) {
    dekVanActiveSince = performance.now();
  }
  renderMetrics(mic.getMetrics());
});

// Mic Start/Stop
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
    showError(`ไม่สามารถเปิดไมโครโฟนได้: ${err?.message || err} (สามารถใช้ปุ่มจำลองเสียงด้านล่างแทนได้)`);
    el.micBadge.textContent = 'ไมโครโฟน: ไม่พร้อมใช้งาน';
  } finally {
    el.btnStartMic.disabled = false;
  }
});

// Simulated Dek Van Hold Button
function setSimDekVanHold(active) {
  mic.setSimulatedDekVan(active);
  el.btnSimDekVan.classList.toggle('holding', active);
}

el.btnSimDekVan.addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  setSimDekVanHold(true);
});
window.addEventListener('pointerup', () => setSimDekVanHold(false));
window.addEventListener('pointercancel', () => setSimDekVanHold(false));
el.btnSimDekVan.addEventListener('contextmenu', (ev) => ev.preventDefault());

// Simulated Bark Tap Button
el.btnSimBark.addEventListener('click', () => {
  mic.triggerSimulatedBark();
});

// SFX Mute Toggle
el.btnSfxToggle.addEventListener('click', () => {
  const nextMuted = !sfx.isMuted();
  sfx.setMuted(nextMuted);
  el.btnSfxToggle.textContent = nextMuted ? 'เสียง SFX: ปิด' : 'เสียง SFX: เปิด';
});

// Reset Bark Counter
el.btnResetBark.addEventListener('click', () => {
  mic.resetStats();
  bestSustainSec = 0;
  el.dekVanBestDuration.textContent = '0.00 วินาที';
  renderMetrics(mic.getMetrics());
});

// Live Sliders
function bindSlider(slider, key) {
  slider.addEventListener('input', () => {
    mic.setThresholds({ [key]: Number(slider.value) });
    syncThresholdUI();
  });
}

bindSlider(el.sliderNoise, 'noiseFloor');
bindSlider(el.sliderDekVan, 'dekVanThreshold');
bindSlider(el.sliderBark, 'barkThreshold');
bindSlider(el.sliderCooldown, 'barkCooldownMs');

el.btnResetThresholds.addEventListener('click', () => {
  mic.setThresholds(calibration.getDefaultProfile());
  syncThresholdUI();
});

// Calibration helpers
const STEP_LABELS = {
  silence: 'ขั้นที่ 1/3: กรุณาเงียบ 2 วินาที เพื่อวัดเสียงพื้นหลัง...',
  dekvan: 'ขั้นที่ 2/3: ลากเสียง "แง๊นนนน" ต่อเนื่อง 3 วินาที (หรือกดค้างปุ่มจำลอง)...',
  dog: 'ขั้นที่ 3/3: เห่า "โฮ่ง!" 3 ครั้ง (หรือแตะปุ่มจำลอง 3 ครั้ง)...',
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

  Object.values(STEP_BOXES).forEach((box) => {
    box.classList.remove('running', 'done');
  });

  try {
    for (const stepName of steps) {
      const box = STEP_BOXES[stepName];
      box.classList.add('running');
      el.calStatusText.textContent = STEP_LABELS[stepName];
      el.calProgressBar.style.width = '0%';

      await calibration.runStep(stepName, mic, (prog) => {
        el.calProgressBar.style.width = `${Math.round(prog.progress * 100)}%`;
        if (stepName === 'dog' && prog.barkCount > 0) {
          el.calStatusText.textContent = `${STEP_LABELS.dog} (จับได้ ${prog.barkCount}/3 ครั้ง)`;
        }
      });

      box.classList.remove('running');
      box.classList.add('done');
      syncThresholdUI();
    }

    if (saveAfter) {
      calibration.save(mic.getThresholds());
      syncSavedBadge();
      el.calStatusText.textContent = 'คาลิเบรตครบ 3 ขั้นตอนและบันทึกลง localStorage เรียบร้อยแล้ว!';
    } else {
      el.calStatusText.textContent = 'ทดสอบคาลิเบรตขั้นตอนนี้เสร็จสิ้น (กด "บันทึกลง localStorage" เพื่อบันทึก)';
    }
  } catch (err) {
    showError(`การคาลิเบรตขัดข้อง: ${err?.message || err}`);
  } finally {
    setCalibrationButtonsDisabled(false);
  }
}

el.btnCalRunAll.addEventListener('click', () => {
  executeCalibrationSteps(['silence', 'dekvan', 'dog'], true);
});
el.btnCalSilence.addEventListener('click', () => {
  executeCalibrationSteps(['silence'], false);
});
el.btnCalDekVan.addEventListener('click', () => {
  executeCalibrationSteps(['dekvan'], false);
});
el.btnCalDog.addEventListener('click', () => {
  executeCalibrationSteps(['dog'], false);
});

el.btnCalSave.addEventListener('click', () => {
  calibration.save(mic.getThresholds());
  syncSavedBadge();
  el.calStatusText.textContent = `บันทึกค่าลง localStorage (${CalibrationManager.STORAGE_KEY}) เรียบร้อยแล้ว!`;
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

// Initial load
if (calibration.hasSavedProfile()) {
  calibration.applyTo(mic);
}
syncThresholdUI();
syncSavedBadge();
renderMetrics(mic.getMetrics());
