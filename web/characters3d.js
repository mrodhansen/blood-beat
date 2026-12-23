import * as THREE from './vendor/three.module.min.js';

// Real articulated 3D cyber-fighter models (NO 2D sprites!) for VEX, BASTION, and LYRA.
// Each character returns { root, parts, animate(dt, ctx) } with full 3D combat & FNF dance animations.

function matGlow(color, intensity = 1.6) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.2,
    metalness: 0.3,
  });
}

function matArmor(color, metalness = 0.65, roughness = 0.3) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness,
    roughness,
  });
}

function buildVexRig() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const dark = matArmor('#151728', 0.72, 0.28);
  const jacket = matArmor('#1f233d', 0.45, 0.42);
  const cyan = matGlow('#00f0ff', 1.8);
  const magenta = matGlow('#ff2a9d', 1.7);
  const white = matArmor('#dfe8ff', 0.35, 0.35);

  // Legs + hover-sneakers
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.22, 0.72, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.22, 0.72, 0);
  const thighGeo = new THREE.CapsuleGeometry(0.11, 0.36, 5, 8);
  const bootGeo = new THREE.BoxGeometry(0.22, 0.2, 0.34);
  const soleGeo = new THREE.BoxGeometry(0.24, 0.06, 0.36);

  for (const leg of [leftLeg, rightLeg]) {
    const thigh = new THREE.Mesh(thighGeo, dark);
    thigh.position.y = -0.25;
    const boot = new THREE.Mesh(bootGeo, white);
    boot.position.set(0, -0.58, 0.04);
    const sole = new THREE.Mesh(soleGeo, cyan);
    sole.position.set(0, -0.68, 0.04);
    leg.add(thigh, boot, sole);
  }
  body.add(leftLeg, rightLeg);

  // Sleek cyber-jacket torso
  const torso = new THREE.Group();
  torso.position.y = 1.05;
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 0.36), jacket);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.055, 8, 16), magenta);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.31;
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 0.08), cyan);
  spine.position.set(0, 0.02, -0.2);
  torso.add(chest, collar, spine);
  body.add(torso);

  // Head + glowing cyan visor + spiky neon hair crest
  const head = new THREE.Group();
  head.position.set(0, 0.52, 0);
  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), dark);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.13, 0.22), cyan);
  visor.position.set(0, 0.02, 0.15);
  const crest = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.38, 5), white);
  crest.position.set(0, 0.26, -0.04);
  crest.rotation.x = -0.35;
  const streak = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.14), magenta);
  streak.position.set(0.09, 0.22, 0.02);
  streak.rotation.z = -0.3;
  head.add(skull, visor, crest, streak);
  torso.add(head);

  // Left arm (holo-keytar emitter) & Right arm (twin-barrel synth rail-carbine)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.42, 0.2, 0);
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.36, 5, 8);
  const lMesh = new THREE.Mesh(armGeo, jacket);
  lMesh.position.y = -0.2;
  const lCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.1, 10), magenta);
  lCuff.position.y = -0.4;
  leftArm.add(lMesh, lCuff);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.42, 0.2, 0);
  const rMesh = new THREE.Mesh(armGeo, jacket);
  rMesh.position.y = -0.2;
  const gun = new THREE.Group();
  gun.position.set(0, -0.34, 0.32);
  const gunBody = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.72), white);
  const barrel1 = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.85, 8), cyan);
  barrel1.rotation.x = Math.PI / 2;
  barrel1.position.set(-0.04, 0.04, 0.22);
  const barrel2 = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.85, 8), cyan);
  barrel2.rotation.x = Math.PI / 2;
  barrel2.position.set(0.04, 0.04, 0.22);
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.12), magenta);
  mag.position.set(0, -0.14, -0.05);
  gun.add(gunBody, barrel1, barrel2, mag);
  rightArm.add(rMesh, gun);

  // Floating holographic keytar shown when channeling FNF solo
  const keytar = new THREE.Group();
  keytar.position.set(0, -0.05, 0.5);
  const kBody = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.08), cyan);
  const kKeys = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.09, 0.1), magenta);
  kKeys.position.y = -0.06;
  keytar.add(kBody, kKeys);
  keytar.rotation.z = 0.25;
  keytar.visible = false;
  torso.add(leftArm, rightArm, keytar);

  return { root, parts: { body, torso, head, leftArm, rightArm, leftLeg, rightLeg, weapon: gun, castProp: keytar, accents: [cyan, magenta] } };
}

function buildBastionRig() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const obsidian = matArmor('#141620', 0.82, 0.28);
  const crimson = matArmor('#b51c2e', 0.6, 0.35);
  const gold = matGlow('#ffb703', 1.35);
  const core = matGlow('#ffd166', 2.0);
  const redGlow = matGlow('#ff3b30', 1.8);

  // Heavy mech legs
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.32, 0.78, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.32, 0.78, 0);
  for (const leg of [leftLeg, rightLeg]) {
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.3), obsidian);
    upper.position.y = -0.22;
    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.4, 0.38), obsidian);
    shin.position.set(0, -0.58, 0.04);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 0.4), gold);
    trim.position.set(0, -0.56, 0.05);
    leg.add(upper, shin, trim);
  }
  body.add(leftLeg, rightLeg);

  // Massive armored torso with glowing chest subwoofer
  const torso = new THREE.Group();
  torso.position.y = 1.2;
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.82, 0.56), obsidian);
  const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.32, 0.28, 8), crimson);
  waist.position.y = -0.46;
  const subRing = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.06, 10, 20), gold);
  subRing.position.set(0, 0.05, 0.3);
  const subCone = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.08, 0.08, 16), core);
  subCone.rotation.x = Math.PI / 2;
  subCone.position.set(0, 0.05, 0.28);
  torso.add(chest, waist, subRing, subCone);
  body.add(torso);

  // Armored helmet + glowing crimson visor + golden DJ headphones
  const head = new THREE.Group();
  head.position.set(0, 0.58, 0);
  const helm = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.38), obsidian);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.14), gold);
  brow.position.set(0, 0.14, 0.16);
  const eyeVisor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.08), redGlow);
  eyeVisor.position.set(0, 0.04, 0.19);
  const earL = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12), gold);
  earL.rotation.z = Math.PI / 2;
  earL.position.set(-0.23, 0.02, 0);
  const earR = earL.clone();
  earR.position.x = 0.23;
  head.add(helm, brow, eyeVisor, earL, earR);
  torso.add(head);

  // Oversized pauldron shoulders + twin BASS SUBWOOFER GAUNTLETS
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.68, 0.28, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.68, 0.28, 0);
  for (const [arm, side] of [[leftArm, -1], [rightArm, 1]]) {
    const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.44), gold);
    pauldron.position.y = 0.08;
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.58, 12), obsidian);
    forearm.position.set(0, -0.34, 0.14);
    forearm.rotation.x = 0.35;
    const speaker = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 16), core);
    speaker.rotation.y = side * (Math.PI / 2);
    speaker.position.set(side * 0.24, -0.36, 0.16);
    arm.add(pauldron, forearm, speaker);
  }

  // Airborne shockwave equalizer ring shown during FNF solo
  const castRing = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.06, 10, 24), core);
  castRing.position.set(0, 0.08, 0.62);
  castRing.visible = false;
  torso.add(leftArm, rightArm, castRing);

  return { root, parts: { body, torso, head, leftArm, rightArm, leftLeg, rightLeg, weapon: subCone, castProp: castRing, accents: [gold, core, redGlow] } };
}

function buildLyraRig() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const suit = matArmor('#1b1430', 0.5, 0.35);
  const violet = matGlow('#b54cff', 1.7);
  const emerald = matGlow('#00f5a0', 1.85);
  const chrome = matArmor('#d6ccff', 0.8, 0.2);

  // Floating cyber boots (levitates smoothly above the beat ring!)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.18, 0.82, 0);
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.18, 0.82, 0);
  for (const leg of [leftLeg, rightLeg]) {
    const legMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.4, 5, 8), violet);
    legMesh.position.y = -0.25;
    const heel = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), emerald);
    heel.position.y = -0.56;
    leg.add(legMesh, heel);
  }
  body.add(leftLeg, rightLeg);

  // Sleek aerodynamic vocalist torso + floating geometric skirt shards
  const torso = new THREE.Group();
  torso.position.y = 1.18;
  const coreBody = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.58, 10), suit);
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.065, 8, 16), emerald);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 0.26;

  // Articulated flowing glitch-ribbon trail behind Lyra
  const ribbon1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.05), emerald);
  ribbon1.position.set(-0.24, 0.08, -0.28);
  ribbon1.rotation.set(0.5, 0.2, 0.35);
  const ribbon2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.66, 0.05), violet);
  ribbon2.position.set(0.24, 0.02, -0.32);
  ribbon2.rotation.set(0.65, -0.2, -0.3);
  torso.add(coreBody, scarf, ribbon1, ribbon2);
  body.add(torso);

  // Head + glowing emerald headphones + levitating halo ring
  const head = new THREE.Group();
  head.position.set(0, 0.5, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 12), suit);
  const hair = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.46, 7), violet);
  hair.position.set(0, 0.18, -0.22);
  hair.rotation.x = -0.95;
  const phoneL = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), emerald);
  phoneL.position.set(-0.22, 0.02, 0);
  const phoneR = phoneL.clone();
  phoneR.position.x = 0.22;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.028, 8, 24), emerald);
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.3;
  head.add(skull, hair, phoneL, phoneR, halo);
  torso.add(head);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.34, 0.18, 0);
  const rightArm = new THREE.Group();
  rightArm.position.set(0.34, 0.18, 0);
  for (const arm of [leftArm, rightArm]) {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.34, 5, 8), suit);
    m.position.y = -0.18;
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.09), emerald);
    orb.position.y = -0.4;
    arm.add(m, orb);
  }

  // Floating crystalline mic & orbiting waveform rings during FNF solo
  const mic = new THREE.Group();
  mic.position.set(0, 0.34, 0.48);
  const micHead = new THREE.Mesh(new THREE.OctahedronGeometry(0.14), emerald);
  const micStem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.3, 8), chrome);
  micStem.position.y = -0.2;
  const waveRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.03, 8, 24), violet);
  mic.add(micHead, micStem, waveRing);
  mic.visible = false;
  torso.add(leftArm, rightArm, mic);

  return { root, parts: { body, torso, head, leftArm, rightArm, leftLeg, rightLeg, weapon: halo, castProp: mic, ribbons: [ribbon1, ribbon2], accents: [violet, emerald] } };
}

export function createCharacter3D(characterCode, side) {
  const rig =
    characterCode === 'bastion'
      ? buildBastionRig()
      : characterCode === 'lyra'
      ? buildLyraRig()
      : buildVexRig();

  // Face opponent across the 5x5 + 5x5 arena!
  // P1 is on +Z looking toward -Z (rotation.y = Math.PI). P2 is on -Z looking toward +Z (rotation.y = 0).
  const baseYaw = side === 0 ? Math.PI : 0;
  rig.root.rotation.y = baseYaw;

  return {
    code: characterCode,
    root: rig.root,
    parts: rig.parts,
    baseYaw,
    update(dtSec, ctx) {
      const { pulse, tSec, player, moveVelX, moveVelZ } = ctx;
      const p = rig.parts;
      const isCasting = !!(player.fnf?.active || player.castFlashMs > 0);
      const isHit = player.hitFlashMs > 0;
      const shootFrac = Math.min(1, (player.shootAnimMs || 0) / 260);
      const shieldFrac = Math.min(1, (player.shieldAnimMs || 0) / 280);
      const fnfPoseFrac = Math.min(1, (player.fnfPoseMs || 0) / 320);

      // Rhythmic BPM bounce + Lyra levitation
      const hover = characterCode === 'lyra' ? 0.24 + Math.sin(tSec * 4.5) * 0.1 : 0;
      p.body.position.y = hover + pulse * 0.14;
      const squash = 1 - pulse * 0.08;
      p.body.scale.set(1 + pulse * 0.06, squash, 1 + pulse * 0.06);

      // Dynamic movement lean + FNF 4-direction dance/shred pose!
      let targetTiltZ = -moveVelX * 0.06;
      let targetTiltX = moveVelZ * 0.05;
      let targetYawOff = 0;

      if (fnfPoseFrac > 0.01) {
        const lane = player.lastFnfLane;
        if (lane === 0) {
          targetTiltZ = 0.34 * fnfPoseFrac;
          targetYawOff = 0.38 * fnfPoseFrac;
        } else if (lane === 3) {
          targetTiltZ = -0.34 * fnfPoseFrac;
          targetYawOff = -0.38 * fnfPoseFrac;
        } else if (lane === 1) {
          p.body.position.y -= 0.22 * fnfPoseFrac;
          targetTiltX = 0.28 * fnfPoseFrac;
        } else if (lane === 2) {
          p.body.position.y += 0.26 * fnfPoseFrac;
          targetTiltX = -0.25 * fnfPoseFrac;
        }
      }

      if (isHit) {
        targetTiltX = -0.4;
      }

      p.torso.rotation.z += (targetTiltZ - p.torso.rotation.z) * Math.min(1, dtSec * 16);
      p.torso.rotation.x += (targetTiltX - p.torso.rotation.x) * Math.min(1, dtSec * 16);
      rig.root.rotation.y += (baseYaw + targetYawOff - rig.root.rotation.y) * Math.min(1, dtSec * 14);

      // Head nod to the beat
      p.head.rotation.x = pulse * 0.22;

      // Arm animations: Shoot recoil, Shield slam, or FNF hype pose!
      if (isCasting) {
        p.leftArm.rotation.x = -0.85 - pulse * 0.4;
        p.rightArm.rotation.x = -0.95 + pulse * 0.3;
        p.leftArm.rotation.z = 0.4;
        p.rightArm.rotation.z = -0.4;
      } else if (shootFrac > 0.01) {
        p.rightArm.rotation.x = -1.45 - shootFrac * 0.35;
        p.leftArm.rotation.x = -0.5;
        p.leftArm.rotation.z = 0.15;
        p.rightArm.rotation.z = 0;
      } else if (shieldFrac > 0.01) {
        p.leftArm.rotation.x = -1.35 * shieldFrac;
        p.rightArm.rotation.x = -1.35 * shieldFrac;
        p.leftArm.rotation.z = -0.35 * shieldFrac;
        p.rightArm.rotation.z = 0.35 * shieldFrac;
      } else {
        const sway = Math.sin(tSec * 6.0) * 0.12;
        p.leftArm.rotation.x = -0.25 + sway;
        p.rightArm.rotation.x = characterCode === 'vex' ? -0.95 : -0.35 - sway;
        p.leftArm.rotation.z = 0.12;
        p.rightArm.rotation.z = -0.12;
      }

      // Show holographic instrument / cast prop during FNF solo
      if (p.castProp) {
        p.castProp.visible = isCasting;
        if (isCasting) {
          p.castProp.rotation.z += dtSec * (characterCode === 'bastion' ? 3.5 : 0.8);
          if (characterCode === 'lyra') p.castProp.rotation.y += dtSec * 4.0;
        }
      }
      if (p.ribbons) {
        p.ribbons[0].rotation.x = 0.45 + Math.sin(tSec * 7.0) * 0.25;
        p.ribbons[1].rotation.x = 0.55 + Math.cos(tSec * 7.0) * 0.25;
      }

      // Boost emissive glow on beat & combo!
      const comboGlow = Math.min(1.2, (player.combo || 0) * 0.06);
      for (const m of p.accents) {
        m.emissiveIntensity = isHit ? 4.0 : 1.4 + pulse * 0.8 + comboGlow;
      }
    },
  };
}
