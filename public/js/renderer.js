import { GAME_CONFIG, SKINS } from '/shared/constants.js';

export class SoiRenderer {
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
    this.barkAnimTimer = 0;
    this.lastTimeMs = performance.now();
    this.animClock = 0;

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
    this.barkAnimTimer = 0;
  }

  triggerBarkEffect(isCombo = false, comboStacks = 0) {
    this.barkAnimTimer = 0.34;
    this.barkEffects.push({
      age: 0,
      maxAge: 0.55,
      isCombo,
      comboStacks,
    });
  }

  render(state, opts = {}) {
    const ctx = this.ctx;
    const W = this.logicalWidth;
    const H = this.logicalHeight;
    const nowMs = opts.nowMs || performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.animClock += dt;
    if (this.barkAnimTimer > 0) {
      this.barkAnimTimer = Math.max(0, this.barkAnimTimer - dt);
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const trackLength = state?.trackLength || GAME_CONFIG.TRACK_LENGTH;
    const dekvan = state?.dekvan || {
      pos: GAME_CONFIG.DEKVAN_START,
      speed: 0,
      sustain: 0,
      active: false,
      supermanMs: 0,
      wheelieMs: 0,
    };
    const dog = state?.dog || {
      pos: GAME_CONFIG.DOG_START,
      speed: 0,
      stamina: 100,
      maxStamina: 100,
      comboStacks: 0,
      isCombo: false,
      exhaustedMs: 0,
      lastBarkMs: null,
      leapMs: 0,
    };

    const dekvanSkin = SKINS.dekvan[opts.skins?.dekvan] || SKINS.dekvan.pink_drag;
    const dogSkin = SKINS.dog[opts.skins?.dog] || SKINS.dog.stray;

    if (
      dog.lastBarkMs !== null &&
      dog.lastBarkMs !== undefined &&
      dog.lastBarkMs !== this.lastBarkStamp
    ) {
      this.triggerBarkEffect(Boolean(dog.isCombo), dog.comboStacks || 0);
      this.lastBarkStamp = dog.lastBarkMs;
    }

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

    const worldToScreenX = (worldPos) =>
      W * 0.5 + (worldPos - cameraWorldX) * pxPerUnit;

    this._drawSky(ctx, W, H, cameraWorldX);
    this._drawShophouses(ctx, W, H, cameraWorldX * pxPerUnit);
    this._drawPowerPoles(ctx, W, H, cameraWorldX * pxPerUnit);

    const isRedLight = state?.status === 'finished' && state?.winReason === 'redlight';
    this._drawRoad(
      ctx,
      W,
      H,
      cameraWorldX,
      pxPerUnit,
      trackLength,
      worldToScreenX,
      isRedLight
    );

    const dekvanScreenX = worldToScreenX(dekvan.pos);
    const dogScreenX = worldToScreenX(dog.pos);
    this._updateParticles(
      dt,
      dekvan,
      dog,
      dekvanScreenX,
      dogScreenX,
      state?.status === 'racing'
    );

    const maxSpeed = Math.max(dekvan.speed || 0, dog.speed || 0);
    if (maxSpeed > 45 && state?.status === 'racing') {
      this._drawSpeedLines(ctx, W, H, maxSpeed);
    }

    this._drawPaperParticles(ctx);
    this._drawSmokeParticles(ctx);

    const roadY = 420;
    const isCaught = state?.status === 'finished' && state?.winReason === 'caught';

    if (isCaught) {
      this._drawCaughtLegAnimation(ctx, dekvanScreenX, roadY, dekvanSkin, dogSkin);
    } else {
      this._drawSoiDog(ctx, dogScreenX, roadY + 14, dog, dogSkin, isRedLight);
      this._drawDekVan(ctx, dekvanScreenX, roadY, dekvan, dekvanSkin);
    }

    this._drawOffscreenIndicators(
      ctx,
      W,
      dekvanScreenX,
      dogScreenX,
      dekvan.pos,
      dog.pos
    );
    this._drawProgressBar(ctx, W, dog.pos, dekvan.pos, trackLength, myRole);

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

    const sunX = 760 - ((cameraWorldX * 0.06) % 200);
    const sunY = 120;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 120);
    sunGlow.addColorStop(0, 'rgba(255, 243, 176, 0.95)');
    sunGlow.addColorStop(0.35, 'rgba(255, 168, 76, 0.45)');
    sunGlow.addColorStop(1, 'rgba(255, 168, 76, 0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 120, 0, Math.PI * 2);
    ctx.fill();

    const parallaxFar = (cameraWorldX * 0.25) % 320;
    ctx.fillStyle = '#331c3d';
    for (let x = -parallaxFar - 320; x < W + 320; x += 320) {
      ctx.fillRect(x + 15, 215, 65, 145);
      ctx.fillRect(x + 95, 185, 50, 175);
      ctx.fillRect(x + 165, 230, 80, 130);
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
          ctx.fillStyle = shop.wall;
          ctx.strokeStyle = '#14101f';
          ctx.lineWidth = 2.5;
          ctx.fillRect(curX, topY, shop.w - 6, shop.h);
          ctx.strokeRect(curX, topY, shop.w - 6, shop.h);

          ctx.fillStyle = '#2d3142';
          ctx.fillRect(curX + 16, topY + 22, 34, 36);
          ctx.fillRect(curX + shop.w - 58, topY + 22, 34, 36);
          ctx.fillStyle = '#ffe082';
          ctx.fillRect(curX + 20, topY + 26, 12, 28);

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

          ctx.fillStyle = '#fff8e1';
          ctx.fillRect(curX + 24, topY + 72, shop.w - 54, 26);
          ctx.strokeRect(curX + 24, topY + 72, shop.w - 54, 26);
          ctx.fillStyle = '#1a1625';
          ctx.font = 'bold 14px "Kanit", "Noto Sans Thai", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(shop.sign, curX + (shop.w - 6) / 2, topY + 90);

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

    ctx.strokeStyle = '#15121e';
    for (let x = -offset - spacing; x < W + spacing; x += spacing) {
      const nextX = x + spacing;
      const sags = [12, 22, 31, 18];
      sags.forEach((sag, idx) => {
        ctx.lineWidth = idx === 1 ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(x + 8, 92 + idx * 6);
        ctx.quadraticCurveTo(
          (x + nextX) / 2,
          92 + idx * 6 + sag,
          nextX + 8,
          92 + idx * 6
        );
        ctx.stroke();
      });

      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x + 26, 114, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (let x = -offset - spacing; x < W + spacing; x += spacing) {
      ctx.fillStyle = '#7f8494';
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.fillRect(x, 75, 16, 275);
      ctx.strokeRect(x, 75, 16, 275);

      ctx.fillStyle = '#4e5261';
      ctx.fillRect(x - 14, 88, 44, 8);
      ctx.strokeRect(x - 14, 88, 44, 8);
      ctx.fillRect(x - 10, 106, 36, 6);
    }
  }

  _drawRoad(
    ctx,
    W,
    H,
    cameraWorldX,
    pxPerUnit,
    trackLength,
    worldToScreenX,
    isRedLight
  ) {
    ctx.fillStyle = '#c4b8a6';
    ctx.fillRect(0, 345, W, 24);
    ctx.fillStyle = '#998b79';
    ctx.fillRect(0, 366, W, 6);

    const curbOffset = (cameraWorldX * pxPerUnit) % 80;
    for (let x = -curbOffset - 80; x < W + 80; x += 80) {
      ctx.fillStyle = '#d93829';
      ctx.fillRect(x, 366, 40, 6);
      ctx.fillStyle = '#f5f5f5';
      ctx.fillRect(x + 40, 366, 40, 6);
    }

    const roadGrad = ctx.createLinearGradient(0, 372, 0, H);
    roadGrad.addColorStop(0, '#363344');
    roadGrad.addColorStop(1, '#23202d');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, 372, W, H - 372);

    const dashOffset = (cameraWorldX * pxPerUnit) % 100;
    ctx.fillStyle = '#ffca3a';
    for (let x = -dashOffset - 100; x < W + 100; x += 100) {
      ctx.fillRect(x, 445, 52, 7);
    }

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

    // Traffic-light intersection ("แยกปากซอย — ติดไฟแดง!")
    const finishX = worldToScreenX(trackLength);
    if (finishX > -140 && finishX < W + 180) {
      this._drawTrafficIntersection(ctx, finishX, H, isRedLight);
    }
  }

  _drawTrafficIntersection(ctx, finishX, H, isRedLight) {
    // White crosswalk zebra stripes
    ctx.fillStyle = 'rgba(248, 249, 250, 0.92)';
    for (let y = 380; y < H - 12; y += 26) {
      ctx.fillRect(finishX - 24, y, 48, 14);
    }
    // Red stop bar
    ctx.fillStyle = isRedLight ? '#ff3b30' : '#ffbe2e';
    ctx.fillRect(finishX - 30, 372, 6, H - 372);

    // Pole & overhanging arm
    ctx.fillStyle = '#495057';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.fillRect(finishX - 7, 175, 14, 195);
    ctx.strokeRect(finishX - 7, 175, 14, 195);

    ctx.fillRect(finishX - 48, 175, 96, 12);
    ctx.strokeRect(finishX - 48, 175, 96, 12);

    // Intersection sign
    ctx.fillStyle = '#1b4332';
    ctx.fillRect(finishX - 54, 142, 108, 28);
    ctx.strokeRect(finishX - 54, 142, 108, 28);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px "Kanit", "Noto Sans Thai", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isRedLight ? '🔴 ไฟแดง!' : '🚦 แยกปากซอย', finishX, 161);

    // 3-light traffic signal box
    ctx.fillStyle = '#1f222c';
    ctx.beginPath();
    ctx.roundRect(finishX - 18, 192, 36, 92, 8);
    ctx.fill();
    ctx.stroke();

    const redOn = isRedLight;
    const yellowOn = !isRedLight && Math.sin(this.animClock * 5) > 0.7;
    const greenOn = !isRedLight && !yellowOn;

    const lights = [
      { y: 210, on: redOn, onColor: '#ff3b30', offColor: '#4a1818' },
      { y: 238, on: yellowOn, onColor: '#ffd60a', offColor: '#4a3d10' },
      { y: 266, on: greenOn, onColor: '#30d158', offColor: '#133d20' },
    ];
    for (const l of lights) {
      if (l.on) {
        const glow = ctx.createRadialGradient(finishX, l.y, 2, finishX, l.y, 24);
        glow.addColorStop(0, l.onColor);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(finishX, l.y, 24, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = l.on ? l.onColor : l.offColor;
      ctx.beginPath();
      ctx.arc(finishX, l.y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (isRedLight) {
      ctx.strokeStyle = 'rgba(255, 59, 48, 0.75)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(finishX - 28, 372);
      ctx.lineTo(finishX - 28, H);
      ctx.stroke();
    }
  }

  _updateParticles(dt, dekvan, dog, dekvanX, dogX, isRacing) {
    const speed = dekvan.speed || 0;
    if (isRacing && (dekvan.active || speed > 25 || (dekvan.wheelieMs || 0) > 0)) {
      const spawnProb = dekvan.active || dekvan.wheelieMs > 0 ? 0.85 : 0.35;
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

    for (let i = this.barkEffects.length - 1; i >= 0; i--) {
      this.barkEffects[i].age += dt;
      if (this.barkEffects[i].age >= this.barkEffects[i].maxAge) {
        this.barkEffects.splice(i, 1);
      }
    }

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

  /**
   * Thai drag bike ("รถโครงไก่ ไม่มีกระจกมองข้าง") with 3 rider poses:
   * normal, Superman (horizontal on seat, hitbox raised), and Wheelie!
   */
  _drawDekVan(ctx, x, y, dekvan, skin) {
    if (x < -140 || x > this.logicalWidth + 140) return;

    const speed = dekvan.speed || 0;
    const isRevving = Boolean(dekvan.active);
    const isSuperman = (dekvan.supermanMs || 0) > 0;
    const isWheelie = (dekvan.wheelieMs || 0) > 0;

    const bob = isRevving
      ? Math.sin(this.animClock * 42) * 2
      : Math.sin(this.animClock * 12) * 0.9;
    const wheelAngle = (dekvan.pos || 0) * 0.28;
    const liftY = isSuperman ? -10 : 0;

    ctx.save();
    ctx.translate(x, y + bob + liftY);

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(0, 34 - bob - liftY, isSuperman ? 54 : 50, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Superman lifted hitbox aura
    if (isSuperman) {
      ctx.strokeStyle = 'rgba(45, 226, 230, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(-6, -12, 62, 22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pivot around rear wheel when doing a wheelie
    if (isWheelie) {
      ctx.translate(-34, 18);
      ctx.rotate(-0.36);
      ctx.translate(34, -18);
    } else if (isRevving) {
      ctx.rotate(0.05);
    }

    this._drawDragBikeChassis(ctx, skin, wheelAngle, isRevving, isWheelie);

    if (isSuperman) {
      this._drawDekVanSupermanRider(ctx, skin);
    } else {
      this._drawDekVanNormalRider(ctx, skin, isRevving);
    }

    if (isSuperman) {
      ctx.save();
      ctx.translate(-22, -52);
      this._drawComicBubble(ctx, 'ซูเปอร์แมน!!', '#2de2e6', '#14101f');
      ctx.restore();
    } else if (isWheelie) {
      ctx.save();
      ctx.translate(-22, -74);
      this._drawComicBubble(ctx, 'ยกล้อ!! +25%', '#ff3e7f', '#ffffff');
      ctx.restore();
    } else if (isRevving) {
      const pulse = 1 + Math.sin(this.animClock * 24) * 0.06;
      ctx.save();
      ctx.translate(-35, -72);
      ctx.scale(pulse, pulse);
      this._drawComicBubble(ctx, 'แง๊นนนน!', '#ffbe0b', '#14101f');
      ctx.restore();
    }

    ctx.restore();
  }

  _drawDragBikeChassis(ctx, skin, wheelAngle, isRevving, isWheelie) {
    // Skinny drag spoked alloy wheels (18" drag tires)
    for (const wx of [-34, 38]) {
      ctx.save();
      ctx.translate(wx, 18);
      // Thin tire
      ctx.strokeStyle = '#18181f';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      // Alloy rim
      ctx.strokeStyle = skin.rim;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
      ctx.stroke();
      // Thin spokes
      ctx.rotate(wheelAngle);
      ctx.strokeStyle = '#c8d0dc';
      ctx.lineWidth = 1.2;
      for (let s = 0; s < 5; s++) {
        const a = (s * Math.PI) / 5;
        ctx.beginPath();
        ctx.moveTo(-12 * Math.cos(a), -12 * Math.sin(a));
        ctx.lineTo(12 * Math.cos(a), 12 * Math.sin(a));
        ctx.stroke();
      }
      // Hub
      ctx.fillStyle = '#1d1e24';
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Exposed skeleton frame tubes ("โครงไก่") — NO bulky fairing, NO side mirrors
    ctx.strokeStyle = skin.frame;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    // Main backbone + swingarm + front fork
    ctx.moveTo(-34, 18);
    ctx.lineTo(-8, 15);
    ctx.lineTo(18, -14);
    ctx.lineTo(38, 18); // front fork
    ctx.moveTo(-34, 18);
    ctx.lineTo(-14, -4);
    ctx.lineTo(18, -14);
    ctx.stroke();

    // Exposed silver drag engine block & clutch cover
    ctx.fillStyle = '#b9c1cc';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-11, 2, 18, 14, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#8b95a5';
    ctx.beginPath();
    ctx.arc(-2, 10, 4, 0, Math.PI * 2);
    ctx.fill();

    // Loud drag exhaust pipe (ท่อสูตรปลายไทเทเนียม)
    ctx.fillStyle = skin.pipe;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-5, 14);
    ctx.lineTo(-48, 19);
    ctx.lineTo(-47, 12);
    ctx.lineTo(-5, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Exhaust flame burst on Wheelie
    if (isWheelie) {
      ctx.fillStyle = Math.random() < 0.5 ? '#ff9f1c' : '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-48, 12);
      ctx.lineTo(-70 - Math.random() * 14, 15);
      ctx.lineTo(-48, 20);
      ctx.closePath();
      ctx.fill();
    }

    // Sleek pointed drag front cowl (no mirrors!)
    ctx.fillStyle = skin.fairing;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(12, -16);
    ctx.lineTo(42, -16);
    ctx.lineTo(26, -7);
    ctx.lineTo(12, -9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Handlebar clip-ons (NO side mirrors)
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(16, -15);
    ctx.lineTo(11, -9);
    ctx.stroke();

    // Sleek pointed rear tail fairing
    ctx.fillStyle = skin.fairing;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-16, -4);
    ctx.lineTo(-44, -9);
    ctx.lineTo(-26, 6);
    ctx.lineTo(-10, 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Thin flat drag seat
    ctx.fillStyle = '#18181f';
    ctx.beginPath();
    ctx.roundRect(-26, -9, 24, 5, 2);
    ctx.fill();
    ctx.stroke();

    if (isRevving) {
      ctx.fillStyle = 'rgba(255, 240, 150, 0.25)';
      ctx.beginPath();
      ctx.moveTo(41, -15);
      ctx.lineTo(125, -30);
      ctx.lineTo(125, 10);
      ctx.closePath();
      ctx.fill();
    }
  }

  _drawDekVanNormalRider(ctx, skin, isRevving) {
    // Jeans leg + flip-flop
    ctx.strokeStyle = skin.jeans;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-16, -8);
    ctx.lineTo(-5, 6);
    ctx.lineTo(-10, 14);
    ctx.stroke();

    // Flip-flop
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 1.5;
    ctx.fillRect(-14, 13, 11, 4);

    // Tank top torso leaning forward
    ctx.fillStyle = skin.shirt;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-19, -8);
    ctx.lineTo(0, -30);
    ctx.lineTo(12, -25);
    ctx.lineTo(-6, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Bare arm reaching low drag bar
    ctx.strokeStyle = '#d6a480';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(4, -24);
    ctx.lineTo(13, -10);
    ctx.stroke();

    // Head + spiky mohawk (no helmet, matches photo style)
    ctx.fillStyle = '#d6a480';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(10, -36, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mohawk hair
    ctx.fillStyle = skin.hair;
    ctx.beginPath();
    ctx.moveTo(4, -42);
    ctx.lineTo(8, -50);
    ctx.lineTo(12, -45);
    ctx.lineTo(15, -49);
    ctx.lineTo(16, -40);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Shouting mouth when revving
    if (isRevving) {
      ctx.fillStyle = '#14101f';
      ctx.beginPath();
      ctx.arc(16, -34, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Iconic "Superman" prone pose from reference image:
   * chest low over handlebars, legs & flip-flops stretched straight back horizontally.
   */
  _drawDekVanSupermanRider(ctx, skin) {
    // Stretched jeans legs straight back
    ctx.strokeStyle = skin.jeans;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-18, -14);
    ctx.lineTo(-56, -15);
    ctx.stroke();

    // Flip-flop at back foot
    ctx.fillStyle = '#2c2f36';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-63, -22, 8, 12, 2);
    ctx.fill();
    ctx.stroke();

    // Horizontal tank-top torso
    ctx.fillStyle = skin.shirt;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-20, -16);
    ctx.lineTo(10, -24);
    ctx.lineTo(12, -13);
    ctx.lineTo(-18, -8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Bare arm gripping clip-on bar
    ctx.strokeStyle = '#d6a480';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(8, -17);
    ctx.lineTo(14, -10);
    ctx.stroke();

    // Chin-up head looking forward
    ctx.fillStyle = '#d6a480';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(17, -27, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mohawk swept back
    ctx.fillStyle = skin.hair;
    ctx.beginPath();
    ctx.moveTo(9, -33);
    ctx.lineTo(12, -41);
    ctx.lineTo(19, -37);
    ctx.lineTo(16, -33);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Open mouth shouting
    ctx.fillStyle = '#14101f';
    ctx.beginPath();
    ctx.arc(23, -25, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Lean Thai Stray Dog ("หมาจร") matching the uploaded photo:
   * tall pointed ears, muscular limbs, dark saddle & dark muzzle, plus bark/leap animations.
   */
  _drawSoiDog(ctx, x, y, dog, skin, isRedLight = false) {
    if (x < -140 || x > this.logicalWidth + 140) return;

    const speed = dog.speed || 0;
    const isExhausted = (dog.exhaustedMs || 0) > 0;
    const comboStacks = dog.comboStacks || 0;
    const leapMs = dog.leapMs || 0;
    const isLeaping = leapMs > 0;
    const isBarking = this.barkAnimTimer > 0;

    const leapProgress = isLeaping
      ? 1 - leapMs / GAME_CONFIG.DOG_LEAP_DURATION_MS
      : 0;
    const leapArcY = isLeaping ? Math.sin(leapProgress * Math.PI) * 64 : 0;

    const gallopPhase = (dog.pos || 0) * 0.35 + this.animClock * (speed > 5 ? 9 : 3);
    const bounce = isLeaping
      ? 0
      : isRedLight
        ? 0
        : Math.abs(Math.sin(gallopPhase)) * (speed > 10 ? 4.5 : 1.2);

    ctx.save();
    ctx.translate(x, y - bounce - leapArcY);

    // Ground shadow (stays on road even when leaping)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    const shadowScale = Math.max(0.45, 1 - leapArcY / 110);
    ctx.ellipse(0, 22 + bounce + leapArcY, 28 * shadowScale, 6.5 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Stack aura when comboStacks >= 2 (golden -> blazing at 5)
    if (comboStacks >= 2 && !isExhausted) {
      const glowRadius = 34 + comboStacks * 3 + Math.sin(this.animClock * 18) * 4;
      const aura = ctx.createRadialGradient(0, -2, 8, 0, -2, glowRadius);
      aura.addColorStop(0, comboStacks >= 5 ? 'rgba(255, 90, 95, 0.9)' : 'rgba(255, 220, 75, 0.85)');
      aura.addColorStop(0.55, 'rgba(255, 145, 0, 0.42)');
      aura.addColorStop(1, 'rgba(255, 90, 0, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -2, glowRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    if (isLeaping) {
      ctx.rotate(-0.18);
    }

    // Long lean stray-dog legs
    const legSwing = isLeaping
      ? 14
      : isRedLight
        ? 0
        : Math.sin(gallopPhase) * (isExhausted ? 4 : 12);
    ctx.strokeStyle = skin.coat;
    ctx.lineWidth = 5.5;
    ctx.lineCap = 'round';
    // Back leg
    ctx.beginPath();
    ctx.moveTo(-16, 4);
    ctx.lineTo(-22 - legSwing, 22);
    ctx.stroke();
    // Front leg
    ctx.beginPath();
    ctx.moveTo(14, 4);
    ctx.lineTo(18 + legSwing, 22);
    ctx.stroke();

    // Curled tail
    ctx.strokeStyle = skin.saddle;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(-22, -4);
    ctx.quadraticCurveTo(-34, -18, -23, -24);
    ctx.stroke();

    // Lean athletic torso
    ctx.fillStyle = skin.coat;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 25, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Dark charcoal dorsal saddle (signature Thai stray look)
    ctx.fillStyle = skin.saddle;
    ctx.beginPath();
    ctx.ellipse(-2, -6, 17, 6.5, 0, Math.PI, 0);
    ctx.fill();

    // Warm belly highlight
    ctx.fillStyle = skin.belly;
    ctx.beginPath();
    ctx.ellipse(2, 8, 14, 3.5, 0, 0, Math.PI);
    ctx.fill();

    // Optional collar for non-stray skins
    if (skin.collar) {
      ctx.strokeStyle = skin.collar;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(15, -8);
      ctx.lineTo(19, 6);
      ctx.stroke();
    }

    // Neck + Head group (stretches forward & up during bark animation!)
    ctx.save();
    ctx.translate(18, -8);
    if (isBarking) {
      ctx.rotate(-0.22);
      ctx.translate(3, -3);
    }

    // Neck
    ctx.fillStyle = skin.coat;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-6, 6);
    ctx.lineTo(0, -10);
    ctx.lineTo(10, -7);
    ctx.lineTo(4, 9);
    ctx.closePath();
    ctx.fill();

    // Dark neck patch
    ctx.fillStyle = skin.saddle;
    ctx.beginPath();
    ctx.arc(0, -1, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = skin.coat;
    ctx.beginPath();
    ctx.arc(8, -11, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Pointed stray dog ears (หูตั้งแหลม)
    ctx.fillStyle = skin.ears;
    ctx.beginPath();
    ctx.moveTo(1, -18);
    ctx.lineTo(-2, -33);
    ctx.lineTo(7, -21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(8, -20);
    ctx.lineTo(11, -33);
    ctx.lineTo(15, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Upper snout + jaw animation when barking!
    ctx.fillStyle = skin.snout;
    ctx.beginPath();
    ctx.ellipse(20, -11, 8, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isBarking) {
      // Open lower jaw + white fangs + tongue
      ctx.fillStyle = '#5c1a22';
      ctx.beginPath();
      ctx.moveTo(14, -9);
      ctx.lineTo(27, -10);
      ctx.lineTo(23, -1);
      ctx.lineTo(12, -3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // White teeth
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(21, -9, 2.5, 3);
      ctx.fillRect(20, -4, 2.5, 2.5);
    }

    // Black nose
    ctx.fillStyle = '#14101f';
    ctx.beginPath();
    ctx.arc(26, -13, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Eye
    if (isExhausted) {
      ctx.strokeStyle = '#14101f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(8, -15);
      ctx.lineTo(13, -13);
      ctx.stroke();
      ctx.fillStyle = '#ff6b8b';
      ctx.beginPath();
      ctx.ellipse(20, -4, 3, 5, 0.25, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#14101f';
      ctx.beginPath();
      ctx.arc(10, -14, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore(); // end neck/head

    // Bark shockwave + comic bubble
    for (const fx of this.barkEffects) {
      const t = fx.age / fx.maxAge;
      const ringRadius = 18 + t * (fx.isCombo ? 74 : 50);
      ctx.strokeStyle = fx.isCombo
        ? `rgba(255, 80, 90, ${(1 - t).toFixed(2)})`
        : `rgba(255, 209, 102, ${(1 - t).toFixed(2)})`;
      ctx.lineWidth = 4 * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(38, -16, ringRadius, -0.85, 0.85);
      ctx.stroke();

      ctx.save();
      ctx.translate(36, -54 - t * 18);
      const scale = 1 + (1 - t) * 0.25;
      ctx.scale(scale, scale);
      const label = fx.isCombo ? `โฮ่ง!! (${fx.comboStacks}/5)` : 'โฮ่ง!';
      this._drawComicBubble(ctx, label, fx.isCombo ? '#ff4d4f' : '#ffd166', fx.isCombo ? '#ffffff' : '#14101f');
      ctx.restore();
    }

    if (isLeaping) {
      ctx.save();
      ctx.translate(8, -56);
      this._drawComicBubble(ctx, 'โดด!!', '#ff7a1a', '#ffffff');
      ctx.restore();
    } else if (isExhausted) {
      ctx.save();
      ctx.translate(-6, -54);
      this._drawComicBubble(ctx, 'แฮ่กๆ', '#d8f3dc', '#14101f');
      ctx.restore();
    } else if (isRedLight) {
      ctx.save();
      ctx.translate(0, -54);
      this._drawComicBubble(ctx, 'ติดไฟแดง!', '#ff3b30', '#ffffff');
      ctx.restore();
    }

    ctx.restore();

    ctx.fillStyle = '#72efdd';
    for (const s of this.sweatParticles) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Slapstick cartoon catch animation: when dog catches Dek Van,
   * the stray dog clings/humps Dek Van's leg while Dek Van panics!
   */
  _drawCaughtLegAnimation(ctx, x, y, dekvanSkin, dogSkin) {
    const thrust = Math.sin(this.animClock * 24) * 5;
    const hop = Math.abs(Math.sin(this.animClock * 16)) * 4;

    ctx.save();
    ctx.translate(x, y);

    // Stopped drag bike tilted slightly at crash
    ctx.save();
    ctx.translate(10, 4);
    ctx.rotate(0.14);
    this._drawDragBikeChassis(ctx, dekvanSkin, 0, false, false);
    ctx.restore();

    // Panicking Dek Van standing beside bike waving arms
    ctx.save();
    ctx.translate(-14, -hop);

    // Legs
    ctx.strokeStyle = dekvanSkin.jeans;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(-10, 24);
    ctx.moveTo(4, 0);
    ctx.lineTo(10, 24);
    ctx.stroke();

    // Tank top
    ctx.fillStyle = dekvanSkin.shirt;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-10, -24, 20, 26, 4);
    ctx.fill();
    ctx.stroke();

    // Arms waving in panic
    const armWave = Math.sin(this.animClock * 22) * 10;
    ctx.strokeStyle = '#d6a480';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(-10, -18);
    ctx.lineTo(-22, -32 + armWave);
    ctx.moveTo(10, -18);
    ctx.lineTo(22, -32 - armWave);
    ctx.stroke();

    // Head + mohawk
    ctx.fillStyle = '#d6a480';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -34, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = dekvanSkin.hair;
    ctx.beginPath();
    ctx.moveTo(-5, -42);
    ctx.lineTo(0, -52);
    ctx.lineTo(5, -42);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // Stray dog clinging onto & comically humping Dek Van's left leg
    ctx.save();
    ctx.translate(-32 + thrust * 0.4, 14);
    ctx.rotate(-0.48 + thrust * 0.03);

    ctx.fillStyle = dogSkin.coat;
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 20, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = dogSkin.saddle;
    ctx.beginPath();
    ctx.ellipse(-2, -5, 13, 5, 0, Math.PI, 0);
    ctx.fill();

    // Front paws gripping leg
    ctx.strokeStyle = dogSkin.coat;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(12, -4);
    ctx.lineTo(22, -10);
    ctx.moveTo(12, 3);
    ctx.lineTo(22, 2);
    ctx.stroke();

    // Happy dog head
    ctx.fillStyle = dogSkin.coat;
    ctx.beginPath();
    ctx.arc(16, -12, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = dogSkin.ears;
    ctx.beginPath();
    ctx.moveTo(11, -18);
    ctx.lineTo(9, -29);
    ctx.lineTo(16, -20);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // Comic action lines & speech bubbles
    ctx.strokeStyle = '#ffbe0b';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      const a = -2.2 + i * 0.45;
      ctx.beginPath();
      ctx.moveTo(-26 + Math.cos(a) * 26, 4 + Math.sin(a) * 26);
      ctx.lineTo(-26 + Math.cos(a) * 38, 4 + Math.sin(a) * 38);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(-12, -74);
    this._drawComicBubble(ctx, 'เห้ย! ปล่อยขา!!', '#ff4d4f', '#ffffff');
    ctx.restore();

    ctx.restore();
  }

  _drawComicBubble(ctx, text, bg, fg) {
    ctx.font = '800 16px "Kanit", "Noto Sans Thai", sans-serif';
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

    ctx.fillStyle = 'rgba(19, 17, 28, 0.78)';
    ctx.strokeStyle = '#14101f';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(barX - 16, barY - 12, barW + 32, 38, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#3a3352';
    ctx.beginPath();
    ctx.roundRect(barX, barY + 3, barW, 8, 4);
    ctx.fill();

    const dogRatio = Math.max(0, Math.min(1, dogPos / trackLength));
    const dekvanRatio = Math.max(0, Math.min(1, dekvanPos / trackLength));

    ctx.fillStyle = '#ffbe2e';
    ctx.beginPath();
    ctx.roundRect(barX, barY + 3, barW * dogRatio, 8, 4);
    ctx.fill();

    ctx.font = 'bold 15px "Kanit", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🚦', barX + barW + 4, barY + 12);

    const dogX = barX + barW * dogRatio;
    const dekvanX = barX + barW * dekvanRatio;

    ctx.fillStyle = myRole === 'dog' ? '#38e58d' : '#ffbe2e';
    ctx.beginPath();
    ctx.arc(dogX, barY + 7, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '13px sans-serif';
    ctx.fillText('🐕', dogX, barY + 12);

    ctx.fillStyle = myRole === 'dekvan' ? '#38e58d' : '#ff7a1a';
    ctx.beginPath();
    ctx.arc(dekvanX, barY + 7, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillText('🏍️', dekvanX, barY + 12);

    const gap = Math.max(0, Math.round(dekvanPos - dogPos));
    ctx.fillStyle = '#fff8ed';
    ctx.font = 'bold 12px "Kanit", "Noto Sans Thai", sans-serif';
    ctx.fillText(
      `ระยะห่าง ${gap} ม. | แยกไฟแดง ${trackLength} ม.`,
      W / 2,
      barY + 23
    );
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
