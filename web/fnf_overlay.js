import { CHARACTERS } from './wasm_client.js';

const COLORS = ['#d468ff', '#25e9ff', '#36ff9c', '#ff275f'];
const ROTATE = [Math.PI, Math.PI / 2, -Math.PI / 2, 0];
const receptorsY = 86;
const laneWidth = 58;
const mid = (lane) => 41 + lane * laneWidth;

// Broad shoulders and a V-shaped cutout at the heel keep the arrows legible
// as they cross the receptor. Geometry stays in logical pixels on a 2× canvas.
function arrow(c, x, y, lane, scale, lit, flash) {
  c.save();
  c.translate(x, y);
  c.rotate(ROTATE[lane]);
  c.scale(scale, scale);
  c.beginPath();
  c.moveTo(21, 0);
  c.lineTo(1, -20);
  c.lineTo(-7, -20);
  c.lineTo(-7, -10);
  c.lineTo(-20, -10);
  c.lineTo(-17, 0);
  c.lineTo(-20, 10);
  c.lineTo(-7, 10);
  c.lineTo(-7, 20);
  c.lineTo(1, 20);
  c.closePath();
  c.lineJoin = 'round';
  const color = COLORS[lane];
  c.strokeStyle = '#060418';
  c.lineWidth = 7;
  c.stroke();
  c.shadowBlur = lit ? 17 : 0;
  c.shadowColor = color;
  c.fillStyle = flash ? '#ffffff' : lit ? color : '#17152b';
  c.fill();
  c.strokeStyle = lit ? '#fffffd' : color;
  c.lineWidth = 2.5;
  c.stroke();
  c.shadowBlur = 0;
  if (lit) {
    c.fillStyle = '#0e042442';
    c.beginPath();
    c.moveTo(-16, 6);
    c.lineTo(4, 6);
    c.lineTo(4, 12);
    c.lineTo(16, 0);
    c.lineTo(5, 1);
    c.lineTo(-14, 1);
    c.fill();
  }
  c.restore();
}

export class FnfLaneRenderer {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.ctx.scale(2, 2);
    // Let notes emerge from the dark behind the grade instead of showing
    // a hard cut across the tip of an arrow as it enters the lane.
    this.entryShade = this.ctx.createLinearGradient(0, 319, 0, 372);
    this.entryShade.addColorStop(0, '#0a082200');
    this.entryShade.addColorStop(0.85, '#0a0822');
    this.entryShade.addColorStop(1, '#0a082200');
    this.reset();
  }

  reset() {
    this.flashes = [0, 0, 0, 0];
    this.timer = 0;
  }

  triggerFlash(lane, message, color) {
    if (lane >= 0 && lane < 4) this.flashes[lane] = 1;
    this.popup = message;
    this.color = color;
    this.timer = 0.36;
  }

  render(player, song, dt, bpm) {
    const fnf = player.fnf;
    if (!fnf.active) {
      this.timer = 0;
      this.flashes.fill(0);
      return;
    }
    const c = this.ctx;
    const accent = player.id === 0 ? '#29ebff' : '#ff3563';
    const character = CHARACTERS.find((ch) => ch.code === player.character);
    const slot = fnf.abilitySlot;
    const skill = character.abilities[slot];
    c.clearRect(0, 0, 256, 422);
    c.save();
    c.beginPath();
    c.moveTo(19, 2);
    c.lineTo(254, 2);
    c.lineTo(254, 400);
    c.lineTo(235, 420);
    c.lineTo(2, 420);
    c.lineTo(2, 20);
    c.closePath();
    const fill = c.createLinearGradient(0, 0, 0, 422);
    fill.addColorStop(0, '#181832');
    fill.addColorStop(0.46, '#08071eef');
    fill.addColorStop(1, '#0a0822ef');
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = accent;
    c.lineWidth = 2.5;
    c.stroke();
    c.clip();
    c.fillStyle = accent;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(165, 0);
    c.lineTo(150, 36);
    c.lineTo(0, 36);
    c.fill();
    c.fillStyle = '#09061a';
    c.font = 'italic 900 20px Barlow';
    c.fillText(skill.name, 19, 25);
    c.fillStyle = '#ffffff';
    c.textAlign = 'right';
    c.fillText(fnf.hits + ' / ' + fnf.notes.length, 236, 26);
    c.fillStyle = '#ffffff10';
    c.fillRect(0, receptorsY - 26, 256, 52);
    // Fast tracks use whole beats for the shortest notes, so a slower
    // scroll still keeps consecutive arrows over a receptor width apart.
    const speed = bpm >= 160 ? 0.218 : 0.269;
    const beat = 60000 / bpm;
    for (let i = 0; i < 4; i++) {
      const x = mid(i);
      const f = (this.flashes[i] = Math.max(0, this.flashes[i] - dt * 4.12));
      if (i > 0) {
        c.fillStyle = '#fafbff18';
        c.fillRect(x - 29, 45, 1, 310);
      }
      if (f > 0) {
        const flash = c.createLinearGradient(0, receptorsY - 26, 0, 290);
        flash.addColorStop(0, COLORS[i]);
        flash.addColorStop(1, 'transparent');
        c.fillStyle = flash;
        c.globalAlpha = f * 0.55;
        c.fillRect(x - 28, receptorsY - 26, 56, 270);
        c.globalAlpha = 1;
      }
      arrow(c, x, receptorsY, i, 0.92 + f * 0.19, f > 0.1, f > 0.65);
    }
    c.save();
    c.beginPath();
    c.rect(6, 39, 244, 325);
    c.clip();
    for (let offset = beat - (song % beat); offset * speed < 286; offset += beat) {
      c.fillStyle = '#d1cdff23';
      c.fillRect(12, receptorsY + offset * speed, 232, 1);
    }
    for (const n of fnf.notes) {
      if (n.status !== 'pending') continue;
      const y = receptorsY + (n.targetMs - song) * speed;
      if (y < 28 || y > 400) continue;
      arrow(c, mid(n.lane), y, n.lane, 1, true, false);
    }
    c.restore();
    c.fillStyle = this.entryShade;
    c.fillRect(5, 319, 246, 53);
    c.textAlign = 'center';
    if (this.timer > 0) {
      c.fillStyle = this.color;
      c.font = 'italic 900 25px Barlow';
      c.globalAlpha = Math.min(1, this.timer * 7);
      c.fillText(this.popup, 128, 389 + this.timer * 8);
      c.globalAlpha = 1;
      this.timer -= dt;
    }
    const span = 218 / fnf.notes.length;
    fnf.notes.forEach((note, i) => {
      c.fillStyle = note.status === 'pending' ? '#393653' : note.status === 'missed' ? '#ff275f' : accent;
      c.fillRect(18 + i * span, 401, span - 3, 6);
    });
    c.restore();
  }
}
