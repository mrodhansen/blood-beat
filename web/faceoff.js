import * as THREE from './vendor/three.module.min.js';
import { createCharacter3D } from './characters3d.js';

// A two-color screen print behind the real, animated fighters.
const print = `
  varying vec2 st;
  uniform float time, outcome;
  uniform vec2 size;
  float hash(vec2 p){ return fract(52.982*fract(dot(p,vec2(.06711,.00584)))); }
  float streak(vec2 p, float velocity) {
    p.y += .067*p.x;
    p *= vec2(.0018,.37);
    float lean=hash(vec2(7.,floor(p.y)));
    p.x -= time * velocity*(lean+.32) + lean*14.;
    vec2 id=floor(p);
    vec2 sub=fract(p);
    return step(.854, hash(id))*step(.42, sub.y) * (.15+.85*smoothstep(.21,.99,sub.x));
  }
  void main() {
    vec2 p=(st-.5)*size;
    float y=p.y;
    float split=p.x-.241*y;
    float edge=abs(split);
    float side=step(0.,split);
    if(outcome<0.)side=1.-side;
    vec3 ink=vec3(.003,.002,.016);
    vec3 paper=mix(vec3(.003,.48,.93),vec3(.98,.009,.109),side);
    vec3 highlight=mix(vec3(.14,1.,1.),vec3(1.,.17,.22),side);
    vec3 dark=mix(vec3(.007,.052,.23),vec3(.24,.001,.063),side);
    vec2 local=vec2(abs(p.x)-372.,y-42.);
    float dist=length(local*vec2(.93,1.));
    float aura=max(0.,1.-dist/560.);
    float a=atan(local.y,local.x);
    vec3 color=mix(ink,dark,aura);
    color+=paper*pow(aura,1.44)*1.18;
    vec2 slant=vec2(split,p.y-.106*p.x);
    float dots = 1.-smoothstep(.27,.4,length(fract(slant*.153)-.5));
    color *= 1.-dots*clamp(.82-1.46*aura,0.,.94);
    // Flecks of ink, broken rings and slanted speed lines
    float speed=streak(vec2(split,y), .44);
    float s=abs(split+(.78+side*.15)*y);
    float longMark=step(290.,s)*step(s,408.)+.5*step(434.,s)*step(s,464.);
    color += .16*paper*longMark;
    float hatch=step(.79,fract(s*.064));
    color += .36*hatch*paper*step(458.,s)*step(s,527.);
    float dial = abs(dist - 294.);
    color+= .29*highlight*(1.-smoothstep(1.,2.,dial))*step(.59,sin(a*5.+time*.16));
    color+= .42*paper*step(.52,fract(a*28.65))*(1.-smoothstep(6.,7.,abs(dist-280.)));
    color+= speed * highlight * (.17+aura);
    float grain=hash(floor(p));
    float cut=hash(vec2(14.,floor((y-.07*p.x)*.08)));
    float tear=edge + 74.*pow(cut,16.) + grain*4.;
    color *= .16+.84*smoothstep(4.,105.,tear);
    color += paper*(1.-smoothstep(1.,4.,abs(tear-18.)))*.91;
    color += highlight*(1.-smoothstep(.5,2.5,abs(tear-27.)))*.6;
    color += ink + paper*.01;
    color *= .24+.76*smoothstep(-351.,-24.,y);
    color *= 1.-.92*smoothstep(171.,423.,y);
    color *= .91+.19*grain;
    if(outcome!=0.) {
      color*=1.-smoothstep(-28.,115.,split)*.82;
      color+=vec3(.034,.002,.073)*smoothstep(0.,275.,split);
    }
    gl_FragColor=vec4(color,1.);
  }
`;

function backdrop(scene) {
  const uniforms = { time: { value: 0 }, outcome: { value: 0 }, size: { value: new THREE.Vector2() } };
  const mat = new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms,
    vertexShader: `varying vec2 st;
      void main(){ st=uv; gl_Position=vec4(position.xy,1.,1.); }`,
    fragmentShader: print,
  });
  const poster = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  poster.frustumCulled = false;
  poster.renderOrder = -10;
  scene.add(poster);
  return uniforms;
}

export class FaceOff {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-2, 2, 2, 0, 0.1, 14);
    this.camera.position.set(0, 0, 6);
    this.print = backdrop(this.scene);
    this.roster = [new Map(), new Map()];
    this.current = [null, null];
    this.age = [0, 0];
    const key = new THREE.DirectionalLight('#fff1dc', 2.52);
    key.position.set(-2.7, 4.7, 6.6);
    const blue = new THREE.DirectionalLight('#00d9ff', 2.51);
    blue.position.set(-6, 2, -4);
    const red = new THREE.DirectionalLight('#ff195e', 2.98);
    red.position.set(6, 1, -3);
    this.scene.add(new THREE.HemisphereLight('#fff7ff', '#ffb5b9', 1.68), key, blue, red);
  }

  show(slot, code) {
    const prev = this.current[slot];
    if (prev?.code === code) return;
    if (prev) this.scene.remove(prev.root);
    if (!this.roster[slot].has(code)) this.roster[slot].set(code, createCharacter3D(code, slot));
    const rig = this.roster[slot].get(code);
    this.scene.add(rig.root);
    this.current[slot] = rig;
    this.age[slot] = 0;
  }

  render(post, width, height, dt, time, online, outcome = 0) {
    const scale = Math.min(width / 1440, height / 900);
    const w = width / scale,
      h = height / scale;
    this.print.size.value.set(w, h);
    this.print.time.value = time;
    this.print.outcome.value = outcome;
    const camera = this.camera;
    camera.left = -w / 800;
    camera.right = w / 800;
    camera.top = 1.34 + h / 800;
    camera.bottom = 1.34 - h / 800;
    camera.updateProjectionMatrix();
    this.current.forEach((rig, i) => {
      if (!rig) return;
      rig.root.visible = !online || i === 0;
      const sign = i === 0 ? -1 : 1;
      const beat = time * 0.96 + i * 0.15;
      const intro = Math.max(0, 1 - (this.age[i] += dt) / 0.32) ** 3;
      const pulse = 0.36 * Math.cos(beat * Math.PI * 2);
      const angle = rig.code === 'bastion' ? 0.57 : rig.code === 'vex' ? 0.515 : 0.42;
      rig.update(dt, {
        pulse,
        tSec: time,
        beat,
        player: {},
        lobby: true,
        outcome,
        angle: -sign * (angle + 0.37 * intro + 0.052 * Math.sin(time * 1.4 + i)),
      });
      rig.root.position.x = sign * ((rig.code === 'bastion' ? 0.962 : 0.925) + 0.33 * intro);
      rig.root.position.y += 0.026 * Math.sin(time * 2.4 + i) - (rig.code === 'lyra' ? 0.168 : -0.025);
      if (outcome) rig.root.position.y += 0.026;
    });
    post.render(this.scene, camera, 0, 0.33);
  }
}
