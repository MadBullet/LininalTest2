import * as CANNON from 'cannon-es';

/** Static shelf/wall geometry. These bodies are immovable and never domino. */
export interface StaticBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface FallingShelfSnapshot {
  version: 1;
  position: [number, number, number];
  rotation: [number, number, number, number];
  velocity: [number, number, number];
  angularVelocity: [number, number, number];
  released: boolean;
  sleeping: boolean;
  stoppedSeconds: number;
  accumulator: number;
}

export interface ShelfContact {
  /** Unit normal pointing from the shelf towards the player. */
  normal: CANNON.Vec3;
  penetration: number;
  /** Velocity of the shelf at the contact point, useful for pushing the player. */
  velocity: CANNON.Vec3;
}

/**
 * Independent rigid-body simulation for one shelf. Other shelves are static
 * bodies, so an impact never starts a chain reaction. The game is responsible
 * for feeding nearby world collision boxes as chunks stream in and for syncing
 * state with the authority in a cooperative game.
 */
export class FallingShelfPhysics {
  private readonly world: CANNON.World;
  private readonly body: CANNON.Body;
  private readonly half: CANNON.Vec3;
  private staticBodies: CANNON.Body[] = [];
  private accumulator = 0;
  private released = false;
  private stoppedSeconds = 0;

  constructor(options: {
    center: { x: number; y: number; z: number };
    width: number;
    height: number;
    depth: number;
    mass?: number;
  }) {
    if (![options.width, options.height, options.depth].every(n => Number.isFinite(n) && n > 0)) {
      throw new Error('Shelf dimensions must be finite and positive');
    }
    this.half = new CANNON.Vec3(options.width / 2, options.height / 2, options.depth / 2);
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, -18, 0), allowSleep: true });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.defaultContactMaterial.friction = 0.6;
    this.world.defaultContactMaterial.restitution = 0;
    this.body = new CANNON.Body({
      mass: options.mass ?? 180,
      shape: new CANNON.Box(this.half),
      position: new CANNON.Vec3(options.center.x, options.center.y, options.center.z),
      linearDamping: 0.04,
      angularDamping: 0.08,
      allowSleep: true,
      sleepSpeedLimit: 0.12,
      sleepTimeLimit: 2,
    });
    this.world.addBody(this.body);
  }

  /** Replace only the static surroundings; this does not teleport the shelf. */
  public setStaticBoxes(boxes: readonly StaticBox[]): void {
    for (const body of this.staticBodies) this.world.removeBody(body);
    this.staticBodies = [];
    for (const box of boxes) {
      const values = [box.minX, box.maxX, box.minY, box.maxY, box.minZ, box.maxZ];
      if (!values.every(Number.isFinite) || box.minX >= box.maxX || box.minY >= box.maxY || box.minZ >= box.maxZ) continue;
      const half = new CANNON.Vec3((box.maxX - box.minX) / 2, (box.maxY - box.minY) / 2, (box.maxZ - box.minZ) / 2);
      const position = new CANNON.Vec3((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.minZ + box.maxZ) / 2);
      const body = new CANNON.Body({ mass: 0, shape: new CANNON.Box(half), position });
      this.world.addBody(body);
      this.staticBodies.push(body);
    }
  }

  /** Release the shelf with a physical impulse at its upper edge. */
  public release(directionX: number, directionZ: number, speed = 1.6): void {
    if (this.released) return;
    const length = Math.hypot(directionX, directionZ);
    if (!Number.isFinite(length) || length < 1e-6 || !Number.isFinite(speed)) {
      throw new Error('Invalid shelf impulse');
    }
    this.released = true;
    const impulse = new CANNON.Vec3(directionX / length * this.body.mass * speed, 0, directionZ / length * this.body.mass * speed);
    // applyImpulse's point is relative to the centre of mass in world axes.
    this.body.applyImpulse(impulse, new CANNON.Vec3(0, this.half.y * 0.9, 0));
    this.body.wakeUp();
  }

  /** Fixed-step integration; called while the world is active, never on a paused menu. */
  public step(dt: number): void {
    if (!this.released || !Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, 0.1);
    const fixed = 1 / 120;
    while (this.accumulator >= fixed) {
      this.world.step(fixed);
      this.accumulator -= fixed;
      if (this.body.sleepState === CANNON.Body.SLEEPING) this.stoppedSeconds += fixed;
      else this.stoppedSeconds = 0;
    }
  }

  public getPosition(): CANNON.Vec3 { return this.body.position.clone(); }
  public getQuaternion(): CANNON.Quaternion { return this.body.quaternion.clone(); }
  public getVelocity(): CANNON.Vec3 { return this.body.velocity.clone(); }
  public getAngularVelocity(): CANNON.Vec3 { return this.body.angularVelocity.clone(); }
  public getStoppedSeconds(): number { return this.stoppedSeconds; }

  /** Serializable rigid-body state, independent of the local renderer. */
  public snapshot(): FallingShelfSnapshot {
    const p = this.body.position, q = this.body.quaternion;
    const v = this.body.velocity, w = this.body.angularVelocity;
    return {
      version: 1,
      position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w],
      velocity: [v.x, v.y, v.z], angularVelocity: [w.x, w.y, w.z],
      released: this.released,
      sleeping: this.body.sleepState === CANNON.Body.SLEEPING,
      stoppedSeconds: this.stoppedSeconds, accumulator: this.accumulator,
    };
  }

  /** Restore one authority snapshot; reject malformed state without mutation. */
  public restore(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false;
    const s = value as Partial<FallingShelfSnapshot>;
    const vector = (v: unknown, length: number): v is number[] =>
      Array.isArray(v) && v.length === length && v.every(n => typeof n === 'number' && Number.isFinite(n));
    if (s.version !== 1 || !vector(s.position, 3) || !vector(s.rotation, 4) ||
        !vector(s.velocity, 3) || !vector(s.angularVelocity, 3) ||
        typeof s.released !== 'boolean' || typeof s.sleeping !== 'boolean' ||
        typeof s.stoppedSeconds !== 'number' || !Number.isFinite(s.stoppedSeconds) || s.stoppedSeconds < 0 ||
        typeof s.accumulator !== 'number' || !Number.isFinite(s.accumulator) || s.accumulator < 0 || s.accumulator >= 1 / 120 + 1e-9 ||
        (s.sleeping && !s.released)) return false;
    const qLength = Math.hypot(...s.rotation);
    if (qLength < 0.999 || qLength > 1.001) return false;
    this.body.position.set(...s.position);
    this.body.quaternion.set(...s.rotation);
    this.body.velocity.set(...s.velocity);
    this.body.angularVelocity.set(...s.angularVelocity);
    this.body.previousPosition.copy(this.body.position);
    this.body.interpolatedPosition.copy(this.body.position);
    this.body.previousQuaternion.copy(this.body.quaternion);
    this.body.interpolatedQuaternion.copy(this.body.quaternion);
    this.body.aabbNeedsUpdate = true;
    this.released = s.released;
    this.stoppedSeconds = s.stoppedSeconds;
    this.accumulator = s.accumulator;
    if (s.sleeping) this.body.sleep();
    else this.body.wakeUp();
    return true;
  }

  /**
   * Conservative, short AABB sections of the same oriented rigid box for the
   * existing kinematic player controller. Rebuild after a physics step: a
   * section follows the body throughout the fall rather than leaving a ghost
   * collider at its original position. Box-vs-box terrain contacts still use
   * the full oriented Cannon body, not these approximations.
   */
  public getCollisionSlices(maxLength = 0.4): StaticBox[] {
    const count = Math.max(1, Math.ceil(this.half.y * 2 / Math.max(0.1, maxLength)));
    const halfY = this.half.y / count;
    const xAxis = this.body.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
    const yAxis = this.body.quaternion.vmult(new CANNON.Vec3(0, 1, 0));
    const zAxis = this.body.quaternion.vmult(new CANNON.Vec3(0, 0, 1));
    const ex = Math.abs(xAxis.x) * this.half.x + Math.abs(yAxis.x) * halfY + Math.abs(zAxis.x) * this.half.z;
    const ey = Math.abs(xAxis.y) * this.half.x + Math.abs(yAxis.y) * halfY + Math.abs(zAxis.y) * this.half.z;
    const ez = Math.abs(xAxis.z) * this.half.x + Math.abs(yAxis.z) * halfY + Math.abs(zAxis.z) * this.half.z;
    const boxes: StaticBox[] = [];
    for (let i = 0; i < count; i++) {
      const localY = -this.half.y + halfY * (2 * i + 1);
      const x = this.body.position.x + yAxis.x * localY;
      const y = this.body.position.y + yAxis.y * localY;
      const z = this.body.position.z + yAxis.z * localY;
      boxes.push({ minX: x - ex, maxX: x + ex, minY: y - ey, maxY: y + ey, minZ: z - ez, maxZ: z + ez });
    }
    return boxes;
  }

  /**
   * Exact sphere-versus-oriented-box query. The player's capsule can be
   * approximated by multiple spheres without replacing the physics body by a
   * misleading axis-aligned box. Also works while the shelf is moving.
   */
  public contactSphere(point: { x: number; y: number; z: number }, radius: number): ShelfContact | null {
    if (!Number.isFinite(radius) || radius <= 0) return null;
    const worldPoint = new CANNON.Vec3(point.x, point.y, point.z);
    const local = this.body.pointToLocalFrame(worldPoint);
    const nearest = new CANNON.Vec3(
      Math.max(-this.half.x, Math.min(this.half.x, local.x)),
      Math.max(-this.half.y, Math.min(this.half.y, local.y)),
      Math.max(-this.half.z, Math.min(this.half.z, local.z)),
    );
    const delta = local.vsub(nearest);
    const distance = delta.length();
    if (distance >= radius) return null;

    let normal: CANNON.Vec3;
    let penetration: number;
    if (distance > 1e-8) {
      normal = delta.scale(1 / distance);
      penetration = radius - distance;
    } else {
      // Sphere centre inside the box: pick the nearest face and push outward.
      const dx = this.half.x - Math.abs(local.x);
      const dy = this.half.y - Math.abs(local.y);
      const dz = this.half.z - Math.abs(local.z);
      if (dx <= dy && dx <= dz) normal = new CANNON.Vec3(local.x < 0 ? -1 : 1, 0, 0);
      else if (dy <= dz) normal = new CANNON.Vec3(0, local.y < 0 ? -1 : 1, 0);
      else normal = new CANNON.Vec3(0, 0, local.z < 0 ? -1 : 1);
      penetration = radius + Math.min(dx, dy, dz);
    }
    const worldNormal = this.body.vectorToWorldFrame(normal);
    const contactWorld = this.body.pointToWorldFrame(nearest);
    const velocity = new CANNON.Vec3();
    this.body.getVelocityAtWorldPoint(contactWorld, velocity);
    return { normal: worldNormal, penetration, velocity };
  }
}
