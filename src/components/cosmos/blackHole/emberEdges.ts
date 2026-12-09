import * as THREE from "three";

/**
 * HD-28: a falling screenshot's edges catch like paper in a fire: a ragged
 * glowing rim (ember orange, bright enough for the bloom) with a charred
 * band behind it, eating inward as `burn` rises. Works in the page's own
 * UV space, so it stretches with the page (tidal stretch) rather than
 * fighting it.
 *
 *  - burn: 0 (whole page) .. 1 (burned to the middle).
 *  - glow: 0..1, how hot the rim is (0 = cold char, the burned edge stays).
 *  - band: rim width in page-height units; widened for small (far) pages so
 *    it still shows as more than a hairline.
 *  - aspect: page width / height, so the rim is even all round.
 */
export interface EmberUniforms {
  uBurn: { value: number };
  uGlow: { value: number };
  uBand: { value: number };
  uAspect: { value: number };
  uTime: { value: number };
}

export function addEmberEdges(material: THREE.MeshBasicMaterial, aspect: number): EmberUniforms {
  const uniforms: EmberUniforms = {
    uBurn: { value: 0 },
    uGlow: { value: 0 },
    uBand: { value: 0.03 },
    uAspect: { value: aspect },
    uTime: { value: Math.random() * 100 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
uniform float uBurn;
uniform float uGlow;
uniform float uBand;
uniform float uAspect;
uniform float uTime;
float emberHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float emberNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(emberHash(i), emberHash(i + vec2(1.0, 0.0)), u.x),
    mix(emberHash(i + vec2(0.0, 1.0)), emberHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `#include <map_fragment>
{
  // Distance in from the nearest edge, in page-height units (0 .. 0.5).
  vec2 page = vec2(vMapUv.x * uAspect, vMapUv.y);
  float d = min(min(page.x, uAspect - page.x), min(page.y, 1.0 - page.y));
  // A ragged front: coarse tongues plus fine crackle, the tongues creeping.
  float n = emberNoise(page * 5.0 + vec2(0.0, uTime * 0.04)) * 0.7
          + emberNoise(page * 19.0 - vec2(uTime * 0.07, 0.0)) * 0.3;
  float rag = min(1.0, uBurn * 8.0);
  float front = d - uBurn * 0.5 + (n - 0.5) * (0.09 + uBand) * rag;
  // Gone past the front (soft, so it doesn't alias when small).
  diffuseColor.a *= smoothstep(0.0, uBand * 0.35, front);
  if (rag > 0.0) {
    // Char just behind the rim.
    float charred = 1.0 - smoothstep(uBand, uBand * 3.0, front);
    diffuseColor.rgb *= 1.0 - 0.8 * charred * rag;
    // The rim: hottest at the front, flickering along it.
    float rim = 1.0 - smoothstep(0.0, uBand, front);
    float flicker = 0.65 + 0.35 * emberNoise(page * 11.0 + vec2(uTime * 1.7, -uTime * 1.3));
    diffuseColor.rgb += vec3(2.4, 0.85, 0.18) * rim * flicker * uGlow * rag;
  }
}`,
      );
  };
  material.customProgramCacheKey = () => "infall-ember-edges";
  return uniforms;
}
