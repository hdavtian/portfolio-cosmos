import * as THREE from "three";

/**
 * HD-28: the black hole as a real object in the universe, within reach
 * (the backdrop's black hole is a camera-facing card that travels with the
 * camera and can never be reached; this one replaces it).
 *
 *  - Shadow: a black sphere (what's inside the photon sphere looks black).
 *  - Accretion disk: a ring in a tilted plane, matter orbiting faster
 *    toward the middle (Keplerian), hotter (whiter) inside and redder out,
 *    brighter on the side moving toward the viewer (Doppler beaming).
 *  - Halo: a camera-facing glow just outside the shadow, a thin photon ring
 *    and the disk's far side lensed up and over the top.
 *  - The screen-space lensing pass (UniverseBackdrop) bends everything
 *    around it; it's pointed at this object (setLensTarget).
 *
 * Self-contained: to remove it, delete this folder and the lines marked
 * "HD-28: black hole" in ResumeSpace3D.tsx.
 */

/** Where the backdrop card showed it, pulled in to just past the outermost destination. */
const DIRECTION = new THREE.Vector3(-0.25, -0.62, -0.74).normalize();
export const BLACK_HOLE_POSITION = DIRECTION.clone().multiplyScalar(38_000);
/** Radius of the black shadow (world units). */
export const BLACK_HOLE_SHADOW_RADIUS = 650;
const DISK_INNER = BLACK_HOLE_SHADOW_RADIUS * 1.3;
const DISK_OUTER = BLACK_HOLE_SHADOW_RADIUS * 4.6;
const HALO_SIZE = BLACK_HOLE_SHADOW_RADIUS * 3.2;
/** How far from the center the Falcon holds (outside the disk). */
export const BLACK_HOLE_HOLD_DISTANCE = BLACK_HOLE_SHADOW_RADIUS * 7;
/** Visual extent for framing it (the disk's outer edge). */
export const BLACK_HOLE_VISUAL_RADIUS = BLACK_HOLE_SHADOW_RADIUS * 4.6;
/** How far above the disk's plane the Falcon holds (degrees). */
const HOLD_ELEVATION_DEG = 11;
/** Angle between the disk's plane and the line of sight from the sun (degrees). */
const DISK_VIEW_TILT = 16;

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

const diskVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vLocal;
  varying vec3 vWorld;
  void main() {
    vLocal = position.xy;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }
`;

const diskFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uInner;
  uniform float uOuter;
  uniform vec3 uNormal;
  uniform vec3 uCenter;
  varying vec2 vLocal;
  varying vec3 vWorld;
  ${NOISE}
  void main() {
    #include <logdepthbuf_fragment>
    float r = length(vLocal);
    float t = clamp((r - uInner) / (uOuter - uInner), 0.0, 1.0);
    float angle = atan(vLocal.y, vLocal.x);
    // Keplerian: angular speed falls off as r^-1.5.
    float omega = 0.35 * pow(uInner / r, 1.5);
    float a = angle - uTime * omega;
    // Sampled on a circle (no seam where the angle wraps), stretched along
    // the orbit into streaks.
    vec3 s = vec3(cos(a) * 2.2, sin(a) * 2.2, t * 9.0);
    float streaks = bhFbm(s * vec3(1.0, 1.0, 1.0) + vec3(0.0, 0.0, uTime * 0.02));
    float fine = bhNoise(vec3(cos(a) * 9.0, sin(a) * 9.0, t * 40.0));
    // Bright inner edge, fading outward.
    float profile = smoothstep(0.0, 0.04, t) * pow(1.0 - t, 1.6) * (1.0 + 2.2 * exp(-t * 7.0));
    float density = profile * (0.35 + 0.9 * streaks + 0.25 * fine);
    // Doppler beaming: the side orbiting toward the viewer is brighter and bluer.
    vec3 radial = normalize(vWorld - uCenter);
    vec3 velocity = normalize(cross(uNormal, radial));
    float toward = dot(velocity, normalize(cameraPosition - vWorld));
    float beam = clamp(pow(1.0 + 0.45 * toward, 2.2), 0.35, 1.9);
    vec3 hot = vec3(1.0, 0.93, 0.8);
    vec3 warm = vec3(1.0, 0.55, 0.2);
    vec3 cool = vec3(0.6, 0.16, 0.06);
    vec3 color = mix(hot, warm, smoothstep(0.0, 0.35, t));
    color = mix(color, cool, smoothstep(0.35, 1.0, t));
    color = mix(color, vec3(0.8, 0.88, 1.0), clamp(toward, 0.0, 1.0) * 0.25);
    gl_FragColor = vec4(color * density * beam * 0.3, 1.0);
  }
`;

const haloVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const haloFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uTime;
  uniform float uShadow; // shadow radius as a share of the card's half-size
  varying vec2 vUv;
  ${NOISE}
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p) / uShadow; // 1.0 at the shadow's edge
    float angle = atan(p.y, p.x);
    // Thin photon ring hugging the shadow.
    float ring = exp(-pow((r - 1.03) / 0.025, 2.0)) * 1.6;
    // The disk's far side, lensed up and over: a band just outside, brighter
    // above and below (where it wraps), slowly turning.
    float a = angle - uTime * 0.12;
    float band = exp(-pow((r - 1.22) / 0.16, 2.0));
    float wrap = 0.55 + 0.45 * abs(sin(angle));
    float swirl = 0.5 + bhFbm(vec3(cos(a) * 3.0, sin(a) * 3.0, r * 4.0));
    float lensed = band * wrap * swirl * 0.9;
    // Faint glow falling off outward.
    float glow = exp(-(r - 1.0) * 2.2) * 0.18 * step(1.0, r);
    vec3 color = vec3(1.0, 0.82, 0.6) * ring + vec3(1.0, 0.62, 0.3) * lensed + vec3(1.0, 0.5, 0.25) * glow;
    float edge = smoothstep(1.0, 0.85, length(p));
    gl_FragColor = vec4(color * edge * 0.45, 1.0);
  }
`;

export class BlackHole {
  readonly group = new THREE.Group();
  readonly position = BLACK_HOLE_POSITION.clone();
  readonly shadowRadius = BLACK_HOLE_SHADOW_RADIUS;
  /** The disk's plane normal, in world space. */
  readonly diskNormal = new THREE.Vector3();
  private readonly shadow: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly disk: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  private readonly halo: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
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

    this.shadow = new THREE.Mesh(
      new THREE.SphereGeometry(BLACK_HOLE_SHADOW_RADIUS, 64, 32),
      new THREE.MeshBasicMaterial({ color: 0x000000 }),
    );
    this.shadow.name = "black-hole-shadow";
    this.group.add(this.shadow);

    const diskMaterial = new THREE.ShaderMaterial({
      vertexShader: diskVertex,
      fragmentShader: diskFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uInner: { value: DISK_INNER },
        uOuter: { value: DISK_OUTER },
        uNormal: { value: this.diskNormal.clone() },
        uCenter: { value: this.position.clone() },
      },
    });
    this.disk = new THREE.Mesh(new THREE.RingGeometry(DISK_INNER, DISK_OUTER, 256, 8), diskMaterial);
    this.disk.name = "black-hole-disk";
    // RingGeometry lies in XY (normal +Z): turn +Z onto the disk's normal.
    this.disk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.diskNormal);
    this.disk.onBeforeRender = () => {
      diskMaterial.uniforms.uTime.value = performance.now() / 1000;
    };
    this.group.add(this.disk);

    const haloMaterial = new THREE.ShaderMaterial({
      vertexShader: haloVertex,
      fragmentShader: haloFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uShadow: { value: BLACK_HOLE_SHADOW_RADIUS / HALO_SIZE },
      },
    });
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(HALO_SIZE * 2, HALO_SIZE * 2), haloMaterial);
    this.halo.name = "black-hole-halo";
    // Always faces the camera.
    this.halo.onBeforeRender = (_renderer, _scene, camera) => {
      haloMaterial.uniforms.uTime.value = performance.now() / 1000;
      this.halo.quaternion.copy(camera.quaternion);
      this.halo.updateMatrixWorld();
    };
    this.group.add(this.halo);

    this.pickTarget = new THREE.Mesh(
      new THREE.SphereGeometry(BLACK_HOLE_SHADOW_RADIUS * 2.6, 24, 16),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
    );
    this.pickTarget.name = "black-hole-pick";
    this.group.add(this.pickTarget);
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
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
    this.disk.geometry.dispose();
    this.disk.material.dispose();
    this.halo.geometry.dispose();
    this.halo.material.dispose();
  }
}
