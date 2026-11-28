import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Depth-limited, world-space participating medium. Sampling ends at the
 * nearest opaque surface; it does not put the fog on top of near geometry.
 * Six fixed samples keep the cost bounded on lower-end GPUs. */
export function createVolumetricFogPass(): ShaderPass {
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null },
      uInverseProjection: { value: new THREE.Matrix4() },
      uCameraWorld: { value: new THREE.Matrix4() },
      uCameraPosition: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uDesolation: { value: 0 }, uFlashlight: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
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

      float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float noise3(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x);
        float b = mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x);
        float c = mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x);
        float d = mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x);
        return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
      }
      void main() {
        vec4 color = texture2D(tDiffuse, vUv);
        float depth = texture2D(tDepth, vUv).x;
        vec4 view = uInverseProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        view /= max(abs(view.w), 0.00001);
        vec3 worldPoint = (uCameraWorld * vec4(view.xyz, 1.0)).xyz;
        vec3 segment = worldPoint - uCameraPosition;
        float rayLength = min(length(segment), 70.0);
        vec3 ray = segment / max(length(segment), 0.0001);
        float stepLength = rayLength / 6.0;
        float integrated = 0.0;
        float lightIntegral = 0.0;
        vec3 cameraForward = normalize((uCameraWorld * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
        float cone = smoothstep(0.90, 0.985, dot(ray, cameraForward)) * uFlashlight;
        for (int i = 0; i < 6; i++) {
          float distanceAlong = (float(i) + 0.5) * stepLength;
          vec3 p = uCameraPosition + ray * distanceAlong;
          vec3 drift = vec3(uTime * 0.016, 0.0, -uTime * 0.012);
          float cloud = noise3(p * 0.085 + drift);
          float floorHeight = mod(p.y + 13.2, 30.0) - 13.2;
          float heightDensity = mix(0.48, 1.0, 1.0 - smoothstep(-2.0, 14.0, floorHeight));
          float density = (0.48 + 0.90 * cloud) * heightDensity;
          integrated += density * stepLength;
          lightIntegral += density * stepLength * exp(-distanceAlong * 0.12);
        }
        float opacity = 1.0 - exp(-integrated * mix(0.013, 0.019, uDesolation));
        vec3 fogColor = mix(vec3(0.035, 0.065, 0.080), vec3(0.055, 0.070, 0.070), uDesolation);
        vec3 result = mix(color.rgb, fogColor, clamp(opacity, 0.0, 0.82));
        result += vec3(0.36, 0.28, 0.20) * cone * (1.0 - exp(-lightIntegral * 0.012));
        gl_FragColor = vec4(result, color.a);
      }
    `,
  });
}
