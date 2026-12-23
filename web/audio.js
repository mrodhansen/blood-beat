// Studio ACE Music banger player + Gemini TTS arcade announcer + punchy FNF arrow SFX engine!

const TRACK_META = [
  { id: 0, url: './assets/music/track0.m4a', bpm: 120, rootMidi: 53, scale: [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19] }, // F Major
  { id: 1, url: './assets/music/track1.m4a', bpm: 130, rootMidi: 54, scale: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19] }, // F# Minor
  { id: 2, url: './assets/music/track2.m4a', bpm: 176, rootMidi: 48, scale: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19] }, // C Minor
];

const VOICE_KEYS = [
  'ready', 'set', 'start',
  'round1', 'round2', 'final_round',
  'encore', 'combo_break', 'on_fire', 'unstoppable',
  'knockout', 'victory', 'defeat', 'fizzle',
];

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class BeatAudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.voiceGain = null;
    this.analyser = null;
    this.freqData = null;
    this.noiseBuf = null;
    this.muted = false;
    this.trackId = 1;
    this.trackBuffers = new Map();
    this.voiceBuffers = new Map();
    this.currentSource = null;
    this.musicPlaying = false;
    this.musicStartCtxTime = 0;
    this.musicOffsetAtStart = 0;
    this.fnfDuckActive = false;
    this.preloadStarted = false;
  }

  ensureStarted() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.82;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -9;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.003;
      comp.release.value = 0.1;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.72;
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.92;
      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.05;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

      this.musicGain.connect(this.analyser);
      this.analyser.connect(comp);
      this.sfxGain.connect(comp);
      this.voiceGain.connect(comp);
      comp.connect(this.master);
      this.master.connect(this.ctx.destination);

      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    if (!this.preloadStarted) {
      this.preloadStarted = true;
      this._preloadAll();
    }
  }

  async _preloadAll() {
    for (const key of VOICE_KEYS) {
      fetch(`./assets/voice/${key}.wav`)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
        .then((decoded) => {
          if (decoded) this.voiceBuffers.set(key, decoded);
        })
        .catch(() => {});
    }
    for (const tr of TRACK_META) {
      this._loadTrack(tr.id);
    }
  }

  async _loadTrack(trackId) {
    if (this.trackBuffers.has(trackId)) return this.trackBuffers.get(trackId);
    const meta = TRACK_META[trackId] || TRACK_META[0];
    try {
      const resp = await fetch(meta.url);
      if (!resp.ok) return null;
      const ab = await resp.arrayBuffer();
      if (!this.ctx) return null;
      const decoded = await this.ctx.decodeAudioData(ab);
      this.trackBuffers.set(trackId, decoded);
      if (this.musicPlaying && this.trackId === trackId && !this.currentSource) {
        this._startBufferSource(decoded, this.musicOffsetAtStart);
      }
      return decoded;
    } catch (_) {
      return null;
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.82, this.ctx.currentTime, 0.02);
    }
  }

  stopMusic() {
    this.musicPlaying = false;
    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch (_) {}
      this.currentSource.disconnect();
      this.currentSource = null;
    }
  }

  startTrack(trackId, initialSongMs = 0) {
    this.ensureStarted();
    this.stopMusic();
    this.trackId = trackId % TRACK_META.length;
    this.musicPlaying = true;
    this.musicOffsetAtStart = Math.max(0, initialSongMs * 0.001);
    const cached = this.trackBuffers.get(this.trackId);
    if (cached) {
      this._startBufferSource(cached, this.musicOffsetAtStart);
    } else {
      this._loadTrack(this.trackId);
    }
  }

  _startBufferSource(buffer, offsetSec) {
    if (!this.ctx || !buffer) return;
    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch (_) {}
      this.currentSource.disconnect();
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(this.musicGain);
    const wrapped = offsetSec % buffer.duration;
    this.musicStartCtxTime = this.ctx.currentTime - wrapped;
    src.start(0, wrapped);
    this.currentSource = src;
  }

  // Keep studio MP3 playback gently ducked during FNF solos so arrows + vocals punch through!
  syncMusic(songTimeMs, anyFnfActive) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (this.fnfDuckActive !== anyFnfActive) {
      this.fnfDuckActive = anyFnfActive;
      this.musicGain.gain.setTargetAtTime(anyFnfActive ? 0.5 : 0.74, this.ctx.currentTime, 0.05);
    }
    // Keep playback aligned if online sync jumped >180ms
    const buf = this.trackBuffers.get(this.trackId);
    if (this.musicPlaying && buf && this.currentSource) {
      const expected = (songTimeMs * 0.001) % buf.duration;
      const actual = ((this.ctx.currentTime - this.musicStartCtxTime) % buf.duration + buf.duration) % buf.duration;
      const drift = Math.min(Math.abs(expected - actual), buf.duration - Math.abs(expected - actual));
      if (drift > 0.22) {
        this._startBufferSource(buf, expected);
      }
    }
  }

  getSpectrumBands(count = 12) {
    if (!this.analyser || !this.freqData) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.freqData[Math.min(this.freqData.length - 1, i + 1)] / 255;
    }
    return out;
  }

  playVoice(key) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const buf = this.voiceBuffers.get(key);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Brief music duck while the hype announcer speaks!
    const t = this.ctx.currentTime;
    this.musicGain.gain.cancelScheduledValues(t);
    this.musicGain.gain.setTargetAtTime(0.42, t, 0.02);
    this.musicGain.gain.setTargetAtTime(this.fnfDuckActive ? 0.5 : 0.74, t + Math.min(1.1, buf.duration), 0.08);
    src.connect(this.voiceGain);
    src.start(t);
  }

  // Loud, juicy, musical FNF arrow hit SFX: percussion snap + harmonized character vocal synth + sparkle!
  playFnfArrowSfx(characterCode, lane, scaleDegree, gradeNum, combo = 1) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const meta = TRACK_META[this.trackId] || TRACK_META[0];
    const idx = Math.max(0, Math.min(meta.scale.length - 1, scaleDegree));
    const octaveBoost = characterCode === 'bastion' ? 0 : characterCode === 'lyra' ? 24 : 12;
    const freq = midiToHz(meta.rootMidi + octaveBoost + meta.scale[idx]);
    const t = this.ctx.currentTime;
    const dur = 0.24;

    // 1. Crisp arcade rhythm snap/click transient (distinct pitch per lane!)
    const snapOsc = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    snapOsc.type = 'triangle';
    const lanePitch = [520, 660, 820, 980][lane % 4];
    snapOsc.frequency.setValueAtTime(lanePitch * 1.4, t);
    snapOsc.frequency.exponentialRampToValueAtTime(lanePitch * 0.55, t + 0.05);
    snapGain.gain.setValueAtTime(0.42, t);
    snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    snapOsc.connect(snapGain);
    snapGain.connect(this.sfxGain);
    snapOsc.start(t);
    snapOsc.stop(t + 0.065);

    // 2. Character-voiced FNF harmonized synth lead
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (characterCode === 'vex') {
      osc1.type = 'square';
      osc2.type = 'sawtooth';
      osc2.detune.value = 12;
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(1700, t);
      formant.frequency.exponentialRampToValueAtTime(2600, t + 0.09);
      formant.Q.value = 2.0;
    } else if (characterCode === 'bastion') {
      osc1.type = 'sawtooth';
      osc2.type = 'square';
      osc2.detune.value = -15;
      formant.type = 'lowpass';
      formant.frequency.setValueAtTime(1500, t);
      formant.frequency.exponentialRampToValueAtTime(520, t + dur);
      formant.Q.value = 4.2;
    } else {
      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc2.detune.value = 9;
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(2200, t);
      formant.frequency.exponentialRampToValueAtTime(1500, t + dur);
      formant.Q.value = 2.6;
    }

    osc1.frequency.setValueAtTime(freq * 0.94, t);
    osc1.frequency.exponentialRampToValueAtTime(freq, t + 0.025);
    osc2.frequency.setValueAtTime(freq * 1.003, t);

    const vol = gradeNum >= 3 ? 0.62 : gradeNum >= 2 ? 0.5 : 0.4;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc1.connect(formant);
    osc2.connect(formant);
    formant.connect(g);
    g.connect(this.sfxGain);
    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.02);
    osc2.stop(t + dur + 0.02);

    // 3. Perfect hit high-combo harmonic bell ping
    if (gradeNum >= 3) {
      const ping = this.ctx.createOscillator();
      const pg = this.ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(freq * 2 * (1 + Math.min(combo, 12) * 0.01), t);
      pg.gain.setValueAtTime(0.18, t);
      pg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      ping.connect(pg);
      pg.connect(this.sfxGain);
      ping.start(t);
      ping.stop(t + 0.15);
    }
  }

  playEvent(ev, players, localSlot = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const actor = players?.[ev.actor];
    const actorChar = actor?.character || 'vex';

    switch (ev.kind) {
      case 'countdown': {
        if (ev.value === 3) this.playVoice('ready');
        else if (ev.value === 2) this.playVoice('set');
        else if (ev.value === 1) this.playVoice('start');
        break;
      }
      case 'combo_milestone': {
        if (ev.actor === localSlot) {
          if (ev.value === 5) this.playVoice('on_fire');
          else if (ev.value === 10 || ev.value === 15 || ev.value === 20) this.playVoice('unstoppable');
        }
        break;
      }
      case 'combo_break': {
        if (ev.actor === localSlot && ev.value >= 5) {
          this.playVoice('combo_break');
        }
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, t);
        osc.frequency.exponentialRampToValueAtTime(65, t + 0.22);
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.25);
        break;
      }
      case 'shot': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = ev.value >= 30 ? 'sawtooth' : 'triangle';
        const base = Math.min(1100, 480 + ev.value * 9);
        osc.frequency.setValueAtTime(base, t);
        osc.frequency.exponentialRampToValueAtTime(135, t + 0.12);
        g.gain.setValueAtTime(0.36, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.14);
        break;
      }
      case 'bullet_clash': {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2800, t);
        bp.frequency.exponentialRampToValueAtTime(620, t + 0.15);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.5, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.sfxGain);
        src.start(t);
        src.stop(t + 0.18);
        break;
      }
      case 'barrier_built': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, t);
        osc.frequency.exponentialRampToValueAtTime(560, t + 0.12);
        g.gain.setValueAtTime(0.38, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.16);
        break;
      }
      case 'barrier_broken':
      case 'hazard_boom': {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, t);
        lp.frequency.exponentialRampToValueAtTime(130, t + 0.28);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.58, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        src.connect(lp);
        lp.connect(g);
        g.connect(this.sfxGain);
        src.start(t);
        src.stop(t + 0.32);
        break;
      }
      case 'player_hit': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(185, t);
        osc.frequency.exponentialRampToValueAtTime(52, t + 0.19);
        g.gain.setValueAtTime(0.52, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.22);
        break;
      }
      case 'reflect': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, t);
        osc.frequency.exponentialRampToValueAtTime(1360, t + 0.14);
        g.gain.setValueAtTime(0.45, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.17);
        break;
      }
      case 'fnf_start': {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t + idx * 0.035);
          g.gain.setValueAtTime(0.26, t + idx * 0.035);
          g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.035 + 0.14);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(t + idx * 0.035);
          osc.stop(t + idx * 0.035 + 0.16);
        });
        break;
      }
      case 'fnf_hit': {
        this.playFnfArrowSfx(actorChar, ev.x, ev.value, ev.extra, actor?.combo || 1);
        break;
      }
      case 'fnf_miss': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(160, t);
        osc.frequency.linearRampToValueAtTime(78, t + 0.17);
        g.gain.setValueAtTime(0.35, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.2);
        break;
      }
      case 'ability_fizzle': {
        if (ev.actor === localSlot) this.playVoice('fizzle');
        break;
      }
      case 'ability_fire': {
        if (ev.extra === 1) this.playVoice('encore');
        const notes = ev.extra === 1 ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
        notes.forEach((f) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f, t);
          const flt = this.ctx.createBiquadFilter();
          flt.type = 'lowpass';
          flt.frequency.setValueAtTime(3400, t);
          flt.frequency.exponentialRampToValueAtTime(420, t + 0.35);
          g.gain.setValueAtTime(0.22, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
          osc.connect(flt);
          flt.connect(g);
          g.connect(this.sfxGain);
          osc.start(t);
          osc.stop(t + 0.4);
        });
        break;
      }
      case 'off_beat':
      case 'cooldown': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(ev.kind === 'cooldown' ? 180 : 105, t);
        g.gain.setValueAtTime(0.16, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.06);
        break;
      }
      case 'round_win': {
        this.playVoice('knockout');
        break;
      }
      case 'match_win': {
        this.playVoice(ev.actor === localSlot ? 'victory' : 'defeat');
        break;
      }
    }
  }
}
