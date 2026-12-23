// Thin pure WebGL2 shader host driven by Blood WASM's binary 3D command stream.
// Zero Three.js, zero GLTFLoader, zero per-frame JS geometry/math allocations.
// All GLB parsing, procedural meshes, static fixtures, 2-link IK, cameras, combat FX,
// and 480-particle spark physics run inside compiled Blood WebAssembly.

const HEADER_FLOATS = 100;
const DRAW_STRIDE = 28;
const INST_STRIDE = 19;

const MESH_TILE_SLAB = 0;
const MESH_BOX = 3;
const MESH_PLANE_XZ = 5;
const MESH_OCTAHEDRON = 9;
const MESH_AUDIENCE_BOWL = 17;
const MESH_EQ_BAR = 18;
const MESH_SPEAKER_METER = 19;

const SHADER_FIGHTER = 1;
const SHADER_BASS_DRUM = 2;
const SHADER_STEEL = 3;
const SHADER_NEON = 4;
const SHADER_LIGHT_POOL_NORMAL = 5;
const SHADER_LIGHT_POOL_ADD = 6;
const SHADER_DIAL = 7;
const SHADER_SHELL = 8;
const SHADER_SHIELD = 9;
const SHADER_PRESSURE = 10;
const SHADER_HALO_BEAM = 11;
const SHADER_PILLAR = 12;
const SHADER_RETICLE = 13;
const SHADER_BLAST = 14;
const SHADER_FLARE = 15;
const SHADER_SPOT_BEAM = 16;

// --- Shared GLSL 300 es PBR + Shadow Lighting Snippet ---
const PBR_GLSL = `
const float PI = 3.14159265;
vec3 srgbToLin(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

vec3 evalDirLight(vec3 N, vec3 V, vec3 L, vec3 lCol, vec3 baseCol, float metal, float rough) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);
  vec3 H = normalize(V + L);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  float a = max(rough * rough, 0.04);
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * denom * denom + 1e-6);
  float k = (rough + 1.0);
  k = (k * k) * 0.125;
  float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
  vec3 F0 = mix(vec3(0.04), baseCol, metal);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - HdotV, 5.0);
  vec3 spec = (D * G * F) / (4.0 * NdotV * NdotL + 1e-4);
  vec3 kD = (1.0 - F) * (1.0 - metal);
  return (kD * baseCol / PI + spec) * lCol * NdotL;
}

vec3 evalPointLight(vec3 worldPos, vec3 N, vec3 V, vec3 lPos, vec3 lCol, float intensity, float maxDist, vec3 baseCol, float metal, float rough) {
  if (intensity <= 0.001) return vec3(0.0);
  vec3 toL = lPos - worldPos;
  float d = length(toL);
  if (d >= maxDist || d < 1e-4) return vec3(0.0);
  float ratio = d / maxDist;
  float win = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
  float atten = (win * win) / max(d * d, 0.01);
  return evalDirLight(N, V, toL / d, lCol * intensity * atten, baseCol, metal, rough);
}

vec3 evalHemi(vec3 N, vec3 skyCol, vec3 gndCol, float intensity, vec3 baseCol, float metal) {
  float w = 0.5 * N.y + 0.5;
  vec3 irr = mix(gndCol, skyCol, w) * intensity;
  return irr * baseCol * (1.0 - metal * 0.72) / PI;
}

float sampleShadow(sampler2D smap, vec4 lsPos) {
  vec3 proj = lsPos.xyz / lsPos.w;
  proj = proj * 0.5 + 0.5;
  if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z > 1.0) return 1.0;
  float bias = 0.0012;
  vec2 texel = 1.0 / vec2(textureSize(smap, 0));
  float vis = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float d = texture(smap, proj.xy + vec2(float(x), float(y)) * texel).r;
      vis += (proj.z - bias <= d) ? 1.0 : 0.0;
    }
  }
  return vis / 9.0;
}
`;

// Helper: compile & link a WebGL2 program loudly (fail-hard, never swallow errors)
function createProgram(gl, vsSrc, fsSrc, label) {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, '#version 300 es\nprecision highp float;\n' + src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`Shader compile error (${label}): ${log}`);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error (${label}): ${log}`);
  }
  const u = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(prog, i);
    const name = info.name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(prog, info.name);
  }
  return { prog, u };
}

function makeOrtho(l, r, b, t, n, f) {
  const out = new Float32Array(16);
  const rl = 1 / (r - l), tb = 1 / (t - b), fn = 1 / (f - n);
  out[0] = 2 * rl;
  out[5] = 2 * tb;
  out[10] = -2 * fn;
  out[12] = -(r + l) * rl;
  out[13] = -(t + b) * tb;
  out[14] = -(f + n) * fn;
  out[15] = 1;
  return out;
}

function makeLookAt(ex, ey, ez, tx, ty, tz) {
  let fx = tx - ex, fy = ty - ey, fz = tz - ez;
  let fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let sx = -fz, sy = 0, sz = fx;
  let sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl; sy /= sl; sz /= sl;
  const ux = sy * fz - sz * fy;
  const uy = sz * fx - sx * fz;
  const uz = sx * fy - sy * fx;
  return new Float32Array([
    sx, ux, -fx, 0,
    sy, uy, -fy, 0,
    sz, uz, -fz, 0,
    -(sx * ex + sy * ey + sz * ez),
    -(ux * ex + uy * ey + uz * ez),
    fx * ex + fy * ey + fz * ez,
    1,
  ]);
}

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const o = c * 4;
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3];
    for (let r = 0; r < 4; r++) {
      out[o + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
    }
  }
  return out;
}

const MAT_IDENTITY = new Float32Array([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
]);

// Static world matrices for audience bowl & pit mist (positioned at exact venue.js offsets)
const BOWL_MAT = [
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -3.45, 0, 1]),
  new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, -3.45, 0, 1]),
];
const MIST_MAT = [
  new Float32Array([36, 0, 0, 0, 0, 1, 0, 0, 0, 0, 36, 0, 0, -5.62, 0, 1]),
  new Float32Array([-36, 0, 0, 0, 0, 1, 0, 0, 0, 0, -36, 0, 0, -5.62, 0, 1]),
];

// Reusable scratch views (zero per-frame GC)
const tmpMat = new Float32Array(16);
const tmpVP = new Float32Array(16);

export class BloodGLRenderer {
  constructor(container) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    container.appendChild(this.canvas);

    const gl = this.canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is required to run BLOOD BEAT');
    this.gl = gl;

    this.hasHdr = !!gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    this.maxSamples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);

    this.meshes = new Map(); // mesh_id -> { vao, vbo, ibo, count, isFighter }
    this.deckTilesVao = null;
    this.deckBatches = [];
    this.venueSlots = [null, null];
    this.airMotes = null;

    this._initShaders();
    this._initTargets();
    this._initDynamicInstBuffers();

    this.width = 1;
    this.height = 1;
    this.bufW = 1;
    this.bufH = 1;
    this.aspect = 16 / 9;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    this.aspect = w / h;
    const density = Math.max(1.25, window.devicePixelRatio || 1);
    const dpr = Math.min(density, 2, Math.sqrt(2800000 / (w * h)));
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (bw === this.bufW && bh === this.bufH) return;
    this.bufW = bw;
    this.bufH = bh;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this._resizeTargets(bw, bh);
  }

  // --- Binary Uploaders (Consume Blood WASM Output Directly) ---

  uploadFighterMeshes(bytes) {
    const gl = this.gl;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let off = 0;
    const meshCount = dv.getUint32(off, true);
    off += 4;
    for (let i = 0; i < meshCount; i++) {
      const meshId = dv.getUint32(off, true);
      const vcount = dv.getUint32(off + 4, true);
      const icount = dv.getUint32(off + 8, true);
      off += 12;
      const vbytes = vcount * 12 * 4;
      const ibytes = icount * 4;
      const vdata = new Uint8Array(bytes.buffer, bytes.byteOffset + off, vbytes);
      off += vbytes;
      const idata = new Uint8Array(bytes.buffer, bytes.byteOffset + off, ibytes);
      off += ibytes;

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, vdata, gl.STATIC_DRAW);
      const stride = 48; // 12 floats
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);  // pos
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12); // norm
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24); // color
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, stride, 36); // finish

      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idata, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.meshes.set(meshId, { vao, vbo, ibo, count: icount, isFighter: true });
    }
  }

  uploadStaticScene(bytes) {
    const gl = this.gl;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let off = 0;

    // 1. 25 Procedural PNU meshes (8 floats/vert, u32 indices)
    const meshCount = dv.getUint32(off, true);
    off += 4;
    for (let i = 0; i < meshCount; i++) {
      const meshId = dv.getUint32(off, true);
      const vcount = dv.getUint32(off + 4, true);
      const icount = dv.getUint32(off + 8, true);
      off += 12;
      const vbytes = vcount * 8 * 4;
      const ibytes = icount * 4;
      const vdata = new Uint8Array(bytes.buffer, bytes.byteOffset + off, vbytes);
      off += vbytes;
      const idata = new Uint8Array(bytes.buffer, bytes.byteOffset + off, ibytes);
      off += ibytes;

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, vdata, gl.STATIC_DRAW);
      const stride = 32; // 8 floats
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);  // pos
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12); // norm
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24); // uv

      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idata, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.meshes.set(meshId, { vao, vbo, ibo, count: icount, isFighter: false });
    }

    // 2. 50 Deck Tile Matrices (16 floats each)
    const tileCount = dv.getUint32(off, true);
    off += 4;
    const tileBytes = tileCount * 16 * 4;
    const tileData = new Uint8Array(bytes.buffer, bytes.byteOffset + off, tileBytes);
    off += tileBytes;
    this.deckTiles = this._makeInstancedVao(MESH_TILE_SLAB, tileData, 64, [
      [3, 4, 0], [4, 4, 16], [5, 4, 32], [6, 4, 48],
    ], tileCount);

    // Helper: read fixture batch list (mat4 + rgb = 19 floats = 76 bytes/instance)
    const readFixtureBatches = () => {
      const bCount = dv.getUint32(off, true);
      off += 4;
      const out = [];
      for (let b = 0; b < bCount; b++) {
        const mid = dv.getUint32(off, true);
        const isLed = dv.getUint32(off + 4, true) === 1;
        const cnt = dv.getUint32(off + 8, true);
        off += 12;
        const byteLen = cnt * 19 * 4;
        const slice = new Uint8Array(bytes.buffer, bytes.byteOffset + off, byteLen);
        off += byteLen;
        const inst = this._makeInstancedVao(mid, slice, 76, [
          [3, 4, 0], [4, 4, 16], [5, 4, 32], [6, 4, 48], [7, 3, 64],
        ], cnt);
        out.push({ ...inst, isLed });
      }
      return out;
    };

    // 3. Deck Fixtures
    this.deckBatches = readFixtureBatches();

    // 4. Venue Slot 0 and Slot 1
    for (let slot = 0; slot < 2; slot++) {
      const fixtures = readFixtureBatches();
      // EQ Towers: 21 floats = 84 bytes/inst (mat4 64 + hue 12 + info 8)
      const eqCount = dv.getUint32(off, true);
      off += 4;
      const eqBytes = eqCount * 21 * 4;
      const eqSlice = new Uint8Array(bytes.buffer, bytes.byteOffset + off, eqBytes);
      off += eqBytes;
      const eqVao = this._makeInstancedVao(MESH_EQ_BAR, eqSlice, 84, [
        [3, 4, 0], [4, 4, 16], [5, 4, 32], [6, 4, 48], [7, 3, 64], [8, 2, 76],
      ], eqCount);

      // Speaker VU Meters: 19 floats = 76 bytes/inst (mat4 64 + tint 12)
      const mCount = dv.getUint32(off, true);
      off += 4;
      const mBytes = mCount * 19 * 4;
      const mSlice = new Uint8Array(bytes.buffer, bytes.byteOffset + off, mBytes);
      off += mBytes;
      const meterVao = this._makeInstancedVao(MESH_SPEAKER_METER, mSlice, 76, [
        [3, 4, 0], [4, 4, 16], [5, 4, 32], [6, 4, 48], [7, 3, 64],
      ], mCount);

      this.venueSlots[slot] = { fixtures, eqVao, meterVao };
    }

    // 5. 760 Floating Air Motes (vec3)
    const moteCount = dv.getUint32(off, true);
    off += 4;
    const moteBytes = moteCount * 3 * 4;
    const moteSlice = new Uint8Array(bytes.buffer, bytes.byteOffset + off, moteBytes);
    off += moteBytes;
    const mVao = gl.createVertexArray();
    gl.bindVertexArray(mVao);
    const mVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mVbo);
    gl.bufferData(gl.ARRAY_BUFFER, moteSlice, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    this.airMotes = { vao: mVao, count: moteCount };

    // Now wire dynamic instanced VAOs for sparks, corona beams, and corona sparks
    this._bindDynamicInstVao(this.dynSparks, MESH_OCTAHEDRON);
    this._bindDynamicInstVao(this.dynCBeams, MESH_BOX);
    this._bindDynamicInstVao(this.dynCSparks, MESH_OCTAHEDRON);
  }

  _makeInstancedVao(meshId, instBytes, instStride, attribs, instCount) {
    const gl = this.gl;
    const m = this.meshes.get(meshId);
    if (!m) throw new Error(`Missing mesh ${meshId} for instanced batch`);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);

    const ivbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ivbo);
    gl.bufferData(gl.ARRAY_BUFFER, instBytes, gl.STATIC_DRAW);
    for (const [loc, size, offset] of attribs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, instStride, offset);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    return { vao, count: m.count, instCount };
  }

  _initDynamicInstBuffers() {
    const gl = this.gl;
    const mk = (maxInst) => ({
      vbo: gl.createBuffer(),
      vao: null,
      count: 0,
      maxInst,
    });
    this.dynSparks = mk(512);
    this.dynCBeams = mk(128);
    this.dynCSparks = mk(64);
    for (const d of [this.dynSparks, this.dynCBeams, this.dynCSparks]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, d.maxInst * INST_STRIDE * 4, gl.DYNAMIC_DRAW);
    }
  }

  _bindDynamicInstVao(dyn, meshId) {
    const gl = this.gl;
    const m = this.meshes.get(meshId);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);

    gl.bindBuffer(gl.ARRAY_BUFFER, dyn.vbo);
    for (const [loc, size, offset] of [[3, 4, 0], [4, 4, 16], [5, 4, 32], [6, 4, 48], [7, 3, 64]]) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 76, offset);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.bindVertexArray(null);
    dyn.vao = vao;
    dyn.count = m.count;
  }

  // --- Framebuffer Targets (MSAA HDR Scene + 5-Level Bloom + Reflection + Shadow Map) ---

  _createColorTarget(w, h, withDepth, mipmaps) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const ifmt = this.hasHdr ? gl.RGBA16F : gl.RGBA8;
    const type = this.hasHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let depth = null;
    if (withDepth) {
      depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, depth, w, h, mipmaps };
  }

  _resizeColorTarget(t, w, h) {
    const gl = this.gl;
    t.w = w; t.h = h;
    const ifmt = this.hasHdr ? gl.RGBA16F : gl.RGBA8;
    const type = this.hasHdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, gl.RGBA, type, null);
    if (t.depth) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, t.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    }
  }

  _initTargets() {
    const gl = this.gl;
    // Empty VAO for full-screen triangle post passes
    this.emptyVao = gl.createVertexArray();

    // MSAA HDR Scene FBO + resolve target
    this.msFbo = gl.createFramebuffer();
    this.msColorRb = gl.createRenderbuffer();
    this.msDepthRb = gl.createRenderbuffer();
    this.sceneTarget = this._createColorTarget(1, 1, false, false);

    // 5-level dual-filter bloom pyramid
    this.down = Array.from({ length: 5 }, () => this._createColorTarget(1, 1, false, false));
    this.up = Array.from({ length: 4 }, () => this._createColorTarget(1, 1, false, false));

    // Planar deck reflection target (1/3 res with mipmaps)
    this.reflTarget = this._createColorTarget(1, 1, true, true);

    // Directional 1536x1536 shadow map
    this.shadowSize = 1536;
    this.shadowFbo = gl.createFramebuffer();
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _resizeTargets(w, h) {
    const gl = this.gl;
    const ifmt = this.hasHdr ? gl.RGBA16F : gl.RGBA8;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msColorRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.maxSamples, ifmt, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msColorRb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msDepthRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.maxSamples, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msDepthRb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this._resizeColorTarget(this.sceneTarget, w, h);
    let bw = w, bh = h;
    for (let i = 0; i < 5; i++) {
      bw = Math.max(1, Math.ceil(bw * 0.5));
      bh = Math.max(1, Math.ceil(bh * 0.5));
      this._resizeColorTarget(this.down[i], bw, bh);
      if (i < 4) this._resizeColorTarget(this.up[i], bw, bh);
    }
    this._resizeColorTarget(this.reflTarget, Math.max(1, Math.ceil(w / 3)), Math.max(1, Math.ceil(h / 3)));
  }

  // --- Shaders (Exact 1-to-1 Visual Ports from Astra 6.3 Build) ---

  _initShaders() {
    const gl = this.gl;

    // 1. Shadow Depth
    this.pShadow = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      uniform mat4 uLightVP, uModel;
      void main() { gl_Position = uLightVP * uModel * vec4(aPos, 1.0); }
    `, `void main() {}`, 'shadow');

    // 2. Fighter Cel+Rim+Glint Paint
    this.pFighter = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=2) in vec3 aCol;
      layout(location=3) in vec3 aFinish;
      uniform mat4 uView, uProj, uModel, uLightVP;
      out vec3 vWorldPos, vWorldNorm, vViewPos, vViewNorm, vCol, vFinish;
      out vec4 vLightPos;
      void main() {
        vec4 wp = uModel * vec4(aPos, 1.0);
        vWorldPos = wp.xyz;
        mat3 nMat = transpose(inverse(mat3(uModel)));
        vWorldNorm = normalize(nMat * aNorm);
        vec4 vp = uView * wp;
        vViewPos = -vp.xyz;
        vViewNorm = normalize(mat3(uView) * vWorldNorm);
        vCol = aCol;
        vFinish = aFinish;
        vLightPos = uLightVP * wp;
        gl_Position = uProj * vp;
      }
    `, PBR_GLSL + `
      in vec3 vWorldPos, vWorldNorm, vViewPos, vViewNorm, vCol, vFinish;
      in vec4 vLightPos;
      uniform vec3 uCamPos, uRimColor;
      uniform float uPulseLight, uDamage, uMode, uSign, uWash0, uWash1;
      uniform vec4 uBulPos0, uBulCol0, uBulPos1, uBulCol1;
      uniform sampler2D uShadowMap;
      out vec4 fragColor;
      void main() {
        vec3 N = normalize(vWorldNorm);
        vec3 V = normalize(uCamPos - vWorldPos);
        vec3 pigment = vCol;
        float metal = vFinish.x;
        float rough = vFinish.y;
        vec3 lit = vec3(0.0);
        if (uMode > 0.5) {
          // FaceOff studio lighting
          lit += evalHemi(N, vec3(1.0, 0.938, 1.0), vec3(1.0, 0.462, 0.485), 1.68, pigment, metal);
          lit += evalDirLight(N, V, normalize(vec3(-2.7, 4.7, 6.6)), vec3(1.0, 0.88, 0.716) * 2.52, pigment, metal, rough);
          lit += evalDirLight(N, V, normalize(vec3(-6.0, 2.0, -4.0)), vec3(0.0, 0.694, 1.0) * 2.51, pigment, metal, rough);
          lit += evalDirLight(N, V, normalize(vec3(6.0, 1.0, -3.0)), vec3(1.0, 0.01, 0.112) * 2.98, pigment, metal, rough);
        } else {
          // Arena lighting
          float sh = sampleShadow(uShadowMap, vLightPos);
          lit += evalHemi(N, vec3(0.815, 0.823, 1.0), vec3(0.445, 0.296, 0.871), 1.52, pigment, metal);
          lit += evalDirLight(N, V, normalize(vec3(5.0 * uSign, 10.0, 4.0 * uSign)), vec3(1.0, 0.847, 0.716) * 2.17 * sh, pigment, metal, rough);
          lit += evalDirLight(N, V, normalize(vec3(-7.0 * uSign, 4.0, -6.0 * uSign)), vec3(0.392, 0.578, 1.0) * 1.62, pigment, metal, rough);
          lit += evalPointLight(vWorldPos, N, V, vec3(-3.0, 3.71, 4.0), vec3(0.0, 0.71, 1.0), uWash0, 9.0, pigment, metal, rough);
          lit += evalPointLight(vWorldPos, N, V, vec3(3.0, 3.71, -4.0), vec3(1.0, 0.015, 0.102), uWash1, 9.0, pigment, metal, rough);
          lit += evalPointLight(vWorldPos, N, V, uBulPos0.xyz, uBulCol0.xyz, uBulPos0.w, 3.26, pigment, metal, rough);
          lit += evalPointLight(vWorldPos, N, V, uBulPos1.xyz, uBulCol1.xyz, uBulPos1.w, 3.26, pigment, metal, rough);
        }
        // Exact Astra 6.3 cel + painted metal + silhouette + glint shader (view space)
        vec3 eye = normalize(vViewPos);
        vec3 normal = normalize(vViewNorm);
        float rim = 1.0 - clamp(dot(normal, eye), 0.0, 1.0);
        float side = smoothstep(-0.2, 0.55, normal.x);
        vec3 edge = mix(uRimColor, vec3(1.0, 0.13, 0.4), side);
        float key = dot(normal, normalize(vec3(-0.54, 0.8, 0.45)));
        float band = smoothstep(0.09, 0.14, key);
        vec3 outgoingLight = lit * (0.54 + 0.51 * band);
        vec3 ref = reflect(-eye, normal);
        float strip = smoothstep(0.62, 0.75, ref.y) + 0.7 * smoothstep(0.91, 0.97, abs(ref.x));
        outgoingLight += pigment * (0.27 + 0.22 * band + metal * (0.31 + strip * 1.07));
        outgoingLight += mix(vec3(0.08, 0.11, 0.18), vec3(0.72, 0.88, 1.0), metal) * (0.21 * strip + 0.105 * smoothstep(0.76, 0.79, key));
        float glint = 1.0 - smoothstep(0.022, 0.041, abs(ref.y - 0.34 + 0.28 * ref.x));
        outgoingLight += glint * metal * (0.1 + 1.16 * pigment);
        float brightness = dot(vec3(0.2126, 0.7152, 0.0722), outgoingLight);
        outgoingLight = max(vec3(0.0), mix(vec3(brightness), outgoingLight, 1.119));
        outgoingLight += edge * (0.155 * rim * rim + 0.8 * smoothstep(0.66, 0.86, rim));
        outgoingLight *= 1.0 - 0.27 * smoothstep(0.38, 0.94, min(pigment.r, pigment.g));
        outgoingLight += pigment * vFinish.z * uPulseLight;
        outgoingLight = mix(outgoingLight, vec3(1.65, 0.25, 0.38), uDamage);
        fragColor = vec4(outgoingLight, 1.0);
      }
    `, 'fighter');

    // 3. Fighter Inverted-Hull Ink Outline
    this.pInk = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      uniform mat4 uView, uProj, uModel;
      void main() {
        vec4 mv = uView * uModel * vec4(aPos, 1.0);
        mat3 nMat = mat3(uView) * transpose(inverse(mat3(uModel)));
        vec3 n = normalize(nMat * aNorm);
        mv.xy += n.xy * clamp(-mv.z * 0.0019, 0.004, 0.013);
        mv.z -= 0.005;
        gl_Position = uProj * mv;
      }
    `, `
      out vec4 fragColor;
      void main() { fragColor = vec4(0.002, 0.001, 0.009, 1.0); }
    `, 'ink');

    // 4. Deck Tiles (50 instanced slabs + floor reflection + carbon hex + beat wave + shadow)
    this.pDeckTile = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=3) in vec4 aM0;
      layout(location=4) in vec4 aM1;
      layout(location=5) in vec4 aM2;
      layout(location=6) in vec4 aM3;
      uniform mat4 uVP, uLightVP;
      out vec3 vWorld, vLocal, vNorm;
      out vec4 vLightPos;
      void main() {
        mat4 im = mat4(aM0, aM1, aM2, aM3);
        vec4 wp = im * vec4(aPos, 1.0);
        vLocal = aPos;
        vWorld = wp.xyz;
        vNorm = normalize(mat3(im) * aNorm);
        vLightPos = uLightVP * wp;
        gl_Position = uVP * wp;
      }
    `, PBR_GLSL + `
      in vec3 vWorld, vLocal, vNorm;
      in vec4 vLightPos;
      uniform vec3 uCamPos;
      uniform vec2 uP1, uP2, uResolution;
      uniform float uKick, uPhase, uSign, uWash0, uWash1;
      uniform vec4 uBulPos0, uBulCol0, uBulPos1, uBulCol1;
      uniform sampler2D uReflection, uShadowMap;
      out vec4 fragColor;
      float line(float d, float w, float aa) { return 1.0 - smoothstep(w - aa, w + aa, abs(d)); }
      float hash(vec2 p) { return fract(52.982 * fract(dot(p, vec2(0.06711, 0.00584)))); }
      float hexGrid(vec2 p) {
        vec2 size = vec2(1.0, 1.732);
        vec2 a = mod(p, size) - size * 0.5;
        vec2 b = mod(p + size * 0.5, size) - size * 0.5;
        vec2 c = abs(dot(a, a) < dot(b, b) ? a : b);
        return max(c.x, dot(c, vec2(0.5, 0.866)));
      }
      void main() {
        vec3 N = normalize(vNorm);
        vec3 V = normalize(uCamPos - vWorld);
        vec3 baseCol = vec3(0.00857, 0.00857, 0.0331); // linear #171733
        float sh = sampleShadow(uShadowMap, vLightPos);
        vec3 lit = evalHemi(N, vec3(0.815, 0.823, 1.0), vec3(0.445, 0.296, 0.871), 1.52, baseCol, 0.54);
        lit += evalDirLight(N, V, normalize(vec3(5.0 * uSign, 10.0, 4.0 * uSign)), vec3(1.0, 0.847, 0.716) * 2.17 * sh, baseCol, 0.54, 0.36);
        lit += evalDirLight(N, V, normalize(vec3(-7.0 * uSign, 4.0, -6.0 * uSign)), vec3(0.392, 0.578, 1.0) * 1.62, baseCol, 0.54, 0.36);
        lit += evalPointLight(vWorld, N, V, vec3(-3.0, 3.71, 4.0), vec3(0.0, 0.71, 1.0), uWash0, 9.0, baseCol, 0.54, 0.36);
        lit += evalPointLight(vWorld, N, V, vec3(3.0, 3.71, -4.0), vec3(1.0, 0.015, 0.102), uWash1, 9.0, baseCol, 0.54, 0.36);
        lit += evalPointLight(vWorld, N, V, uBulPos0.xyz, uBulCol0.xyz, uBulPos0.w, 3.26, baseCol, 0.54, 0.36);
        lit += evalPointLight(vWorld, N, V, uBulPos1.xyz, uBulCol1.xyz, uBulPos1.w, 3.26, baseCol, 0.54, 0.36);

        vec2 q = abs(vLocal.xz);
        vec2 uv = vWorld.xz;
        float edge = max(max(q.x, q.y), 0.7071 * (q.x + q.y) + 0.718 * (1.0 - 1.4142) + 0.043);
        float aa = clamp(fwidth(edge) * 0.61, 0.002, 0.019);
        float d = min(q.x, q.y);
        float team = step(0.0, vWorld.z);
        vec3 tint = mix(vec3(1.0, 0.009, 0.092), vec3(0.005, 0.65, 1.0), team);
        vec3 accent = mix(vec3(1.0, 0.095, 0.21), vec3(0.055, 0.968, 1.0), team);
        float wave = max(0.0, 1.0 - abs(abs(vWorld.z - vLocal.z) * 0.654 - uPhase * 6.4) * 0.87);
        float glow = 0.6 + 0.36 * wave + uKick * 0.21;
        float stand = min(length(uP1 - uv), length(uP2 - uv));
        float activeCell = 1.0 - step(0.87, min(length(uP1 - uv + vLocal.xz), length(uP2 - uv + vLocal.xz)));
        float face = 1.0 - smoothstep(0.692, 0.739, edge);
        float grain = hash(floor(uv * vec2(120.0, 245.0)));
        float hex = smoothstep(0.39, 0.48, hexGrid(uv * 10.0));
        vec3 paint = mix(lit * 0.72, lit, face) * (0.93 + 0.12 * grain + 0.10 * hex);
        paint += tint * (0.008 + 0.014 * wave + 0.014 * pow(edge / 0.75, 4.0));
        vec2 st = gl_FragCoord.xy / uResolution;
        st.y = 1.0 - st.y;
        st.x += 0.00068 * (grain - 0.5);
        float roughness = 0.47 + 0.82 * smoothstep(0.2, 2.3, stand);
        vec3 reflected = textureLod(uReflection, st, roughness).rgb;
        paint += min(reflected, vec3(2.4)) * mix(0.176, 0.131, team) * face;
        paint += tint * (exp(-7.0 * (0.755 - edge)) * 0.045 + 0.054 * activeCell);
        float corner = smoothstep(0.454, 0.474, d);
        float rail = line(edge - 0.716, 0.009 + 0.006 * corner, aa);
        float bracket = line(edge - 0.621, 0.009, aa) * smoothstep(0.41, 0.43, d);
        float tick = line(abs(d - 0.361), 0.019, aa) * line(edge - 0.683, 0.041, aa);
        float screw = 1.0 - smoothstep(0.012, 0.032, length(q - vec2(0.611)));
        float center = line(max(q.x, q.y) - 0.043, 0.007, aa);
        paint += glow * tint * (rail * (0.68 + 0.56 * corner) + tick * 0.72 + bracket * 0.23);
        paint += accent * (0.23 * screw + 0.09 * center + 0.12 * line(edge - 0.659, 0.005, aa));
        paint += accent * (0.16 + 0.3 * wave) * line(edge - 0.736, 0.005, aa);
        paint += accent * activeCell * (1.72 * rail + 0.79 * bracket + 0.89 * tick);
        paint += tint * 0.091 * exp(-stand * 1.8);
        paint *= (1.0 - 0.54 * exp(-3.7 * stand * stand));
        fragColor = vec4(paint, 1.0);
      }
    `, 'deckTile');

    // 5. Instanced PBR Paint Fixtures (stage/venue frames, plinth, speakers)
    this.pInstPaint = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=3) in vec4 aM0;
      layout(location=4) in vec4 aM1;
      layout(location=5) in vec4 aM2;
      layout(location=6) in vec4 aM3;
      layout(location=7) in vec3 aCol;
      uniform mat4 uVP;
      out vec3 vWorldPos, vWorldNorm, vCol;
      void main() {
        mat4 im = mat4(aM0, aM1, aM2, aM3);
        vec4 wp = im * vec4(aPos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(transpose(inverse(mat3(im))) * aNorm);
        vCol = aCol;
        gl_Position = uVP * wp;
      }
    `, PBR_GLSL + `
      in vec3 vWorldPos, vWorldNorm, vCol;
      uniform vec3 uCamPos;
      uniform float uSign, uWash0, uWash1;
      out vec4 fragColor;
      void main() {
        vec3 N = normalize(vWorldNorm);
        vec3 V = normalize(uCamPos - vWorldPos);
        vec3 lit = evalHemi(N, vec3(0.815, 0.823, 1.0), vec3(0.445, 0.296, 0.871), 1.52, vCol, 0.53);
        lit += evalDirLight(N, V, normalize(vec3(5.0 * uSign, 10.0, 4.0 * uSign)), vec3(1.0, 0.847, 0.716) * 2.17, vCol, 0.53, 0.38);
        lit += evalDirLight(N, V, normalize(vec3(-7.0 * uSign, 4.0, -6.0 * uSign)), vec3(0.392, 0.578, 1.0) * 1.62, vCol, 0.53, 0.38);
        lit += evalPointLight(vWorldPos, N, V, vec3(-3.0, 3.71, 4.0), vec3(0.0, 0.71, 1.0), uWash0, 9.0, vCol, 0.53, 0.38);
        lit += evalPointLight(vWorldPos, N, V, vec3(3.0, 3.71, -4.0), vec3(1.0, 0.015, 0.102), uWash1, 9.0, vCol, 0.53, 0.38);
        fragColor = vec4(lit, 1.0);
      }
    `, 'instPaint');

    // 6. Instanced Unlit HDR LEDs / Sparks / Corona
    this.pInstLed = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=3) in vec4 aM0;
      layout(location=4) in vec4 aM1;
      layout(location=5) in vec4 aM2;
      layout(location=6) in vec4 aM3;
      layout(location=7) in vec3 aCol;
      uniform mat4 uVP;
      out vec3 vCol;
      void main() {
        mat4 im = mat4(aM0, aM1, aM2, aM3);
        vCol = aCol;
        gl_Position = uVP * im * vec4(aPos, 1.0);
      }
    `, `
      in vec3 vCol;
      out vec4 fragColor;
      void main() { fragColor = vec4(vCol, 1.0); }
    `, 'instLed');

    // 7. Single-Mesh Steel (Barrier Casing)
    this.pSteel = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      uniform mat4 uVP, uModel;
      out vec3 vWorldPos, vWorldNorm;
      void main() {
        vec4 wp = uModel * vec4(aPos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(transpose(inverse(mat3(uModel))) * aNorm);
        gl_Position = uVP * wp;
      }
    `, PBR_GLSL + `
      in vec3 vWorldPos, vWorldNorm;
      uniform vec3 uCamPos, uColor;
      uniform float uSign, uWash0, uWash1, uRough, uMetal;
      out vec4 fragColor;
      void main() {
        vec3 N = normalize(vWorldNorm);
        vec3 V = normalize(uCamPos - vWorldPos);
        vec3 lit = evalHemi(N, vec3(0.815, 0.823, 1.0), vec3(0.445, 0.296, 0.871), 1.52, uColor, uMetal);
        lit += evalDirLight(N, V, normalize(vec3(5.0 * uSign, 10.0, 4.0 * uSign)), vec3(1.0, 0.847, 0.716) * 2.17, uColor, uMetal, uRough);
        lit += evalDirLight(N, V, normalize(vec3(-7.0 * uSign, 4.0, -6.0 * uSign)), vec3(0.392, 0.578, 1.0) * 1.62, uColor, uMetal, uRough);
        lit += evalPointLight(vWorldPos, N, V, vec3(-3.0, 3.71, 4.0), vec3(0.0, 0.71, 1.0), uWash0, 9.0, uColor, uMetal, uRough);
        lit += evalPointLight(vWorldPos, N, V, vec3(3.0, 3.71, -4.0), vec3(1.0, 0.015, 0.102), uWash1, 9.0, uColor, uMetal, uRough);
        fragColor = vec4(lit, 1.0);
      }
    `, 'steel');

    // 8. Single-Mesh Unlit HDR Neon
    this.pNeon = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      uniform mat4 uVP, uModel;
      void main() { gl_Position = uVP * uModel * vec4(aPos, 1.0); }
    `, `
      uniform vec3 uColor;
      out vec4 fragColor;
      void main() { fragColor = vec4(uColor, 1.0); }
    `, 'neon');

    // Common Combat Effect Vertex Shader
    const fxVert = `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=2) in vec2 aUv;
      uniform mat4 uView, uProj, uModel;
      out vec2 at;
      out float facing;
      out vec2 worldXZ;
      void main() {
        at = aUv;
        vec4 wp = uModel * vec4(aPos, 1.0);
        worldXZ = wp.xz;
        vec4 p = uView * wp;
        mat3 nMat = mat3(uView) * transpose(inverse(mat3(uModel)));
        facing = abs(dot(normalize(-p.xyz), normalize(nMat * aNorm)));
        gl_Position = uProj * p;
      }
    `;
    const hexGlsl = `
      vec3 honeycomb(vec2 p) {
        vec2 size = vec2(1.0, 1.732);
        vec2 a = mod(p, size) - size * 0.5, b = mod(p + size * 0.5, size) - size * 0.5;
        vec2 cell = dot(a, a) < dot(b, b) ? a : b;
        vec2 q = abs(cell);
        float edge = max(q.x, dot(q, vec2(0.5, 0.866)));
        return vec3(p - cell, smoothstep(0.423, 0.5, edge));
      }
    `;

    // 9. Bastion Bass Drum Skin
    this.pBassDrum = createProgram(gl, fxVert, `
      in vec2 at;
      uniform float uP0;
      out vec4 fragColor;
      void main() {
        vec2 p = (at - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float radial = abs(r - fract(uP0));
        float sweep = exp(-19.0 * radial);
        float hub = exp(-20.0 * abs(r - 0.28));
        float ring = 1.0 - smoothstep(0.018, 0.04, abs(r - 0.75));
        vec3 c = vec3(0.064, 0.019, 0.047) + vec3(1.0, 0.154, 0.002) * (0.1 + 1.52 * sweep + 0.36 * ring);
        c += vec3(2.0, 1.16, 0.22) * (hub + smoothstep(0.89, 1.0, r));
        fragColor = vec4(c, 0.89);
      }
    `, 'bassDrum');

    // 10. Light Pool (Contact shadows & floor glows)
    this.pLightPool = createProgram(gl, fxVert, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uP0;
      out vec4 fragColor;
      void main() {
        float falloff = max(0.0, 1.0 - length(at - 0.5) * 2.0);
        fragColor = vec4(uColor, falloff * falloff * uP0);
      }
    `, 'lightPool');

    // 11. Player Ground Dial
    this.pDial = createProgram(gl, fxVert, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uTime, uP0, uP1, uP2;
      out vec4 fragColor;
      void main() {
        vec2 p = (at - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x) / 6.2831853;
        float aa = max(0.007, fwidth(r) * 0.76);
        float narrow = 1.0 - smoothstep(0.009, 0.009 + aa, abs(r - 0.735));
        float arc = step(0.11, fract(4.0 * a + 0.5 * uTime));
        float band = 1.0 - smoothstep(0.022, 0.022 + aa, abs(r - 0.813));
        float tach = step(0.28, fract(40.0 * a));
        float rim = 1.0 - smoothstep(0.024, 0.024 + aa, abs(r - 0.93));
        vec3 c = uColor * (narrow * 0.86 + arc * band * 2.24);
        vec3 accent = mix(vec3(1.0, 0.45, 0.018), uColor, uP2);
        c += accent * step(fract(a - 0.25), uP1) * tach * rim * 2.35;
        c += uColor * exp(-abs(r - 0.786) * 15.0) * 0.25;
        fragColor = vec4(c * uP0, 1.0);
      }
    `, 'dial');

    // 12. Reflect Dome Honeycomb Shell
    this.pShell = createProgram(gl, fxVert, hexGlsl + `
      in vec2 at;
      in float facing;
      uniform vec3 uColor;
      uniform float uP0, uP1;
      out vec4 fragColor;
      void main() {
        vec3 cell = honeycomb(at * vec2(31.0, 15.0));
        float edge = pow(max(0.0, 1.0 - facing), 2.6);
        float pulse = pow(0.5 + 0.5 * sin(21.0 * at.y - 4.0 * uP1), 16.0);
        vec3 c = uColor * (0.04 + edge * 1.37 + cell.z * (0.26 + 0.61 * edge) + pulse * 0.19);
        fragColor = vec4(c * uP0, 1.0);
      }
    `, 'shell');

    // 13. Curved Hex Barrier Shield (with HP bar & damage ripple)
    this.pShield = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=2) in vec2 aUv;
      uniform mat4 uView, uProj, uModel;
      out vec2 at;
      void main() {
        at = aUv;
        vec4 localP = vec4(aPos.xy, 0.14 - aPos.x * aPos.x * 0.42, 1.0);
        gl_Position = uProj * uView * uModel * localP;
      }
    `, hexGlsl + `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uTime, uP0, uP1, uP2;
      out vec4 fragColor;
      void main() {
        float hp = uP1, flash = uP2;
        vec2 q = abs(at - 0.5) * 2.0;
        float d = max(max(q.x, q.y), q.x + q.y - 0.76);
        if (d > 0.99) discard;
        vec3 cell = honeycomb((at - 0.5) * vec2(8.0, 7.0));
        float noise = fract(sin(dot(cell.xy, vec2(46.3, 136.76))) * 951.13);
        float hit = exp(-19.0 * abs(length(q) - 1.51 * (1.0 - flash))) * flash;
        float broken = step(hp, noise * 0.78) * step(d, 0.85);
        float sweep = pow(0.5 + 0.5 * sin(at.y * 5.9 - uTime * 4.0), 10.0);
        float scan = sin(145.0 * at.y - uTime * 4.0) * 0.035;
        float outline = smoothstep(0.91, 0.965, d);
        float frame = 1.0 - smoothstep(0.01, 0.045, abs(d - 0.85));
        float edge = smoothstep(0.65, 1.0, d);
        float grid = cell.z * (0.29 + 0.61 * edge + 0.23 * sweep);
        vec3 c = uColor * (0.14 + 0.09 * noise + 0.26 * sweep + scan + edge * 0.6 + grid + 1.56 * outline + 0.61 * frame);
        c += vec3(0.68, 0.92, 1.0) * outline * 0.48;
        c += hit * vec3(1.7) + flash * uColor * (0.39 + 0.38 * noise);
        float alpha = 0.42 + 0.45 * edge + 0.44 * grid + hit;
        float badge = abs(q.x + q.y - 0.25);
        if (badge < 0.044) { c += uColor * 1.4; alpha = 0.94; }
        if (abs(at.y - 0.868) < 0.029 && q.x < 0.55) {
          float fill = step(q.x, 0.55 * hp) * step(0.104, fract((at.x - 0.5) * 16.0 + 0.55));
          c = vec3(0.018, 0.018, 0.044) + fill * (uColor + vec3(0.7));
          alpha = 0.98;
        }
        fragColor = vec4(c * uP0, clamp(alpha, 0.0, 1.0) * (1.0 - broken * 0.83));
      }
    `, 'shield');

    // 14. Shockwave Curved Pressure Curtain
    this.pPressure = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=2) in vec2 aUv;
      uniform mat4 uView, uProj, uModel;
      out vec2 at;
      void main() {
        at = aUv;
        vec4 lp = vec4(aPos.x * 1.54, aPos.y * 1.22, aPos.x * aPos.x * 2.9, 1.0);
        gl_Position = uProj * uView * uModel * lp;
      }
    `, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uP0, uP1;
      out vec4 fragColor;
      void main() {
        float x = (at.x - 0.5) * 2.0;
        float y = at.y;
        float envelope = max(0.0, 1.0 - x * x);
        float line = 0.08 + 0.16 * envelope;
        float freq = abs(sin(x * 12.6 + uP1 * 1.6));
        float wave = line + envelope * (0.08 + 0.18 * freq + 0.32 * pow(freq, 8.0));
        float rib = step(0.22, fract(at.x * 21.0));
        float level = (floor(at.x * 21.0) + 0.5) / 21.0;
        float peak = (0.25 + 0.39 * abs(sin(level * 24.0 + uP1 * 8.0))) * envelope;
        float bar = (1.0 - smoothstep(peak, peak + 0.025, y - line)) * step(line, y) * rib;
        float crest = 1.0 - smoothstep(0.025, 0.025 + max(0.01, 0.63 * fwidth(wave)), abs(y - wave));
        float trailing = exp(-15.0 * abs(y - wave));
        vec3 color = mix(vec3(1.0, 0.055, 0.004), uColor, smoothstep(0.05, 0.51, y));
        vec3 c = color * (bar * 0.81 + trailing * 0.79 + 0.36 * exp(-4.0 * y));
        c += vec3(2.7, 1.35, 0.39) * crest + color * 1.86 * exp(-65.0 * abs(y - line));
        fragColor = vec4(c * uP0 * smoothstep(0.0, 0.25, envelope), 1.0);
      }
    `, 'pressure');

    // 15. Railgun Halo Beam
    this.pHaloBeam = createProgram(gl, fxVert, `
      in vec2 at;
      in float facing;
      uniform vec3 uColor;
      out vec4 fragColor;
      void main() {
        float intensity = 0.6 + 0.43 * pow(max(facing, 0.0), 3.0);
        fragColor = vec4(uColor, intensity * (0.32 + at.y * 0.6));
      }
    `, 'haloBeam');

    // 16. Hazard & Boom Pillar
    this.pPillar = createProgram(gl, fxVert, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uP0, uP1, uP2;
      out vec4 fragColor;
      void main() {
        float ring = fract(at.x * 12.0);
        float bolt = pow(0.5 + 0.5 * cos(at.x * 50.265 + sin(uP2 * 6.0 + at.y * 6.0) * 2.0), 8.0);
        float pillar = smoothstep(0.81, 0.95, ring);
        float bright = (0.07 + 0.67 * bolt + 0.81 * pillar) * pow(max(0.0, 1.0 - at.y), 1.86);
        float flash = pow(0.5 + 0.5 * cos(at.y * 9.0 + uP2 * 9.0), 9.0);
        vec3 c = mix(uColor, vec3(1.0, 0.017, 0.21), uP1 * 0.72);
        fragColor = vec4(c, (bright + flash * 0.15) * (1.0 - at.y) * uP0);
      }
    `, 'pillar');

    // 17. Hazard Warning Reticle
    this.pReticle = createProgram(gl, fxVert, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uP1;
      out vec4 fragColor;
      void main() {
        vec2 p = (at - 0.5) * 2.0;
        float a = atan(p.y, p.x) / 6.2831853;
        float r = length(p);
        float notch = step(0.16, fract(12.0 * a));
        float bracket = step(0.29, fract(4.0 * a));
        float scale = 0.92 - 0.85 * uP1;
        float reticle = step(abs(r - 0.88), 0.065) * notch + step(abs(r - 0.66), 0.031) * bracket;
        float warning = step(abs(p.x), 0.061) * max(step(abs(p.y - 0.081), 0.23), step(abs(p.y + 0.294), 0.067));
        vec3 c = uColor * (reticle + 0.82 * step(abs(r - scale), 0.025));
        fragColor = vec4(c * 1.81 + vec3(1.0, 0.76, 0.67) * warning * 1.93, 1.0);
      }
    `, 'reticle');

    // 18. Ground Blast Ring
    this.pBlast = createProgram(gl, fxVert, `
      in vec2 at, worldXZ;
      uniform vec3 uColor;
      uniform float uP0;
      out vec4 fragColor;
      void main() {
        vec2 edge = vec2(3.825, 7.65) - abs(worldXZ);
        float fade = smoothstep(-0.08, 0.24, min(edge.x, edge.y));
        vec2 p = (at - 0.5) * 2.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float rim = 1.0 - smoothstep(0.018, 0.052, abs(r - 0.82));
        float inner = 1.0 - smoothstep(0.006, 0.029, abs(r - 0.67));
        float brush = 0.47 + 0.53 * smoothstep(0.0, 0.48, sin(7.0 * a + sin(12.0 * a)));
        vec3 c = uColor * (rim * 2.7 + inner * 1.6 + 0.6 * exp(-19.0 * abs(r - 0.77))) * brush;
        fragColor = vec4(c * uP0 * fade, 1.0);
      }
    `, 'blast');

    // 19. Star Flare
    this.pFlare = createProgram(gl, fxVert, `
      in vec2 at;
      uniform vec3 uColor;
      uniform float uP0;
      out vec4 fragColor;
      void main() {
        vec2 p = abs((at - 0.5) * 2.0);
        float r = length(p);
        float rays = exp(-p.y * 76.0 - p.x * 2.0) + exp(-p.x * 87.0 - p.y * 4.0);
        float core = pow(max(0.0, 1.0 - r * 3.8), 2.0);
        vec3 c = uColor * (exp(-6.0 * r) + rays * 3.0) + vec3(3.0) * core;
        fragColor = vec4(c * uP0, 1.0);
      }
    `, 'flare');

    // 20. Venue Volumetric Spotlight Beam
    this.pSpotBeam = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=2) in vec2 aUv;
      uniform mat4 uView, uProj, uModel;
      out float distanceAlong, density;
      void main() {
        vec4 p = uView * uModel * vec4(aPos, 1.0);
        mat3 nMat = mat3(uView) * transpose(inverse(mat3(uModel)));
        density = clamp(dot(normalize(-p.xyz), normalize(nMat * aNorm)), 0.0, 1.0);
        distanceAlong = aUv.y;
        gl_Position = uProj * p;
      }
    `, `
      in float distanceAlong, density;
      uniform vec3 uColor;
      uniform float uP0;
      out vec4 fragColor;
      void main() {
        float d = max(0.0, distanceAlong);
        float falloff = pow(max(0.0, 1.0 - d), 1.19) * (0.28 + 0.19 * uP0) + 0.72 * exp(-21.0 * d);
        float filament = pow(clamp(density, 0.0, 1.0), 29.0) * 0.36;
        fragColor = vec4(uColor * falloff * (density * density + filament), 1.0);
      }
    `, 'spotBeam');

    // 21. Venue 3-Tier Audience Stands
    const panelVert = `
      layout(location=0) in vec3 aPos;
      layout(location=2) in vec2 aUv;
      uniform mat4 uVP, uModel;
      out vec2 at;
      void main() { at = aUv; gl_Position = uVP * uModel * vec4(aPos, 1.0); }
    `;
    this.pStands = createProgram(gl, panelVert, `
      in vec2 at;
      uniform float uClock, uKick;
      out vec4 fragColor;
      float noise(vec2 p) { return fract(52.982 * fract(dot(p, vec2(0.06711, 0.00584)))); }
      void main() {
        float a = at.x * 6.2831853;
        float side = sin(a);
        float along = at.y;
        vec3 zone = mix(vec3(0.01, 0.26, 1.0), vec3(0.96, 0.014, 0.23), smoothstep(-0.43, 0.39, side));
        vec3 led = mix(zone, vec3(0.36, 0.07, 0.95), 0.48 + 0.29 * cos(a * 16.0));
        vec3 c = vec3(0.003, 0.002, 0.016) + led * 0.029;
        float row = fract(along * 3.0);
        float section = fract(at.x * 48.0);
        vec2 uv = at * vec2(816.0, 55.0);
        vec2 cell = floor(uv), p = fract(uv);
        float h = noise(cell), g = noise(cell.yx + 13.0);
        float intensity = sin(uClock * (1.0 + h * 2.0) + g * 6.28);
        p -= vec2(0.25 + 0.45 * h, 0.23 + 0.37 * g);
        p.x += p.y * (g - 0.5 + sin(uClock * 2.8 + g * 9.0 + at.x * 78.0) * 0.39);
        vec3 bulb = mix(led, zone, h);
        if (g > 0.68) bulb = mix(vec3(0.06, 0.9, 1.0), vec3(1.0, 0.11, 0.39), step(0.5, h));
        if (h > 0.89) bulb = vec3(0.75, 0.84, 1.0);
        if (row < 0.76 && section > 0.06) {
          float glow = exp(-9.0 * length(p * vec2(1.0, 0.61)));
          float spot = 1.0 - smoothstep(0.048, 0.17, length(p * vec2(1.0, 0.41)));
          c += (spot + glow * 1.22) * bulb * (0.18 + uKick * 0.23 + h * h * 1.37) * (0.62 + 0.57 * intensity);
        }
        if (row > 0.76) {
          c *= 0.54;
          c += led * (0.43 + 0.25 * uKick) * step(0.812, row) * step(row, 0.84);
          c += led * 0.26 * step(0.966, row);
          float stripe = abs(fract(at.x * 280.0 + (row - 0.86) * 3.0 + uClock * 0.42) - 0.5);
          c += led * 0.28 * step(0.865, row) * step(row, 0.933) * step(0.28, stripe) * step(0.22, section);
        }
        c *= smoothstep(0.03, 0.39, along) * (0.15 + 0.44 * smoothstep(0.16, 0.61, abs(side)));
        float flare = max(0.0, sin(a * 64.0 + uClock * 0.82));
        c += led * (0.012 + 0.091 * pow(flare, 18.0) * exp(-abs(row - 0.82) * 11.0));
        c *= 0.74 + 0.26 * smoothstep(0.03, 0.47, abs(side));
        fragColor = vec4(c, 1.0);
      }
    `, 'stands');

    // 22. Venue Pit Mist
    this.pMist = createProgram(gl, panelVert, `
      in vec2 at;
      uniform float uClock, uKick;
      out vec4 fragColor;
      float hash(vec2 p) { return fract(52.982 * fract(dot(p, vec2(0.06711, 0.00584)))); }
      float cloud(vec2 p) {
        vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        vec2 i = floor(p);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec2 p = (at - 0.5) * 27.0;
        float h = cloud(p * 0.54 + uClock * 0.045) + 0.45 * cloud(p * 1.24 - uClock * 0.1) + 0.22 * cloud(p * 3.2);
        vec3 glow = mix(vec3(0.31, 0.03, 0.51), vec3(0.0, 0.2, 0.5), smoothstep(-5.0, 4.0, p.y));
        vec3 c = vec3(0.004, 0.002, 0.019) + glow * h * h * (0.095 + uKick * 0.033);
        fragColor = vec4(c, 1.0);
      }
    `, 'mist');

    // 23. Venue Audio-Reactive EQ Towers (54 instances)
    this.pEqTower = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=1) in vec3 aNorm;
      layout(location=2) in vec2 aUv;
      layout(location=3) in vec4 aM0;
      layout(location=4) in vec4 aM1;
      layout(location=5) in vec4 aM2;
      layout(location=6) in vec4 aM3;
      layout(location=7) in vec3 aHue;
      layout(location=8) in vec2 aInfo;
      uniform mat4 uVP;
      out vec3 vColor;
      out vec2 at, vData;
      out float vSide;
      void main() {
        mat4 im = mat4(aM0, aM1, aM2, aM3);
        at = aUv; vData = aInfo; vColor = aHue;
        vSide = abs(aNorm.y) > 0.1 ? 0.0 : abs(aNorm.z) > 0.1 ? 0.58 : 1.0;
        gl_Position = uVP * im * vec4(aPos, 1.0);
      }
    `, `
      in vec3 vColor;
      in vec2 at, vData;
      in float vSide;
      uniform float uClock, uKick;
      uniform float uBands[12];
      out vec4 fragColor;
      void main() {
        float p = vData.x;
        float env = 0.44 + 0.11 * cos(uClock * 2.0 + p) + 0.075 * sin(p * 4.1 - uClock * 3.4);
        int bi = clamp(int(vData.y), 0, 11);
        float energy = uBands[bi] * 0.43 + uKick * (0.11 + 0.061 * sin(p));
        float level = clamp(env + energy, 0.13, 0.953);
        float line = floor(at.y * 32.0);
        vec3 hue = mix(vColor, vec3(0.21, 0.032, 0.88), 0.52);
        vec3 c = vec3(0.005, 0.004, 0.015);
        float mask = step(0.077, at.x) * step(at.x, 0.923) * step(0.16, fract(at.y * 32.0));
        float pulse = 1.0 - smoothstep(0.0, 0.1, abs(line / 32.0 - level));
        float led = step(line, floor(level * 32.0));
        c += hue * step(0.975, at.x) * 0.094;
        float pixel = smoothstep(0.09, 0.24, at.x) * smoothstep(0.09, 0.24, 1.0 - at.x);
        vec3 lit = mix(hue, vColor, at.y) * (0.099 + 0.44 * at.y * at.y + 0.47 * pulse);
        c += mask * vSide * (hue * 0.038 + led * lit) * (0.7 + 0.3 * pixel);
        c += vSide * 0.09 * vColor * exp(-7.0 * abs(at.y - level));
        c += mask * vSide * step(abs(line - floor(level * 32.0)), 0.1) * vColor * 0.92;
        c += 0.055 * vColor * step(0.96, at.x) * vSide * step(0.5, fract(at.y * 8.0));
        c *= mix(0.09, 1.0, smoothstep(0.04, 0.35, at.y)) * 0.7;
        fragColor = vec4(c, 1.0);
      }
    `, 'eqTower');

    // 24. Venue Speaker VU Faceplates (6 instances)
    this.pSpeakerMeter = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      layout(location=2) in vec2 aUv;
      layout(location=3) in vec4 aM0;
      layout(location=4) in vec4 aM1;
      layout(location=5) in vec4 aM2;
      layout(location=6) in vec4 aM3;
      layout(location=7) in vec3 aTint;
      uniform mat4 uVP;
      out vec2 st;
      out vec3 vTint;
      void main() {
        mat4 im = mat4(aM0, aM1, aM2, aM3);
        vTint = aTint;
        st = (aUv - 0.5) * 2.0;
        vec3 p = aPos;
        p.z += 0.132 * (1.0 - smoothstep(0.21, 0.48, length(st)));
        gl_Position = uVP * im * vec4(p, 1.0);
      }
    `, `
      in vec2 st;
      in vec3 vTint;
      uniform float uClock, uKick;
      uniform float uBands[12];
      out vec4 fragColor;
      float segment(vec2 p, vec2 a, vec2 b) {
        vec2 ab = b - a;
        return length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
      }
      void main() {
        float r = length(st);
        float theta = atan(st.y, st.x) / 6.2831853 + 0.5;
        float angle = fract(theta * 48.0);
        int bi = clamp(int(mod(floor(theta * 48.0), 12.0)), 0, 11);
        float power = clamp(uBands[bi] + uKick * 0.32, 0.0, 1.0);
        float gate = step(0.18, angle) * step(angle, 0.86);
        float chase = fract(theta * 4.0 + uClock * 0.38);
        float activeArc = step(0.3, chase);
        float rim = smoothstep(0.69, 0.726, r) * (1.0 - smoothstep(0.747 + 0.086 * power, 0.76 + 0.086 * power, r));
        float ring = gate * rim * (0.32 + 0.65 * power) * (0.38 + 0.62 * activeArc);
        ring += 0.39 * (1.0 - smoothstep(0.007, 0.018, abs(r - 0.876))) * step(0.6, chase);
        vec2 p = st;
        p.x = abs(p.x);
        if (st.x < 0.0) p.y = -p.y;
        float d = min(segment(p, vec2(0.0), vec2(0.063, 0.124)), segment(p, vec2(0.063, 0.124), vec2(0.138, 0.0)));
        d = min(d, segment(p, vec2(0.138, 0.0), vec2(0.23, 0.0)));
        float pulse = 1.0 - smoothstep(0.018, 0.038, d);
        vec3 c = vTint * (ring + pulse * (0.51 + 0.84 * uKick) + 0.104 * exp(-d * 11.0));
        c += vTint * exp(-abs(r - 0.77) * 18.0) * 0.085 * (1.0 + uKick);
        fragColor = vec4(c, 1.0);
      }
    `, 'speakerMeter');

    // 25. Venue Air Motes (760 points)
    this.pAirMotes = createProgram(gl, `
      layout(location=0) in vec3 aPos;
      uniform mat4 uView, uProj;
      uniform float uClock, uKick, uSlotSign;
      out vec3 vHue;
      void main() {
        vec3 p = aPos;
        p.x += 0.27 * sin(uClock + p.y);
        p.y = mod(p.y + uClock * (0.24 + 0.08 * sin(p.z)), 12.0) - 5.0;
        vec3 wp = vec3(p.x * uSlotSign, p.y, p.z * uSlotSign);
        vec4 mv = uView * vec4(wp, 1.0);
        vHue = mix(vec3(1.0, 0.028, 0.29), vec3(0.04, 0.58, 1.0), smoothstep(-7.0, 5.0, p.z));
        vHue *= 0.72 + 0.45 * sin(p.x * 6.0 + uClock * 2.6) + uKick * 0.26;
        gl_Position = uProj * mv;
        gl_PointSize = clamp((34.0 + 24.0 * sin(p.z * 6.0)) / max(0.5, -mv.z), 1.0, 5.0);
      }
    `, `
      in vec3 vHue;
      out vec4 fragColor;
      void main() {
        float k = max(0.0, 1.0 - length(gl_PointCoord - 0.5) * 2.0);
        fragColor = vec4(vHue, k * k);
      }
    `, 'airMotes');

    // 26. FaceOff 2-Color Screen-Print Backdrop
    const fsTriVert = `
      out vec2 tex;
      void main() {
        vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
        tex = p * 0.5 + 0.5;
        gl_Position = vec4(p, 0.0, 1.0);
      }
    `;
    this.pFaceOffPrint = createProgram(gl, fsTriVert, `
      in vec2 tex;
      uniform float uTime, uOutcome;
      uniform vec2 uSize;
      out vec4 fragColor;
      float hash(vec2 p) { return fract(52.982 * fract(dot(p, vec2(0.06711, 0.00584)))); }
      float streak(vec2 p, float velocity) {
        p.y += 0.067 * p.x;
        p *= vec2(0.0018, 0.37);
        float lean = hash(vec2(7.0, floor(p.y)));
        p.x -= uTime * velocity * (lean + 0.32) + lean * 14.0;
        vec2 id = floor(p);
        vec2 sub = fract(p);
        return step(0.854, hash(id)) * step(0.42, sub.y) * (0.15 + 0.85 * smoothstep(0.21, 0.99, sub.x));
      }
      void main() {
        vec2 p = (tex - 0.5) * uSize;
        float y = p.y;
        float split = p.x - 0.241 * y;
        float edge = abs(split);
        float side = step(0.0, split);
        if (uOutcome < 0.0) side = 1.0 - side;
        vec3 ink = vec3(0.003, 0.002, 0.016);
        vec3 paper = mix(vec3(0.003, 0.48, 0.93), vec3(0.98, 0.009, 0.109), side);
        vec3 highlight = mix(vec3(0.14, 1.0, 1.0), vec3(1.0, 0.17, 0.22), side);
        vec3 dark = mix(vec3(0.007, 0.052, 0.23), vec3(0.24, 0.001, 0.063), side);
        vec2 local = vec2(abs(p.x) - 372.0, y - 42.0);
        float dist = length(local * vec2(0.93, 1.0));
        float aura = max(0.0, 1.0 - dist / 560.0);
        float a = atan(local.y, local.x);
        vec3 color = mix(ink, dark, aura);
        color += paper * pow(aura, 1.44) * 1.18;
        vec2 slant = vec2(split, p.y - 0.106 * p.x);
        float dots = 1.0 - smoothstep(0.27, 0.4, length(fract(slant * 0.153) - 0.5));
        color *= 1.0 - dots * clamp(0.82 - 1.46 * aura, 0.0, 0.94);
        float speed = streak(vec2(split, y), 0.44);
        float s = abs(split + (0.78 + side * 0.15) * y);
        float longMark = step(290.0, s) * step(s, 408.0) + 0.5 * step(434.0, s) * step(s, 464.0);
        color += 0.16 * paper * longMark;
        float hatch = step(0.79, fract(s * 0.064));
        color += 0.36 * hatch * paper * step(458.0, s) * step(s, 527.0);
        float dial = abs(dist - 294.0);
        color += 0.29 * highlight * (1.0 - smoothstep(1.0, 2.0, dial)) * step(0.59, sin(a * 5.0 + uTime * 0.16));
        color += 0.42 * paper * step(0.52, fract(a * 28.65)) * (1.0 - smoothstep(6.0, 7.0, abs(dist - 280.0)));
        color += speed * highlight * (0.17 + aura);
        float grain = hash(floor(p));
        float cut = hash(vec2(14.0, floor((y - 0.07 * p.x) * 0.08)));
        float tear = edge + 74.0 * pow(cut, 16.0) + grain * 4.0;
        color *= 0.16 + 0.84 * smoothstep(4.0, 105.0, tear);
        color += paper * (1.0 - smoothstep(1.0, 4.0, abs(tear - 18.0))) * 0.91;
        color += highlight * (1.0 - smoothstep(0.5, 2.5, abs(tear - 27.0))) * 0.6;
        color += ink + paper * 0.01;
        color *= 0.24 + 0.76 * smoothstep(-351.0, -24.0, y);
        color *= 1.0 - 0.92 * smoothstep(171.0, 423.0, y);
        color *= 0.91 + 0.19 * grain;
        if (uOutcome != 0.0) {
          color *= 1.0 - smoothstep(-28.0, 115.0, split) * 0.82;
          color += vec3(0.034, 0.002, 0.073) * smoothstep(0.0, 275.0, split);
        }
        fragColor = vec4(color, 1.0);
      }
    `, 'faceoffPrint');

    // 27. Post-Processing: Dual-Filter Bloom Reduce / Spread / Finish
    this.pPostReduce = createProgram(gl, fsTriVert, `
      in vec2 tex;
      uniform sampler2D uSource;
      uniform vec2 uPixel;
      uniform int uBright;
      uniform float uCutoff;
      out vec4 fragColor;
      vec3 sampleAt(vec2 offset) {
        vec3 c = min(vec3(12.0), texture(uSource, tex + offset * uPixel).rgb);
        float peak = max(max(c.r, c.g), c.b);
        return uBright != 0 ? c * smoothstep(uCutoff * 0.62, uCutoff * 1.85, peak) : c;
      }
      void main() {
        vec3 c = sampleAt(vec2(0.0)) * 4.0;
        c += sampleAt(vec2(-1.0, -1.0)) + sampleAt(vec2(-1.0, 1.0));
        c += sampleAt(vec2(1.0, 1.0)) + sampleAt(vec2(1.0, -1.0));
        fragColor = vec4(c * 0.125, 1.0);
      }
    `, 'postReduce');

    this.pPostSpread = createProgram(gl, fsTriVert, `
      in vec2 tex;
      uniform sampler2D uSource, uDetail;
      uniform vec2 uPixel;
      out vec4 fragColor;
      vec3 tap(float x, float y) { return texture(uSource, tex + uPixel * vec2(x, y)).rgb; }
      void main() {
        vec3 h = tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, 2.0) + tap(0.0, -2.0);
        h += (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(1.0, 1.0) + tap(-1.0, 1.0)) * 2.0;
        fragColor = vec4(0.37 * texture(uDetail, tex).rgb + 0.72 * h / 12.0, 1.0);
      }
    `, 'postSpread');

    this.pPostFinish = createProgram(gl, fsTriVert, `
      in vec2 tex;
      uniform sampler2D uFrame, uBloom;
      uniform float uImpact, uStrength;
      out vec4 fragColor;
      vec3 linToSrgb(vec3 c) {
        vec3 lo = c * 12.92;
        vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
        return mix(lo, hi, step(vec3(0.0031308), c));
      }
      void main() {
        vec2 uv = tex - 0.5;
        float r = dot(uv, uv);
        vec2 offset = uv * (r * uImpact * 0.012);
        vec3 c = texture(uFrame, tex).rgb;
        if (uImpact > 0.02) {
          c.r = texture(uFrame, tex + offset).r;
          c.b = texture(uFrame, tex - offset).b;
        }
        c += texture(uBloom, tex).rgb * uStrength;
        c *= 1.0 - smoothstep(0.09, 0.53, r) * 0.55;
        c = max(c, vec3(0.0));
        c = c * (1.38 + 1.84 * c) / (1.0 + c * (1.34 + 1.77 * c));
        c = linToSrgb(c);
        float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
        c += (grain - 0.5) * 0.011;
        fragColor = vec4(c, 1.0);
      }
    `, 'postFinish');
  }

  // --- Execute One Frame From Blood's Binary Float32 Command Buffer ---

  renderFrame(frameF32, freqBands) {
    const gl = this.gl;
    if (!frameF32 || frameF32.length < HEADER_FLOATS) return;

    const mode = frameF32[0]; // 0 = Arena, 1 = FaceOff
    const view = frameF32.subarray(1, 17);
    const proj = frameF32.subarray(17, 33);
    const reflView = frameF32.subarray(33, 49);
    const reflProj = frameF32.subarray(49, 65);
    const camX = frameF32[65], camY = frameF32[66], camZ = frameF32[67];
    const time = frameF32[68];
    const kick = frameF32[69];
    const phaseOrOutcome = frameF32[70];
    const shakeAmp = frameF32[71];
    const slot = frameF32[72] > 0.5 ? 1 : 0;
    const p1x = frameF32[73], p1z = frameF32[74], p2x = frameF32[75], p2z = frameF32[76];
    const bloomStrength = frameF32[77];
    const foW = frameF32[78], foH = frameF32[79];
    const wash0 = frameF32[80], wash1 = frameF32[81];
    const drawCount = frameF32[96] | 0;
    const sparkCount = frameF32[97] | 0;
    const cbeamCount = frameF32[98] | 0;
    const csparkCount = frameF32[99] | 0;

    const sign = slot ? -1 : 1;
    const bands = freqBands && freqBands.length >= 12 ? freqBands : this._zeroBands || (this._zeroBands = new Float32Array(12));

    // Upload dynamic instance buffers (sparks, corona beams, corona sparks) once per frame
    const drawBase = HEADER_FLOATS;
    const sparkBase = drawBase + drawCount * DRAW_STRIDE;
    const cbeamBase = sparkBase + sparkCount * INST_STRIDE;
    const csparkBase = cbeamBase + cbeamCount * INST_STRIDE;
    if (sparkCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynSparks.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frameF32.subarray(sparkBase, sparkBase + sparkCount * INST_STRIDE));
    }
    if (cbeamCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynCBeams.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frameF32.subarray(cbeamBase, cbeamBase + cbeamCount * INST_STRIDE));
    }
    if (csparkCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynCSparks.vbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, frameF32.subarray(csparkBase, csparkBase + csparkCount * INST_STRIDE));
    }

    // Light VP for directional shadow map (Arena only)
    const lightVP = mode < 0.5
      ? mulMat4(makeOrtho(-9, 9, -9, 9, 0.5, 29), makeLookAt(5 * sign, 10, 4 * sign, 0, 0, 0))
      : MAT_IDENTITY;

    if (mode < 0.5) {
      // PASS 1: Directional Shadow Map (Fighters)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.colorMask(false, false, false, false);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.pShadow.prog);
      gl.uniformMatrix4fv(this.pShadow.u.uLightVP, false, lightVP);
      for (let i = 0; i < drawCount; i++) {
        const o = drawBase + i * DRAW_STRIDE;
        if (((frameF32[o + 2] | 0) & 2) === 0) continue;
        const m = this.meshes.get(frameF32[o + 1] | 0);
        if (!m) continue;
        tmpMat.set(frameF32.subarray(o + 3, o + 19));
        gl.uniformMatrix4fv(this.pShadow.u.uModel, false, tmpMat);
        gl.bindVertexArray(m.vao);
        gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
      }
      gl.colorMask(true, true, true, true);

      // PASS 2: Planar Deck Reflection (Layer-1 objects only, mirrored camera)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reflTarget.fbo);
      gl.viewport(0, 0, this.reflTarget.w, this.reflTarget.h);
      gl.clearColor(0.003, 0.002, 0.016, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this._drawStream(
        frameF32, drawBase, drawCount, reflView, reflProj,
        camX, 0.12 - camY, camZ, time, mode, sign, wash0, wash1, lightVP, true,
      );
      gl.bindTexture(gl.TEXTURE_2D, this.reflTarget.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    // PASS 3: Main MSAA HDR Scene Pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.viewport(0, 0, this.bufW, this.bufH);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clearColor(0.003, 0.002, 0.016, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (mode > 0.5) {
      // FaceOff 2-color screen print backdrop
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.pFaceOffPrint.prog);
      gl.uniform1f(this.pFaceOffPrint.u.uTime, time);
      gl.uniform1f(this.pFaceOffPrint.u.uOutcome, phaseOrOutcome);
      gl.uniform2f(this.pFaceOffPrint.u.uSize, foW, foH);
      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      this._drawStream(
        frameF32, drawBase, drawCount, view, proj,
        camX, camY, camZ, time, mode, sign, wash0, wash1, lightVP, false,
      );
    } else {
      const vp = mulMat4(proj, view);
      const vSlot = this.venueSlots[slot];

      // 3a. Audience Stands (BackSide cylinder) & Pit Mist
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.FRONT);
      const bowl = this.meshes.get(MESH_AUDIENCE_BOWL);
      gl.useProgram(this.pStands.prog);
      gl.uniformMatrix4fv(this.pStands.u.uVP, false, vp);
      gl.uniformMatrix4fv(this.pStands.u.uModel, false, BOWL_MAT[slot]);
      gl.uniform1f(this.pStands.u.uClock, time);
      gl.uniform1f(this.pStands.u.uKick, kick);
      gl.bindVertexArray(bowl.vao);
      gl.drawElements(gl.TRIANGLES, bowl.count, gl.UNSIGNED_INT, 0);

      gl.cullFace(gl.BACK);
      const mistPlane = this.meshes.get(MESH_PLANE_XZ);
      gl.useProgram(this.pMist.prog);
      gl.uniformMatrix4fv(this.pMist.u.uVP, false, vp);
      gl.uniformMatrix4fv(this.pMist.u.uModel, false, MIST_MAT[slot]);
      gl.uniform1f(this.pMist.u.uClock, time);
      gl.uniform1f(this.pMist.u.uKick, kick);
      gl.bindVertexArray(mistPlane.vao);
      gl.drawElements(gl.TRIANGLES, mistPlane.count, gl.UNSIGNED_INT, 0);

      // 3b. 50 Deck Tiles (reflective neon carbon-hex deck)
      gl.useProgram(this.pDeckTile.prog);
      gl.uniformMatrix4fv(this.pDeckTile.u.uVP, false, vp);
      gl.uniformMatrix4fv(this.pDeckTile.u.uLightVP, false, lightVP);
      gl.uniform3f(this.pDeckTile.u.uCamPos, camX, camY, camZ);
      gl.uniform2f(this.pDeckTile.u.uP1, p1x, p1z);
      gl.uniform2f(this.pDeckTile.u.uP2, p2x, p2z);
      gl.uniform2f(this.pDeckTile.u.uResolution, this.bufW, this.bufH);
      gl.uniform1f(this.pDeckTile.u.uKick, kick);
      gl.uniform1f(this.pDeckTile.u.uPhase, phaseOrOutcome);
      gl.uniform1f(this.pDeckTile.u.uSign, sign);
      gl.uniform1f(this.pDeckTile.u.uWash0, wash0);
      gl.uniform1f(this.pDeckTile.u.uWash1, wash1);
      gl.uniform4f(this.pDeckTile.u.uBulPos0, frameF32[82], frameF32[83], frameF32[84], frameF32[88]);
      gl.uniform4f(this.pDeckTile.u.uBulCol0, frameF32[85], frameF32[86], frameF32[87], 0);
      gl.uniform4f(this.pDeckTile.u.uBulPos1, frameF32[89], frameF32[90], frameF32[91], frameF32[95]);
      gl.uniform4f(this.pDeckTile.u.uBulCol1, frameF32[92], frameF32[93], frameF32[94], 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.reflTarget.tex);
      gl.uniform1i(this.pDeckTile.u.uReflection, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.uniform1i(this.pDeckTile.u.uShadowMap, 1);
      gl.bindVertexArray(this.deckTiles.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.deckTiles.count, gl.UNSIGNED_INT, 0, this.deckTiles.instCount);

      // 3c. Static Stage + Venue Paint & LED Fixtures
      gl.useProgram(this.pInstPaint.prog);
      gl.uniformMatrix4fv(this.pInstPaint.u.uVP, false, vp);
      gl.uniform3f(this.pInstPaint.u.uCamPos, camX, camY, camZ);
      gl.uniform1f(this.pInstPaint.u.uSign, sign);
      gl.uniform1f(this.pInstPaint.u.uWash0, wash0);
      gl.uniform1f(this.pInstPaint.u.uWash1, wash1);
      for (const b of this.deckBatches) {
        if (b.isLed) continue;
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0, b.instCount);
      }
      for (const b of vSlot.fixtures) {
        if (b.isLed) continue;
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0, b.instCount);
      }

      gl.useProgram(this.pInstLed.prog);
      gl.uniformMatrix4fv(this.pInstLed.u.uVP, false, vp);
      for (const b of this.deckBatches) {
        if (!b.isLed) continue;
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0, b.instCount);
      }
      for (const b of vSlot.fixtures) {
        if (!b.isLed) continue;
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0, b.instCount);
      }

      // 3d. 54 Audio-Reactive EQ Towers
      gl.useProgram(this.pEqTower.prog);
      gl.uniformMatrix4fv(this.pEqTower.u.uVP, false, vp);
      gl.uniform1f(this.pEqTower.u.uClock, time);
      gl.uniform1f(this.pEqTower.u.uKick, kick);
      gl.uniform1fv(this.pEqTower.u.uBands, bands);
      gl.bindVertexArray(vSlot.eqVao.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, vSlot.eqVao.count, gl.UNSIGNED_INT, 0, vSlot.eqVao.instCount);

      // 3e. All Dynamic Blood Draw Commands (Fighters, Ink, Combat FX, Spotlights)
      this._drawStream(
        frameF32, drawBase, drawCount, view, proj,
        camX, camY, camZ, time, mode, sign, wash0, wash1, lightVP, false,
      );

      // 3f. Additive Venue Speaker Meters, Air Motes, Corona Beams/Sparks, and Bouncing Sparks
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);

      gl.useProgram(this.pSpeakerMeter.prog);
      gl.uniformMatrix4fv(this.pSpeakerMeter.u.uVP, false, vp);
      gl.uniform1f(this.pSpeakerMeter.u.uClock, time);
      gl.uniform1f(this.pSpeakerMeter.u.uKick, kick);
      gl.uniform1fv(this.pSpeakerMeter.u.uBands, bands);
      gl.bindVertexArray(vSlot.meterVao.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, vSlot.meterVao.count, gl.UNSIGNED_INT, 0, vSlot.meterVao.instCount);

      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.pAirMotes.prog);
      gl.uniformMatrix4fv(this.pAirMotes.u.uView, false, view);
      gl.uniformMatrix4fv(this.pAirMotes.u.uProj, false, proj);
      gl.uniform1f(this.pAirMotes.u.uClock, time);
      gl.uniform1f(this.pAirMotes.u.uKick, kick);
      gl.uniform1f(this.pAirMotes.u.uSlotSign, sign);
      gl.bindVertexArray(this.airMotes.vao);
      gl.drawArrays(gl.POINTS, 0, this.airMotes.count);

      if (cbeamCount > 0 || csparkCount > 0 || sparkCount > 0) {
        gl.useProgram(this.pInstLed.prog);
        gl.uniformMatrix4fv(this.pInstLed.u.uVP, false, vp);
        if (cbeamCount > 0) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.bindVertexArray(this.dynCBeams.vao);
          gl.drawElementsInstanced(gl.TRIANGLES, this.dynCBeams.count, gl.UNSIGNED_INT, 0, cbeamCount);
        }
        if (csparkCount > 0) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.bindVertexArray(this.dynCSparks.vao);
          gl.drawElementsInstanced(gl.TRIANGLES, this.dynCSparks.count, gl.UNSIGNED_INT, 0, csparkCount);
        }
        if (sparkCount > 0) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.depthMask(false);
          gl.bindVertexArray(this.dynSparks.vao);
          gl.drawElementsInstanced(gl.TRIANGLES, this.dynSparks.count, gl.UNSIGNED_INT, 0, sparkCount);
        }
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // PASS 4: Resolve MSAA Scene -> sceneTarget, then 5-Level Dual-Filter HDR Bloom -> Canvas
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneTarget.fbo);
    gl.blitFramebuffer(0, 0, this.bufW, this.bufH, 0, 0, this.bufW, this.bufH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

    this._runBloomPost(mode < 0.5 ? shakeAmp : 0.0, bloomStrength);
  }

  _drawStream(frameF32, drawBase, drawCount, view, proj, camX, camY, camZ, time, mode, sign, wash0, wash1, lightVP, reflOnly) {
    const gl = this.gl;
    const vp = mulMat4(proj, view);
    tmpVP.set(vp);

    // Split into 2 clean passes: opaque (depthWrite=true) first, transparent/additive second
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < drawCount; i++) {
        const o = drawBase + i * DRAW_STRIDE;
        const sid = frameF32[o] | 0;
        const mid = frameF32[o + 1] | 0;
        const flags = frameF32[o + 2] | 0;
        if (reflOnly && (flags & 1) === 0) continue;

        const isTrans = sid === SHADER_BASS_DRUM || sid >= SHADER_LIGHT_POOL_NORMAL;
        if ((pass === 0 && isTrans) || (pass === 1 && !isTrans)) continue;

        const m = this.meshes.get(mid);
        if (!m) continue;
        tmpMat.set(frameF32.subarray(o + 3, o + 19));
        const cr = frameF32[o + 19], cg = frameF32[o + 20], cb = frameF32[o + 21];
        const p0 = frameF32[o + 22], p1 = frameF32[o + 23], p2 = frameF32[o + 24];

        if (sid === SHADER_FIGHTER) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          gl.useProgram(this.pFighter.prog);
          gl.uniformMatrix4fv(this.pFighter.u.uView, false, view);
          gl.uniformMatrix4fv(this.pFighter.u.uProj, false, proj);
          gl.uniformMatrix4fv(this.pFighter.u.uModel, false, tmpMat);
          gl.uniformMatrix4fv(this.pFighter.u.uLightVP, false, lightVP);
          gl.uniform3f(this.pFighter.u.uCamPos, camX, camY, camZ);
          gl.uniform3f(this.pFighter.u.uRimColor, cr, cg, cb);
          gl.uniform1f(this.pFighter.u.uPulseLight, p0);
          gl.uniform1f(this.pFighter.u.uDamage, p1);
          gl.uniform1f(this.pFighter.u.uMode, mode);
          gl.uniform1f(this.pFighter.u.uSign, sign);
          gl.uniform1f(this.pFighter.u.uWash0, wash0);
          gl.uniform1f(this.pFighter.u.uWash1, wash1);
          gl.uniform4f(this.pFighter.u.uBulPos0, frameF32[82], frameF32[83], frameF32[84], frameF32[88]);
          gl.uniform4f(this.pFighter.u.uBulCol0, frameF32[85], frameF32[86], frameF32[87], 0);
          gl.uniform4f(this.pFighter.u.uBulPos1, frameF32[89], frameF32[90], frameF32[91], frameF32[95]);
          gl.uniform4f(this.pFighter.u.uBulCol1, frameF32[92], frameF32[93], frameF32[94], 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
          gl.uniform1i(this.pFighter.u.uShadowMap, 1);
          gl.bindVertexArray(m.vao);
          gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);

          // Inverted-hull ink pass (FrontSide culled -> renders BackSide expanded outline)
          gl.cullFace(gl.FRONT);
          gl.useProgram(this.pInk.prog);
          gl.uniformMatrix4fv(this.pInk.u.uView, false, view);
          gl.uniformMatrix4fv(this.pInk.u.uProj, false, proj);
          gl.uniformMatrix4fv(this.pInk.u.uModel, false, tmpMat);
          gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
          gl.cullFace(gl.BACK);
          continue;
        }

        if (sid === SHADER_STEEL) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          gl.useProgram(this.pSteel.prog);
          gl.uniformMatrix4fv(this.pSteel.u.uVP, false, tmpVP);
          gl.uniformMatrix4fv(this.pSteel.u.uModel, false, tmpMat);
          gl.uniform3f(this.pSteel.u.uCamPos, camX, camY, camZ);
          gl.uniform3f(this.pSteel.u.uColor, cr, cg, cb);
          gl.uniform1f(this.pSteel.u.uSign, sign);
          gl.uniform1f(this.pSteel.u.uWash0, wash0);
          gl.uniform1f(this.pSteel.u.uWash1, wash1);
          gl.uniform1f(this.pSteel.u.uRough, p0);
          gl.uniform1f(this.pSteel.u.uMetal, p1);
          gl.bindVertexArray(m.vao);
          gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
          continue;
        }

        if (sid === SHADER_NEON) {
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.disable(gl.CULL_FACE);
          gl.useProgram(this.pNeon.prog);
          gl.uniformMatrix4fv(this.pNeon.u.uVP, false, tmpVP);
          gl.uniformMatrix4fv(this.pNeon.u.uModel, false, tmpMat);
          gl.uniform3f(this.pNeon.u.uColor, cr, cg, cb);
          gl.bindVertexArray(m.vao);
          gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
          continue;
        }

        // Transparent / Additive Combat & Venue FX shaders
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        if ((flags & 4) !== 0) {
          gl.disable(gl.CULL_FACE);
        } else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
        }

        let progObj = null;
        if (sid === SHADER_BASS_DRUM) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          progObj = this.pBassDrum;
        } else if (sid === SHADER_LIGHT_POOL_NORMAL) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.disable(gl.CULL_FACE);
          progObj = this.pLightPool;
        } else if (sid === SHADER_LIGHT_POOL_ADD) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pLightPool;
        } else if (sid === SHADER_DIAL) {
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pDial;
        } else if (sid === SHADER_SHELL) {
          gl.blendFunc(gl.ONE, gl.ONE);
          progObj = this.pShell;
        } else if (sid === SHADER_SHIELD) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          progObj = this.pShield;
        } else if (sid === SHADER_PRESSURE) {
          gl.blendFunc(gl.ONE, gl.ONE);
          progObj = this.pPressure;
        } else if (sid === SHADER_HALO_BEAM) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
          progObj = this.pHaloBeam;
        } else if (sid === SHADER_PILLAR) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pPillar;
        } else if (sid === SHADER_RETICLE) {
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pReticle;
        } else if (sid === SHADER_BLAST) {
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pBlast;
        } else if (sid === SHADER_FLARE) {
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.disable(gl.CULL_FACE);
          progObj = this.pFlare;
        } else if (sid === SHADER_SPOT_BEAM) {
          gl.blendFunc(gl.ONE, gl.ONE);
          progObj = this.pSpotBeam;
        }
        if (!progObj) continue;

        gl.useProgram(progObj.prog);
        const u = progObj.u;
        if (u.uView) gl.uniformMatrix4fv(u.uView, false, view);
        if (u.uProj) gl.uniformMatrix4fv(u.uProj, false, proj);
        if (u.uModel) gl.uniformMatrix4fv(u.uModel, false, tmpMat);
        if (u.uColor) gl.uniform3f(u.uColor, cr, cg, cb);
        if (u.uTime) gl.uniform1f(u.uTime, time);
        if (u.uP0) gl.uniform1f(u.uP0, p0);
        if (u.uP1) gl.uniform1f(u.uP1, p1);
        if (u.uP2) gl.uniform1f(u.uP2, p2);
        gl.bindVertexArray(m.vao);
        gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  _runBloomPost(impact, strength) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.emptyVao);

    let source = this.sceneTarget;
    gl.useProgram(this.pPostReduce.prog);
    gl.uniform1f(this.pPostReduce.u.uCutoff, this.hasHdr ? 1.24 : 0.61);
    gl.uniform1i(this.pPostReduce.u.uSource, 0);
    for (let i = 0; i < this.down.length; i++) {
      const target = this.down[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(this.pPostReduce.u.uBright, i === 0 ? 1 : 0);
      gl.uniform2f(this.pPostReduce.u.uPixel, 0.83 / source.w, 0.83 / source.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      source = target;
    }

    gl.useProgram(this.pPostSpread.prog);
    gl.uniform1i(this.pPostSpread.u.uSource, 0);
    gl.uniform1i(this.pPostSpread.u.uDetail, 1);
    for (let i = this.up.length - 1; i >= 0; i--) {
      const target = this.up[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.down[i].tex);
      gl.uniform2f(this.pPostSpread.u.uPixel, 0.78 / source.w, 0.78 / source.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      source = target;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.bufW, this.bufH);
    gl.useProgram(this.pPostFinish.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget.tex);
    gl.uniform1i(this.pPostFinish.u.uFrame, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.up[0].tex);
    gl.uniform1i(this.pPostFinish.u.uBloom, 1);
    gl.uniform1f(this.pPostFinish.u.uImpact, impact);
    gl.uniform1f(this.pPostFinish.u.uStrength, strength);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
