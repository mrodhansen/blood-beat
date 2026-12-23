import * as THREE from './vendor/three.module.min.js';
import { createCharacter3D } from './characters3d.js';

const TILE_SIZE = 1.45;
const TILE_GAP = 0.08;
const TILE_STEP = TILE_SIZE + TILE_GAP;

function gridToWorld(gx, gz) {
  const x = (gx - 2.0) * TILE_STEP;
  const z = (4.5 - gz) * TILE_STEP; // P1 (z=0..4) near (+z), P2 (z=5..9) far (-z)
  return { x, z };
}

function makeFallbackTexture(primary, secondary) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0c0b1a';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = primary;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 240, 240);
  ctx.strokeStyle = secondary;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, 200, 200);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Arena3DRenderer {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070612');
    this.scene.fog = new THREE.Fog('#0c0920', 22, 56);

    this.camera = new THREE.PerspectiveCamera(46, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 130);
    this.perspectiveSlot = 0;
    this.shakeAmp = 0;
    this.beatKick = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    container.appendChild(this.renderer.domElement);

    this.loader = new THREE.TextureLoader();
    this.textures = {};
    this.tiles = [];
    this.equalizers = [];
    this.spotlights = [];
    this.playerVisuals = [null, null];
    this.barrierMeshes = new Map();
    this.bulletMeshes = new Map();
    this.hazardMeshes = new Map();
    this.particles = [];
    this.rings = [];
    this.backdropMesh = null;
    this.seamMesh = null;

    this._setupLights();
    this._buildArenaBase();
    this._buildEqualizerStage();
    this._buildPlayerContainers();
    this._loadArenaTextures();

    this._onResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);
  }

  _setupLights() {
    this.ambient = new THREE.AmbientLight('#544c8a', 1.45);
    this.scene.add(this.ambient);

    this.keyLight = new THREE.DirectionalLight('#ffffff', 1.5);
    this.keyLight.position.set(6, 15, 9);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight('#80e8ff', 0.9);
    this.rimLight.position.set(-8, 10, -10);
    this.scene.add(this.rimLight);

    this.p1Light = new THREE.PointLight('#00f0ff', 32, 24, 1.4);
    this.p1Light.position.set(0, 4.8, 4.4);
    this.scene.add(this.p1Light);

    this.p2Light = new THREE.PointLight('#ff2a6d', 32, 24, 1.4);
    this.p2Light.position.set(0, 4.8, -4.4);
    this.scene.add(this.p2Light);

    this.seamLight = new THREE.PointLight('#ffe066', 20, 16, 1.5);
    this.seamLight.position.set(0, 2.2, 0);
    this.scene.add(this.seamLight);
  }

  _loadTex(key, url, fallback) {
    this.textures[key] = fallback;
    this.loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        this.textures[key] = tex;
        this._applyLoadedTexture(key, tex);
      },
      undefined,
      () => {},
    );
  }

  async _loadArenaTextures() {
    try {
      const resp = await fetch('./assets/vibes.json');
      if (resp.ok) {
        const v = await resp.json();
        if (v?.arena) {
          const a = v.arena;
          if (a.skyColor) this.scene.background = new THREE.Color(a.skyColor);
          if (a.fogColor) this.scene.fog = new THREE.Fog(a.fogColor, a.fogNear || 22, a.fogFar || 56);
          if (a.p1LightColor) this.p1Light.color = new THREE.Color(a.p1LightColor);
          if (a.p2LightColor) this.p2Light.color = new THREE.Color(a.p2LightColor);
          if (a.seamGlowColor) this.seamLight.color = new THREE.Color(a.seamGlowColor);
        }
      }
    } catch (_) {}

    this._loadTex('tile_p1', './assets/textures/tile_p1.png', makeFallbackTexture('#00f0ff', '#005577'));
    this._loadTex('tile_p2', './assets/textures/tile_p2.png', makeFallbackTexture('#ff2a6d', '#660028'));
    this._loadTex('barrier_p1', './assets/textures/barrier_p1.png', makeFallbackTexture('#00f0ff', '#80ffff'));
    this._loadTex('barrier_p2', './assets/textures/barrier_p2.png', makeFallbackTexture('#ff2a6d', '#ff80aa'));
    this._loadTex('barrier_gold', './assets/textures/barrier_gold.png', makeFallbackTexture('#ffb703', '#ffe066'));
    this._loadTex('seam_floor', './assets/textures/seam_floor.png', makeFallbackTexture('#ffe066', '#ffffff'));
    this._loadTex('stage_backdrop', './assets/arena/stage_backdrop.png', makeFallbackTexture('#1c103b', '#070612'));
  }

  _applyLoadedTexture(key, tex) {
    if (key === 'tile_p1' || key === 'tile_p2') {
      for (const t of this.tiles) {
        if ((key === 'tile_p1' && t.side === 0) || (key === 'tile_p2' && t.side === 1)) {
          t.mesh.material.map = tex;
          t.mesh.material.needsUpdate = true;
        }
      }
    } else if (key === 'seam_floor' && this.seamMesh) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.set(5, 1);
      this.seamMesh.material.map = tex;
      this.seamMesh.material.needsUpdate = true;
    } else if (key === 'stage_backdrop' && this.backdropMesh) {
      this.backdropMesh.material.map = tex;
      this.backdropMesh.material.needsUpdate = true;
    } else if (key === 'barrier_p1' || key === 'barrier_p2' || key === 'barrier_gold') {
      for (const mesh of this.barrierMeshes.values()) {
        if (mesh.userData.texKey === key) {
          mesh.material.map = tex;
          mesh.material.needsUpdate = true;
        }
      }
    }
  }

  _buildArenaBase() {
    const baseGeo = new THREE.BoxGeometry(TILE_STEP * 5 + 1.2, 0.7, TILE_STEP * 10 + 1.2);
    const baseMat = new THREE.MeshStandardMaterial({ color: '#090818', metalness: 0.75, roughness: 0.3 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(0, -0.45, 0);
    this.scene.add(base);

    const tileGeo = new THREE.BoxGeometry(TILE_SIZE, 0.16, TILE_SIZE);
    for (let gz = 0; gz < 10; gz++) {
      const side = gz < 5 ? 0 : 1;
      for (let gx = 0; gx < 5; gx++) {
        const pos = gridToWorld(gx, gz);
        const mat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          emissive: side === 0 ? '#003e4d' : '#4a0c24',
          emissiveIntensity: 0.4,
          metalness: 0.45,
          roughness: 0.3,
        });
        const mesh = new THREE.Mesh(tileGeo, mat);
        mesh.position.set(pos.x, -0.02, pos.z);
        this.scene.add(mesh);
        this.tiles.push({ gx, gz, side, mesh });
      }
    }

    const seamGeo = new THREE.BoxGeometry(TILE_STEP * 5 + 0.3, 0.19, 0.2);
    const seamMat = new THREE.MeshStandardMaterial({
      color: '#ffe066',
      emissive: '#ffe066',
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    this.seamMesh = new THREE.Mesh(seamGeo, seamMat);
    this.seamMesh.position.set(0, -0.01, 0);
    this.scene.add(this.seamMesh);

    const floorGeo = new THREE.PlaneGeometry(95, 95);
    const floorMat = new THREE.MeshStandardMaterial({ color: '#05040f', metalness: 0.85, roughness: 0.35 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.82;
    this.scene.add(floor);
  }

  _buildEqualizerStage() {
    const colors = ['#00f0ff', '#ff2a6d', '#b54cff', '#ffb703'];
    const barGeo = new THREE.BoxGeometry(0.65, 1, 0.65);
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 12; i++) {
        const col = colors[(i + (side > 0 ? 1 : 0)) % colors.length];
        const mat = new THREE.MeshStandardMaterial({
          color: '#111022',
          emissive: col,
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.65,
        });
        const mesh = new THREE.Mesh(barGeo, mat);
        const z = -9.5 + i * 1.75;
        const x = side * (6.2 + (i % 2) * 1.1);
        mesh.position.set(x, 0.5, z);
        this.scene.add(mesh);
        this.equalizers.push({ mesh, band: i % 12, phase: i * 0.65 + (side > 0 ? 1.2 : 0), baseH: 1.5 + (i % 3) * 0.9 });
      }
    }

    const backGeo = new THREE.CylinderGeometry(28, 28, 18, 32, 1, true, Math.PI * 0.65, Math.PI * 0.7);
    const backMat = new THREE.MeshBasicMaterial({ color: '#d8d4ff', side: THREE.BackSide, fog: false });
    this.backdropMesh = new THREE.Mesh(backGeo, backMat);
    this.backdropMesh.position.set(0, 6.5, 0);
    this.scene.add(this.backdropMesh);

    const coneGeo = new THREE.ConeGeometry(2.6, 15, 16, 1, true);
    const spotPositions = [
      [-6.5, 7, -7, '#00f0ff'],
      [6.5, 7, -7, '#ff2a6d'],
      [-6.5, 7, 7, '#b54cff'],
      [6.5, 7, 7, '#ffb703'],
    ];
    for (const [sx, sy, sz, col] of spotPositions) {
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.085,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const cone = new THREE.Mesh(coneGeo, mat);
      cone.position.set(sx, sy, sz);
      cone.rotation.z = sx < 0 ? -0.25 : 0.25;
      this.scene.add(cone);
      this.spotlights.push({ cone, baseRotZ: cone.rotation.z });
    }
  }

  _buildPlayerContainers() {
    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();

      const ringGeo = new THREE.RingGeometry(0.48, 0.66, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? '#00f0ff' : '#ff2a6d',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      group.add(ring);

      // Combo power ring around the fighter (expands & turns gold at high combos!)
      const comboGeo = new THREE.TorusGeometry(0.76, 0.035, 8, 28);
      const comboMat = new THREE.MeshBasicMaterial({
        color: '#ffe066',
        transparent: true,
        opacity: 0.0,
      });
      const comboRing = new THREE.Mesh(comboGeo, comboMat);
      comboRing.rotation.x = Math.PI / 2;
      comboRing.position.y = 0.2;
      group.add(comboRing);

      // Bastion Fortress Reflect golden dome
      const domeGeo = new THREE.SphereGeometry(1.12, 18, 12);
      const domeMat = new THREE.MeshBasicMaterial({
        color: '#ffd166',
        wireframe: true,
        transparent: true,
        opacity: 0.72,
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.y = 1.05;
      dome.visible = false;
      group.add(dome);

      // FNF channeling energy torus
      const auraGeo = new THREE.TorusGeometry(0.92, 0.055, 10, 28);
      const auraMat = new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.95 });
      const aura = new THREE.Mesh(auraGeo, auraMat);
      aura.rotation.x = Math.PI / 2;
      aura.position.y = 0.55;
      aura.visible = false;
      group.add(aura);

      const rig = createCharacter3D(i === 0 ? 'vex' : 'bastion', i);
      group.add(rig.root);

      const startPos = gridToWorld(2, i === 0 ? 1 : 8);
      group.position.set(startPos.x, 0, startPos.z);
      this.scene.add(group);
      this.playerVisuals[i] = {
        group,
        rig,
        ring,
        comboRing,
        dome,
        aura,
        vx: startPos.x,
        vz: startPos.z,
        prevVx: startPos.x,
        prevVz: startPos.z,
      };
    }
  }

  _ensureRig(slot, characterCode) {
    const vis = this.playerVisuals[slot];
    if (vis.rig && vis.rig.code === characterCode) return;
    if (vis.rig) vis.group.remove(vis.rig.root);
    vis.rig = createCharacter3D(characterCode, slot);
    vis.group.add(vis.rig.root);
  }

  setPerspective(slot) {
    this.perspectiveSlot = slot === 1 ? 1 : 0;
    if (this.backdropMesh) {
      this.backdropMesh.rotation.y = this.perspectiveSlot === 1 ? Math.PI : 0;
    }
  }

  spawnImpactBurst(gx, gz, colorHex, count = 18, ringRadius = 1.2) {
    const pos = gridToWorld(gx, gz);
    const rg = new THREE.RingGeometry(0.15, 0.35, 24);
    const rm = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(rg, rm);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, 0.55, pos.z);
    this.scene.add(ring);
    this.rings.push({ mesh: ring, age: 0, maxAge: 0.42, maxScale: ringRadius * 3.5 });

    const pg = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    for (let i = 0; i < count; i++) {
      const pm = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
      });
      const m = new THREE.Mesh(pg, pm);
      m.position.set(pos.x, 0.78, pos.z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 4.5;
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * spd,
        vy: 1.8 + Math.random() * 4.2,
        vz: Math.sin(ang) * spd,
        age: 0,
        maxAge: 0.35 + Math.random() * 0.25,
      });
    }
  }

  handleEvents(events) {
    if (!events) return;
    for (const ev of events) {
      if (ev.kind === 'beat') {
        this.beatKick = 1.0;
      } else if (ev.kind === 'bullet_clash') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffe066', 26, 1.6);
        this.shakeAmp = Math.max(this.shakeAmp, 0.24);
      } else if (ev.kind === 'barrier_built') {
        this.spawnImpactBurst(ev.x, ev.z, ev.extra ? '#ffd166' : ev.actor === 0 ? '#00f0ff' : '#ff2a6d', 12, 0.95);
      } else if (ev.kind === 'barrier_hit') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffffff', 10, 0.7);
      } else if (ev.kind === 'barrier_broken') {
        this.spawnImpactBurst(ev.x, ev.z, '#ff8833', 28, 1.65);
        this.shakeAmp = Math.max(this.shakeAmp, 0.28);
      } else if (ev.kind === 'player_hit') {
        this.spawnImpactBurst(ev.x, ev.z, '#ff2a6d', 30, 1.8);
        this.shakeAmp = Math.max(this.shakeAmp, 0.36);
      } else if (ev.kind === 'hazard_boom') {
        this.spawnImpactBurst(ev.x, ev.z, '#b54cff', 24, 1.5);
        this.shakeAmp = Math.max(this.shakeAmp, 0.26);
      } else if (ev.kind === 'reflect') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffd166', 22, 1.4);
        this.shakeAmp = Math.max(this.shakeAmp, 0.22);
      } else if (ev.kind === 'ability_fire') {
        this.spawnImpactBurst(ev.x, ev.z, ev.extra ? '#ffe066' : '#00f5a0', 34, 2.2);
        this.shakeAmp = Math.max(this.shakeAmp, 0.32);
      } else if (ev.kind === 'combo_milestone') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffe066', 22, 1.7);
      }
    }
  }

  render(state, dtSec, freqBands = null) {
    if (!state) {
      this._updateLockedCamera(0);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const beatPhase = state.beatPhase || 0;
    const pulse = Math.pow(Math.max(0, 1 - beatPhase * 2.2), 2);
    this.beatKick = Math.max(0, this.beatKick - dtSec * 4.5);
    this.shakeAmp = Math.max(0, this.shakeAmp - dtSec * 1.8);

    this._updateLockedCamera(pulse);

    // Pulse floor tiles
    const p0 = state.players[0];
    const p1 = state.players[1];
    for (const t of this.tiles) {
      const distFromSeam = Math.abs(t.gz - 4.5);
      const wave = Math.max(0, 1 - Math.abs(distFromSeam - beatPhase * 5.2) * 0.9);
      const underP0 = t.gx === p0.x && t.gz === p0.z;
      const underP1 = t.gx === p1.x && t.gz === p1.z;
      let ei = 0.24 + wave * 0.48 + pulse * 0.26;
      if (underP0 || underP1) ei = 1.35;
      t.mesh.material.emissiveIntensity = ei;
    }
    if (this.seamMesh) this.seamMesh.material.emissiveIntensity = 1.1 + pulse * 1.5;

    // Equalizer towers driven by real audio spectrum + beat pulse!
    const tSec = (state.songTimeMs || 0) * 0.001;
    for (const eq of this.equalizers) {
      const audioEnergy = freqBands ? freqBands[eq.band % freqBands.length] * 5.2 : 0;
      const h = eq.baseH + audioEnergy + (0.45 + 0.4 * Math.sin(tSec * 4.5 + eq.phase)) * (0.9 + pulse * 2.6);
      eq.mesh.scale.y = h;
      eq.mesh.position.y = h * 0.5 - 0.8;
    }
    for (let i = 0; i < this.spotlights.length; i++) {
      const sp = this.spotlights[i];
      sp.cone.rotation.z = sp.baseRotZ + Math.sin(tSec * 1.2 + i * 1.5) * 0.14;
      sp.cone.material.opacity = 0.06 + pulse * 0.07;
    }

    // Update animated 3D characters
    for (let i = 0; i < 2; i++) {
      const p = state.players[i];
      const vis = this.playerVisuals[i];
      this._ensureRig(i, p.character);

      const target = gridToWorld(p.x, p.z);
      const lerpFactor = Math.min(1, dtSec * 18);
      vis.prevVx = vis.vx;
      vis.prevVz = vis.vz;
      vis.vx += (target.x - vis.vx) * lerpFactor;
      vis.vz += (target.z - vis.vz) * lerpFactor;
      vis.group.position.set(vis.vx, 0, vis.vz);

      const moveVelX = dtSec > 0 ? (vis.vx - vis.prevVx) / dtSec : 0;
      const moveVelZ = dtSec > 0 ? (vis.vz - vis.prevVz) / dtSec : 0;
      vis.rig.update(dtSec, { pulse, tSec, player: p, moveVelX, moveVelZ });

      // Combo power aura ring around the fighter
      const comboLevel = Math.min(1, (p.combo || 0) / 12);
      vis.comboRing.material.opacity = comboLevel > 0.05 ? 0.25 + comboLevel * 0.65 : 0;
      vis.comboRing.scale.setScalar(1 + comboLevel * 0.35 + pulse * 0.1);
      vis.comboRing.rotation.z += dtSec * (1.5 + comboLevel * 4.0);

      vis.dome.visible = p.reflectBeats > 0;
      if (vis.dome.visible) vis.dome.rotation.y += dtSec * 2.5;

      vis.aura.visible = !!p.fnf?.active;
      if (vis.aura.visible) {
        vis.aura.rotation.z += dtSec * 4.5;
        const as = 0.95 + Math.sin(tSec * 12) * 0.12;
        vis.aura.scale.set(as, as, 1);
      }
    }

    // Sync 3D Energy Barriers
    const seenBarriers = new Set();
    for (const b of state.barriers || []) {
      seenBarriers.add(b.id);
      let mesh = this.barrierMeshes.get(b.id);
      if (!mesh) {
        const geo = new THREE.BoxGeometry(TILE_SIZE * 0.92, 1.4, 0.28);
        const texKey = b.fortified ? 'barrier_gold' : b.owner === 0 ? 'barrier_p1' : 'barrier_p2';
        const mat = new THREE.MeshStandardMaterial({
          map: this.textures[texKey] || null,
          color: '#ffffff',
          emissive: b.fortified ? '#ffb703' : b.owner === 0 ? '#00f0ff' : '#ff2a6d',
          emissiveIntensity: 0.85,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
          roughness: 0.2,
          metalness: 0.35,
        });
        mesh = new THREE.Mesh(geo, mat);
        mesh.userData.texKey = texKey;
        this.scene.add(mesh);
        this.barrierMeshes.set(b.id, mesh);
      }
      const pos = gridToWorld(b.x, b.z);
      const hpRatio = Math.max(0.25, Math.min(1.4, b.hp / Math.max(1, b.maxHp)));
      mesh.scale.y = 0.45 + hpRatio * 0.65;
      mesh.position.set(pos.x, mesh.scale.y * 0.7, pos.z);
      mesh.material.emissiveIntensity = 0.65 + (b.pulseMs > 0 ? 0.95 : pulse * 0.35);
    }
    for (const [id, mesh] of this.barrierMeshes) {
      if (!seenBarriers.has(id)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.barrierMeshes.delete(id);
      }
    }

    // Sync 3D Projectiles
    const seenBullets = new Set();
    for (const bul of state.bullets || []) {
      seenBullets.add(bul.id);
      let mesh = this.bulletMeshes.get(bul.id);
      if (!mesh) {
        let geo;
        let col = bul.owner === 0 ? '#00f0ff' : '#ff2a6d';
        if (bul.kind === 'rail') {
          geo = new THREE.CylinderGeometry(0.16, 0.16, 2.3, 10);
          geo.rotateX(Math.PI / 2);
          col = '#66ffff';
        } else if (bul.kind === 'shockwave') {
          geo = new THREE.BoxGeometry(1.18, 0.44, 0.48);
          col = '#ffb703';
        } else if (bul.kind === 'ghost') {
          geo = new THREE.OctahedronGeometry(0.34);
          col = '#c04dff';
        } else if (bul.kind === 'reflected') {
          geo = new THREE.SphereGeometry(0.36, 12, 10);
          col = '#ffe066';
        } else {
          geo = new THREE.CapsuleGeometry(0.2, 0.58, 6, 10);
          geo.rotateX(Math.PI / 2);
        }
        const mat = new THREE.MeshBasicMaterial({ color: col });
        mesh = new THREE.Mesh(geo, mat);
        this.scene.add(mesh);
        this.bulletMeshes.set(bul.id, mesh);
      }
      const pos = gridToWorld(bul.x, bul.z);
      mesh.position.set(pos.x, 0.95, pos.z);
      if (bul.kind === 'ghost') mesh.rotation.y += dtSec * 7;
    }
    for (const [id, mesh] of this.bulletMeshes) {
      if (!seenBullets.has(id)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.bulletMeshes.delete(id);
      }
    }

    // Sync Hazards
    const seenHazards = new Set();
    for (const hz of state.hazards || []) {
      seenHazards.add(hz.id);
      let group = this.hazardMeshes.get(hz.id);
      if (!group) {
        group = new THREE.Group();
        const outer = new THREE.Mesh(
          new THREE.RingGeometry(0.45, 0.62, 24),
          new THREE.MeshBasicMaterial({ color: '#ff2a6d', side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
        );
        outer.rotation.x = -Math.PI / 2;
        const inner = new THREE.Mesh(
          new THREE.CircleGeometry(0.58, 24),
          new THREE.MeshBasicMaterial({ color: '#b54cff', side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
        );
        inner.rotation.x = -Math.PI / 2;
        group.add(outer, inner);
        group.userData.inner = inner;
        const pos = gridToWorld(hz.x, hz.z);
        group.position.set(pos.x, 0.11, pos.z);
        this.scene.add(group);
        this.hazardMeshes.set(hz.id, group);
      }
      const prog = 1 - Math.max(0, Math.min(1, hz.remMs / Math.max(1, hz.warnMs)));
      group.userData.inner.scale.set(0.15 + prog * 0.85, 0.15 + prog * 0.85, 1);
      group.userData.inner.material.opacity = 0.25 + prog * 0.65;
    }
    for (const [id, group] of this.hazardMeshes) {
      if (!seenHazards.has(id)) {
        this.scene.remove(group);
        this.hazardMeshes.delete(id);
      }
    }

    // Step particles & shockwave rings
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dtSec;
      if (p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
      } else {
        p.vy -= 11 * dtSec;
        p.mesh.position.x += p.vx * dtSec;
        p.mesh.position.y = Math.max(0.08, p.mesh.position.y + p.vy * dtSec);
        p.mesh.position.z += p.vz * dtSec;
        p.mesh.rotation.x += dtSec * 6;
        p.mesh.rotation.y += dtSec * 5;
        p.mesh.material.opacity = 1 - p.age / p.maxAge;
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.age += dtSec;
      if (r.age >= r.maxAge) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.rings.splice(i, 1);
      } else {
        const k = r.age / r.maxAge;
        const sc = 0.5 + k * r.maxScale;
        r.mesh.scale.set(sc, sc, 1);
        r.mesh.material.opacity = (1 - k) * 0.9;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  _updateLockedCamera(pulse) {
    const zSign = this.perspectiveSlot === 0 ? 1 : -1;
    const shakeX = (Math.random() - 0.5) * this.shakeAmp;
    const shakeY = (Math.random() - 0.5) * this.shakeAmp;
    const punchZ = -this.beatKick * 0.14 * zSign;
    this.camera.position.set(shakeX, 8.2 + shakeY + pulse * 0.08, zSign * 12.6 + punchZ);
    this.camera.lookAt(0, 0.45, -zSign * 1.45);
  }
}
