import * as THREE from './vendor/three.module.min.js';

const TILE_SIZE = 1.45;
const TILE_GAP = 0.08;
const TILE_STEP = TILE_SIZE + TILE_GAP;

function gridToWorld(gx, gz) {
  const x = (gx - 2.0) * TILE_STEP;
  const z = (4.5 - gz) * TILE_STEP; // P1 (z=0..4) is near (+z in Three.js), P2 (z=5..9) is far (-z in Three.js)
  return { x, z };
}

function makeFallbackTexture(primary, secondary, mode = 'tile') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (mode === 'sprite') {
    ctx.clearRect(0, 0, 256, 256);
    const grad = ctx.createRadialGradient(128, 128, 16, 128, 128, 108);
    grad.addColorStop(0, primary);
    grad.addColorStop(0.6, secondary);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(128, 128, 104, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(128, 86, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(92, 120, 72, 95);
  } else {
    ctx.fillStyle = '#0c0b1a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 240, 240);
    ctx.strokeStyle = secondary;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 3;
    ctx.strokeRect(28, 28, 200, 200);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Arena3DRenderer {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070612');
    this.scene.fog = new THREE.Fog('#0c0920', 18, 48);

    this.camera = new THREE.PerspectiveCamera(46, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 120);
    this.perspectiveSlot = 0; // 0 = behind P1, 1 = behind P2 (online P2 view)
    this.shakeAmp = 0;
    this.beatKick = 0;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.loader = new THREE.TextureLoader();
    this.textures = {};
    this.vibes = null;

    // Entity caches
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
    this._buildPlayerVisuals();
    this._loadAssetsAndVibes();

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
    this.ambient = new THREE.AmbientLight('#4a4378', 1.35);
    this.scene.add(this.ambient);

    this.keyLight = new THREE.DirectionalLight('#ffffff', 1.15);
    this.keyLight.position.set(6, 14, 8);
    this.scene.add(this.keyLight);

    this.p1Light = new THREE.PointLight('#00f0ff', 28, 22, 1.5);
    this.p1Light.position.set(0, 4.5, 4.2);
    this.scene.add(this.p1Light);

    this.p2Light = new THREE.PointLight('#ff2a6d', 28, 22, 1.5);
    this.p2Light.position.set(0, 4.5, -4.2);
    this.scene.add(this.p2Light);

    this.seamLight = new THREE.PointLight('#ffe066', 18, 16, 1.6);
    this.seamLight.position.set(0, 2.2, 0);
    this.scene.add(this.seamLight);
  }

  _loadTex(key, url, fallback) {
    this.textures[key] = fallback;
    this.loader.load(
      url + '?v=' + Date.now(),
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

  async _loadAssetsAndVibes() {
    try {
      const resp = await fetch('./assets/vibes.json?v=' + Date.now());
      if (resp.ok) {
        this.vibes = await resp.json();
        if (this.vibes?.arena) {
          const a = this.vibes.arena;
          if (a.skyColor) this.scene.background = new THREE.Color(a.skyColor);
          if (a.fogColor) this.scene.fog = new THREE.Fog(a.fogColor, a.fogNear || 18, a.fogFar || 48);
          if (a.ambientColor) this.ambient.color = new THREE.Color(a.ambientColor);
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

    this._loadTex('vex_idle', './assets/sprites/vex_idle.png', makeFallbackTexture('#00f0ff', '#ff2a9d', 'sprite'));
    this._loadTex('vex_cast', './assets/sprites/vex_cast.png', makeFallbackTexture('#38f8ff', '#ff2a9d', 'sprite'));
    this._loadTex('bastion_idle', './assets/sprites/bastion_idle.png', makeFallbackTexture('#ffb703', '#ff3b30', 'sprite'));
    this._loadTex('bastion_cast', './assets/sprites/bastion_cast.png', makeFallbackTexture('#ffd166', '#ff3b30', 'sprite'));
    this._loadTex('lyra_idle', './assets/sprites/lyra_idle.png', makeFallbackTexture('#b54cff', '#00f5a0', 'sprite'));
    this._loadTex('lyra_cast', './assets/sprites/lyra_cast.png', makeFallbackTexture('#d48cff', '#00f5a0', 'sprite'));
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
    // Dark arena stage plinth beneath the attached 5x5 + 5x5 grids
    const baseGeo = new THREE.BoxGeometry(TILE_STEP * 5 + 1.2, 0.7, TILE_STEP * 10 + 1.2);
    const baseMat = new THREE.MeshStandardMaterial({ color: '#090818', metalness: 0.7, roughness: 0.35 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(0, -0.45, 0);
    this.scene.add(base);

    // 5x5 P1 tiles (gz=0..4) + 5x5 P2 tiles (gz=5..9)
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE, 0.16, TILE_SIZE);
    for (let gz = 0; gz < 10; gz++) {
      const side = gz < 5 ? 0 : 1;
      for (let gx = 0; gx < 5; gx++) {
        const pos = gridToWorld(gx, gz);
        const mat = new THREE.MeshStandardMaterial({
          color: '#ffffff',
          emissive: side === 0 ? '#003e4d' : '#4a0c24',
          emissiveIntensity: 0.45,
          metalness: 0.4,
          roughness: 0.35,
        });
        const mesh = new THREE.Mesh(tileGeo, mat);
        mesh.position.set(pos.x, -0.02, pos.z);
        this.scene.add(mesh);
        this.tiles.push({ gx, gz, side, mesh });
      }
    }

    // Glowing center seam strip separating the two attached 5x5 grids
    const seamGeo = new THREE.BoxGeometry(TILE_STEP * 5 + 0.3, 0.19, 0.18);
    const seamMat = new THREE.MeshStandardMaterial({
      color: '#ffe066',
      emissive: '#ffe066',
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    this.seamMesh = new THREE.Mesh(seamGeo, seamMat);
    this.seamMesh.position.set(0, -0.01, 0);
    this.scene.add(this.seamMesh);

    // Subtle reflective stadium floor extending into the fog
    const floorGeo = new THREE.PlaneGeometry(90, 90);
    const floorMat = new THREE.MeshStandardMaterial({ color: '#05040f', metalness: 0.8, roughness: 0.4 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.82;
    this.scene.add(floor);
  }

  _buildEqualizerStage() {
    // 24 towering neon sound-equalizer pillars along the left & right flanks of the arena
    const colors = ['#00f0ff', '#ff2a6d', '#b54cff', '#ffb703'];
    const barGeo = new THREE.BoxGeometry(0.65, 1, 0.65);
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 12; i++) {
        const col = colors[(i + (side > 0 ? 1 : 0)) % colors.length];
        const mat = new THREE.MeshStandardMaterial({
          color: '#111022',
          emissive: col,
          emissiveIntensity: 0.85,
          roughness: 0.25,
          metalness: 0.6,
        });
        const mesh = new THREE.Mesh(barGeo, mat);
        const z = -9.5 + i * 1.75;
        const x = side * (6.2 + (i % 2) * 1.1);
        mesh.position.set(x, 0.5, z);
        this.scene.add(mesh);
        this.equalizers.push({ mesh, phase: i * 0.65 + (side > 0 ? 1.2 : 0), baseH: 1.5 + (i % 3) * 0.9 });
      }
    }

    // Curved panoramic stage backdrop behind the far end (and mirrored gently behind near end for P2 view)
    const backGeo = new THREE.CylinderGeometry(28, 28, 18, 32, 1, true, Math.PI * 0.65, Math.PI * 0.7);
    const backMat = new THREE.MeshBasicMaterial({
      color: '#d8d4ff',
      side: THREE.BackSide,
      fog: false,
    });
    this.backdropMesh = new THREE.Mesh(backGeo, backMat);
    this.backdropMesh.position.set(0, 6.5, 0);
    this.scene.add(this.backdropMesh);

    // Volumetric neon spotlight cones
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

  _buildPlayerVisuals() {
    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();

      // Billboarded character sprite (always faces locked 3D camera cleanly)
      const spriteMat = new THREE.SpriteMaterial({
        map: makeFallbackTexture(i === 0 ? '#00f0ff' : '#ff2a6d', '#ffffff', 'sprite'),
        transparent: true,
        alphaTest: 0.05,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(1.85, 1.85, 1);
      sprite.position.set(0, 1.02, 0);
      group.add(sprite);

      // Glowing beat foot-ring under the fighter
      const ringGeo = new THREE.RingGeometry(0.45, 0.62, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? '#00f0ff' : '#ff2a6d',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      group.add(ring);

      // Bastion Fortress Reflect golden dome (shown only when reflectBeats > 0)
      const domeGeo = new THREE.SphereGeometry(1.05, 18, 12);
      const domeMat = new THREE.MeshBasicMaterial({
        color: '#ffd166',
        wireframe: true,
        transparent: true,
        opacity: 0.65,
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.position.y = 1.0;
      dome.visible = false;
      group.add(dome);

      // FNF channeling aura ring
      const auraGeo = new THREE.TorusGeometry(0.85, 0.05, 10, 28);
      const auraMat = new THREE.MeshBasicMaterial({
        color: '#ffe066',
        transparent: true,
        opacity: 0.9,
      });
      const aura = new THREE.Mesh(auraGeo, auraMat);
      aura.rotation.x = Math.PI / 2;
      aura.position.y = 0.45;
      aura.visible = false;
      group.add(aura);

      const startPos = gridToWorld(2, i === 0 ? 1 : 8);
      group.position.set(startPos.x, 0, startPos.z);
      this.scene.add(group);
      this.playerVisuals[i] = { group, sprite, ring, dome, aura, vx: startPos.x, vz: startPos.z };
    }
  }

  setPerspective(slot) {
    this.perspectiveSlot = slot === 1 ? 1 : 0;
    if (this.backdropMesh) {
      this.backdropMesh.rotation.y = this.perspectiveSlot === 1 ? Math.PI : 0;
    }
  }

  spawnImpactBurst(gx, gz, colorHex, count = 18, ringRadius = 1.2) {
    const pos = gridToWorld(gx, gz);
    // Expanding 3D shockwave ring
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

    // Glowing spark particles
    const pg = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    for (let i = 0; i < count; i++) {
      const pm = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
      });
      const m = new THREE.Mesh(pg, pm);
      m.position.set(pos.x, 0.75, pos.z);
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
        this.spawnImpactBurst(ev.x, ev.z, '#ffe066', 24, 1.5);
        this.shakeAmp = Math.max(this.shakeAmp, 0.22);
      } else if (ev.kind === 'barrier_built') {
        this.spawnImpactBurst(ev.x, ev.z, ev.extra ? '#ffd166' : ev.actor === 0 ? '#00f0ff' : '#ff2a6d', 12, 0.9);
      } else if (ev.kind === 'barrier_hit') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffffff', 10, 0.7);
      } else if (ev.kind === 'barrier_broken') {
        this.spawnImpactBurst(ev.x, ev.z, '#ff8833', 26, 1.6);
        this.shakeAmp = Math.max(this.shakeAmp, 0.26);
      } else if (ev.kind === 'player_hit') {
        this.spawnImpactBurst(ev.x, ev.z, '#ff2a6d', 28, 1.7);
        this.shakeAmp = Math.max(this.shakeAmp, 0.34);
      } else if (ev.kind === 'hazard_boom') {
        this.spawnImpactBurst(ev.x, ev.z, '#b54cff', 22, 1.4);
        this.shakeAmp = Math.max(this.shakeAmp, 0.25);
      } else if (ev.kind === 'reflect') {
        this.spawnImpactBurst(ev.x, ev.z, '#ffd166', 20, 1.3);
        this.shakeAmp = Math.max(this.shakeAmp, 0.2);
      } else if (ev.kind === 'ability_fire') {
        this.spawnImpactBurst(ev.x, ev.z, ev.extra ? '#ffe066' : '#00f5a0', 30, 2.0);
        this.shakeAmp = Math.max(this.shakeAmp, 0.3);
      }
    }
  }

  render(state, dtSec) {
    if (!state) {
      this._updateLockedCamera(0, dtSec);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const beatPhase = state.beatPhase || 0;
    const pulse = Math.pow(Math.max(0, 1 - beatPhase * 2.2), 2);
    this.beatKick = Math.max(0, this.beatKick - dtSec * 4.5);
    this.shakeAmp = Math.max(0, this.shakeAmp - dtSec * 1.8);

    // 1. Update locked 3rd-person camera with subtle beat punch & hit shake
    this._updateLockedCamera(pulse, dtSec);

    // 2. Pulse 5x5 + 5x5 floor tiles with traveling beat wave & player position highlight
    const p0 = state.players[0];
    const p1 = state.players[1];
    for (const t of this.tiles) {
      const distFromSeam = Math.abs(t.gz - 4.5);
      const wave = Math.max(0, 1 - Math.abs(distFromSeam - beatPhase * 5.2) * 0.9);
      const underP0 = t.gx === p0.x && t.gz === p0.z;
      const underP1 = t.gx === p1.x && t.gz === p1.z;
      let ei = 0.25 + wave * 0.45 + pulse * 0.25;
      if (underP0 || underP1) ei = 1.25;
      t.mesh.material.emissiveIntensity = ei;
    }
    if (this.seamMesh) {
      this.seamMesh.material.emissiveIntensity = 1.0 + pulse * 1.4;
    }

    // 3. Animate stadium equalizer towers & spotlights to BPM
    const tSec = (state.songTimeMs || 0) * 0.001;
    for (const eq of this.equalizers) {
      const h = eq.baseH + (0.6 + 0.4 * Math.sin(tSec * 4.5 + eq.phase)) * (1.2 + pulse * 3.4);
      eq.mesh.scale.y = h;
      eq.mesh.position.y = h * 0.5 - 0.8;
    }
    for (let i = 0; i < this.spotlights.length; i++) {
      const sp = this.spotlights[i];
      sp.cone.rotation.z = sp.baseRotZ + Math.sin(tSec * 1.2 + i * 1.5) * 0.14;
      sp.cone.material.opacity = 0.055 + pulse * 0.06;
    }

    // 4. Update both fighters (billboarded Nano Banana sprites + bounce + FNF aura + reflect dome)
    for (let i = 0; i < 2; i++) {
      const p = state.players[i];
      const vis = this.playerVisuals[i];
      const target = gridToWorld(p.x, p.z);
      const lerpFactor = Math.min(1, dtSec * 18);
      vis.vx += (target.x - vis.vx) * lerpFactor;
      vis.vz += (target.z - vis.vz) * lerpFactor;
      vis.group.position.set(vis.vx, 0, vis.vz);

      const isCasting = p.fnf?.active || p.castFlashMs > 0;
      const texKey = `${p.character}_${isCasting ? 'cast' : 'idle'}`;
      if (this.textures[texKey] && vis.sprite.material.map !== this.textures[texKey]) {
        vis.sprite.material.map = this.textures[texKey];
        vis.sprite.material.needsUpdate = true;
      }

      // Rhythmic bounce & squash/stretch on beat
      const bounce = pulse * 0.16;
      const scaleX = 1.85 * (1 + bounce * 0.25);
      const scaleY = 1.85 * (1 - bounce * 0.18);
      vis.sprite.scale.set(scaleX, scaleY, 1);
      vis.sprite.position.y = 0.98 + pulse * 0.12 + (p.character === 'lyra' ? Math.sin(tSec * 5) * 0.1 + 0.12 : 0);

      // Hit flash tint
      if (p.hitFlashMs > 0) {
        vis.sprite.material.color.set('#ff6688');
      } else if (p.fnf?.active) {
        vis.sprite.material.color.set('#fff5cc');
      } else {
        vis.sprite.material.color.set('#ffffff');
      }

      // Reflect dome & FNF channeling aura
      vis.dome.visible = p.reflectBeats > 0;
      if (vis.dome.visible) {
        vis.dome.rotation.y += dtSec * 2.5;
      }
      vis.aura.visible = !!p.fnf?.active;
      if (vis.aura.visible) {
        vis.aura.rotation.z += dtSec * 4.0;
        const as = 0.95 + Math.sin(tSec * 12) * 0.12;
        vis.aura.scale.set(as, as, 1);
      }
    }

    // 5. Sync 3D Energy Barriers
    const seenBarriers = new Set();
    for (const b of state.barriers || []) {
      seenBarriers.add(b.id);
      let mesh = this.barrierMeshes.get(b.id);
      if (!mesh) {
        const geo = new THREE.BoxGeometry(TILE_SIZE * 0.92, 1.35, 0.28);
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
      const hpRatio = Math.max(0.25, Math.min(1.2, b.hp / Math.max(1, b.maxHp)));
      mesh.scale.y = 0.45 + hpRatio * 0.65;
      mesh.position.set(pos.x, mesh.scale.y * 0.68, pos.z);
      mesh.material.emissiveIntensity = 0.65 + (b.pulseMs > 0 ? 0.9 : pulse * 0.35);
    }
    for (const [id, mesh] of this.barrierMeshes) {
      if (!seenBarriers.has(id)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.barrierMeshes.delete(id);
      }
    }

    // 6. Sync 3D Projectiles
    const seenBullets = new Set();
    for (const bul of state.bullets || []) {
      seenBullets.add(bul.id);
      let mesh = this.bulletMeshes.get(bul.id);
      if (!mesh) {
        let geo;
        let col = bul.owner === 0 ? '#00f0ff' : '#ff2a6d';
        if (bul.kind === 'rail') {
          geo = new THREE.CylinderGeometry(0.14, 0.14, 2.2, 10);
          geo.rotateX(Math.PI / 2);
          col = '#66ffff';
        } else if (bul.kind === 'shockwave') {
          geo = new THREE.BoxGeometry(1.15, 0.42, 0.48);
          col = '#ffb703';
        } else if (bul.kind === 'ghost') {
          geo = new THREE.OctahedronGeometry(0.32);
          col = '#c04dff';
        } else if (bul.kind === 'reflected') {
          geo = new THREE.SphereGeometry(0.34, 12, 10);
          col = '#ffe066';
        } else {
          geo = new THREE.CapsuleGeometry(0.18, 0.55, 6, 10);
          geo.rotateX(Math.PI / 2);
        }
        const mat = new THREE.MeshBasicMaterial({ color: col });
        mesh = new THREE.Mesh(geo, mat);
        this.scene.add(mesh);
        this.bulletMeshes.set(bul.id, mesh);
      }
      const pos = gridToWorld(bul.x, bul.z);
      mesh.position.set(pos.x, 0.88, pos.z);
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

    // 7. Sync Lyra Beat-Hazards (pulsing danger target rings)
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
        group.add(outer);
        group.add(inner);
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

    // 8. Step particles & shockwave rings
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
    // Locked 3rd-person tactical camera behind the near player looking straight across both 5x5 grids!
    const zSign = this.perspectiveSlot === 0 ? 1 : -1;
    const shakeX = (Math.random() - 0.5) * this.shakeAmp;
    const shakeY = (Math.random() - 0.5) * this.shakeAmp;
    const punchZ = -this.beatKick * 0.12 * zSign;

    this.camera.position.set(shakeX, 8.15 + shakeY + pulse * 0.08, zSign * 12.6 + punchZ);
    this.camera.lookAt(0, 0.35, -zSign * 1.45);
  }
}
