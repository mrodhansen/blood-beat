import * as THREE from './vendor/three.module.min.js';

// Linear HDR scene → bright pass → five-level dual-filter bloom → display.
// Using one full-screen triangle avoids seams across the soft glows.
const vertexShader = `
  varying vec2 tex;
  void main() {
    tex = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

function pass(uniforms, fragmentShader) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    depthTest: false,
    depthWrite: false,
    fragmentShader: 'varying vec2 tex;\n' + fragmentShader,
  });
}

export class StagePost {
  constructor(renderer) {
    this.renderer = renderer;
    const hdr = renderer.extensions.has('EXT_color_buffer_float');
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.scene = new THREE.WebGLRenderTarget(1, 1, {
      type,
      samples: Math.min(4, renderer.capabilities.maxSamples),
    });
    const layer = () => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.down = Array.from({ length: 5 }, layer);
    this.up = Array.from({ length: 4 }, layer);
    this.eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.triangle = new THREE.Mesh(geometry, null);
    this.triangle.frustumCulled = false;
    this.reduce = pass(
      {
        source: { value: null },
        pixel: { value: new THREE.Vector2() },
        bright: { value: false },
        cutoff: { value: hdr ? 1.24 : 0.61 },
      },
      `
      uniform sampler2D source;
      uniform vec2 pixel;
      uniform bool bright;
      uniform float cutoff;
      vec3 sampleAt(vec2 offset) {
        vec3 c = min(vec3(12.), texture2D(source, tex + offset * pixel).rgb);
        float peak = max(max(c.r, c.g), c.b);
        return bright ? c * smoothstep(cutoff * .62, cutoff * 1.85, peak) : c;
      }
      void main() {
        vec3 c = sampleAt(vec2(0.)) * 4.;
        c += sampleAt(vec2(-1.,-1.)) + sampleAt(vec2(-1.,1.));
        c += sampleAt(vec2(1.,1.)) + sampleAt(vec2(1.,-1.));
        gl_FragColor = vec4(c * .125,1.);
      }
    `,
    );
    this.spread = pass(
      {
        source: { value: null },
        detail: { value: null },
        pixel: { value: new THREE.Vector2() },
      },
      `
      uniform sampler2D source, detail;
      uniform vec2 pixel;
      vec3 tap(float x, float y) { return texture2D(source, tex + pixel * vec2(x,y)).rgb; }
      void main() {
        vec3 h = tap(-2.,0.) + tap(2.,0.) + tap(0.,2.) + tap(0.,-2.);
        h += (tap(-1.,-1.) + tap(1.,-1.) + tap(1.,1.) + tap(-1.,1.)) * 2.;
        gl_FragColor = vec4(.37 * texture2D(detail,tex).rgb + .72 * h / 12.,1.);
      }
    `,
    );
    this.finish = pass(
      {
        frame: { value: this.scene.texture },
        bloom: { value: this.up[0].texture },
        impact: { value: 0 },
        strength: { value: 0 },
      },
      `
      uniform sampler2D frame, bloom;
      uniform float impact, strength;
      void main() {
        vec2 uv = tex - .5;
        float r = dot(uv, uv);
        vec2 offset = uv * (r * impact * .012);
        vec3 c = texture2D(frame, tex).rgb;
        if (impact > .02) {
          c.r = texture2D(frame, tex + offset).r;
          c.b = texture2D(frame, tex - offset).b;
        }
        c += texture2D(bloom,tex).rgb * strength;
        c *= 1. - smoothstep(.09,.53,r)*.55;
        // Keep chroma in the highlights while compressing hot emitters.
        c = max(c, vec3(0.));
        c = c * (1.38 + 1.84 * c) / (1. + c * (1.34 + 1.77 * c));
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
        float grain = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        gl_FragColor.rgb += (grain - .5) * .011;
      }
    `,
    );
  }

  resize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.scene.setSize(size.x, size.y);
    this.down.forEach((target, i) => {
      size.multiplyScalar(0.5).ceil();
      target.setSize(size.x, size.y);
      this.up[i]?.setSize(size.x, size.y);
    });
  }

  draw(target, material) {
    this.triangle.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.triangle, this.eye);
  }

  render(scene, camera, impact = 0, strength = 0.61) {
    this.renderer.setRenderTarget(this.scene);
    this.renderer.render(scene, camera);
    let source = this.scene;
    for (const target of this.down) {
      const u = this.reduce.uniforms;
      u.source.value = source.texture;
      u.bright.value = source === this.scene;
      u.pixel.value.set(0.83 / source.width, 0.83 / source.height);
      this.draw(target, this.reduce);
      source = target;
    }
    for (let i = this.up.length - 1; i >= 0; --i) {
      const u = this.spread.uniforms;
      u.source.value = source.texture;
      u.detail.value = this.down[i].texture;
      u.pixel.value.set(0.78 / source.width, 0.78 / source.height);
      this.draw(this.up[i], this.spread);
      source = this.up[i];
    }
    this.finish.uniforms.impact.value = impact;
    this.finish.uniforms.strength.value = strength;
    this.draw(null, this.finish);
  }
}
