import * as THREE from './vendor/three.module.min.js';
import { makeModel } from './fighter-models.js';

const { sin, cos, PI } = Math;
const { clamp, damp } = THREE.MathUtils;
const down = new THREE.Vector3(0, -1, 0);
const axis = new THREE.Vector3(),
  bend = new THREE.Vector3(),
  reach = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const angles = new THREE.Euler(0, 0, 0, 'YXZ');

// Two-link inverse kinematics. The pole specifies the knee / elbow side of
// the bend. Target, pole and final orientation all live in the parent's frame.
function poseLimb(upper, lower, end, goal, pole, orientation) {
  const a = -lower.position.y,
    b = -end.position.y;
  axis.subVectors(goal, upper.position);
  const d = clamp(axis.length(), Math.abs(a - b) + 0.001, a + b - 0.0001);
  axis.normalize();
  const length = (a * a - b * b + d * d) / (2 * d);
  bend.copy(pole).addScaledVector(axis, -pole.dot(axis)).normalize();
  reach
    .copy(axis)
    .multiplyScalar(length)
    .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - length * length)));
  bend.copy(axis).multiplyScalar(d).sub(reach).normalize();
  upper.quaternion.setFromUnitVectors(down, reach.normalize());
  rotation.setFromUnitVectors(down, bend);
  lower.quaternion.copy(upper.quaternion).invert().multiply(rotation);
  end.quaternion.copy(rotation).invert().multiply(orientation);
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Q = (x, y, z) => new THREE.Quaternion().setFromEuler(angles.set(x, y, z));
const dir = [-1, 1];
const unit = (x) => clamp(x, 0, 1);
const weight = (ms, time) => Math.sin(unit((ms || 0) / time) * PI * 0.67);

// Translucent skin just inside the modeled EQ rim. Strike rings are local to
// the drum so its tilt and the fighter's upper-body motions stay in sync.
function bassDrum(parent) {
  const wave = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { wave },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: `
      varying vec2 at;
      void main(){at=(uv-.5)*2.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader: `
      varying vec2 at;
      uniform float wave;
      void main(){
        float r=length(at);
        if (r>1.) discard;
        float radial=abs(r-fract(wave));
        float sweep=exp(-19.*radial);
        float hub=exp(-20.*abs(r-.28));
        float ring=1.-smoothstep(.018,.04,abs(r-.75));
        vec3 c=vec3(.064,.019,.047) + vec3(1.,.154,.002)*(.1+1.52*sweep+.36*ring);
        c+=vec3(2.,1.16,.22) * (hub+smoothstep(.89,1.,r));
        gl_FragColor=vec4(c,.89);
      }
    `,
  });
  parent.add(new THREE.Mesh(new THREE.PlaneGeometry(0.906, 0.906), mat));
  return wave;
}

export function createCharacter3D(code, slot) {
  const { root, bones: b, light } = makeModel(code);
  const vex = code === 'vex',
    heavy = code === 'bastion',
    lyra = code === 'lyra';
  const strike = heavy ? bassDrum(b.Drum) : null;
  const facing = slot ? 1 : -1;
  const rest = heavy ? 0.92 : 0.94;
  const ankleHeight = heavy ? 0.16 : 0.14;
  const castOrigin = b.Performance.position.clone();
  let lean = 0,
    stride = 0,
    turn = 0,
    cast = 0,
    recoil = 0;
  let step = 0,
    slam = 0;
  const baseYaw = slot === 0 ? PI : 0;

  function reset() {
    lean = stride = turn = cast = recoil = step = slam = 0;
  }

  function update(dt, ctx) {
    const { pulse, tSec: t, player: p, moveVelX = 0, moveVelZ = 0, guard = 0, near, lobby = false } = ctx;
    const beat = ctx.beat * PI * 2;
    const sway = sin(beat * 0.5),
      lift = 1 - cos(beat);
    const combo = unit((p.combo || 0) / 12);
    const solo = !!p.fnf?.active;
    const lane = p.lastFnfLane;
    const pose = weight(p.fnfPoseMs, 320);
    const side = (lane === 0 ? -1 : lane === 3 ? 1 : 0) * pose;
    const up = lane === 2 ? pose : 0,
      crouch = lane === 1 ? pose : 0;
    const hit = weight(p.hitFlashMs, 280);
    const fire = solo ? 0 : weight(p.castFlashMs, 650);
    const speed = clamp(facing * moveVelX * 0.055, -1, 1);
    lean = damp(lean, speed, 19, dt);
    stride = damp(stride, clamp(facing * moveVelZ * 0.06, -1, 1), 19, dt);
    step = Math.max(step - dt * 5.8, Math.abs(speed), Math.abs(stride));
    recoil = damp(recoil, Math.max(weight(p.shootAnimMs, 260), fire), 30, dt);
    slam = damp(slam, weight(p.shieldAnimMs, 280), 24, dt);
    cast = damp(cast, solo ? 1 : 0, 17, dt);
    turn = damp(turn, near && solo ? 1 : 0, 12, dt);

    const levitation = lyra && !lobby ? 0.19 + lift * 0.046 + sin(t * 2.7) * 0.026 : 0;
    const hop = 0.19 * up + 0.18 * sin(turn * PI) + step * 0.071;
    root.position.set(0.301 * guard, levitation + hop, -0.18 * hit * facing);
    root.rotation.y = lobby ? ctx.angle : baseYaw + turn * PI - facing * guard * 0.33 * (1 - cast);
    const dip = (0.052 * pulse + 0.02 * cos(beat) + 0.12 * crouch + 0.087 * slam) * (heavy ? 0.8 : 1);
    const stance = (heavy ? 0.452 : lyra ? 0.216 : 0.362) - 0.059 * Math.abs(guard);
    b.Pelvis.position.set(
      0.032 * sway + 0.076 * side + lean * 0.048 + 0.086 * guard * facing * cos(turn * PI),
      rest - (lyra ? 0.046 : 0.104) - dip,
      0,
    );
    for (const s of dir) {
      const k = s > 0 ? 'L' : 'R';
      const plie = lyra && s < 0 ? 0.24 + 0.051 * sway : 0;
      const target = V(
        s * stance - lean * 0.13,
        ankleHeight + plie + (s * lean > 0 ? step * 0.174 : 0),
        (lyra ? 0.09 : 0.153) * s - 0.204 * stride - plie,
      ).sub(b.Pelvis.position);
      poseLimb(
        b['Hip' + k],
        b['Knee' + k],
        b['Foot' + k],
        target,
        V(s * 0.57, 0, 1),
        Q(0.11 * step + (lyra ? 0.37 + plie : 0), s * 0.29, 0),
      );
    }

    const groove = 0.026 * sway + 0.052 * cast * sin(beat);
    const yaw =
      (vex ? (near ? -0.12 : -0.38) : heavy ? 0.255 : -0.31) * (1 - cast) + 0.42 * side + 0.14 * lean;
    b.Torso.rotation.set(
      0.113 + 0.21 * stride - 0.42 * hit - 0.2 * recoil + 0.4 * slam + 0.34 * crouch - 0.26 * up,
      yaw + groove + 0.17 * recoil,
      -lean * 0.33 - 0.32 * side + groove,
      'YXZ',
    );
    b.Head.rotation.set(
      0.115 * pulse - 0.076 - 0.09 * hit - 0.18 * up,
      -yaw * 0.82 + 0.11 * side,
      -0.046 * sway - 0.12 * side,
    );
    if (lobby) {
      b.Head.rotation.y += (slot ? -1 : 1) * (vex ? 0.147 : heavy ? 0.118 : 0.06);
      b.Head.rotation.x -= 0.052 + 0.15 * ctx.outcome;
      if (ctx.outcome < 0) b.Torso.rotation.x += 0.095;
    }
    b.Hair.rotation.x = -0.057 * pulse + 0.05 * stride;

    b.Performance.visible = cast > 0.13;
    b.Performance.position.copy(castOrigin);
    if (b.Performance.visible) {
      if (heavy) {
        strike.value = ctx.beat * 2;
        b.Drum.position.z = 0.587;
        b.Drum.rotation.set(-1.04 - 0.25 * crouch, 0, t * 1.16);
        b.Drum.scale.setScalar(1.09 + pulse * 0.045);
        b.Performance.position.y = 0.187 + 0.027 * cos(beat);
      } else {
        b.Performance.position.y += -0.053 + 0.036 * sway;
        b.Performance.rotation.set(-0.21 - 0.25 * crouch, 0, 0.22 * side);
      }
    }
    if (vex) {
      b.Carbine.visible = !b.Performance.visible;
      b.Strap.rotation.set(0.17 + 0.19 * sin(beat) + stride, 0, 0.27 + 0.17 * sin(t * 4.1) - 0.6 * lean);
    } else if (lyra) {
      b.Ponytail.rotation.set(
        0.03 + cos(beat - 0.95) * 0.132 + step * 0.31,
        -0.19 + sin(t * 3) * 0.16 - 0.41 * lean,
        0.15 * sway,
      );
      b.Halo.rotation.set(0.13 * sin(t * 2) - 0.17, t * 0.94, 0.14 * cos(t * 2.63), 'ZXY');
      b.Halo.position.y = (lobby ? 0.411 : 0.36) + 0.035 * lift;
      for (const s of dir) {
        const k = s > 0 ? 'L' : 'R';
        b['Scarf' + k].rotation.set(
          0.13 * sin(t * 5 + s) + step * 0.36,
          0.41 * lean - 0.09 * s,
          0.15 * cos(t * 4.2 + s) + 0.21 * side,
        );
        b['Fauld' + k].rotation.z = s * (0.34 + 0.067 * pulse + 0.17 * step);
      }
    }

    // VEX grips the receiver and the forward rail of the same rigid weapon.
    const aim = Q(
      0.24 - 0.26 * recoil - 0.09 * pulse,
      (near || lobby ? 1.69 : 1.31) * (1 - recoil) + 0.27 * recoil,
      -0.1 + recoil * 0.164,
    );
    const butt = V(-0.205 - 0.038 * recoil, 0.27 + 0.078 * recoil, 0.293 - recoil * 0.07);
    for (const s of dir) {
      const k = s === 1 ? 'L' : 'R';
      const right = s === -1;
      let target, hand;
      let pole = V(s, -0.72, -0.69);
      if (vex) {
        target = right ? butt.clone() : V(0.04, -0.031, 0.431).applyQuaternion(aim).add(butt);
        hand = right ? aim.clone() : Q(-1.33, -0.35, 0.57);
      } else if (heavy) {
        target = V(s * (0.58 + 0.032 * sway), 0.26 + s * 0.063 + 0.067 * pulse, 0.365 + 0.073 * s);
        if (right) target.lerp(V(-0.26, 0.43, 0.62), recoil);
        hand = Q(-1.24 - 0.34 * pulse, 0.27 * -s, 0.35 * s);
        pole = V(s * 0.42, -1, -0.4);
      } else {
        target = right ? V(-0.31, 0.36 + 0.06 * sway, 0.23) : V(0.48 + groove, 0.143 + 0.087 * sway, 0.18);
        target.lerp(right ? V(-0.095, 0.42, 0.51) : V(0.47, 0.24, 0.32), recoil);
        hand = right ? Q(-0.6 + recoil * 0.79, 0, -0.41) : Q(-0.8, -0.41, 0.32);
      }
      const liftHand = up * 0.33 - crouch * 0.21 + s * side * 0.23;
      let dance;
      if (heavy) {
        const strike = (1 + s * cos(beat)) * 0.5;
        dance = V(
          s * (0.41 + up * 0.23 + strike * 0.111),
          0.314 + liftHand + 0.33 * strike,
          0.482 - 0.12 * strike,
        );
      } else if (lyra) dance = right ? V(-0.137, 0.441, 0.315) : V(0.69, 0.53 + liftHand + 0.2 * sway, 0.158);
      else dance = V(0.28 * s + 0.116 * side, 0.31 + s * 0.048 + 0.062 * sin(beat + s), 0.4);
      target.lerp(dance, cast).lerp(V(0.324 * s, 0.16 - 0.08 * slam, 0.501), slam);
      target.x += 0.08 * step * s;
      if (cast > 0) hand.slerp(Q(lyra && right ? 0.04 : -1.12, 0, lyra && right ? -0.45 : -0.41 * s), cast);
      poseLimb(b['Arm' + k], b['Elbow' + k], b['Wrist' + k], target, pole, hand);
    }

    light.pulseLight.value = (lobby ? 1.38 : 1.05) + pulse * 0.56 + combo * 0.47 + cast * 0.58;
    light.damage.value = hit * hit * 0.42;
  }

  return { root, code, update, reset, feet: [b.FootL, b.FootR] };
}
