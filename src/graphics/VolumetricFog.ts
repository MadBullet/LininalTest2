import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Depth-limited, world-space participating medium using jittered 14-step
 * raymarching with 2-octave 3D FBM mist and true Beer-Lambert extinction.
 * Preserves deep moody shadows instead of lifting dark scenes into flat grey,
 * and scatters flashlight air dust smoothly without a center hotspot clump. */
export function createVolumetricFogPass(): ShaderPass {
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uInverseProjection: { value: new THREE.Matrix4() },
      uCameraWorld: { value: new THREE.Matrix4() },
      uCameraPosition: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uDesolation: { value: 0 },
      uFlashlight: { value: 0 },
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
      uniform sampler2D tDepth;
      uniform mat4 uInverseProjection;
      uniform mat4 uCameraWorld;
      uniform vec3 uCameraPosition;
      uniform float uTime;
      uniform float uDesolation;
      uniform float uFlashlight;
      varying vec2 vUv;

      float hash3(vec3 p) {
        return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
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
        vec4 color = texture2D(tDiffuse, vUv);
        float depth = texture2D(tDepth, vUv).x;
        vec4 view = uInverseProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        view /= max(abs(view.w), 0.00001);
        vec3 worldPoint = (uCameraWorld * vec4(view.xyz, 1.0)).xyz;
        vec3 segment = worldPoint - uCameraPosition;
        float fullDist = length(segment);
        float rayLength = min(fullDist, 82.0);
        vec3 ray = segment / max(fullDist, 0.0001);

        const int STEPS = 14;
        float stepLength = rayLength / float(STEPS);
        float jitter = ign(gl_FragCoord.xy);
        vec3 drift = vec3(uTime * 0.015, -uTime * 0.006, -uTime * 0.011);

        // Deep cold blue-slate linear fog palette (stays truly dark after sRGB tone mapping).
        vec3 horizFog = mix(vec3(0.0055, 0.0115, 0.0170), vec3(0.0085, 0.0110, 0.0118), uDesolation);
        vec3 abyssFog = mix(vec3(0.0014, 0.0032, 0.0052), vec3(0.0022, 0.0030, 0.0034), uDesolation);
        vec3 vaultFog = mix(vec3(0.0026, 0.0058, 0.0088), vec3(0.0042, 0.0055, 0.0062), uDesolation);
        vec3 ambientFogCol = ray.y < 0.0
          ? mix(horizFog, abyssFog, smoothstep(0.0, 0.45, -ray.y))
          : mix(horizFog, vaultFog, smoothstep(0.0, 0.42, ray.y));

        vec3 cameraForward = normalize((uCameraWorld * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
        // Wide soft beam profile matching the spotlight penumbra — no tight center disc/blob!
        float cosTheta = dot(ray, cameraForward);
        float beamProfile = smoothstep(0.83, 0.945, cosTheta) * uFlashlight;

        float transmittance = 1.0;
        vec3 inScatter = vec3(0.0);
        float sigmaBase = mix(0.020, 0.025, uDesolation);

        for (int i = 0; i < STEPS; i++) {
          float distanceAlong = (float(i) + jitter) * stepLength;
          vec3 p = uCameraPosition + ray * distanceAlong;

          // Keep immediate 2m near camera clear so close textures remain crisp and shadowed.
          float nearClear = smoothstep(1.2, 6.5, distanceAlong);
          float cloud = fbmMist(p, drift);
          // Subtle height stratification: heavier mist collects in lower chasm layers.
          float relY = p.y - uCameraPosition.y;
          float abyssPool = mix(1.38, 0.62, smoothstep(-14.0, 8.0, relY));
          float wisp = mix(0.32, 1.48, smoothstep(0.24, 0.80, cloud));
          float density = sigmaBase * nearClear * abyssPool * wisp;

          float stepExt = exp(-density * stepLength);
          // Ambient atmospheric in-scattering in deep blue-slate darkness.
          float depthTint = mix(0.82, 1.12, smoothstep(0.35, 0.78, cloud));
          inScatter += transmittance * (1.0 - stepExt) * ambientFogCol * depthTint;

          // Subtle wispy flashlight air-dust scattering ONLY past 1.8m (never a near glowing blob!).
          if (beamProfile > 0.001 && distanceAlong > 1.8 && distanceAlong < 34.0) {
            float nearFade = smoothstep(1.8, 6.5, distanceAlong);
            float distAtten = 1.0 / (1.0 + 0.055 * distanceAlong * distanceAlong);
            float dustWisp = 0.45 + 0.95 * cloud;
            vec3 beamTint = mix(vec3(0.082, 0.066, 0.046), vec3(0.070, 0.068, 0.060), uDesolation);
            inScatter += transmittance * beamTint * beamProfile * nearFade * distAtten * dustWisp * density * stepLength * 11.0;
          }

          transmittance *= stepExt;
        }

        // Preserve silhouette contrast while letting distant depths dissolve into dark mist.
        transmittance = max(transmittance, 0.14);
        vec3 result = color.rgb * transmittance + inScatter;
        gl_FragColor = vec4(result, color.a);
      }
    `,
  });
}
