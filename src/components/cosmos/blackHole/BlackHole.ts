import * as THREE from "three";
import { LENS_FADE_FAR, LENS_FADE_NEAR } from "../universeBackdrop/UniverseBackdrop";
import { BlackHoleDust } from "./dust";

/**
 * HD-28: the black hole as a real object in the universe, within reach
 * (the backdrop's black hole is a camera-facing card that travels with the
 * camera and can never be reached; this one replaces it).
 *
 * Drawn by tracing light: each pixel of a sphere around it follows its ray
 * as gravity bends it (a Schwarzschild black hole, in units of its
 * Schwarzschild radius), so
 *
 *  - rays that fall in make the shadow;
 *  - rays that cross the accretion disk pick up its light, more than once
 *    near the hole: the far side of the disk shows arched over the top and
 *    under the bottom, and thin rings of it hug the shadow (the photon ring);
 *  - rays that get away show the sky in their bent direction, so the stars
 *    behind it smear into arcs and a ring (taking over from the screen-space
 *    lensing pass, which fades out as you come close).
 *
 * The disk: matter orbiting faster toward the middle (Keplerian), hotter
 * (whiter) inside and redder out, brighter on the side moving toward the
 * viewer (Doppler beaming), dimmer deep in the well (gravitational redshift).
 * Dust and gas spiral in around it (dust.ts) for parallax and scale.
 *
 * The cost is per pixel of the sphere on screen and nothing elsewhere; the
 * march is capped and its steps grow with distance from the hole.
 *
 * Self-contained: to remove it, delete this folder and the lines marked
 * "HD-28: black hole" in ResumeSpace3D.tsx.
 */

/** Where the backdrop card showed it, pulled in to just past the outermost destination. */
const DIRECTION = new THREE.Vector3(-0.25, -0.62, -0.74).normalize();
export const BLACK_HOLE_POSITION = DIRECTION.clone().multiplyScalar(38_000);
/** Radius of the black shadow (world units). */
export const BLACK_HOLE_SHADOW_RADIUS = 650;
/** The Schwarzschild radius: the shadow looks sqrt(27)/2 times bigger than it. */
const RS = BLACK_HOLE_SHADOW_RADIUS / (Math.sqrt(27) / 2);
const DISK_INNER = BLACK_HOLE_SHADOW_RADIUS * 1.3;
const DISK_OUTER = BLACK_HOLE_SHADOW_RADIUS * 4.6;
/** The traced sphere: past the disk, with room for the bent sky to fade out. */
const TRACE_RADIUS = BLACK_HOLE_SHADOW_RADIUS * 5.6;
/** How far from the center the Falcon holds (outside the disk). */
export const BLACK_HOLE_HOLD_DISTANCE = BLACK_HOLE_SHADOW_RADIUS * 7;
/** Visual extent for framing it (the disk's outer edge). */
export const BLACK_HOLE_VISUAL_RADIUS = BLACK_HOLE_SHADOW_RADIUS * 4.6;
/** How far above the disk's plane the Falcon holds (degrees). */
const HOLD_ELEVATION_DEG = 11;
/** Angle between the disk's plane and the line of sight from the sun (degrees). */
const DISK_VIEW_TILT = 16;
/** Most steps one ray takes (rays skimming the photon sphere use the most). */
const MAX_STEPS = 160;

const NOISE = /* glsl */ `
  float bhHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float bhNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(bhHash(i), bhHash(i + vec3(1, 0, 0)), f.x), mix(bhHash(i + vec3(0, 1, 0)), bhHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(bhHash(i + vec3(0, 0, 1)), bhHash(i + vec3(1, 0, 1)), f.x), mix(bhHash(i + vec3(0, 1, 1)), bhHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float bhFbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * bhNoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }
`;

const traceVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }
`;

const traceFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform vec3 uCenter;
  uniform float uRs;
  uniform float uBound;   // traced sphere radius, in rs
  uniform float uInner;   // disk, in rs
  uniform float uOuter;
  uniform vec3 uNormal;
  uniform vec3 uDiskU;
  uniform vec3 uDiskV;
  uniform samplerCube uSky;
  uniform float uSkyAmount;
  varying vec3 vWorld;
  ${NOISE}

  // The disk's light where a ray crosses it (q in rs from the center), and
  // how much it hides what's behind.
  vec4 diskAt(vec3 q, float r, vec3 rayDir) {
    float t = clamp((r - uInner) / (uOuter - uInner), 0.0, 1.0);
    float angle = atan(dot(q, uDiskV), dot(q, uDiskU));
    // Keplerian: angular speed falls off as r^-1.5.
    float omega = 0.35 * pow(uInner / r, 1.5);
    float a = angle - uTime * omega;
    // Sampled on a circle (no seam where the angle wraps), stretched along
    // the orbit into streaks.
    vec3 s = vec3(cos(a) * 2.2, sin(a) * 2.2, t * 9.0);
    float streaks = bhFbm(s + vec3(0.0, 0.0, uTime * 0.02));
    float fine = bhNoise(vec3(cos(a) * 9.0, sin(a) * 9.0, t * 40.0));
    // Bright inner edge, fading outward.
    float profile = smoothstep(0.0, 0.04, t) * pow(1.0 - t, 1.6) * (1.0 + 2.2 * exp(-t * 7.0));
    float density = profile * (0.35 + 0.9 * streaks + 0.25 * fine);
    // Doppler beaming: the side orbiting toward the viewer is brighter and bluer.
    vec3 velocity = normalize(cross(uNormal, q));
    float toward = dot(velocity, -rayDir);
    float beam = clamp(pow(1.0 + 0.45 * toward, 2.2), 0.35, 1.9);
    // Gravitational redshift: dimmer deep in the well.
    float well = sqrt(max(0.0, 1.0 - 1.0 / r));
    vec3 hot = vec3(1.0, 0.93, 0.8);
    vec3 warm = vec3(1.0, 0.55, 0.2);
    vec3 cool = vec3(0.6, 0.16, 0.06);
    vec3 color = mix(hot, warm, smoothstep(0.0, 0.35, t));
    color = mix(color, cool, smoothstep(0.35, 1.0, t));
    color = mix(color, vec3(0.8, 0.88, 1.0), clamp(toward, 0.0, 1.0) * 0.25);
    return vec4(color * density * beam * well * 0.34, clamp(density * 0.55, 0.0, 0.92));
  }

  float depthOf(vec3 worldPoint) {
    vec4 view = viewMatrix * vec4(worldPoint, 1.0);
    #if defined( USE_LOGARITHMIC_DEPTH_BUFFER )
      return log2(1.0 - view.z) * logDepthBufFC * 0.5;
    #else
      vec4 clip = projectionMatrix * view;
      return clip.z / clip.w * 0.5 + 0.5;
    #endif
  }

  void main() {
    vec3 ro = (cameraPosition - uCenter) / uRs;
    vec3 rd = normalize(vWorld - cameraPosition);
    // Start where the ray enters the traced sphere (or at the camera, inside it).
    float b = dot(ro, rd);
    float c = dot(ro, ro) - uBound * uBound;
    float h = b * b - c;
    if (h < 0.0) discard;
    float tEnter = max(0.0, -b - sqrt(h));
    vec3 p = ro + rd * tEnter;
    vec3 v = rd;
    vec3 l = cross(p, v);
    float h2 = dot(l, l);

    vec3 color = vec3(0.0);
    float alpha = 0.0;
    float minR = 1e9;
    bool captured = false;
    bool hit = false;
    vec3 firstHit = vec3(0.0);
    for (int i = 0; i < ${MAX_STEPS}; i++) {
      float r = length(p);
      minR = min(minR, r);
      if (r < 1.0) { captured = true; break; }
      if (r > uBound && dot(p, v) > 0.0) break;
      // Small steps near the hole, long ones far out.
      float dt = clamp(0.09 * r - 0.04, 0.03, 1.2);
      vec3 prev = p;
      // Light bending: a = -3/2 h^2 x / r^5 (Schwarzschild, rs = 1).
      v += -1.5 * h2 * p / pow(r, 5.0) * dt;
      p += v * dt;
      float s0 = dot(prev, uNormal);
      float s1 = dot(p, uNormal);
      if (s0 * s1 < 0.0) {
        vec3 q = mix(prev, p, s0 / (s0 - s1));
        float qr = length(q);
        if (qr > uInner && qr < uOuter) {
          vec4 disk = diskAt(q, qr, normalize(v));
          color += (1.0 - alpha) * disk.rgb;
          alpha += (1.0 - alpha) * disk.a;
          if (!hit) { hit = true; firstHit = q; }
          if (alpha > 0.97) break;
        }
      }
    }

    if (captured) {
      alpha = 1.0;
    } else {
      // Got away: a glow skimming the photon sphere, and the sky it came from.
      float ring = exp(-pow((minR - 1.5) / 0.05, 2.0)) * 0.9 + exp(-(minR - 1.5) * 1.6) * 0.07;
      color += (1.0 - alpha) * vec3(1.0, 0.78, 0.55) * ring;
      vec3 dir = normalize(v);
      float bend = 1.0 - dot(dir, rd);
      float impact = length(cross(ro, rd));
      float sky = uSkyAmount * smoothstep(0.0, 0.0005, bend) * (1.0 - smoothstep(uBound * 0.5, uBound * 0.95, impact));
      color += (1.0 - alpha) * textureCube(uSky, dir).rgb * sky;
      alpha += (1.0 - alpha) * sky;
      alpha = max(alpha, min(1.0, ring));
    }
    if (alpha < 0.004 && dot(color, color) < 1e-6) discard;

    // Depth: where it first crossed the disk, else level with the center,
    // so things in front of the hole stay in front and things behind it hide.
    vec3 at = hit ? firstHit : ro + rd * max(0.0, -dot(ro, rd));
    gl_FragDepth = depthOf(uCenter + at * uRs);
    gl_FragColor = vec4(color, alpha);
  }
`;

export class BlackHole {
  readonly group = new THREE.Group();
  readonly position = BLACK_HOLE_POSITION.clone();
  readonly shadowRadius = BLACK_HOLE_SHADOW_RADIUS;
  /** The disk's plane normal, in world space. */
  readonly diskNormal = new THREE.Vector3();
  private readonly trace: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly dust: BlackHoleDust;
  /** An invisible sphere for clicks (the shadow and the disk's bright inner part). */
  readonly pickTarget: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;

  constructor() {
    this.group.name = "black-hole";
    this.group.position.copy(this.position);

    // The disk is seen nearly edge-on from the solar system.
    const towardSun = this.position.clone().negate().normalize();
    const upPerp = new THREE.Vector3(0, 1, 0).addScaledVector(towardSun, -towardSun.y).normalize();
    const tilt = THREE.MathUtils.degToRad(90 - DISK_VIEW_TILT);
    this.diskNormal.copy(towardSun).multiplyScalar(Math.cos(tilt)).addScaledVector(upPerp, Math.sin(tilt)).normalize();
    // In-plane axes (U x V = normal), the same ones the old ring mesh used.
    const diskTurn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.diskNormal);
    const diskU = new THREE.Vector3(1, 0, 0).applyQuaternion(diskTurn);
    const diskV = new THREE.Vector3(0, 1, 0).applyQuaternion(diskTurn);

    const material = new THREE.ShaderMaterial({
      vertexShader: traceVertex,
      fragmentShader: traceFragment,
      side: THREE.BackSide,
      // Drawn with the opaque objects (after them, see renderOrder) but
      // blended: light added, what's behind hidden by how much it covers.
      transparent: false,
      depthTest: true,
      depthWrite: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: this.position.clone() },
        uRs: { value: RS },
        uBound: { value: TRACE_RADIUS / RS },
        uInner: { value: DISK_INNER / RS },
        uOuter: { value: DISK_OUTER / RS },
        uNormal: { value: this.diskNormal.clone() },
        uDiskU: { value: diskU },
        uDiskV: { value: diskV },
        uSky: { value: null as THREE.Texture | null },
        uSkyAmount: { value: 0 },
      },
    });
    this.trace = new THREE.Mesh(new THREE.SphereGeometry(TRACE_RADIUS, 48, 24), material);
    this.trace.name = "black-hole-trace";
    // After the opaque objects, so whatever is behind it is already drawn.
    this.trace.renderOrder = 50;
    this.trace.onBeforeRender = (_renderer, _scene, camera) => {
      const u = material.uniforms;
      u.uTime.value = performance.now() / 1000;
      // The bent sky takes over as the screen-space lensing pass fades out.
      const distance = camera.position.distanceTo(this.position);
      u.uSkyAmount.value = u.uSky.value ? 1 - THREE.MathUtils.smoothstep(distance, LENS_FADE_NEAR, LENS_FADE_FAR) : 0;
    };
    this.group.add(this.trace);

    this.dust = new BlackHoleDust({
      normal: this.diskNormal,
      u: diskU,
      v: diskV,
      inner: DISK_INNER,
      outer: BLACK_HOLE_HOLD_DISTANCE * 1.35,
    });
    this.group.add(this.dust.points);

    this.pickTarget = new THREE.Mesh(
      new THREE.SphereGeometry(BLACK_HOLE_SHADOW_RADIUS * 2.6, 24, 16),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
    );
    this.pickTarget.name = "black-hole-pick";
    this.group.add(this.pickTarget);
  }

  /** The baked sky, bent around the hole up close (null: no bent sky). */
  setSky(texture: THREE.Texture | null): void {
    this.trace.material.uniforms.uSky.value = texture;
  }

  /**
   * Where the Falcon holds, seen from the direction it comes from: outside
   * the disk, a little above its plane.
   */
  holdingPoint(from: THREE.Vector3 | null, out = new THREE.Vector3()): THREE.Vector3 {
    const outward = from ? from.clone().sub(this.position) : new THREE.Vector3(0, 0, 1);
    // Mostly in the disk's plane, lifted a little above it.
    outward.addScaledVector(this.diskNormal, -outward.dot(this.diskNormal));
    if (outward.lengthSq() < 1e-6) outward.set(1, 0, 0).addScaledVector(this.diskNormal, -this.diskNormal.x);
    outward.normalize();
    const lift = THREE.MathUtils.degToRad(HOLD_ELEVATION_DEG);
    outward.multiplyScalar(Math.cos(lift)).addScaledVector(this.diskNormal, Math.sin(lift)).normalize();
    return out.copy(this.position).addScaledVector(outward, BLACK_HOLE_HOLD_DISTANCE);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.pickTarget.geometry.dispose();
    this.pickTarget.material.dispose();
    this.trace.geometry.dispose();
    this.trace.material.dispose();
    this.dust.dispose();
  }
}
