import * as THREE from "three";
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
 *    behind it smear into arcs and a ring (the screen-space lensing pass
 *    stays off for it: bending the traced image again cut wedges into it).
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
/** Hot spots orbiting near the inner edge: radius (share of the inner edge) and how bright between flares. */
const SPOTS = [
  { radius: 1.08, glow: 0.45 },
  { radius: 1.32, glow: 0.3 },
  { radius: 1.75, glow: 0.2 },
];
/** Seconds between flares (a range), and how a flare rises and fades. */
const FLARE_GAP_MIN = 7;
const FLARE_GAP_MAX = 18;
const FLARE_RISE_S = 0.35;
const FLARE_FADE_S = 2.6;
/** The disk's warm light on what's near it (the Falcon, moons): full within NEAR, gone past FAR. */
const LIGHT_COLOR = new THREE.Color(1.0, 0.62, 0.32);
const LIGHT_INTENSITY = 7;
const LIGHT_NEAR = 9_000;
const LIGHT_FAR = 16_000;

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
  // Hot spots: radius (rs), starting angle, brightness.
  uniform vec3 uSpots[${SPOTS.length}];
  varying vec3 vWorld;
  ${NOISE}

  // Hot spots orbiting at their own Keplerian speed, smeared along the orbit
  // (a short tail behind them).
  float spotsAt(float r, float angle) {
    float total = 0.0;
    for (int i = 0; i < ${SPOTS.length}; i++) {
      vec3 spot = uSpots[i];
      float at = spot.y + uTime * 0.35 * pow(uInner / spot.x, 1.5);
      float d = mod(angle - at + PI, 2.0 * PI) - PI;
      // Ahead of it falls off fast, behind it trails.
      float along = d * spot.x / (d > 0.0 ? 0.35 : 1.4);
      float across = (r - spot.x) / 0.22;
      total += spot.z * exp(-(along * along + across * across));
    }
    return total;
  }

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
    float spots = spotsAt(r, angle);
    density += spots * 2.2;
    // Doppler beaming: the side orbiting toward the viewer is brighter and bluer.
    vec3 velocity = normalize(cross(uNormal, q));
    float toward = dot(velocity, -rayDir);
    float beam = clamp(pow(1.0 + 0.55 * toward, 2.8), 0.22, 2.4);
    // Gravitational redshift: dimmer deep in the well.
    float well = sqrt(max(0.0, 1.0 - 1.0 / r));
    vec3 hot = vec3(1.0, 0.93, 0.8);
    vec3 warm = vec3(1.0, 0.55, 0.2);
    vec3 cool = vec3(0.6, 0.16, 0.06);
    vec3 color = mix(hot, warm, smoothstep(0.0, 0.35, t));
    color = mix(color, cool, smoothstep(0.35, 1.0, t));
    // Coming toward us: bluer; going away: redder.
    color = mix(color, vec3(0.75, 0.86, 1.0), clamp(toward, 0.0, 1.0) * 0.45);
    color = mix(color, vec3(0.85, 0.22, 0.08), clamp(-toward, 0.0, 1.0) * 0.35);
    // Hot spots burn white-blue.
    color = mix(color, vec3(0.92, 0.95, 1.0), clamp(spots, 0.0, 1.0) * 0.6);
    return vec4(color * density * beam * well * 0.34, clamp(density * 0.55, 0.0, 0.92));
  }

  // The disk's puffy inner edge: hot gas thickest where it spills in, a
  // smooth glow (no texture) sampled along the ray as it passes through.
  // Returns light per unit length, and how much it hides per unit length.
  vec4 puffAt(vec3 q, vec3 rayDir) {
    float r = length(q);
    float z = dot(q, uNormal);
    float thick = 0.16 + 0.07 * (r - uInner);
    float vertical = exp(-(z * z) / (thick * thick));
    float radial = smoothstep(uInner * 0.9, uInner * 1.02, r) * exp(-(r - uInner) / 1.3);
    float glow = vertical * radial;
    if (glow < 0.002) return vec4(0.0);
    vec3 velocity = normalize(cross(uNormal, q));
    float toward = dot(velocity, -rayDir);
    float beam = clamp(pow(1.0 + 0.55 * toward, 2.8), 0.22, 2.4);
    float well = sqrt(max(0.0, 1.0 - 1.0 / r));
    vec3 color = mix(vec3(1.0, 0.82, 0.6), vec3(0.78, 0.88, 1.0), clamp(toward, 0.0, 1.0) * 0.4);
    color = mix(color, vec3(0.9, 0.3, 0.12), clamp(-toward, 0.0, 1.0) * 0.3);
    return vec4(color * glow * beam * well * 0.28, glow * 0.12);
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
      // Finer through the puffy inner edge, so its glow is smooth.
      float zNow = abs(dot(p, uNormal));
      bool inPuff = r < uInner * 2.6 && zNow < 0.9;
      if (inPuff) dt = min(dt, 0.12);
      vec3 prev = p;
      // Light bending: a = -3/2 h^2 x / r^5 (Schwarzschild, rs = 1).
      v += -1.5 * h2 * p / pow(r, 5.0) * dt;
      p += v * dt;
      if (inPuff) {
        vec4 puff = puffAt(p, normalize(v));
        color += (1.0 - alpha) * puff.rgb * dt;
        alpha += (1.0 - alpha) * min(1.0, puff.a * dt);
      }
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
      // Softer, and shimmering a little along its length.
      float shimmer = 0.75 + 0.35 * bhNoise(vec3(rd * 60.0) + vec3(0.0, 0.0, uTime * 0.8));
      float ring = exp(-pow((minR - 1.5) / 0.09, 2.0)) * 0.55 * shimmer + exp(-(minR - 1.5) * 1.6) * 0.08;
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
  /** The disk's warm light on what's near it; always in the scene (so lit materials never recompile), dark far away. */
  private readonly light: THREE.PointLight;
  private readonly spots: THREE.Vector3[];
  private readonly flares: number[];
  private nextFlareAt = performance.now() / 1000 + 4;
  /** 0..1: how hard a hot spot is flaring right now (for lighting what falls in). */
  flaring = 0;
  private lastFrame = 0;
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
        uSpots: { value: [] as THREE.Vector3[] },
      },
    });
    this.spots = SPOTS.map(
      (spot) => new THREE.Vector3((DISK_INNER / RS) * spot.radius, Math.random() * Math.PI * 2, spot.glow),
    );
    this.flares = SPOTS.map(() => -1);
    material.uniforms.uSpots.value = this.spots;
    this.trace = new THREE.Mesh(new THREE.SphereGeometry(TRACE_RADIUS, 48, 24), material);
    this.trace.name = "black-hole-trace";
    // After the opaque objects, so whatever is behind it is already drawn.
    this.trace.renderOrder = 50;
    this.trace.onBeforeRender = (_renderer, _scene, camera) => {
      const u = material.uniforms;
      const now = performance.now() / 1000;
      u.uTime.value = now;
      // The sky behind it, bent (the screen-space lensing pass is off for a
      // real black hole: bending twice cut wedges into it on the way in).
      const distance = camera.position.distanceTo(this.position);
      u.uSkyAmount.value = u.uSky.value ? 1 : 0;
      this.updateFlares(now, distance);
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

    // At the center, no falloff: from the holding point it reads as the
    // disk's glow on the side of the ship facing it.
    this.light = new THREE.PointLight(LIGHT_COLOR, 0, 0, 0);
    this.light.name = "black-hole-light";
    this.group.add(this.light);

    this.pickTarget = new THREE.Mesh(
      new THREE.SphereGeometry(BLACK_HOLE_SHADOW_RADIUS * 2.6, 24, 16),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
    );
    this.pickTarget.name = "black-hole-pick";
    this.group.add(this.pickTarget);
  }

  /**
   * Now and then a hot spot flares: it rises fast and fades over a few
   * seconds, and the disk's light on the ship brightens with it. The light
   * itself fades out with distance (it is only seen up close).
   */
  private updateFlares(now: number, cameraDistance: number): void {
    const dt = this.lastFrame ? Math.min(0.1, now - this.lastFrame) : 0;
    this.lastFrame = now;
    if (dt <= 0) return;
    if (now >= this.nextFlareAt) {
      this.flares[Math.floor(Math.random() * SPOTS.length)] = now;
      this.nextFlareAt = now + FLARE_GAP_MIN + Math.random() * (FLARE_GAP_MAX - FLARE_GAP_MIN);
    }
    let flaring = 0;
    SPOTS.forEach((spot, i) => {
      const since = this.flares[i] < 0 ? Infinity : now - this.flares[i];
      const flare =
        since < FLARE_RISE_S ? since / FLARE_RISE_S : since < Infinity ? Math.exp(-(since - FLARE_RISE_S) / (FLARE_FADE_S / 3)) : 0;
      this.spots[i].z = spot.glow + flare * 4.5;
      flaring = Math.max(flaring, flare);
    });
    this.flaring = flaring;
    const near = 1 - THREE.MathUtils.smoothstep(cameraDistance, LIGHT_NEAR, LIGHT_FAR);
    this.light.intensity = LIGHT_INTENSITY * near * (1 + 0.7 * flaring);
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
