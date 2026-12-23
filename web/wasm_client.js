// Thin zero-dependency WebAssembly bridge to the compiled Blood engine + Blood 3D renderer (beatblood.wasm).

export const ACTION = {
  MOVE_LEFT: 1,
  MOVE_RIGHT: 2,
  MOVE_UP: 3,
  MOVE_DOWN: 4,
  SHOOT: 5,
  BUILD_BARRIER: 6,
  CANCEL_ABILITY: 9,
  FNF_LEFT: 10,
  FNF_DOWN: 11,
  FNF_UP: 12,
  FNF_RIGHT: 13,
  ABILITY_Q: 14,
  ABILITY_W: 15,
  ABILITY_E: 16,
};

export const CHARACTERS = [
  {
    id: 0,
    code: 'vex',
    name: 'VEX',
    color: '#00f0ff',
    abilities: [
      { key: 'Q', cost: 30, name: 'VOLLEY' },
      { key: 'W', cost: 60, name: 'RAILGUN' },
      { key: 'E', cost: 100, name: 'BARRAGE' },
    ],
  },
  {
    id: 1,
    code: 'bastion',
    name: 'BASTION',
    color: '#ffb703',
    abilities: [
      { key: 'Q', cost: 30, name: 'AEGIS' },
      { key: 'W', cost: 60, name: 'SEISMIC' },
      { key: 'E', cost: 100, name: 'REFLECT' },
    ],
  },
  {
    id: 2,
    code: 'lyra',
    name: 'LYRA',
    color: '#b54cff',
    abilities: [
      { key: 'Q', cost: 30, name: 'BLINK' },
      { key: 'W', cost: 60, name: 'MINES' },
      { key: 'E', cost: 100, name: 'NOVA' },
    ],
  },
];

export const TRACKS = [
  { id: 0, name: 'CYBER FUNK', bpm: 120 },
  { id: 1, name: 'BLOOD DRIVE', bpm: 130 },
  { id: 2, name: 'NEURO BOSS', bpm: 176 },
];

export class BloodWasmEngine {
  constructor(instance) {
    this.e = instance.exports;
    if (this.e.__wasm_call_ctors) this.e.__wasm_call_ctors();

    // MatchState ping-pong + JSON snapshot buffers
    this.stateCap = 32768;
    this.jsonCap = 131072;
    this.stateA = this._alloc(this.stateCap);
    this.stateB = this._alloc(this.stateCap);
    this.jsonPtr = this._alloc(this.jsonCap);
    this.jlenPtr = this._alloc(8, 8);
    this.curPtr = this.stateA;
    this.nextPtr = this.stateB;
    this.curLen = 0;

    // Blood 3D RenderWorld ping-pong + per-frame binary draw stream buffers
    this.renderCap = 131072;
    this.frameCap = 262144;
    this.renderA = this._alloc(this.renderCap);
    this.renderB = this._alloc(this.renderCap);
    this.framePtr = this._alloc(this.frameCap);
    this.flenPtr = this._alloc(8, 8);
    this.onlineJsonPtr = this._alloc(this.jsonCap);

    const rlen = this.e.bb_render_new(this.renderA, this.renderCap);
    if (rlen <= 0) throw new Error(`bb_render_new failed with code ${rlen}`);
    this.curRenderPtr = this.renderA;
    this.nextRenderPtr = this.renderB;
    this.curRenderLen = rlen;

    this.decoder = new TextDecoder();
    this.encoder = new TextEncoder();
  }

  _alloc(size, align = 16) {
    const ptr = this.e.blood_alloc(size, align) >>> 0;
    if (!ptr) throw new Error(`Failed to allocate ${size} bytes in WASM linear memory`);
    return ptr;
  }

  static async load(url = './beatblood.wasm') {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Failed to fetch ${url}: ${resp.status}`);
    const bytes = await resp.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new BloodWasmEngine(instance);
  }

  _readJson() {
    const dv = new DataView(this.e.memory.buffer);
    const jlen = dv.getUint32(this.jlenPtr, true);
    const slice = new Uint8Array(this.e.memory.buffer, this.jsonPtr, jlen);
    return JSON.parse(this.decoder.decode(slice));
  }

  _swapRender(newLen) {
    const tmp = this.curRenderPtr;
    this.curRenderPtr = this.nextRenderPtr;
    this.nextRenderPtr = tmp;
    this.curRenderLen = newLen;
  }

  // --- Core Game Simulation ---

  newMatch(mode, p1Char, p2Char, trackId, cpuDiff, seed = (Date.now() & 0x7fffffff) >>> 0) {
    const slen = this.e.bb_new_match(
      mode >>> 0,
      p1Char >>> 0,
      p2Char >>> 0,
      trackId >>> 0,
      cpuDiff >>> 0,
      seed >>> 0,
      this.stateA,
      this.stateCap,
      this.jsonPtr,
      this.jsonCap,
      this.jlenPtr,
    );
    if (slen <= 0) throw new Error(`bb_new_match failed with code ${slen}`);
    this.curPtr = this.stateA;
    this.nextPtr = this.stateB;
    this.curLen = slen;
    this.pushPackedEvents();
    return this._readJson();
  }

  applyAction(actor, actionCode) {
    if (this.curLen <= 0) return null;
    const slen = this.e.bb_apply_action(
      this.curPtr,
      this.curLen,
      actor >>> 0,
      actionCode >>> 0,
      this.nextPtr,
      this.stateCap,
      this.jsonPtr,
      this.jsonCap,
      this.jlenPtr,
    );
    if (slen <= 0) throw new Error(`bb_apply_action failed with code ${slen}`);
    const tmp = this.curPtr;
    this.curPtr = this.nextPtr;
    this.nextPtr = tmp;
    this.curLen = slen;
    this.pushPackedEvents();
    return this._readJson();
  }

  tick(dtMs) {
    if (this.curLen <= 0) return null;
    const slen = this.e.bb_tick(
      this.curPtr,
      this.curLen,
      dtMs,
      this.nextPtr,
      this.stateCap,
      this.jsonPtr,
      this.jsonCap,
      this.jlenPtr,
    );
    if (slen <= 0) throw new Error(`bb_tick failed with code ${slen}`);
    const tmp = this.curPtr;
    this.curPtr = this.nextPtr;
    this.nextPtr = tmp;
    this.curLen = slen;
    this.pushPackedEvents();
    return this._readJson();
  }

  // --- Pure Blood 3D Graphics Engine ---

  buildStaticScene() {
    let cap = 2 * 1024 * 1024;
    let ptr = this._alloc(cap);
    let len = this.e.bb_build_static_scene(ptr, cap);
    if (len < 0) {
      cap = -len + 1024;
      ptr = this._alloc(cap);
      len = this.e.bb_build_static_scene(ptr, cap);
    }
    if (len <= 0) throw new Error(`bb_build_static_scene failed with code ${len}`);
    return new Uint8Array(this.e.memory.buffer, ptr, len).slice();
  }

  loadFighterGlb(charId, arrayBuffer) {
    const glbBytes = new Uint8Array(arrayBuffer);
    const inPtr = this._alloc(glbBytes.byteLength);
    new Uint8Array(this.e.memory.buffer, inPtr, glbBytes.byteLength).set(glbBytes);

    let outCap = 6 * 1024 * 1024;
    let outPtr = this._alloc(outCap);
    let rlen = this.e.bb_render_load_glb(
      this.curRenderPtr,
      this.curRenderLen,
      charId >>> 0,
      inPtr,
      glbBytes.byteLength,
      this.nextRenderPtr,
      this.renderCap,
      outPtr,
      outCap,
      this.flenPtr,
    );
    if (rlen === -2) {
      const needed = new DataView(this.e.memory.buffer).getUint32(this.flenPtr, true);
      outCap = needed + 1024;
      outPtr = this._alloc(outCap);
      rlen = this.e.bb_render_load_glb(
        this.curRenderPtr,
        this.curRenderLen,
        charId >>> 0,
        inPtr,
        glbBytes.byteLength,
        this.nextRenderPtr,
        this.renderCap,
        outPtr,
        outCap,
        this.flenPtr,
      );
    }
    if (rlen <= 0) throw new Error(`bb_render_load_glb(${charId}) failed with code ${rlen}`);
    this._swapRender(rlen);
    const meshLen = new DataView(this.e.memory.buffer).getUint32(this.flenPtr, true);
    return new Uint8Array(this.e.memory.buffer, outPtr, meshLen).slice();
  }

  setPerspective(slot) {
    const rlen = this.e.bb_render_set_perspective(
      this.curRenderPtr,
      this.curRenderLen,
      slot >>> 0,
      this.nextRenderPtr,
      this.renderCap,
    );
    if (rlen <= 0) throw new Error(`bb_render_set_perspective failed with code ${rlen}`);
    this._swapRender(rlen);
  }

  pushPackedEvents() {
    if (this.curLen <= 0) return;
    const rlen = this.e.bb_render_events_packed(
      this.curRenderPtr,
      this.curRenderLen,
      this.curPtr,
      this.curLen,
      this.nextRenderPtr,
      this.renderCap,
    );
    if (rlen <= 0) throw new Error(`bb_render_events_packed failed with code ${rlen}`);
    this._swapRender(rlen);
  }

  pushOnlineEvents(stateObj, evSkip = 0) {
    const bytes = this.encoder.encode(JSON.stringify(stateObj));
    if (bytes.byteLength > this.jsonCap) return;
    new Uint8Array(this.e.memory.buffer, this.onlineJsonPtr, bytes.byteLength).set(bytes);
    const rlen = this.e.bb_render_events_json(
      this.curRenderPtr,
      this.curRenderLen,
      this.onlineJsonPtr,
      bytes.byteLength,
      evSkip >>> 0,
      this.nextRenderPtr,
      this.renderCap,
    );
    if (rlen <= 0) throw new Error(`bb_render_events_json failed with code ${rlen}`);
    this._swapRender(rlen);
  }

  renderArenaPacked(dtSec, aspect) {
    const rlen = this.e.bb_render_arena(
      this.curRenderPtr,
      this.curRenderLen,
      this.curPtr,
      this.curLen,
      dtSec,
      aspect,
      this.nextRenderPtr,
      this.renderCap,
      this.framePtr,
      this.frameCap,
      this.flenPtr,
    );
    if (rlen <= 0) throw new Error(`bb_render_arena failed with code ${rlen}`);
    this._swapRender(rlen);
    const flen = new DataView(this.e.memory.buffer).getUint32(this.flenPtr, true);
    return new Float32Array(this.e.memory.buffer, this.framePtr, flen >>> 2);
  }

  renderArenaOnline(stateObj, dtSec, aspect) {
    const bytes = this.encoder.encode(JSON.stringify(stateObj));
    if (bytes.byteLength > this.jsonCap) throw new Error('Online state JSON exceeds buffer');
    new Uint8Array(this.e.memory.buffer, this.onlineJsonPtr, bytes.byteLength).set(bytes);
    const rlen = this.e.bb_render_arena_json(
      this.curRenderPtr,
      this.curRenderLen,
      this.onlineJsonPtr,
      bytes.byteLength,
      dtSec,
      aspect,
      this.nextRenderPtr,
      this.renderCap,
      this.framePtr,
      this.frameCap,
      this.flenPtr,
    );
    if (rlen <= 0) throw new Error(`bb_render_arena_json failed with code ${rlen}`);
    this._swapRender(rlen);
    const flen = new DataView(this.e.memory.buffer).getUint32(this.flenPtr, true);
    return new Float32Array(this.e.memory.buffer, this.framePtr, flen >>> 2);
  }

  renderFaceOff(p1Char, p2Char, dtSec, timeSec, width, height, online, outcome = 0) {
    const rlen = this.e.bb_render_faceoff(
      this.curRenderPtr,
      this.curRenderLen,
      p1Char >>> 0,
      p2Char >>> 0,
      dtSec,
      timeSec,
      width,
      height,
      online ? 1 : 0,
      outcome,
      this.nextRenderPtr,
      this.renderCap,
      this.framePtr,
      this.frameCap,
      this.flenPtr,
    );
    if (rlen <= 0) throw new Error(`bb_render_faceoff failed with code ${rlen}`);
    this._swapRender(rlen);
    const flen = new DataView(this.e.memory.buffer).getUint32(this.flenPtr, true);
    return new Float32Array(this.e.memory.buffer, this.framePtr, flen >>> 2);
  }
}
