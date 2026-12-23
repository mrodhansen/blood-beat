// Real-time Friday Night Funkin' (FNF) side-lane highway renderer.
// Slides open on each player's side while the 3D arena stays live!

const LANE_COLORS = ['#c04dff', '#00f0ff', '#00f5a0', '#ff2a6d'];
const LANE_ANGLES = [Math.PI, Math.PI / 2, -Math.PI / 2, 0]; // Left, Down, Up, Right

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
  constructor(canvas, keyLabels) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.keyLabels = keyLabels; // ['←', '↓', '↑', '→'] or ['A', 'S', 'W', 'D']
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
      this.popupTimer = 0.55;
    }
  }

  render(playerState, songTimeMs, dtSec) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < 4; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dtSec * 4.5);
    }
    if (this.popupTimer > 0) this.popupTimer = Math.max(0, this.popupTimer - dtSec);

    const fnf = playerState.fnf;
    if (!fnf || !fnf.active) return;

    // Translucent neon highway backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(11, 8, 28, 0.92)');
    grad.addColorStop(1, 'rgba(20, 12, 42, 0.88)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Lane dividers
    const laneW = w / 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * laneW, 44);
      ctx.lineTo(i * laneW, h - 24);
      ctx.stroke();
    }

    // Receptor line near top (classic FNF upscroll!)
    const receptorY = 78;
    const scrollPxPerMs = 0.29;

    // Draw glow bar behind receptors
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(0, receptorY - 24, w, 48);

    // Draw 4 receptors
    for (let lane = 0; lane < 4; lane++) {
      const cx = laneW * (lane + 0.5);
      const flash = this.laneFlash[lane];
      const col = LANE_COLORS[lane];
      if (flash > 0.01) {
        ctx.save();
        ctx.fillStyle = col;
        ctx.globalAlpha = flash * 0.35;
        ctx.beginPath();
        ctx.arc(cx, receptorY, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      drawArrow(
        ctx,
        cx,
        receptorY,
        16 + flash * 3,
        LANE_ANGLES[lane],
        flash > 0.15 ? col : 'rgba(255,255,255,0.08)',
        col,
        0.9,
      );
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = 'bold 11px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(this.keyLabels[lane], cx, receptorY + 35);
    }

    // Draw scrolling notes
    for (const note of fnf.notes) {
      if (note.status !== 'pending') continue;
      const dt = note.targetMs - songTimeMs;
      const ny = receptorY + dt * scrollPxPerMs;
      if (ny < receptorY - 40 || ny > h + 30) continue;
      const cx = laneW * (note.lane + 0.5);
      const col = LANE_COLORS[note.lane];
      ctx.save();
      ctx.shadowColor = col;
      ctx.shadowBlur = 14;
      drawArrow(ctx, cx, ny, 16, LANE_ANGLES[note.lane], col, '#ffffff', 1.0);
      ctx.restore();
    }

    // Header: Ability name & live accuracy progress
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(fnf.abilityName.toUpperCase(), 10, 22);

    const total = fnf.notes.length || 1;
    const pct = Math.round((fnf.hits / total) * 100);
    ctx.textAlign = 'right';
    ctx.fillStyle = pct >= 70 ? '#00f5a0' : '#ffe066';
    ctx.fillText(`${fnf.hits}/${total} (${pct}%)`, w - 10, 22);

    // Progress bar at bottom
    const barY = h - 14;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(10, barY, w - 20, 6);
    ctx.fillStyle = pct >= 100 ? '#ffe066' : pct >= 70 ? '#00f5a0' : '#00f0ff';
    ctx.fillRect(10, barY, (w - 20) * Math.min(1, fnf.hits / total), 6);

    // Hit popup text
    if (this.popupTimer > 0 && this.lastPopup) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.popupTimer * 2);
      ctx.font = '900 18px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.popupColor;
      ctx.shadowColor = this.popupColor;
      ctx.shadowBlur = 10;
      ctx.fillText(this.lastPopup, w / 2, receptorY + 64 - (0.55 - this.popupTimer) * 24);
      ctx.restore();
    }
  }
}
