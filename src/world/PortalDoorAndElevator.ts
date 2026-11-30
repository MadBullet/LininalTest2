import * as THREE from 'three';
import type { LibraryTextureSet } from '../graphics/ProceduralTextures';
import type { AABBCollider } from './ChunkBuilder';
import type {
  BiomeTransitionAnchor,
  ElevatorAnchor,
  PortalDoorAnchor,
} from './GigastructureLandmarks';
import {
  STAIRWELL_VARIANTS,
  type StairwellVariant,
  type WorldBiomeTheme,
} from './WorldThemes';
import {
  RemoteCharacterAvatar,
  type CharacterArchetypeId,
} from '../coop/CharacterModel';
import type { PlayerAnimState } from '../player/PlayerController';
import { WAKEUP_ROOM_CENTER_Z } from './SovietWakeupRoom';

const SELF_AVATAR_LAYER = 2;
const DOOR_W = 1.30;
const DOOR_H = 2.48;
const MAX_ACTIVE_PORTAL_DOORS = 10;
const MAX_ACTIVE_ELEVATORS = 4;

export interface PortalDoorInteractionHint {
  kind: 'portal_door' | 'elevator_call' | 'elevator_ride' | 'biome_transition' | null;
  text: string;
  targetId?: string;
}

export interface PortalSystemActionResult {
  teleportTo?: { pos: THREE.Vector3; yaw: number; pitch: number };
  enterWakeupRoom?: boolean;
  transitionToBiome?: { theme: WorldBiomeTheme; labelRu: string };
  elevatorShiftVariant?: StairwellVariant;
  elevatorRideShake: number;
  elevatorRiding: boolean;
  playSound?: 'door_open' | 'door_close' | 'elevator_bell' | 'elevator_hum' | 'portal_whoosh';
  bannerMessage?: string;
}

interface DoorVisualSlot {
  anchor: PortalDoorAnchor;
  root: THREE.Group;
  pivot: THREE.Group;
  portalMesh: THREE.Mesh;
  portalMat: THREE.ShaderMaterial;
  openTarget: boolean;
  openProgress: number;
  crossedCooldown: number;
}

interface ElevatorVisualSlot {
  anchor: ElevatorAnchor;
  root: THREE.Group;
  leftLeaf: THREE.Mesh;
  rightLeaf: THREE.Mesh;
  openTarget: boolean;
  openProgress: number;
  rideState: 'idle' | 'closing' | 'riding' | 'arrived';
  rideTimer: number;
  shiftedMidRide: boolean;
}

/**
 * Manages:
 * 1. Seamless Live RTT Portal Doors #37 (shows another stairwell wing, a recursive view of YOURSELF,
 *    the Soviet Wakeup Bedroom, or a neighboring biome right through the open doorframe!).
 * 2. Working Enterable Elevators in Stairwell #37 that close, ride with subtle cabin vibration,
 *    and seamlessly morph the stairwell into another of the 4 visual states behind closed doors!
 * 3. Hidden real-time cross-biome gateways (drainage tunnels, skylight shafts, dark archive arches).
 */
export class PortalDoorAndElevatorSystem {
  private readonly scene: THREE.Scene;
  private readonly rootGroup = new THREE.Group();
  private readonly doorMat: THREE.MeshStandardMaterial;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly liftDoorMat: THREE.MeshStandardMaterial;
  private readonly liftSteelMat: THREE.MeshStandardMaterial;
  private readonly liftCabinWoodMat: THREE.MeshStandardMaterial;
  private readonly liftIndicatorMat: THREE.MeshBasicMaterial;
  private readonly handleMat: THREE.MeshStandardMaterial;

  private readonly doorSlots = new Map<string, DoorVisualSlot>();
  private readonly elevatorSlots = new Map<string, ElevatorVisualSlot>();
  private readonly activeColliders: AABBCollider[] = [];

  // Shared 512x512 30Hz RTT for the nearest open portal door (zero GPU cost when doors are closed!)
  private portalRT: THREE.WebGLRenderTarget | null = null;
  private readonly portalCamera = new THREE.PerspectiveCamera(68, DOOR_W / DOOR_H, 0.12, 85);
  private lastPortalRenderMs = -1000;
  private transitionCooldown = 0;

  // Local Layer-2 self-avatar for recursive "see yourself through the doorway" portal!
  private selfAvatar: RemoteCharacterAvatar | null = null;
  private selfAvatarSkin: CharacterArchetypeId = 'archivist';

  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchFwd = new THREE.Vector3();

  constructor(scene: THREE.Scene, textures: LibraryTextureSet) {
    this.scene = scene;
    this.rootGroup.name = 'PortalDoorsAndElevators';
    this.scene.add(this.rootGroup);

    this.portalCamera.layers.enable(0);
    this.portalCamera.layers.enable(SELF_AVATAR_LAYER);

    this.doorMat = new THREE.MeshStandardMaterial({
      map: textures.door37Map ?? textures.woodMap,
      roughness: 0.80,
      metalness: 0.05,
      color: new THREE.Color('#c8beae'),
    });
    this.frameMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2c2824'),
      roughness: 0.84,
      metalness: 0.08,
    });
    this.liftDoorMat = new THREE.MeshStandardMaterial({
      map: textures.elevatorDoorMap ?? textures.sluiceConcreteMap ?? textures.concreteMap,
      color: new THREE.Color('#c8d2ce'),
      roughness: 0.56,
      metalness: 0.34,
    });
    this.liftSteelMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#343c3a'),
      roughness: 0.52,
      metalness: 0.58,
    });
    this.liftCabinWoodMat = new THREE.MeshStandardMaterial({
      map: textures.woodMap,
      color: new THREE.Color('#6a4c34'),
      roughness: 0.72,
      metalness: 0.05,
    });
    this.liftIndicatorMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#f0c268'),
    });
    this.handleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#9e9580'),
      roughness: 0.42,
      metalness: 0.72,
    });
  }

  private ensurePortalRT(): THREE.WebGLRenderTarget {
    if (!this.portalRT) {
      this.portalRT = new THREE.WebGLRenderTarget(512, 512, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
      });
    }
    return this.portalRT;
  }

  private ensureSelfAvatar(skinId: CharacterArchetypeId): RemoteCharacterAvatar | null {
    if (typeof document === 'undefined') return null;
    if (!this.selfAvatar) {
      try {
        this.selfAvatar = new RemoteCharacterAvatar('', skinId);
        this.selfAvatarSkin = skinId;
        this.selfAvatar.root.traverse((obj) => {
          obj.layers.set(SELF_AVATAR_LAYER);
          if (obj instanceof THREE.Sprite) obj.visible = false;
        });
        this.selfAvatar.root.visible = false;
        this.scene.add(this.selfAvatar.root);
      } catch {
        return null;
      }
    } else if (this.selfAvatarSkin !== skinId) {
      this.selfAvatarSkin = skinId;
      this.selfAvatar.updateProfile('', skinId);
      this.selfAvatar.root.traverse((obj) => {
        obj.layers.set(SELF_AVATAR_LAYER);
        if (obj instanceof THREE.Sprite) obj.visible = false;
      });
    }
    return this.selfAvatar;
  }

  private createDoorSlot(anchor: PortalDoorAnchor): DoorVisualSlot {
    const root = new THREE.Group();
    const rotY = Math.atan2(anchor.normalX, anchor.normalZ);
    root.position.set(anchor.x, anchor.y, anchor.z);
    root.rotation.y = rotY;

    // Door jamb frame
    const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(0.10, DOOR_H, 0.20), this.frameMat);
    leftJamb.position.set(-DOOR_W * 0.5 - 0.04, DOOR_H * 0.5, 0);
    const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(0.10, DOOR_H, 0.20), this.frameMat);
    rightJamb.position.set(DOOR_W * 0.5 + 0.04, DOOR_H * 0.5, 0);
    const topJamb = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 0.18, 0.10, 0.20), this.frameMat);
    topJamb.position.set(0, DOOR_H + 0.04, 0);
    root.add(leftJamb, rightJamb, topJamb);

    // Live RTT Portal surface sitting right inside the open doorway threshold!
    const tint =
      anchor.kind === 'wakeup_return'
        ? new THREE.Color('#d9b984')
        : anchor.kind === 'biome_transition'
          ? anchor.targetTheme === 'atrium'
            ? new THREE.Color('#e8dcc2')
            : anchor.targetTheme === 'sluice'
              ? new THREE.Color('#6f96b0')
              : new THREE.Color('#a48056')
          : new THREE.Color('#c2ccd4');

    const portalMat = new THREE.ShaderMaterial({
      transparent: false,
      side: THREE.DoubleSide,
      uniforms: {
        tPortal: { value: null },
        uHasRTT: { value: 0.0 },
        uTime: { value: 0.0 },
        uTint: { value: tint },
        uRecursive: { value: anchor.kind === 'recursion_self' ? 1.0 : 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tPortal;
        uniform float uHasRTT;
        uniform float uTime;
        uniform vec3 uTint;
        uniform float uRecursive;
        varying vec2 vUv;
        void main() {
          vec2 uv = vUv;
          if (uHasRTT > 0.5) {
            // Mirror X slightly only if needed; subtle living air micro-shimmer right on threshold
            float shimmer = sin(uv.y * 18.0 - uTime * 2.2) * 0.0022;
            vec3 col = texture2D(tPortal, clamp(uv + vec2(shimmer, 0.0), vec2(0.005), vec2(0.995))).rgb;
            // Subtle warm/cool atmospheric edge frame right inside the door jamb
            float edge = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x) * smoothstep(0.0, 0.06, uv.y) * smoothstep(1.0, 0.94, uv.y);
            col = mix(col * 0.65, col, edge);
            if (uRecursive > 0.5) {
              col *= vec3(0.96, 0.99, 1.03);
            }
            gl_FragColor = vec4(col, 1.0);
          } else {
            // Atmospheric foggy doorway glow for cross-biome transitions & distant open doors
            float grad = mix(0.28, 0.86, uv.y) * (0.85 + 0.15 * sin(uTime * 1.4 + uv.y * 4.0));
            float vig = smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x);
            gl_FragColor = vec4(uTint * grad * (0.35 + 0.65 * vig), 1.0);
          }
        }
      `,
    });
    const portalMesh = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.02, DOOR_H - 0.02), portalMat);
    portalMesh.position.set(0, DOOR_H * 0.5, -0.02);
    portalMesh.visible = false;
    root.add(portalMesh);

    // Swinging door leaf pivoted on left jamb (swings outward toward player so portal is unobstructed!)
    const pivot = new THREE.Group();
    pivot.position.set(-DOOR_W * 0.5, 0, 0.04);
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W - 0.04, DOOR_H - 0.04, 0.07), this.doorMat);
    leaf.position.set((DOOR_W - 0.04) * 0.5, (DOOR_H - 0.04) * 0.5, 0);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.08), this.handleMat);
    handle.position.set(DOOR_W - 0.18, 1.04, 0.055);
    pivot.add(leaf, handle);
    root.add(pivot);

    this.rootGroup.add(root);
    return {
      anchor,
      root,
      pivot,
      portalMesh,
      portalMat,
      openTarget: false,
      openProgress: 0,
      crossedCooldown: 0,
    };
  }

  private createElevatorSlot(anchor: ElevatorAnchor): ElevatorVisualSlot {
    const root = new THREE.Group();
    const rotY = Math.atan2(anchor.facingX, anchor.facingZ);
    root.position.set(anchor.x, anchor.y, anchor.z);
    root.rotation.y = rotY;

    // 1. Sealed steel elevator portal jamb frame aligned cleanly to the 1.64m concrete shaft opening (local Z = +1.18)
    const portalZ = 1.18;
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.56, 0.24), this.liftSteelMat);
    leftPost.position.set(-0.86, 1.28, portalZ);
    const rightPost = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.56, 0.24), this.liftSteelMat);
    rightPost.position.set(0.86, 1.28, portalZ);
    const topLintel = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.14, 0.24), this.liftSteelMat);
    topLintel.position.set(0, 2.54, portalZ);
    // Floor guide track sill (metallic groove where doors slide)
    const sillTrack = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.028, 0.18), this.liftSteelMat);
    sillTrack.position.set(0, 0.014, portalZ);
    // Vintage glowing floor-number indicator transom mounted above doorway
    const indicatorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.09), this.liftSteelMat);
    indicatorHousing.position.set(0, 2.68, portalZ + 0.08);
    const indicatorLens = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.075, 0.025), this.liftIndicatorMat);
    indicatorLens.position.set(0, 2.68, portalZ + 0.125);
    root.add(leftPost, rightPost, topLintel, sillTrack, indicatorHousing, indicatorLens);

    // 2. Properly proportioned sliding twin metal elevator doors (0.82m × 2.48m each => exact 1.64m doorway!)
    const leafGeo = new THREE.BoxGeometry(0.82, 2.48, 0.065);
    const leftLeaf = new THREE.Mesh(leafGeo, this.liftDoorMat);
    leftLeaf.position.set(-0.41, 1.24, portalZ - 0.02);
    const rightLeaf = new THREE.Mesh(leafGeo, this.liftDoorMat);
    rightLeaf.position.set(0.41, 1.24, portalZ - 0.02);
    // Mirror right leaf horizontally so the dark rubber bumper meets cleanly at the center seam!
    rightLeaf.scale.x = -1;
    root.add(leftLeaf, rightLeaf);

    // 3. Detailed Soviet elevator cabin interior (wooden veneer panels, rear steel handrail, side button panel, rubber mat)
    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(2.14, 2.46, 0.05), this.liftCabinWoodMat);
    backPanel.position.set(0, 1.24, -1.04);
    const leftCabinWall = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.46, 2.12), this.liftCabinWoodMat);
    leftCabinWall.position.set(-1.08, 1.24, 0.02);
    const rightCabinWall = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.46, 2.12), this.liftCabinWoodMat);
    rightCabinWall.position.set(1.08, 1.24, 0.02);
    const cabinCeiling = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.06, 2.16), this.liftSteelMat);
    cabinCeiling.position.set(0, 2.50, 0.02);
    const cabinPlafond = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.62), this.liftIndicatorMat);
    cabinPlafond.position.set(0, 2.45, -0.05);
    const rearRail = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.045, 0.045), this.handleMat);
    rearRail.position.set(0, 0.96, -0.94);
    const cabinButtons = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.24), this.liftSteelMat);
    cabinButtons.position.set(1.03, 1.26, 0.56);
    const cabinButtonGlow = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.05), this.liftIndicatorMat);
    cabinButtonGlow.position.set(1.005, 1.34, 0.56);
    root.add(backPanel, leftCabinWall, rightCabinWall, cabinCeiling, cabinPlafond, rearRail, cabinButtons, cabinButtonGlow);

    this.rootGroup.add(root);
    return {
      anchor,
      root,
      leftLeaf,
      rightLeaf,
      openTarget: false,
      openProgress: 0,
      rideState: 'idle',
      rideTimer: 0,
      shiftedMidRide: false,
    };
  }

  public resetForNewRealm(): void {
    for (const slot of this.doorSlots.values()) {
      this.rootGroup.remove(slot.root);
      slot.portalMat.dispose();
    }
    this.doorSlots.clear();
    for (const slot of this.elevatorSlots.values()) {
      this.rootGroup.remove(slot.root);
    }
    this.elevatorSlots.clear();
    this.activeColliders.length = 0;
  }

  public getDynamicColliders(): AABBCollider[] {
    return this.activeColliders;
  }

  public isElevatorRiding(): boolean {
    for (const slot of this.elevatorSlots.values()) {
      if (slot.rideState === 'closing' || slot.rideState === 'riding') return true;
    }
    return false;
  }

  /**
   * Synchronizes visual doors/elevators with currently streamed chunk anchors around the player.
   */
  public syncWithWorldAnchors(
    playerPos: THREE.Vector3,
    portalDoors: readonly PortalDoorAnchor[],
    elevators: readonly ElevatorAnchor[]
  ): void {
    // Select nearest MAX_ACTIVE_PORTAL_DOORS within 28m
    const wantedDoors = new Set<string>();
    const sortedDoors = portalDoors
      .map((a) => ({ a, d2: (a.x - playerPos.x) ** 2 + (a.y - playerPos.y) ** 2 + (a.z - playerPos.z) ** 2 }))
      .filter((it) => it.d2 < 28 * 28)
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, MAX_ACTIVE_PORTAL_DOORS);

    for (const { a } of sortedDoors) {
      wantedDoors.add(a.id);
      if (!this.doorSlots.has(a.id)) {
        this.doorSlots.set(a.id, this.createDoorSlot(a));
      }
    }
    for (const [id, slot] of Array.from(this.doorSlots.entries())) {
      if (!wantedDoors.has(id)) {
        this.rootGroup.remove(slot.root);
        slot.portalMat.dispose();
        this.doorSlots.delete(id);
      }
    }

    // Select nearest MAX_ACTIVE_ELEVATORS within 34m (always keep an actively riding elevator!)
    const wantedElevs = new Set<string>();
    const sortedElevs = elevators
      .map((a) => ({ a, d2: (a.x - playerPos.x) ** 2 + (a.y - playerPos.y) ** 2 + (a.z - playerPos.z) ** 2 }))
      .filter((it) => it.d2 < 34 * 34)
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, MAX_ACTIVE_ELEVATORS);

    for (const { a } of sortedElevs) {
      wantedElevs.add(a.id);
      if (!this.elevatorSlots.has(a.id)) {
        this.elevatorSlots.set(a.id, this.createElevatorSlot(a));
      }
    }
    for (const [id, slot] of Array.from(this.elevatorSlots.entries())) {
      if (!wantedElevs.has(id) && slot.rideState === 'idle') {
        this.rootGroup.remove(slot.root);
        this.elevatorSlots.delete(id);
      }
    }
  }

  /** Queries what portal door or elevator prompt the player can press [E] on right now. */
  public queryHint(playerPos: THREE.Vector3, camera: THREE.PerspectiveCamera): PortalDoorInteractionHint {
    camera.getWorldDirection(this.scratchFwd);
    const eye = camera.position;

    // 1. Check elevators first (inside cabin ride button OR exterior call button)
    for (const slot of this.elevatorSlots.values()) {
      const a = slot.anchor;
      const dx = playerPos.x - a.x;
      const dy = Math.abs(playerPos.y - a.y);
      const dz = playerPos.z - a.z;
      if (dy > 1.8) continue;

      const insideCabin = Math.abs(dx) < 1.08 && Math.abs(dz) < 1.08;
      if (insideCabin) {
        if (slot.rideState === 'idle' || slot.rideState === 'arrived') {
          return { kind: 'elevator_ride', text: '[E] Нажать кнопку этажа (поехать на лифте)', targetId: a.id };
        }
        return { kind: null, text: '' };
      }

      const frontX = a.x + a.facingX * 1.35;
      const frontZ = a.z + a.facingZ * 1.35;
      const distFront = Math.hypot(playerPos.x - frontX, playerPos.z - frontZ);
      if (distFront < 2.15 && slot.rideState === 'idle') {
        this.scratchVec.set(frontX - eye.x, a.y + 1.25 - eye.y, frontZ - eye.z).normalize();
        if (this.scratchVec.dot(this.scratchFwd) > 0.35) {
          return {
            kind: 'elevator_call',
            text: slot.openTarget ? '[E] Закрыть лифт' : '[E] Вызвать лифт',
            targetId: a.id,
          };
        }
      }
    }

    // 2. Check interactive Portal Doors #37
    let bestDoor: DoorVisualSlot | null = null;
    let bestDist = 2.35;
    for (const slot of this.doorSlots.values()) {
      const a = slot.anchor;
      if (Math.abs(playerPos.y - a.y) > 1.6) continue;
      const d = Math.hypot(playerPos.x - a.x, playerPos.z - a.z);
      if (d < bestDist) {
        this.scratchVec.set(a.x - eye.x, a.y + 1.2 - eye.y, a.z - eye.z).normalize();
        if (this.scratchVec.dot(this.scratchFwd) > 0.35) {
          bestDist = d;
          bestDoor = slot;
        }
      }
    }
    if (bestDoor) {
      return {
        kind: 'portal_door',
        text: bestDoor.openTarget
          ? '[E] Закрыть дверь №37'
          : `[E] Открыть ${bestDoor.anchor.labelRu ?? 'дверь №37'}`,
        targetId: bestDoor.anchor.id,
      };
    }

    return { kind: null, text: '' };
  }

  /** Handles [E] press on a Portal Door #37 or Working Elevator! */
  public interact(
    playerPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera
  ): { handled: boolean; sound?: 'door_open' | 'door_close' | 'elevator_bell' } {
    const hint = this.queryHint(playerPos, camera);
    if (!hint.kind || !hint.targetId) return { handled: false };

    if (hint.kind === 'portal_door') {
      const slot = this.doorSlots.get(hint.targetId);
      if (slot) {
        slot.openTarget = !slot.openTarget;
        return { handled: true, sound: slot.openTarget ? 'door_open' : 'door_close' };
      }
    } else if (hint.kind === 'elevator_call') {
      const slot = this.elevatorSlots.get(hint.targetId);
      if (slot) {
        slot.openTarget = !slot.openTarget;
        return { handled: true, sound: 'elevator_bell' };
      }
    } else if (hint.kind === 'elevator_ride') {
      const slot = this.elevatorSlots.get(hint.targetId);
      if (slot && (slot.rideState === 'idle' || slot.rideState === 'arrived')) {
        slot.openTarget = false;
        slot.rideState = 'closing';
        slot.rideTimer = 0;
        slot.shiftedMidRide = false;
        return { handled: true, sound: 'elevator_bell' };
      }
    }
    return { handled: false };
  }

  /**
   * Updates door hinges, live 512x512 RTT doorway portals, player threshold crossing,
   * working elevator ride sequence, and hidden cross-biome transitions!
   */
  public update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    camera: THREE.PerspectiveCamera,
    currentStairwellVariant: StairwellVariant,
    biomeTransitions: readonly BiomeTransitionAnchor[],
    renderer?: THREE.WebGLRenderer,
    selfSync?: {
      skinId: CharacterArchetypeId;
      animState: PlayerAnimState;
      flashlightOn: boolean;
      pitch: number;
      vx?: number;
      vy?: number;
      vz?: number;
    },
    wakeupRoomGroup?: THREE.Group
  ): PortalSystemActionResult {
    const clampedDt = Math.min(0.05, Math.max(0, dt));
    if (this.transitionCooldown > 0) {
      this.transitionCooldown = Math.max(0, this.transitionCooldown - clampedDt);
    }

    const res: PortalSystemActionResult = {
      elevatorRideShake: 0,
      elevatorRiding: false,
    };

    // Rebuild dynamic colliders for closed elevator doors (portal doors sit flush on walls)
    this.activeColliders.length = 0;

    // 1. Update Portal Doors #37 + detect nearest open door for live RTT rendering + threshold crossing!
    let nearestOpenDoor: DoorVisualSlot | null = null;
    let nearestOpenDist = 14.0;

    for (const slot of this.doorSlots.values()) {
      if (slot.crossedCooldown > 0) slot.crossedCooldown = Math.max(0, slot.crossedCooldown - clampedDt);
      const speed = slot.openTarget ? 2.1 : 2.5;
      if (slot.openTarget) {
        slot.openProgress = Math.min(1.0, slot.openProgress + clampedDt * speed);
      } else {
        slot.openProgress = Math.max(0.0, slot.openProgress - clampedDt * speed);
      }
      const ease = slot.openProgress * slot.openProgress * (3 - 2 * slot.openProgress);
      // Swing outward toward the corridor so player walks freely into the open doorway portal!
      slot.pivot.rotation.y = ease * 1.72;
      slot.portalMesh.visible = slot.openProgress > 0.04;
      slot.portalMat.uniforms.uTime.value = time;

      const a = slot.anchor;
      const dist = Math.hypot(playerPos.x - a.x, playerPos.z - a.z);
      const dy = Math.abs(playerPos.y - a.y);

      if (slot.openProgress > 0.12 && dy < 2.4 && dist < nearestOpenDist) {
        nearestOpenDist = dist;
        nearestOpenDoor = slot;
      }

      // Auto-close door if player walks far away
      if (slot.openTarget && dist > 11.5) {
        slot.openTarget = false;
      }

      // SEAMLESS THRESHOLD CROSSING: stepping directly into an open portal doorframe!
      if (slot.openProgress > 0.65 && slot.crossedCooldown <= 0 && this.transitionCooldown <= 0 && dy < 1.4 && dist < 0.78) {
        // Ensure player stepped toward/into the doorway plane
        const signed = (playerPos.x - a.x) * a.normalX + (playerPos.z - a.z) * a.normalZ;
        if (signed < 0.42) {
          slot.crossedCooldown = 1.6;
          this.transitionCooldown = 1.2;
          slot.openTarget = false;

          if (a.kind === 'wakeup_return') {
            res.enterWakeupRoom = true;
            res.playSound = 'portal_whoosh';
            res.bannerMessage = 'Вы переступили знакомый порог...';
          } else if (a.kind === 'biome_transition' && a.targetTheme) {
            res.transitionToBiome = {
              theme: a.targetTheme,
              labelRu: a.labelRu ?? 'Переход между слоями',
            };
            res.playSound = 'portal_whoosh';
          } else if (a.kind === 'recursion_self') {
            // Spatial loop: emerge seamlessly behind yourself facing back toward the doorway you just entered!
            const outX = a.x + a.normalX * 3.8;
            const outZ = a.z + a.normalZ * 3.8;
            res.teleportTo = {
              pos: new THREE.Vector3(outX, a.y + 0.05, outZ),
              yaw: Math.atan2(-a.normalX, -a.normalZ),
              pitch: -0.04,
            };
            res.playSound = 'portal_whoosh';
          } else {
            // Seamless Stairwell Portal to another section of Stairwell #37!
            const destX = a.destX ?? a.x + 33.6;
            const destY = a.destY ?? a.y;
            const destZ = a.destZ ?? a.z - 33.6;
            const destYaw = a.destYaw ?? playerYaw;
            res.teleportTo = {
              pos: new THREE.Vector3(destX, destY + 0.06, destZ),
              yaw: destYaw,
              pitch: 0,
            };
            res.playSound = 'portal_whoosh';
          }
        }
      }
    }

    // 2. Render live 512x512 30Hz RTT view inside the nearest open Portal Door #37!
    if (renderer && nearestOpenDoor && nearestOpenDoor.anchor.kind !== 'biome_transition') {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : time * 1000;
      if (nowMs - this.lastPortalRenderMs >= 33) {
        this.lastPortalRenderMs = nowMs;
        const rt = this.ensurePortalRT();
        const a = nearestOpenDoor.anchor;
        let showAvatar = false;
        let tempShowWakeup = false;

        if (a.kind === 'recursion_self') {
          // Live external third-person portal seeing YOURSELF standing in this exact hallway!
          const avatar = this.ensureSelfAvatar(selfSync?.skinId ?? this.selfAvatarSkin);
          if (avatar) {
            showAvatar = true;
            avatar.root.visible = true;
            avatar.applyNetworkState(
              playerPos.x,
              playerPos.y,
              playerPos.z,
              selfSync?.vx ?? 0,
              selfSync?.vy ?? 0,
              selfSync?.vz ?? 0,
              playerYaw,
              selfSync?.pitch ?? 0,
              selfSync?.animState ?? 'idle',
              false,
              selfSync?.flashlightOn ?? false,
              false,
              true
            );
            avatar.root.scale.setScalar(1.0);
            avatar.update(0.033);
          }
          // Camera observes player from slightly behind/beside along the corridor axis
          this.portalCamera.position.set(
            playerPos.x + a.normalX * 3.1 - a.normalZ * 0.7,
            playerPos.y + 1.38,
            playerPos.z + a.normalZ * 3.1 + a.normalX * 0.7
          );
          this.portalCamera.lookAt(playerPos.x, playerPos.y + 1.15, playerPos.z);
        } else if (a.kind === 'wakeup_return') {
          // Live RTT peek right into the warm Soviet Wakeup Bedroom!
          if (wakeupRoomGroup && !wakeupRoomGroup.visible) {
            wakeupRoomGroup.visible = true;
            tempShowWakeup = true;
          }
          this.portalCamera.position.set(0.0, 1.48, WAKEUP_ROOM_CENTER_Z - 1.9);
          this.portalCamera.lookAt(-0.4, 1.25, WAKEUP_ROOM_CENTER_Z + 0.8);
        } else {
          // Seamless portal into another distant section of Stairwell #37!
          const destX = a.destX ?? a.x + 33.6;
          const destY = a.destY ?? a.y;
          const destZ = a.destZ ?? a.z - 33.6;
          const lookYaw = (a.destYaw ?? 0) + (playerYaw - Math.atan2(-a.normalX, -a.normalZ)) * 0.35;
          this.portalCamera.position.set(destX, destY + 1.52, destZ);
          this.portalCamera.lookAt(
            destX - Math.sin(lookYaw) * 6.0,
            destY + 1.42,
            destZ - Math.cos(lookYaw) * 6.0
          );
        }

        this.portalCamera.updateMatrixWorld();
        const prevTarget = renderer.getRenderTarget();
        nearestOpenDoor.portalMesh.visible = false;
        renderer.setRenderTarget(rt);
        renderer.clear();
        renderer.render(this.scene, this.portalCamera);
        renderer.setRenderTarget(prevTarget);
        nearestOpenDoor.portalMesh.visible = true;
        nearestOpenDoor.portalMat.uniforms.tPortal.value = rt.texture;
        nearestOpenDoor.portalMat.uniforms.uHasRTT.value = 1.0;

        if (showAvatar && this.selfAvatar) this.selfAvatar.root.visible = false;
        if (tempShowWakeup && wakeupRoomGroup) wakeupRoomGroup.visible = false;
      }
    }

    // 3. Update Working Elevators (sliding twin doors + vibration ride + variant morph behind closed doors!)
    for (const slot of this.elevatorSlots.values()) {
      const a = slot.anchor;
      const speed = 1.65;
      if (slot.openTarget) {
        slot.openProgress = Math.min(1.0, slot.openProgress + clampedDt * speed);
      } else {
        slot.openProgress = Math.max(0.0, slot.openProgress - clampedDt * speed);
      }
      const slide = slot.openProgress * 0.78;
      slot.leftLeaf.position.x = -0.41 - slide;
      slot.rightLeaf.position.x = 0.41 + slide;

      // Dynamic door collider blocking shaft entry whenever elevator doors are shut
      if (slot.openProgress < 0.72) {
        const frontX = a.x + a.facingX * 1.18;
        const frontZ = a.z + a.facingZ * 1.18;
        const sx = Math.abs(a.facingX) > 0.5 ? 0.18 : 1.72;
        const sz = Math.abs(a.facingZ) > 0.5 ? 0.18 : 1.72;
        this.activeColliders.push({
          minX: frontX - sx * 0.5,
          maxX: frontX + sx * 0.5,
          minZ: frontZ - sz * 0.5,
          maxZ: frontZ + sz * 0.5,
          minY: a.y,
          topY: a.y + 2.52,
          surface: 'stone',
        });
      }

      if (slot.rideState === 'closing') {
        res.elevatorRiding = true;
        if (slot.openProgress <= 0.02) {
          slot.rideState = 'riding';
          slot.rideTimer = 0;
          res.playSound = 'elevator_hum';
        }
      } else if (slot.rideState === 'riding') {
        res.elevatorRiding = true;
        slot.rideTimer += clampedDt;
        // Subtle realistic elevator rumble / cabin oscillation
        res.elevatorRideShake = Math.sin(slot.rideTimer * 28.0) * 0.012 * Math.sin(Math.min(1, slot.rideTimer / 2.8) * Math.PI);

        // At midpoint (doors fully shut!): seamlessly morph Stairwell #37 into another of the 4 variants!
        if (!slot.shiftedMidRide && slot.rideTimer >= 1.45) {
          slot.shiftedMidRide = true;
          const others = STAIRWELL_VARIANTS.filter((v) => v !== currentStairwellVariant);
          const nextVariant = others[Math.floor(Math.random() * others.length)] ?? 'fresh_renovated';
          res.elevatorShiftVariant = nextVariant;
        }

        if (slot.rideTimer >= 2.85) {
          slot.rideState = 'arrived';
          slot.openTarget = true;
          res.playSound = 'elevator_bell';
        }
      } else if (slot.rideState === 'arrived') {
        const inside = Math.abs(playerPos.x - a.x) < 1.15 && Math.abs(playerPos.z - a.z) < 1.15;
        if (!inside) {
          slot.rideState = 'idle';
        }
      }
    }

    // 4. Hidden Real-Time Cross-Biome Walk-Through Transitions (drain tunnels, skylight shafts, archive arches)
    if (this.transitionCooldown <= 0 && !res.transitionToBiome && !res.teleportTo && !res.enterWakeupRoom) {
      for (let i = 0; i < biomeTransitions.length; i++) {
        const bt = biomeTransitions[i];
        const dHoriz = Math.hypot(playerPos.x - bt.x, playerPos.z - bt.z);
        const dVert = Math.abs(playerPos.y + 0.9 - bt.y);
        if (dHoriz < bt.radius && dVert < 1.8) {
          this.transitionCooldown = 2.5;
          res.transitionToBiome = {
            theme: bt.targetTheme,
            labelRu: bt.labelRu,
          };
          res.playSound = 'portal_whoosh';
          break;
        }
      }
    }

    return res;
  }

  public dispose(): void {
    this.resetForNewRealm();
    this.doorMat.dispose();
    this.frameMat.dispose();
    this.liftDoorMat.dispose();
    this.liftSteelMat.dispose();
    this.liftCabinWoodMat.dispose();
    this.liftIndicatorMat.dispose();
    this.handleMat.dispose();
    if (this.selfAvatar) {
      this.scene.remove(this.selfAvatar.root);
      this.selfAvatar.dispose();
      this.selfAvatar = null;
    }
    this.portalRT?.dispose();
    this.portalRT = null;
    this.scene.remove(this.rootGroup);
  }
}
