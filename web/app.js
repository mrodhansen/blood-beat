import { BloodWasmEngine, ACTION, CHARACTERS, TRACKS } from './wasm_client.js';
import { BeatAudioEngine } from './audio.js';
import { BloodGLRenderer } from './gl_renderer.js';
import { MatchHud } from './hud.js';

const $ = (id) => document.getElementById(id);

const appState = {
  mode: 0, // 0 = VS CPU, 1 = ONLINE (same-keyboard 2P removed)
  p1Char: 0,
  p2Char: 1,
  resultChar: 0,
  trackId: 1,
  cpuDiff: 1,
  inMatch: false,
  onlineSlot: 0,
  roomCode: '',
  ws: null,
  wasm: null,
  latestState: null,
  outcome: 0,
  lastFrameTime: performance.now(),
};

function fitUi() {
  const scale = Math.min(innerWidth / 1440, innerHeight / 900);
  document.body.style.setProperty('--ui', String(scale));
  // On narrow displays, keep the note highways above the wide end of the deck.
  const laneTop = Math.min(48, Math.max(22, (46 * innerWidth) / innerHeight - 21));
  document.body.style.setProperty('--lane-top', laneTop + '%');
}
window.addEventListener('resize', fitUi);
fitUi();

async function loadFonts() {
  await Promise.all(
    [
      ['Barlow', 800, 'normal'],
      ['Barlow', 900, 'italic'],
      ['Anton', 400, 'normal'],
    ].map(async ([family, weight, style]) => {
      const src = './assets/fonts/' + family.toLowerCase() + '-' + weight + '.woff2';
      const face = new FontFace(family, 'url(' + src + ')', { weight: String(weight), style });
      document.fonts.add(await face.load());
    }),
  );
}

const audio = new BeatAudioEngine();
const hud = new MatchHud();
const showBanner = (text, color, duration) => hud.show(text, color, duration);
let glRenderer;
const clone = (id) => $(id).content.firstElementChild.cloneNode(true);

const lineup = ['fighterOne', 'fighterTwo'].map((target, slot) => {
  const plate = clone('nameplate');
  plate.dataset.slot = slot;
  plate.querySelector('[data-id]').textContent = slot ? 'CPU' : 'P1';
  $(target).append(plate);
  const field = slot ? 'p2Char' : 'p1Char';
  const picker = $(field + 'Picker');
  const cards = CHARACTERS.map((ch) => {
    const card = clone('choice');
    const portrait = card.querySelector('img');
    portrait.src = './assets/portraits/' + ch.code + '.png';
    portrait.alt = ch.name;
    card.addEventListener('click', () => {
      appState[field] = ch.id;
      syncLobbyUi();
    });
    picker.append(card);
    return card;
  });
  return () => {
    const ch = CHARACTERS[appState[field]];
    cards.forEach((card, i) => card.setAttribute('aria-pressed', String(i === ch.id)));
    plate.querySelector('[data-label]').textContent = ch.name;
    plate.querySelector('[data-moves]').replaceChildren(
      ...ch.abilities.map((ability) => {
        const label = clone('moveLabel');
        label.querySelector('b').textContent = ability.key;
        label.querySelector('span').textContent = ability.name;
        return label;
      }),
    );
  };
});

const tracks = TRACKS.map((tr) => {
  const button = clone('track');
  button.querySelector('[data-track]').textContent = tr.name;
  button.querySelector('[data-bpm]').textContent = tr.bpm + ' BPM';
  const wave = button.querySelector('svg');
  const heights = [
    [7, 15, 25, 11, 36, 22, 12, 18, 9],
    [16, 30, 17, 32, 39, 15, 31, 20, 12],
    [21, 34, 19, 39, 25, 38, 28, 36, 21],
  ][tr.id];
  heights.forEach((h, i) => {
    const bar = document.createElementNS(wave.namespaceURI, 'rect');
    bar.setAttribute('width', 3);
    bar.setAttribute('height', h);
    bar.setAttribute('x', 2 + i * 4.4);
    bar.setAttribute('y', 21 - h / 2);
    bar.setAttribute('fill', 'currentColor');
    wave.append(bar);
  });
  button.addEventListener('click', () => {
    appState.trackId = tr.id;
    audio.ensureStarted();
    syncLobbyUi();
  });
  $('trackPicker').append(button);
  return button;
});

function showControls(open) {
  $('controlsBtn').setAttribute('aria-expanded', String(open));
  $('controlsPanel').classList.toggle('hidden', !open);
}

function syncLobbyUi() {
  const online = appState.mode === 1;
  for (const [attr, val] of [
    ['mode', appState.mode],
    ['diff', appState.cpuDiff],
  ]) {
    document.querySelectorAll('[data-' + attr + ']').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset[attr]) === val));
    });
  }
  for (const id of ['cpuDiffWrap', 'p2PickerWrap', 'localStartWrap', 'matchup']) {
    $(id).classList.toggle('hidden', online);
  }
  $('onlinePanel').classList.toggle('hidden', !online);
  lineup.forEach((update) => update());
  tracks.forEach((button, i) => button.setAttribute('aria-pressed', String(i === appState.trackId)));
  showControls(false);
}

function enterArena(slot) {
  audio.startTrack(appState.trackId, 0);
  appState.wasm.setPerspective(slot);
  hud.reset(slot);
  appState.outcome = 0;
  appState.latestState = null;
  appState.inMatch = true;
  appState.lastFrameTime = performance.now();
  $('lobbyOverlay').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('hudRoot').classList.remove('hidden');
}

function showResult(st, localSlot) {
  const me = st.players[localSlot];
  const win = st.winner === localSlot;
  appState.outcome = win ? 1 : -1;
  const ch = CHARACTERS.find((c) => c.code === me.character);
  appState.resultChar = ch ? ch.id : 0;
  $('hudRoot').classList.add('hidden');
  $('matchOverOverlay').classList.remove('hidden');
  $('matchOverTitle').dataset.win = win;
  $('matchOverTitle').textContent = win ? 'VICTORY' : 'DEFEAT';
  $('matchOverScore').textContent =
    `${me.score} — ${st.players[1 - localSlot].score} · SCORE ${me.comboScore}`;
}

function processStateUpdate(st, fromOnline = false) {
  if (!st) return;
  const localSlot = appState.mode === 1 ? appState.onlineSlot : 0;
  if (appState.outcome && st.phase !== 'match_over') enterArena(localSlot);
  if (st.phase === 'match_over' && !appState.outcome) showResult(st, localSlot);
  const previous = appState.latestState;
  appState.latestState = st;
  const anyFnf = !!(st.players[0]?.fnf?.active || st.players[1]?.fnf?.active);
  audio.syncMusic(st.songTimeMs, anyFnf);

  const sameTick = appState.mode === 1 && previous?.songTimeMs === st.songTimeMs;
  const evSkip = sameTick ? previous.events.length : 0;
  const events = sameTick ? st.events.slice(evSkip) : st.events;
  if (events.length > 0) {
    if (fromOnline) appState.wasm.pushOnlineEvents(st, evSkip);
    for (const ev of events) {
      audio.playEvent(ev, st.players, localSlot);
      if (ev.kind === 'countdown') {
        if (ev.value === 3) showBanner('READY', '#00f0ff', 0.7);
        else if (ev.value === 2) showBanner('SET', '#ffe066', 0.7);
        else if (ev.value === 1) showBanner('START!', '#00f5a0', 0.85);
      } else if (ev.kind === 'fnf_hit') {
        const txt = ev.extra >= 3 ? 'SICK!' : ev.extra === 2 ? 'GREAT' : 'GOOD';
        const col = ev.extra >= 3 ? '#ffe066' : ev.extra === 2 ? '#00f0ff' : '#00f5a0';
        hud.flash(ev.actor, ev.x, txt, col);
      } else if (ev.kind === 'fnf_miss') {
        hud.flash(ev.actor, ev.x, 'MISS', '#ff2a6d');
      } else if (ev.kind === 'ability_fire') {
        if (ev.extra === 1) showBanner('ENCORE!', '#ffe066', 1.1);
      } else if (ev.kind === 'round_win') {
        showBanner('K.O.', ev.actor === 0 ? '#00f0ff' : '#ff2a6d', 1.8);
      }
    }
  }
}

function dispatchAction(actor, actionCode) {
  if (!appState.inMatch || appState.outcome) return;
  audio.ensureStarted();
  if (appState.mode === 1) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      appState.ws.send(JSON.stringify({ type: 'action', code: actionCode }));
    }
  } else if (appState.wasm) {
    const st = appState.wasm.applyAction(actor, actionCode);
    processStateUpdate(st, false);
  }
}

function startVsCpuMatch() {
  enterArena(0);
  const st = appState.wasm.newMatch(0, appState.p1Char, appState.p2Char, appState.trackId, appState.cpuDiff);
  processStateUpdate(st, false);
}

function resolveWsUrl() {
  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }
  return 'wss://bloodbeat.mrodhansen.com/ws';
}

function ensureOnlineSocket() {
  if (appState.ws && appState.ws.readyState === WebSocket.OPEN) return Promise.resolve(appState.ws);
  $('onlineStatus').textContent = 'CONNECTING...';
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(resolveWsUrl());
    appState.ws = ws;
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('Server offline'));
    ws.onclose = () => {
      if (appState.ws !== ws) return;
      if (appState.mode === 1 && appState.inMatch) {
        showBanner('DISCONNECTED', '#ff2a6d', 3.0);
        audio.stopMusic();
      }
      $('onlineStatus').textContent = '';
    };
    ws.onmessage = (evt) => {
      if (appState.ws !== ws || appState.mode !== 1) return;
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'created') {
        appState.roomCode = msg.code;
        appState.onlineSlot = msg.you;
        const code = document.createElement('span');
        code.textContent = msg.code;
        $('onlineStatus').replaceChildren('CODE ', code);
      } else if (msg.type === 'matched') {
        appState.roomCode = msg.code;
        appState.onlineSlot = msg.you;
        appState.trackId = msg.track ?? appState.trackId;
        enterArena(msg.you);
      } else if (msg.type === 'state') {
        if (msg.you !== undefined) appState.onlineSlot = msg.you;
        processStateUpdate(msg.state, true);
      } else if (msg.type === 'peer_left') {
        showBanner('OPPONENT LEFT', '#ff2a6d', 3.0);
      } else if (msg.type === 'error') {
        $('onlineStatus').textContent = msg.message || 'ERROR';
      }
    };
  });
}

// Clean single-layout controls: Arrows (Move / FNF), A (Attack), S (Shield), Q/W/E (Abilities 1/2/3)
window.addEventListener('keydown', (e) => {
  if (!appState.inMatch || appState.outcome || e.repeat) return;
  const key = e.key;
  const lower = key.toLowerCase();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(key)) e.preventDefault();

  const actor = appState.mode === 1 ? appState.onlineSlot : 0;
  const flipped = appState.mode === 1 && appState.onlineSlot === 1;
  const inFnf = !!appState.latestState?.players?.[actor]?.fnf?.active;

  if (key === 'ArrowLeft')
    dispatchAction(actor, inFnf ? ACTION.FNF_LEFT : flipped ? ACTION.MOVE_RIGHT : ACTION.MOVE_LEFT);
  else if (key === 'ArrowRight')
    dispatchAction(actor, inFnf ? ACTION.FNF_RIGHT : flipped ? ACTION.MOVE_LEFT : ACTION.MOVE_RIGHT);
  else if (key === 'ArrowUp')
    dispatchAction(actor, inFnf ? ACTION.FNF_UP : flipped ? ACTION.MOVE_DOWN : ACTION.MOVE_UP);
  else if (key === 'ArrowDown')
    dispatchAction(actor, inFnf ? ACTION.FNF_DOWN : flipped ? ACTION.MOVE_UP : ACTION.MOVE_DOWN);
  else if (lower === 'a') dispatchAction(actor, ACTION.SHOOT);
  else if (lower === 's') dispatchAction(actor, ACTION.BUILD_BARRIER);
  else if (lower === 'q') dispatchAction(actor, ACTION.ABILITY_Q);
  else if (lower === 'w') dispatchAction(actor, ACTION.ABILITY_W);
  else if (lower === 'e') dispatchAction(actor, ACTION.ABILITY_E);
  else if (key === 'Escape' && inFnf) dispatchAction(actor, ACTION.CANCEL_ABILITY);
});

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.mode = Number(btn.dataset.mode);
    syncLobbyUi();
  });
});

document.querySelectorAll('[data-diff]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.cpuDiff = Number(btn.dataset.diff);
    syncLobbyUi();
  });
});

$('controlsBtn').addEventListener('click', () =>
  showControls($('controlsPanel').classList.contains('hidden')),
);
window.addEventListener('keydown', (e) => {
  if (!appState.inMatch && e.key === 'Escape') showControls(false);
});

$('startBtn').addEventListener('click', startVsCpuMatch);

$('createRoomBtn').addEventListener('click', async () => {
  audio.ensureStarted();
  try {
    const ws = await ensureOnlineSocket();
    ws.send(JSON.stringify({ type: 'create', char: appState.p1Char, track: appState.trackId }));
  } catch (err) {
    $('onlineStatus').textContent = err.message;
  }
});

$('joinRoomBtn').addEventListener('click', async () => {
  audio.ensureStarted();
  const code = $('joinCodeInput').value.trim().toUpperCase();
  try {
    const ws = await ensureOnlineSocket();
    ws.send(JSON.stringify({ type: 'join', code, char: appState.p1Char }));
  } catch (err) {
    $('onlineStatus').textContent = err.message;
  }
});

document.querySelectorAll('[data-sound]').forEach((button) =>
  button.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    document.querySelectorAll('[data-sound]').forEach((el) => {
      el.querySelector('use').setAttribute('href', audio.muted ? '#quiet' : '#sound');
      el.title = audio.muted ? 'Unmute' : 'Mute';
      el.setAttribute('aria-label', el.title);
    });
  }),
);

$('backLobbyBtn').addEventListener('click', () => {
  appState.inMatch = false;
  appState.outcome = 0;
  appState.latestState = null;
  audio.stopMusic();
  syncLobbyUi();
  $('hudRoot').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('lobbyOverlay').classList.remove('hidden');
  if (appState.ws) {
    appState.ws.close();
    appState.ws = null;
    $('onlineStatus').textContent = '';
  }
});

$('rematchBtn').addEventListener('click', () => {
  if (appState.mode === 1) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      appState.ws.send(JSON.stringify({ type: 'rematch' }));
    }
  } else {
    startVsCpuMatch();
  }
});

$('matchOverLobbyBtn').addEventListener('click', () => $('backLobbyBtn').click());

function loop(now) {
  const dtMs = Math.min(200, Math.max(0, now - appState.lastFrameTime));
  const dtSec = dtMs * 0.001;
  appState.lastFrameTime = now;

  if (appState.inMatch && !appState.outcome && appState.mode === 0 && appState.wasm) {
    let left = dtMs;
    while (left > 0) {
      const step = Math.min(50, left);
      processStateUpdate(appState.wasm.tick(step), false);
      left -= step;
    }
  }

  if (appState.outcome) {
    const frame = appState.wasm.renderFaceOff(
      appState.resultChar,
      appState.p2Char,
      dtSec,
      now * 0.001,
      glRenderer.width,
      glRenderer.height,
      true,
      appState.outcome,
    );
    glRenderer.renderFrame(frame, null);
  } else if (appState.inMatch && appState.latestState) {
    const spectrum = audio.getSpectrumBands(12);
    hud.update(appState.latestState, dtSec);
    const frame =
      appState.mode === 0
        ? appState.wasm.renderArenaPacked(dtSec, glRenderer.aspect)
        : appState.wasm.renderArenaOnline(appState.latestState, dtSec, glRenderer.aspect);
    glRenderer.renderFrame(frame, spectrum);
  } else if (!appState.inMatch) {
    const frame = appState.wasm.renderFaceOff(
      appState.p1Char,
      appState.p2Char,
      dtSec,
      now * 0.001,
      glRenderer.width,
      glRenderer.height,
      appState.mode === 1,
      0,
    );
    glRenderer.renderFrame(frame, null);
  }

  requestAnimationFrame(loop);
}

try {
  const [wasm, , ...glbBufs] = await Promise.all([
    BloodWasmEngine.load('./beatblood.wasm'),
    loadFonts(),
    ...CHARACTERS.map((ch) =>
      fetch('./assets/models/' + ch.code + '.glb').then((r) => {
        if (!r.ok) throw new Error(`Failed to fetch ${ch.code}.glb: ${r.status}`);
        return r.arrayBuffer();
      }),
    ),
  ]);
  appState.wasm = wasm;
  glRenderer = new BloodGLRenderer($('viewport3d'));
  // Upload Blood-generated static procedural scene & Blood-parsed GLB fighter meshes
  glRenderer.uploadStaticScene(wasm.buildStaticScene());
  for (let i = 0; i < glbBufs.length; i++) {
    glRenderer.uploadFighterMeshes(wasm.loadFighterGlb(i, glbBufs[i]));
  }
  syncLobbyUi();
  loop(performance.now());
  $('startBtn').disabled = false;
  $('lobbyOverlay').inert = false;
  $('startup').remove();
} catch (err) {
  console.error('Unable to load BLOOD BEAT', err);
  $('loading').remove();
  $('retry').classList.remove('hidden');
  $('retry').addEventListener('click', () => location.reload());
}
