// Clean, zero-clutter real-time Friday Night Funkin' side-lane highway renderer.

const LANE_COLORS = ['#c04dff', '#00f0ff', '#00f5a0', '#ff2a6d'];
const LANE_ANGLES = [Math.PI, Math.PI / 2, -Math.PI / 2, 0];

function drawArrow(ctx, cx, cy, radius, angle, fill, stroke, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(radius, 0);
  ctx.lineTo(0, -radius * 0.85);
  ctx.lineTo(0, -radius * 0.35);
  ctx.lineTo(-radius * 0.9, -radius * 0.35);
  ctx.lineTo(-radius * 0.9, radius * 0.35);
  ctx.lineTo(0, radius * 0.35);
  ctx.lineTo(0, radius * 0.85);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

export class FnfLaneRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.laneFlash = [0, 0, 0, 0];
    this.lastPopup = '';
    this.popupColor = '#ffe066';
    this.popupTimer = 0;
  }

  triggerFlash(lane, text, color) {
    if (lane >= 0 && lane < 4) this.laneFlash[lane] = 1.0;
    if (text) {
      this.lastPopup = text;
      this.popupColor = color;
      this.popupTimer = 0.48;
    }
  }

  render(playerState, songTimeMs, dtSec) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < 4; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dtSec * 4.8);
    }
    if (this.popupTimer > 0) this.popupTimer = Math.max(0, this.popupTimer - dtSec);

    const fnf = playerState.fnf;
    if (!fnf || !fnf.active) return;

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(9, 7, 22, 0.9)');
    grad.addColorStop(1, 'rgba(18, 10, 38, 0.84)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const laneW = w / 4;
    const receptorY = 62;
    const scrollPxPerMs = 0.34;

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * laneW, 24);
      ctx.lineTo(i * laneW, h - 18);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(0, receptorY - 22, w, 44);

    for (let lane = 0; lane < 4; lane++) {
      const cx = laneW * (lane + 0.5);
      const flash = this.laneFlash[lane];
      const col = LANE_COLORS[lane];
      if (flash > 0.01) {
        ctx.save();
        ctx.fillStyle = col;
        ctx.globalAlpha = flash * 0.4;
        ctx.beginPath();
        ctx.arc(cx, receptorY, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      drawArrow(
        ctx,
        cx,
        receptorY,
        16 + flash * 3.5,
        LANE_ANGLES[lane],
        flash > 0.15 ? col : 'rgba(255,255,255,0.08)',
        col,
        0.92,
      );
    }

    for (const note of fnf.notes) {
      if (note.status !== 'pending') continue;
      const dt = note.targetMs - songTimeMs;
      const ny = receptorY + dt * scrollPxPerMs;
      if (ny < receptorY - 40 || ny > h + 30) continue;
      const cx = laneW * (note.lane + 0.5);
      const col = LANE_COLORS[note.lane];
      ctx.save();
      ctx.shadowColor = col;
      ctx.shadowBlur = 16;
      drawArrow(ctx, cx, ny, 16.5, LANE_ANGLES[note.lane], col, '#ffffff', 1.0);
      ctx.restore();
    }

    // Minimal accuracy bar at bottom — zero filler labels!
    const total = fnf.notes.length || 1;
    const pct = Math.min(1, fnf.hits / total);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(10, h - 12, w - 20, 6);
    ctx.fillStyle = pct >= 1 ? '#ffe066' : pct >= 0.7 ? '#00f5a0' : '#00f0ff';
    ctx.fillRect(10, h - 12, (w - 20) * pct, 6);

    if (this.popupTimer > 0 && this.lastPopup) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.popupTimer * 2.2);
      ctx.font = '900 18px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.popupColor;
      ctx.shadowColor = this.popupColor;
      ctx.shadowBlur = 12;
      ctx.fillText(this.lastPopup, w / 2, receptorY + 54 - (0.48 - this.popupTimer) * 24);
      ctx.restore();
    }
  }
}
