import { CHARACTERS } from './wasm_client.js';
import { FnfLaneRenderer } from './fnf_overlay.js';

const byId = (id) => document.getElementById(id);
const clone = (id) => byId(id).content.firstElementChild.cloneNode(true);
const grades = {
  perfect: ['PERFECT', '#ffe348'],
  great: ['GREAT', '#3ceaff'],
  good: ['GOOD', '#4dff9e'],
  miss: ['MISS', '#ff315d'],
};

function text(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function lifeBar(slot) {
  const bar = clone('lifeBar');
  bar.dataset.side = slot;
  const field = (name) => bar.querySelector('[data-' + name + ']');
  byId(slot ? 'hudRight' : 'hudLeft').append(bar);
  const name = field('name'),
    hp = field('hp'),
    face = field('face');
  const pips = field('pips'),
    health = field('health'),
    hype = field('hype');
  if (slot) {
    name.style.transform = 'scaleX(-1)';
    hp.style.transform = 'scaleX(-1)';
  }
  return (player, total) => {
    const code = player.character;
    if (name.textContent !== code.toUpperCase()) {
      text(name, code.toUpperCase());
      face.src = './assets/portraits/' + code + '.png';
    }
    text(hp, player.hp);
    health.style.width = (player.hp / player.maxHp) * 100 + '%';
    hype.style.width = player.hype + '%';
    if (pips.childElementCount !== total) {
      pips.replaceChildren(...Array.from({ length: total }, () => clone('pip')));
    }
    for (let i = 0; i < total; i++) pips.children[i].dataset.won = i < player.score;
  };
}

function actionKey(letter, index) {
  const el = clone('actionKey');
  const solo = index > 1;
  const cooldown = el.querySelector('[data-cd]');
  const ability = el.querySelector('[data-ability]');
  const icon = el.querySelector('[data-action-icon]');
  const meter = el.querySelector('[data-fill]');
  el.id = ['keyAttack', 'keyShield', 'keyAb0', 'keyAb1', 'keyAb2'][index];
  el.style.setProperty('--tone', solo ? '#ffdc3e' : index ? '#2bf6b1' : '#32e6ff');
  el.dataset.solo = solo;
  el.dataset.split = index === 1;
  text(el.querySelector('[data-code]'), letter);
  icon.querySelector('use').setAttribute('href', index ? '#shield' : '#attack');
  icon.classList.toggle('hidden', solo);
  cooldown.classList.add('hidden');
  ability.classList.toggle('hidden', !solo);
  byId('keysRow').append(el);
  return (me, character) => {
    if (solo) {
      const skill = character.abilities[index - 2];
      text(ability, skill.name);
      const playing = me.fnf.active && me.fnf.abilitySlot === index - 2;
      el.dataset.playing = playing;
      el.dataset.ready = playing || me.hype >= skill.cost;
      meter.style.width = Math.min(100, (100 * me.hype) / skill.cost) + '%';
    } else {
      const left = index ? me.barrierCdBeats : me.shotCdBeats;
      text(cooldown, left || '');
      cooldown.classList.toggle('hidden', !left);
      icon.classList.toggle('hidden', !!left);
      el.dataset.ready = left === 0;
      meter.style.width = 100 - (100 * left) / (index ? 3 : 2) + '%';
    }
  };
}

export class MatchHud {
  constructor() {
    this.bars = [0, 1].map(lifeBar);
    this.keys = ['A', 'S', 'Q', 'W', 'E'].map(actionKey);
    this.lanes = [1, 2].map((index) => new FnfLaneRenderer(byId('fnfCanvasP' + index)));
    this.combo = byId('hudComboBadge');
    this.banner = byId('centerBanner');
    this.time = 0;
    this.local = 0;
  }

  reset(local) {
    this.local = local;
    this.time = 0;
    this.banner.classList.add('hidden');
    this.lanes.forEach((lane) => lane.reset());
  }

  show(text, color, seconds) {
    this.banner.textContent = text;
    this.banner.style.color = color;
    this.banner.classList.remove('hidden');
    this.time = seconds;
  }

  flash(actor, lane, message, color) {
    this.lanes[actor === this.local ? 0 : 1].triggerFlash(lane, message, color);
  }

  update(st, dt) {
    if (this.time > 0) {
      this.time = Math.max(0, this.time - dt);
      if (!this.time) this.banner.classList.add('hidden');
    }
    const me = st.players[this.local];
    this.bars.forEach((bar, i) => bar(st.players[i], st.winScore));
    this.combo.classList.toggle('opacity-0', this.time > 0 || !me.combo);
    text(byId('hudScoreValue'), String(me.comboScore).padStart(6, '0'));
    if (me.combo) {
      text(byId('hudComboCount'), me.combo + '×');
      text(byId('hudComboMult'), (me.comboMultPct / 100).toFixed(2) + '×');
    }
    const phase = st.beatPhase;
    byId('beatLeftMarker').style.left = phase * 50 + '%';
    byId('beatRightMarker').style.left = 100 - phase * 50 + '%';
    byId('beatCenterDiamond').dataset.on = phase < 0.16 || phase > 0.84;
    const grade = byId('beatGradeLabel');
    const [label, color] = grades[me.lastGrade] || ['', '#ffffff'];
    text(grade, me.gradeTimerMs > 0 ? label : '');
    grade.style.color = color;
    const ch = CHARACTERS.find((c) => c.code === me.character);
    this.keys.forEach((update) => update(me, ch));
    this.lanes.forEach((lane, i) => {
      const p = st.players[i === 0 ? this.local : 1 - this.local];
      byId('fnfWrapP' + (i + 1)).classList.toggle('hidden', !p.fnf.active);
      lane.render(p, st.songTimeMs, dt, st.bpm);
    });
  }
}
