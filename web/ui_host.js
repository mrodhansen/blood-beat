// Thin zero-dependency browser host for Blood's `ui.web` v2 ABI.
// Renders all Blood-emitted planes (`quads`, `images`, `tris`, `strokes`, `runs`, `clips`)
// onto a transparent HiDPI canvas layered directly over the Blood 3D WebGL2 viewport,
// routes pointer/keyboard/resize events into `step_surface`, and mirrors `ROLE.textField`
// controls for native text input (`edit_surface`).

export const UI_CMD = Object.freeze({
  START_CPU: 1,
  CREATE_ROOM: 2,
  JOIN_ROOM: 3,
  TOGGLE_MUTE: 4,
  BACK_LOBBY: 5,
  REMATCH: 6,
  TRACK_SELECTED: 7,
  GAME_ACTION: 8,
});

const HEADER_WORDS = 32;
const HEADER_BYTES = HEADER_WORDS * 4;

const STRIDE = Object.freeze({
  quad: 80,
  tri: 64,
  run: 64,
  stroke: 64,
  image: 64,
  clip: 32,
  control: 64,
});

const QUAD_KIND_RECT = 0;
const QUAD_KIND_GRADIENT = 5;
const QUAD_CLIP_INDEX = 32;
const QUAD_OVERLAY = 4;

const STROKE_LINE = 0;
const STROKE_BEZIER = 1;
const STROKE_ARC = 2;
const CAP_ROUND = 1;
const NO_CLIP = 0xffffffff;

const RUN_BANDED = 8;
const RUN_CLIP_INDEX = 64;
const RUN_OVERLAY = 128;

const ROLE_BUTTON = 7;
const ROLE_TEXT_FIELD = 8;

const EV_TICK = 1;
const EV_RESIZE = 2;
const EV_MOVE = 3;
const EV_DOWN = 4;
const EV_UP = 5;
const EV_KEY = 7;

const EDIT_TYPE = 1;
const EDIT_SELECT = 0;

const FACE_FONTS = {
  0: '500 {s}px Barlow, system-ui, sans-serif',
  1: '600 {s}px Barlow, system-ui, sans-serif',
  2: '700 {s}px Barlow, system-ui, sans-serif',
  3: '800 {s}px Barlow, system-ui, sans-serif',
  4: '500 {s}px ui-monospace, Menlo, monospace',
  16: '800 {s}px Barlow, system-ui, sans-serif',
  17: 'italic 900 {s}px Barlow, system-ui, sans-serif',
  18: '400 {s}px Anton, Barlow, sans-serif',
};

const KEY_MAP = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  Backspace: 127,
  Delete: 63272,
  ArrowUp: 63232,
  ArrowDown: 63233,
  ArrowLeft: 63234,
  ArrowRight: 63235,
};

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const encoder = new TextEncoder();

function decodeHalf(word) {
  const sign = word & 0x8000 ? -1 : 1;
  const exp = (word >> 10) & 0x1f;
  const frac = word & 0x03ff;
  if (exp === 0x1f) return frac ? NaN : sign * Infinity;
  if (exp === 0) return sign * frac * 2 ** -24;
  return sign * (1024 + frac) * 2 ** (exp - 25);
}

function linToSrgbByte(c) {
  if (!(c > 0)) return 0;
  if (c >= 1) return 255;
  const s = c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(255 * s)));
}

function decodePremulColor(dv, off) {
  const rawA = decodeHalf(dv.getUint16(off + 6, true));
  if (!(rawA > 0) || !Number.isFinite(rawA)) return null;
  const a = Math.min(1, rawA);
  const r = linToSrgbByte(decodeHalf(dv.getUint16(off, true)) / rawA);
  const g = linToSrgbByte(decodeHalf(dv.getUint16(off + 2, true)) / rawA);
  const b = linToSrgbByte(decodeHalf(dv.getUint16(off + 4, true)) / rawA);
  return `rgba(${r},${g},${b},${a})`;
}

function finiteNonNeg(v) {
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function applyClipRect(ctx, rect, radii = null) {
  const [x, y, w, h] = rect;
  if (!(w > 0 && h > 0)) return false;
  ctx.beginPath();
  if (radii && radii.some((r) => r > 0.01)) {
    ctx.roundRect(x, y, w, h, radii);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.clip();
  return true;
}

function readClipSlot(clipsView, clipCount, slot) {
  if (!clipsView || slot >= clipCount) return null;
  const off = slot * STRIDE.clip;
  const rect = [
    clipsView.getFloat32(off, true),
    clipsView.getFloat32(off + 4, true),
    clipsView.getFloat32(off + 8, true),
    clipsView.getFloat32(off + 12, true),
  ];
  const radii = [
    finiteNonNeg(clipsView.getFloat32(off + 16, true)),
    finiteNonNeg(clipsView.getFloat32(off + 20, true)),
    finiteNonNeg(clipsView.getFloat32(off + 24, true)),
    finiteNonNeg(clipsView.getFloat32(off + 28, true)),
  ];
  return { rect, radii };
}

export class BloodUiHost {
  constructor(wasmEngine, container, images, onCommands) {
    this.wasm = wasmEngine;
    this.e = wasmEngine.e;
    this.container = container;
    this.images = images; // Map<slotId, HTMLImageElement>
    this.onCommands = onCommands;

    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    this.ctx = this.canvas.getContext('2d');
    this.container.appendChild(this.canvas);

    this.fieldInput = document.createElement('input');
    this.fieldInput.type = 'text';
    this.fieldInput.maxLength = 4;
    this.fieldInput.placeholder = 'CODE';
    this.fieldInput.autocomplete = 'off';
    this.fieldInput.spellcheck = false;
    this.fieldInput.ariaLabel = 'Room code';
    this.fieldInput.style.cssText =
      'position:absolute;display:none;background:transparent;border:0;outline:none;' +
      'color:#ffffff;text-align:center;text-transform:uppercase;letter-spacing:0.14em;' +
      'font:800 22px Barlow,sans-serif;box-sizing:border-box;z-index:5;';
    this.container.appendChild(this.fieldInput);

    this.activeField = null;
    this.lastControls = [];
    this.lastFocusRev = 0n;
    this.width = Math.max(1, container.clientWidth || window.innerWidth);
    this.height = Math.max(1, container.clientHeight || window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.handle = this.e.open_surface(this.width, this.height, 0);
    if (!this.handle) throw new Error('open_surface failed');

    this.headerPtr = this._alloc(HEADER_BYTES);
    this.statePtr = this._alloc(64);
    this.cmdPtr = this._alloc(256 * 4);
    this.strBufCap = 4096;
    this.strPtr = this._alloc(this.strBufCap);

    this.planes = {
      quads: this._makePlane(STRIDE.quad, this.e.read_surface_quads),
      tris: this._makePlane(STRIDE.tri, this.e.read_surface_tris),
      strokes: this._makePlane(STRIDE.stroke, this.e.read_surface_strokes),
      images: this._makePlane(STRIDE.image, this.e.read_surface_images),
      runs: this._makePlane(STRIDE.run, this.e.read_surface_runs),
      clips: this._makePlane(STRIDE.clip, this.e.read_surface_clips),
      text: this._makePlane(1, this.e.read_surface_text),
      controls: this._makePlane(STRIDE.control, this.e.read_surface_controls),
      names: this._makePlane(1, this.e.read_surface_names),
    };

    this._bindEvents();
    this.resize(true);
  }

  _alloc(bytes) {
    const ptr = this.e.blood_alloc(bytes, 16) >>> 0;
    if (!ptr) throw new Error(`Blood UI WASM alloc failed (${bytes} bytes)`);
    return ptr;
  }

  _makePlane(stride, readFn) {
    return { stride, readFn, ptr: 0, cap: 0 };
  }

  _pullPlane(plane, count) {
    if (!count) return 0;
    if (count > plane.cap) {
      let next = plane.cap > 0 ? plane.cap : 32;
      while (next < count) next *= 2;
      if (plane.ptr) this.e.blood_free(plane.ptr, plane.cap * plane.stride);
      plane.ptr = this._alloc(next * plane.stride);
      plane.cap = next;
    }
    const got = plane.readFn(this.handle, plane.ptr, plane.cap) >>> 0;
    return Math.min(got, count);
  }

  _nowNs() {
    return BigInt(Math.max(1, Math.round(performance.now() * 1e6)));
  }

  _bindEvents() {
    const readPt = (ev) => {
      const box = this.container.getBoundingClientRect();
      const x = Math.round(16 * (ev.clientX - box.left));
      const y = Math.round(16 * (ev.clientY - box.top));
      return [x, y];
    };

    this.container.addEventListener('pointermove', (ev) => {
      if (ev.target === this.fieldInput) return;
      const [x, y] = readPt(ev);
      this.step(EV_MOVE, 0, x, y);
      this._updateCursor(ev.clientX, ev.clientY);
    });

    this.container.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target === this.fieldInput) return;
      this.fieldInput.blur();
      const [x, y] = readPt(ev);
      this.step(EV_DOWN, 0, x, y);
    });

    window.addEventListener('pointerup', (ev) => {
      if (ev.button !== 0 || ev.target === this.fieldInput) return;
      const [x, y] = readPt(ev);
      this.step(EV_UP, 0, x, y);
    });

    this.fieldInput.addEventListener('input', () => {
      if (!this.activeField) return;
      const clean = this.fieldInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (this.fieldInput.value !== clean) this.fieldInput.value = clean;
      const bytes = encoder.encode(clean);
      const len = Math.min(bytes.byteLength, this.strBufCap);
      new Uint8Array(this.e.memory.buffer, this.strPtr, len).set(bytes.subarray(0, len));
      const prevLen = this.activeField.value.length;
      this.e.edit_surface(
        this.handle,
        this.activeField.id,
        this._nowNs(),
        this.lastFocusRev,
        EDIT_TYPE,
        0,
        prevLen,
        this.strPtr,
        len,
      );
      this.activeField.value = clean;
      this.step(EV_TICK, 0, 0, 0);
    });

    this.fieldInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this.fieldInput.blur();
      }
    });

    window.addEventListener('keydown', (ev) => {
      if (document.activeElement === this.fieldInput) return;
      if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(ev.key)) {
        ev.preventDefault();
      }
      const code = KEY_MAP[ev.key] ?? (ev.key.length === 1 ? ev.key.codePointAt(0) : 0);
      if (!code) return;
      this.step(EV_KEY, ev.shiftKey ? 2 : 0, code, 0);
    });

    window.addEventListener('resize', () => this.resize(false));
  }

  _updateCursor(clientX, clientY) {
    const box = this.container.getBoundingClientRect();
    const px = clientX - box.left;
    const py = clientY - box.top;
    let interactive = false;
    for (let i = 0; i < this.lastControls.length; i++) {
      const c = this.lastControls[i];
      if (c.role !== ROLE_BUTTON && c.role !== ROLE_TEXT_FIELD) continue;
      if (px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) {
        interactive = true;
        break;
      }
    }
    this.container.style.cursor = interactive ? 'pointer' : 'default';
  }

  resize(force = false) {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!force && w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.step(EV_RESIZE, 0, Math.round(w * 16), Math.round(h * 16));
  }

  // --- Blood UI state bridge ---

  setReady(ready) {
    this.e.bb_ui_set_ready(this.handle, ready ? 1 : 0);
    this.step(EV_TICK, 0, 0, 0);
  }

  syncMatch(dtSec) {
    if (this.wasm.curLen <= 0) return;
    const res = this.e.bb_ui_sync_match(this.handle, this.wasm.curPtr, this.wasm.curLen, dtSec);
    if (res < 0) throw new Error(`bb_ui_sync_match failed (${res})`);
  }

  syncOnline(stateObj, evSkip, dtSec) {
    const bytes = encoder.encode(JSON.stringify(stateObj));
    if (bytes.byteLength > this.wasm.jsonCap) return;
    new Uint8Array(this.e.memory.buffer, this.wasm.onlineJsonPtr, bytes.byteLength).set(bytes);
    const res = this.e.bb_ui_sync_online(
      this.handle,
      this.wasm.onlineJsonPtr,
      bytes.byteLength,
      evSkip >>> 0,
      dtSec,
    );
    if (res < 0) throw new Error(`bb_ui_sync_online failed (${res})`);
  }

  tickTimers(dtSec) {
    this.e.bb_ui_tick_timers(this.handle, dtSec);
  }

  enterArena(localSlot, trackId) {
    this.e.bb_ui_enter_arena(this.handle, localSlot >>> 0, trackId >>> 0);
    this.step(EV_TICK, 0, 0, 0);
  }

  setOnlineStatus(text) {
    const bytes = encoder.encode(text || '');
    const len = Math.min(bytes.byteLength, this.strBufCap);
    new Uint8Array(this.e.memory.buffer, this.strPtr, len).set(bytes.subarray(0, len));
    this.e.bb_ui_set_online_status(this.handle, this.strPtr, len);
    this.step(EV_TICK, 0, 0, 0);
  }

  showBanner(text, kind, secs) {
    const bytes = encoder.encode(text || '');
    const len = Math.min(bytes.byteLength, this.strBufCap);
    new Uint8Array(this.e.memory.buffer, this.strPtr, len).set(bytes.subarray(0, len));
    this.e.bb_ui_show_banner(this.handle, this.strPtr, len, kind >>> 0, secs);
    this.step(EV_TICK, 0, 0, 0);
  }

  getState() {
    this.e.bb_ui_get_state(this.handle, this.statePtr, 10);
    const u32 = new Uint32Array(this.e.memory.buffer, this.statePtr, 10);
    return {
      screen: u32[0], // 0=Lobby, 1=Match, 2=MatchOver
      mode: u32[1],
      p1Char: u32[2],
      p2Char: u32[3],
      resultChar: u32[4],
      trackId: u32[5],
      cpuDiff: u32[6],
      muted: u32[7] !== 0,
      localSlot: u32[8],
      outcome: u32[9] - 1, // -1=loss, 0=none, 1=win
    };
  }

  getRoomCode() {
    const len = this.e.bb_ui_get_room_code(this.handle, this.strPtr, 32) >>> 0;
    return decoder.decode(new Uint8Array(this.e.memory.buffer, this.strPtr, len));
  }

  _drainCommands() {
    const count = this.e.bb_ui_drain_cmds(this.handle, this.cmdPtr, 256) >>> 0;
    if (!count || !this.onCommands) return;
    const raw = new Uint32Array(this.e.memory.buffer, this.cmdPtr, count * 3);
    const cmds = [];
    for (let i = 0; i < count; i++) {
      cmds.push({ kind: raw[i * 3], arg0: raw[i * 3 + 1], arg1: raw[i * 3 + 2] });
    }
    this.onCommands(cmds);
  }

  // --- Frame step & paint ---

  step(kind = EV_TICK, mods = 0, a = 0, b = 0) {
    const words = this.e.step_surface(
      this.handle,
      this._nowNs(),
      kind >>> 0,
      mods >>> 0,
      a | 0,
      b | 0,
      this.headerPtr,
      HEADER_WORDS,
    );
    if (!words) return;

    const h = new DataView(this.e.memory.buffer, this.headerPtr, HEADER_BYTES);
    const nQuads = h.getUint32(8, true);
    const nTris = h.getUint32(12, true);
    const nRuns = h.getUint32(20, true);
    const nStrokes = h.getUint32(28, true);
    const nImages = h.getUint32(32, true);
    const nClips = h.getUint32(36, true);
    const nText = h.getUint32(40, true);
    const nControls = h.getUint32(44, true);
    const nNames = h.getUint32(48, true);
    this.lastFocusRev = h.getBigUint64(88, true);

    const gotQuads = this._pullPlane(this.planes.quads, nQuads);
    const gotTris = this._pullPlane(this.planes.tris, nTris);
    const gotStrokes = this._pullPlane(this.planes.strokes, nStrokes);
    const gotImages = this._pullPlane(this.planes.images, nImages);
    const gotRuns = this._pullPlane(this.planes.runs, nRuns);
    const gotClips = this._pullPlane(this.planes.clips, nClips);
    const gotText = this._pullPlane(this.planes.text, nText);
    const gotControls = this._pullPlane(this.planes.controls, nControls);
    const gotNames = this._pullPlane(this.planes.names, nNames);

    const mem = this.e.memory.buffer;
    const clipsView = gotClips > 0 ? new DataView(mem, this.planes.clips.ptr, gotClips * STRIDE.clip) : null;

    this._paint(
      mem,
      clipsView,
      gotClips,
      gotQuads,
      gotImages,
      gotTris,
      gotStrokes,
      gotRuns,
      gotText,
    );
    this._syncControls(mem, gotControls, gotNames);
    this._drainCommands();
  }

  _paint(mem, clipsView, clipCount, nQuads, nImages, nTris, nStrokes, nRuns, nText) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Quads (layout containers, cards, gradients, buttons, borders, shadows)
    if (nQuads > 0) {
      const qv = new DataView(mem, this.planes.quads.ptr, nQuads * STRIDE.quad);
      for (let i = 0; i < nQuads; i++) {
        this._paintQuad(ctx, qv, i * STRIDE.quad, clipsView, clipCount);
      }
    }

    // 2. External Images (BLOOD BEAT logo, fighter portraits)
    if (nImages > 0) {
      const iv = new DataView(mem, this.planes.images.ptr, nImages * STRIDE.image);
      for (let i = 0; i < nImages; i++) {
        this._paintImage(ctx, iv, i * STRIDE.image, clipsView, clipCount);
      }
    }

    // 3. Vector Triangles (FNF arrows, meters, VS emblem, icons, chevrons)
    if (nTris > 0) {
      const tv = new DataView(mem, this.planes.tris.ptr, nTris * STRIDE.tri);
      for (let i = 0; i < nTris; i++) {
        this._paintTri(ctx, tv, i * STRIDE.tri, clipsView, clipCount);
      }
    }

    // 4. Vector Strokes (outlines, beat grid lines, vector icons)
    if (nStrokes > 0) {
      const sv = new DataView(mem, this.planes.strokes.ptr, nStrokes * STRIDE.stroke);
      for (let i = 0; i < nStrokes; i++) {
        this._paintStroke(ctx, sv, i * STRIDE.stroke, clipsView, clipCount);
      }
    }

    // 5. Text Runs (Barlow Heavy, Barlow Italic, Anton Display)
    if (nRuns > 0 && nText > 0) {
      const rv = new DataView(mem, this.planes.runs.ptr, nRuns * STRIDE.run);
      const textBytes = new Uint8Array(mem, this.planes.text.ptr, nText);
      ctx.textBaseline = 'middle';
      for (let i = 0; i < nRuns; i++) {
        this._paintRun(ctx, rv, i * STRIDE.run, textBytes, clipsView, clipCount);
      }
    }
  }

  _paintQuad(ctx, dv, p, clipsView, clipCount) {
    const x = dv.getFloat32(p, true);
    const y = dv.getFloat32(p + 4, true);
    const w = dv.getFloat32(p + 8, true);
    const h = dv.getFloat32(p + 12, true);
    if (!(w > 0 && h > 0)) return;

    const kind = dv.getUint32(p + 32, true);
    const flags = dv.getUint32(p + 36, true);
    const radii = [
      finiteNonNeg(decodeHalf(dv.getUint16(p + 40, true))),
      finiteNonNeg(decodeHalf(dv.getUint16(p + 42, true))),
      finiteNonNeg(decodeHalf(dv.getUint16(p + 44, true))),
      finiteNonNeg(decodeHalf(dv.getUint16(p + 46, true))),
    ];
    const border = finiteNonNeg(decodeHalf(dv.getUint16(p + 48, true)));

    ctx.save();
    if (flags & QUAD_CLIP_INDEX) {
      const c = readClipSlot(clipsView, clipCount, flags >>> 16);
      if (c && !applyClipRect(ctx, c.rect, c.radii)) {
        ctx.restore();
        return;
      }
    } else {
      const cw = dv.getFloat32(p + 24, true);
      const ch = dv.getFloat32(p + 28, true);
      if (cw > 0 && ch > 0) {
        applyClipRect(ctx, [dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true), cw, ch]);
      }
    }

    let fillStyle = null;
    let strokeStyle = null;
    let hasShadow = false;
    let blur = 0;
    let dy = 0;
    let sa = 0;

    if (kind === QUAD_KIND_GRADIENT) {
      const vertical = decodeHalf(dv.getUint16(p + 72, true)) > 0.5;
      const g = vertical ? ctx.createLinearGradient(x, y, x, y + h) : ctx.createLinearGradient(x, y, x + w, y);
      g.addColorStop(0, decodePremulColor(dv, p + 56) || 'rgba(0,0,0,0)');
      g.addColorStop(1, decodePremulColor(dv, p + 64) || 'rgba(0,0,0,0)');
      fillStyle = g;
    } else {
      fillStyle = decodePremulColor(dv, p + 56);
      if (kind === QUAD_KIND_RECT) {
        blur = finiteNonNeg(decodeHalf(dv.getUint16(p + 72, true)));
        dy = decodeHalf(dv.getUint16(p + 74, true)) || 0;
        sa = Math.min(1, finiteNonNeg(decodeHalf(dv.getUint16(p + 78, true))));
        hasShadow = blur > 0.01 && sa > 0.001;
      }
      if (border > 0) strokeStyle = decodePremulColor(dv, p + 64);
    }

    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radii);
    if (fillStyle) {
      if (hasShadow) {
        ctx.shadowColor = `rgba(0,0,0,${sa})`;
        ctx.shadowBlur = blur * this.dpr;
        ctx.shadowOffsetY = dy * this.dpr;
      }
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
    if (strokeStyle) {
      ctx.clip();
      ctx.lineWidth = border * 2;
      ctx.strokeStyle = strokeStyle;
      ctx.stroke();
    }
    ctx.restore();
  }

  _paintImage(ctx, dv, p, clipsView, clipCount) {
    const x = dv.getFloat32(p, true);
    const y = dv.getFloat32(p + 4, true);
    const w = dv.getFloat32(p + 8, true);
    const h = dv.getFloat32(p + 12, true);
    if (!(w > 0 && h > 0)) return;
    const rawId = dv.getUint32(p + 56, true);
    const slot = rawId & 0x7fffffff;
    const img = this.images.get(slot);
    if (!img || !img.complete || !(img.naturalWidth > 0)) return;

    const alpha = Math.min(1, finiteNonNeg(decodeHalf(dv.getUint16(p + 54, true))));
    if (alpha <= 0.001) return;

    ctx.save();
    const cw = dv.getFloat32(p + 24, true);
    const ch = dv.getFloat32(p + 28, true);
    if (cw > 0 && ch > 0) {
      applyClipRect(ctx, [dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true), cw, ch]);
    }
    ctx.globalAlpha = alpha;
    if (slot === 1) {
      // Logo: preserve aspect ratio cleanly inside box
      const ar = img.naturalWidth / img.naturalHeight;
      let dw = w;
      let dh = w / ar;
      if (dh > h) {
        dh = h;
        dw = h * ar;
      }
      ctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
    } else {
      // Fighter portraits: object-cover framing focused near the upper center
      const srcAr = img.naturalWidth / img.naturalHeight;
      const dstAr = w / h;
      let sx = 0;
      let sy = 0;
      let sw = img.naturalWidth;
      let sh = img.naturalHeight;
      if (srcAr > dstAr) {
        sw = sh * dstAr;
        sx = (img.naturalWidth - sw) * 0.5;
      } else {
        sh = sw / dstAr;
        sy = (img.naturalHeight - sh) * 0.3;
      }
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    }
    ctx.restore();
  }

  _paintTri(ctx, dv, p, clipsView, clipCount) {
    const ax = dv.getFloat32(p, true);
    const ay = dv.getFloat32(p + 4, true);
    const bx = dv.getFloat32(p + 8, true);
    const by = dv.getFloat32(p + 12, true);
    const cx = dv.getFloat32(p + 16, true);
    const cy = dv.getFloat32(p + 20, true);
    const ca = decodePremulColor(dv, p + 24);
    const cb = decodePremulColor(dv, p + 32);
    const cc = decodePremulColor(dv, p + 40);
    if (!ca && !cb && !cc) return;

    const clipIx = dv.getUint32(p + 48, true);
    ctx.save();
    if (clipIx !== NO_CLIP) {
      const c = readClipSlot(clipsView, clipCount, clipIx);
      if (c && !applyClipRect(ctx, c.rect, c.radii)) {
        ctx.restore();
        return;
      }
    }

    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(cx, cy);
    ctx.closePath();

    if (ca === cb && cb === cc) {
      ctx.fillStyle = ca;
    } else {
      // Smooth 2-stop gradient approximation for Gouraud-shaded meter & flash triangles
      const x0 = Math.min(ax, bx, cx);
      const x1 = Math.max(ax, bx, cx);
      const y0 = Math.min(ay, by, cy);
      const y1 = Math.max(ay, by, cy);
      const horiz = ca !== cb && cb === cc;
      const g = horiz ? ctx.createLinearGradient(x0, y0, x1, y0) : ctx.createLinearGradient(x0, y0, x0, y1);
      g.addColorStop(0, ca || 'rgba(0,0,0,0)');
      g.addColorStop(1, cc || cb || 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
    }
    ctx.fill();
    ctx.restore();
  }

  _paintStroke(ctx, dv, p, clipsView, clipCount) {
    const clipIx = dv.getUint32(p + 48, true);
    const caps = dv.getUint32(p + 56, true);
    const kind = dv.getUint32(p + 60, true);
    const x0 = dv.getFloat32(p, true);
    const y0 = dv.getFloat32(p + 4, true);
    const cx = dv.getFloat32(p + 8, true);
    const cy = dv.getFloat32(p + 12, true);
    const x1 = dv.getFloat32(p + 16, true);
    const y1 = dv.getFloat32(p + 20, true);
    const hw = dv.getFloat32(p + 24, true);
    if (!(hw > 0)) return;
    const col = decodePremulColor(dv, p + 40);
    if (!col) return;

    ctx.save();
    if (clipIx !== NO_CLIP) {
      const c = readClipSlot(clipsView, clipCount, clipIx);
      if (c && !applyClipRect(ctx, c.rect, c.radii)) {
        ctx.restore();
        return;
      }
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = hw * 2;
    ctx.lineCap = caps & CAP_ROUND ? 'round' : 'butt';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (kind === STROKE_LINE) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    } else if (kind === STROKE_BEZIER) {
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
    } else if (kind === STROKE_ARC) {
      ctx.arc(x0, y0, x1, cx, cy, cy < cx);
    }
    ctx.stroke();
    ctx.restore();
  }

  _paintRun(ctx, dv, p, textBytes, clipsView, clipCount) {
    const x = dv.getFloat32(p, true);
    const y = dv.getFloat32(p + 4, true);
    const w = dv.getFloat32(p + 8, true);
    const h = dv.getFloat32(p + 12, true);
    if (!(w > 0 && h > 0)) return;
    const off = dv.getUint32(p + 32, true);
    const len = dv.getUint32(p + 36, true);
    if (len === 0 || off + len > textBytes.byteLength) return;
    const sizeMilli = dv.getUint16(p + 40, true);
    if (sizeMilli === 0) return;

    const face = dv.getUint8(p + 42);
    const rawAlign = dv.getUint8(p + 43);
    const r = dv.getUint8(p + 44);
    const g = dv.getUint8(p + 45);
    const b = dv.getUint8(p + 46);
    const a = dv.getUint8(p + 47);
    if (a === 0) return;

    const sx = dv.getFloat32(p + 48, true);
    const sy = dv.getFloat32(p + 52, true);
    const banded = (rawAlign & (RUN_BANDED | RUN_CLIP_INDEX)) === (RUN_BANDED | RUN_CLIP_INDEX);

    ctx.save();
    if (rawAlign & RUN_CLIP_INDEX) {
      const slot = dv.getUint32(p + 16, true);
      if (!(banded && slot === NO_CLIP)) {
        const c = readClipSlot(clipsView, clipCount, slot);
        if (c && !applyClipRect(ctx, c.rect, c.radii)) {
          ctx.restore();
          return;
        }
      }
    } else {
      const cw = dv.getFloat32(p + 24, true);
      const ch = dv.getFloat32(p + 28, true);
      if (cw > 0 && ch > 0) {
        applyClipRect(ctx, [dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true), cw, ch]);
      }
    }

    const align = rawAlign & 3;
    const size = sizeMilli / 16;
    const tmpl = FACE_FONTS[face] || FACE_FONTS[0];
    ctx.font = tmpl.replace('{s}', String(size));
    ctx.textAlign = align === 1 ? 'center' : align === 2 ? 'right' : 'left';
    ctx.fillStyle = `rgba(${r},${g},${b},${a / 255})`;

    const txt = decoder.decode(textBytes.subarray(off, off + len));
    const tx = x + sx + (align * w) * 0.5;
    const cy = y + sy + h * 0.5;
    ctx.fillText(txt, tx, cy);
    ctx.restore();
  }

  _syncControls(mem, nControls, nNames) {
    const controls = [];
    let field = null;
    if (nControls > 0) {
      const cv = new DataView(mem, this.planes.controls.ptr, nControls * STRIDE.control);
      const nameBytes = nNames > 0 ? new Uint8Array(mem, this.planes.names.ptr, nNames) : null;
      for (let i = 0; i < nControls; i++) {
        const p = i * STRIDE.control;
        const id = cv.getBigUint64(p, true);
        const x = cv.getFloat32(p + 16, true);
        const y = cv.getFloat32(p + 20, true);
        const w = cv.getFloat32(p + 24, true);
        const h = cv.getFloat32(p + 28, true);
        const valAt = cv.getUint32(p + 40, true);
        const valLen = cv.getUint32(p + 44, true);
        const role = cv.getUint8(p + 56);
        const value =
          nameBytes && valLen > 0 && valAt + valLen <= nameBytes.byteLength
            ? decoder.decode(nameBytes.subarray(valAt, valAt + valLen))
            : '';
        const ctrl = { id, x, y, w, h, role, value };
        controls.push(ctrl);
        if (role === ROLE_TEXT_FIELD) field = ctrl;
      }
    }
    this.lastControls = controls;

    if (field && field.w > 0 && field.h > 0) {
      this.activeField = field;
      this.fieldInput.style.display = 'block';
      this.fieldInput.style.left = `${field.x}px`;
      this.fieldInput.style.top = `${field.y}px`;
      this.fieldInput.style.width = `${field.w}px`;
      this.fieldInput.style.height = `${field.h}px`;
      this.fieldInput.style.fontSize = `${Math.max(14, Math.round(field.h * 0.46))}px`;
      if (document.activeElement !== this.fieldInput && this.fieldInput.value !== field.value) {
        this.fieldInput.value = field.value;
      }
    } else {
      this.activeField = null;
      this.fieldInput.style.display = 'none';
    }
  }
}
