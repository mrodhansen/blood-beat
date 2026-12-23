// Thin zero-dependency WebAssembly bridge to the compiled Blood engine (beatblood.wasm).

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
    this.stateCap = 32768;
    this.jsonCap = 131072;
    this.stateA = this.e.blood_alloc(this.stateCap, 16) >>> 0;
    this.stateB = this.e.blood_alloc(this.stateCap, 16) >>> 0;
    this.jsonPtr = this.e.blood_alloc(this.jsonCap, 16) >>> 0;
    this.jlenPtr = this.e.blood_alloc(8, 8) >>> 0;
    if (!this.stateA || !this.stateB || !this.jsonPtr || !this.jlenPtr) {
      throw new Error('Failed to allocate WASM linear memory buffers');
    }
    this.curPtr = this.stateA;
    this.nextPtr = this.stateB;
    this.curLen = 0;
    this.decoder = new TextDecoder();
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
    return this._readJson();
  }
}
