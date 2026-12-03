/**
 * StarDestroyerCruiser: the Star Destroyer's patrol (HD-16).
 *
 * With the patrol on, the Destroyer roams the universe on its own: it visits
 * planets, moons and the other destinations, holding station a respectful
 * distance off each for a random while; now and then it comes to where the
 * Falcon is, stops at a distance and turns to watch it, then moves on.
 *
 * It moves like a very large ship: turns ease in and out (angular speed
 * builds up and winds down) and it banks into them; it creeps forward while
 * aligning, and crosses between destinations at light speed, dropping out
 * short of where it's going and closing the last stretch at sublight. Turned
 * on, it arrives out of light speed; turned off, it turns away, jumps and is
 * gone (parked out of the universe).
 *
 * Everything is time-based (per second), so it flies the same at any frame
 * rate. The scripted moments (the intro fly-over, the lightspeed escort) and
 * Skills take the ship over while they run; the patrol resumes from wherever
 * they leave it (resumeHere).
 *
 * Console (ResumeSpace3D.tsx): sendSD('name'), sdStatus(), sdAutonomyOn(),
 * sdAutonomyOff().
 */

import * as THREE from "three";
import {
  SD_ENGINE_LIGHT_BASE,
  SD_ENGINE_LIGHT_RANGE,
  SD_ENGINE_LIGHT_LIGHTSPEED,
  SD_CONE_FADE_IN_SECS,
  SD_CONE_FADE_OUT_SECS,
  SD_CONE_MAX_OPACITY,
} from "./cosmos/scaleConfig";

// ── Types ────────────────────────────────────────────────────────

/** A place the Destroyer can visit. */
export interface SDDestination {
  name: string;
  /** Live position (orbiting bodies move). */
  getWorldPosition: () => THREE.Vector3;
  /** What it is, for how far off to hold station. */
  kind?: "planet" | "moon" | "anchor";
  /** Its radius (world units), for how far off to hold station. */
  radius?: number;
  /** Whether it can be visited right now (an anchor that isn't built yet can't). */
  available?: () => boolean;
}

/** What the patrol needs from the universe around it. */
export interface SDPatrolHooks {
  /** The Falcon, to come and observe it now and then. */
  getFalcon?: () => THREE.Object3D | null;
  /** True while the Falcon is at light speed (it isn't visited then). */
  isFalconTraveling?: () => boolean;
  /** Put the ship away, out of the universe (after it leaves). */
  park?: () => void;
  /** Bring the ship to its true size (it's tiny while parked). */
  useTrueScale?: () => void;
}

type State =
  | "offline" // parked out of the universe, not patrolling
  | "approach" // sublight, closing on its hold point
  | "holding" // station-keeping, watching what it visits
  | "align" // turning toward the next destination before the jump
  | "jump" // light speed
  | "leaving"; // turned off: jumping out of the universe

// ── Tuning ───────────────────────────────────────────────────────

/** Turns: top angular speed and how fast it builds (radians/s, /s²). */
const TURN_MAX = 0.2; // ~11°/s
const TURN_ACCEL = 0.07;
/** Banking into turns, at most this much. */
const BANK_MAX = THREE.MathUtils.degToRad(8);
/** Sublight: top speed, acceleration, braking (units/s, /s²). */
const SUBLIGHT_MAX = 9;
const SUBLIGHT_ACCEL = 1.4;
const SUBLIGHT_BRAKE = 1.1;
/** Creeping forward while it aligns for a jump. */
const ALIGN_CREEP = 1.5;
/** Aligned within this to jump (radians). */
const JUMP_ALIGNED = THREE.MathUtils.degToRad(3);
/** Light speed (units/s) and how quickly it's reached and shed (1/s). */
const LIGHTSPEED = 4200;
const LIGHTSPEED_RAMP = 1.1;
/** Braking out of light speed: speed allowed per unit of distance left (1/s). */
const LIGHTSPEED_BRAKE = 2.2;
/** How long it stays at a destination (s). */
const HOLD_MIN = 20;
const HOLD_MAX = 60;
/** How long it watches the Falcon (s), and from how far (units). */
const OBSERVE_MIN = 18;
const OBSERVE_MAX = 40;
const OBSERVE_DISTANCE_MIN = 45;
const OBSERVE_DISTANCE_MAX = 70;
/** If the Falcon goes this far from where it was watched, the watching ends. */
const OBSERVE_LEFT_BEHIND = 450;
/** The chance a new leg goes to the Falcon. */
const FALCON_VISIT_CHANCE = 0.25;
/** Arriving from off-stage when turned on: this far out (units). */
const ENTRY_DISTANCE = 6000;
/** Leaving when turned off: jump this long (s), then park. */
const LEAVE_SECONDS = 3.5;
/** Parked ships sit far below the universe; above this, it's out in it. */
const IN_UNIVERSE_Y = -50_000;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

// ── Class ────────────────────────────────────────────────────────

export class StarDestroyerCruiser {
  private mesh: THREE.Group;
  private hooks: SDPatrolHooks = {};

  private state: State = "offline";
  private destinations: SDDestination[] = [];
  /** Where it is, or is going (null: the Falcon). */
  private current: SDDestination | null = null;
  private target: SDDestination | null = null;
  private visitingFalcon = false;

  /** Hold point offset from the target's centre (kept as the target moves). */
  private holdOffset = new THREE.Vector3();
  private holdTimer = 0;
  private holdDuration = 30;
  private observedFrom = new THREE.Vector3();
  private leaveTimer = 0;
  private leaveDirection = new THREE.Vector3();

  private speed = 0; // units/s along the ship's forward
  private turnRate = 0; // current angular speed (rad/s)
  private bank = 0;

  private headingQuat = new THREE.Quaternion();
  private forwardOffset: THREE.Quaternion;
  private localForward: THREE.Vector3;
  private bankSign: number;
  private driftOffset = new THREE.Vector3();

  // Hyperspace cone.
  private jumpCone: THREE.Mesh | null = null;
  private jumpConeMat: THREE.Material | null = null;
  /** The wake's flow: its streaks run faster as the jump comes. */
  private wakeTime = 0;
  private coneTimer = 0;
  private coneFading = false;
  private coneFadeTimer = 0;

  // Scratch.
  private _forward = new THREE.Vector3();
  private _to = new THREE.Vector3();
  private _point = new THREE.Vector3();
  private _targetQuat = new THREE.Quaternion();
  private _look = new THREE.Matrix4();
  private _bankQuat = new THREE.Quaternion();
  private _cross = new THREE.Vector3();

  constructor(mesh: THREE.Group) {
    this.mesh = mesh;
    this.forwardOffset =
      (mesh.userData.forwardOffset as THREE.Quaternion)?.clone() ??
      new THREE.Quaternion();
    this.localForward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      this.forwardOffset,
    );
    this.bankSign = this.localForward.z > 0 ? 1 : -1;
    this.headingQuat.copy(mesh.quaternion);
  }

  // ════════════════════════════════════════════════════════════════
  //  PUBLIC API
  // ════════════════════════════════════════════════════════════════

  public setHooks(hooks: SDPatrolHooks): void {
    this.hooks = hooks;
  }

  /** Attach the hyperspace cone mesh (created externally at scene scale). */
  public setJumpCone(cone: THREE.Mesh): void {
    this.jumpCone = cone;
    this.jumpConeMat = cone.material as THREE.Material;
    cone.visible = false;
  }

  /** Register the places it can visit. */
  public setDestinations(dests: SDDestination[]): void {
    this.destinations = dests;
  }

  /** Turn the patrol on: it arrives out of light speed (or carries on from where it is). */
  public start(): void {
    if (this.state !== "offline" && this.state !== "leaving") return;
    this.resumeHere();
  }

  /** Turn the patrol off: it turns away, jumps and is gone. */
  public stop(): void {
    if (this.state === "offline" || this.state === "leaving") return;
    if (!this.inUniverse()) {
      this.goOffline();
      return;
    }
    // Away from wherever it's facing, a little upward, and out.
    this.getForward(this.leaveDirection)
      .addScaledVector(WORLD_UP, 0.25)
      .normalize();
    this.state = "leaving";
    this.leaveTimer = 0;
    this.coneTimer = 0;
    this.coneFading = false;
  }

  /**
   * Carry on from wherever the ship is now: after a scripted moment or Skills
   * let it go, or when turned on. Parked, it arrives from off-stage instead.
   */
  public resumeHere(): void {
    if (!this.destinations.length) return;
    this.hooks.useTrueScale?.();
    this.headingQuat.copy(this.mesh.quaternion);
    this.turnRate = 0;
    this.bank = 0;
    if (!this.inUniverse()) {
      this.enterFromOffstage();
      return;
    }
    this.speed = Math.min(this.speed, SUBLIGHT_MAX);
    this.chooseNext();
  }

  /** Send it to a named destination now (console: sendSD). */
  public sendTo(name: string): boolean {
    const dest = this.destinations.find(
      (d) => d.name.toLowerCase() === name.toLowerCase(),
    );
    if (!dest) return false;
    if (this.state === "offline") this.resumeHere();
    this.setTarget(dest, false);
    this.state = "align";
    this.coneTimer = 0;
    return true;
  }

  /** Main frame update (dt in seconds). */
  public update(deltaTime: number): void {
    if (this.state === "offline") {
      if (this.jumpCone) this.jumpCone.visible = false;
      return;
    }
    const dt = Math.min(deltaTime, 0.1);
    this.mesh.position.sub(this.driftOffset);

    switch (this.state) {
      case "approach":
        this.updateApproach(dt);
        break;
      case "holding":
        this.updateHolding(dt);
        break;
      case "align":
        this.updateAlign(dt);
        break;
      case "jump":
        this.updateJump(dt);
        break;
      case "leaving":
        this.updateLeaving(dt);
        break;
    }
    if ((this.state as State) === "offline") return;

    this.composeOrientation();
    if (this.state === "holding") this.applyAmbientDrift();
    else this.driftOffset.set(0, 0, 0);
    this.updateEngineEffect();
    this.updateJumpCone(dt);
  }

  /** Console: sdAutonomyOn() / sdAutonomyOff(). */
  public setEnabled(enabled: boolean): void {
    if (enabled) this.start();
    else this.stop();
  }

  public isEnabled(): boolean {
    return this.state !== "offline" && this.state !== "leaving";
  }

  public getHeadingQuat(): THREE.Quaternion {
    return this.headingQuat;
  }

  public getCurrentSpeed(): number {
    return this.speed;
  }

  public getTruePosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.mesh.position).sub(this.driftOffset);
  }

  public getForwardDirection(out: THREE.Vector3): THREE.Vector3 {
    return this.getForward(out);
  }

  /** What it's doing, in a few words (for the navicomputer). */
  public describe(): string {
    const where = this.visitingFalcon
      ? "the Falcon"
      : (this.target?.name ?? "deep space");
    switch (this.state) {
      case "offline":
        return "Patrol off";
      case "leaving":
        return "Leaving the system";
      case "align":
        return `Turning toward ${where}`;
      case "jump":
        return `Light speed to ${where}`;
      case "approach":
        return this.visitingFalcon
          ? "Closing on the Falcon"
          : `Arriving at ${where}`;
      case "holding":
        return this.visitingFalcon
          ? "Observing the Falcon"
          : `Holding at ${where}`;
    }
  }

  public getStatus(): {
    hlState: string;
    localState: string;
    speed: number;
    currentDest: string | null;
    nextDest: string | null;
    localPatrols: string;
    destinations: string[];
  } {
    return {
      hlState: this.state,
      localState: this.describe(),
      speed: this.speed,
      currentDest: this.current?.name ?? null,
      nextDest: this.visitingFalcon
        ? "the Falcon"
        : (this.target?.name ?? null),
      localPatrols: `${Math.round(this.holdTimer)}/${Math.round(this.holdDuration)}s`,
      destinations: this.destinations.map((d) => d.name),
    };
  }

  // ════════════════════════════════════════════════════════════════
  //  STATES
  // ════════════════════════════════════════════════════════════════

  /** Sublight to the hold point, braking to a stop on it. */
  private updateApproach(dt: number): void {
    const hold = this.holdPoint(this._point);
    const distance = this.mesh.position.distanceTo(hold);
    this.turnToward(hold, dt);
    const aligned = this.alignment(hold);
    // Full speed only once pointed at it; stop on the point.
    const cap = Math.min(
      SUBLIGHT_MAX,
      Math.sqrt(2 * SUBLIGHT_BRAKE * Math.max(0, distance - 0.5)),
    );
    this.throttle(aligned > 0.95 ? cap : Math.min(cap, ALIGN_CREEP), dt);
    this.moveForward(dt);
    if (distance < 1.5 || (this.speed < 0.15 && distance < 6)) {
      this.state = "holding";
      this.holdTimer = 0;
      this.holdDuration = this.visitingFalcon
        ? THREE.MathUtils.randFloat(OBSERVE_MIN, OBSERVE_MAX)
        : THREE.MathUtils.randFloat(HOLD_MIN, HOLD_MAX);
      if (this.visitingFalcon) this.falconPosition(this.observedFrom);
      this.current = this.visitingFalcon ? null : this.target;
    }
  }

  /** Station-keeping, turned to watch what it's visiting; then on to the next. */
  private updateHolding(dt: number): void {
    // Keep to the point (it moves with what it's visiting).
    const hold = this.holdPoint(this._point);
    this.mesh.position.lerp(hold, 1 - Math.exp(-0.6 * dt));
    this.throttle(0, dt);
    // Face what it's watching.
    this.turnToward(this.focusPoint(this._to), dt);
    this.holdTimer += dt;
    if (this.visitingFalcon) {
      const falcon = this.falconPosition(this._to);
      const leftBehind =
        falcon.distanceTo(this.observedFrom) > OBSERVE_LEFT_BEHIND;
      if (leftBehind || this.hooks.isFalconTraveling?.()) {
        this.chooseNext();
        return;
      }
    }
    if (this.holdTimer >= this.holdDuration) this.chooseNext();
  }

  /** Turning toward the next destination, creeping forward; jump once aligned. */
  private updateAlign(dt: number): void {
    const hold = this.holdPoint(this._point);
    this.turnToward(hold, dt);
    this.throttle(ALIGN_CREEP, dt);
    this.moveForward(dt);
    this.coneTimer += dt;
    const distance = this.mesh.position.distanceTo(hold);
    // Close by: no need for light speed.
    if (distance < 400) {
      this.state = "approach";
      return;
    }
    if (this.angleTo(hold) < JUMP_ALIGNED && this.turnRate < 0.02) {
      this.state = "jump";
      this.coneFading = false;
    }
  }

  /** Light speed, straight at the hold point, dropping to sublight near it. */
  private updateJump(dt: number): void {
    const hold = this.holdPoint(this._point);
    const distance = this.mesh.position.distanceTo(hold);
    this.turnToward(hold, dt);
    // Allowed speed falls with the distance left, so it brakes smoothly.
    const wanted = Math.min(
      LIGHTSPEED,
      Math.max(SUBLIGHT_MAX, distance * LIGHTSPEED_BRAKE),
    );
    this.speed +=
      (wanted - this.speed) * (1 - Math.exp(-LIGHTSPEED_RAMP * 2 * dt));
    // Straight at the point (no overshoot at these speeds).
    this._to.copy(hold).sub(this.mesh.position);
    const step = Math.min(this.speed * dt, Math.max(0, distance - 0.5));
    if (distance > 1e-3)
      this.mesh.position.addScaledVector(this._to.normalize(), step);
    if (!this.coneFading && this.speed > LIGHTSPEED * 0.3) {
      this.coneFading = true;
      this.coneFadeTimer = 0;
    }
    if (this.speed <= SUBLIGHT_MAX * 1.5 || distance < 30) {
      this.speed = Math.min(this.speed, SUBLIGHT_MAX);
      this.state = "approach";
    }
  }

  /** Turned off: out at light speed, then parked. */
  private updateLeaving(dt: number): void {
    this._point
      .copy(this.mesh.position)
      .addScaledVector(this.leaveDirection, 50_000);
    this.turnToward(this._point, dt);
    this.leaveTimer += dt;
    this.coneTimer += dt;
    // A short turn, then away.
    if (this.leaveTimer < 1.2) {
      this.throttle(ALIGN_CREEP * 2, dt);
      this.moveForward(dt);
      return;
    }
    this.speed +=
      (LIGHTSPEED - this.speed) * (1 - Math.exp(-LIGHTSPEED_RAMP * dt));
    this.mesh.position.addScaledVector(
      this.getForward(this._forward),
      this.speed * dt,
    );
    if (!this.coneFading && this.speed > LIGHTSPEED * 0.3) {
      this.coneFading = true;
      this.coneFadeTimer = 0;
    }
    if (this.leaveTimer >= LEAVE_SECONDS) this.goOffline();
  }

  // ════════════════════════════════════════════════════════════════
  //  CHOOSING WHERE TO GO
  // ════════════════════════════════════════════════════════════════

  /** Pick the next leg: now and then the Falcon, otherwise a random place. */
  private chooseNext(): void {
    const falconFree =
      !!this.hooks.getFalcon?.() && !this.hooks.isFalconTraveling?.();
    if (
      falconFree &&
      !this.visitingFalcon &&
      Math.random() < FALCON_VISIT_CHANCE
    ) {
      this.setTarget(null, true);
    } else {
      const candidates = this.destinations.filter(
        (d) => d !== this.current && (d.available?.() ?? true),
      );
      if (!candidates.length) {
        this.state = "holding";
        this.holdTimer = 0;
        this.holdDuration = HOLD_MIN;
        return;
      }
      this.setTarget(
        candidates[Math.floor(Math.random() * candidates.length)],
        false,
      );
    }
    this.state = "align";
    this.coneTimer = 0;
    this.coneFading = false;
  }

  /**
   * Aim for a destination (or the Falcon). The hold point is set on the side
   * it's coming from, a little above, at a distance that suits what it is.
   */
  private setTarget(dest: SDDestination | null, falcon: boolean): void {
    this.target = dest;
    this.visitingFalcon = falcon;
    const centre = falcon
      ? this.falconPosition(this._to)
      : dest!.getWorldPosition();
    const from = this._point.copy(this.mesh.position).sub(centre);
    from.y = 0;
    if (from.lengthSq() < 1e-6) from.set(1, 0, 0);
    from.normalize();
    if (falcon) {
      // Off to one side of where it comes from, so it doesn't sit in the Falcon's path.
      from.applyAxisAngle(WORLD_UP, THREE.MathUtils.randFloatSpread(1.2));
      const d = THREE.MathUtils.randFloat(
        OBSERVE_DISTANCE_MIN,
        OBSERVE_DISTANCE_MAX,
      );
      this.holdOffset
        .copy(from)
        .multiplyScalar(d)
        .addScaledVector(WORLD_UP, d * 0.3);
    } else {
      const radius = dest!.radius ?? 30;
      const kind = dest!.kind ?? "planet";
      const d =
        kind === "moon"
          ? radius * 2.4 + THREE.MathUtils.randFloat(20, 50)
          : kind === "anchor"
            ? THREE.MathUtils.randFloat(140, 220)
            : radius * 2.2 + THREE.MathUtils.randFloat(60, 140);
      this.holdOffset
        .copy(from)
        .multiplyScalar(d)
        .addScaledVector(WORLD_UP, d * 0.25);
    }
  }

  /** Turned on while parked: drop out of light speed near a random destination. */
  private enterFromOffstage(): void {
    const candidates = this.destinations.filter((d) => d.available?.() ?? true);
    if (!candidates.length) return;
    const dest = candidates[Math.floor(Math.random() * candidates.length)];
    const centre = dest.getWorldPosition();
    // Come in from a random bearing, from far out, already pointed at it.
    const bearing = Math.random() * Math.PI * 2;
    const offstage = new THREE.Vector3(
      Math.cos(bearing),
      0.15,
      Math.sin(bearing),
    ).normalize();
    this.mesh.position.copy(centre).addScaledVector(offstage, ENTRY_DISTANCE);
    this.current = null;
    this.setTarget(dest, false);
    this.lookAtNow(this.holdPoint(this._point));
    this.speed = LIGHTSPEED;
    this.state = "jump";
    this.coneFading = true;
    this.coneFadeTimer = SD_CONE_FADE_OUT_SECS;
  }

  private goOffline(): void {
    this.state = "offline";
    this.speed = 0;
    this.turnRate = 0;
    this.bank = 0;
    this.target = null;
    this.current = null;
    this.visitingFalcon = false;
    this.driftOffset.set(0, 0, 0);
    if (this.jumpCone) this.jumpCone.visible = false;
    this.hooks.park?.();
  }

  // ════════════════════════════════════════════════════════════════
  //  HELPERS
  // ════════════════════════════════════════════════════════════════

  private inUniverse(): boolean {
    return this.mesh.position.y > IN_UNIVERSE_Y;
  }

  private falconPosition(out: THREE.Vector3): THREE.Vector3 {
    const falcon = this.hooks.getFalcon?.();
    return falcon ? falcon.getWorldPosition(out) : out.copy(this.mesh.position);
  }

  /** Where it's heading to hold station (follows what it visits). */
  private holdPoint(out: THREE.Vector3): THREE.Vector3 {
    const centre = this.visitingFalcon
      ? this.falconPosition(out)
      : this.target
        ? out.copy(this.target.getWorldPosition())
        : out.copy(this.mesh.position);
    return centre.add(this.holdOffset);
  }

  /** What it watches while holding. */
  private focusPoint(out: THREE.Vector3): THREE.Vector3 {
    if (this.visitingFalcon) return this.falconPosition(out);
    return this.target
      ? out.copy(this.target.getWorldPosition())
      : out.copy(this.mesh.position);
  }

  /** The heading that points the ship at a point. */
  private headingToward(
    point: THREE.Vector3,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    this._look.lookAt(this.mesh.position, point, WORLD_UP);
    return out.setFromRotationMatrix(this._look).multiply(this.forwardOffset);
  }

  private lookAtNow(point: THREE.Vector3): void {
    this.headingToward(point, this.headingQuat);
    this.turnRate = 0;
  }

  /** Turn toward a point like a very large ship: speed builds up, then winds down before it's there. */
  private turnToward(point: THREE.Vector3, dt: number): void {
    if (point.distanceToSquared(this.mesh.position) < 1e-4) return;
    this.headingToward(point, this._targetQuat);
    const angle = this.headingQuat.angleTo(this._targetQuat);
    // The fastest it can turn and still stop on the heading.
    const wanted = Math.min(TURN_MAX, Math.sqrt(2 * TURN_ACCEL * angle));
    this.turnRate += THREE.MathUtils.clamp(
      wanted - this.turnRate,
      -TURN_ACCEL * dt,
      TURN_ACCEL * dt,
    );
    if (angle > 1e-4) {
      const step = Math.min(this.turnRate * dt, angle);
      this.headingQuat.slerp(this._targetQuat, step / angle).normalize();
    }
    // Bank into the turn, by how hard it's turning and which way.
    this.getForward(this._forward);
    this._to.copy(point).sub(this.mesh.position).normalize();
    this._cross.crossVectors(this._forward, this._to);
    const side = Math.sign(this._cross.y) * this.bankSign;
    const bankTarget = side * BANK_MAX * (this.turnRate / TURN_MAX);
    this.bank += (bankTarget - this.bank) * (1 - Math.exp(-1.5 * dt));
  }

  private angleTo(point: THREE.Vector3): number {
    return Math.acos(THREE.MathUtils.clamp(this.alignment(point), -1, 1));
  }

  /** 1 when pointed straight at it. */
  private alignment(point: THREE.Vector3): number {
    this.getForward(this._forward);
    this._to.copy(point).sub(this.mesh.position).normalize();
    return this._forward.dot(this._to);
  }

  private throttle(target: number, dt: number): void {
    if (this.speed < target)
      this.speed = Math.min(target, this.speed + SUBLIGHT_ACCEL * dt);
    else this.speed = Math.max(target, this.speed - SUBLIGHT_BRAKE * 1.5 * dt);
  }

  private moveForward(dt: number): void {
    this.mesh.position.addScaledVector(
      this.getForward(this._forward),
      this.speed * dt,
    );
  }

  private getForward(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.localForward).applyQuaternion(this.headingQuat);
  }

  private composeOrientation(): void {
    this.mesh.quaternion.copy(this.headingQuat);
    if (Math.abs(this.bank) > 0.0005) {
      this._bankQuat.setFromAxisAngle(this.localForward, this.bank);
      this.mesh.quaternion.multiply(this._bankQuat);
    }
  }

  /** A very slow sway while it holds station. */
  private applyAmbientDrift(): void {
    const time = performance.now() / 1000;
    this.driftOffset.set(
      Math.sin(time * 0.09) * 0.25,
      Math.sin(time * 0.12) * 0.4,
      Math.cos(time * 0.07) * 0.15,
    );
    this.mesh.position.add(this.driftOffset);
  }

  private updateEngineEffect(): void {
    const engineLight = this.mesh.userData.engineLight as
      THREE.PointLight | undefined;
    if (!engineLight) return;
    const jumping = this.state === "jump" || this.state === "leaving";
    if (jumping) {
      const f = Math.min(this.speed / LIGHTSPEED, 1);
      engineLight.intensity = 1.0 + f * 8.0;
      engineLight.distance =
        SD_ENGINE_LIGHT_BASE + f * SD_ENGINE_LIGHT_LIGHTSPEED;
      // HD-18: the Destroyer's engines burn red, hotter (whiter) at light speed.
      engineLight.color.setRGB(0.9 + f * 0.1, 0.35 + f * 0.35, 0.25 + f * 0.3);
    } else {
      const f = Math.min(this.speed / SUBLIGHT_MAX, 1);
      engineLight.intensity = 0.5 + f * 3.5;
      engineLight.distance = SD_ENGINE_LIGHT_BASE + f * SD_ENGINE_LIGHT_RANGE;
      engineLight.color.setRGB(0.7 + f * 0.3, 0.2 + f * 0.2, 0.12 + f * 0.1);
    }
  }

  /** The hyperspace cone: fades in while it aligns, peaks at the jump, fades out. */
  /** The wake's strength (it's a shader: the uniform; else the material's opacity). */
  private setWakeOpacity(value: number): void {
    const material = this.jumpConeMat as THREE.ShaderMaterial | null;
    if (!material) return;
    if (material.uniforms?.uOpacity) material.uniforms.uOpacity.value = value;
    else material.opacity = value;
  }

  /**
   * The light-speed wake ahead of the ship: gathers while it aligns, peaks at
   * the jump, fades out. Its streaks flow toward the destination, faster as
   * the jump comes.
   */
  private updateJumpCone(dt: number): void {
    if (!this.jumpCone || !this.jumpConeMat) return;
    const aligning =
      this.state === "align" ||
      (this.state === "leaving" && this.leaveTimer < 1.2);
    const jumping = this.state === "jump" || this.state === "leaving";
    if (aligning) {
      this.setWakeOpacity(
        Math.min(this.coneTimer / SD_CONE_FADE_IN_SECS, 1) *
          SD_CONE_MAX_OPACITY,
      );
      this.jumpCone.visible = true;
    } else if (jumping && !this.coneFading) {
      this.setWakeOpacity(SD_CONE_MAX_OPACITY);
      this.jumpCone.visible = true;
    } else if (this.coneFading) {
      this.coneFadeTimer += dt;
      const left = 1 - Math.min(this.coneFadeTimer / SD_CONE_FADE_OUT_SECS, 1);
      this.setWakeOpacity(left * SD_CONE_MAX_OPACITY);
      this.jumpCone.visible = left > 0.01;
      if (left <= 0.01) this.coneFading = false;
    } else {
      this.jumpCone.visible = false;
      this.setWakeOpacity(0);
      return;
    }
    // The flow: slow while it gathers, rushing once it jumps.
    const rush =
      jumping && this.state !== "align"
        ? 1 + 3 * Math.min(this.speed / LIGHTSPEED, 1)
        : 1;
    this.wakeTime += dt * rush;
    const material = this.jumpConeMat as THREE.ShaderMaterial;
    if (material.uniforms?.uTime) material.uniforms.uTime.value = this.wakeTime;
    if (this.jumpCone.visible) {
      this.jumpCone.position.copy(this.mesh.position);
      const ahead =
        this.state === "leaving"
          ? this._point
              .copy(this.mesh.position)
              .addScaledVector(this.leaveDirection, 1000)
          : this.holdPoint(this._point);
      this.jumpCone.lookAt(ahead);
    }
  }
}
