// Live Web Audio rhythm engine: 3 distinct tracks + harmonized FNF synth-vocals + tactical SFX.

const TRACK_CONFIGS = [
  {
    // Track 0: NEON PULSE — 116 BPM D Minor Electro-Funk
    bpm: 116,
    rootMidi: 50, // D3
    scale: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19],
    bassPattern: [0, -1, 0, 7, -1, 5, 3, 5, 0, -1, 0, 10, 7, -1, 5, 3],
    chordBars: [
      [0, 3, 7, 10],   // Dm7
      [5, 8, 12, 15],  // Gm7
      [8, 12, 15, 19], // Bbmaj7
      [7, 10, 14, 17], // Am7
    ],
    kickSteps: [1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0],
    snareSteps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
    hatSteps: [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1],
  },
  {
    // Track 1: BLOOD DRIVE — 128 BPM F# Minor Cyber Synthwave
    bpm: 128,
    rootMidi: 54, // F#3
    scale: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19],
    bassPattern: [0, 0, 12, 0, 3, 3, 15, 3, 8, 8, 20, 8, 7, 7, 19, 10],
    chordBars: [
      [0, 3, 7, 12],
      [8, 12, 15, 19],
      [3, 7, 10, 15],
      [7, 10, 14, 19],
    ],
    kickSteps: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snareSteps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hatSteps: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1],
  },
  {
    // Track 2: HYPER OVERDRIVE — 138 BPM C Minor Arcade Breakbeat
    bpm: 138,
    rootMidi: 48, // C3
    scale: [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19],
    bassPattern: [0, -1, 12, 0, -1, 7, 10, -1, 8, -1, 8, 7, 5, -1, 3, 2],
    chordBars: [
      [0, 3, 7, 10],
      [8, 12, 15, 19],
      [5, 8, 12, 15],
      [7, 11, 14, 19],
    ],
    kickSteps: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
    snareSteps: [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    hatSteps: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  },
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
    this.noiseBuf = null;
    this.muted = false;
    this.trackId = 0;
    this.lastStepScheduled = -1;
    this.fnfDuckActive = false;
  }

  ensureStarted() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.72;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.56;
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.82;

      this.musicGain.connect(comp);
      this.sfxGain.connect(comp);
      comp.connect(this.master);
      this.master.connect(this.ctx.destination);

      // Build reusable white noise buffer for hats/snares/explosions
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.72, this.ctx.currentTime, 0.02);
    }
  }

  resetTrack(trackId) {
    this.trackId = trackId % TRACK_CONFIGS.length;
    this.lastStepScheduled = -1;
  }

  // Called each animation frame with Blood's authoritative songTimeMs so music stays 100% locked to the beat grid!
  syncMusic(songTimeMs, anyFnfActive) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const cfg = TRACK_CONFIGS[this.trackId] || TRACK_CONFIGS[0];
    const stepMs = 60000 / cfg.bpm / 4; // 16th-note resolution
    const curStep = Math.floor(songTimeMs / stepMs);

    // Subtle music filter/duck when someone launches an FNF solo so their harmonized vocals shine!
    if (this.fnfDuckActive !== anyFnfActive) {
      this.fnfDuckActive = anyFnfActive;
      this.musicGain.gain.setTargetAtTime(anyFnfActive ? 0.44 : 0.58, this.ctx.currentTime, 0.05);
    }

    if (curStep < this.lastStepScheduled - 8) {
      this.lastStepScheduled = curStep - 1;
    }
    if (curStep <= this.lastStepScheduled) return;

    // Catch up max 2 steps to avoid bursts after tab switch
    const startStep = Math.max(this.lastStepScheduled + 1, curStep - 1);
    const now = this.ctx.currentTime;
    for (let s = startStep; s <= curStep; s++) {
      this._playMusicStep(cfg, s, now + 0.005);
    }
    this.lastStepScheduled = curStep;
  }

  _playMusicStep(cfg, globalStep, t) {
    const stepInBar = ((globalStep % 16) + 16) % 16;
    const barIdx = Math.floor(globalStep / 16) % cfg.chordBars.length;
    const beatDur = 60 / cfg.bpm;

    if (cfg.kickSteps[stepInBar]) this._kick(t, stepInBar % 4 === 0 ? 1.0 : 0.75);
    if (cfg.snareSteps[stepInBar]) this._snare(t, 0.62);
    if (cfg.hatSteps[stepInBar]) this._hat(t, stepInBar % 2 === 0 ? 0.22 : 0.14);

    // Subtle crisp metronome tick on every quarter beat so players feel the exact grid pulse
    if (stepInBar % 4 === 0) {
      this._beatPulseClick(t, stepInBar === 0);
    }

    // Bass synth
    const bassNote = cfg.bassPattern[stepInBar];
    if (bassNote >= 0) {
      const freq = midiToHz(cfg.rootMidi - 12 + bassNote);
      this._bass(t, freq, beatDur * 0.42);
    }

    // Chord stab on beat 0 and beat 2.5
    if (stepInBar === 0 || stepInBar === 10) {
      const chord = cfg.chordBars[barIdx];
      this._chordStab(t, chord.map((iv) => midiToHz(cfg.rootMidi + 12 + iv)), stepInBar === 0 ? beatDur * 1.4 : beatDur * 0.55);
    }

    // Light melodic synth arp when nobody is doing an FNF solo
    if (!this.fnfDuckActive && stepInBar % 2 === 0) {
      const chord = cfg.chordBars[barIdx];
      const arpNote = chord[(stepInBar / 2) % chord.length];
      this._arp(t, midiToHz(cfg.rootMidi + 24 + arpNote), beatDur * 0.25);
    }
  }

  _kick(t, vel) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.11);
    g.gain.setValueAtTime(0.95 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  _snare(t, vel) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1800;
    hp.Q.value = 0.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.55 * vel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicGain);
    src.start(t);
    src.stop(t + 0.15);

    const tone = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(210, t);
    tone.frequency.exponentialRampToValueAtTime(110, t + 0.06);
    tg.gain.setValueAtTime(0.35 * vel, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    tone.connect(tg);
    tg.connect(this.musicGain);
    tone.start(t);
    tone.stop(t + 0.09);
  }

  _hat(t, vel) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vel, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicGain);
    src.start(t);
    src.stop(t + 0.05);
  }

  _beatPulseClick(t, isDownbeat) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 980 : 660, t);
    g.gain.setValueAtTime(isDownbeat ? 0.12 : 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.025);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.03);
  }

  _bass(t, freq, dur) {
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(920, t);
    flt.frequency.exponentialRampToValueAtTime(210, t + dur);
    flt.Q.value = 3.2;
    g.gain.setValueAtTime(0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(flt);
    flt.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _chordStab(t, freqs, dur) {
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(2400, t);
    flt.frequency.exponentialRampToValueAtTime(520, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    flt.connect(g);
    g.connect(this.musicGain);
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.connect(flt);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  _arp(t, freq, dur) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t);
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 1800;
    g.gain.setValueAtTime(0.065, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(flt);
    flt.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  // FNF Harmonized Character Vocal Synth — locked to the playing track's musical key!
  playFnfVocal(characterCode, scaleDegree, gradeNum) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const cfg = TRACK_CONFIGS[this.trackId] || TRACK_CONFIGS[0];
    const idx = Math.max(0, Math.min(cfg.scale.length - 1, scaleDegree));
    const octaveBoost = characterCode === 'bastion' ? 0 : characterCode === 'lyra' ? 24 : 12;
    const midi = cfg.rootMidi + octaveBoost + cfg.scale[idx];
    const freq = midiToHz(midi);
    const t = this.ctx.currentTime;
    const dur = 0.22;

    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const formant = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    if (characterCode === 'vex') {
      osc.type = 'square';
      osc2.type = 'sawtooth';
      osc2.detune.value = 11;
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(1600, t);
      formant.frequency.exponentialRampToValueAtTime(2400, t + 0.07);
      formant.Q.value = 2.4;
    } else if (characterCode === 'bastion') {
      osc.type = 'sawtooth';
      osc2.type = 'square';
      osc2.detune.value = -14;
      formant.type = 'lowpass';
      formant.frequency.setValueAtTime(1250, t);
      formant.frequency.exponentialRampToValueAtTime(480, t + dur);
      formant.Q.value = 4.5;
    } else {
      // Lyra shimmering vocal formant
      osc.type = 'triangle';
      osc2.type = 'sine';
      osc2.detune.value = 8;
      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(2100, t);
      formant.frequency.exponentialRampToValueAtTime(1400, t + dur);
      formant.Q.value = 3.0;
    }

    osc.frequency.setValueAtTime(freq * 0.96, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.025);
    osc2.frequency.setValueAtTime(freq * 1.002, t);

    const vol = gradeNum >= 3 ? 0.52 : gradeNum >= 2 ? 0.42 : 0.34;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(formant);
    osc2.connect(formant);
    formant.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc2.start(t);
    osc.stop(t + dur + 0.02);
    osc2.stop(t + dur + 0.02);
  }

  playEvent(ev, players) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    const actorChar = players?.[ev.actor]?.character || 'vex';

    switch (ev.kind) {
      case 'shot': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = ev.value >= 28 ? 'sawtooth' : 'triangle';
        const base = ev.value >= 28 ? 720 : ev.value >= 18 ? 560 : 420;
        osc.frequency.setValueAtTime(base, t);
        osc.frequency.exponentialRampToValueAtTime(140, t + 0.11);
        g.gain.setValueAtTime(0.32, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.13);
        break;
      }
      case 'bullet_clash': {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2600, t);
        bp.frequency.exponentialRampToValueAtTime(600, t + 0.14);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.45, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.sfxGain);
        src.start(t);
        src.stop(t + 0.17);
        break;
      }
      case 'barrier_built': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, t);
        osc.frequency.exponentialRampToValueAtTime(520, t + 0.12);
        g.gain.setValueAtTime(0.34, t);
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
        lp.frequency.exponentialRampToValueAtTime(140, t + 0.26);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.55, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        src.connect(lp);
        lp.connect(g);
        g.connect(this.sfxGain);
        src.start(t);
        src.stop(t + 0.3);
        break;
      }
      case 'player_hit': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(180, t);
        osc.frequency.exponentialRampToValueAtTime(55, t + 0.18);
        g.gain.setValueAtTime(0.48, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.21);
        break;
      }
      case 'reflect': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(480, t);
        osc.frequency.exponentialRampToValueAtTime(1240, t + 0.14);
        g.gain.setValueAtTime(0.4, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.17);
        break;
      }
      case 'fnf_start': {
        // Rising chime signaling FNF solo lane open
        [523.25, 659.25, 783.99].forEach((f, idx) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t + idx * 0.04);
          g.gain.setValueAtTime(0.22, t + idx * 0.04);
          g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.04 + 0.14);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(t + idx * 0.04);
          osc.stop(t + idx * 0.04 + 0.16);
        });
        break;
      }
      case 'fnf_hit': {
        this.playFnfVocal(actorChar, ev.value, ev.extra);
        break;
      }
      case 'fnf_miss':
      case 'ability_fizzle': {
        // Classic FNF detuned flat vocal miss / record scratch
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(155, t);
        osc.frequency.linearRampToValueAtTime(88, t + 0.16);
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.19);
        break;
      }
      case 'ability_fire': {
        // Big chord burst on ability launch!
        const notes = ev.extra === 1 ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
        notes.forEach((f) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f, t);
          const flt = this.ctx.createBiquadFilter();
          flt.type = 'lowpass';
          flt.frequency.setValueAtTime(3200, t);
          flt.frequency.exponentialRampToValueAtTime(400, t + 0.35);
          g.gain.setValueAtTime(0.18, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
          osc.connect(flt);
          flt.connect(g);
          g.connect(this.sfxGain);
          osc.start(t);
          osc.stop(t + 0.4);
        });
        break;
      }
      case 'off_beat': {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(110, t);
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.07);
        break;
      }
      case 'round_win':
      case 'match_win': {
        [392, 523.25, 659.25, 783.99].forEach((f, idx) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t + idx * 0.08);
          g.gain.setValueAtTime(0.3, t + idx * 0.08);
          g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.08 + 0.32);
          osc.connect(g);
          g.connect(this.sfxGain);
          osc.start(t + idx * 0.08);
          osc.stop(t + idx * 0.08 + 0.35);
        });
        break;
      }
    }
  }
}
