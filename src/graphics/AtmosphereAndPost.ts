import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { LibraryTextureSet } from './ProceduralTextures';
import { createVolumetricFogPass, VolumetricFogPass } from './VolumetricFog';
import { RealtimeReflections } from './RealtimeReflections';

export interface SpatialAnomalyScreenInfo {
  active: boolean;
  uvX: number;
  uvY: number;
  radius: number;
  strength: number;
}

export class AtmosphereAndPost {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private dreamPass: ShaderPass;
  private fogPass: VolumetricFogPass;
  private camera: THREE.PerspectiveCamera;
  private reflections: RealtimeReflections;
  private voidSphere: THREE.Mesh;
  private domeUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uAbyssColor: { value: THREE.Color };
  };
  private hemiLight: THREE.HemisphereLight;
  private dirMain: THREE.DirectionalLight;
  private ceilingBounce: THREE.DirectionalLight;
  private dustPoints: THREE.Points;
  private dustMat: THREE.ShaderMaterial;
  private dustFallAccum = 0;
  private dustCount = 1350;

  private readonly archiveTop = new THREE.Color('#070d12');
  private readonly archiveHoriz = new THREE.Color('#0f1b22');
  private readonly archiveAbyss = new THREE.Color('#030609');

  private readonly desolTop = new THREE.Color('#0a0f10');
  private readonly desolHoriz = new THREE.Color('#131b1d');
  private readonly desolAbyss = new THREE.Color('#050809');

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    textures: LibraryTextureSet
  ) {
    this.renderer = renderer;
    this.camera = camera;
    this.reflections = new RealtimeReflections(renderer, scene);
    renderer.setClearColor('#0f1b22', 1);

    // 1. Deep, Moody Liminal Lighting — cold dark blue-slate shadows so lamps & flashlight truly carve the space!
    this.hemiLight = new THREE.HemisphereLight('#4f6470', '#3d342c', 0.16);
    scene.add(this.hemiLight);

    const ambient = new THREE.AmbientLight('#4d4640', 0.065);
    scene.add(ambient);

    this.dirMain = new THREE.DirectionalLight('#9aaeb8', 0.06);
    this.dirMain.position.set(16, 15, -26);
    scene.add(this.dirMain);

    this.ceilingBounce = new THREE.DirectionalLight('#7a6c5a', 0.03);
    this.ceilingBounce.position.set(-8, -14, 18);
    scene.add(this.ceilingBounce);

    // 2. Seamless Horizon-to-Abyss Sky Dome (matches WorldGenerator fogUniforms 1:1 — zero fake mirage walls!)
    this.domeUniforms = {
      uTopColor: { value: this.archiveTop.clone() },
      uHorizonColor: { value: this.archiveHoriz.clone() },
      uAbyssColor: { value: this.archiveAbyss.clone() },
    };

    // Radius 240 sits cleanly inside camera.far (600) so the dome is NEVER clipped into black!
    const domeGeo = new THREE.SphereGeometry(240, 32, 24);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: this.domeUniforms,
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
            col = mix(uHorizonColor, uAbyssColor, smoothstep(0.0, 0.42, -y));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.voidSphere = new THREE.Mesh(domeGeo, domeMat);
    this.voidSphere.renderOrder = -1000;
    this.voidSphere.frustumCulled = false;
    scene.add(this.voidSphere);

    // 3. GPU-Driven Floating Dust Motes / Falling Sand Grains (zero per-frame CPU loop or buffer upload!)
    const dustGeo = new THREE.BufferGeometry();
    const dustBasePositions = new Float32Array(this.dustCount * 3);
    const dustSeeds = new Float32Array(this.dustCount * 2);
    for (let i = 0; i < this.dustCount; i++) {
      dustBasePositions[i * 3 + 0] = (Math.random() - 0.5) * 40;
      dustBasePositions[i * 3 + 1] = (Math.random() - 0.5) * 28;
      dustBasePositions[i * 3 + 2] = (Math.random() - 0.5) * 40;
      dustSeeds[i * 2 + 0] = i;
      dustSeeds[i * 2 + 1] = 0.7 + (i % 5) * 0.16;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustBasePositions, 3));
    dustGeo.setAttribute('aDustSeed', new THREE.BufferAttribute(dustSeeds, 2));

    this.dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMap: { value: textures.glowMap },
        uColor: { value: new THREE.Color('#a6947c') },
        uOpacity: { value: 0.26 },
        uTime: { value: 0 },
        uFallAccum: { value: 0 },
        uDesolation: { value: 0 },
        uCameraPos: { value: new THREE.Vector3() },
        uPointScale: { value: 0.058 * window.innerHeight * renderer.getPixelRatio() * 0.5 },
      },
      vertexShader: `
        attribute vec2 aDustSeed;
        uniform float uTime;
        uniform float uFallAccum;
        uniform float uDesolation;
        uniform vec3 uCameraPos;
        uniform float uPointScale;

        void main() {
          float idx = aDustSeed.x;
          float speedMul = aDustSeed.y;
          float sway = 0.24 + uDesolation * 0.32;
          vec3 p = position;
          p.x += sin(uTime * 0.45 + idx * 1.1) * sway;
          p.y -= uFallAccum * speedMul;
          p.z += cos(uTime * 0.40 + idx * 0.7) * sway;

          // Wrap seamlessly in a 40 x 28 x 40 m box centered on the camera
          vec3 boxSize = vec3(40.0, 28.0, 40.0);
          vec3 halfBox = vec3(20.0, 14.0, 20.0);
          p = mod(p - uCameraPos + halfBox, boxSize) - halfBox + uCameraPos;

          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(uPointScale / max(-mvPosition.z, 0.25), 1.0, 18.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float alpha = tex.a * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(tex.rgb * uColor, alpha);
        }
      `,
    });
    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);

    // 4. HDR EffectComposer + Half-Res Volumetric Fog + Heat-Haze Spatial Distortion
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4,
    });

    rt.depthTexture = new THREE.DepthTexture(size.x, size.y, THREE.UnsignedIntType);
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.fogPass = createVolumetricFogPass(size.x, size.y);
    this.composer.addPass(this.fogPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.11,
      0.26,
      1.38
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.dreamPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
        uVignette: { value: 0.24 },
        uVeilMist: { value: 0.0 },
        uImpactFlash: { value: 0.0 },
        uBlackout: { value: 0.0 },
        uFreefallFactor: { value: 0.0 },
        uPresenceDread: { value: 0.0 },
        uDesolationBlend: { value: 0.0 },
        uAnomalyPos: { value: new THREE.Vector2(-2.0, -2.0) },
        uAnomalyRadius: { value: 0.08 },
        uAnomalyStrength: { value: 0.0 },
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
        uniform float uAspect;
        uniform float uVignette;
        uniform float uVeilMist;
        uniform float uImpactFlash;
        uniform float uBlackout;
        uniform float uFreefallFactor;
        uniform float uPresenceDread;
        uniform float uDesolationBlend;
        uniform vec2 uAnomalyPos;
        uniform float uAnomalyRadius;
        uniform float uAnomalyStrength;
        varying vec2 vUv;

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float valueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash12(i);
          float b = hash12(i + vec2(1.0, 0.0));
          float c = hash12(i + vec2(0.0, 1.0));
          float d = hash12(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        void main() {
          vec2 sampleUv = vUv;
          float heatMask = 0.0;

          // Convective Heat-Haze / Spatial Refraction Distortion around Peripheral Entity!
          if (uAnomalyStrength > 0.001) {
            vec2 delta = vUv - uAnomalyPos;
            // Slightly taller vertical plume like rising hot air
            vec2 metric = vec2(delta.x * uAspect, delta.y * 0.72);
            float dAnom = length(metric);
            heatMask = (1.0 - smoothstep(0.0, uAnomalyRadius, dAnom)) * uAnomalyStrength;

            if (heatMask > 0.001) {
              vec2 flowP = vec2(vUv.x * 46.0 * uAspect, vUv.y * 54.0 - uTime * 3.8);
              float n1 = valueNoise(flowP) - 0.5;
              float n2 = valueNoise(flowP * 2.15 + vec2(13.7, -uTime * 2.9)) - 0.5;
              float waveX = sin(vUv.y * 115.0 - uTime * 8.5) * 0.45 + n1 * 1.15 + n2 * 0.65;
              float waveY = cos(vUv.x * 95.0 * uAspect + uTime * 6.8) * 0.35 + n2 * 1.05;
              vec2 refractOffset = vec2(waveX, waveY) * (0.032 * heatMask * heatMask);
              sampleUv = clamp(vUv + refractOffset, vec2(0.001), vec2(0.999));
            }
          }

          vec2 center = sampleUv - 0.5;
          float dist = length(center);

          float ca = (uFreefallFactor * 0.011 + uPresenceDread * 0.0045) * dist;
          float r = texture2D(tDiffuse, sampleUv + center * ca).r;
          float g = texture2D(tDiffuse, sampleUv).g;
          float b = texture2D(tDiffuse, sampleUv - center * ca).b;
          vec3 col = vec3(r, g, b);


          // Desaturate slightly toward grounded dusty stone/wood or cool concrete-ash in Desolation Zone
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float sat = mix(0.80, 0.64, uDesolationBlend) - uPresenceDread * 0.12;
          col = mix(vec3(luma), col, sat);

          if (uDesolationBlend > 0.01) {
            vec3 coldTint = vec3(luma * 0.98, luma * 1.00, luma * 1.02);
            col = mix(col, coldTint, uDesolationBlend * 0.18);
          }

          if (uVeilMist > 0.001) {
            vec3 mistCol = mix(vec3(0.22, 0.18, 0.14), vec3(0.24, 0.24, 0.23), uDesolationBlend);
            col = mix(col, mistCol, clamp(uVeilMist * 0.92, 0.0, 0.95));
          }

          float vig = 1.0 - smoothstep(0.34, 0.95, dist) * (uVignette + uFreefallFactor * 0.22 + uPresenceDread * 0.20);
          col *= vig;

          float grain = (hash12(vUv * vec2(1440.0, 900.0) + fract(uTime) * 100.0) - 0.5) * (0.018 + uPresenceDread * 0.014);
          col += grain;

          col = mix(col, vec3(0.65, 0.55, 0.44), clamp(uImpactFlash, 0.0, 1.0));
          col = mix(col, vec3(0.010, 0.008, 0.006), clamp(uBlackout, 0.0, 1.0));

          gl_FragColor = vec4(max(vec3(0.0), col), 1.0);
        }
      `,
    });
    this.composer.addPass(this.dreamPass);
  }

  /** Optional fallback for machines that cannot afford the extra passes. */
  public setPerformanceMode(enabled: boolean): void {
    this.fogPass.enabled = !enabled;
    this.reflections.setEnabled(!enabled);
  }

  public setPixelRatio(ratio: number): void {
    this.composer.setPixelRatio(ratio);
    this.dustMat.uniforms.uPointScale.value = 0.058 * window.innerHeight * ratio * 0.5;
  }

  public setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
    this.dreamPass.uniforms.uAspect.value = width / Math.max(1, height);
    this.dustMat.uniforms.uPointScale.value = 0.058 * height * this.renderer.getPixelRatio() * 0.5;
  }

  public updateAndRender(
    dt: number,
    time: number,
    cameraPos: THREE.Vector3,
    downwardSpeed: number,
    veilMist: number,
    impactFlash: number,
    blackout: number,
    presenceDread = 0,
    anomaly?: SpatialAnomalyScreenInfo,
    desolationBlend = 0,
    flashlightOn = false,
    reflectionsEnabled = true
  ): void {
    this.voidSphere.position.copy(cameraPos);

    // Smoothly shift sky dome, lighting & falling dust/sand grains between Archive & Concrete Desolation!
    const db = THREE.MathUtils.clamp(desolationBlend, 0, 1);
    this.domeUniforms.uTopColor.value.lerpColors(this.archiveTop, this.desolTop, db);
    this.domeUniforms.uHorizonColor.value.lerpColors(this.archiveHoriz, this.desolHoriz, db);
    this.domeUniforms.uAbyssColor.value.lerpColors(this.archiveAbyss, this.desolAbyss, db);
    this.renderer.setClearColor(this.domeUniforms.uHorizonColor.value, 1);

    this.hemiLight.color.setRGB(
      THREE.MathUtils.lerp(0.22, 0.26, db),
      THREE.MathUtils.lerp(0.30, 0.29, db),
      THREE.MathUtils.lerp(0.36, 0.29, db)
    );
    this.dirMain.color.setRGB(
      THREE.MathUtils.lerp(0.34, 0.40, db),
      THREE.MathUtils.lerp(0.43, 0.44, db),
      THREE.MathUtils.lerp(0.49, 0.44, db)
    );
    this.ceilingBounce.color.setRGB(
      THREE.MathUtils.lerp(0.44, 0.40, db),
      THREE.MathUtils.lerp(0.38, 0.40, db),
      THREE.MathUtils.lerp(0.31, 0.38, db)
    );
    (this.dustMat.uniforms.uColor.value as THREE.Color).setRGB(
      THREE.MathUtils.lerp(0.56, 0.66, db),
      THREE.MathUtils.lerp(0.50, 0.63, db),
      THREE.MathUtils.lerp(0.42, 0.55, db)
    );
    this.dustMat.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.18, 0.28, db);

    const fallSpeed = THREE.MathUtils.lerp(0.11, 0.85, db);
    this.dustFallAccum = (this.dustFallAccum + dt * fallSpeed) % 2800.0;
    this.dustMat.uniforms.uTime.value = time;
    this.dustMat.uniforms.uFallAccum.value = this.dustFallAccum;
    this.dustMat.uniforms.uDesolation.value = db;
    (this.dustMat.uniforms.uCameraPos.value as THREE.Vector3).copy(cameraPos);

    const freefallFactor = Math.min(1, Math.max(0, (downwardSpeed - 8.0) / 20.0));
    this.dreamPass.uniforms.uTime.value = time;
    this.dreamPass.uniforms.uVeilMist.value = veilMist;
    this.dreamPass.uniforms.uImpactFlash.value = impactFlash;
    this.dreamPass.uniforms.uBlackout.value = blackout;
    this.dreamPass.uniforms.uFreefallFactor.value = freefallFactor;
    this.dreamPass.uniforms.uPresenceDread.value = presenceDread;
    this.dreamPass.uniforms.uDesolationBlend.value = db;

    if (anomaly && anomaly.active && anomaly.strength > 0.001) {
      this.dreamPass.uniforms.uAnomalyPos.value.set(anomaly.uvX, anomaly.uvY);
      this.dreamPass.uniforms.uAnomalyRadius.value = anomaly.radius;
      this.dreamPass.uniforms.uAnomalyStrength.value = anomaly.strength;
    } else {
      this.dreamPass.uniforms.uAnomalyStrength.value = 0.0;
    }

    this.reflections.update(dt, cameraPos, reflectionsEnabled);
    // RenderPass draws into the current read buffer. Its identity changes as
    // passes swap buffers, so resolve the matching depth texture every frame.
    this.camera.updateMatrixWorld();
    this.fogPass.uniforms.tDepth.value = this.composer.readBuffer.depthTexture;
    this.fogPass.uniforms.uInverseProjection.value.copy(this.camera.projectionMatrixInverse);
    this.fogPass.uniforms.uCameraWorld.value.copy(this.camera.matrixWorld);
    this.fogPass.uniforms.uCameraPosition.value.copy(this.camera.position);
    this.fogPass.uniforms.uTime.value = time;
    this.fogPass.uniforms.uDesolation.value = db;
    this.fogPass.uniforms.uFlashlight.value = flashlightOn ? 1 : 0;
    this.composer.render();
  }
}
