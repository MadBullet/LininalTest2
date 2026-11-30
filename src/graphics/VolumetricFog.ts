import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

export interface VolumetricFogUniforms {
  tDepth: { value: THREE.Texture | null };
  uInverseProjection: { value: THREE.Matrix4 };
  uCameraWorld: { value: THREE.Matrix4 };
  uCameraPosition: { value: THREE.Vector3 };
  uTime: { value: number };
  uDesolation: { value: number };
  uFlashlight: { value: number };
  uThemeHorizon: { value: THREE.Color };
  uThemeAbyss: { value: THREE.Color };
  uThemeVault: { value: THREE.Color };
  uUseThemeFog: { value: number };
}

/**
 * Half-resolution depth-limited world-space volumetric fog pass with
 * trigonometric-free 3D FBM hash and full-resolution depth-aware bilateral upscale.
 *
 * Pass A renders the 14-step jittered Beer-Lambert raymarch at 1/2 x 1/2 resolution
 * (4x fewer raymarched pixels) into a HalfFloat render target storing
 * `vec4(inScatter.rgb, transmittance)`.
 * Pass B composites the full-resolution scene using 4-tap bilateral weights driven
 * by linear view-space depth so shelf/railing silhouettes stay razor sharp while
 * smooth regions filter out IGN raymarch grain even cleaner than full-res.
 */
export class VolumetricFogPass extends Pass {
  public readonly uniforms: VolumetricFogUniforms;
  private halfRT: THREE.WebGLRenderTarget;
  private raymarchMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;
  private raymarchQuad: FullScreenQuad;
  private compositeQuad: FullScreenQuad;
  private halfWidth: number;
  private halfHeight: number;

  constructor(width = 1280, height = 720) {
    super();

    this.halfWidth = Math.max(1, Math.ceil(width * 0.5));
    this.halfHeight = Math.max(1, Math.ceil(height * 0.5));

    this.halfRT = new THREE.WebGLRenderTarget(this.halfWidth, this.halfHeight, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.uniforms = {
      tDepth: { value: null },
      uInverseProjection: { value: new THREE.Matrix4() },
      uCameraWorld: { value: new THREE.Matrix4() },
      uCameraPosition: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uDesolation: { value: 0 },
      uFlashlight: { value: 0 },
      uThemeHorizon: { value: new THREE.Color('#0f1b22') },
      uThemeAbyss: { value: new THREE.Color('#030609') },
      uThemeVault: { value: new THREE.Color('#070d12') },
      uUseThemeFog: { value: 0 },
    };

    const sharedVertexShader = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    this.raymarchMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms as unknown as Record<string, THREE.IUniform>,
      vertexShader: sharedVertexShader,
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform mat4 uInverseProjection;
        uniform mat4 uCameraWorld;
        uniform vec3 uCameraPosition;
        uniform float uTime;
        uniform float uDesolation;
        uniform float uFlashlight;
        uniform vec3 uThemeHorizon;
        uniform vec3 uThemeAbyss;
        uniform vec3 uThemeVault;
        uniform float uUseThemeFog;
        varying vec2 vUv;

        // Fast arithmetic 3D hash (zero sin() calls — ~3-4x faster on GPU & artifact-free on mediump).
        float hash3(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.zyx + 31.32);
          return fract((p.x + p.y) * p.z);
        }

        float noise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x);
          float b = mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x);
          float c = mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x);
          float d = mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x);
          return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
        }

        float fbmMist(vec3 p, vec3 drift) {
          float n1 = noise3(p * 0.062 + drift);
          float n2 = noise3(p * 0.145 - drift * 1.45 + vec3(7.3, 2.1, -4.7));
          return n1 * 0.66 + n2 * 0.34;
        }

        // Interleaved gradient noise breaks up raymarch bands cleanly at 14 steps.
        float ign(vec2 fragCoord) {
          return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
        }

        void main() {
          float depth = texture2D(tDepth, vUv).x;
          vec4 view = uInverseProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
          view /= max(abs(view.w), 0.00001);
          vec3 worldPoint = (uCameraWorld * vec4(view.xyz, 1.0)).xyz;
          vec3 segment = worldPoint - uCameraPosition;
          float fullDist = length(segment);
          float rayLength = min(fullDist, 82.0);

          // Early out for surfaces right in front of the camera (clear zone < 1.2m).
          if (rayLength < 1.25) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
          }

          vec3 ray = segment / max(fullDist, 0.0001);

          const int STEPS = 14;
          float stepLength = rayLength / float(STEPS);
          float jitter = ign(gl_FragCoord.xy);
          vec3 drift = vec3(uTime * 0.015, -uTime * 0.006, -uTime * 0.011);

          vec3 horizFog = mix(vec3(0.0055, 0.0115, 0.0170), vec3(0.0085, 0.0110, 0.0118), uDesolation);
          vec3 abyssFog = mix(vec3(0.0014, 0.0032, 0.0052), vec3(0.0022, 0.0030, 0.0034), uDesolation);
          vec3 vaultFog = mix(vec3(0.0026, 0.0058, 0.0088), vec3(0.0042, 0.0055, 0.0062), uDesolation);
          horizFog = mix(horizFog, uThemeHorizon, uUseThemeFog);
          abyssFog = mix(abyssFog, uThemeAbyss, uUseThemeFog);
          vaultFog = mix(vaultFog, uThemeVault, uUseThemeFog);
          vec3 ambientFogCol = ray.y < 0.0
            ? mix(horizFog, abyssFog, smoothstep(0.0, 0.45, -ray.y))
            : mix(horizFog, vaultFog, smoothstep(0.0, 0.42, ray.y));

          vec3 cameraForward = normalize((uCameraWorld * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
          float cosTheta = dot(ray, cameraForward);
          // Match widened v1.3 flashlight beam so volumetric dust fills the broader cone naturally
          float beamProfile = smoothstep(0.71, 0.90, cosTheta) * uFlashlight;

          float transmittance = 1.0;
          vec3 inScatter = vec3(0.0);
          float sigmaBase = mix(0.020, 0.025, uDesolation);

          for (int i = 0; i < STEPS; i++) {
            float distanceAlong = (float(i) + jitter) * stepLength;
            vec3 p = uCameraPosition + ray * distanceAlong;

            float nearClear = smoothstep(1.2, 6.5, distanceAlong);
            float cloud = fbmMist(p, drift);
            float relY = p.y - uCameraPosition.y;
            float abyssPool = mix(1.38, 0.62, smoothstep(-14.0, 8.0, relY));
            float wisp = mix(0.32, 1.48, smoothstep(0.24, 0.80, cloud));
            float density = sigmaBase * nearClear * abyssPool * wisp;

            float stepExt = exp(-density * stepLength);
            float depthTint = mix(0.82, 1.12, smoothstep(0.35, 0.78, cloud));
            inScatter += transmittance * (1.0 - stepExt) * ambientFogCol * depthTint;

            if (beamProfile > 0.001 && distanceAlong > 1.8 && distanceAlong < 34.0) {
              float nearFade = smoothstep(1.8, 6.5, distanceAlong);
              float distAtten = 1.0 / (1.0 + 0.055 * distanceAlong * distanceAlong);
              float dustWisp = 0.45 + 0.95 * cloud;
              vec3 beamTint = mix(vec3(0.082, 0.066, 0.046), vec3(0.070, 0.068, 0.060), uDesolation);
              inScatter += transmittance * beamTint * beamProfile * nearFade * distAtten * dustWisp * density * stepLength * 11.0;
            }

            transmittance *= stepExt;
          }

          transmittance = max(transmittance, 0.14);
          gl_FragColor = vec4(inScatter, transmittance);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: this.uniforms.tDepth,
        tFogHalf: { value: this.halfRT.texture },
        uInverseProjection: this.uniforms.uInverseProjection,
        uHalfTexelSize: { value: new THREE.Vector2(1 / this.halfWidth, 1 / this.halfHeight) },
      },
      vertexShader: sharedVertexShader,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform sampler2D tFogHalf;
        uniform mat4 uInverseProjection;
        uniform vec2 uHalfTexelSize;
        varying vec2 vUv;

        float linearViewZ(float depth01) {
          float ndcZ = depth01 * 2.0 - 1.0;
          float z = uInverseProjection[2].z * ndcZ + uInverseProjection[3].z;
          float w = uInverseProjection[2].w * ndcZ + uInverseProjection[3].w;
          return abs(z / max(abs(w), 0.00001));
        }

        void main() {
          vec4 color = texture2D(tDiffuse, vUv);
          float centerZ = linearViewZ(texture2D(tDepth, vUv).x);

          // Sample the 4 exact half-res texel centers surrounding vUv with
          // depth-aware bilateral weights so foreground edges stay crisp.
          vec2 f = vUv / uHalfTexelSize - 0.5;
          vec2 fracF = clamp(fract(f), 0.0, 1.0);
          vec2 baseUv = (floor(f) + 0.5) * uHalfTexelSize;
          vec2 maxUv = vec2(1.0) - 0.5 * uHalfTexelSize;
          vec2 minUv = 0.5 * uHalfTexelSize;

          vec2 uv00 = clamp(baseUv, minUv, maxUv);
          vec2 uv10 = clamp(baseUv + vec2(uHalfTexelSize.x, 0.0), minUv, maxUv);
          vec2 uv01 = clamp(baseUv + vec2(0.0, uHalfTexelSize.y), minUv, maxUv);
          vec2 uv11 = clamp(baseUv + uHalfTexelSize, minUv, maxUv);

          float z00 = linearViewZ(texture2D(tDepth, uv00).x);
          float z10 = linearViewZ(texture2D(tDepth, uv10).x);
          float z01 = linearViewZ(texture2D(tDepth, uv01).x);
          float z11 = linearViewZ(texture2D(tDepth, uv11).x);

          float scale = max(1.0, centerZ * 0.14);
          float w00 = (1.0 - fracF.x) * (1.0 - fracF.y) / (0.04 + abs(centerZ - z00) / scale);
          float w10 = fracF.x * (1.0 - fracF.y) / (0.04 + abs(centerZ - z10) / scale);
          float w01 = (1.0 - fracF.x) * fracF.y / (0.04 + abs(centerZ - z01) / scale);
          float w11 = fracF.x * fracF.y / (0.04 + abs(centerZ - z11) / scale);

          vec4 fogSum =
            texture2D(tFogHalf, uv00) * w00 +
            texture2D(tFogHalf, uv10) * w10 +
            texture2D(tFogHalf, uv01) * w01 +
            texture2D(tFogHalf, uv11) * w11;
          float wTotal = max(w00 + w10 + w01 + w11, 0.0001);
          vec4 fog = fogSum / wTotal;

          vec3 result = color.rgb * fog.a + fog.rgb;
          gl_FragColor = vec4(result, color.a);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.raymarchQuad = new FullScreenQuad(this.raymarchMat);
    this.compositeQuad = new FullScreenQuad(this.compositeMat);
  }

  public getHalfResolution(): { width: number; height: number } {
    return { width: this.halfWidth, height: this.halfHeight };
  }

  public getRaymarchShaderSource(): string {
    return this.raymarchMat.fragmentShader;
  }

  public getCompositeShaderSource(): string {
    return this.compositeMat.fragmentShader;
  }

  public override setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.ceil(width * 0.5));
    const hh = Math.max(1, Math.ceil(height * 0.5));
    if (hw !== this.halfWidth || hh !== this.halfHeight) {
      this.halfWidth = hw;
      this.halfHeight = hh;
      this.halfRT.setSize(hw, hh);
      (this.compositeMat.uniforms.uHalfTexelSize.value as THREE.Vector2).set(1 / hw, 1 / hh);
    }
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // Pass A: Half-resolution volumetric raymarch
    renderer.setRenderTarget(this.halfRT);
    this.raymarchQuad.render(renderer);

    // Pass B: Full-resolution depth-aware bilateral upscale & composite
    this.compositeMat.uniforms.tDiffuse.value = readBuffer.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
    }
    this.compositeQuad.render(renderer);

    renderer.autoClear = prevAutoClear;
  }

  public override dispose(): void {
    this.halfRT.dispose();
    this.raymarchMat.dispose();
    this.compositeMat.dispose();
    this.raymarchQuad.dispose();
    this.compositeQuad.dispose();
  }
}

export function createVolumetricFogPass(width = 1280, height = 720): VolumetricFogPass {
  return new VolumetricFogPass(width, height);
}
