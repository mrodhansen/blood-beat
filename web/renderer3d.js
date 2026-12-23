import * as THREE from './vendor/three.module.min.js';
import { createCharacter3D } from './characters3d.js';
import { StagePost } from './post.js';
import { buildDeck, gridToWorld, TEAM, STEP, FLOOR } from './stage.js';
import { Combat, attachPlayerFX } from './combat.js';
import { createVenue } from './venue.js';

export class Arena3DRenderer {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 1, 0.1, 80);
    this.perspectiveSlot = 0;
    this.shakeAmp = 0;
    this.beatKick = 0;
    this.renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor('#060419');
    container.appendChild(this.renderer.domElement);
    this.post = new StagePost(this.renderer);
    this._setupLights();
    this.deck = buildDeck(this.scene);
    this.venue = createVenue(this.scene);
    this.combat = new Combat(this.scene);
    this.players = [0, 1].map((slot) => {
      const group = new THREE.Group();
      this.scene.add(group);
      return { group, fx: attachPlayerFX(group, slot), rig: null, roster: new Map(), slot, guard: 0 };
    });
    this._onResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      this.camera.aspect = w / h;
      // A small amount of supersampling keeps the far fighter and LED rails
      // readable at 1×. Cap the HDR buffers on Retina / ultrawide displays.
      const density = Math.max(1.25, window.devicePixelRatio || 1);
      this.renderer.setPixelRatio(Math.min(density, 2, Math.sqrt(2800000 / (w * h))));
      this.renderer.setSize(w, h);
      this.post.resize();
    };
    window.addEventListener('resize', this._onResize);
    this._onResize();
  }

  _setupLights() {
    const sky = new THREE.HemisphereLight('#e9eaff', '#b294f0', 1.52);
    const key = (this.key = new THREE.DirectionalLight('#ffeddc', 2.17));
    key.position.set(5, 10, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536);
    Object.assign(key.shadow.camera, { near: 0.5, far: 29, left: -9, right: 9, top: 9, bottom: -9 });
    key.shadow.normalBias = 0.013;
    key.shadow.bias = -0.00029;
    const rim = (this.rim = new THREE.DirectionalLight('#a8c8ff', 1.62));
    rim.position.set(-7, 4, -6);
    this.wash = TEAM.map((c, i) => {
      const light = new THREE.PointLight(c, 10, 9, 2);
      light.position.set(i ? 3 : -3, 3.71, i ? -4 : 4);
      return light;
    });
    for (const light of [sky, key, rim, ...this.wash]) {
      light.layers.enable(1);
      this.scene.add(light);
    }
  }

  _equip(actor, code) {
    if (actor.rig?.code === code) return actor.rig;
    if (actor.rig) actor.group.remove(actor.rig.root);
    if (!actor.roster.has(code)) {
      const rig = createCharacter3D(code, actor.slot);
      rig.root.traverse((o) => o.layers.enable(1));
      actor.roster.set(code, rig);
    }
    actor.rig = actor.roster.get(code);
    actor.group.add(actor.rig.root);
    return actor.rig;
  }

  setPerspective(slot) {
    this.perspectiveSlot = slot === 1 ? 1 : 0;
    this.shakeAmp = 0;
    this.beatKick = 0;
    this.combat.clear();
    const sign = this.perspectiveSlot ? -1 : 1;
    this.key.position.set(5 * sign, 10, 4 * sign);
    this.rim.position.set(-7 * sign, 4, -6 * sign);
    this.snap = true;
  }

  handleEvents(events, players) {
    for (const e of events) {
      if (e.kind === 'beat') this.beatKick = 1;
      this.shakeAmp = Math.max(this.shakeAmp, this.combat.event(e, players));
    }
  }

  render(state, dt, freqBands) {
    if (!state) return;
    this.beatKick = Math.max(0, this.beatKick - dt * 5.4);
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 2);
    const pulse = Math.max(this.beatKick, Math.max(0, 1 - state.beatPhase * 2.5) ** 2);
    const tSec = state.songTimeMs * 0.001;
    this._updateLockedCamera();
    this.venue.update(this.perspectiveSlot, tSec, pulse, freqBands);
    this.deck.update(state, pulse);
    const [one, two] = state.players;
    // Step into opposite guards at point-blank range. Keep the locked camera,
    // collision positions and ground reticles centered on the actual tiles.
    const lane = one.x === two.x;
    const proximity = lane ? 1 - THREE.MathUtils.smoothstep(two.z - one.z, 1, 3.6) : 0;
    const outward = one.x > 2 ? 1 : -1;
    this.players.forEach((actor, i) => {
      const p = state.players[i];
      const rig = this._equip(actor, p.character);
      if (this.snap) rig.reset();
      const target = gridToWorld(p.x, p.z);
      const prev = actor.group.position;
      const w = this.snap ? 1 : 1 - Math.exp(-dt * 21);
      const dx = (target.x - prev.x) * w,
        dz = (target.z - prev.z) * w;
      prev.set(prev.x + dx, FLOOR, prev.z + dz);
      const near = i === this.perspectiveSlot;
      const guard = (near ? 1 : -1) * outward * proximity;
      actor.guard = this.snap ? guard : THREE.MathUtils.damp(actor.guard, guard, 16, dt);
      rig.update(dt, {
        pulse,
        tSec,
        beat: state.beatIndex + state.beatPhase,
        player: p,
        near,
        guard: actor.guard,
        moveVelX: this.snap || !dt ? 0 : dx / dt,
        moveVelZ: this.snap || !dt ? 0 : dz / dt,
      });
      this.wash[i].intensity = 7 + 4 * pulse;
      actor.fx(p, tSec, pulse, rig.feet);
    });
    this.snap = false;
    this.combat.update(state, dt, tSec, pulse, this.perspectiveSlot);
    this.deck.reflect(this.renderer, this.camera);
    this.post.render(this.scene, this.camera, this.shakeAmp);
  }

  _updateLockedCamera() {
    // Fit both ends of the deck, not the fighter. Distance controls foreshortening,
    // pitch controls the projected depth, and the off-axis lens reserves HUD space.
    const camera = this.camera;
    const sign = this.perspectiveSlot === 0 ? 1 : -1;
    const depth = STEP * 5;
    const pitch = THREE.MathUtils.degToRad(23.4);
    const distance = 18.75;
    const rise = depth * Math.sin(pitch);
    const run = depth * Math.cos(pitch);
    const near = rise / (distance - run);
    const far = rise / (distance + run);
    const bottom = 0.8;
    const top = 0.263;
    const focal = Math.min((bottom - top) / (near + far), (0.9 * camera.aspect * (distance - run)) / depth);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(0.5 / focal));
    camera.position.set(0, FLOOR + distance * Math.sin(pitch), sign * distance * Math.cos(pitch));
    camera.lookAt(0, FLOOR, 0);
    const center = (top + bottom + focal * (far - near)) * 0.5;
    const jitter = () => (Math.random() - 0.5) * this.shakeAmp * 0.024;
    camera.setViewOffset(camera.aspect, 1, jitter(), 0.5 - center + jitter(), camera.aspect, 1);
  }
}
