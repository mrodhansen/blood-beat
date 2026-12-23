import * as THREE from './vendor/three.module.min.js';

export const STEP = 1.53;
export const FLOOR = 0.06;
export const TEAM = ['#00dbff', '#ff205a'];
export const GOLD = '#ffb51b';
export const HALF = STEP * 2.5;

export function gridToWorld(x, z) {
  return { x: (x - 2) * STEP, z: (4.5 - z) * STEP };
}

export function lamp(hex, strength = 1) {
  return new THREE.Color(hex).multiplyScalar(strength);
}

export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

// A chamfered extrusion with a horizontal top at the origin.
export function slab(w, d, h, cut, bevel) {
  const x = w / 2 - bevel,
    z = d / 2 - bevel;
  const octagon = new THREE.Shape();
  octagon.moveTo(x - cut, z);
  octagon.lineTo(-x + cut, z);
  octagon.lineTo(-x, z - cut);
  octagon.lineTo(-x, -z + cut);
  octagon.lineTo(-x + cut, -z);
  octagon.lineTo(x - cut, -z);
  octagon.lineTo(x, -z + cut);
  octagon.lineTo(x, z - cut);
  octagon.closePath();
  const geometry = new THREE.ExtrudeGeometry(octagon, {
    steps: 1,
    depth: h - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  return geometry.rotateX(-Math.PI / 2).translate(0, bevel - h, 0);
}

// Static stage hardware is grouped by material and geometry, even when
// thousands of individual LEDs have different intensities and colors.
export class Fixtures {
  constructor() {
    this.items = new Map();
    this.paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.53 });
    this.led = new THREE.MeshBasicMaterial();
    this.box = new THREE.BoxGeometry();
  }

  add(geometry, paint, color, position, scale = [1, 1, 1], rotation = [0, 0, 0]) {
    const key = geometry.uuid + paint.uuid;
    if (!this.items.has(key)) this.items.set(key, { geometry, paint, matrices: [], colors: [] });
    const { matrices, colors } = this.items.get(key);
    matrices.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(...position),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation, 'YXZ')),
        new THREE.Vector3(...scale),
      ),
    );
    colors.push(color.isColor ? color : lamp(color));
  }

  bar(color, position, scale, rotation, glow = 0) {
    this.add(
      this.box,
      glow ? this.led : this.paint,
      glow ? lamp(color, glow) : color,
      position,
      scale,
      rotation,
    );
  }

  install(parent) {
    for (const { geometry, paint, matrices, colors } of this.items.values()) {
      const object = new THREE.InstancedMesh(geometry, paint, matrices.length);
      matrices.forEach((m, i) => {
        object.setMatrixAt(i, m);
        object.setColorAt(i, colors[i]);
      });
      parent.add(object);
    }
    this.items.clear();
  }
}

const tileShader = `
  varying vec3 world, local;
  uniform vec2 p1, p2;
  uniform float kick, phase;
  uniform sampler2D reflection;
  uniform vec2 resolution;
  float line(float d, float w, float aa) {
    return 1. - smoothstep(w-aa, w+aa, abs(d));
  }
  float hash(vec2 p) { return fract(52.982 * fract(dot(p, vec2(.06711, .00584)))); }
  float hexGrid(vec2 p) {
    vec2 size = vec2(1.,1.732);
    vec2 a = mod(p, size) - size*.5;
    vec2 b = mod(p + size*.5, size) - size*.5;
    vec2 c = abs(dot(a,a) < dot(b,b) ? a : b);
    return max(c.x, dot(c, vec2(.5,.866)));
  }
  vec3 deck(vec3 lit) {
    vec2 q = abs(local.xz);
    vec2 uv = world.xz;
    float edge = max(max(q.x,q.y), .7071 * (q.x+q.y) + .718 * (1.-1.4142) + .043);
    float aa = clamp(fwidth(edge)*.61, .002, .019);
    float d = min(q.x,q.y);
    float team = step(0.,world.z);
    vec3 tint = mix(vec3(1.,.009,.092),vec3(.005,.65,1.),team);
    vec3 accent = mix(vec3(1.,.095,.21),vec3(.055,.968,1.),team);
    float wave = max(0., 1.-abs(abs(world.z-local.z)*.654 - phase*6.4)*.87);
    float glow = .6 + .36 * wave + kick*.21;
    float stand = min(length(p1 - uv), length(p2 - uv));
    float activeCell = 1.-step(.87,min(length(p1-uv+local.xz),length(p2-uv+local.xz)));
    // Recessed brushed metal with a carbon micro-hex layer.
    float face = 1. - smoothstep(.692,.739,edge);
    float grain = hash(floor(uv*vec2(120., 245.)));
    float hex = smoothstep(.39,.48,hexGrid(uv*10.));
    vec3 paint = mix(lit * .72,lit, face) * (.93 + .12*grain + .10*hex);
    paint += tint*(.008 + .014*wave + .014*pow(edge/.75,4.));
    vec2 st = gl_FragCoord.xy / resolution;
    st.y = 1. - st.y;
    st.x += .00068 * (grain-.5);
    float roughness = .47 + .82 * smoothstep(.2, 2.3, stand);
    vec3 reflected = textureLod(reflection, st, roughness).rgb;
    paint += min(reflected,vec3(2.4)) * mix(.176,.131,team)*face;
    paint += tint * (exp(-7.*(.755-edge))*.045 + .054*activeCell);
    // Corner brackets, pin lights, fine tick marks and four flush screws.
    float corner = smoothstep(.454,.474,d);
    float rail = line(edge-.716,.009+.006*corner,aa);
    float bracket = line(edge-.621,.009,aa)*smoothstep(.41,.43,d);
    float tick = line(abs(d-.361),.019,aa) * line(edge-.683,.041,aa);
    float screw = 1. - smoothstep(.012,.032,length(q-vec2(.611)));
    float center = line(max(q.x,q.y)-.043,.007,aa);
    paint += glow*tint*(rail*(.68+.56*corner) + tick*.72 + bracket*.23);
    paint += accent*(.23*screw + .09*center + .12*line(edge-.659,.005,aa));
    paint += accent*(.16+.3*wave)*line(edge-.736,.005,aa);
    paint += accent*activeCell*(1.72*rail + .79*bracket + .89*tick);
    paint += tint*.091*exp(-stand*1.8);
    paint *= (1. - .54*exp(-3.7*stand*stand));
    return paint;
  }
`;

function deckMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: '#171733', roughness: 0.36, metalness: 0.54 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec3 world, local;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        local = position;
        world = (instanceMatrix * vec4(position,1.)).xyz;`,
      );
    shader.fragmentShader =
      tileShader +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        'outgoingLight = deck(outgoingLight);\n#include <opaque_fragment>',
      );
  };
  return mat;
}

function addRails(f) {
  const frame = '#24253e',
    graphite = '#151326',
    bevel = '#535779';
  for (const s of [-1, 1]) {
    const color = TEAM[s === 1 ? 0 : 1];
    for (const k of [-1, 1]) {
      const x = k * (HALF + 0.139);
      const z = s * HALF;
      f.bar(graphite, [x, -0.126, z], [0.4, 0.28, HALF]);
      f.bar(color, [x - 0.09 * k, 0.026, z], [0.044, 0.035, HALF - 0.06], nullRot, 2.7);
      f.bar(color, [x + 0.19 * k, -0.397, z], [0.095, 0.077, HALF - 0.07], nullRot, 1.9);
      for (let i = 0; i < 5; i++) {
        const depth = s * (i + 0.5) * STEP;
        f.bar(frame, [x + 0.066 * k, 0.007, depth], [0.236, 0.089, 1.48]);
        f.bar(bevel, [x + 0.177 * k, 0.045, depth], [0.033, 0.036, 1.29]);
        f.bar(color, [x + 0.047 * k, 0.063, depth], [0.05, 0.02, 0.67], nullRot, 1.25);
        f.bar(color, [x + 0.211 * k, -0.104, depth], [0.02, 0.026, 1.28], nullRot, 0.5);
        for (let j = -1; j <= 1; j++)
          f.bar(
            bevel,
            [x + 0.083 * k, 0.061, depth + 0.531 + j * 0.069],
            [0.144, 0.015, 0.035],
            [0, 0.54 * k, 0],
          );
      }
    }
    const z = s * (HALF * 2 + 0.125);
    f.bar(graphite, [0, -0.174, z], [HALF * 2 + 0.63, 0.38, 0.31]);
    f.bar(color, [0, 0.025, z - s * 0.087], [HALF * 2 + 0.1, 0.034, 0.03], nullRot, 2.56);
    for (let i = -2; i <= 2; i++) {
      const x = i * STEP;
      f.bar(frame, [x, -0.09, z + s * 0.063], [1.476, 0.229, 0.17]);
      f.bar(color, [x, -0.23, z + s * 0.157], [1.25, 0.036, 0.017], nullRot, 0.95);
      f.bar(color, [x, -0.082, z + s * 0.166], [0.48, 0.03, 0.029], nullRot, 1.25);
      f.bar(bevel, [x, 0.032, z + s * 0.057], [0.78, 0.014, 0.021]);
      for (const k of [-1, 1]) {
        for (let j = 0; j < 3; j++)
          f.bar(
            color,
            [x + k * (0.53 + 0.056 * j), -0.091, z + s * 0.17],
            [0.026, 0.076, 0.02],
            [0, 0, k * -0.45],
            0.39,
          );
      }
    }
    f.bar(color, [0, -0.46, z + s * 0.122], [HALF * 2 - 0.13, 0.055, 0.055], nullRot, 1.38);
    const sx = s * (HALF + 0.234);
    f.bar(frame, [sx, 0.068, 0], [0.57, 0.16, 0.63]);
    f.bar(GOLD, [sx, 0.157, 0], [0.3, 0.029, 0.3], [0, 0.785, 0], 2.95);
    f.bar('#fff6bf', [sx, 0.183, 0], [0.14, 0.02, 0.14], [0, 0.785, 0], 3.2);
  }
  f.bar('#401827', [0, 0.057, 0], [HALF * 2 + 0.43, 0.079, 0.218]);
  f.bar(GOLD, [0, 0.105, 0], [HALF * 2 + 0.43, 0.03, 0.15], nullRot, 2);
  f.bar('#fff0a6', [0, 0.119, 0], [HALF * 2 + 0.43, 0.045, 0.052], nullRot, 3.1);
  for (let i = -13; i <= 13; i++)
    for (const s of [-1, 1])
      f.bar('#ffde55', [i * 0.283, 0.11, 0.081 * s], [0.082, 0.034, 0.056], [0, 0.62 * s, 0], 1.88);
}
const nullRot = [0, 0, 0];

export function buildDeck(scene) {
  const u = {
    p1: { value: new THREE.Vector2() },
    p2: { value: new THREE.Vector2() },
    kick: { value: 0 },
    phase: { value: 0 },
    resolution: { value: new THREE.Vector2() },
    reflection: { value: null },
  };
  const tiles = new THREE.InstancedMesh(slab(1.51, 1.51, 0.22, 0.09, 0.019), deckMaterial(u), 50);
  tiles.receiveShadow = true;
  for (let i = 0; i < 50; ++i) {
    const pos = gridToWorld(i % 5, Math.floor(i / 5));
    tiles.setMatrixAt(i, new THREE.Matrix4().makeTranslation(pos.x, FLOOR, pos.z));
  }
  scene.add(tiles);
  const f = new Fixtures();
  f.add(slab(HALF * 2 + 0.62, HALF * 4 + 0.57, 0.54, 0.23, 0.041), f.paint, '#100f23', [0, -0.12, 0]);
  addRails(f);
  f.install(scene);

  const mirrored = new THREE.PerspectiveCamera();
  const reflection = new THREE.WebGLRenderTarget(1, 1, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipMapLinearFilter,
  });
  u.reflection.value = reflection.texture;

  return {
    update(state, kick) {
      u.kick.value = kick;
      u.phase.value = state.beatPhase;
      state.players.forEach((p, i) => {
        const { x, z } = gridToWorld(p.x, p.z);
        u[i === 0 ? 'p1' : 'p2'].value.set(x, z);
      });
    },
    reflect(renderer, camera) {
      // Invert vertical framing across the deck. Only actors, lights and
      // energy effects on layer 1 need to be drawn for the polished surface.
      const size = renderer.getDrawingBufferSize(u.resolution.value);
      reflection.setSize(Math.ceil(size.x / 3), Math.ceil(size.y / 3));
      mirrored.copy(camera);
      mirrored.layers.set(1);
      mirrored.position.y = 2 * FLOOR - camera.position.y;
      mirrored.lookAt(0, FLOOR, 0);
      mirrored.projectionMatrix.elements[9] *= -1;
      mirrored.projectionMatrixInverse.copy(mirrored.projectionMatrix).invert();
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(reflection);
      renderer.render(scene, mirrored);
      renderer.shadowMap.autoUpdate = true;
    },
  };
}
