import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';

// The GLBs keep ordinary PBR materials for art tools. In game, batch all the
// rigid parts that move together, baking their different finishes into vertices.
const joints = new Set([
  'Body',
  'Pelvis',
  'Torso',
  'Head',
  'Hair',
  'Ponytail',
  'Halo',
  'Strap',
  'ScarfL',
  'ScarfR',
  'FauldL',
  'FauldR',
  'Carbine',
  'Mic',
  'Drum',
  'Performance',
  ...['Arm', 'Elbow', 'Wrist', 'Hip', 'Knee', 'Foot'].flatMap((name) => [name + 'L', name + 'R']),
]);

function batch(parts) {
  let count = 0,
    elements = 0;
  for (const part of parts) {
    count += part.geometry.attributes.position.count;
    elements += part.geometry.index.count;
  }

  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const finish = new Float32Array(count * 3);
  const indices = new Uint16Array(elements);
  let vertex = 0,
    index = 0;
  const normal = new THREE.Matrix3(),
    v = new THREE.Vector3();
  for (const { geometry, material, transform } of parts) {
    const { position, normal: n } = geometry.attributes;
    const glow =
      (material.emissiveIntensity * material.emissive.toArray().reduce((a, b) => a + b)) /
      Math.max(
        0.001,
        material.color.toArray().reduce((a, b) => a + b),
      );
    normal.getNormalMatrix(transform);
    for (let i = 0; i < position.count; i++) {
      const off = 3 * (vertex + i);
      v.fromBufferAttribute(position, i).applyMatrix4(transform).toArray(positions, off);
      v.fromBufferAttribute(n, i).applyNormalMatrix(normal).toArray(normals, off);
      material.color.toArray(colors, off);
      finish[off] = material.metalness;
      finish[off + 1] = material.roughness;
      finish[off + 2] = glow;
    }
    for (const i of geometry.index.array) indices[index++] = vertex + i;
    vertex += position.count;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('finish', new THREE.BufferAttribute(finish, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

function prepare(node) {
  const joint = new THREE.Group();
  joint.name = node.name;
  joint.position.copy(node.position);
  joint.quaternion.copy(node.quaternion);
  const inverse = node.matrixWorld.clone().invert();
  const parts = [];
  function visit(child) {
    if (joints.has(child.name)) {
      joint.add(prepare(child));
      return;
    }
    if (child.isMesh) {
      parts.push({
        geometry: child.geometry,
        material: child.material,
        transform: new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld),
      });
    }
    child.children.forEach(visit);
  }
  node.children.forEach(visit);
  if (parts.length) joint.add(new THREE.Mesh(batch(parts), null));
  return joint;
}

const models = new Map();
let loading;
export function loadFighters() {
  const loader = new GLTFLoader();
  loading ??= Promise.all(
    ['vex', 'bastion', 'lyra'].map(async (code) => {
      const { scene } = await loader.loadAsync('./assets/models/' + code + '.glb');
      scene.updateMatrixWorld(true);
      models.set(code, prepare(scene.getObjectByName('Body')));
    }),
  );
  return loading;
}

function createFinish(uniforms) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'attribute vec3 finish; varying vec3 vFinish;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vFinish = finish;');
    shader.fragmentShader =
      `
      uniform vec3 rimColor;
      uniform float pulseLight, damage;
      varying vec3 vFinish;
    ` +
      shader.fragmentShader
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.x;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.y;')
        .replace(
          '#include <opaque_fragment>',
          `
        vec3 eye = normalize(vViewPosition);
        vec3 pigment = diffuseColor.rgb;
        float rim = 1.0 - clamp(dot(normal, eye), 0., 1.);
        float side = smoothstep(-0.2, 0.55, normal.x);
        vec3 edge = mix(rimColor, vec3(1., .13, .4), side);
        float key = dot(normal, normalize(vec3(-.54, .8, .45)));
        float band = smoothstep(.09, .14, key);
        // Cut shadows, a painted reflection on the metal, and a colored silhouette.
        outgoingLight *= .54 + .51 * band;
        vec3 ref = reflect(-eye, normal);
        float strip = smoothstep(.62,.75,ref.y) + .7*smoothstep(.91,.97,abs(ref.x));
        outgoingLight += pigment * (.27 + .22 * band + metalnessFactor * (.31 + strip*1.07));
        outgoingLight += mix(vec3(.08,.11,.18), vec3(.72,.88,1.), metalnessFactor)
                       * (.21 * strip + .105 * smoothstep(.76,.79,key));
        // A hard specular streak catches polished armor as the fighter turns.
        float glint = 1. - smoothstep(.022, .041, abs(ref.y - .34 + .28 * ref.x));
        outgoingLight += glint * metalnessFactor * (.1 + 1.16 * pigment);
        float brightness = dot(vec3(.2126,.7152,.0722),outgoingLight);
        outgoingLight = max(vec3(0.),mix(vec3(brightness),outgoingLight,1.119));
        outgoingLight += edge * (.155 * rim*rim + .8 * smoothstep(.66,.86,rim));
        outgoingLight *= 1.0 - .27 * smoothstep(.38,.94,min(pigment.r, pigment.g));
        outgoingLight += pigment * vFinish.z * pulseLight;
        outgoingLight = mix(outgoingLight, vec3(1.65, .25, .38), damage);
        #include <opaque_fragment>
      `,
        );
  };
  return material;
}

const ink = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  vertexShader: `
    void main() {
      vec4 view = modelViewMatrix * vec4(position, 1.);
      vec3 n = normalize(normalMatrix * normal);
      // Limit line width on the lobby close-up and push the ink behind the paint.
      view.xy += n.xy * clamp(-view.z * .0019, .004, .013);
      view.z -= .005;
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: 'void main() {gl_FragColor = vec4(.002,.001,.009,1.);}',
});

export function makeModel(code) {
  const base = models.get(code);
  const root = base.clone();
  const bones = {};
  const light = {
    damage: { value: 0 },
    pulseLight: { value: 1 },
    rimColor: {
      value: new THREE.Color(code === 'lyra' ? '#48ffc7' : code === 'bastion' ? '#ffb42b' : '#27edff'),
    },
  };
  const paint = createFinish(light);
  const pieces = [];
  root.traverse((child) => {
    if (child.isMesh) pieces.push(child);
    else bones[child.name] = child;
  });
  for (const mesh of pieces) {
    mesh.material = paint;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.parent.add(new THREE.Mesh(mesh.geometry, ink));
  }
  return { root, bones, light };
}
