import * as THREE from "three";

/**
 * HD-28: things falling into the black hole while the Falcon holds at the
 * Event Horizon: project screenshots and copies of the job moons, from many
 * directions. They move under the black hole's gravity (start slow, speed up,
 * spiral in), at their true sizes, so perspective alone decides how big they
 * look. Close to the edge they stretch toward it, redden and fade, which is
 * roughly what a distant watcher would see, and they are gone at the shadow.
 *
 * A few at a time (capped); nothing is spawned when not active, and anything
 * already falling finishes its fall.
 */

/** Gravity strength: a fall from the Falcon's distance takes ~13 s. */
const GM = 7e8;
const MAX_FALLING = 12;
/** Seconds between new arrivals (random in this range). */
const SPAWN_MIN_S = 1.6;
const SPAWN_MAX_S = 3.8;
/** Angular momentum bled off per second, so everything is captured, not orbiting. */
const SPIN_DRAG = 0.22;
const MAX_LIFE_S = 70;

interface Faller {
  /** Oriented with +Y toward the black hole; stretched along it near the edge. */
  stretch: THREE.Group;
  body: THREE.Object3D;
  materials: THREE.Material[];
  baseColors: THREE.Color[];
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  /** Fades in over its first moment, so nothing pops in. */
  fadeIn: number;
}

const RED = new THREE.Color(1, 0.32, 0.18);
const Y = new THREE.Vector3(0, 1, 0);

export class BlackHoleInfall {
  readonly group = new THREE.Group();
  private readonly center: THREE.Vector3;
  private readonly shadowRadius: number;
  private readonly fallers: Faller[] = [];
  private readonly loader = new THREE.TextureLoader();
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly planeGeometry = new THREE.PlaneGeometry(1, 1);
  private images: string[] = [];
  private moons: THREE.Mesh[] = [];
  private untilNext = 0.5;
  private loading = false;
  private readonly tmp = new THREE.Vector3();
  private readonly radial = new THREE.Vector3();
  private readonly tangential = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();

  constructor(center: THREE.Vector3, shadowRadius: number) {
    this.center = center.clone();
    this.shadowRadius = shadowRadius;
    this.group.name = "black-hole-infall";
    this.loader.setCrossOrigin("anonymous");
  }

  setSources(images: string[], moons: THREE.Mesh[]) {
    this.images = images.slice();
    this.moons = moons.slice();
  }

  /** Loads a handful of screenshots the first time it's needed. */
  private ensureTextures() {
    if (this.loading || this.images.length === 0) return;
    this.loading = true;
    const pick = this.images.slice().sort(() => Math.random() - 0.5).slice(0, 24);
    for (const url of pick) {
      this.loader.load(
        url,
        (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 4;
          this.textures.set(url, texture);
        },
        undefined,
        () => {
          /* a missing image just isn't thrown in */
        },
      );
    }
  }

  get count() {
    return this.fallers.length;
  }

  update(dt: number, active: boolean, camera: THREE.Camera | null) {
    const step = Math.min(dt, 0.1);
    if (active) this.ensureTextures();
    if (active && camera) {
      this.untilNext -= step;
      if (this.untilNext <= 0 && this.fallers.length < MAX_FALLING) {
        this.untilNext = SPAWN_MIN_S + Math.random() * (SPAWN_MAX_S - SPAWN_MIN_S);
        this.spawn(camera);
      }
    }
    for (let i = this.fallers.length - 1; i >= 0; i--) {
      const f = this.fallers[i];
      if (!this.advance(f, step)) {
        this.remove(i);
      }
    }
    this.group.visible = this.fallers.length > 0;
  }

  private spawn(camera: THREE.Camera) {
    const textures = Array.from(this.textures.values());
    const useMoon = this.moons.length > 0 && (textures.length === 0 || Math.random() < 0.3);
    if (!useMoon && textures.length === 0) return;

    // Where from: mostly around the watcher (big at first, shrinking as they
    // fall away), sometimes from far round the black hole (small already).
    const start = new THREE.Vector3();
    camera.getWorldDirection(this.forward);
    const near = Math.random() < 0.6;
    for (let tries = 0; tries < 12; tries++) {
      const dir = new THREE.Vector3().randomDirection();
      if (near) {
        // To the sides and a little ahead, never straight ahead or behind.
        const ahead = dir.dot(this.forward);
        if (ahead < -0.15 || ahead > 0.75) continue;
        start.copy(camera.position).addScaledVector(dir, 350 + Math.random() * 1100);
      } else {
        start.copy(this.center).addScaledVector(dir, 5200 + Math.random() * 3800);
        // Not from straight behind the watcher (it would fly through the view).
        this.tmp.copy(start).sub(camera.position).normalize();
        if (this.tmp.dot(this.forward) < -0.2) continue;
      }
      break;
    }

    const body = useMoon ? this.makeMoon() : this.makeScreenshot(textures[Math.floor(Math.random() * textures.length)]);
    if (!body) return;
    const stretch = new THREE.Group();
    stretch.position.copy(start);
    stretch.add(body.object);
    this.group.add(stretch);

    // Mostly falling, with some sideways drift so it spirals.
    this.radial.copy(this.center).sub(start);
    const r = this.radial.length();
    this.radial.divideScalar(r);
    this.tangential.randomDirection();
    this.tangential.addScaledVector(this.radial, -this.tangential.dot(this.radial)).normalize();
    const circular = Math.sqrt(GM / r);
    const velocity = this.tangential
      .clone()
      .multiplyScalar(circular * (near ? 0.15 + Math.random() * 0.2 : 0.3 + Math.random() * 0.3))
      .addScaledVector(this.radial, circular * 0.05);

    body.object.quaternion.random();
    this.fallers.push({
      stretch,
      body: body.object,
      materials: body.materials,
      baseColors: body.materials.map((m) => ((m as THREE.MeshBasicMaterial).color ?? new THREE.Color(1, 1, 1)).clone()),
      velocity,
      spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5),
      life: 0,
      fadeIn: 0,
    });
  }

  private makeScreenshot(texture: THREE.Texture) {
    const image = texture.image as { width?: number; height?: number } | undefined;
    const aspect = image?.width && image?.height ? image.width / image.height : 16 / 10;
    // Dimmed: the scene's bloom would otherwise blow a lit screenshot out to white.
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.42, 0.42, 0.42),
      map: texture,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.planeGeometry, material);
    const width = 180 + Math.random() * 240;
    mesh.scale.set(width, width / aspect, 1);
    return { object: mesh, materials: [material] as THREE.Material[] };
  }

  private makeMoon() {
    const source = this.moons[Math.floor(Math.random() * this.moons.length)];
    const sourceMaterials = Array.isArray(source.material) ? source.material : [source.material];
    const materials = sourceMaterials.map((m) => {
      const copy = m.clone();
      copy.transparent = true;
      copy.opacity = 0;
      return copy;
    });
    const mesh = new THREE.Mesh(source.geometry, Array.isArray(source.material) ? materials : materials[0]);
    source.getWorldScale(mesh.scale);
    return { object: mesh, materials };
  }

  /** One step of the fall; false when it's gone. */
  private advance(f: Faller, dt: number): boolean {
    f.life += dt;
    f.fadeIn = Math.min(1, f.fadeIn + dt / 1.2);
    // Gravity, in small steps (it gets strong near the edge).
    const sub = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / sub;
    let r = 0;
    for (let i = 0; i < sub; i++) {
      this.accel.copy(this.center).sub(f.stretch.position);
      r = this.accel.length();
      if (r < this.shadowRadius) break;
      this.accel.multiplyScalar(GM / (r * r * r));
      f.velocity.addScaledVector(this.accel, h);
      // Bleed off the sideways part so it spirals in rather than orbiting.
      this.radial.copy(this.center).sub(f.stretch.position).divideScalar(r);
      const along = f.velocity.dot(this.radial);
      this.tangential.copy(f.velocity).addScaledVector(this.radial, -along);
      f.velocity.addScaledVector(this.tangential, -SPIN_DRAG * h);
      f.stretch.position.addScaledVector(f.velocity, h);
    }
    r = f.stretch.position.distanceTo(this.center);
    if (r < this.shadowRadius * 1.02 || f.life > MAX_LIFE_S) return false;

    // Tumbling slowly.
    f.body.rotation.x += f.spin.x * dt;
    f.body.rotation.y += f.spin.y * dt;
    f.body.rotation.z += f.spin.z * dt;

    // Near the edge: stretched toward the hole, squeezed across, reddened, fading.
    const closeness = this.shadowRadius / r; // 0 far .. 1 at the shadow
    const stretch = 1 + 3.5 * closeness ** 4;
    const squeeze = 1 / Math.sqrt(stretch);
    this.tmp.copy(this.center).sub(f.stretch.position).normalize();
    f.stretch.quaternion.setFromUnitVectors(Y, this.tmp);
    f.stretch.scale.set(squeeze, stretch, squeeze);
    const fade = THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.05, this.shadowRadius * 2.2);
    const redden = 1 - THREE.MathUtils.smoothstep(r, this.shadowRadius * 1.3, this.shadowRadius * 3.5);
    f.materials.forEach((material, i) => {
      material.opacity = f.fadeIn * fade;
      const color = (material as THREE.MeshBasicMaterial).color;
      if (color) color.copy(f.baseColors[i]).lerp(RED, redden * 0.8).multiplyScalar(0.35 + 0.65 * fade);
    });
    return true;
  }

  private remove(index: number) {
    const f = this.fallers[index];
    f.stretch.removeFromParent();
    f.materials.forEach((m) => m.dispose());
    this.fallers.splice(index, 1);
  }

  dispose() {
    while (this.fallers.length) this.remove(this.fallers.length - 1);
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.planeGeometry.dispose();
    this.group.removeFromParent();
  }
}
