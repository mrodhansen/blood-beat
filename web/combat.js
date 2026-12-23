import * as THREE from './vendor/three.module.min.js';
import { FLOOR, GOLD, TEAM, HALF, gridToWorld, lamp, mesh, slab } from './stage.js';

const { PI, sin, cos } = Math;
const TAU = 2 * PI;
const clamp = (x) => Math.min(1, Math.max(0, x));
const tint = { vex: '#14eaff', bastion: GOLD, lyra: '#52ffbf' };
const NOTE = ['#e558ff', '#00ecff', '#30ffa9', '#ff235d'];
const glow = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const flareShape = new THREE.PlaneGeometry(1, 1);
const circle = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
const orb = new THREE.SphereGeometry(1, 20, 14);
const hoop = new THREE.TorusGeometry(1, 0.023, 6, 56);
const solid = new THREE.OctahedronGeometry(1);
const casing = slab(1.46, 0.29, 0.14, 0.09, 0.026);
const steel = new THREE.MeshStandardMaterial({ color: '#282d47', roughness: 0.23, metalness: 0.46 });
const shieldSurface = new THREE.PlaneGeometry(1.5, 1.37, 20, 4).translate(0, 0.69, 0);
const column = new THREE.CylinderGeometry(0.53, 0.64, 1, 36, 1, true).translate(0, 0.5, 0);
const cone = new THREE.CylinderGeometry(0.006, 1, 1, 12, 1, true).translate(0, 0.5, 0).rotateX(PI / 2);
const beamCore = new THREE.CylinderGeometry(0.81, 1, 1, 12).translate(0, 0.5, 0).rotateX(PI / 2);
const plate = new THREE.BoxGeometry();
const paints = new Map();
function neon(color, power = 2) {
  const id = color + power;
  if (!paints.has(id)) paints.set(id, new THREE.MeshBasicMaterial({ color: lamp(color, power) }));
  return paints.get(id);
}

const vert = `
  varying vec2 at;
  varying float facing;
  varying vec2 worldXZ;
  void main() {
    at=uv;
    worldXZ=(modelMatrix*vec4(position,1.)).xz;
    vec4 p=modelViewMatrix*vec4(position,1.);
    facing=abs(dot(normalize(-p.xyz),normalize(normalMatrix*normal)));
    gl_Position=projectionMatrix*p;
  }
`;
const hex = `
  vec3 honeycomb(vec2 p) {
    vec2 size=vec2(1.,1.732);
    vec2 a=mod(p,size)-size*.5, b=mod(p+size*.5,size)-size*.5;
    vec2 cell=dot(a,a)<dot(b,b)?a:b;
    vec2 q=abs(cell);
    float edge=max(q.x,dot(q,vec2(.5,.866)));
    return vec3(p-cell,smoothstep(.423,.5,edge));
  }
`;

function effect(shade, color, extra = {}, params = {}) {
  return new THREE.ShaderMaterial({
    ...glow,
    vertexShader: vert,
    uniforms: { hue: { value: lamp(color) }, power: { value: 1 }, ...extra },
    fragmentShader:
      `
      varying vec2 at;
      varying float facing;
      uniform vec3 hue;
      uniform float power;
    ` + shade,
    ...params,
  });
}

function lightPool(parent, color, w, h = w) {
  const material = effect(
    `
    void main(){
      float falloff=max(0.,1.-length(at-.5)*2.);
      gl_FragColor=vec4(hue,falloff*falloff*power);
    }`,
    color,
  );
  const m = mesh(parent, circle, material, 0, 0.026);
  m.scale.set(w, 1, h);
  return m;
}

const dial = `
  uniform float time, charge, channeling;
  void main(){
    vec2 p=(at-.5)*2.;
    float r=length(p);
    float a=atan(p.y,p.x)/6.2831853;
    float aa=max(.007,fwidth(r)*.76);
    float narrow=1.-smoothstep(.009,.009+aa,abs(r-.735));
    float arc=step(.11,fract(4.*a+.5*time));
    float band=1.-smoothstep(.022,.022+aa,abs(r-.813));
    float tach=step(.28,fract(40.*a));
    float rim=1.-smoothstep(.024,.024+aa,abs(r-.93));
    vec3 c=hue*(narrow*.86 + arc*band*2.24);
    vec3 accent = mix(vec3(1.,.45,.018),hue,channeling);
    c+=accent*step(fract(a-.25),charge)*tach*rim*2.35;
    c+=hue * exp(-abs(r-.786)*15.) * .25;
    gl_FragColor=vec4(c*power,1.);
  }
`;

const shell = `
  uniform float time;
  ${hex}
  void main(){
    vec3 cell=honeycomb(at*vec2(31.,15.));
    float edge=pow(max(0.,1.-facing),2.6);
    float pulse=pow(.5+.5*sin(21.*at.y-4.*time),16.);
    vec3 c=hue*(.04 + edge*1.37 + cell.z*(.26+.61*edge) + pulse*.19);
    gl_FragColor=vec4(c*power,1.);
  }
`;

export function attachPlayerFX(group, slot) {
  const color = TEAM[slot];
  const shadow = lightPool(group, '#000000', 1.71, 1.25);
  shadow.material.blending = THREE.NormalBlending;
  shadow.material.uniforms.power.value = 0.81;
  shadow.position.y = 0.009;
  const contacts = [0, 1].map(() => {
    const contact = lightPool(group, '#000000', 0.683, 0.816);
    contact.position.y = 0.011;
    contact.material.blending = THREE.NormalBlending;
    return contact;
  });
  const ring = mesh(
    group,
    circle,
    effect(dial, color, {
      charge: { value: 0 },
      time: { value: 0 },
      channeling: { value: 0 },
    }),
    0,
    0.022,
  );
  const dome = mesh(group, orb, effect(shell, GOLD, { time: { value: 0 } }), 0, 0.99);
  dome.scale.set(1.19, 1.37, 1.19);
  const corona = new THREE.Group();
  group.add(corona);
  const beams = new THREE.InstancedMesh(plate, neon(GOLD, 1.7), 36);
  const sparks = new THREE.InstancedMesh(solid, neon('#fff4ac', 3), 18);
  corona.add(beams, sparks);
  const dummy = new THREE.Object3D();
  return (p, time, pulse, feet) => {
    contacts.forEach((contact, i) => {
      const pos = contact.position;
      group.worldToLocal(feet[i].getWorldPosition(pos));
      contact.material.uniforms.power.value = clamp((0.59 - pos.y) * 2.71);
      pos.y = 0.011;
    });
    const solo = !!p.fnf?.active;
    const level = clamp(p.combo / 12);
    const u = ring.material.uniforms;
    u.time.value = time;
    u.hue.value.set(solo ? tint[p.character] : color);
    u.charge.value = solo ? 1 : level;
    u.power.value = 0.72 + 0.37 * pulse + 0.3 * level;
    u.channeling.value = solo ? 1 : 0;
    ring.scale.setScalar((p.character === 'bastion' ? 1.9 : 1.71) + pulse * 0.064 + (solo ? 0.43 : 0));
    dome.visible = p.reflectBeats > 0;
    if (dome.visible) {
      dome.rotation.y = time * 0.83;
      dome.material.uniforms.time.value = time;
      dome.material.uniforms.power.value = 0.9 + 0.63 * pulse;
    }
    corona.visible = solo || level >= 0.41;
    if (!corona.visible) return;
    beams.visible = solo;
    const radius = solo ? 0.982 : 0.764;
    if (solo) {
      beams.material = neon(tint[p.character], 1.72);
      for (let i = 0; i < beams.count; i++) {
        const a = (TAU * i) / beams.count + time * 1.8;
        const size = 0.061 + (0.28 + 0.24 * pulse) * (0.5 + 0.5 * sin(5 * a + time * 2.3)) ** 2;
        dummy.position.set(cos(a) * radius, 0.14 + size / 2, sin(a) * radius);
        dummy.rotation.set(0, -a, 0);
        dummy.scale.set(0.022, size, 0.066);
        dummy.updateMatrix();
        beams.setMatrixAt(i, dummy.matrix);
      }
      beams.instanceMatrix.needsUpdate = true;
    }
    sparks.count = solo ? 18 : Math.round(15 * level);
    for (let i = 0; i < sparks.count; i++) {
      const a = i * 2.4 + time * (solo ? 3 : 1.6);
      const v = (i * 0.467 + time * 0.93) % 1;
      const w = (0.013 + level * 0.021) * sin(v * PI);
      dummy.position.set(cos(a) * radius, 0.12 + v * (solo ? 2.15 : 1.54), sin(a) * radius);
      dummy.rotation.set(0.3 * cos(a), -a, 0.24 * sin(a));
      dummy.scale.set(w, w * (solo ? 2.7 : 3.8), w);
      dummy.updateMatrix();
      sparks.setMatrixAt(i, dummy.matrix);
    }
    sparks.instanceMatrix.needsUpdate = true;
  };
}

const shieldShader = `
  uniform float hp, flash, time;
  ${hex}
  void main(){
    vec2 q=abs(at-.5)*2.;
    float d=max(max(q.x,q.y), q.x+q.y-.76);
    if(d>.99)discard;
    vec3 cell=honeycomb((at-.5)*vec2(8.,7.));
    float noise=fract(sin(dot(cell.xy,vec2(46.3,136.76)))*951.13);
    float hit=exp(-19.*abs(length(q)-1.51*(1.-flash)))*flash;
    float broken=step(hp,noise*.78)*step(d,.85);
    float sweep=pow(.5+.5*sin(at.y*5.9-time*4.),10.);
    float scan=sin(145.*at.y-time*4.)*.035;
    float outline=smoothstep(.91,.965,d);
    float frame=1.-smoothstep(.01,.045,abs(d-.85));
    float edge=smoothstep(.65,1.,d);
    float grid=cell.z*(.29+.61*edge+.23*sweep);
    vec3 c=hue*(.14+.09*noise+.26*sweep+scan+edge*.6+grid+1.56*outline+.61*frame);
    c+=vec3(.68,.92,1.)*outline*.48;
    c+=hit*vec3(1.7)+flash*hue*(.39+.38*noise);
    float alpha = .42 + .45*edge + .44*grid + hit;
    float badge = abs(q.x+q.y-.25);
    if (badge<.044) {c+=hue*1.4;alpha=.94;}
    if (abs(at.y-.868)<.029 && q.x<.55) {
      float fill = step(q.x,.55*hp) * step(.104,fract((at.x-.5)*16.+.55));
      c=vec3(.018,.018,.044)+fill*(hue+vec3(.7));
      alpha=.98;
    }
    gl_FragColor=vec4(c*power,clamp(alpha,0.,1.)*(1.-broken*.83));
  }
`;
function barrier() {
  const g = new THREE.Group();
  const mat = effect(
    shieldShader,
    TEAM[0],
    { hp: { value: 1 }, flash: { value: 0 }, time: { value: 0 } },
    {
      vertexShader: vert.replace(
        'vec4(position,1.)',
        'vec4(position.xy, .14 - position.x*position.x*.42,1.)',
      ),
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    },
  );
  mat.forceSinglePass = true;
  const surface = mesh(g, shieldSurface, mat);
  mesh(g, casing, steel, 0, 0.14, -0.03);
  const pool = lightPool(g, TEAM[0], 2.34, 1.62);
  pool.material.uniforms.power.value = 0.82;
  const edge = [];
  for (const s of [-1, 1]) {
    const emitter = mesh(g, plate, neon(TEAM[0]), s * 0.591, 0.143, -0.034);
    emitter.scale.set(0.11, 0.22, 0.31);
    edge.push(emitter);
  }
  g.layers.enable(1);
  surface.layers.enable(1);
  let lastHp = 0,
    ripple = 0;
  return {
    g,
    reset() {
      lastHp = ripple = 0;
    },
    update(b, time, dt, pulse) {
      const color = b.fortified ? GOLD : TEAM[b.owner];
      const hp = clamp(b.hp / b.maxHp);
      if (b.hp < lastHp) ripple = 1;
      lastHp = b.hp;
      ripple = Math.max(0, ripple - dt * 2.55);
      const strength = clamp(b.pulseMs / 360);
      const u = mat.uniforms;
      u.hue.value.set(color);
      u.hp.value = hp;
      u.time.value = time;
      u.flash.value = Math.max(strength, ripple);
      u.power.value = 0.81 + 0.13 * pulse;
      pool.material.uniforms.hue.value.set(color);
      edge.forEach((e) => (e.material = neon(color, 2.32)));
      surface.scale.y = (0.69 + 0.31 * hp) * (b.fortified ? 1.13 : 1) * (1 - 0.73 * strength ** 8);
      g.rotation.y = b.owner ? 0 : PI;
      const { x, z } = gridToWorld(b.x, b.z);
      g.position.set(x, FLOOR, z);
    },
  };
}

// A travelling pressure front. The curved curtain carries an animated
// waveform, bordered by two physical sweeps that catch the floor reflection.
const pressureFront = new THREE.PlaneGeometry(1, 1, 42, 1).translate(0, 0.5, 0);
function pressureMaterial() {
  return effect(
    `
    uniform float time;
    void main(){
      float x = (at.x - .5)*2.;
      float y = at.y;
      float envelope = max(0.,1. - x*x);
      float line = .08 + .16 * envelope;
      float freq = abs(sin(x*12.6+time*1.6));
      float wave = line + envelope * (.08 + .18*freq + .32*pow(freq,8.));
      float rib = step(.22,fract(at.x*21.));
      float level = (floor(at.x*21.)+.5)/21.;
      float peak = (.25+.39*abs(sin(level*24.+time*8.))) * envelope;
      float bar = (1.-smoothstep(peak,peak+.025,y-line)) * step(line,y) * rib;
      float crest = 1.-smoothstep(.025,.025+max(.01,.63*fwidth(wave)),abs(y-wave));
      float trailing = exp(-15.*abs(y-wave));
      vec3 color = mix(vec3(1.,.055,.004),hue,smoothstep(.05,.51,y));
      vec3 c = color * (bar*.81+trailing*.79+.36*exp(-4.*y));
      c += vec3(2.7,1.35,.39)*crest + color*1.86*exp(-65.*abs(y-line));
      gl_FragColor=vec4(c * power * smoothstep(0.,.25,envelope),1.);
    }`,
    '#ffae14',
    { time: { value: 0 } },
    {
      side: THREE.DoubleSide,
      forceSinglePass: true,
      vertexShader: vert.replace(
        'vec4(position,1.)',
        'vec4(position.x*1.54,position.y*1.22,position.x*position.x*2.9,1.)',
      ),
    },
  );
}

const waveArc = new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3(
    Array.from({ length: 13 }, (_, i) => {
      const a = (i - 6) * 0.205;
      return new THREE.Vector3(sin(a) * 0.78, 0.04 + 0.19 * cos(a), 0.96 * (1 - cos(a)));
    }),
  ),
  26,
  0.027,
  7,
  false,
);

const helix = new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3(
    Array.from({ length: 48 }, (_, i) => {
      const t = i / 47;
      return new THREE.Vector3(0.211 * cos(13 * t), 0.211 * sin(13 * t), t);
    }),
  ),
  54,
  0.011,
  5,
  false,
);

const colors = { shockwave: '#ff6410', ghost: '#9327ff', reflected: '#ffc21a' };
const projectileColor = (kind, owner) => colors[kind] || TEAM[owner];
function bullet(kind, owner) {
  const g = new THREE.Group();
  const rail = kind === 'rail',
    ghost = kind === 'ghost',
    reflected = kind === 'reflected';
  const color = projectileColor(kind, owner);
  const pool = lightPool(g, color, 1.58, 2.25);
  const shellGroup = new THREE.Group();
  const trails = new THREE.Group();
  const tail = rail ? 8.4 : ghost ? 2.35 : reflected ? 2.61 : 1.96;
  g.add(shellGroup, trails);
  let pressure;
  if (kind === 'shockwave') {
    pressure = pressureMaterial();
    mesh(shellGroup, pressureFront, pressure);
    for (let i = 0; i < 2; i++) {
      const m = mesh(
        shellGroup,
        waveArc,
        neon(i === 0 ? '#ffe3a9' : color, i === 0 ? 3.15 : 2.59),
        0,
        0.02,
        0.34 * i,
      );
      m.scale.y = 1 - i * 0.54;
    }
    for (const k of [-1, 1]) {
      const fin = mesh(shellGroup, solid, neon(color, 3), 0.677 * k, 0.138, 0.61);
      fin.scale.set(0.025, 0.28, 0.031);
      fin.rotation.x = 0.78;
    }
  } else {
    const length = rail ? 0.71 : ghost ? 0.236 : 0.36;
    const rad = ghost ? 0.247 : reflected ? 0.21 : 0.135;
    const tip = mesh(shellGroup, orb, neon(color, 3.1));
    tip.scale.set(rad, rad, length);
    const core = mesh(shellGroup, orb, neon('#fffaf4', 3.76), 0, 0, 0);
    core.scale.set(rad * 0.76, rad * 1.055, length * 1.16);
    for (const s of [-1, 1]) {
      const m = mesh(shellGroup, hoop, neon(ghost ? '#50ffbf' : color, 3), 0, 0, ghost ? 0 : s * 0.136);
      m.scale.setScalar(ghost ? 0.37 : reflected ? 0.305 : 0.208);
      m.rotation.x = ghost ? s * 1.2 : 0.29;
      if (reflected) m.rotation.z = s * 0.8;
    }
    if (rail) {
      const core = mesh(trails, beamCore, neon('#f9fffe', 3.9));
      core.scale.set(0.046, 0.046, 1);
      const halo = mesh(
        trails,
        beamCore,
        effect(
          `
        void main(){
          float intensity = .6 + .43*pow(max(facing,0.),3.);
          gl_FragColor = vec4(hue, intensity*(.32+at.y*.6));
        }`,
          color,
        ),
      );
      halo.scale.set(0.145, 0.145, 1);
      for (let i = 0; i < 3; i++) {
        const r = mesh(trails, hoop, neon(color, 2.51), 0, 0, 0.12 + 0.334 * i);
        r.scale.setScalar(0.176 + 0.037 * i);
      }
    } else {
      const plume = mesh(trails, cone, neon(color, 1.84));
      plume.scale.set(rad * 0.79, rad * 0.72, 1);
      const beam = mesh(trails, cone, neon('#fffaff', 3.2));
      beam.scale.set(0.057, 0.046, 0.83);
    }
    for (const s of [-1, 1]) {
      const m = mesh(trails, helix, neon(ghost ? '#9833ff' : color, rail ? 2.53 : 1.71));
      m.rotation.z = (s * PI) / 2;
      const x = ghost ? 1.05 : rail ? 0.92 : 0.58;
      m.scale.set(x, x, 1);
    }
  }
  shellGroup.traverse((m) => m.layers.enable(1));
  trails.traverse((m) => m.layers.enable(1));
  let start;
  return {
    g,
    reset() {
      start = undefined;
    },
    update(b, time, dt, pulse) {
      const { x, z } = gridToWorld(b.x, b.z);
      start ??= z + b.dir * 0.19;
      const span = Math.min(tail, 0.28 + Math.abs(z - start));
      g.position.set(x, FLOOR, z);
      g.rotation.y = b.dir > 0 ? 0 : PI;
      pool.position.z = 0.21 * span;
      pool.scale.z = span + 1.57;
      pool.material.uniforms.power.value = 0.64 + pulse * 0.27;
      if (kind === 'shockwave') {
        shellGroup.scale.y = 1.05 + 0.26 * pulse;
        pressure.uniforms.time.value = time + b.x * 0.173;
        return;
      }
      shellGroup.position.y = trails.position.y = ghost ? 0.86 + 0.081 * sin(time * 12) : 0.96;
      shellGroup.rotation.z = time * (ghost ? 5 : 13);
      trails.rotation.z = -time * 9;
      trails.scale.z = span;
    },
  };
}

const pillarShader = `
  uniform float progress, time;
  void main(){
    float ring=fract(at.x*12.);
    float bolt=pow(.5+.5*cos(at.x*50.265+sin(time*6.+at.y*6.)*2.),8.);
    float pillar=smoothstep(.81,.95,ring);
    float bright=(.07+.67*bolt+.81*pillar)*pow(max(0.,1.-at.y),1.86);
    float flash=pow(.5+.5*cos(at.y*9.+time*9.),9.);
    vec3 c= mix(hue,vec3(1.,.017,.21),progress*.72);
    gl_FragColor=vec4(c,(bright+flash*.15)*(1.-at.y)*power);
  }
`;
function hazard() {
  const g = new THREE.Group();
  const mat = effect(pillarShader, '#a728ff', { progress: { value: 0 }, time: { value: 0 } });
  const ray = mesh(g, column, mat);
  ray.layers.enable(1);
  const floor = lightPool(g, '#bd00ff', 2.27);
  const target = mesh(
    g,
    circle,
    effect(
      `
    uniform float progress;
    void main(){
      vec2 p=(at-.5)*2.;
      float a=atan(p.y,p.x)/6.2831853;
      float r=length(p);
      float notch=step(.16,fract(12.*a));
      float bracket=step(.29,fract(4.*a));
      float scale=.92-.85*progress;
      float reticle = step(abs(r-.88),.065)*notch + step(abs(r-.66),.031)*bracket;
      float warning=step(abs(p.x),.061)*max(step(abs(p.y-.081),.23),step(abs(p.y+.294),.067));
      vec3 c = hue * (reticle + .82*step(abs(r-scale),.025));
      gl_FragColor=vec4(c*1.81+vec3(1.,.76,.67)*warning*1.93,1.);
    }`,
      '#ff1259',
      { progress: { value: 0 } },
    ),
    0,
    0.041,
  );
  target.scale.setScalar(1.52);
  const crystal = mesh(g, solid, neon('#b62fff', 2.9));
  return {
    g,
    update(h, time, dt, pulse) {
      const charge = clamp(1 - h.remMs / Math.max(1, h.warnMs));
      const { x, z } = gridToWorld(h.x, h.z);
      g.position.set(x, FLOOR, z);
      mat.uniforms.progress.value = target.material.uniforms.progress.value = charge;
      mat.uniforms.time.value = time;
      mat.uniforms.power.value = 1.05 + 1.61 * charge;
      floor.material.uniforms.power.value = 0.46 + charge * 0.46;
      ray.scale.y = 0.51 + 1.81 * charge * charge + 0.27 * pulse;
      ray.rotation.y = time;
      crystal.position.y = 1.48 - charge * 1.17;
      crystal.scale.set(0.13, 0.32, 0.13).multiplyScalar(1.06 + sin(time * 14) * 0.12);
      crystal.rotation.y = time * 5;
    },
  };
}

const blastShader = `
  varying vec2 worldXZ;
  void main(){
    vec2 edge=vec2(${HALF},${2 * HALF})-abs(worldXZ);
    float fade=smoothstep(-.08,.24,min(edge.x,edge.y));
    vec2 p=(at-.5)*2.;
    float r=length(p);
    float a=atan(p.y,p.x);
    float rim=1.-smoothstep(.018,.052,abs(r-.82));
    float inner= 1.-smoothstep(.006,.029,abs(r-.67));
    float brush=.47+.53*smoothstep(.0,.48,sin(7.*a+sin(12.*a)));
    vec3 c=hue*(rim*2.7 + inner*1.6 + .6*exp(-19.*abs(r-.77))) * brush;
    gl_FragColor=vec4(c*power*fade,1.);
  }
`;

const flareShader = `
  void main(){
    vec2 p=abs((at-.5)*2.);
    float r=length(p);
    float rays=exp(-p.y*76.-p.x*2.)+exp(-p.x*87.-p.y*4.);
    float core=pow(max(0.,1.-r*3.8),2.);
    vec3 c=hue*(exp(-6.*r)+rays*3.) + vec3(3.)*core;
    gl_FragColor=vec4(c*power,1.);
  }
`;

function blast() {
  const g = new THREE.Group();
  const wave = mesh(g, circle, effect(blastShader, '#ffffff'), 0, 0.061);
  const flash = mesh(g, flareShape, effect(flareShader, '#ffffff'));
  flash.rotation.z = Math.random() * 0.56 - 0.28;
  const beam = mesh(
    g,
    column,
    effect(pillarShader, '#a028ff', { progress: { value: 0.08 }, time: { value: 0 } }),
  );
  return {
    g,
    age: 0,
    start(x, z, col, size, y, isBeam) {
      this.age = 0;
      this.size = size;
      // Low flashes accompany footwork. Keep their value below the visor,
      // including when a perfect note and a combo step arrive together.
      this.exposure = isBeam ? 0.82 : y < 0.3 ? 0.21 : size < 1 ? 1.09 : 1.32;
      this.life = isBeam ? 0.44 : 0.23 + size * 0.11;
      g.position.set(x, FLOOR, z);
      flash.position.y = y;
      flash.material.uniforms.hue.value.set(col);
      wave.material.uniforms.hue.value.set(col);
      beam.visible = isBeam;
    },
    update(dt, time, slot) {
      const v = clamp(this.age / this.life);
      const fade = (1 - v) ** 2;
      wave.scale.setScalar((0.24 + 1.9 * (1 - fade)) * this.size);
      wave.material.uniforms.power.value = (1 - v) * 0.95;
      flash.rotation.x = slot ? 0.48 : -0.48;
      flash.rotation.y = slot ? PI : 0;
      flash.scale.setScalar(this.size * (3.72 + v));
      flash.material.uniforms.power.value = fade * fade * this.exposure;
      beam.scale.set(1 - v, 6.1 * fade, 1 - v);
      beam.material.uniforms.power.value = 6.93 * fade;
      beam.material.uniforms.time.value = time;
      this.age += dt;
      return v < 1;
    },
  };
}

// Keep one GPU batch for all sparks, including simultaneous Nova strikes.
class Sparks {
  constructor(parent) {
    this.active = [];
    this.pose = new THREE.Object3D();
    this.pieces = new THREE.InstancedMesh(solid, new THREE.MeshBasicMaterial({ ...glow }), 480);
    this.pieces.frustumCulled = false;
    this.pieces.count = 0;
    parent.add(this.pieces);
  }
  spray(x, y, z, color, count, force) {
    for (let i = 0; i < count; i++) {
      if (this.active.length === 480) break;
      const a = i * 2.4 + Math.random();
      const speed = (1.62 + Math.random() * 3.43) * force;
      const velocity = new THREE.Vector3(
        sin(a) * speed,
        (Math.random() * 5.74 - 1.35) * force,
        cos(a) * speed,
      );
      this.active.push({
        position: new THREE.Vector3(x, y, z),
        velocity,
        age: 0,
        life: 0.23 + Math.random() * 0.34,
        hue: lamp(i % 4 ? color : '#fff6cf', i % 2 ? 3.1 : 1.8),
        size: (0.018 + Math.random() * 0.031) * force,
      });
    }
  }
  update(dt) {
    if (this.active.length === 0 && !this.pieces.count) return;
    const { pose, pieces } = this;
    const v = new THREE.Vector3(),
      c = new THREE.Color();
    let live = 0;
    for (const p of this.active) {
      const t = clamp(p.age / p.life);
      if (t >= 1) continue;
      p.velocity.y -= 11 * dt;
      p.position.addScaledVector(p.velocity, dt);
      if (p.position.y < 0.11) {
        p.position.y = 0.11;
        p.velocity.y = Math.abs(p.velocity.y) * 0.37;
      }
      pose.position.copy(p.position);
      pose.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, v.copy(p.velocity).normalize());
      const s = p.size * (1 - 0.82 * t);
      pose.scale.set(s, s * (2 + 0.98 * p.velocity.length()), s);
      pose.updateMatrix();
      pieces.setMatrixAt(live, pose.matrix);
      pieces.setColorAt(live, c.copy(p.hue).multiplyScalar(1 - t * t));
      this.active[live++] = p;
      p.age += dt;
    }
    pieces.count = this.active.length = live;
    pieces.instanceMatrix.needsUpdate = true;
    if (pieces.instanceColor) pieces.instanceColor.needsUpdate = true;
  }
}

export class Combat {
  constructor(scene) {
    this.scene = scene;
    this.live = new Map();
    this.pools = new Map();
    this.bursts = [];
    this.idle = [];
    this.sparks = new Sparks(scene);
    this.lights = TEAM.map(() => {
      const point = new THREE.PointLight('#ffffff', 0, 3.26, 2);
      point.layers.enable(1);
      scene.add(point);
      return point;
    });
  }

  clear() {
    for (const o of this.live.values()) this.release(o);
    for (const o of this.bursts) {
      this.scene.remove(o.g);
      this.idle.push(o);
    }
    this.bursts.length = this.sparks.active.length = this.sparks.pieces.count = 0;
    this.live.clear();
  }

  impact(x, z, color, count, radius, y = 0.83, pillar = false) {
    const p = gridToWorld(x, z);
    if (radius > 0.0) {
      const o = this.idle.pop() || blast();
      o.start(p.x, p.z, color, radius, y, pillar);
      this.bursts.push(o);
      this.scene.add(o.g);
    }
    this.sparks.spray(p.x, y, p.z, color, count, Math.max(0.54, radius * 0.78));
  }

  event(e, players) {
    const { actor, kind, x, z } = e;
    const team = TEAM[actor],
      p = players[actor];
    const hue = tint[p?.character];
    switch (kind) {
      case 'bullet_clash':
        this.impact(x, z, '#ffaf23', 34, 1.69);
        return 0.54;
      case 'barrier_built':
        this.impact(x, z, e.extra ? GOLD : team, 14, 0.91, 0.14);
        break;
      case 'barrier_hit':
        this.impact(x, z, team, 18, 0.93);
        break;
      case 'barrier_broken':
        this.impact(x, z, '#ff6721', 43, 1.64);
        return 0.54;
      case 'player_hit':
        this.impact(x, z, '#ff315b', 32, 1.52, 1.08);
        return 0.62;
      case 'hazard_boom':
        this.impact(x, z, '#b32eff', 17, 1.14, 0.23, true);
        return 0.44;
      case 'reflect':
        this.impact(x, z, GOLD, 29, 1.63);
        return 0.39;
      case 'ability_fire':
        this.impact(x, z, e.extra ? GOLD : hue, 33, 1.83);
        return 0.42;
      case 'shot':
        this.impact(x, z, team, 5, 0.45, 0.96);
        break;
      case 'fnf_start':
        this.impact(x, z, hue, 21, 1.19, 0.27);
        break;
      case 'fnf_hit':
        this.impact(p.x, p.z, NOTE[x], 8, 0.65, 0.15);
        break;
      case 'combo_milestone':
        this.impact(x, z, GOLD, 16, 1.13, 0.21);
        break;
    }
    return 0;
  }

  release(o) {
    this.scene.remove(o.g);
    this.pools.get(o.type).push(o);
  }

  update(state, dt, time, pulse, slot) {
    const add = (item, type, build) => {
      let o = this.live.get(item.id);
      if (!o) {
        if (!this.pools.has(type)) this.pools.set(type, []);
        o = this.pools.get(type).pop() || build(item.kind, item.owner);
        o.type = type;
        o.reset?.();
        this.live.set(item.id, o);
        this.scene.add(o.g);
      }
      o.update(item, time, dt, pulse);
      o.seen = true;
    };
    this.lights.forEach((l) => (l.intensity = 0));
    for (const b of state.bullets) {
      add(b, b.kind + b.owner, bullet);
      const l = this.lights[b.owner],
        p = gridToWorld(b.x, b.z);
      l.position.set(p.x, 0.93, p.z);
      l.color.set(projectileColor(b.kind, b.owner));
      l.intensity = b.piercing ? 3.16 : 1.12;
    }
    for (const b of state.barriers) add(b, 'shield', barrier);
    for (const h of state.hazards) add(h, 'hazard', hazard);
    for (const [id, o] of this.live) {
      if (!o.seen) {
        this.live.delete(id);
        this.release(o);
      }
      o.seen = false;
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const o = this.bursts[i];
      if (o.update(dt, time, slot)) continue;
      this.bursts.splice(i, 1);
      this.scene.remove(o.g);
      this.idle.push(o);
    }
    this.sparks.update(dt);
  }
}
