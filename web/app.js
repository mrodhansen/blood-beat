import { BloodWasmEngine, ACTION, CHARACTERS, TRACKS } from './wasm_client.js';
import { BeatAudioEngine } from './audio.js';
import { Arena3DRenderer } from './renderer3d.js';
import { FnfLaneRenderer } from './fnf_overlay.js';

const $ = (id) => document.getElementById(id);

const appState = {
  mode: 0, // 0 = VS CPU, 1 = ONLINE (same-keyboard 2P removed)
  p1Char: 0,
  p2Char: 1,
  trackId: 1,
  cpuDiff: 1,
  inMatch: false,
  onlineSlot: 0,
  roomCode: '',
  ws: null,
  wasm: null,
  latestState: null,
  lastFrameTime: performance.now(),
  bannerTimer: 0,
};

const audio = new BeatAudioEngine();
const renderer3d = new Arena3DRenderer($('viewport3d'));
const fnfP1 = new FnfLaneRenderer($('fnfCanvasP1'));
const fnfP2 = new FnfLaneRenderer($('fnfCanvasP2'));

function showBanner(text, color = '#ffe066', duration = 1.0) {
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
    card.className = `rounded-xl p-2.5 border transition-all flex items-center gap-3 text-left ${
      active
        ? 'bg-slate-900/95 border-cyan-400 ring-2 ring-cyan-400/50'
        : 'bg-slate-950/80 border-slate-800 hover:border-slate-600'
    }`;
    card.innerHTML = `
      <img src="./assets/portraits/${ch.code}.png" class="w-14 h-14 rounded-lg object-cover border border-slate-700 shrink-0" alt="${ch.name}" />
      <div class="flex-1 min-w-0">
        <div class="font-black tracking-wider text-base" style="color:${ch.color}">${ch.name}</div>
        <div class="flex flex-wrap gap-1 mt-1.5">
          ${ch.abilities
            .map(
              (ab) => `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200"><b class="text-amber-300">${ab.key}</b> ${ab.name}</span>`,
            )
            .join('')}
        </div>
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
    btn.className = `rounded-xl px-3.5 py-2 border flex items-center justify-between transition ${
      active ? 'bg-fuchsia-950/65 border-fuchsia-400 text-white' : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-600'
    }`;
    btn.innerHTML = `
      <span class="font-black text-xs tracking-wider">${tr.name}</span>
      <span class="font-mono text-xs text-cyan-300">${tr.bpm}</span>
    `;
    btn.addEventListener('click', () => {
      appState.trackId = tr.id;
      audio.ensureStarted();
      renderTrackPicker();
    });
    root.appendChild(btn);
  }
}

function syncLobbyUi() {
  document.querySelectorAll('[data-mode]').forEach((btn) => {
    const m = Number(btn.dataset.mode);
    const active = m === appState.mode;
    btn.className = `px-4 py-2 rounded-xl font-black text-xs tracking-widest border transition ${
      active ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200' : 'bg-slate-950/80 border-slate-800 text-slate-400 hover:text-white'
    }`;
  });
  $('cpuDiffWrap').classList.toggle('hidden', appState.mode !== 0);
  $('p2PickerWrap').classList.toggle('hidden', appState.mode === 1);
  $('localStartWrap').classList.toggle('hidden', appState.mode === 1);
  $('onlinePanel').classList.toggle('hidden', appState.mode !== 1);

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

function renderScorePips(elId, score, winScore, colorClass) {
  const el = $(elId);
  let html = '';
  for (let i = 0; i < winScore; i++) {
    html += `<span class="w-3 h-3 rounded-full border ${
      i < score ? `${colorClass} border-white shadow` : 'bg-slate-900 border-slate-700'
    }"></span>`;
  }
  el.innerHTML = html;
}

function processStateUpdate(st) {
  if (!st) return;
  appState.latestState = st;
  const localSlot = appState.mode === 1 ? appState.onlineSlot : 0;
  const anyFnf = !!(st.players[0]?.fnf?.active || st.players[1]?.fnf?.active);
  audio.syncMusic(st.songTimeMs, anyFnf);

  if (st.events && st.events.length > 0) {
    renderer3d.handleEvents(st.events);
    for (const ev of st.events) {
      audio.playEvent(ev, st.players, localSlot);
      if (ev.kind === 'countdown') {
        if (ev.value === 3) showBanner('READY', '#00f0ff', 0.7);
        else if (ev.value === 2) showBanner('SET', '#ffe066', 0.7);
        else if (ev.value === 1) showBanner('START!', '#00f5a0', 0.85);
      } else if (ev.kind === 'fnf_hit') {
        const laneRenderer = ev.actor === 0 ? fnfP1 : fnfP2;
        const txt = ev.extra >= 3 ? 'SICK!' : ev.extra === 2 ? 'GREAT' : 'GOOD';
        const col = ev.extra >= 3 ? '#ffe066' : ev.extra === 2 ? '#00f0ff' : '#00f5a0';
        laneRenderer.triggerFlash(ev.x, txt, col);
      } else if (ev.kind === 'fnf_miss') {
        const laneRenderer = ev.actor === 0 ? fnfP1 : fnfP2;
        laneRenderer.triggerFlash(ev.x, 'MISS', '#ff2a6d');
      } else if (ev.kind === 'ability_fire') {
        if (ev.extra === 1) showBanner('ENCORE!', '#ffe066', 1.1);
      } else if (ev.kind === 'combo_milestone' && ev.actor === localSlot) {
        const mult = (ev.extra / 100).toFixed(2);
        showBanner(`${ev.value}x · ${mult}x POWER`, '#ffe066', 0.9);
      } else if (ev.kind === 'round_win') {
        showBanner('K.O.', ev.actor === 0 ? '#00f0ff' : '#ff2a6d', 1.8);
      } else if (ev.kind === 'match_win') {
        const win = ev.actor === localSlot;
        showBanner(win ? 'VICTORY' : 'DEFEAT', win ? '#ffe066' : '#ff2a6d', 8.0);
        $('matchOverOverlay').classList.remove('hidden');
        $('matchOverTitle').textContent = win ? 'VICTORY' : 'DEFEAT';
        $('matchOverScore').textContent = `${st.players[0].score} — ${st.players[1].score} · SCORE ${st.players[localSlot].comboScore}`;
      }
    }
  }

  updateHud(st);
}

function updateHud(st) {
  const localSlot = appState.mode === 1 ? appState.onlineSlot : 0;
  const p0 = st.players[0];
  const p1 = st.players[1];
  const me = st.players[localSlot];

  $('hudP1Name').textContent = p0.character.toUpperCase();
  $('hudP2Name').textContent = p1.character.toUpperCase();
  $('hudP1HpBar').style.width = `${Math.max(0, (p0.hp / p0.maxHp) * 100)}%`;
  $('hudP2HpBar').style.width = `${Math.max(0, (p1.hp / p1.maxHp) * 100)}%`;
  $('hudP1HpText').textContent = `${p0.hp}`;
  $('hudP2HpText').textContent = `${p1.hp}`;
  $('hudP1HypeBar').style.width = `${p0.hype}%`;
  $('hudP2HypeBar').style.width = `${p1.hype}%`;

  renderScorePips('hudP1Pips', p0.score, st.winScore, 'bg-cyan-400');
  renderScorePips('hudP2Pips', p1.score, st.winScore, 'bg-rose-500');

  // Prominent Combo Counter + Multiplier + Combo Score
  const comboEl = $('hudComboBadge');
  if (me.combo > 0) {
    comboEl.classList.remove('opacity-0');
    const mult = (me.comboMultPct / 100).toFixed(2);
    $('hudComboCount').textContent = `${me.combo}x`;
    $('hudComboMult').textContent = `${mult}x PWR`;
  } else {
    comboEl.classList.add('opacity-0');
  }
  $('hudScoreValue').textContent = me.comboScore.toLocaleString();

  // Converging Beat Rail
  const phase = st.beatPhase || 0;
  const distFromEdge = (1 - phase) * 50;
  $('beatLeftMarker').style.left = `${50 - distFromEdge}%`;
  $('beatRightMarker').style.left = `${50 + distFromEdge}%`;
  const onBeat = phase < 0.16 || phase > 0.84;
  $('beatCenterDiamond').className = `w-5 h-5 rotate-45 border-2 transition-transform ${
    onBeat ? 'bg-amber-300 border-white scale-125 shadow-lg shadow-amber-300/70' : 'bg-slate-900 border-cyan-400 scale-100'
  }`;

  // Grade flash
  const gradeEl = $('beatGradeLabel');
  if (me.gradeTimerMs > 0) {
    const map = { perfect: ['PERFECT', '#ffe066'], great: ['GREAT', '#00f0ff'], good: ['GOOD', '#00f5a0'], miss: ['MISS', '#ff2a6d'] };
    const [txt, col] = map[me.lastGrade] || ['', '#fff'];
    gradeEl.textContent = txt;
    gradeEl.style.color = col;
  } else {
    gradeEl.textContent = '';
  }

  // Cooldown pills for [A] Attack (2 beats) and [S] Shield (3 beats)
  const atkBtn = $('keyAttack');
  const atkCd = me.shotCdBeats || 0;
  $('keyAttackCd').textContent = atkCd > 0 ? `${atkCd}` : '';
  atkBtn.className = `relative w-14 h-12 rounded-xl border flex flex-col items-center justify-center font-mono transition ${
    atkCd > 0 ? 'bg-slate-950/70 border-slate-800 opacity-45' : 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
  }`;

  const shdBtn = $('keyShield');
  const shdCd = me.barrierCdBeats || 0;
  $('keyShieldCd').textContent = shdCd > 0 ? `${shdCd}` : '';
  shdBtn.className = `relative w-14 h-12 rounded-xl border flex flex-col items-center justify-center font-mono transition ${
    shdCd > 0 ? 'bg-slate-950/70 border-slate-800 opacity-45' : 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
  }`;

  // Direct Q / W / E ability pills
  const myChar = CHARACTERS.find((c) => c.code === me.character) || CHARACTERS[0];
  ['Q', 'W', 'E'].forEach((k, idx) => {
    const ab = myChar.abilities[idx];
    const el = $(`keyAb${idx}`);
    const ready = me.hype >= ab.cost;
    $(`keyAbName${idx}`).textContent = ab.name;
    el.className = `w-20 h-12 rounded-xl border flex flex-col items-center justify-center transition ${
      ready ? 'bg-amber-500/25 border-amber-300 text-white shadow-lg shadow-amber-400/20' : 'bg-slate-950/75 border-slate-800 text-slate-500'
    }`;
  });

  // Real-time FNF side lanes
  $('fnfWrapP1').classList.toggle('hidden', !p0.fnf?.active);
  $('fnfWrapP2').classList.toggle('hidden', !p1.fnf?.active);
}

function dispatchAction(actor, actionCode) {
  if (!appState.inMatch) return;
  audio.ensureStarted();
  if (appState.mode === 1) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      appState.ws.send(JSON.stringify({ type: 'action', code: actionCode }));
    }
  } else if (appState.wasm) {
    const st = appState.wasm.applyAction(actor, actionCode);
    processStateUpdate(st);
  }
}

function startVsCpuMatch() {
  audio.ensureStarted();
  audio.startTrack(appState.trackId, 0);
  renderer3d.setPerspective(0);
  const st = appState.wasm.newMatch(0, appState.p1Char, appState.p2Char, appState.trackId, appState.cpuDiff);
  appState.inMatch = true;
  appState.lastFrameTime = performance.now();
  $('lobbyOverlay').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('hudRoot').classList.remove('hidden');
  processStateUpdate(st);
}

function ensureOnlineSocket() {
  if (appState.ws && appState.ws.readyState === WebSocket.OPEN) return Promise.resolve(appState.ws);
  return new Promise((resolve, reject) => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    appState.ws = ws;
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('Server offline'));
    ws.onclose = () => {
      if (appState.mode === 1 && appState.inMatch) {
        showBanner('DISCONNECTED', '#ff2a6d', 3.0);
        audio.stopMusic();
      }
      $('onlineStatus').textContent = '';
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
        $('onlineStatus').innerHTML = `CODE <span class="font-mono font-black text-amber-300 text-lg tracking-widest ml-2">${msg.code}</span>`;
      } else if (msg.type === 'matched') {
        appState.roomCode = msg.code;
        appState.onlineSlot = msg.you;
        appState.trackId = msg.track ?? appState.trackId;
        audio.startTrack(appState.trackId, 0);
        renderer3d.setPerspective(msg.you);
        appState.inMatch = true;
        $('lobbyOverlay').classList.add('hidden');
        $('matchOverOverlay').classList.add('hidden');
        $('hudRoot').classList.remove('hidden');
      } else if (msg.type === 'state') {
        if (msg.you !== undefined) appState.onlineSlot = msg.you;
        processStateUpdate(msg.state);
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
  if (!appState.inMatch || e.repeat) return;
  const key = e.key;
  const lower = key.toLowerCase();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(key)) e.preventDefault();

  const actor = appState.mode === 1 ? appState.onlineSlot : 0;
  const flipped = appState.mode === 1 && appState.onlineSlot === 1;
  const inFnf = !!appState.latestState?.players?.[actor]?.fnf?.active;

  if (key === 'ArrowLeft') dispatchAction(actor, inFnf ? ACTION.FNF_LEFT : flipped ? ACTION.MOVE_RIGHT : ACTION.MOVE_LEFT);
  else if (key === 'ArrowRight') dispatchAction(actor, inFnf ? ACTION.FNF_RIGHT : flipped ? ACTION.MOVE_LEFT : ACTION.MOVE_RIGHT);
  else if (key === 'ArrowUp') dispatchAction(actor, inFnf ? ACTION.FNF_UP : flipped ? ACTION.MOVE_DOWN : ACTION.MOVE_UP);
  else if (key === 'ArrowDown') dispatchAction(actor, inFnf ? ACTION.FNF_DOWN : flipped ? ACTION.MOVE_UP : ACTION.MOVE_DOWN);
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
    document.querySelectorAll('[data-diff]').forEach((b) => {
      const active = Number(b.dataset.diff) === appState.cpuDiff;
      b.className = `px-3 py-1.5 rounded-lg text-xs font-black border ${
        active ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-slate-950 border-slate-800 text-slate-500'
      }`;
    });
  });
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

$('muteBtn').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  $('muteBtn').textContent = audio.muted ? '🔇' : '🔊';
});

$('backLobbyBtn').addEventListener('click', () => {
  appState.inMatch = false;
  audio.stopMusic();
  $('hudRoot').classList.add('hidden');
  $('matchOverOverlay').classList.add('hidden');
  $('lobbyOverlay').classList.remove('hidden');
  if (appState.ws) {
    appState.ws.close();
    appState.ws = null;
  }
});

$('rematchBtn').addEventListener('click', () => {
  if (appState.mode === 1) {
    if (appState.ws && appState.ws.readyState === WebSocket.OPEN) {
      $('matchOverOverlay').classList.add('hidden');
      audio.startTrack(appState.trackId, 0);
      appState.ws.send(JSON.stringify({ type: 'rematch' }));
    }
  } else {
    startVsCpuMatch();
  }
});

$('matchOverLobbyBtn').addEventListener('click', () => $('backLobbyBtn').click());

function loop(now) {
  const dtMs = Math.min(50, Math.max(0, now - appState.lastFrameTime));
  const dtSec = dtMs * 0.001;
  appState.lastFrameTime = now;

  if (appState.inMatch && appState.mode === 0 && appState.wasm) {
    const st = appState.wasm.tick(dtMs);
    processStateUpdate(st);
  }

  if (appState.bannerTimer > 0) {
    appState.bannerTimer -= dtSec;
    if (appState.bannerTimer <= 0 && appState.latestState?.phase === 'playing') {
      $('centerBanner').classList.add('hidden');
    }
  }

  const spectrum = audio.getSpectrumBands(12);
  renderer3d.render(appState.latestState, dtSec, spectrum);
  if (appState.latestState) {
    fnfP1.render(appState.latestState.players[0], appState.latestState.songTimeMs, dtSec);
    fnfP2.render(appState.latestState.players[1], appState.latestState.songTimeMs, dtSec);
  }

  requestAnimationFrame(loop);
}

(async () => {
  syncLobbyUi();
  try {
    appState.wasm = await BloodWasmEngine.load('./beatblood.wasm');
    $('startBtn').disabled = false;
  } catch (err) {
    showBanner(`WASM ERROR: ${err.message}`, '#ff2a6d', 10);
  }
  requestAnimationFrame(loop);
})();
