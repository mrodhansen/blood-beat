// Thin zero-dependency WebAssembly bridge to the compiled Blood engine (beatblood.wasm).

export const ACTION = {
  MOVE_LEFT: 1,
  MOVE_RIGHT: 2,
  MOVE_UP: 3,
  MOVE_DOWN: 4,
  SHOOT: 5,
  BUILD_BARRIER: 6,
  ACTIVATE_ABILITY: 7,
  CYCLE_ABILITY: 8,
  CANCEL_ABILITY: 9,
  FNF_LEFT: 10,
  FNF_DOWN: 11,
  FNF_UP: 12,
  FNF_RIGHT: 13,
  SELECT_ABILITY_0: 14,
  SELECT_ABILITY_1: 15,
  SELECT_ABILITY_2: 16,
};

export const CHARACTERS = [
  {
    id: 0,
    code: 'vex',
    name: 'VEX',
    role: 'Neon Synth-Sniper',
    color: '#00f0ff',
    accent: '#ff2a9d',
    abilities: [
      { slot: 0, cost: 30, notes: 4, name: 'Triple Volley', desc: '3-lane beat spread (5-lane on Encore)' },
      { slot: 1, cost: 60, notes: 6, name: 'Railgun Drop', desc: 'Piercing laser beam punches through barriers' },
      { slot: 2, cost: 100, notes: 8, name: 'Overclock Barrage', desc: '5-shot homing salvo on every half-beat' },
    ],
  },
  {
    id: 1,
    code: 'bastion',
    name: 'BASTION',
    role: 'Heavy Bass Architect',
    color: '#ffb703',
    accent: '#ff3b30',
    abilities: [
      { slot: 0, cost: 30, notes: 4, name: 'Aegis Line', desc: '3-wide fortified golden barrier wall' },
      { slot: 1, cost: 60, notes: 6, name: 'Seismic Bass', desc: '3-lane wave shatters barriers & knocks back' },
      { slot: 2, cost: 100, notes: 8, name: 'Fortress Reflect', desc: 'Bounces bullets back at 1.8x dmg + heals 25 HP' },
    ],
  },
  {
    id: 2,
    code: 'lyra',
    name: 'LYRA',
    role: 'Phantom Tempo Weaver',
    color: '#b54cff',
    accent: '#00f5a0',
    abilities: [
      { slot: 0, cost: 30, notes: 4, name: 'Phase Blink', desc: 'Blink to mirror lane, leave decoy & fire ghost shot' },
      { slot: 1, cost: 60, notes: 6, name: 'Tempo Disrupt', desc: 'Drops 4 beat-mines on opponent tiles' },
      { slot: 2, cost: 100, notes: 8, name: 'Symphony Nova', desc: 'Checkerboard beat-storm with HP lifesteal' },
    ],
  },
];

export const TRACKS = [
  { id: 0, name: 'NEON PULSE', bpm: 116, keyName: 'D Minor', vibe: 'Electro-Funk Groove' },
  { id: 1, name: 'BLOOD DRIVE', bpm: 128, keyName: 'F# Minor', vibe: 'Cyber Synthwave' },
  { id: 2, name: 'HYPER OVERDRIVE', bpm: 138, keyName: 'C Minor', vibe: 'Arcade Breakbeat' },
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
