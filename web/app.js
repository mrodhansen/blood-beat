// Minimal browser bridge for BLOOD BEAT.
// Game rules (`core`), 3D graphics engine (`render3d`), and ALL UI layout/rendering/input (`ui`)
// run inside compiled Blood WebAssembly (`beatblood.wasm`).
// JS only hosts WebGL2 shaders, Blood's `ui.web` canvas surface, Web Audio, and WebSocket I/O.

import { BloodWasmEngine, CHARACTERS } from './wasm_client.js';
import { BeatAudioEngine } from './audio.js';
import { BloodGLRenderer } from './gl_renderer.js';
import { BloodUiHost, UI_CMD } from './ui_host.js';

const $ = (id) => document.getElementById(id);

const audio = new BeatAudioEngine();
let wasm = null;
let glRenderer = null;
let uiHost = null;
let ws = null;
let latestOnlineState = null;
let lastFrameTime = performance.now();

async function loadFonts() {
  await Promise.all(
    [
      ['Barlow', 800, 'normal'],
      ['Barlow', 900, 'italic'],
      ['Anton', 400, 'normal'],
    ].map(async ([family, weight, style]) => {
      const src = `./assets/fonts/${family.toLowerCase()}-${weight}.woff2`;
      const face = new FontFace(family, `url(${src})`, { weight: String(weight), style });
      document.fonts.add(await face.load());
    }),
  );
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image ${src}`));
    img.src = src;
  });
}

async function loadUiImages() {
  const [logo, vex, bastion, lyra] = await Promise.all([
    loadImage('./assets/logo.svg'),
    loadImage('./assets/portraits/vex.png'),
    loadImage('./assets/portraits/bastion.png'),
    loadImage('./assets/portraits/lyra.png'),
  ]);
  return new Map([
    [1, logo],
    [2, vex],
    [3, bastion],
    [4, lyra],
  ]);
}

function resolveWsUrl() {
  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }
  return 'wss://bloodbeat.mrodhansen.com/ws';
}

function handleAudioAndSync(st, fromOnline, dtSec, evSkip = 0) {
  if (!st) return;
  const uiState = uiHost.getState();
  const localSlot = uiState.mode === 1 ? uiState.localSlot : 0;

  if (fromOnline) {
    uiHost.syncOnline(st, evSkip, dtSec);
  } else {
    uiHost.syncMatch(dtSec);
  }

  const anyFnf = !!(st.players[0]?.fnf?.active || st.players[1]?.fnf?.active);
  audio.syncMusic(st.songTimeMs, anyFnf);

  const events = evSkip > 0 ? st.events.slice(evSkip) : st.events;
  if (events.length > 0) {
    if (fromOnline) wasm.pushOnlineEvents(st, evSkip);
    for (const ev of events) {
      audio.playEvent(ev, st.players, localSlot);
    }
  }
}

function startVsCpuMatch() {
  const s = uiHost.getState();
  latestOnlineState = null;
  audio.startTrack(s.trackId, 0);
  wasm.setPerspective(0);
  uiHost.enterArena(0, s.trackId);
  const st = wasm.newMatch(0, s.p1Char, s.p2Char, s.trackId, s.cpuDiff);
  handleAudioAndSync(st, false, 0);
  lastFrameTime = performance.now();
}

function ensureOnlineSocket() {
  if (ws && ws.readyState === WebSocket.OPEN) return Promise.resolve(ws);
  uiHost.setOnlineStatus('CONNECTING...');
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(resolveWsUrl());
    ws = sock;
    sock.onopen = () => resolve(sock);
    sock.onerror = () => reject(new Error('SERVER OFFLINE'));
    sock.onclose = () => {
      if (ws !== sock) return;
      const s = uiHost.getState();
      if (s.mode === 1 && s.screen === 1) {
        uiHost.showBanner('DISCONNECTED', 4, 3.0);
        audio.stopMusic();
      }
      uiHost.setOnlineStatus('');
    };
    sock.onmessage = (evt) => {
      if (ws !== sock) return;
      const s = uiHost.getState();
      if (s.mode !== 1) return;
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === 'created') {
        uiHost.setOnlineStatus(`CODE ${msg.code}`);
      } else if (msg.type === 'matched') {
        const track = msg.track ?? s.trackId;
        latestOnlineState = null;
        audio.startTrack(track, 0);
        wasm.setPerspective(msg.you);
        uiHost.enterArena(msg.you, track);
        lastFrameTime = performance.now();
      } else if (msg.type === 'state') {
        const prev = latestOnlineState;
        const sameTick = prev && prev.songTimeMs === msg.state.songTimeMs;
        const evSkip = sameTick ? prev.events.length : 0;
        latestOnlineState = msg.state;
        handleAudioAndSync(msg.state, true, 0, evSkip);
      } else if (msg.type === 'peer_left') {
        uiHost.showBanner('OPPONENT LEFT', 4, 3.0);
      } else if (msg.type === 'error') {
        uiHost.setOnlineStatus(msg.message || 'ERROR');
      }
    };
  });
}

function handleBloodCommands(cmds) {
  for (const cmd of cmds) {
    if (cmd.kind === UI_CMD.START_CPU) {
      startVsCpuMatch();
    } else if (cmd.kind === UI_CMD.TRACK_SELECTED) {
      audio.ensureStarted();
    } else if (cmd.kind === UI_CMD.TOGGLE_MUTE) {
      audio.setMuted(cmd.arg0 !== 0);
    } else if (cmd.kind === UI_CMD.BACK_LOBBY) {
      audio.stopMusic();
      latestOnlineState = null;
      if (ws) {
        ws.close();
        ws = null;
      }
    } else if (cmd.kind === UI_CMD.REMATCH) {
      const s = uiHost.getState();
      if (s.mode === 1) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'rematch' }));
        }
      } else {
        startVsCpuMatch();
      }
    } else if (cmd.kind === UI_CMD.CREATE_ROOM) {
      audio.ensureStarted();
      ensureOnlineSocket()
        .then((sock) => sock.send(JSON.stringify({ type: 'create', char: cmd.arg0, track: cmd.arg1 })))
        .catch((err) => uiHost.setOnlineStatus(err.message));
    } else if (cmd.kind === UI_CMD.JOIN_ROOM) {
      audio.ensureStarted();
      const code = uiHost.getRoomCode().trim().toUpperCase();
      ensureOnlineSocket()
        .then((sock) => sock.send(JSON.stringify({ type: 'join', code, char: cmd.arg0 })))
        .catch((err) => uiHost.setOnlineStatus(err.message));
    } else if (cmd.kind === UI_CMD.GAME_ACTION) {
      audio.ensureStarted();
      const s = uiHost.getState();
      if (s.screen !== 1 || s.outcome !== 0) continue;
      if (s.mode === 1) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'action', code: cmd.arg1 }));
        }
      } else {
        const st = wasm.applyAction(cmd.arg0, cmd.arg1);
        handleAudioAndSync(st, false, 0);
      }
    }
  }
}

function loop(now) {
  const dtMs = Math.min(200, Math.max(0, now - lastFrameTime));
  const dtSec = dtMs * 0.001;
  lastFrameTime = now;

  let s = uiHost.getState();

  if (s.screen === 1 && s.outcome === 0 && s.mode === 0) {
    let left = dtMs;
    while (left > 0) {
      const stepMs = Math.min(50, left);
      const st = wasm.tick(stepMs);
      handleAudioAndSync(st, false, stepMs * 0.001);
      left -= stepMs;
    }
    s = uiHost.getState();
  } else if (s.screen === 1 && s.mode === 1) {
    uiHost.tickTimers(dtSec);
  }

  // Render 3D scene via Blood `render3d` -> thin WebGL2 host
  if (s.screen === 2) {
    const frame = wasm.renderFaceOff(
      s.resultChar,
      s.p2Char,
      dtSec,
      now * 0.001,
      glRenderer.width,
      glRenderer.height,
      true,
      s.outcome,
    );
    glRenderer.renderFrame(frame, null);
  } else if (s.screen === 1) {
    const spectrum = audio.getSpectrumBands(12);
    const frame =
      s.mode === 0
        ? wasm.renderArenaPacked(dtSec, glRenderer.aspect)
        : latestOnlineState
          ? wasm.renderArenaOnline(latestOnlineState, dtSec, glRenderer.aspect)
          : null;
    if (frame) glRenderer.renderFrame(frame, spectrum);
  } else {
    const frame = wasm.renderFaceOff(
      s.p1Char,
      s.p2Char,
      dtSec,
      now * 0.001,
      glRenderer.width,
      glRenderer.height,
      s.mode === 1,
      0,
    );
    glRenderer.renderFrame(frame, null);
  }

  // Step & render Blood UI surface over the 3D scene
  uiHost.step();
  requestAnimationFrame(loop);
}

try {
  const [loadedWasm, uiImages, , ...glbBufs] = await Promise.all([
    BloodWasmEngine.load('./beatblood.wasm'),
    loadUiImages(),
    loadFonts(),
    ...CHARACTERS.map((ch) =>
      fetch(`./assets/models/${ch.code}.glb`).then((r) => {
        if (!r.ok) throw new Error(`Failed to fetch ${ch.code}.glb: ${r.status}`);
        return r.arrayBuffer();
      }),
    ),
  ]);
  wasm = loadedWasm;
  glRenderer = new BloodGLRenderer($('viewport3d'));
  glRenderer.uploadStaticScene(wasm.buildStaticScene());
  for (let i = 0; i < glbBufs.length; i++) {
    glRenderer.uploadFighterMeshes(wasm.loadFighterGlb(i, glbBufs[i]));
  }
  uiHost = new BloodUiHost(wasm, $('bloodUi'), uiImages, handleBloodCommands);
  uiHost.setReady(true);
  lastFrameTime = performance.now();
  loop(lastFrameTime);
  $('startup').remove();
} catch (err) {
  console.error('Unable to load BLOOD BEAT', err);
  $('loading').remove();
  const retry = $('retry');
  retry.hidden = false;
  retry.addEventListener('click', () => location.reload());
}
