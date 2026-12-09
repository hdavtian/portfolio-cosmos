import * as THREE from "three";

/**
 * HD-28: dust and gas spiraling into the black hole, for parallax and scale.
 * Each grain orbits at the disk's own Keplerian speed (so it moves with the
 * disk's streaks) while it drifts inward over minutes, then fades out at the
 * inner edge and starts again further out. Thin near the disk's plane close
 * in, puffier further out, and reaching past where the Falcon holds, so some
 * of it drifts by close to the camera.
 *
 * All motion is in the vertex shader from a time uniform: nothing per frame
 * on the CPU, one draw call.
 */

const COUNT = 4200;
/** Seconds to spiral from the outer edge to the inner one (per grain, a range). */
const LIFE_MIN = 150;
const LIFE_MAX = 320;
/** The disk shader's angular speed at its inner edge (rad/s). */
const OMEGA_INNER = 0.35;

const vertexShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec4 aOrbit;  // start radius, start angle, height (share of radius), life (s)
  attribute vec2 aLook;   // size (world), brightness
  attribute float aPhase;
  uniform float uTime;
  uniform float uInner;
  uniform vec3 uNormal;
  uniform vec3 uDiskU;
  uniform vec3 uDiskV;
  uniform float uPixelScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float rOut = aOrbit.x;
    float life = aOrbit.w;
    float u = fract(uTime / life + aPhase);
    float r = mix(rOut, uInner, u);
    // Angle swept so far at the Keplerian speed omega(r) = W * (inner / r)^1.5
    // while r falls linearly: the integral of r^-1.5 over the drift.
    float k = ${OMEGA_INNER.toFixed(3)} * pow(uInner, 1.5) * life * 2.0 / max(1.0, rOut - uInner);
    float angle = aOrbit.y + k * (inversesqrt(r) - inversesqrt(rOut));
    vec3 local = (cos(angle) * uDiskU + sin(angle) * uDiskV) * r + uNormal * (aOrbit.z * r);
    vec4 mv = modelViewMatrix * vec4(local, 1.0);
    gl_Position = projectionMatrix * mv;
    float dist = -mv.z;
    gl_PointSize = clamp(aLook.x * uPixelScale / max(1.0, dist), 0.0, 22.0);
    // Hot inside, ember to brown further out.
    float outward = smoothstep(uInner * 1.2, uInner * 4.0, r);
    vColor = mix(vec3(1.0, 0.8, 0.55), vec3(0.85, 0.42, 0.18), outward);
    vColor = mix(vColor, vec3(0.45, 0.3, 0.24), smoothstep(uInner * 4.0, uInner * 8.0, r));
    // Fade in where it starts, out at the inner edge, and away close to the camera.
    vAlpha = aLook.y * smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.88, 1.0, u)) * smoothstep(60.0, 420.0, dist);
    // Points too small to see are dropped.
    if (gl_PointSize < 0.6) vAlpha = 0.0;
    #include <logdepthbuf_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    #include <logdepthbuf_fragment>
    if (vAlpha <= 0.0) discard;
    vec2 d = gl_PointCoord - 0.5;
    float fall = exp(-dot(d, d) * 14.0);
    if (fall < 0.02) discard;
    gl_FragColor = vec4(vColor * fall * vAlpha, 1.0);
  }
`;

export interface DustPlane {
  normal: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  /** Inner edge (world units): grains fade out here. */
  inner: number;
  /** Furthest a grain starts from (world units). */
  outer: number;
}

export class BlackHoleDust {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(plane: DustPlane) {
    const orbit = new Float32Array(COUNT * 4);
    const look = new Float32Array(COUNT * 2);
    const phase = new Float32Array(COUNT);
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    for (let i = 0; i < COUNT; i++) {
      // More of them further out (where there is more room), a few right by the hold.
      const r = plane.inner * 1.6 + (plane.outer - plane.inner * 1.6) * Math.sqrt(Math.random());
      orbit[i * 4] = r;
      orbit[i * 4 + 1] = Math.random() * Math.PI * 2;
      // Thin near the plane; the outer ones puff up more.
      const puff = 0.025 + 0.09 * ((r - plane.inner) / (plane.outer - plane.inner));
      orbit[i * 4 + 2] = gauss() * puff;
      orbit[i * 4 + 3] = LIFE_MIN + Math.random() * (LIFE_MAX - LIFE_MIN);
      // Mostly specks, some big soft clumps of gas.
      const clump = Math.random() < 0.05;
      look[i * 2] = clump ? 50 + Math.random() * 70 : 3 + Math.random() * 8;
      look[i * 2 + 1] = clump ? 0.025 + Math.random() * 0.035 : 0.2 + Math.random() * 0.4;
      phase[i] = Math.random();
    }
    const geometry = new THREE.BufferGeometry();
    // Positions are computed in the shader; this attribute only sets the count.
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
    geometry.setAttribute("aOrbit", new THREE.BufferAttribute(orbit, 4));
    geometry.setAttribute("aLook", new THREE.BufferAttribute(look, 2));
    geometry.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));

    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uInner: { value: plane.inner },
        uNormal: { value: plane.normal.clone() },
        uDiskU: { value: plane.u.clone() },
        uDiskV: { value: plane.v.clone() },
        uPixelScale: { value: 500 },
      },
    });
    this.points = new THREE.Points(geometry, material);
    this.points.name = "black-hole-dust";
    // Positions live in the shader, so three can't cull it by its geometry.
    this.points.frustumCulled = false;
    this.points.onBeforeRender = (renderer, _scene, camera) => {
      material.uniforms.uTime.value = performance.now() / 1000;
      // Size in pixels: world size over distance, scaled to the drawing height.
      const height = renderer.getDrawingBufferSize(this.size).y;
      const fov = (camera as THREE.PerspectiveCamera).fov ?? 50;
      material.uniforms.uPixelScale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    };
  }

  private readonly size = new THREE.Vector2();

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
    this.points.removeFromParent();
  }
}
