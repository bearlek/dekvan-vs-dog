export class SoiRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.logicalWidth = 960;
    this.logicalHeight = 540;
    this.dpr = 1;

    this.smokeParticles = [];
    this.paperParticles = [];
    this.barkEffects = [];
    this.sweatParticles = [];
    this.lastBarkStamp = null;
    this.lastTimeMs = performance.now();
    this.animClock = 0;

    // Seed decorative flying papers so the soi feels alive
    for (let i = 0; i < 6; i++) {
      this.paperParticles.push({
        x: Math.random() * 960,
        y: 340 + Math.random() * 140,
        vx: -40 - Math.random() * 60,
        vy: -10 + Math.random() * 20,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 4,
        size: 6 + Math.random() * 6,
      });
    }

    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.logicalWidth * dpr);
    this.canvas.height = Math.round(this.logicalHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resetEffects() {
    this.smokeParticles = [];
    this.barkEffects = [];
    this.sweatParticles = [];
    this.lastBarkStamp = null;
  }

  /**
   * Trigger visual bark shockwave + comic pop.
   * @param {boolean} isRhythmic
   * @param {number} combo
   */
  triggerBarkEffect(isRhythmic = false, combo = 0) {
    this.barkEffects.push({
      age: 0,
      maxAge: 0.55,
      isRhythmic,
      combo,
    });
  }

  /**
   * Main frame render.
   * @param {object} state - Game state from GameEngine or NetClient
   * @param {object} opts - { myRole, countdownValue, countdownText, nowMs }
   */
  render(state, opts = {}) {
    const ctx = this.ctx;
    const W = this.logicalWidth;
    const H = this.logicalHeight;
    const nowMs = opts.nowMs || performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.animClock += dt;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const trackLength = state?.trackLength || 1000;
    const dekvan = state?.dekvan || { pos: 220, speed: 0, sustain: 0, active: false };
    const dog = state?.dog || {
      pos: 0,
      speed: 0,
      stamina: 100,
      maxStamina: 100,
      rhythmCombo: 0,
      isRhythmic: false,
      exhaustedMs: 0,
      lastBarkMs: 0,
    };

    // Detect bark from state snapshot
    if (
      dog.lastBarkMs !== null &&
      dog.lastBarkMs !== undefined &&
      dog.lastBarkMs !== this.lastBarkStamp
    ) {
      this.triggerBarkEffect(Boolean(dog.isRhythmic), dog.rhythmCombo || 0);
      this.lastBarkStamp = dog.lastBarkMs;
    }

    // World-to-screen mapping
    const pxPerUnit = 2.25;
    const myRole = opts.myRole || 'dekvan';
    const gap = dekvan.pos - dog.pos;

    let cameraWorldX;
    if (Math.abs(gap) <= 320) {
      cameraWorldX = (dog.pos + dekvan.pos) * 0.5;
    } else if (myRole === 'dog') {
      cameraWorldX = dog.pos + 110;
    } else {
      cameraWorldX = dekvan.pos - 110;
    }
    cameraWorldX = Math.max(120, Math.min(trackLength - 60, cameraWorldX));

    const worldToScreenX = (worldPos) => W * 0.5 + (worldPos - cameraWorldX) * pxPerUnit;

    // 1. Sky & Sunset Backdrop
    this._drawSky(ctx, W, H, cameraWorldX);

    // 2. Parallax Shophouses, Corrugated Fences & Thai Street Props
    this._drawShophouses(ctx, W, H, cameraWorldX * pxPerUnit);

    // 3. Thai Power Poles & Tangled Wires
    this._drawPowerPoles(ctx, W, H, cameraWorldX * pxPerUnit);

    // 4. Asphalt Road, Sidewalk, Distance Markers & Finish Line
    this._drawRoad(ctx, W, H, cameraWorldX, pxPerUnit, trackLength, worldToScreenX);

    // 5. Update & Draw Particles (Smoke, Paper, Speed Lines)
    const dekvanScreenX = worldToScreenX(dekvan.pos);
    const dogScreenX = worldToScreenX(dog.pos);
    this._updateParticles(dt, dekvan, dog, dekvanScreenX, dogScreenX, state?.status === 'racing');

    // Speed lines when Dek Van or Dog is sprinting fast
    const maxSpeed = Math.max(dekvan.speed || 0, dog.speed || 0);
    if (maxSpeed > 45 && state?.status === 'racing') {
      this._drawSpeedLines(ctx, W, H, maxSpeed);
    }

    this._drawPaperParticles(ctx);
    this._drawSmokeParticles(ctx);

    // 6. Draw Racers (Dog then Dek Van)
    const roadY = 420;
    this._drawSoiDog(ctx, dogScreenX, roadY + 12, dog, dt);
    this._drawDekVan(ctx, dekvanScreenX, roadY, dekvan);

    // 7. Offscreen Rival Indicator if far apart
    this._drawOffscreenIndicators(ctx, W, dekvanScreenX, dogScreenX, dekvan.pos, dog.pos);

    // 8. Top Race Progress Bar
    this._drawProgressBar(ctx, W, dog.pos, dekvan.pos, trackLength, myRole);

    // 9. Countdown Overlay (3 - 2 - 1 - GO!)
    if (state?.status === 'countdown' || opts.countdownText) {
      this._drawCountdownOverlay(ctx, W, H, opts.countdownText || '3');
    }
  }

  _drawSky(ctx, W, H, cameraWorldX) {
    const grad = ctx.createLinearGradient(0, 0, 0, 340);
    grad.addColorStop(0, '#1f1638');
    grad.addColorStop(0.5, '#6b2d5c');
    grad.addColorStop(0.85, '#e86f38');
    grad.addColorStop(1, '#ffb74d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, 360);

    // Glowing late-afternoon sun
    const sunX = 760 - (cameraWorldX * 0.06) % 200;
    const sunY = 120;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 120);
    sunGlow.addColorStop(0, 'rgba(255, 243, 176, 0.95)');
    sunGlow.addColorStop(0.35, 'rgba(255, 168, 76, 0.45)');
    sunGlow.addColorStop(1, 'rgba(255, 168, 76, 0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 120, 0, Math.PI * 2);
    ctx.fill();

    // Distant Bangkok skyline / wat roof silhouettes
    const parallaxFar = (cameraWorldX * 0.25) % 320;
    ctx.fillStyle = '#331c3d';
    for (let x = -parallaxFar - 320; x < W + 320; x += 320) {
      ctx.fillRect(x + 15, 215, 65, 145);
      ctx.fillRect(x + 95, 185, 50, 175);
      ctx.fillRect(x + 165, 230, 80, 130);
      // Temple spire silhouette
      ctx.beginPath();
      ctx.moveTo(x + 275, 168);
      ctx.lineTo(x + 295, 240);
      ctx.lineTo(x + 255, 240);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(x + 252, 240, 46, 120);
    }
  }

  _drawShophouses(ctx, W, H, scrollPx) {
    const offset = (scrollPx * 0.55) % 520;
    const shops = [
      { w: 140, h: 175, wall: '#f4d3a1', awning: '#d93829', sign: 'ร้านป้า' },
      { w: 115, h: 145, wall: '#a8d5ba', awning: '#1f7a8c', sign: 'ลูกชิ้น' },
      { w: 130, h: 190, wall: '#f2b5d4', awning: '#ff7b00', sign: 'ซ่อมรถ' },
      { w: 135, h: 120, wall: '#6c757d', awning: null, sign: 'สังกะสี', fence: true },
    ];

    for (let baseX = -offset - 520; baseX < W + 520; baseX += 520) {
      let curX = baseX;
      for (const shop of shops) {
        const topY = 345 - shop.h;
        if (shop.fence) {
          // Corrugated zinc fence
          ctx.fillStyle = '#5c6773';
          ctx.fillRect(curX, 245, shop.w - 6, 100);
          ctx.strokeStyle = '#3c4550';
          ctx.lineWidth = 2;
          for (let sx = curX + 8; sx < curX + shop.w - 10; sx += 10) {
            ctx.beginPath();
            ctx.moveTo(sx, 245);
            ctx.lineTo(sx, 345);
            ctx.stroke();
          }
          ctx.strokeStyle = '#14101f';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(curX, 245, shop.w - 6, 100);
        } else {
          // Shophouse body
          ctx.fillStyle = shop.wall;
          ctx.strokeStyle = '#14101f';
          ctx.lineWidth = 2.5;
          ctx.fillRect(curX, topY, shop.w - 6, shop.h);
          ctx.strokeRect(curX, topY, shop.w - 6, shop.h);

          // Upper windows
          ctx.fillStyle = '#2d3142';
          ctx.fillRect(curX + 16, topY + 22, 34, 36);
          ctx.fillRect(curX + shop.w - 58, topY + 22, 34, 36);
          ctx.fillStyle = '#ffe082';
          ctx.fillRect(curX + 20, topY + 26, 12, 28);

          // Awning (กันสาด)
          if (shop.awning) {
            ctx.fillStyle = shop.awning;
            ctx.beginPath();
            ctx.moveTo(curX - 4, 275);
            ctx.lineTo(curX + shop.w - 2, 275);
            ctx.lineTo(curX + shop.w + 4, 298);
            ctx.lineTo(curX - 10, 298);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }

          // Thai shop sign
          ctx.fillStyle = '#fff8e1';
          ctx.fillRect(curX + 24, topY + 72, shop.w - 54, 26);
          ctx.strokeRect(curX + 24, topY + 72, shop.w - 54, 26);
          ctx.fillStyle = '#1a1625';
          ctx.font = 'bold 14px "Kanit", "Noto Sans Thai", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(shop.sign, curX + (shop.w - 6) / 2, topY + 90);

          // Roller shutter / doorway
          ctx.fillStyle = '#3f3b52';
          ctx.fillRect(curX + 22, 300, shop.w - 50, 45);
        }
        curX += shop.w;
      }
    }
  }

  _drawPowerPoles(ctx, W, H, scrollPx) {
    const spacing = 260;
    const offset = (scrollPx * 0.78) % spacing;

    // Tangled overhead wires spanning across poles
    ctx.strokeStyle = '#15121e';
    for (let x = -offset - spacing; x < W + spacing; x += spacing) {
      const nextX = x + spacing;
      // 4 sagging wires with different sag curves
      const sags = [12, 22, 31, 18];
      sags.forEach((sag, idx) => {
        ctx.lineWidth = idx === 1 ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(x + 8, 92 + idx * 6);
        ctx.quadraticCurveTo((x + nextX) / 2, 92 + idx * 6 + sag, nextX + 8, 92 + idx * 6);
        ctx.stroke();
      });

      // Loop of tangled Thai cable coil near pole
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x + 26, 114, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Concrete power poles (เสาไฟฟ้า)
    for (let x = -offset - spacing; x < W + spacing; x += spacing) {
      ctx.fillStyle = '#7f8494';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.fillRect(x, 75, 16, 275);
      ctx.strokeRect(x, 75, 16, 275);

      // Crossbar
      ctx.fillStyle = '#4e5261';
      ctx.fillRect(x - 14, 88, 44, 8);
      ctx.strokeRect(x - 14, 88, 44, 8);
      ctx.fillRect(x - 10, 106, 36, 6);
    }
  }

  _drawRoad(ctx, W, H, cameraWorldX, pxPerUnit, trackLength, worldToScreenX) {
    // Sidewalk
    ctx.fillStyle = '#c4b8a6';
    ctx.fillRect(0, 345, W, 24);
    ctx.fillStyle = '#998b79';
    ctx.fillRect(0, 366, W, 6);

    // Curb blocks (red/white or black/white Thai curb)
    const curbOffset = (cameraWorldX * pxPerUnit) % 80;
    for (let x = -curbOffset - 80; x < W + 80; x += 80) {
      ctx.fillStyle = '#d93829';
      ctx.fillRect(x, 366, 40, 6);
      ctx.fillStyle = '#f5f5f5';
      ctx.fillRect(x + 40, 366, 40, 6);
    }

    // Asphalt road
    const roadGrad = ctx.createLinearGradient(0, 372, 0, H);
    roadGrad.addColorStop(0, '#363344');
    roadGrad.addColorStop(1, '#23202d');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, 372, W, H - 372);

    // Road center dashed yellow line
    const dashOffset = (cameraWorldX * pxPerUnit) % 100;
    ctx.fillStyle = '#ffca3a';
    for (let x = -dashOffset - 100; x < W + 100; x += 100) {
      ctx.fillRect(x, 445, 52, 7);
    }

    // Distance markers every 100m
    for (let m = 100; m < trackLength; m += 100) {
      const sx = worldToScreenX(m);
      if (sx < -60 || sx > W + 60) continue;

      ctx.fillStyle = '#495057';
      ctx.fillRect(sx - 3, 318, 6, 36);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.fillRect(sx - 26, 294, 52, 26);
      ctx.strokeRect(sx - 26, 294, 52, 26);
      ctx.fillStyle = '#14101f';
      ctx.font = 'bold 12px "Kanit", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${m}m`, sx, 312);
    }

    // Finish line banner ("เส้นชัย")
    const finishX = worldToScreenX(trackLength);
    if (finishX > -120 && finishX < W + 140) {
      // Checkered strip on road
      const rows = 8;
      const cell = 21;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < 2; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#14101f';
          ctx.fillRect(finishX - 18 + c * cell, 372 + r * cell, cell, cell);
        }
      }

      // Banner poles
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2.5;
      ctx.fillRect(finishX - 8, 210, 12, 162);
      ctx.strokeRect(finishX - 8, 210, 12, 162);

      // Overhead Banner
      ctx.fillStyle = '#ff3e7f';
      ctx.fillRect(finishX - 68, 200, 136, 44);
      ctx.strokeRect(finishX - 68, 200, 136, 44);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 22px "Kanit", "Noto Sans Thai", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('เส้นชัย', finishX, 230);
    }
  }

  _updateParticles(dt, dekvan, dog, dekvanX, dogX, isRacing) {
    // Emit exhaust smoke from Dek Van tailpipe
    const speed = dekvan.speed || 0;
    if (isRacing && (dekvan.active || speed > 25)) {
      const spawnProb = dekvan.active ? 0.85 : 0.35;
      if (Math.random() < spawnProb) {
        this.smokeParticles.push({
          x: dekvanX - 54,
          y: 422 + (Math.random() - 0.5) * 6,
          vx: -60 - speed * 1.4 - Math.random() * 40,
          vy: -18 - Math.random() * 25,
          r: dekvan.active ? 7 + Math.random() * 7 : 5 + Math.random() * 4,
          alpha: dekvan.active ? 0.72 : 0.4,
          age: 0,
          maxAge: 0.55 + Math.random() * 0.25,
        });
      }
    }

    for (let i = this.smokeParticles.length - 1; i >= 0; i--) {
      const p = this.smokeParticles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.smokeParticles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += 16 * dt;
    }

    // Update flying paper/dust
    const roadFlow = 40 + speed * 2.1;
    for (const paper of this.paperParticles) {
      paper.x -= (roadFlow + Math.abs(paper.vx)) * dt;
      paper.y += Math.sin(this.animClock * 5 + paper.rot) * 28 * dt;
      paper.rot += paper.vrot * dt;
      if (paper.x < -30) {
        paper.x = this.logicalWidth + 20 + Math.random() * 100;
        paper.y = 355 + Math.random() * 145;
      }
    }

    // Bark shockwave aging
    for (let i = this.barkEffects.length - 1; i >= 0; i--) {
      this.barkEffects[i].age += dt;
      if (this.barkEffects[i].age >= this.barkEffects[i].maxAge) {
        this.barkEffects.splice(i, 1);
      }
    }

    // Sweat drops when dog exhausted
    if (dog.exhaustedMs > 0 && Math.random() < 0.35) {
      this.sweatParticles.push({
        x: dogX + 12 + (Math.random() - 0.5) * 18,
        y: 392,
        vx: -25 + (Math.random() - 0.5) * 30,
        vy: -50 - Math.random() * 30,
        age: 0,
        maxAge: 0.45,
      });
    }
    for (let i = this.sweatParticles.length - 1; i >= 0; i--) {
      const s = this.sweatParticles[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.sweatParticles.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 180 * dt;
    }
  }

  _drawSpeedLines(ctx, W, H, maxSpeed) {
    const intensity = Math.min(1, (maxSpeed - 45) / 80);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.12 + intensity * 0.22})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const y = 90 + ((i * 61 + Math.floor(this.animClock * 20)) % 390);
      const x = W - ((this.animClock * (700 + i * 90) + i * 180) % (W + 200));
      const len = 55 + intensity * 90;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawPaperParticles(ctx) {
    ctx.save();
    for (const p of this.paperParticles) {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = 'rgba(255, 245, 220, 0.72)';
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    ctx.restore();
  }

  _drawSmokeParticles(ctx) {
    for (const p of this.smokeParticles) {
      const t = p.age / p.maxAge;
      const alpha = p.alpha * (1 - t);
      ctx.fillStyle = `rgba(225, 225, 238, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawDekVan(ctx, x, y, dekvan) {
    if (x < -120 || x > this.logicalWidth + 120) return;

    const speed = dekvan.speed || 0;
    const isRevving = Boolean(dekvan.active);
    const bob = isRevving ? Math.sin(this.animClock * 42) * 2.2 : Math.sin(this.animClock * 12) * 1;
    const lean = isRevving ? 0.14 : Math.min(0.08, speed * 0.001);
    const wheelAngle = (dekvan.pos || 0) * 0.25;

    ctx.save();
    ctx.translate(x, y + bob);

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 32 - bob, 48, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(lean);

    // Loud chrome exhaust pipe (ท่อดัง)
    ctx.fillStyle = '#d0d7e2';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-48, 18);
    ctx.lineTo(-10, 22);
    ctx.lineTo(-10, 12);
    ctx.lineTo(-46, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Titanium blue exhaust tip
    ctx.fillStyle = '#3bc9db';
    ctx.fillRect(-52, 6, 7, 11);
    ctx.strokeRect(-52, 6, 7, 11);

    // Back & front spinning spoked wheels
    for (const wx of [-30, 32]) {
      ctx.save();
      ctx.translate(wx, 18);
      ctx.fillStyle = '#1f1d2b';
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Rim & spokes
      ctx.fillStyle = '#ffb703';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(wheelAngle);
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 1.6;
      for (let s = 0; s < 4; s++) {
        const a = (s * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(-9 * Math.cos(a), -9 * Math.sin(a));
        ctx.lineTo(9 * Math.cos(a), 9 * Math.sin(a));
        ctx.stroke();
      }
      ctx.restore();
    }

    // Motorbike frame (classic Thai underbone / wave-style)
    ctx.fillStyle = '#ff5400';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-36, 4);
    ctx.lineTo(-10, -10);
    ctx.lineTo(24, -14);
    ctx.lineTo(36, 10);
    ctx.lineTo(14, 14);
    ctx.lineTo(-22, 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Seat
    ctx.fillStyle = '#212529';
    ctx.beginPath();
    ctx.roundRect(-28, -14, 34, 9, 4);
    ctx.fill();
    ctx.stroke();

    // Headlight beam when active
    if (isRevving) {
      ctx.fillStyle = 'rgba(255, 240, 150, 0.28)';
      ctx.beginPath();
      ctx.moveTo(36, -12);
      ctx.lineTo(125, -30);
      ctx.lineTo(125, 16);
      ctx.closePath();
      ctx.fill();
    }

    // Rider (Dek Van leaning forward)
    // Leg
    ctx.fillStyle = '#2b2d42';
    ctx.beginPath();
    ctx.roundRect(-12, -10, 18, 18, 5);
    ctx.fill();
    ctx.stroke();

    // Torso (bright racing windbreaker)
    ctx.fillStyle = '#00bbf9';
    ctx.beginPath();
    ctx.moveTo(-18, -12);
    ctx.lineTo(6, -34);
    ctx.lineTo(18, -28);
    ctx.lineTo(-2, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Arm reaching handlebar
    ctx.strokeStyle = '#ffcdb2';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(8, -27);
    ctx.lineTo(26, -16);
    ctx.stroke();

    // Head + backwards cap
    ctx.fillStyle = '#ffcdb2';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(14, -40, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Backwards baseball cap
    ctx.fillStyle = '#ff006e';
    ctx.beginPath();
    ctx.arc(14, -43, 11, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-4, -44, 12, 4);

    // Comic speech bubble "แง๊นนนน!" when active
    if (isRevving) {
      const pulse = 1 + Math.sin(this.animClock * 24) * 0.06;
      ctx.save();
      ctx.translate(-35, -72);
      ctx.scale(pulse, pulse);
      this._drawComicBubble(ctx, 'แง๊นนนน!', '#ffbe0b', '#14101f');
      ctx.restore();
    }

    ctx.restore();
  }

  _drawSoiDog(ctx, x, y, dog, dt) {
    if (x < -120 || x > this.logicalWidth + 120) return;

    const speed = dog.speed || 0;
    const isExhausted = (dog.exhaustedMs || 0) > 0;
    const combo = dog.rhythmCombo || 0;
    const gallopPhase = (dog.pos || 0) * 0.35 + this.animClock * (speed > 5 ? 8 : 3);
    const bounce = Math.abs(Math.sin(gallopPhase)) * (speed > 10 ? 5 : 1.5);

    ctx.save();
    ctx.translate(x, y - bounce);

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 22 + bounce, 30, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Golden rhythm aura / flame when rhythmCombo >= 2
    if (combo >= 2 && !isExhausted) {
      const glowRadius = 38 + Math.sin(this.animClock * 18) * 5;
      const aura = ctx.createRadialGradient(0, -2, 8, 0, -2, glowRadius);
      aura.addColorStop(0, 'rgba(255, 230, 80, 0.85)');
      aura.addColorStop(0.55, 'rgba(255, 145, 0, 0.45)');
      aura.addColorStop(1, 'rgba(255, 90, 0, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -2, glowRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Animated legs (back & front pairs)
    const legSwing = Math.sin(gallopPhase) * (isExhausted ? 4 : 11);
    ctx.strokeStyle = '#b56e28';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    // Back legs
    ctx.beginPath();
    ctx.moveTo(-16, 6);
    ctx.lineTo(-20 - legSwing, 22);
    ctx.stroke();
    // Front legs
    ctx.beginPath();
    ctx.moveTo(14, 6);
    ctx.lineTo(18 + legSwing, 22);
    ctx.stroke();

    // Curled Thai soi dog tail
    ctx.strokeStyle = '#d98a36';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-22, -4);
    ctx.quadraticCurveTo(-34, -18, -24, -22);
    ctx.stroke();

    // Body
    ctx.fillStyle = isExhausted ? '#c78b4b' : '#e0913c';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 24, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Red collar
    ctx.strokeStyle = '#ef233c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(15, -9);
    ctx.lineTo(19, 6);
    ctx.stroke();

    // Head
    ctx.fillStyle = isExhausted ? '#c78b4b' : '#e0913c';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(22, -12, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Snout
    ctx.beginPath();
    ctx.ellipse(33, -10, 8, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Nose
    ctx.fillStyle = '#14101f';
    ctx.beginPath();
    ctx.arc(39, -12, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Pointed Thai dog ears (หูตั้ง)
    ctx.fillStyle = '#b56e28';
    ctx.beginPath();
    ctx.moveTo(15, -21);
    ctx.lineTo(12, -35);
    ctx.lineTo(22, -23);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(22, -22);
    ctx.lineTo(25, -35);
    ctx.lineTo(29, -20);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Eye (determined or tired if exhausted)
    ctx.fillStyle = '#14101f';
    if (isExhausted) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(22, -16);
      ctx.lineTo(27, -14);
      ctx.stroke();
      // Panting pink tongue
      ctx.fillStyle = '#ff6b8b';
      ctx.beginPath();
      ctx.ellipse(33, -3, 3.5, 5.5, 0.25, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(25, -15, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bark shockwave rings + "โฮ่ง!" comic pop
    for (const fx of this.barkEffects) {
      const t = fx.age / fx.maxAge;
      const ringRadius = 18 + t * (fx.isRhythmic ? 72 : 52);
      ctx.strokeStyle = fx.isRhythmic
        ? `rgba(255, 215, 64, ${(1 - t).toFixed(2)})`
        : `rgba(45, 226, 230, ${(1 - t).toFixed(2)})`;
      ctx.lineWidth = 4 * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(36, -12, ringRadius, -0.9, 0.9);
      ctx.stroke();

      ctx.save();
      ctx.translate(34, -52 - t * 18);
      const scale = 1 + (1 - t) * 0.25;
      ctx.scale(scale, scale);
      const label = fx.combo >= 2 ? `โฮ่ง! x${fx.combo}` : 'โฮ่ง!';
      this._drawComicBubble(ctx, label, fx.isRhythmic ? '#ffd166' : '#4cc9f0', '#14101f');
      ctx.restore();
    }

    // Exhausted "แฮ่กๆ" comic bubble
    if (isExhausted) {
      ctx.save();
      ctx.translate(-6, -54);
      this._drawComicBubble(ctx, 'แฮ่กๆ', '#d8f3dc', '#14101f');
      ctx.restore();
    }

    ctx.restore();

    // Sweat drops in world/screen space
    ctx.fillStyle = '#72efdd';
    for (const s of this.sweatParticles) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawComicBubble(ctx, text, bg, fg) {
    ctx.font = '800 17px "Kanit", "Noto Sans Thai", sans-serif';
    const w = Math.max(66, ctx.measureText(text).width + 20);
    const h = 30;
    ctx.fillStyle = bg;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 1);
    ctx.textBaseline = 'alphabetic';
  }

  _drawOffscreenIndicators(ctx, W, dekvanX, dogX, dekvanPos, dogPos) {
    const gap = Math.max(0, Math.round(dekvanPos - dogPos));
    if (dekvanX > W - 10) {
      ctx.fillStyle = 'rgba(255, 122, 26, 0.92)';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(W - 148, 392, 136, 32, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#14101f';
      ctx.font = 'bold 13px "Kanit", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`🏍️ แว้น +${gap}m →`, W - 80, 413);
    }
    if (dogX < 10) {
      ctx.fillStyle = 'rgba(255, 190, 46, 0.92)';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(12, 392, 136, 32, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#14101f';
      ctx.font = 'bold 13px "Kanit", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`← 🐕 หมา -${gap}m`, 80, 413);
    }
  }

  _drawProgressBar(ctx, W, dogPos, dekvanPos, trackLength, myRole) {
    const barX = 110;
    const barW = W - 220;
    const barY = 22;

    // Backdrop pill
    ctx.fillStyle = 'rgba(19, 17, 28, 0.78)';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(barX - 16, barY - 12, barW + 32, 38, 16);
    ctx.fill();
    ctx.stroke();

    // Track line
    ctx.fillStyle = '#3a3352';
    ctx.beginPath();
    ctx.roundRect(barX, barY + 3, barW, 8, 4);
    ctx.fill();

    // Progress fill for dog & dekvan
    const dogRatio = Math.max(0, Math.min(1, dogPos / trackLength));
    const dekvanRatio = Math.max(0, Math.min(1, dekvanPos / trackLength));

    ctx.fillStyle = '#ffbe2e';
    ctx.beginPath();
    ctx.roundRect(barX, barY + 3, barW * dogRatio, 8, 4);
    ctx.fill();

    // Finish flag at right end
    ctx.font = 'bold 15px "Kanit", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🏁', barX + barW + 4, barY + 12);

    // Markers
    const dogX = barX + barW * dogRatio;
    const dekvanX = barX + barW * dekvanRatio;

    // Dog pin
    ctx.fillStyle = myRole === 'dog' ? '#38e58d' : '#ffbe2e';
    ctx.beginPath();
    ctx.arc(dogX, barY + 7, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '13px sans-serif';
    ctx.fillText('🐕', dogX, barY + 12);

    // Dek Van pin
    ctx.fillStyle = myRole === 'dekvan' ? '#38e58d' : '#ff7a1a';
    ctx.beginPath();
    ctx.arc(dekvanX, barY + 7, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillText('🏍️', dekvanX, barY + 12);

    // Gap distance label
    const gap = Math.max(0, Math.round(dekvanPos - dogPos));
    ctx.fillStyle = '#fff8ed';
    ctx.font = 'bold 12px "Kanit", "Noto Sans Thai", sans-serif';
    ctx.fillText(`ระยะห่าง ${gap} ม. | เส้นชัย ${trackLength} ม.`, W / 2, barY + 23);
  }

  _drawCountdownOverlay(ctx, W, H, label) {
    ctx.fillStyle = 'rgba(13, 11, 20, 0.45)';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.font = '800 108px "Kanit", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#14101f';
    ctx.strokeText(label, 0, 0);
    ctx.fillStyle = label === 'GO!' ? '#38e58d' : '#ffbe2e';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
}
