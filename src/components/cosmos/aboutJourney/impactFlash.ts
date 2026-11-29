import * as THREE from "three";

/**
 * Mjolnir's impact on the crystal path: an explosion with size.
 *
 * Big things are slow, so it takes its time: a blue-white flash (it's a
 * lightning hammer), then a fireball that swells for seconds, churning and
 * cooling from white to deep red, with smaller bursts going off around it;
 * a flat shockwave ring racing out across a plane through the impact (drawn
 * in 3D, so perspective shows it as a huge disk) and a fainter one after it;
 * and embers thrown out, slowing and cooling.
 *
 * Cheap on purpose: the turbulence is a small noise texture made once and
 * sampled (no per-pixel noise math), the embers move in the vertex shader,
 * and nothing is created at impact. Every part is drawn for real, tiny and
 * invisible, while the loader still covers the screen (warmUp), so the GPU
 * has built its shaders long before the strike: compiling ahead isn't
 * enough, the bloom pipeline only builds its variants on a real draw.
 */

const DURATION_S = 6.5;

// Fireball (world units across, as it swells) and its smaller bursts.
const FIREBALL_START = 380;
const FIREBALL_END = 1700;
const FIREBALL_GROW_S = 4.2;
const FIREBALL_LIFE_S = 5.8;
const BURSTS = 4;
const BURST_SIZE_MIN = 380;
const BURST_SIZE_MAX = 680;
const BURST_LIFE_S = 2.8;

// Shockwave ring: how far it goes and how long it takes, and the second one.
// Sized to the camera's distance (about 950): it widens around the fireball, in view.
const RING_RADIUS = 2600;
const RING_S = 5;
const RING2_DELAY_S = 0.45;
/** The ring's plane: level, tipped this far toward the camera so it opens up as a disk. */
const RING_TILT_TO_CAMERA = 0.62;

// Embers.
const EMBERS = 400;
const EMBER_SPEED_MIN = 160;
const EMBER_SPEED_MAX = 900;
/** Drag (1/s): they slow as they fly. */
const EMBER_DRAG = 0.9;
const EMBER_LIFE_S = 5.5;

const NOISE_SIZE = 128;

const commonVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

// The fireball: a churning, cooling ball with a billowing edge. uAge is
// seconds since this ball went off; uLife how long it lasts.
const fireballFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uNoise;
  uniform float uAge;
  uniform float uLife;
  uniform float uSeed;
  uniform float uIntensity;
  varying vec2 vUv;

  // Temperature to color: white-hot, yellow, orange, deep red, dim ember.
  vec3 heatColor(float h) {
    vec3 c = mix(vec3(0.35, 0.04, 0.01), vec3(0.95, 0.22, 0.03), smoothstep(0.0, 0.35, h));
    c = mix(c, vec3(1.0, 0.62, 0.18), smoothstep(0.3, 0.65, h));
    c = mix(c, vec3(1.0, 0.93, 0.75), smoothstep(0.6, 0.9, h));
    return mix(c, vec3(1.0), smoothstep(0.88, 1.0, h));
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float t = clamp(uAge / uLife, 0.0, 1.0);
    vec2 seed = vec2(uSeed * 0.37, uSeed * 0.71);
    // Two slow layers of turbulence drifting different ways (texture lookups only).
    vec2 flow = p * 0.5 + seed;
    vec4 a = texture2D(uNoise, flow + vec2(uAge * 0.025, -uAge * 0.018));
    vec4 b = texture2D(uNoise, flow * 1.9 - vec2(uAge * 0.04, uAge * 0.03) + a.xy * 0.25);
    float churn = a.r * 0.6 + b.g * 0.4;
    // A billowing edge that never reads as a circle.
    float edge = 0.62 + (a.a - 0.5) * 0.5 + (b.r - 0.5) * 0.18;
    float body = smoothstep(edge, edge * 0.45, r + (churn - 0.5) * 0.25);
    // Cools over its life; hottest at the heart.
    float heat = body * (0.4 + 0.7 * churn) * (1.0 - r * 0.6) * mix(0.95, 0.22, t);
    vec3 color = heatColor(clamp(heat, 0.0, 1.0)) * heat;
    // Electric veins early on: Mjolnir's lightning running through the fire.
    float ridge = 1.0 - abs(b.b * 2.0 - 1.0);
    float veins = pow(ridge, 10.0) * body * exp(-uAge * 1.6);
    color += vec3(0.55, 0.75, 1.0) * veins * 1.6;
    float fade = smoothstep(1.0, 0.55, t) * smoothstep(0.0, 0.04, t);
    color *= fade * uIntensity;
    gl_FragColor = vec4(color, 1.0);
  }
`;

// The shockwave: a flat band, brightest at its leading edge, broken up along
// its length, cooling from blue-white to amber as it spreads.
const ringFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D uNoise;
  uniform float uT;
  uniform float uSeed;
  uniform float uIntensity;
  varying vec2 vUv;
  varying float vRho;
  varying float vAngle;
  void main() {
    #include <logdepthbuf_fragment>
    // vRho: 0 at the band's inner edge, 1 at the leading edge.
    float lead = smoothstep(0.82, 0.985, vRho) * (1.0 - smoothstep(0.985, 1.0, vRho));
    float wake = pow(vRho, 3.0) * 0.35;
    float breakup = texture2D(uNoise, vec2(vAngle * 1.6 + uSeed, uT * 0.6)).r;
    float streaks = texture2D(uNoise, vec2(vAngle * 6.0 - uSeed, vRho * 0.4 + uT)).g;
    float band = (lead * 2.0 + wake) * (0.5 + 0.9 * breakup) * (0.75 + 0.5 * streaks);
    vec3 color = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.72, 0.42), smoothstep(0.1, 0.8, uT));
    float fade = pow(1.0 - uT, 1.6) * smoothstep(0.0, 0.03, uT);
    gl_FragColor = vec4(color * band * fade * uIntensity, 1.0);
  }
`;

const ringVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform float uInner;
  varying vec2 vUv;
  varying float vRho;
  varying float vAngle;
  void main() {
    vUv = uv;
    float r = length(position.xy);
    vRho = clamp((r - uInner) / (1.0 - uInner), 0.0, 1.0);
    vAngle = atan(position.y, position.x) / 6.2831853 + 0.5;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

// Embers: each flies out along its own direction, slowing under drag; all
// in the vertex shader from the time since impact.
const emberVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec3 aDir;
  attribute float aSpeed;
  attribute float aSeed;
  uniform float uAge;
  uniform float uDrag;
  uniform float uLife;
  uniform float uScale;
  varying float vHeat;
  varying float vFade;
  void main() {
    float travel = aSpeed * (1.0 - exp(-uDrag * uAge)) / uDrag;
    vec3 p = position + aDir * travel;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float t = clamp(uAge / (uLife * (0.6 + 0.4 * aSeed)), 0.0, 1.0);
    vHeat = 1.0 - t;
    vFade = smoothstep(1.0, 0.7, t) * step(0.001, uAge);
    gl_PointSize = uScale * (0.6 + aSeed) * (1.0 - 0.5 * t) / max(-mv.z, 1.0);
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }
`;

const emberFragment = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform float uIntensity;
  varying float vHeat;
  varying float vFade;
  void main() {
    #include <logdepthbuf_fragment>
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float dot = smoothstep(0.5, 0.0, d);
    vec3 color = mix(vec3(0.9, 0.2, 0.03), vec3(1.0, 0.9, 0.65), vHeat);
    gl_FragColor = vec4(color * dot * vFade * (0.4 + vHeat) * uIntensity, 1.0);
  }
`;

/** A seamless noise texture: four different fields, one per channel (made once). */
function makeNoiseTexture(): THREE.DataTexture {
  const size = NOISE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const lattice = (cells: number, seed: number) => {
    const grid = new Float32Array(cells * cells);
    let s = seed * 9301 + 49297;
    for (let i = 0; i < grid.length; i++) {
      s = (s * 9301 + 49297) % 233280;
      grid[i] = s / 233280;
    }
    return (x: number, y: number) => {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const at = (i: number, j: number) => grid[((j + cells) % cells) * cells + ((i + cells) % cells)];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      return top + (bottom - top) * sy;
    };
  };
  const fbm = (base: number, seed: number) => {
    const octaves = [0, 1, 2, 3, 4].map((o) => lattice(base << o, seed + o * 13));
    return (x: number, y: number) => {
      let v = 0;
      let amp = 0.5;
      let total = 0;
      for (const octave of octaves) {
        v += octave(x, y) * amp;
        total += amp;
        amp *= 0.5;
      }
      return v / total;
    };
  };
  const fields = [fbm(4, 1), fbm(8, 2), fbm(4, 3), fbm(2, 4)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) {
        // Stretch each field's contrast (fbm bunches around the middle).
        const v = THREE.MathUtils.clamp((fields[c](x, y) - 0.5) * 2.2 + 0.5, 0, 1);
        data[i + c] = Math.round(v * 255);
      }
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const additive = {
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  toneMapped: false,
} as const;

interface Ball {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  /** When it goes off, after the impact (s). */
  delay: number;
  start: number;
  end: number;
  life: number;
  offset: THREE.Vector3;
}

export class ImpactFlash {
  readonly group = new THREE.Group();
  private readonly noise = makeNoiseTexture();
  private readonly glowTexture: THREE.Texture | null;
  private readonly flash: THREE.Sprite;
  private readonly balls: Ball[] = [];
  private readonly rings: Array<{ mesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>; delay: number; intensity: number }> = [];
  private readonly embers: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ringPlane = new THREE.Quaternion();
  private startedAt = -1;
  private warmFrames = 0;
  private warmCamera: THREE.Camera | null = null;
  private lastAnimated = -1;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.group.name = "MjolnirImpactFlash";
    this.group.visible = false;

    // The flash: blue-white, gone in half a second.
    this.glowTexture = makeGlowTexture();
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture, color: 0xcfe3ff, ...additive }));
    this.flash.renderOrder = 62;
    this.group.add(this.flash);

    // The fireball, then its smaller bursts around it.
    const plane = new THREE.PlaneGeometry(1, 1);
    const ballMaterial = new THREE.ShaderMaterial({
      vertexShader: commonVertex,
      fragmentShader: fireballFragment,
      ...additive,
      uniforms: {
        uNoise: { value: this.noise },
        uAge: { value: 0 },
        uLife: { value: FIREBALL_LIFE_S },
        uSeed: { value: 0 },
        uIntensity: { value: 1 },
      },
    });
    for (let i = 0; i <= BURSTS; i++) {
      const main = i === 0;
      const material = main ? ballMaterial : ballMaterial.clone();
      material.uniforms.uNoise.value = this.noise;
      const mesh = new THREE.Mesh(plane, material);
      mesh.name = main ? "MjolnirImpactFireball" : "MjolnirImpactBurst";
      mesh.frustumCulled = false;
      mesh.renderOrder = 60;
      this.balls.push({
        mesh,
        delay: main ? 0 : 0.3 + (i - 1) * 0.42,
        start: main ? FIREBALL_START : 60,
        end: main ? FIREBALL_END : BURST_SIZE_MIN,
        life: main ? FIREBALL_LIFE_S : BURST_LIFE_S,
        offset: new THREE.Vector3(),
      });
      this.group.add(mesh);
    }

    // The shockwave and the fainter one after it.
    const inner = 0.7;
    const ringGeometry = new THREE.RingGeometry(inner, 1, 192, 1);
    const ringMaterial = new THREE.ShaderMaterial({
      vertexShader: ringVertex,
      fragmentShader: ringFragment,
      ...additive,
      side: THREE.DoubleSide,
      uniforms: {
        uNoise: { value: this.noise },
        uT: { value: 0 },
        uSeed: { value: 0 },
        uIntensity: { value: 1 },
        uInner: { value: inner },
      },
    });
    for (const [delay, intensity] of [
      [0, 1.15],
      [RING2_DELAY_S, 0.5],
    ] as const) {
      const material = delay === 0 ? ringMaterial : ringMaterial.clone();
      material.uniforms.uNoise.value = this.noise;
      const mesh = new THREE.Mesh(ringGeometry, material);
      mesh.name = "MjolnirImpactShockwave";
      mesh.frustumCulled = false;
      mesh.renderOrder = 61;
      this.rings.push({ mesh, delay, intensity });
      this.group.add(mesh);
    }

    // Embers: directions and speeds fixed once; the shader flies them.
    const positions = new Float32Array(EMBERS * 3);
    const dirs = new Float32Array(EMBERS * 3);
    const speeds = new Float32Array(EMBERS);
    const seeds = new Float32Array(EMBERS);
    const dir = new THREE.Vector3();
    for (let i = 0; i < EMBERS; i++) {
      dir.randomDirection();
      dir.y *= 0.6; // flung out more than up
      dir.normalize();
      dirs.set([dir.x, dir.y, dir.z], i * 3);
      speeds[i] = EMBER_SPEED_MIN + Math.random() ** 1.7 * (EMBER_SPEED_MAX - EMBER_SPEED_MIN);
      seeds[i] = Math.random();
    }
    const emberGeometry = new THREE.BufferGeometry();
    emberGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    emberGeometry.setAttribute("aDir", new THREE.BufferAttribute(dirs, 3));
    emberGeometry.setAttribute("aSpeed", new THREE.BufferAttribute(speeds, 1));
    emberGeometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    this.embers = new THREE.Points(
      emberGeometry,
      new THREE.ShaderMaterial({
        vertexShader: emberVertex,
        fragmentShader: emberFragment,
        ...additive,
        uniforms: {
          uAge: { value: 0 },
          uDrag: { value: EMBER_DRAG },
          uLife: { value: EMBER_LIFE_S },
          uScale: { value: 5200 },
          uIntensity: { value: 1.3 },
        },
      }),
    );
    this.embers.name = "MjolnirImpactEmbers";
    this.embers.frustumCulled = false;
    this.embers.renderOrder = 59;
    this.group.add(this.embers);

    // Each part advances (and the cards face the camera) right before it's drawn.
    const hook = (object: THREE.Object3D, faceCamera: boolean) => {
      object.onBeforeRender = (renderer, _scene, camera) => {
        this.animate(renderer, camera);
        if (faceCamera) {
          object.quaternion.copy(camera.quaternion);
          object.updateMatrixWorld();
        }
      };
    };
    this.balls.forEach((ball) => hook(ball.mesh, true));
    this.rings.forEach((ring) => hook(ring.mesh, false));
    hook(this.embers, false);
    hook(this.flash, false);

    scene.add(this.group);
  }

  /**
   * Draw every part for real, tiny and invisible, in front of the camera for
   * a few frames (call while the loader covers the screen). The first strike
   * then finds its shaders built: no freeze at impact.
   */
  warmUp(_renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    if (this.startedAt >= 0) return;
    this.warmCamera = camera;
    this.warmFrames = 3;
    this.group.visible = true;
  }

  /** It goes off here. The camera sets the shockwave's plane (tipped toward it). */
  trigger(point: THREE.Vector3, camera?: THREE.Camera | null): void {
    this.warmFrames = 0;
    this.group.position.copy(point);
    this.group.scale.setScalar(1);
    const seed = Math.random() * 10;
    // The shockwave's plane: level, tipped toward the camera so it opens up.
    const up = this.tmp.set(0, 1, 0);
    if (camera) {
      const toCamera = this.tmp2.copy(camera.getWorldPosition(this.tmp2)).sub(point).normalize();
      up.lerp(toCamera, RING_TILT_TO_CAMERA).normalize();
    }
    this.ringPlane.setFromUnitVectors(new THREE.Vector3(0, 0, 1), up);
    this.rings.forEach((ring, i) => {
      ring.mesh.quaternion.copy(this.ringPlane);
      ring.mesh.material.uniforms.uSeed.value = seed + i * 3.1;
    });
    // The bursts go off at random spots around the fireball.
    this.balls.forEach((ball, i) => {
      ball.mesh.material.uniforms.uSeed.value = seed + i * 1.7;
      if (i > 0) {
        ball.offset.randomDirection().multiplyScalar(260 + Math.random() * 420);
        ball.offset.y *= 0.6;
        ball.end = BURST_SIZE_MIN + Math.random() * (BURST_SIZE_MAX - BURST_SIZE_MIN);
      }
    });
    this.embers.rotation.set(0, Math.random() * Math.PI * 2, 0);
    this.startedAt = performance.now();
    this.lastAnimated = -1;
    this.group.visible = true;
  }

  private animate(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    // Once per render, whichever part draws first (each part calls this).
    const frame = renderer.info.render.frame;
    if (frame === this.lastAnimated) return;
    this.lastAnimated = frame;
    const now = performance.now();

    if (this.warmFrames > 0) {
      this.warmFrames--;
      const cam = this.warmCamera ?? camera;
      cam.getWorldDirection(this.tmp);
      this.group.position.copy(cam.getWorldPosition(this.tmp2)).addScaledVector(this.tmp, 50);
      this.group.scale.setScalar(0.0005);
      this.setIntensity(0);
      this.group.updateMatrixWorld(true);
      if (this.warmFrames === 0) {
        this.group.visible = false;
        this.group.scale.setScalar(1);
        this.setIntensity(1);
      }
      return;
    }
    if (this.startedAt < 0) return;
    const age = (now - this.startedAt) / 1000;
    if (age >= DURATION_S) {
      this.startedAt = -1;
      this.group.visible = false;
      return;
    }

    // Flash: a blink of blue-white.
    const flash = Math.exp(-age * 7);
    this.flash.material.opacity = flash;
    this.flash.scale.setScalar(500 + 900 * (1 - Math.exp(-age * 10)));
    this.flash.visible = flash > 0.01;

    // Fireball and bursts: each swells slowly (ease-out), cooling as it goes.
    for (const ball of this.balls) {
      const own = age - ball.delay;
      // The main fireball keeps drawing (faded out) to the end, so the end is always reached.
      const on = own > 0 && (own < ball.life || ball === this.balls[0]);
      ball.mesh.visible = on;
      if (!on) continue;
      const grow = 1 - Math.pow(1 - Math.min(1, own / (ball === this.balls[0] ? FIREBALL_GROW_S : ball.life * 0.8)), 3);
      ball.mesh.scale.setScalar(ball.start + (ball.end - ball.start) * grow);
      ball.mesh.position.copy(ball.offset);
      const u = ball.mesh.material.uniforms;
      u.uAge.value = Math.min(own, ball.life);
      u.uLife.value = ball.life;
    }

    // Shockwaves: fast out, decelerating, fading.
    for (const ring of this.rings) {
      const t = (age - ring.delay) / RING_S;
      const on = t > 0 && t < 1;
      ring.mesh.visible = on;
      if (!on) continue;
      const radius = 40 + RING_RADIUS * (1 - Math.pow(1 - t, 2.2));
      ring.mesh.scale.setScalar(radius);
      ring.mesh.material.uniforms.uT.value = t;
      ring.mesh.material.uniforms.uIntensity.value = ring.intensity;
    }

    this.embers.material.uniforms.uAge.value = age;
    this.embers.visible = age < EMBER_LIFE_S;
    this.group.updateMatrixWorld(true);
  }

  private setIntensity(value: number) {
    this.flash.material.opacity = value;
    for (const ball of this.balls) ball.mesh.material.uniforms.uIntensity.value = value;
    for (const ring of this.rings) ring.mesh.material.uniforms.uIntensity.value = value * ring.intensity;
    this.embers.material.uniforms.uIntensity.value = value * 1.3;
    for (const ball of this.balls) ball.mesh.visible = true;
    for (const ring of this.rings) ring.mesh.visible = true;
    this.embers.visible = true;
    this.flash.visible = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.balls[0]?.mesh.geometry.dispose();
    this.rings[0]?.mesh.geometry.dispose();
    this.embers.geometry.dispose();
    this.balls.forEach((ball) => ball.mesh.material.dispose());
    this.rings.forEach((ring) => ring.mesh.material.dispose());
    this.embers.material.dispose();
    this.flash.material.dispose();
    this.glowTexture?.dispose();
    this.noise.dispose();
  }
}

function makeGlowTexture(): THREE.Texture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(200,225,255,0.8)");
  grad.addColorStop(0.5, "rgba(110,160,255,0.2)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
