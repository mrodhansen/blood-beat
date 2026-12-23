import * as THREE from './vendor/three.module.min.js';
import { Fixtures, lamp, mesh, TEAM } from './stage.js';

const { sin, cos, PI } = Math;
const panelVert = `
  varying vec2 at;
  void main(){
    at=uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

// Three audience tiers. Every light stick has a different height, lean,
// color, blink rate and phase, without needing thousands of transparent quads.
function addStands(stage, uniforms) {
  const bowl = new THREE.CylinderGeometry(19, 12, 13, 96, 1, true);
  const seats = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms,
    vertexShader: panelVert,
    fragmentShader: `
      varying vec2 at;
      uniform float clock,kick;
      float noise(vec2 p) {return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
      void main() {
        float a = at.x*6.2831853;
        float side = sin(a);
        float along = at.y;
        vec3 zone = mix(vec3(.01,.26,1.),vec3(.96,.014,.23),smoothstep(-.43,.39,side));
        vec3 led = mix(zone,vec3(.36,.07,.95),.48+.29*cos(a*16.));
        vec3 c = vec3(.003,.002,.016) + led*.029;
        float row = fract(along*3.);
        float section = fract(at.x*48.);
        vec2 uv = at * vec2(816.,55.);
        vec2 cell = floor(uv), p = fract(uv);
        float h = noise(cell), g = noise(cell.yx+13.);
        float intensity = sin(clock*(1.+h*2.)+g*6.28);
        p -= vec2(.25+.45*h,.23+.37*g);
        p.x += p.y*(g-.5+sin(clock*2.8+g*9.+at.x*78.)*.39);
        vec3 bulb = mix(led,zone,h);
        if(g>.68) bulb = mix(vec3(.06,.9,1.), vec3(1.,.11,.39),step(.5,h));
        if(h>.89) bulb = vec3(.75,.84,1.);
        if(row<.76 && section>.06) {
          float glow = exp(-9.*length(p*vec2(1.,.61)));
          float spot = 1.-smoothstep(.048,.17,length(p*vec2(1.,.41)));
          c += (spot + glow*1.22) * bulb * (.18+kick*.23+h*h*1.37)*(.62+.57*intensity);
        }
        if(row>.76) {
          c *= .54;
          c += led * (.43+.25*kick) * step(.812,row)*step(row,.84);
          c += led * .26 * step(.966,row);
          float stripe = abs(fract(at.x*280.+(row-.86)*3.+clock*.42)-.5);
          c += led * .28 * step(.865,row)*step(row,.933)*step(.28,stripe)*step(.22,section);
        }
        c *= smoothstep(.03,.39,along) * (.15 + .44*smoothstep(.16, .61, abs(side)));
        float flare = max(0.,sin(a*64.+clock*.82));
        c+=led*(.012 + .091*pow(flare,18.)*exp(-abs(row-.82)*11.));
        c*=.74+.26*smoothstep(.03,.47,abs(side));
        gl_FragColor=vec4(c,1.);
      }
    `,
  });
  mesh(stage, bowl, seats, 0, -3.45, 0);

  // A dark wash of violet haze in the pit, with reflected side lighting.
  const mist = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: panelVert,
    fragmentShader: `
      varying vec2 at;
      uniform float clock, kick;
      float hash(vec2 p) {return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
      float cloud(vec2 p) {
        vec2 f = fract(p); f=f*f*(3.-2.*f);
        vec2 i = floor(p);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
      }
      void main(){
        vec2 p = (at-.5)*27.;
        float h = cloud(p*.54+clock*.045) + .45*cloud(p*1.24-clock*.1) + .22*cloud(p*3.2);
        vec3 glow = mix(vec3(.31,.03,.51),vec3(.0,.2,.5),smoothstep(-5.,4.,p.y));
        vec3 c = vec3(.004,.002,.019) + glow * h*h * (.095+kick*.033);
        gl_FragColor=vec4(c,1.);
      }
    `,
  });
  mesh(stage, new THREE.PlaneGeometry(36, 36), mist, 0, -5.62, 0).rotation.x = -PI / 2;
}

function addTowers(stage, uniforms, fixtures, teams) {
  const bar = new THREE.BoxGeometry(0.61, 6, 0.68);
  const columns = [];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 27; i++) {
      const k = i % 9;
      const front = i >= 18;
      const z = front ? 2.96 + (i - 18) * 0.704 : -11.32 + i * 0.743 + (i > 8 ? 0.97 : 0);
      const x = s * (front ? 6.88 : i < 9 ? 8.02 + 0.084 * k : 7.69 - 0.089 * k);
      const y = front ? -0.4 : -0.83;
      const color = i < 9 ? teams[1] : i < 18 ? '#854bff' : teams[0];
      columns.push({ x, y, z, i, s, color });
      if (k === 4) {
        fixtures.bar('#111124', [x, -3.74, z], [1.25, 0.58, 6.7]);
        fixtures.bar(color, [x - s * 0.654, -3.65, z], [0.04, 0.06, 6.64], undefined, 1.8);
      }
    }
  }
  const panel = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute vec3 hue;
      attribute vec2 info;
      varying vec3 color;
      varying vec2 at, data;
      varying float side;
      void main(){
        at=uv; data=info; color=hue;
        side=abs(normal.y)>.1?0.:abs(normal.z)>.1?.58:1.;
        gl_Position=projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec3 color;
      varying vec2 at,data;
      varying float side;
      uniform float clock,kick;
      uniform float bands[12];
      void main(){
        float p = data.x;
        float env = .44 + .11*cos(clock*2.+p) + .075*sin(p*4.1-clock*3.4);
        float energy = bands[int(data.y)]*.43 + kick * (.11+.061*sin(p));
        float level = clamp(env + energy, .13,.953);
        float line = floor(at.y*32.);
        vec3 hue = mix(color,vec3(.21,.032,.88),.52);
        vec3 c = vec3(.005,.004,.015);
        float mask = step(.077,at.x)*step(at.x,.923)*step(.16,fract(at.y*32.));
        float pulse = 1.-smoothstep(0.,.1,abs(line/32. - level));
        float led = step(line,floor(level*32.));
        c += hue * step(.975,at.x)*.094;
        float pixel = smoothstep(.09,.24,at.x)*smoothstep(.09,.24,1.-at.x);
        vec3 lit = mix(hue,color,at.y) * (.099+.44*at.y*at.y+.47*pulse);
        c += mask*side*(hue*.038+led*lit)*(.7+.3*pixel);
        c += side*.09*color*exp(-7.*abs(at.y-level));
        c += mask*side*step(abs(line-floor(level*32.)),.1)*color*.92;
        c += .055*color*step(.96,at.x)*side*step(.5,fract(at.y*8.));
        c *= mix(.09,1.,smoothstep(.04,.35,at.y)) * .7;
        gl_FragColor=vec4(c,1.);
      }
    `,
  });
  const bank = new THREE.InstancedMesh(bar, panel, columns.length);
  const hue = [],
    info = [];
  columns.forEach(({ x, y, z, i, s, color }, j) => {
    bank.setMatrixAt(j, new THREE.Matrix4().makeTranslation(x, y, z));
    hue.push(...lamp(color).toArray());
    info.push(i * 0.73 + s * 0.31, (i * 5 + (s === 1 ? 2 : 0)) % 12);
  });
  bar.setAttribute('hue', new THREE.InstancedBufferAttribute(new Float32Array(hue), 3));
  bar.setAttribute('info', new THREE.InstancedBufferAttribute(new Float32Array(info), 2));
  stage.add(bank);
}

// One transparent faceplate per woofer, all in a single draw. The pulse
// symbol rides on the cone, with a ring of independently driven VU segments.
function addSpeakerMeters(stage, uniforms, speakers) {
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 st;
      varying vec3 tint;
      void main(){
        tint=instanceColor;
        st=(uv-.5)*2.;
        vec3 p=position;
        p.z += .132 * (1. - smoothstep(.21,.48,length(st)));
        gl_Position=projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p,1.);
      }
    `,
    fragmentShader: `
      varying vec2 st;
      varying vec3 tint;
      uniform float clock, kick;
      uniform float bands[12];
      float segment(vec2 p, vec2 a, vec2 b){
        vec2 ab=b-a;
        return length(p-a-ab*clamp(dot(p-a,ab)/dot(ab,ab),0.,1.));
      }
      void main(){
        float r=length(st);
        float theta=atan(st.y,st.x)/6.2831853+.5;
        float angle=fract(theta*48.);
        float power=clamp(bands[int(mod(floor(theta*48.),12.))]+kick*.32,0.,1.);
        float gate=step(.18,angle) * step(angle,.86);
        float chase=fract(theta*4.+clock*.38);
        float activeArc=step(.3,chase);
        float rim=smoothstep(.69,.726,r)* (1.-smoothstep(.747+.086*power,.76+.086*power,r));
        float ring=gate*rim*(.32+.65*power)*(.38+.62*activeArc);
        ring+=.39*(1.-smoothstep(.007,.018,abs(r-.876)))*step(.6,chase);
        vec2 p=st;
        p.x=abs(p.x);
        if(st.x<0.)p.y=-p.y;
        float d=min(segment(p,vec2(0.),vec2(.063,.124)),segment(p,vec2(.063,.124),vec2(.138,0.)));
        d=min(d,segment(p,vec2(.138,0.),vec2(.23,0.)));
        float pulse=1.-smoothstep(.018,.038,d);
        vec3 c=tint*(ring + pulse*(.51+.84*kick) + .104*exp(-d*11.));
        c+=tint*exp(-abs(r-.77)*18.)*.085*(1.+kick);
        gl_FragColor=vec4(c,1.);
      }
    `,
  });
  const plates = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2.04, 2.04, 10, 10),
    material,
    speakers.length,
  );
  const helper = new THREE.Object3D();
  speakers.forEach(({ color, position, rotation, size }, index) => {
    helper.position.set(...position);
    helper.rotation.set(...rotation, 'YXZ');
    helper.scale.set(...size);
    helper.updateMatrix();
    plates.setMatrixAt(index, helper.matrix);
    plates.setColorAt(index, lamp(color, 1.25));
  });
  stage.add(plates);
}

function addRigging(stage, uniforms, f, teams) {
  const speakers = [];
  const rim = new THREE.TorusGeometry(1, 0.022, 5, 56);
  const cone = new THREE.CylinderGeometry(0.86, 1, 0.32, 36).rotateX(PI / 2);
  const cap = new THREE.SphereGeometry(0.34, 24, 12);
  const rings = new THREE.TorusGeometry(1, 0.043, 6, 48);
  const rivet = new THREE.CylinderGeometry(0.055, 0.055, 0.047, 6).rotateX(PI / 2);
  for (const s of [-1, 1]) {
    for (const [x, y, z, scale] of [
      [5.93, -0.32, -8.31, 1.14],
      [5.68, -1.34, 0.07, 0.93],
      [5.85, -1.77, 6.01, 1.04],
    ]) {
      const a = -s * 0.58;
      const neon = z < 0 ? teams[1] : z < 1 ? '#9754ff' : teams[0];
      const pos = (dx, dy, dz) => [
        s * x + (dx * cos(a) + dz * sin(a)) * scale,
        y + (dy + dz * 0.32) * scale,
        z + (-dx * sin(a) + dz * cos(a)) * scale,
      ];
      const rot = [-0.32, a, 0];
      const size = [scale, scale, scale];
      speakers.push({ color: neon, position: pos(0, 0, 0.437), size, rotation: rot });
      f.bar('#17162b', pos(0, 0, -0.65), [2.42 * scale, 2.44 * scale, 1.38 * scale], rot);
      f.bar('#0d0d1c', pos(0, 0, -0.12), [2.21 * scale, 2.22 * scale, 0.59 * scale], rot);
      f.add(cone, f.paint, '#434164', pos(0, 0, 0.18), size, rot);
      f.add(
        cone,
        f.paint,
        '#121125',
        pos(0, 0, 0.24),
        size.map((v) => v * 0.84),
        rot,
      );
      f.add(cap, f.paint, '#22213c', pos(0, 0, 0.34), [scale, scale, scale * 0.52], rot);
      f.add(
        rim,
        f.led,
        lamp(neon, 0.64),
        pos(0, 0, 0.33),
        size.map((v) => v * 0.885),
        rot,
      );
      f.add(
        rim,
        f.led,
        lamp(neon, 1.47),
        pos(0, 0, 0.43),
        size.map((v) => v * 0.36),
        rot,
      );
      for (const r of [0.49, 0.58, 0.67, 0.79, 0.96]) {
        f.add(
          rings,
          f.paint,
          r > 0.93 ? '#353450' : '#21213a',
          pos(0, 0, 0.379),
          size.map((v) => v * r),
          rot,
        );
      }
      for (const k of [-1, 1]) {
        for (const j of [-1, 1]) f.add(rivet, f.paint, '#a1a4c0', pos(k * 0.99, j * 0.99, 0.197), size, rot);
        f.bar('#363658', pos(k * 1.17, 0, 0.049), [0.12, 2.31 * scale, 0.186], rot);
        f.bar('#393858', pos(0, k * 1.16, 0.042), [2.39 * scale, 0.116, 0.185], rot);
        f.bar(neon, pos(k * 1.127, 0, 0.131), [0.026, 1.77 * scale, 0.052], rot, 0.93);
        for (let i = 0; i < 3; i++)
          f.bar('#9396bc', pos(k * (0.94 - i * 0.108), -0.96, 0.19), [0.04, 0.145, 0.06], [-0.32, a, 0.38]);
      }
    }
    // Tracks running below the catwalk.
    f.bar('#141228', [s * 4.73, -2.63, 0], [0.76, 0.4, 21]);
    for (const k of [-1, 1]) {
      f.bar(k < 0 ? teams[1] : teams[0], [s * 4.47, -2.27, k * 5.36], [0.037, 0.045, 10.67], undefined, 0.95);
      f.bar('#62588f', [s * 4.77, -2.38, k * 5.36], [0.19, 0.04, 10.67]);
    }
    for (let i = 0; i < 27; i++) f.bar('#655989', [s * 4.74, -2.36, i * 0.71 - 9.18], [0.77, 0.02, 0.07]);
  }
  addSpeakerMeters(stage, uniforms, speakers);
}

function addBeams(stage, uniforms, fixtures, teams) {
  const beams = [];
  const beamGeo = new THREE.CylinderGeometry(1, 0.069, 1, 24, 1, true).translate(0, 0.5, 0);
  const emit = new THREE.SphereGeometry(0.17, 12, 8);
  const up = new THREE.Vector3(0, 1, 0);
  for (const s of [-1, 1]) {
    for (const [x, y, z, dx, dy, dz, w, tint] of [
      [4.65, -0.27, -8.37, 5, 7, -4, 1.02, teams[1]],
      [4.66, -0.27, -8.41, -5, 8, -6, 0.87, '#7e44ff'],
      [6.46, 1.67, -8.59, -11, 4, -5, 0.64, '#a288ff'],
      [5.65, -2.25, -3.7, 3, 10, -1, 1.19, '#944bff'],
      [4.76, -1.8, 2.45, 4, 11, -5, 1.07, '#0f82ff'],
      [4.76, -1.8, 5.14, 2.37, 9, -5, 0.92, teams[0]],
      [9.26, -0.84, -4.24, -4, 9, -5, 0.95, '#a082ff'],
    ]) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...uniforms, hue: { value: lamp(tint) } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        vertexShader: `
          varying float distanceAlong, density;
          void main(){
            vec4 p=modelViewMatrix*vec4(position,1.);
            density = clamp(dot(normalize(-p.xyz), normalize(normalMatrix*normal)),0.,1.);
            distanceAlong=uv.y;
            gl_Position=projectionMatrix*p;
          }
        `,
        fragmentShader: `
          varying float distanceAlong,density;
          uniform vec3 hue;
          uniform float kick;
          void main(){
            float d=max(0.,distanceAlong);
            float falloff = pow(max(0.,1.-d),1.19)*(.28+.19*kick)+.72*exp(-21.*d);
            float filament=pow(clamp(density,0.,1.),29.)*.36;
            gl_FragColor=vec4(hue*falloff*(density*density + filament),1.);
          }
        `,
      });
      const beam = mesh(stage, beamGeo, mat, s * x, y, z);
      beams.push({ beam, s, dx, dy, dz, w });
      fixtures.add(emit, fixtures.led, lamp(tint, 4.1), [s * x, y, z]);
      fixtures.bar('#302e51', [s * x, y - 0.33, z], [0.51, 0.58, 0.62]);
    }
  }
  const target = new THREE.Vector3();
  return (t) =>
    beams.forEach(({ beam, s, dx, dy, dz, w }, i) => {
      target.set(s * (dx + 2.01 * sin(t * 0.89 + i * 0.9)), dy, dz);
      beam.scale.set(w, target.length(), w);
      beam.quaternion.setFromUnitVectors(up, target.normalize());
    });
}

function addAir(stage, uniforms) {
  const points = new THREE.BufferGeometry();
  const pos = [];
  for (let i = 0; i < 760; ++i) {
    const side = i % 2 ? 1 : -1;
    pos.push(side * (4.35 + Math.random() * 8), Math.random() * 12 - 5, Math.random() * 24 - 16);
  }
  points.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const material = new THREE.ShaderMaterial({
    uniforms,
    depthWrite: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float clock, kick;
      varying vec3 hue;
      void main(){
        vec3 p = position;
        p.x += .27*sin(clock + p.y);
        p.y = mod(p.y + clock*(.24+.08*sin(p.z)),12.)-5.;
        vec4 mv=modelViewMatrix*vec4(p,1.);
        hue=mix(vec3(1.,.028,.29),vec3(.04,.58,1.),smoothstep(-7.,5.,p.z));
        hue *= .72 + .45*sin(p.x*6.+clock*2.6)+kick*.26;
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp((34.+24.*sin(p.z*6.))/(-mv.z),1.,5.);
      }
    `,
    fragmentShader: `
      varying vec3 hue;
      void main(){
        float k=max(0.,1.-length(gl_PointCoord-.5)*2.);
        gl_FragColor=vec4(hue,k*k);
      }
    `,
  });
  stage.add(new THREE.Points(points, material));
}

function setup(parent, slot) {
  const teams = slot ? [TEAM[1], TEAM[0]] : TEAM;
  const stage = new THREE.Group();
  const fixtures = new Fixtures();
  parent.add(stage);
  stage.rotation.y = slot ? PI : 0;
  const uniforms = { clock: { value: 0 }, kick: { value: 0 }, bands: { value: new Float32Array(12) } };
  addStands(stage, uniforms);
  addTowers(stage, uniforms, fixtures, teams);
  addRigging(stage, uniforms, fixtures, teams);
  const move = addBeams(stage, uniforms, fixtures, teams);
  addAir(stage, uniforms);
  fixtures.install(stage);
  return {
    stage,
    update(time, pulse, spectrum) {
      uniforms.clock.value = time;
      uniforms.kick.value = pulse;
      if (spectrum) uniforms.bands.value.set(spectrum);
      move(time);
    },
  };
}

// Both camera ends need front-facing speaker cabinets. Build the second set
// of fixtures only for an online match viewed from the opposite end.
export function createVenue(parent) {
  const views = [];
  let current;
  return {
    update(slot, time, pulse, spectrum) {
      if (views[slot] !== current || !current) {
        if (current) current.stage.visible = false;
        current = views[slot] ??= setup(parent, slot);
        current.stage.visible = true;
      }
      current.update(time, pulse, spectrum);
    },
  };
}
