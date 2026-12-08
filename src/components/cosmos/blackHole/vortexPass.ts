import * as THREE from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/**
 * HD-28: the trip to the Event Horizon, seen as falling into a vortex. One
 * full-screen pass over the finished image (no geometry, no textures):
 *
 *  - the scene itself is twisted around the black hole's place on screen,
 *    more strongly toward the middle;
 *  - streaks of light flow inward along a logarithmic spiral, in amber,
 *    cream, blue and teal bands that drift as they turn;
 *  - fine specks glitter and fall inward;
 *  - the eye in the middle stays dark.
 *
 * Enabled only while its strength is above zero, so it costs nothing outside
 * the trip.
 */
const vortexShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
    uStrength: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uAspect;
    uniform float uStrength;
    uniform float uTime;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    float noise3(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      float n = i.x + i.y * 57.0 + i.z * 113.0;
      vec4 h = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453);
      vec4 h2 = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
      vec2 a = mix(h.xz, h.yw, f.x);
      vec2 b = mix(h2.xz, h2.yw, f.x);
      return mix(mix(a.x, a.y, f.y), mix(b.x, b.y, f.y), f.z);
    }

    void main() {
      vec2 d = vUv - uCenter;
      d.x *= uAspect;
      float r = length(d);
      float a = atan(d.y, d.x);
      float lr = log(r + 0.002);
      float t = uTime;

      // The scene, twisted around the eye (more toward the middle).
      float twist = uStrength * 1.4 * exp(-r * 2.2);
      float c = cos(twist);
      float s = sin(twist);
      vec2 dt = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
      // ...and pulled inward a little.
      dt *= 1.0 - uStrength * 0.12 * exp(-r * 3.0);
      dt.x /= uAspect;
      vec3 scene = texture2D(tDiffuse, uCenter + dt).rgb;

      // The spiral: angle plus log radius, turning and falling inward.
      float spiral = a + lr * 1.9 - t * 0.55;
      vec3 sc = vec3(cos(spiral), sin(spiral), lr * 2.4 - t * 0.9);
      float bands = noise3(sc * 1.6) * 0.65 + noise3(sc * 3.4 + 7.0) * 0.35;
      // Fine streaks along the spiral (integer frequency: no seam at the wrap).
      float wobble = noise3(vec3(cos(a) * 2.0, sin(a) * 2.0, lr * 6.0 - t * 1.6)) * 5.0;
      float streak = pow(0.5 + 0.5 * cos(48.0 * spiral + wobble), 10.0);
      float streak2 = pow(0.5 + 0.5 * cos(23.0 * spiral - wobble * 0.7 + 1.7), 16.0);
      // Brighter toward the edge of the eye's surroundings, dark in the eye.
      float ringZone = smoothstep(0.03, 0.22, r) * (0.55 + 0.45 * smoothstep(0.9, 0.25, r));
      float eye = smoothstep(0.022, 0.07, r);

      // Colors drift around the vortex: amber, cream, blue, teal.
      float hueA = noise3(vec3(cos(a + t * 0.1) * 1.3, sin(a + t * 0.1) * 1.3, lr * 0.8 + 3.0));
      vec3 amber = vec3(0.95, 0.58, 0.28);
      vec3 cream = vec3(1.0, 0.88, 0.7);
      vec3 blue = vec3(0.32, 0.46, 0.92);
      vec3 teal = vec3(0.25, 0.68, 0.72);
      vec3 col = mix(blue, amber, smoothstep(0.3, 0.7, hueA));
      col = mix(col, teal, smoothstep(0.65, 0.95, bands) * 0.6);
      col = mix(col, cream, streak * 0.4);
      // Streaks only in patches, so the spiral reads as wisps, not rings.
      float patches = smoothstep(0.45, 0.8, noise3(sc * 2.2 + 11.0));
      // Slower, wider wisps on a looser spiral.
      float loose = a + lr * 1.1 - t * 0.3;
      float wisps = smoothstep(0.5, 0.9, noise3(vec3(cos(loose) * 1.8, sin(loose) * 1.8, lr * 1.5 - t * 0.5)));
      float body = smoothstep(0.25, 0.85, bands);
      float light = body * 0.7 + wisps * 0.55 + (streak * 0.35 + streak2 * 0.25) * patches;
      // Darker gaps between the bands.
      vec3 vortex = col * light * (0.35 + 0.65 * body) * ringZone;

      // Specks falling inward: cells in (angle, log radius) that move inward.
      vec2 cell = vec2(a * 30.0 / 6.2831853, (lr + t * 0.35) * 14.0);
      vec2 id = floor(cell);
      float pick = hash12(id);
      vec2 local = fract(cell) - 0.5;
      float speck = step(0.9, pick) * smoothstep(0.18, 0.0, length(local * vec2(1.0, 2.2)));
      vortex += vec3(1.0, 0.95, 0.85) * speck * ringZone * 1.3;

      // Blend: the twisted scene dims a little under the vortex; the eye stays dark.
      vec3 color = scene * (1.0 - uStrength * 0.35) + vortex * uStrength * 0.85;
      color *= mix(1.0, eye, uStrength);
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export const createVortexPass = (): ShaderPass => {
  const pass = new ShaderPass(vortexShader);
  pass.enabled = false;
  return pass;
};
