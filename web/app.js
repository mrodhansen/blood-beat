import { BloodWasmEngine, ACTION, CHARACTERS, TRACKS } from './wasm_client.js';
import { BeatAudioEngine } from './audio.js';
import { Arena3DRenderer } from './renderer3d.js';
import { FnfLaneRenderer } from './fnf_overlay.js';

const $ = (id) => document.getElementById(id);

const appState = {
  mode: 0, // 0 = 1P vs CPU, 1 = 2P Local, 2 = Online
  p1Char: 0,
  p2Char: 1,
  trackId: 1,
  cpuDiff: 1,
  inMatch: false,
  onlineSlot: 0, // 0 or 1 in online mode
  roomCode: '',
  ws: null,
  wasm: null,
  latestState: null,
  lastFrameTime: performance.now(),
  bannerText: '',
  bannerTimer: 0,
  bannerColor: '#ffe066',
};

const audio = new BeatAudioEngine();
const renderer3d = new Arena3DRenderer($('viewport3d'));
const fnfP1 = new FnfLaneRenderer($('fnfCanvasP1'), ['←', '↓', '↑', '→']);
const fnfP2 = new FnfLaneRenderer($('fnfCanvasP2'), ['A', 'S', 'W', 'D']);

function showBanner(text, color = '#ffe066', duration = 1.2) {
  appState.bannerText = text;
  appState.bannerColor = color;
  appState.bannerTimer = duration;
  const el = $('centerBanner');
  el.textContent = text;
  el.style.color = color;
  el.classList.remove('hidden');
}

function renderCharacterPicker(containerId, selectedId, onPick) {
  const root = $(containerId);
  root.innerHTML = '';
  for (const ch of CHARACTERS) {
    const active = ch.id === selectedId;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `text-left rounded-xl p-3 border transition-all flex flex-col gap-2 ${
      active
        ? 'bg-slate-900/95 border-cyan-400 ring-2 ring-cyan-400/50 scale-[1.01]'
        : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
    }`;
    card.innerHTML = `
      <div class="flex items-center gap-3">
        <img src="./assets/portraits/${ch.code}.png" onerror="this.style.opacity='0.2'"
             class="w-14 h-14 rounded-lg object-cover border border-slate-700 bg-slate-900 shrink-0" alt="${ch.name}" />
        <div>
          <div class="font-black tracking-wider text-base" style="color:${ch.color}">${ch.name}</div>
          <div class="text-xs text-slate-400 font-medium">${ch.role}</div>
        </div>
      </div>
      <div class="space-y-1 text-[11px] text-slate-300">
        ${ch.abilities
          .map(
            (ab) => `
          <div class="flex items-start justify-between gap-2 bg-slate-900/70 rounded px-2 py-1">
            <span><strong class="text-white">${ab.name}</strong> — ${ab.desc}</span>
            <span class="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">${ab.cost}%</span>
          </div>`,
          )
          .join('')}
      </div>
    `;
    card.addEventListener('click', () => onPick(ch.id));
    root.appendChild(card);
  }
}

function renderTrackPicker() {
  const root = $('trackPicker');
  root.innerHTML = '';
  for (const tr of TRACKS) {
    const active = tr.id === appState.trackId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rounded-xl p-2.5 border text-left transition ${
      active ? 'bg-fuchsia-950/60 border-fuchsia-400 text-white' : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-600'
    }`;
    btn.innerHTML = `
      <div class="font-extrabold text-sm tracking-wide">${tr.name}</div>
      <div class="text-[11px] text-slate-400">${tr.bpm} BPM · ${tr.keyName} · ${tr.vibe}</div>
    `;
    btn.addEventListener('click', () => {
      appState.trackId = tr.id;
      renderTrackPicker();
    });
    root.appendChild(btn);
  }
}

function syncLobbyUi() {
  document.querySelectorAll('[data-mode]').forEach((btn) => {
    const m = Number(btn.dataset.mode);
    const active = m === appState.mode;
    btn.className = `px-4 py-2.5 rounded-xl font-bold text-sm border transition ${
      active
        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 shadow-lg shadow-cyan-500/10'
        : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
    }`;
  });
  $('cpuDiffWrap').classList.toggle('hidden', appState.mode !== 0);
  $('p2PickerWrap').classList.toggle('hidden', appState.mode === 2);
  $('p2PickerLabel').textContent = appState.mode === 0 ? 'CPU OPPONENT CHARACTER' : 'PLAYER 2 (WASD + 1 2 3)';
  $('p1PickerLabel').textContent =
    appState.mode === 0
      ? 'YOUR CHARACTER (ARROWS + A S D)'
      : appState.mode === 1
      ? 'PLAYER 1 (ARROWS + B N M)'
      : 'YOUR CHARACTER (ONLINE · ARROWS + A S D)';
  $('localStartWrap').classList.toggle('hidden', appState.mode === 2);
  $('onlinePanel').classList.toggle('hidden', appState.mode !== 2);

  renderCharacterPicker('p1CharPicker', appState.p1Char, (id) => {
    appState.p1Char = id;
    syncLobbyUi();
  });
  renderCharacterPicker('p2CharPicker', appState.p2Char, (id) => {
    appState.p2Char = id;
    syncLobbyUi();
  });
  renderTrackPicker();
}

function processStateUpdate(st) {
  if (!st) return;
  appState.latestState = st;
  const anyFnf = !!(st.players[0]?.fnf?.active || st.players[1]?.fnf?.active);
  audio.syncMusic(st.songTimeMs, anyFnf);

  if (st.events && st.events.length > 0) {
    renderer3d.handleEvents(st.events);
    for (const ev of st.events) {
      audio.playEvent(ev, st.players);
      if (ev.kind === 'fnf_hit') {
        const laneRenderer = ev.actor === 0 ? fnfP1 : fnfP2;
        const txt = ev.extra >= 3 ? 'SICK!' : ev.extra === 2 ? 'GREAT!' : 'GOOD';
        const col = ev.extra >= 3 ? '#ffe066' : ev.extra === 2 ? '#00f0ff' : '#00f5a0';
        laneRenderer.triggerFlash(ev.x, txt, col);
      } else if (ev.kind === 'fnf_miss') {
        const laneRenderer = ev.actor === 0 ? fnfP1 : fnfP2;
        laneRenderer.triggerFlash(ev.x, 'MISS', '#ff2a6d');
      } else if (ev.kind === 'ability_fire') {
        const ch = CHARACTERS.find((c) => c.code === st.players[ev.actor].character);
        const ab = ch?.abilities[ev.value];
        const tag = ev.extra === 1 ? `ENCORE! ${ab?.name || 'ABILITY'}` : ab?.name || 'ABILITY!';
        showBanner(tag.toUpperCase(), ev.extra === 1 ? '#ffe066' : '#00f5a0', 1.4);
      } else if (ev.kind === 'ability_fizzle') {
        showBanner('SOLO FIZZLED!', '#ff2a6d', 0.9);
      } else if (ev.kind === 'round_win') {
        const label = ev.actor === 0 ? 'PLAYER 1 WINS ROUND!' : appState.mode === 0 ? 'CPU WINS ROUND!' : 'PLAYER 2 WINS ROUND!';
        showBanner(label, ev.actor === 0 ? '#00f0ff' : '#ff2a6d', 2.0);
      } else if (ev.kind === 'match_win') {
        const label = ev.actor === 0 ? 'PLAYER 1 WINS MATCH!' : appState.mode === 0 ? 'CPU WINS MATCH!' : 'PLAYER 2 WINS MATCH!';
        showBanner(label, '#ffe066', 10.0);
        $('matchOverOverlay').classList.remove('hidden');
        $('matchOverTitle').textContent = label;
        $('matchOverScore').textContent = `FINAL SCORE  ${st.players[0].score} — ${st.players[1].score}`;
      }
    }
  }

  updateHud(st);
}

function renderScorePips(elId, score, winScore, colorClass) {
  const el = $(elId);
  let html = '';
  for (let i = 0; i < winScore; i++) {
    html += `<span class="w-3.5 h-3.5 rounded-full border ${
      i < score ? `${colorClass} border-white shadow` : 'bg-slate-900 border-slate-700'
    }"></span>`;
  }
  el.innerHTML = html;
}

function updateHud(st) {
  const p0 = st.players[0];
  const p1 = st.players[1];

  $('hudP1Name').textContent = `${p0.character.toUpperCase()} ${appState.mode === 2 && appState.onlineSlot === 0 ? '(YOU)' : '(P1)'}`;
  $('hudP2Name').textContent = `${p1.character.toUpperCase()} ${
    appState.mode === 0 ? '(CPU)' : appState.mode === 2 && appState.onlineSlot === 1 ? '(YOU)' : '(P2)'
  }`;
  $('hudP1Portrait').src = `./assets/portraits/${p0.character}.png`;
  $('hudP2Portrait').src = `./assets/portraits/${p1.character}.png`;

  $('hudP1HpBar').style.width = `${Math.max(0, (p0.hp / p0.maxHp) * 100)}%`;
  $('hudP2HpBar').style.width = `${Math.max(0, (p1.hp / p1.maxHp) * 100)}%`;
  $('hudP1HpText').textContent = `${p0.hp}/${p0.maxHp}`;
  $('hudP2HpText').textContent = `${p1.hp}/${p1.maxHp}`;

  $('hudP1HypeBar').style.width = `${p0.hype}%`;
  $('hudP2HypeBar').style.width = `${p1.hype}%`;
  $('hudP1Combo').textContent = p0.combo > 1 ? `${p0.combo}x COMBO` : '';
  $('hudP2Combo').textContent = p1.combo > 1 ? `${p1.combo}x COMBO` : '';

  renderScorePips('hudP1Pips', p0.score, st.winScore, 'bg-cyan-400');
  renderScorePips('hudP2Pips', p1.score, st.winScore, 'bg-rose-500');

  $('hudRound').textContent = `ROUND ${st.round}`;
  $('hudBpm').textContent = `${Math.round(st.bpm)} BPM`;

  // Countdown banner
  if (st.phase === 'countdown') {
    const sec = Math.ceil(st.phaseTimerMs / 800);
    const el = $('centerBanner');
    el.textContent = sec > 0 ? `GET READY · ${sec}` : 'DROP THE BEAT!';
    el.style.color = '#00f0ff';
    el.classList.remove('hidden');
  }

  // Beat timing bar markers (converge smoothly from left & right into center target!)
  const phase = st.beatPhase || 0;
  const distFromEdge = (1 - phase) * 50; // 50% -> 0% at exact beat
  $('beatLeftMarker').style.left = `${50 - distFromEdge}%`;
  $('beatRightMarker').style.left = `${50 + distFromEdge}%`;
  const onBeatGlow = phase < 0.15 || phase > 0.85;
  $('beatCenterDiamond').className = `w-5 h-5 rotate-45 border-2 transition-transform ${
    onBeatGlow ? 'bg-amber-300 border-white scale-125 shadow-lg shadow-amber-300/70' : 'bg-slate-900 border-cyan-400 scale-100'
  }`;

  // Show local player's grade popup right above beat bar
  const mySlot = appState.mode === 2 ? appState.onlineSlot : 0;
  const me = st.players[mySlot];
  const gradeEl = $('beatGradeLabel');
  if (me.gradeTimerMs > 0) {
    const labelMap = { perfect: 'PERFECT!', great: 'GREAT', good: 'GOOD', miss: 'OFF-BEAT' };
    const colorMap = { perfect: '#ffe066', great: '#00f0ff', good: '#00f5a0', miss: '#ff2a6d' };
    gradeEl.textContent = labelMap[me.lastGrade] || '';
    gradeEl.style.color = colorMap[me.lastGrade] || '#ffffff';
  } else {
    gradeEl.textContent = '';
  }

  // Ability bar for active local player (in 2P local, show P1's cards on bottom-right & P2 compact hint on bottom-left)
  const myChar = CHARACTERS.find((c) => c.code === me.character) || CHARACTERS[0];
  const barRoot = $('abilityBar');
  if (barRoot.dataset.char !== me.character) {
    barRoot.dataset.char = me.character;
    barRoot.innerHTML = myChar.abilities
      .map(
        (ab) => `
      <button type="button" data-ab-slot="${ab.slot}"
        class="px-3 py-1.5 rounded-lg border text-left transition bg-slate-950/90 border-slate-700 hover:border-cyan-400">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-extrabold text-white">${ab.name}</span>
          <span class="text-[10px] font-mono text-amber-300">${ab.cost}%</span>
        </div>
        <div class="text-[10px] text-slate-400">${ab.notes} FNF notes</div>
      </button>`,
      )
      .join('');
    barRoot.querySelectorAll('[data-ab-slot]').forEach((b) => {
      b.addEventListener('click', () => dispatchAction(mySlot, ACTION.SELECT_ABILITY_0 + Number(b.dataset.abSlot)));
    });
  }
  barRoot.querySelectorAll('[data-ab-slot]').forEach((b) => {
    const slot = Number(b.dataset.abSlot);
    const ab = myChar.abilities[slot];
    const ready = me.hype >= ab.cost;
    const selected = me.selectedAbility === slot;
    b.className = `px-3 py-1.5 rounded-lg border text-left transition ${
      ready && selected
        ? 'bg-amber-500/25 border-amber-300 ring-2 ring-amber-300/60'
        : ready
        ? 'bg-cyan-500/15 border-cyan-400/80'
        : selected
        ? 'bg-slate-900/90 border-slate-500 opacity-75'
        : 'bg-slate-950/75 border-slate-800 opacity-50'
    }`;
  });

  // Toggle real-time FNF side lane containers
  $('fnfWrapP1').classList.toggle('hidden', !p0.fnf?.active);
  $('fnfWrapP2').classList.toggle('hidden', !p1.fnf?.active);
}

function dispatchAction(actor, actionCode) {
  if (!appState.inMatch) return;
  audio.ensureStarted();
  if (appState.mode === 2) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      appState.ws.send(JSON.stringify({ type: 'action', code: actionCode }));
    }
  } else if (appState.wasm) {
    const st = appState.wasm.applyAction(actor, actionCode);
    processStateUpdate(st);
  }
}

function startLocalMatch() {
  audio.ensureStarted();
  audio.resetTrack(appState.trackId);
  renderer3d.setPerspective(0);
  const st = appState.wasm.newMatch(appState.mode, appState.p1Char, appState.p2Char, appState.trackId, appState.cpuDiff);
  appState.inMatch = true;
  appState.lastFrameTime = performance.now();
  $('lobbyOverlay').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('hudRoot').classList.remove('hidden');
  $('controlsHint').textContent =
    appState.mode === 0
      ? '1P: ARROWS Move / FNF · A Shoot · S Barrier · D Ability (or Cancel FNF) · Q/E Cycle Ability'
      : 'P1: ARROWS + B Shoot · N Barrier · M Ability   |   P2: WASD + 1 Shoot · 2 Barrier · 3 Ability';
  fnfP1.keyLabels = ['←', '↓', '↑', '→'];
  fnfP2.keyLabels = ['A', 'S', 'W', 'D'];
  processStateUpdate(st);
}

function ensureOnlineSocket() {
  if (appState.ws && appState.ws.readyState === WebSocket.OPEN) return Promise.resolve(appState.ws);
  return new Promise((resolve, reject) => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    appState.ws = ws;
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('Could not connect to Blood multiplayer server'));
    ws.onclose = () => {
      if (appState.mode === 2 && appState.inMatch) {
        showBanner('DISCONNECTED FROM SERVER', '#ff2a6d', 3.0);
      }
      $('onlineStatus').textContent = 'Disconnected from server.';
    };
    ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'created') {
        appState.roomCode = msg.code;
        appState.onlineSlot = msg.you;
        $('onlineStatus').innerHTML = `Room <span class="font-mono font-black text-amber-300 text-base">${msg.code}</span> created! Share this code or open a second tab to join.`;
      } else if (msg.type === 'matched') {
        appState.roomCode = msg.code;
        appState.onlineSlot = msg.you;
        appState.trackId = msg.track ?? appState.trackId;
        audio.ensureStarted();
        audio.resetTrack(appState.trackId);
        renderer3d.setPerspective(msg.you);
        appState.inMatch = true;
        $('lobbyOverlay').classList.add('hidden');
        $('matchOverOverlay').classList.add('hidden');
        $('hudRoot').classList.remove('hidden');
        $('controlsHint').textContent = `ONLINE ROOM ${msg.code} (${msg.you === 0 ? 'P1' : 'P2'}) · ARROWS Move / FNF · A Shoot · S Barrier · D Ability`;
        fnfP1.keyLabels = ['←', '↓', '↑', '→'];
        fnfP2.keyLabels = ['←', '↓', '↑', '→'];
      } else if (msg.type === 'state') {
        if (msg.you !== undefined) appState.onlineSlot = msg.you;
        processStateUpdate(msg.state);
      } else if (msg.type === 'peer_left') {
        showBanner('OPPONENT LEFT ROOM', '#ff2a6d', 3.0);
      } else if (msg.type === 'error') {
        $('onlineStatus').textContent = msg.message || 'Room error';
      }
    };
  });
}

// Keyboard controls matching exact user specification
window.addEventListener('keydown', (e) => {
  if (!appState.inMatch) return;
  if (e.repeat) return;

  const key = e.key;
  const lower = key.toLowerCase();
  const st = appState.latestState;

  // Prevent arrow keys scrolling page
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(key)) {
    e.preventDefault();
  }

  if (appState.mode === 0 || appState.mode === 2) {
    // 1-Player vs CPU OR Online Multiplayer: Arrows + A/S/D
    const actor = appState.mode === 2 ? appState.onlineSlot : 0;
    const isFlippedOnlineP2 = appState.mode === 2 && appState.onlineSlot === 1;
    const inFnf = !!st?.players?.[actor]?.fnf?.active;

    if (key === 'ArrowLeft') {
      dispatchAction(actor, inFnf ? ACTION.FNF_LEFT : isFlippedOnlineP2 ? ACTION.MOVE_RIGHT : ACTION.MOVE_LEFT);
    } else if (key === 'ArrowRight') {
      dispatchAction(actor, inFnf ? ACTION.FNF_RIGHT : isFlippedOnlineP2 ? ACTION.MOVE_LEFT : ACTION.MOVE_RIGHT);
    } else if (key === 'ArrowUp') {
      dispatchAction(actor, inFnf ? ACTION.FNF_UP : isFlippedOnlineP2 ? ACTION.MOVE_DOWN : ACTION.MOVE_UP);
    } else if (key === 'ArrowDown') {
      dispatchAction(actor, inFnf ? ACTION.FNF_DOWN : isFlippedOnlineP2 ? ACTION.MOVE_UP : ACTION.MOVE_DOWN);
    } else if (lower === 'a') {
      dispatchAction(actor, ACTION.SHOOT);
    } else if (lower === 's') {
      dispatchAction(actor, ACTION.BUILD_BARRIER);
    } else if (lower === 'd') {
      dispatchAction(actor, ACTION.ACTIVATE_ABILITY);
    } else if (lower === 'q' || lower === 'e') {
      dispatchAction(actor, ACTION.CYCLE_ABILITY);
    }
    return;
  }

  // 2-Player Local:
  // P1: Arrow keys + B (shoot), N (barrier), M (ability)
  // P2: WASD + 1 (shoot), 2 (barrier), 3 (ability)
  if (key === 'ArrowLeft') dispatchAction(0, ACTION.MOVE_LEFT);
  else if (key === 'ArrowRight') dispatchAction(0, ACTION.MOVE_RIGHT);
  else if (key === 'ArrowUp') dispatchAction(0, ACTION.MOVE_UP);
  else if (key === 'ArrowDown') dispatchAction(0, ACTION.MOVE_DOWN);
  else if (lower === 'b') dispatchAction(0, ACTION.SHOOT);
  else if (lower === 'n') dispatchAction(0, ACTION.BUILD_BARRIER);
  else if (lower === 'm') dispatchAction(0, ACTION.ACTIVATE_ABILITY);
  else if (key === ',' || key === '.') dispatchAction(0, ACTION.CYCLE_ABILITY);
  else if (lower === 'a') dispatchAction(1, ACTION.MOVE_LEFT);
  else if (lower === 'd') dispatchAction(1, ACTION.MOVE_RIGHT);
  else if (lower === 'w') dispatchAction(1, ACTION.MOVE_UP);
  else if (lower === 's') dispatchAction(1, ACTION.MOVE_DOWN);
  else if (key === '1') dispatchAction(1, ACTION.SHOOT);
  else if (key === '2') dispatchAction(1, ACTION.BUILD_BARRIER);
  else if (key === '3') dispatchAction(1, ACTION.ACTIVATE_ABILITY);
  else if (lower === 'q' || lower === 'e') dispatchAction(1, ACTION.CYCLE_ABILITY);
});

// Wire lobby buttons
document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.mode = Number(btn.dataset.mode);
    syncLobbyUi();
  });
});

document.querySelectorAll('[data-diff]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.cpuDiff = Number(btn.dataset.diff);
    document.querySelectorAll('[data-diff]').forEach((b) => {
      const active = Number(b.dataset.diff) === appState.cpuDiff;
      b.className = `px-3 py-1.5 rounded-lg text-xs font-bold border ${
        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-slate-950 border-slate-800 text-slate-400'
      }`;
    });
  });
});

$('startBtn').addEventListener('click', startLocalMatch);

$('createRoomBtn').addEventListener('click', async () => {
  audio.ensureStarted();
  $('onlineStatus').textContent = 'Connecting to Blood server...';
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
  $('onlineStatus').textContent = code ? `Joining room ${code}...` : 'Searching for open room...';
  try {
    const ws = await ensureOnlineSocket();
    ws.send(JSON.stringify({ type: 'join', code, char: appState.p1Char }));
  } catch (err) {
    $('onlineStatus').textContent = err.message;
  }
});

$('muteBtn').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  $('muteBtn').textContent = audio.muted ? 'UNMUTE' : 'AUDIO ON';
});

$('backLobbyBtn').addEventListener('click', () => {
  appState.inMatch = false;
  $('hudRoot').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('lobbyOverlay').classList.remove('hidden');
  if (appState.ws) {
    appState.ws.close();
    appState.ws = null;
  }
});

$('rematchBtn').addEventListener('click', () => {
  if (appState.mode === 2) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      $('matchOverOverlay').classList.add('hidden');
      appState.ws.send(JSON.stringify({ type: 'rematch' }));
    }
  } else {
    startLocalMatch();
  }
});

$('matchOverLobbyBtn').addEventListener('click', () => $('backLobbyBtn').click());

// Main 60 FPS animation loop driving Blood WASM + Three.js 3D + FNF side lanes
function loop(now) {
  const dtMs = Math.min(50, Math.max(0, now - appState.lastFrameTime));
  const dtSec = dtMs * 0.001;
  appState.lastFrameTime = now;

  if (appState.inMatch && appState.mode !== 2 && appState.wasm) {
    const st = appState.wasm.tick(dtMs);
    processStateUpdate(st);
  }

  if (appState.bannerTimer > 0) {
    appState.bannerTimer -= dtSec;
    if (appState.bannerTimer <= 0 && appState.latestState?.phase === 'playing') {
      $('centerBanner').classList.add('hidden');
    }
  }

  renderer3d.render(appState.latestState, dtSec);
  if (appState.latestState) {
    fnfP1.render(appState.latestState.players[0], appState.latestState.songTimeMs, dtSec);
    fnfP2.render(appState.latestState.players[1], appState.latestState.songTimeMs, dtSec);
  }

  requestAnimationFrame(loop);
}

// Boot WASM Blood engine
(async () => {
  syncLobbyUi();
  try {
    appState.wasm = await BloodWasmEngine.load('./beatblood.wasm');
    $('wasmBadge').textContent = 'BLOOD WASM READY';
    $('wasmBadge').className = 'text-[11px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    $('startBtn').disabled = false;
  } catch (err) {
    $('wasmBadge').textContent = `WASM ERROR: ${err.message}`;
    $('wasmBadge').className = 'text-[11px] font-mono px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40';
  }
  requestAnimationFrame(loop);
})();
