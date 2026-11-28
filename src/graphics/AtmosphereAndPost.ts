import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { LibraryTextureSet } from './ProceduralTextures';

export class AtmosphereAndPost {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private dreamPass: ShaderPass;
  private voidSphere: THREE.Mesh;
  private dustPoints: THREE.Points;
  private dustPositions: Float32Array;
  private dustCount = 1100;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    textures: LibraryTextureSet
  ) {
    // 1. Balanced, Readable Moody Liminal Lighting (clearly shows shelves, stone & book-ceiling!)
    const hemi = new THREE.HemisphereLight('#a89784', '#82705d', 1.12);
    scene.add(hemi);

    const ambient = new THREE.AmbientLight('#756657', 0.72);
    scene.add(ambient);

    // Angled architectural fill for stepped shelf depth separation
    const dirMain = new THREE.DirectionalLight('#d4bea2', 0.88);
    dirMain.position.set(16, 15, -26);
    scene.add(dirMain);

    // Upward-angled bounce light so the coffered book-ceiling & 3D beams are clearly visible overhead!
    const ceilingBounce = new THREE.DirectionalLight('#a89278', 0.72);
    ceilingBounce.position.set(-8, -14, 18);
    scene.add(ceilingBounce);

    // 2. Seamless Dusty Horizon-to-Abyss Sky Dome (matches WorldGenerator fogUniforms 1:1)
    const domeGeo = new THREE.SphereGeometry(420, 32, 24);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#4a3e33') },
        uHorizonColor: { value: new THREE.Color('#6b5a49') },
        uAbyssColor: { value: new THREE.Color('#0c0907') },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uAbyssColor;
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 col;
          if (y >= 0.0) {
            col = mix(uHorizonColor, uTopColor, smoothstep(0.0, 0.38, y));
          } else {
            col = mix(uHorizonColor, uAbyssColor, smoothstep(0.0, -0.42, y));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.voidSphere = new THREE.Mesh(domeGeo, domeMat);
    this.voidSphere.frustumCulled = false;
    scene.add(this.voidSphere);

    // 3. Subtle Fine Floating Dust Motes (realistic micro-specks, never bright orbs)
    const dustGeo = new THREE.BufferGeometry();
    this.dustPositions = new Float32Array(this.dustCount * 3);
    for (let i = 0; i < this.dustCount; i++) {
      this.dustPositions[i * 3 + 0] = (Math.random() - 0.5) * 38;
      this.dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 26;
      this.dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 38;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));

    const dustMat = new THREE.PointsMaterial({
      map: textures.glowMap,
      color: new THREE.Color('#a6947c'),
      size: 0.055,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);

    // 4. HDR EffectComposer with Restrained Physical Halation & Moody Bleach-Bypass Grading
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4,
    });

    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));

    // High threshold (1.28) + low strength (0.13) -> ZERO blown-out floors/walls, delicate bulb glow only!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.13,
      0.28,
      1.28
    );
    this.composer.addPass(this.bloomPass);

    this.composer.addPass(new OutputPass());

    // Final Cinematic Liminal Grade (natural shadow visibility, subtle desaturation, light vignette)
    this.dreamPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uVignette: { value: 0.24 },
        uVeilMist: { value: 0.0 },
        uImpactFlash: { value: 0.0 },
        uBlackout: { value: 0.0 },
        uFreefallFactor: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uTime;
        uniform float uVignette;
        uniform float uVeilMist;
        uniform float uImpactFlash;
        uniform float uBlackout;
        uniform float uFreefallFactor;
        varying vec2 vUv;

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec2 center = vUv - 0.5;
          float dist = length(center);

          float ca = uFreefallFactor * dist * 0.011;
          float r = texture2D(tDiffuse, vUv + center * ca).r;
          float g = texture2D(tDiffuse, vUv).g;
          float b = texture2D(tDiffuse, vUv - center * ca).b;
          vec3 col = vec3(r, g, b);

          // Desaturate slightly toward grounded dusty stone/wood tones (no shadow crush!)
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, 0.80);

          if (uVeilMist > 0.001) {
            vec3 mistCol = vec3(0.22, 0.18, 0.14);
            col = mix(col, mistCol, clamp(uVeilMist * 0.92, 0.0, 0.95));
          }

          float vig = 1.0 - smoothstep(0.36, 0.95, dist) * (uVignette + uFreefallFactor * 0.22);
          col *= vig;

          float grain = (hash12(vUv * vec2(1440.0, 900.0) + fract(uTime) * 100.0) - 0.5) * 0.018;
          col += grain;

          col = mix(col, vec3(0.65, 0.55, 0.44), clamp(uImpactFlash, 0.0, 1.0));
          col = mix(col, vec3(0.010, 0.008, 0.006), clamp(uBlackout, 0.0, 1.0));

          gl_FragColor = vec4(max(vec3(0.0), col), 1.0);
        }
      `,
    });
    this.composer.addPass(this.dreamPass);
  }

  public setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }

  public updateAndRender(
    dt: number,
    time: number,
    cameraPos: THREE.Vector3,
    downwardSpeed: number,
    veilMist: number,
    impactFlash: number,
    blackout: number
  ): void {
    this.voidSphere.position.copy(cameraPos);

    const halfXZ = 19;
    const halfY = 13;
    for (let i = 0; i < this.dustCount; i++) {
      let x = this.dustPositions[i * 3 + 0];
      let y = this.dustPositions[i * 3 + 1] - dt * 0.11 + Math.sin(time * 0.5 + i) * 0.002;
      let z = this.dustPositions[i * 3 + 2] + Math.cos(time * 0.4 + i * 0.7) * 0.003;

      if (x - cameraPos.x > halfXZ) x -= halfXZ * 2;
      if (x - cameraPos.x < -halfXZ) x += halfXZ * 2;
      if (y - cameraPos.y > halfY) y -= halfY * 2;
      if (y - cameraPos.y < -halfY) y += halfY * 2;
      if (z - cameraPos.z > halfXZ) z -= halfXZ * 2;
      if (z - cameraPos.z < -halfXZ) z += halfXZ * 2;

      this.dustPositions[i * 3 + 0] = x;
      this.dustPositions[i * 3 + 1] = y;
      this.dustPositions[i * 3 + 2] = z;
    }
    this.dustPoints.geometry.attributes.position.needsUpdate = true;

    const freefallFactor = Math.min(1, Math.max(0, (downwardSpeed - 8.0) / 20.0));
    this.dreamPass.uniforms.uTime.value = time;
    this.dreamPass.uniforms.uVeilMist.value = veilMist;
    this.dreamPass.uniforms.uImpactFlash.value = impactFlash;
    this.dreamPass.uniforms.uBlackout.value = blackout;
    this.dreamPass.uniforms.uFreefallFactor.value = freefallFactor;

    this.composer.render();
  }
}
