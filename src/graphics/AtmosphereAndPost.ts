import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { LibraryTextureSet } from './ProceduralTextures';
import { createVolumetricFogPass, VolumetricFogPass } from './VolumetricFog';
import { RealtimeReflections } from './RealtimeReflections';
import {
  getEffectiveWorldThemePalette,
  type StairwellVariant,
  type WorldBiomeTheme,
} from '../world/WorldThemes';

export interface SpatialAnomalyScreenInfo {
  active: boolean;
  uvX: number;
  uvY: number;
  radius: number;
  strength: number;
}

export interface CrtCollapseScreenInfo {
  active: boolean;
  uvX: number;
  uvY: number;
  /** 0 -> 1 animation progress (horizontal CRT-TV air-collapse into center point) */
  progress: number;
}

export interface PostPipelineStats {
  sceneSamples: number;
  postSamples: number;
  hasSceneDepthTexture: boolean;
  hasPostDepthBuffer: boolean;
  mergedOutputPass: boolean;
  drawWidth: number;
  drawHeight: number;
}

export class AtmosphereAndPost {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sceneRT: THREE.WebGLRenderTarget;
  private postRT: THREE.WebGLRenderTarget;
  private fogPass: VolumetricFogPass;
  private bloomPass: UnrealBloomPass;
  private copyMat: THREE.ShaderMaterial;
  private copyQuad: FullScreenQuad;
  private dreamMat: THREE.ShaderMaterial;
  private dreamQuad: FullScreenQuad;
  private cssWidth: number;
  private cssHeight: number;
  private pixelRatio: number;
  private drawWidth: number;
  private drawHeight: number;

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
  private zenithLight: THREE.DirectionalLight;
  private worldTheme: WorldBiomeTheme = 'archive';
  private stairwellVariant: StairwellVariant = 'ruined_overgrown';
  private targetSkyTop = new THREE.Color('#0c141d');
  private targetHorizon = new THREE.Color('#182532');
  private targetAbyss = new THREE.Color('#070c12');
  private targetHemiSky = new THREE.Color('#384c5c');
  private targetHemiGround = new THREE.Color('#3d332b');
  private targetZenith = new THREE.Color('#eef4f8');
  private underwaterBlend = 0;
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
    this.scene = scene;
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

    // Unshadowed overhead skylight for luminous Mega-Atrium, Sluices & Stairwell twilight (0 extra shadow passes)
    this.zenithLight = new THREE.DirectionalLight('#f4e6ca', 0.0);
    this.zenithLight.position.set(4, 38, -8);
    scene.add(this.zenithLight);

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

    const cssSize = renderer.getSize(new THREE.Vector2());
    this.cssWidth = Math.max(1, cssSize.x || (typeof window !== 'undefined' ? window.innerWidth : 1280));
    this.cssHeight = Math.max(1, cssSize.y || (typeof window !== 'undefined' ? window.innerHeight : 720));
    this.pixelRatio = renderer.getPixelRatio() || 1;
    this.drawWidth = Math.max(1, Math.floor(this.cssWidth * this.pixelRatio));
    this.drawHeight = Math.max(1, Math.floor(this.cssHeight * this.pixelRatio));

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
        uPointScale: { value: 0.058 * this.cssHeight * this.pixelRatio * 0.5 },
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

    // 4. Dedicated Single-MSAA 3D Render Target + Zero-MSAA Post-Processing Target
    // Only the initial 3D geometry render uses 4x MSAA + DepthTexture.
    // All 2D fullscreen post passes (VolumetricFog composite, UnrealBloom, merged ToneMap+Dream)
    // operate on a lean non-MSAA HalfFloat target with no depth buffer, eliminating 3 redundant
    // fullscreen 4x MSAA resolves, ~70-100 MB VRAM, and an entire OutputPass round-trip!
    this.sceneRT = new THREE.WebGLRenderTarget(this.drawWidth, this.drawHeight, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.sceneRT.depthTexture = new THREE.DepthTexture(
      this.drawWidth,
      this.drawHeight,
      THREE.UnsignedIntType
    );

    this.postRT = new THREE.WebGLRenderTarget(this.drawWidth, this.drawHeight, {
      type: THREE.HalfFloatType,
      samples: 0,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.fogPass = createVolumetricFogPass(this.drawWidth, this.drawHeight);
    this.fogPass.renderToScreen = false;

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.cssWidth, this.cssHeight),
      0.11,
      0.26,
      1.38
    );
    this.bloomPass.renderToScreen = false;

    const fullscreenVertexShader = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    // Used only in performance mode (when VolumetricFog is disabled) to transfer the
    // resolved scene texture into the non-MSAA postRT before UnrealBloomPass blends onto it.
    this.copyMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: fullscreenVertexShader,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(tDiffuse, vUv);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.copyQuad = new FullScreenQuad(this.copyMat);

    // Merged Output (toneMapping + linearToOutputTexel via Three.js ShaderMaterial preamble)
    // + Heat-Haze + Dream/Vignette/Grain pass directly to screen, saving a full 64-bit HDR pass!
    this.dreamMat = new THREE.ShaderMaterial({
      toneMapped: true,
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: this.cssWidth / Math.max(1, this.cssHeight) },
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
        uUnderwater: { value: 0.0 },
        uUnderwaterColor: { value: new THREE.Color(0.14, 0.58, 0.68) },
        uCrtCollapse: { value: new THREE.Vector4(0.5, 0.5, 0.0, 0.0) },
      },
      vertexShader: fullscreenVertexShader,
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
        uniform float uUnderwater;
        uniform vec3 uUnderwaterColor;
        uniform vec4 uCrtCollapse;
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

        vec3 sampleTonemappedSRGB(vec2 uv) {
          vec4 tex = texture2D(tDiffuse, uv);
          #ifdef TONE_MAPPING
            tex.rgb = toneMapping(tex.rgb);
          #endif
          return linearToOutputTexel(tex).rgb;
        }

        void main() {
          vec2 sampleUv = vUv;
          float heatMask = 0.0;
          float crtGlow = 0.0;

          // Subtle underwater refraction wave when player head is submerged in a pool
          if (uUnderwater > 0.005) {
            float uwW = uUnderwater * 0.0045;
            sampleUv.x += sin(vUv.y * 28.0 + uTime * 3.4) * uwW;
            sampleUv.y += cos(vUv.x * 24.0 + uTime * 2.8) * uwW * 0.8;
            sampleUv = clamp(sampleUv, vec2(0.001), vec2(0.999));
          }

          // Transparent localized CRT-TV horizontal collapse air-distortion for the "Recursion" anomaly!
          if (uCrtCollapse.w > 0.5) {
            vec2 cPos = uCrtCollapse.xy;
            float prog = clamp(uCrtCollapse.z, 0.0, 1.0);
            vec2 dC = vUv - cPos;
            vec2 mC = vec2(dC.x * uAspect, dC.y);
            float distC = length(mC);
            float bubbleR = mix(0.28, 0.04, prog * prog);
            float inBubble = 1.0 - smoothstep(bubbleR * 0.35, bubbleR, distC);

            if (inBubble > 0.001) {
              // Phase 1 (0..0.62): vertical space pinches tightly into a horizontal CRT scan-line
              // Phase 2 (0.62..1.0): horizontal line snaps inward to a tiny bright spark and vanishes
              float pVert = smoothstep(0.0, 0.62, prog);
              float pHoriz = smoothstep(0.55, 1.0, prog);
              float pinchY = mix(1.0, 0.018, pVert);
              float pinchX = mix(1.0, 0.02, pHoriz);

              // Transparent vacuum-pinch distortion of the air behind the anomaly
              vec2 distorted = cPos + vec2(dC.x / max(0.04, mix(1.0, pinchX, inBubble)), dC.y / max(0.04, mix(1.0, pinchY, inBubble)));
              float pull = inBubble * (1.0 - prog) * 0.55;
              sampleUv = clamp(mix(sampleUv, mix(cPos, distorted, 0.45), pull), vec2(0.001), vec2(0.999));

              // Crisp glowing horizontal CRT collapse line + receding center spark (transparent air effect)
              float bandHalfH = mix(0.11, 0.0038, pVert);
              float bandHalfW = mix(0.24, 0.006, pHoriz) / max(0.5, uAspect);
              float lineY = exp(-pow(dC.y / max(0.0025, bandHalfH), 2.0));
              float lineX = 1.0 - smoothstep(bandHalfW * 0.55, bandHalfW, abs(dC.x));
              float spark = exp(-pow(distC / max(0.005, mix(0.045, 0.006, pHoriz)), 2.0)) * pVert;
              float fadeOut = 1.0 - smoothstep(0.84, 1.0, prog);
              crtGlow = (lineY * lineX * (0.45 + 0.85 * pVert) + spark * 1.15) * fadeOut;
            }
          }

          // Convective Heat-Haze / Spatial Refraction Distortion around Peripheral Entity!
          if (uAnomalyStrength > 0.001) {
            vec2 delta = vUv - uAnomalyPos;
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
          vec3 col;
          if (ca < 0.00001) {
            col = sampleTonemappedSRGB(sampleUv);
          } else {
            float r = sampleTonemappedSRGB(sampleUv + center * ca).r;
            float g = sampleTonemappedSRGB(sampleUv).g;
            float b = sampleTonemappedSRGB(sampleUv - center * ca).b;
            col = vec3(r, g, b);
          }

          // Desaturate slightly toward grounded dusty stone/wood or cool concrete-ash in Desolation Zone
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float sat = mix(0.80, 0.64, uDesolationBlend) - uPresenceDread * 0.12;
          col = mix(vec3(luma), col, sat);

          if (uDesolationBlend > 0.01) {
            vec3 coldTint = vec3(luma * 0.98, luma * 1.00, luma * 1.02);
            col = mix(col, coldTint, uDesolationBlend * 0.18);
          }

          if (uUnderwater > 0.005) {
            col = mix(col, mix(col * (uUnderwaterColor * 2.0 + 0.25), uUnderwaterColor, 0.36), uUnderwater * 0.82);
          }

          if (crtGlow > 0.002) {
            // Luminous CRT phosphor white-cyan air-collapse flash without blacking out the screen
            col += vec3(0.82, 0.94, 1.0) * crtGlow * 0.85;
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
      depthTest: false,
      depthWrite: false,
    });
    this.dreamQuad = new FullScreenQuad(this.dreamMat);
  }

  public getPipelineStats(): PostPipelineStats {
    return {
      sceneSamples: this.sceneRT.samples,
      postSamples: this.postRT.samples,
      hasSceneDepthTexture: this.sceneRT.depthTexture !== null,
      hasPostDepthBuffer: this.postRT.depthBuffer,
      mergedOutputPass: true,
      drawWidth: this.drawWidth,
      drawHeight: this.drawHeight,
    };
  }

  public getDreamShaderSource(): string {
    return this.dreamMat.fragmentShader;
  }

  /** Optional fallback for machines that cannot afford the extra passes. */
  public setPerformanceMode(enabled: boolean): void {
    this.fogPass.enabled = !enabled;
    this.reflections.setEnabled(!enabled);
    const ratio = this.renderer.getPixelRatio();
    if (ratio !== this.pixelRatio) {
      this.pixelRatio = Math.max(0.5, ratio);
      this.resizeTargets();
    }
  }

  private resizeTargets(): void {
    const dw = Math.max(1, Math.floor(this.cssWidth * this.pixelRatio));
    const dh = Math.max(1, Math.floor(this.cssHeight * this.pixelRatio));
    if (dw !== this.drawWidth || dh !== this.drawHeight) {
      this.drawWidth = dw;
      this.drawHeight = dh;
      this.sceneRT.setSize(dw, dh);
      this.postRT.setSize(dw, dh);
      this.fogPass.setSize(dw, dh);
    }
    this.bloomPass.setSize(this.cssWidth, this.cssHeight);
    this.dreamMat.uniforms.uAspect.value = this.cssWidth / Math.max(1, this.cssHeight);
    this.dustMat.uniforms.uPointScale.value = 0.058 * this.cssHeight * this.pixelRatio * 0.5;
  }

  public setPixelRatio(ratio: number): void {
    this.pixelRatio = Math.max(0.5, ratio);
    this.resizeTargets();
  }

  public setSize(width: number, height: number): void {
    this.cssWidth = Math.max(1, width);
    this.cssHeight = Math.max(1, height);
    this.resizeTargets();
  }

  public setWorldTheme(theme: WorldBiomeTheme, stairwellVariant?: StairwellVariant): void {
    this.worldTheme = theme;
    if (stairwellVariant) {
      this.stairwellVariant = stairwellVariant;
    }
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
    reflectionsEnabled = true,
    underwater = false,
    crtCollapse?: CrtCollapseScreenInfo
  ): void {
    this.voidSphere.position.copy(cameraPos);

    // Smoothly shift sky dome, lighting & volumetric fog to match WorldGenerator fog 1:1 (zero grey horizon holes!)
    const db = THREE.MathUtils.clamp(desolationBlend, 0, 1);
    const pal = getEffectiveWorldThemePalette(this.worldTheme, this.stairwellVariant);
    const blendAlpha = Math.min(1, dt * 2.6);
    if (this.worldTheme === 'archive') {
      this.targetSkyTop.lerpColors(this.archiveTop, this.desolTop, db);
      this.targetHorizon.lerpColors(this.archiveHoriz, this.desolHoriz, db);
      this.targetAbyss.lerpColors(this.archiveAbyss, this.desolAbyss, db);
      this.domeUniforms.uTopColor.value.lerp(this.targetSkyTop, blendAlpha);
      this.domeUniforms.uHorizonColor.value.lerp(this.targetHorizon, blendAlpha);
      this.domeUniforms.uAbyssColor.value.lerp(this.targetAbyss, blendAlpha);
      this.targetHemiSky.setRGB(
        THREE.MathUtils.lerp(0.22, 0.26, db),
        THREE.MathUtils.lerp(0.30, 0.29, db),
        THREE.MathUtils.lerp(0.36, 0.29, db)
      );
      this.targetHemiGround.setRGB(0.24, 0.20, 0.17);
      this.hemiLight.color.lerp(this.targetHemiSky, blendAlpha);
      this.hemiLight.groundColor.lerp(this.targetHemiGround, blendAlpha);
      this.hemiLight.intensity = THREE.MathUtils.lerp(this.hemiLight.intensity, 0.16, blendAlpha);
      this.zenithLight.intensity = THREE.MathUtils.lerp(this.zenithLight.intensity, 0.0, blendAlpha);
      this.fogPass.uniforms.uUseThemeFog.value = THREE.MathUtils.lerp(
        this.fogPass.uniforms.uUseThemeFog.value,
        0.0,
        blendAlpha
      );
    } else {
      this.targetSkyTop.set(pal.skyTopHex);
      this.targetHorizon.set(pal.fogHorizonHex);
      this.targetAbyss.set(pal.fogAbyssHex);
      this.domeUniforms.uTopColor.value.lerp(this.targetSkyTop, blendAlpha);
      this.domeUniforms.uHorizonColor.value.lerp(this.targetHorizon, blendAlpha);
      this.domeUniforms.uAbyssColor.value.lerp(this.targetAbyss, blendAlpha);
      this.targetHemiSky.set(pal.hemiSkyHex);
      this.targetHemiGround.set(pal.hemiGroundHex);
      this.targetZenith.set(pal.zenithHex);
      this.hemiLight.color.lerp(this.targetHemiSky, blendAlpha);
      this.hemiLight.groundColor.lerp(this.targetHemiGround, blendAlpha);
      this.hemiLight.intensity = THREE.MathUtils.lerp(this.hemiLight.intensity, pal.hemiIntensity, blendAlpha);
      this.zenithLight.color.lerp(this.targetZenith, blendAlpha);
      this.zenithLight.intensity = THREE.MathUtils.lerp(this.zenithLight.intensity, pal.zenithIntensity, blendAlpha);
      this.fogPass.uniforms.uThemeHorizon.value.copy(this.domeUniforms.uHorizonColor.value);
      this.fogPass.uniforms.uThemeAbyss.value.copy(this.domeUniforms.uAbyssColor.value);
      this.fogPass.uniforms.uThemeVault.value.copy(this.domeUniforms.uTopColor.value);
      this.fogPass.uniforms.uUseThemeFog.value = THREE.MathUtils.lerp(
        this.fogPass.uniforms.uUseThemeFog.value,
        1.0,
        blendAlpha
      );
    }
    this.renderer.setClearColor(this.domeUniforms.uHorizonColor.value, 1);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      this.renderer.toneMappingExposure,
      pal.exposure,
      Math.min(1, dt * 4)
    );
    this.bloomPass.strength = THREE.MathUtils.lerp(
      this.bloomPass.strength,
      pal.bloomStrength * 0.55,
      Math.min(1, dt * 4)
    );

    this.underwaterBlend = THREE.MathUtils.lerp(
      this.underwaterBlend,
      underwater ? 1.0 : 0.0,
      Math.min(1, dt * 10)
    );
    this.dreamMat.uniforms.uUnderwater.value = this.underwaterBlend;
    (this.dreamMat.uniforms.uUnderwaterColor.value as THREE.Color).setRGB(
      pal.underwaterTint[0],
      pal.underwaterTint[1],
      pal.underwaterTint[2]
    );
    if (crtCollapse && crtCollapse.active) {
      this.dreamMat.uniforms.uCrtCollapse.value.set(
        crtCollapse.uvX,
        crtCollapse.uvY,
        crtCollapse.progress,
        1.0
      );
    } else {
      this.dreamMat.uniforms.uCrtCollapse.value.set(0.5, 0.5, 0.0, 0.0);
    }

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
    this.dreamMat.uniforms.uTime.value = time;
    this.dreamMat.uniforms.uVeilMist.value = veilMist;
    this.dreamMat.uniforms.uImpactFlash.value = impactFlash;
    this.dreamMat.uniforms.uBlackout.value = blackout;
    this.dreamMat.uniforms.uFreefallFactor.value = freefallFactor;
    this.dreamMat.uniforms.uPresenceDread.value = presenceDread;
    this.dreamMat.uniforms.uDesolationBlend.value = db;

    if (anomaly && anomaly.active && anomaly.strength > 0.001) {
      this.dreamMat.uniforms.uAnomalyPos.value.set(anomaly.uvX, anomaly.uvY);
      this.dreamMat.uniforms.uAnomalyRadius.value = anomaly.radius;
      this.dreamMat.uniforms.uAnomalyStrength.value = anomaly.strength;
    } else {
      this.dreamMat.uniforms.uAnomalyStrength.value = 0.0;
    }

    this.reflections.update(dt, cameraPos, reflectionsEnabled);
    this.camera.updateMatrixWorld();

    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;

    // Pass 1: 3D Scene into single 4x MSAA HalfFloat target with DepthTexture
    this.renderer.autoClear = true;
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.render(this.scene, this.camera);

    // Pass 2: Half-res Volumetric Fog + Bilateral Composite into zero-MSAA postRT
    // (or direct non-MSAA copy when performance mode disables VolumetricFog)
    this.renderer.autoClear = false;
    if (this.fogPass.enabled) {
      this.fogPass.uniforms.tDepth.value = this.sceneRT.depthTexture;
      this.fogPass.uniforms.uInverseProjection.value.copy(this.camera.projectionMatrixInverse);
      this.fogPass.uniforms.uCameraWorld.value.copy(this.camera.matrixWorld);
      this.fogPass.uniforms.uCameraPosition.value.copy(this.camera.position);
      this.fogPass.uniforms.uTime.value = time;
      this.fogPass.uniforms.uDesolation.value = db;
      this.fogPass.uniforms.uFlashlight.value = flashlightOn ? 1 : 0;
      this.fogPass.render(this.renderer, this.postRT, this.sceneRT);
    } else {
      this.copyMat.uniforms.tDiffuse.value = this.sceneRT.texture;
      this.renderer.setRenderTarget(this.postRT);
      this.copyQuad.render(this.renderer);
    }

    // Pass 3: UnrealBloomPass reads and blends additively on zero-MSAA postRT (no MSAA resolve!)
    this.bloomPass.render(this.renderer, this.postRT, this.postRT, dt, false);

    // Pass 4: Merged ACES Filmic Tone Mapping + sRGB + Heat-Haze + Vignette/Grain directly to screen
    this.dreamMat.uniforms.tDiffuse.value = this.postRT.texture;
    this.renderer.setRenderTarget(null);
    this.dreamQuad.render(this.renderer);

    this.renderer.autoClear = prevAutoClear;
    if (prevTarget !== null) this.renderer.setRenderTarget(prevTarget);
  }

  public dispose(): void {
    this.reflections.dispose();
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.postRT.dispose();
    this.fogPass.dispose();
    this.bloomPass.dispose();
    this.copyMat.dispose();
    this.copyQuad.dispose();
    this.dreamMat.dispose();
    this.dreamQuad.dispose();
  }
}
