import * as THREE from "three";

/**
 * HD-28: the Falcon's engines straining against the black hole. As they rev,
 * the blue glow takes on hints of orange and red (an additive heat glow over
 * each engine sprite), and at the hardest bursts lightning crackles across
 * the engine row. Placed each frame from the engine's own glow sprites, so it
 * follows the model whatever its size or heading. Nothing drawn at heat 0.
 */

const ARC_COUNT = 3;
const ARC_POINTS = 9;
/** Seconds an arc lasts, and how often it re-jags while alive. */
const ARC_LIFE = 0.16;
const ARC_REJAG = 0.04;

const makeHeatTexture = () => {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,140,50,1)");
  g.addColorStop(0.3, "rgba(240,80,20,0.8)");
  g.addColorStop(0.65, "rgba(200,25,10,0.35)");
  g.addColorStop(1, "rgba(160,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

interface Arc {
  line: THREE.Line;
  positions: Float32Array;
  life: number;
  rejag: number;
  from: number;
  to: number;
}

export class EngineStrain {
  readonly group = new THREE.Group();
  private readonly heatTexture = makeHeatTexture();
  private readonly heatMaterial: THREE.SpriteMaterial;
  private readonly heatSprites: THREE.Sprite[] = [];
  private readonly arcs: Arc[] = [];
  private readonly points: THREE.Vector3[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();

  constructor() {
    this.group.name = "falcon-engine-strain";
    this.group.visible = false;
    this.heatMaterial = new THREE.SpriteMaterial({
      map: this.heatTexture,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0,
    });
    for (let i = 0; i < ARC_COUNT; i++) {
      const positions = new Float32Array(ARC_POINTS * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      // Over 1 (not tone mapped), so the bloom gives the arcs a halo.
      const material = new THREE.LineBasicMaterial({
        color: new THREE.Color(i === 0 ? 2.2 : 2.4, i === 0 ? 2.2 : 1.3, i === 0 ? 2.6 : 0.6),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const line = new THREE.Line(geometry, material);
      line.frustumCulled = false;
      line.visible = false;
      this.group.add(line);
      this.arcs.push({ line, positions, life: 0, rejag: 0, from: 0, to: 0 });
    }
  }

  /**
   * @param engines the ship's engine glow sprites (their world positions)
   * @param heat 0..1, how hot the engines run
   * @param arcing 0..1, how likely lightning is right now
   * @param shipLength the ship's length in world units
   */
  update(engines: THREE.Object3D[] | undefined, heat: number, arcing: number, shipLength: number, dt: number) {
    if (!engines?.length || (heat <= 0.01 && !this.arcs.some((a) => a.life > 0))) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    while (this.points.length < engines.length) this.points.push(new THREE.Vector3());
    engines.forEach((sprite, i) => sprite.getWorldPosition(this.points[i]));

    // Heat: one glow per engine sprite.
    while (this.heatSprites.length < engines.length) {
      const sprite = new THREE.Sprite(this.heatMaterial);
      sprite.renderOrder = 11;
      this.heatSprites.push(sprite);
      this.group.add(sprite);
    }
    const flicker = 0.85 + 0.15 * Math.random();
    this.heatMaterial.opacity = Math.min(1, heat * 0.95) * flicker;
    this.heatSprites.forEach((sprite, i) => {
      sprite.visible = i < engines.length;
      if (!sprite.visible) return;
      sprite.position.copy(this.points[i]);
      sprite.scale.setScalar(shipLength * (0.1 + 0.14 * heat) * flicker);
    });

    // Lightning: short jagged arcs between engine points.
    const count = engines.length;
    for (const arc of this.arcs) {
      if (arc.life <= 0 && count > 1 && Math.random() < arcing * dt * 9) {
        arc.from = Math.floor(Math.random() * count);
        arc.to = (arc.from + 1 + Math.floor(Math.random() * (count - 1))) % count;
        arc.life = ARC_LIFE * (0.6 + Math.random() * 0.8);
        arc.rejag = 0;
      }
      if (arc.life <= 0) {
        arc.line.visible = false;
        continue;
      }
      arc.life -= dt;
      arc.rejag -= dt;
      arc.line.visible = arc.life > 0;
      if (!arc.line.visible) continue;
      if (arc.rejag <= 0) {
        arc.rejag = ARC_REJAG;
        const a = this.points[arc.from];
        const b = this.points[arc.to];
        const jag = shipLength * 0.05;
        for (let p = 0; p < ARC_POINTS; p++) {
          const t = p / (ARC_POINTS - 1);
          this.tmp.copy(a).lerp(b, t);
          // Bowed out a little, jagged in between, pinned at the ends.
          const pinned = Math.sin(Math.PI * t);
          this.offset.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(jag * 2 * pinned);
          this.tmp.add(this.offset);
          arc.positions[p * 3] = this.tmp.x;
          arc.positions[p * 3 + 1] = this.tmp.y;
          arc.positions[p * 3 + 2] = this.tmp.z;
        }
        (arc.line.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      }
      (arc.line.material as THREE.LineBasicMaterial).opacity = Math.min(1, arc.life / (ARC_LIFE * 0.4));
    }
  }

  dispose() {
    this.heatMaterial.dispose();
    this.heatTexture.dispose();
    for (const arc of this.arcs) {
      arc.line.geometry.dispose();
      (arc.line.material as THREE.Material).dispose();
    }
    this.group.removeFromParent();
  }
}
