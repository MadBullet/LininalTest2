import * as THREE from 'three';
import { PlayerAnimState } from '../player/PlayerController';

export type CharacterArchetypeId = 'archivist' | 'sleeper' | 'surveyor' | 'scribe';

export interface CharacterArchetypeDef {
  id: CharacterArchetypeId;
  title: string;
  subtitle: string;
  coatColor: string;
  secondaryColor: string;
  accentColor: string;
  faceTone: string;
}

export const CHARACTER_ARCHETYPES: CharacterArchetypeDef[] = [
  {
    id: 'archivist',
    title: 'Хранитель Каталога',
    subtitle: 'Длинное угольное пальто, капюшон в полутени, латунный зажим фонаря',
    coatColor: '#1f1d1b',
    secondaryColor: '#2d2823',
    accentColor: '#9b7b48',
    faceTone: '#cbbba6',
  },
  {
    id: 'sleeper',
    title: 'Странник Сна',
    subtitle: 'Пепельно-льняной плащ-накидка, сумка с фолиантами через плечо',
    coatColor: '#3a3835',
    secondaryColor: '#524e47',
    accentColor: '#8d8373',
    faceTone: '#cfc4b4',
  },
  {
    id: 'surveyor',
    title: 'Геометр Разломов',
    subtitle: 'Походная штормовка исследователя шахт, ремни обвязки и окуляр',
    coatColor: '#252a26',
    secondaryColor: '#36332c',
    accentColor: '#a6844e',
    faceTone: '#c6b59f',
  },
  {
    id: 'scribe',
    title: 'Переписчик Пустоты',
    subtitle: 'Строгая графитовая ряса и матовая фарфоровая полумаска',
    coatColor: '#191a1e',
    secondaryColor: '#292b32',
    accentColor: '#b5b0a4',
    faceTone: '#dcd7ce',
  },
];

export function getArchetypeDef(id: string): CharacterArchetypeDef {
  return CHARACTER_ARCHETYPES.find((a) => a.id === id) ?? CHARACTER_ARCHETYPES[0];
}

/**
 * Simple, atmospheric, articulated 3D player character with procedural parkour & locomotion
 * animations, 3D volumetric flashlight beam, and floating nameplate + voice indicator.
 */
export class RemoteCharacterAvatar {
  public readonly root = new THREE.Group();
  private bodyTilt = new THREE.Group();
  private hips = new THREE.Group();
  private spine = new THREE.Group();
  private coatSkirt = new THREE.Group();
  private headPivot = new THREE.Group();

  private shoulderL = new THREE.Group();
  private elbowL = new THREE.Group();
  private shoulderR = new THREE.Group();
  private elbowR = new THREE.Group();

  private hipL = new THREE.Group();
  private kneeL = new THREE.Group();
  private hipR = new THREE.Group();
  private kneeR = new THREE.Group();

  // Use a real spotlight rather than an opaque geometric cone.
  private flashPivot = new THREE.Group();
  private spotLight!: THREE.SpotLight;
  private spotTarget = new THREE.Object3D();
  private lensGlow!: THREE.Mesh;

  // Nameplate + speaking badge
  private nameSprite!: THREE.Sprite;
  private nameCanvas: HTMLCanvasElement;
  private nameCtx: CanvasRenderingContext2D;
  private nameTex: THREE.CanvasTexture;

  private currentModelId: CharacterArchetypeId;
  private currentName: string;
  private lastRenderedSpeaking = false;

  // Smooth network state interpolation
  private targetPos = new THREE.Vector3(0, 0, 2.35);
  private currentPos = new THREE.Vector3(0, 0, 2.35);
  private targetVel = new THREE.Vector3();
  private targetYaw = 0;
  private currentYaw = 0;
  private targetPitch = 0;
  private currentPitch = 0;
  private animState: PlayerAnimState = 'idle';
  private wallOnRight = false;
  private flashlightOn = true;
  private speaking = false;
  private voiceLevel = 0;

  // v1.2 Recursion anomaly dual-avatar visual (shrinking primary + looming side duplicate returning to 1.0x)
  private recursionScale = 1.0;
  private duplicateRoot: THREE.Group | null = null;

  private stridePhase = Math.random() * Math.PI * 2;
  private idlePhase = Math.random() * Math.PI * 2;
  private mantleProgress = 0;
  private springboardProgress = 0;
  private rollProgress = 0;
  private rigMeshes: THREE.Object3D[] = [];

  constructor(name: string, modelId: CharacterArchetypeId) {
    this.currentName = name;
    this.currentModelId = modelId;

    this.nameCanvas = document.createElement('canvas');
    this.nameCanvas.width = 384;
    this.nameCanvas.height = 80;
    this.nameCtx = this.nameCanvas.getContext('2d')!;
    this.nameTex = new THREE.CanvasTexture(this.nameCanvas);
    this.nameTex.colorSpace = THREE.SRGBColorSpace;

    this.setupSkeletonHierarchy();
    this.rebuildArchetypeMeshes(modelId);
    this.setupRemoteFlashlight();
    this.setupNameplate();
    this.redrawNameplate(false);
  }

  private setupSkeletonHierarchy(): void {
    this.root.add(this.bodyTilt);
    this.bodyTilt.add(this.hips);
    this.hips.position.set(0, 0.94, 0);

    this.hips.add(this.spine);
    this.spine.position.set(0, 0.04, 0);

    this.hips.add(this.coatSkirt);
    this.coatSkirt.position.set(0, -0.02, 0);

    this.spine.add(this.headPivot);
    this.headPivot.position.set(0, 0.50, 0);

    this.spine.add(this.shoulderL);
    this.shoulderL.position.set(-0.23, 0.43, 0);
    this.shoulderL.add(this.elbowL);
    this.elbowL.position.set(0, -0.28, 0);

    this.spine.add(this.shoulderR);
    this.shoulderR.position.set(0.23, 0.43, 0);
    this.shoulderR.add(this.elbowR);
    this.elbowR.position.set(0, -0.28, 0);

    this.hips.add(this.hipL);
    this.hipL.position.set(-0.11, -0.04, 0);
    this.hipL.add(this.kneeL);
    this.kneeL.position.set(0, -0.44, 0);

    this.hips.add(this.hipR);
    this.hipR.position.set(0.11, -0.04, 0);
    this.hipR.add(this.kneeR);
    this.kneeR.position.set(0, -0.44, 0);
  }

  private clearRigMeshes(): void {
    for (const obj of this.rigMeshes) {
      obj.parent?.remove(obj);
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    }
    this.rigMeshes = [];
  }

  private addMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    m.position.set(x, y, z);
    parent.add(m);
    this.rigMeshes.push(m);
    return m;
  }

  private rebuildArchetypeMeshes(modelId: CharacterArchetypeId): void {
    this.clearRigMeshes();
    const def = getArchetypeDef(modelId);

    const coatMat = new THREE.MeshStandardMaterial({
      color: def.coatColor,
      roughness: 0.90,
      metalness: 0.04,
    });
    const secMat = new THREE.MeshStandardMaterial({
      color: def.secondaryColor,
      roughness: 0.86,
      metalness: 0.06,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: def.accentColor,
      roughness: 0.48,
      metalness: 0.55,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: def.faceTone,
      roughness: 0.78,
      metalness: 0.02,
    });
    const darkBootMat = new THREE.MeshStandardMaterial({
      color: '#141312',
      roughness: 0.85,
      metalness: 0.08,
    });
    const shadowFaceMat = new THREE.MeshBasicMaterial({
      color: '#0c0b0a',
    });

    // Upper torso / coat chest
    this.addMesh(this.spine, new THREE.BoxGeometry(0.36, 0.48, 0.22), coatMat, 0, 0.24, 0);
    // High collar / scarf
    this.addMesh(this.spine, new THREE.CylinderGeometry(0.145, 0.175, 0.12, 10), secMat, 0, 0.47, 0);

    // Lower coat skirt / tunic hem (varies by archetype!)
    const skirtHeight = modelId === 'scribe' ? 0.56 : modelId === 'archivist' ? 0.46 : 0.30;
    const skirtFlare = modelId === 'scribe' ? 0.24 : 0.22;
    this.addMesh(
      this.coatSkirt,
      new THREE.CylinderGeometry(0.17, skirtFlare, skirtHeight, 10, 1, false),
      coatMat,
      0,
      -skirtHeight * 0.48,
      0
    );

    // Archetype-specific atmospheric details
    if (modelId === 'archivist') {
      // Hooded cowl shadowing face + antique brass lantern clasp
      this.addMesh(this.headPivot, new THREE.SphereGeometry(0.145, 12, 10), coatMat, 0, 0.13, 0.01);
      this.addMesh(this.headPivot, new THREE.SphereGeometry(0.115, 10, 10), shadowFaceMat, 0, 0.12, -0.045);
      this.addMesh(this.spine, new THREE.BoxGeometry(0.06, 0.08, 0.04), accentMat, -0.09, 0.34, -0.12);
    } else if (modelId === 'sleeper') {
      // Draped ash-linen mantle + cross-body folio satchel
      this.addMesh(this.spine, new THREE.CylinderGeometry(0.19, 0.27, 0.24, 10), secMat, 0, 0.38, 0);
      this.addMesh(this.headPivot, new THREE.SphereGeometry(0.125, 12, 10), skinMat, 0, 0.125, 0);
      this.addMesh(this.headPivot, new THREE.CylinderGeometry(0.135, 0.14, 0.09, 10), secMat, 0, 0.06, 0);
      // Satchel & strap
      const strap = this.addMesh(this.spine, new THREE.BoxGeometry(0.05, 0.50, 0.24), accentMat, 0, 0.24, 0);
      strap.rotation.z = 0.52;
      this.addMesh(this.hips, new THREE.BoxGeometry(0.11, 0.22, 0.18), secMat, 0.20, -0.06, 0.03);
    } else if (modelId === 'surveyor') {
      // Field cap + faint brass monocle + climbing harness straps
      this.addMesh(this.headPivot, new THREE.SphereGeometry(0.122, 12, 10), skinMat, 0, 0.12, 0);
      this.addMesh(this.headPivot, new THREE.CylinderGeometry(0.132, 0.132, 0.07, 12), coatMat, 0, 0.19, 0);
      this.addMesh(this.headPivot, new THREE.BoxGeometry(0.18, 0.02, 0.12), coatMat, 0, 0.16, -0.08);
      this.addMesh(this.headPivot, new THREE.CylinderGeometry(0.026, 0.026, 0.03, 10), accentMat, 0.045, 0.13, -0.12).rotation.x = Math.PI * 0.5;
      this.addMesh(this.spine, new THREE.BoxGeometry(0.38, 0.05, 0.24), accentMat, 0, 0.10, 0);
      this.addMesh(this.spine, new THREE.BoxGeometry(0.18, 0.28, 0.11), secMat, 0, 0.26, 0.15);
    } else {
      // Scribe: tall mitre-collar hood + pale porcelain half-mask
      this.addMesh(this.headPivot, new THREE.SphereGeometry(0.135, 12, 10), coatMat, 0, 0.13, 0.01);
      this.addMesh(this.headPivot, new THREE.BoxGeometry(0.13, 0.15, 0.05), accentMat, 0, 0.12, -0.11);
      this.addMesh(this.spine, new THREE.BoxGeometry(0.12, 0.42, 0.02), secMat, 0, 0.20, -0.12);
    }

    // Articulated arms (Upper arm + Forearm + Hand)
    this.addMesh(this.shoulderL, new THREE.BoxGeometry(0.105, 0.28, 0.105), coatMat, 0, -0.13, 0);
    this.addMesh(this.elbowL, new THREE.BoxGeometry(0.092, 0.25, 0.092), secMat, 0, -0.12, 0);
    this.addMesh(this.elbowL, new THREE.BoxGeometry(0.075, 0.08, 0.075), skinMat, 0, -0.26, 0);

    this.addMesh(this.shoulderR, new THREE.BoxGeometry(0.105, 0.28, 0.105), coatMat, 0, -0.13, 0);
    this.addMesh(this.elbowR, new THREE.BoxGeometry(0.092, 0.25, 0.092), secMat, 0, -0.12, 0);
    this.addMesh(this.elbowR, new THREE.BoxGeometry(0.075, 0.08, 0.075), skinMat, 0, -0.26, 0);

    // Handheld brass flashlight body on chest/hand mount
    this.addMesh(this.spine, new THREE.CylinderGeometry(0.028, 0.032, 0.14, 8), accentMat, 0.12, 0.34, -0.13).rotation.x = Math.PI * 0.5;

    // Articulated legs (Thigh + Shin + Boot)
    this.addMesh(this.hipL, new THREE.BoxGeometry(0.125, 0.44, 0.13), secMat, 0, -0.21, 0);
    this.addMesh(this.kneeL, new THREE.BoxGeometry(0.108, 0.40, 0.112), darkBootMat, 0, -0.20, 0);
    this.addMesh(this.kneeL, new THREE.BoxGeometry(0.115, 0.08, 0.20), darkBootMat, 0, -0.42, -0.04);

    this.addMesh(this.hipR, new THREE.BoxGeometry(0.125, 0.44, 0.13), secMat, 0, -0.21, 0);
    this.addMesh(this.kneeR, new THREE.BoxGeometry(0.108, 0.40, 0.112), darkBootMat, 0, -0.20, 0);
    this.addMesh(this.kneeR, new THREE.BoxGeometry(0.115, 0.08, 0.20), darkBootMat, 0, -0.42, -0.04);
  }

  private setupRemoteFlashlight(): void {
    this.flashPivot.position.set(0.12, 0.34, -0.16);
    this.spine.add(this.flashPivot);

    this.spotLight = new THREE.SpotLight('#efe0c4', 32, 38, 0.46, 0.62, 1.35);
    this.spotLight.position.set(0, 0, 0);
    this.spotLight.castShadow = true;
    this.spotLight.shadow.mapSize.set(256, 256);
    this.spotLight.shadow.camera.near = 0.18;
    this.spotLight.shadow.camera.far = 35;
    this.spotLight.shadow.bias = -0.0002;
    this.spotLight.shadow.normalBias = 0.025;
    this.spotTarget.position.set(0, 0, -18);
    this.flashPivot.add(this.spotLight);
    this.flashPivot.add(this.spotTarget);
    this.spotLight.target = this.spotTarget;

    const lensGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const lensMat = new THREE.MeshBasicMaterial({ color: '#fff3d6' });
    this.lensGlow = new THREE.Mesh(lensGeo, lensMat);
    this.flashPivot.add(this.lensGlow);
  }

  private setupNameplate(): void {
    const mat = new THREE.SpriteMaterial({
      map: this.nameTex,
      transparent: true,
      depthWrite: false,
      depthTest: false, // ники видны сквозь стены на любом расстоянии
    });
    this.nameSprite = new THREE.Sprite(mat);
    this.nameSprite.scale.set(1.45, 0.30, 1);
    this.nameSprite.position.set(0, 2.02, 0);
    this.root.add(this.nameSprite);
  }

  private redrawNameplate(isSpeaking: boolean): void {
    const ctx = this.nameCtx;
    const w = this.nameCanvas.width;
    const h = this.nameCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle dark translucent pill
    ctx.fillStyle = isSpeaking ? 'rgba(26, 22, 15, 0.82)' : 'rgba(12, 11, 10, 0.62)';
    ctx.strokeStyle = isSpeaking ? 'rgba(218, 182, 112, 0.88)' : 'rgba(165, 148, 120, 0.32)';
    ctx.lineWidth = 2;

    const padX = 24;
    const padY = 14;
    const rw = w - padX * 2;
    const rh = h - padY * 2;
    const r = 10;
    ctx.beginPath();
    ctx.moveTo(padX + r, padY);
    ctx.lineTo(padX + rw - r, padY);
    ctx.quadraticCurveTo(padX + rw, padY, padX + rw, padY + r);
    ctx.lineTo(padX + rw, padY + rh - r);
    ctx.quadraticCurveTo(padX + rw, padY + rh, padX + rw - r, padY + rh);
    ctx.lineTo(padX + r, padY + rh);
    ctx.quadraticCurveTo(padX, padY + rh, padX, padY + rh - r);
    ctx.lineTo(padX, padY + r);
    ctx.quadraticCurveTo(padX, padY, padX + r, padY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.font = '600 24px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isSpeaking ? '#f5dfb2' : '#d8ccb8';
    const label = isSpeaking ? `◉ ${this.currentName}` : this.currentName;
    ctx.fillText(label, w * 0.5, h * 0.5 + 1);

    this.nameTex.needsUpdate = true;
    this.lastRenderedSpeaking = isSpeaking;
  }

  public updateProfile(name: string, modelId: CharacterArchetypeId): void {
    let needRedraw = false;
    if (name !== this.currentName) {
      this.currentName = name;
      needRedraw = true;
    }
    if (modelId !== this.currentModelId) {
      this.currentModelId = modelId;
      this.rebuildArchetypeMeshes(modelId);
    }
    if (needRedraw) {
      this.redrawNameplate(this.speaking);
    }
  }

  public applyNetworkState(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    yaw: number,
    pitch: number,
    anim: PlayerAnimState,
    wallRight: boolean,
    flashlight: boolean,
    speaking: boolean,
    snapImmediately = false
  ): void {
    this.targetPos.set(x, y, z);
    this.targetVel.set(vx, vy, vz);
    this.targetYaw = yaw;
    this.targetPitch = pitch;
    if (anim === 'mantle' && this.animState !== 'mantle') {
      this.mantleProgress = 0;
    }
    if ((anim === 'springboard' || anim === 'springboard_forward') && this.animState !== anim) {
      this.springboardProgress = 0;
    }
    if (anim === 'roll' && this.animState !== 'roll') {
      this.rollProgress = 0;
    }
    this.animState = anim;
    this.wallOnRight = wallRight;
    this.flashlightOn = flashlight;
    this.speaking = speaking;

    if (snapImmediately || this.currentPos.distanceToSquared(this.targetPos) > 4) {
      // При малом расхождении (<2 м) моментный snap, чтобы избежать джиттера аватара
      this.currentPos.copy(this.targetPos);
      this.currentYaw = yaw;
      this.currentPitch = pitch;
    }
  }

  public setVoiceActivity(speaking: boolean, level = 0): void {
    this.speaking = speaking;
    this.voiceLevel = level;
  }

  /**
   * Synchronizes the v1.2 "Recursion" anomaly dual-avatar effect for remote peers:
   * primary body shrinks toward `scale` (1.0 -> 0.24) while a full-scale duplicate approaches
   * from the side returning smoothly to 1.0x as the cycle completes.
   */
  public setRecursionState(scale: number): void {
    const clamped = THREE.MathUtils.clamp(scale, 0.2, 1.0);
    this.recursionScale = clamped;
    this.bodyTilt.scale.setScalar(clamped);

    if (clamped < 0.985) {
      if (!this.duplicateRoot) {
        const clone = this.bodyTilt.clone(true);
        // Strip dynamic SpotLight from duplicate to avoid extra shadow/light cost
        const lightsToRemove: THREE.Object3D[] = [];
        clone.traverse((obj) => {
          if ((obj as THREE.Light).isLight) lightsToRemove.push(obj);
        });
        for (const l of lightsToRemove) l.parent?.remove(l);
        clone.name = 'RecursionDuplicateAvatar';
        this.duplicateRoot = clone;
        this.root.add(clone);
      }
      const progress = THREE.MathUtils.clamp((1.0 - clamped) / (1.0 - 0.24), 0, 1);
      const dupScale = THREE.MathUtils.lerp(0.62, 1.0, progress);
      const sideOffset = THREE.MathUtils.lerp(2.25, 0.12, progress);
      const sideX = Math.cos(this.currentYaw) * sideOffset;
      const sideZ = -Math.sin(this.currentYaw) * sideOffset;
      this.duplicateRoot.visible = true;
      this.duplicateRoot.position.set(sideX, 0, sideZ);
      this.duplicateRoot.rotation.set(0, this.currentYaw, 0);
      this.duplicateRoot.scale.setScalar(dupScale);
    } else if (this.duplicateRoot) {
      this.duplicateRoot.visible = false;
    }
  }

  public isRecursionDuplicateVisible(): boolean {
    return Boolean(this.duplicateRoot && this.duplicateRoot.visible);
  }

  public getHeadWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.currentPos.x, this.currentPos.y + 1.62, this.currentPos.z);
  }

  public update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);

    // Dead-reckoning только по горизонтали — по Y доверяем сети (иначе призрачный полёт при гравитации)
    this.targetPos.addScaledVector(new THREE.Vector3(this.targetVel.x, 0, this.targetVel.z), clampedDt * 0.5);
    // Более быстрая интерполяция позиции — меньше заметного лага между пакетами сети (20 Hz)
    const posBlend = 1 - Math.exp(-28 * clampedDt);
    this.currentPos.lerp(this.targetPos, posBlend);
    this.root.position.copy(this.currentPos);

    // Shortest-arc yaw interpolation
    let yawDiff = this.targetYaw - this.currentYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.currentYaw += yawDiff * (1 - Math.exp(-18 * clampedDt));
    this.currentPitch = THREE.MathUtils.lerp(
      this.currentPitch,
      this.targetPitch,
      1 - Math.exp(-18 * clampedDt)
    );

    this.bodyTilt.rotation.y = this.currentYaw;

    // Update flashlight visibility & pitch
    this.spotLight.visible = this.flashlightOn;
    this.lensGlow.visible = this.flashlightOn;
    this.flashPivot.rotation.x = this.currentPitch;

    // Speaking badge update
    const activeSpeak = this.speaking || this.voiceLevel > 0.04;
    if (activeSpeak !== this.lastRenderedSpeaking) {
      this.redrawNameplate(activeSpeak);
    }

    // Procedural locomotion & parkour skeleton pose!
    this.idlePhase += clampedDt * 2.1;
    const horizSpeed = Math.hypot(this.targetVel.x, this.targetVel.z);

    let targetBodyRoll = 0;
    let targetBodyPitch = 0;
    let targetHipsY = 0.94;
    let targetSpinePitch = 0;

    let shLX = 0, shLZ = 0.06, elLX = 0.12;
    let shRX = 0, shRZ = -0.06, elRX = 0.12;
    let hipLX = 0, kneeLX = 0;
    let hipRX = 0, kneeRX = 0;

    switch (this.animState) {
      case 'idle': {
        const breath = Math.sin(this.idlePhase) * 0.015;
        targetHipsY = 0.94 + breath * 0.5;
        targetSpinePitch = breath;
        shLX = Math.sin(this.idlePhase * 0.8) * 0.03;
        shRX = -Math.sin(this.idlePhase * 0.8) * 0.03;
        break;
      }

      case 'walk':
      case 'sprint': {
        const isRun = this.animState === 'sprint';
        const freq = isRun ? 11.4 : 7.8;
        this.stridePhase += clampedDt * freq * Math.max(0.55, Math.min(1.35, horizSpeed / (isRun ? 6.5 : 4.2)));
        const s = Math.sin(this.stridePhase);
        const c = Math.cos(this.stridePhase);

        const legAmp = isRun ? 0.78 : 0.46;
        const armAmp = isRun ? 0.82 : 0.38;

        targetHipsY = 0.93 + Math.abs(c) * (isRun ? 0.055 : 0.028);
        targetSpinePitch = isRun ? -0.20 : -0.05;

        hipLX = s * legAmp;
        hipRX = -s * legAmp;
        kneeLX = Math.max(0, -c) * (isRun ? -0.95 : -0.52);
        kneeRX = Math.max(0, c) * (isRun ? -0.95 : -0.52);

        shLX = -s * armAmp;
        shRX = s * armAmp;
        elLX = isRun ? 0.88 : 0.26;
        elRX = isRun ? 0.88 : 0.26;
        break;
      }

      case 'crouch': {
        const moving = horizSpeed > 0.35;
        if (moving) this.stridePhase += clampedDt * 6.2;
        const s = moving ? Math.sin(this.stridePhase) : 0;
        targetHipsY = 0.62;
        targetSpinePitch = -0.34;

        hipLX = 0.58 + s * 0.28;
        hipRX = 0.58 - s * 0.28;
        kneeLX = -1.05;
        kneeRX = -1.05;
        shLX = 0.25 - s * 0.22;
        shRX = 0.25 + s * 0.22;
        elLX = 0.55;
        elRX = 0.55;
        break;
      }

      case 'slide': {
        // Mirror's Edge power-slide: low hips, torso reclined back, lead leg extended, trail leg bent!
        targetHipsY = 0.36;
        targetSpinePitch = 0.44;
        targetBodyRoll = 0.16;

        hipLX = 0.92;
        kneeLX = -0.14;
        hipRX = 0.25;
        kneeRX = -1.35;

        shLX = -0.45;
        shLZ = 0.42;
        elLX = 0.25;
        shRX = 0.55;
        shRZ = -0.25;
        elRX = 0.45;
        break;
      }

      case 'jump': {
        targetHipsY = 0.98;
        targetSpinePitch = -0.14;
        hipLX = 0.52;
        kneeLX = -0.82;
        hipRX = 0.18;
        kneeRX = -0.45;
        shLX = 0.65;
        shRX = 0.45;
        elLX = 0.42;
        elRX = 0.42;
        break;
      }

      case 'springboard': {
        // Visible foot plant then a compact rising stride; synchronized by
        // the same short-lived state the local controller broadcasts.
        this.springboardProgress = Math.min(1, this.springboardProgress + clampedDt / 0.46);
        const kick = Math.sin(this.springboardProgress * Math.PI);
        targetHipsY = 0.92 + 0.10 * kick;
        targetSpinePitch = -0.22 + 0.08 * kick;
        hipLX = 0.45 + 0.60 * kick;
        kneeLX = -0.55 - 0.60 * kick;
        hipRX = 0.14 - 0.25 * kick;
        kneeRX = -0.36 - 0.18 * kick;
        shLX = 0.35 + 0.45 * kick;
        shRX = 0.55 - 0.22 * kick;
        elLX = 0.55;
        elRX = 0.50;
        break;
      }

      case 'springboard_forward': {
        // Forward far-jump vault lunge: deep forward torso lean, extended kick & both arms driving forward/back.
        this.springboardProgress = Math.min(1, this.springboardProgress + clampedDt / 0.46);
        const kick = Math.sin(this.springboardProgress * Math.PI);
        targetHipsY = 0.94 + 0.06 * kick;
        targetSpinePitch = -0.44 - 0.12 * kick;
        hipLX = 0.72 * kick;
        kneeLX = -0.95 * kick;
        hipRX = -0.38 * kick;
        kneeRX = -0.42;
        shLX = -0.55 + 1.15 * kick;
        shRX = -0.55 + 1.15 * kick;
        elLX = 0.45;
        elRX = 0.45;
        break;
      }

      case 'fall': {
        this.stridePhase += clampedDt * 7.5;
        const flail = Math.sin(this.stridePhase) * 0.18;
        targetHipsY = 0.95;
        targetSpinePitch = 0.08;
        hipLX = 0.28 + flail;
        kneeLX = -0.55;
        hipRX = 0.12 - flail;
        kneeRX = -0.42;
        shLX = 0.95 + flail;
        shLZ = 0.38;
        shRX = 0.95 - flail;
        shRZ = -0.38;
        elLX = 0.35;
        elRX = 0.35;
        break;
      }

      case 'wallrun_horiz': {
        // Banked ~22° away from bookcase wall + rapid running stride + inner hand grazing shelf!
        this.stridePhase += clampedDt * 13.5;
        const s = Math.sin(this.stridePhase);
        targetBodyRoll = this.wallOnRight ? 0.38 : -0.38;
        targetSpinePitch = -0.18;
        targetHipsY = 0.92 + Math.abs(s) * 0.04;

        hipLX = s * 0.76;
        hipRX = -s * 0.76;
        kneeLX = -0.65;
        kneeRX = -0.65;

        if (this.wallOnRight) {
          shRX = 0.35;
          shRZ = -0.58; // right hand trailing along right wall
          shLX = -s * 0.75;
        } else {
          shLX = 0.35;
          shLZ = 0.58;  // left hand trailing along left wall
          shRX = s * 0.75;
        }
        elLX = 0.55;
        elRX = 0.55;
        break;
      }

      case 'wallrun_vert': {
        // Vigorous upward scramble up tall bookcase column!
        this.stridePhase += clampedDt * 15.0;
        const s = Math.sin(this.stridePhase);
        targetSpinePitch = -0.26;
        targetHipsY = 0.92;

        hipLX = 0.55 + s * 0.55;
        hipRX = 0.55 - s * 0.55;
        kneeLX = -0.95;
        kneeRX = -0.95;

        shLX = 1.45 + s * 0.45;
        shRX = 1.45 - s * 0.45;
        elLX = 0.52;
        elRX = 0.52;
        break;
      }

      case 'mantle': {
        // Both hands planted forward on shelf cornice, pulling torso & knees up!
        this.mantleProgress = Math.min(1, this.mantleProgress + clampedDt * 2.8);
        const m = Math.sin(this.mantleProgress * Math.PI);
        targetHipsY = 0.72 + this.mantleProgress * 0.22;
        targetSpinePitch = -0.52 * (1 - this.mantleProgress * 0.6);

        shLX = 1.25 - this.mantleProgress * 0.85;
        shRX = 1.25 - this.mantleProgress * 0.85;
        elLX = 0.85;
        elRX = 0.85;

        hipLX = 0.85 * m;
        hipRX = 0.65 * m;
        kneeLX = -1.15 * m;
        kneeRX = -0.95 * m;
        break;
      }

      case 'roll': {
        // Tucked parkour shoulder roll (external third-person animation for co-op peers!)
        this.rollProgress = Math.min(1, this.rollProgress + clampedDt / 0.56);
        const u = this.rollProgress;
        const smooth = u * u * (3 - 2 * u);
        const tuck = Math.sin(u * Math.PI);
        targetHipsY = 0.96 - 0.46 * tuck;
        targetBodyPitch = -Math.PI * 2 * smooth;
        targetBodyRoll = 0.24 * tuck;
        targetSpinePitch = -0.68 * tuck;

        hipLX = 1.15 * tuck;
        hipRX = 1.05 * tuck;
        kneeLX = -1.65 * tuck;
        kneeRX = -1.55 * tuck;

        shLX = 1.35 * tuck;
        shRX = 1.15 * tuck;
        elLX = 1.15 * tuck;
        elRX = 1.15 * tuck;
        break;
      }

      case 'swim': {
        this.stridePhase += clampedDt * 5.2;
        const stroke = Math.sin(this.stridePhase);
        const kick = Math.sin(this.stridePhase * 2.0);
        targetBodyPitch = 0.68;
        targetHipsY = 0.86;
        targetSpinePitch = 0.18;
        shLX = -1.25 + stroke * 0.65;
        shRX = -1.25 - stroke * 0.65;
        shLZ = 0.28 + Math.abs(stroke) * 0.24;
        shRZ = -0.28 - Math.abs(stroke) * 0.24;
        elLX = 0.55;
        elRX = 0.55;
        hipLX = 0.22 + kick * 0.36;
        hipRX = 0.22 - kick * 0.36;
        kneeLX = -0.35 - Math.max(0, kick) * 0.35;
        kneeRX = -0.35 - Math.max(0, -kick) * 0.35;
        break;
      }
    }

    const poseRate = 1 - Math.exp(-15 * clampedDt);
    this.bodyTilt.rotation.z = THREE.MathUtils.lerp(this.bodyTilt.rotation.z, targetBodyRoll, poseRate);
    // During an active 360-degree landing roll, drive body pitch directly so it tumbles smoothly without lag-damping back!
    if (this.animState === 'roll') {
      this.bodyTilt.rotation.x = targetBodyPitch;
    } else {
      // Wrap bodyTilt.rotation.x back near 0 after a completed -2*PI roll so it never unwinds backwards!
      if (Math.abs(this.bodyTilt.rotation.x) > Math.PI) {
        this.bodyTilt.rotation.x = ((this.bodyTilt.rotation.x + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      }
      this.bodyTilt.rotation.x = THREE.MathUtils.lerp(this.bodyTilt.rotation.x, targetBodyPitch, poseRate);
    }
    this.hips.position.y = THREE.MathUtils.lerp(this.hips.position.y, targetHipsY, poseRate);
    this.spine.rotation.x = THREE.MathUtils.lerp(this.spine.rotation.x, targetSpinePitch, poseRate);

    this.headPivot.rotation.x = THREE.MathUtils.clamp(
      this.currentPitch - this.spine.rotation.x * 0.6,
      -0.65,
      0.65
    );
    this.nameSprite.position.y = this.hips.position.y + 1.08;

    this.shoulderL.rotation.x = THREE.MathUtils.lerp(this.shoulderL.rotation.x, shLX, poseRate);
    this.shoulderL.rotation.z = THREE.MathUtils.lerp(this.shoulderL.rotation.z, shLZ, poseRate);
    this.elbowL.rotation.x = THREE.MathUtils.lerp(this.elbowL.rotation.x, elLX, poseRate);

    this.shoulderR.rotation.x = THREE.MathUtils.lerp(this.shoulderR.rotation.x, shRX, poseRate);
    this.shoulderR.rotation.z = THREE.MathUtils.lerp(this.shoulderR.rotation.z, shRZ, poseRate);
    this.elbowR.rotation.x = THREE.MathUtils.lerp(this.elbowR.rotation.x, elRX, poseRate);

    this.hipL.rotation.x = THREE.MathUtils.lerp(this.hipL.rotation.x, hipLX, poseRate);
    this.kneeL.rotation.x = THREE.MathUtils.lerp(this.kneeL.rotation.x, kneeLX, poseRate);

    this.hipR.rotation.x = THREE.MathUtils.lerp(this.hipR.rotation.x, hipRX, poseRate);
    this.kneeR.rotation.x = THREE.MathUtils.lerp(this.kneeR.rotation.x, kneeRX, poseRate);

    // Subtle coat skirt flare on sprint/fall/slide
    this.coatSkirt.rotation.x = THREE.MathUtils.lerp(
      this.coatSkirt.rotation.x,
      -this.spine.rotation.x * 0.45 + (this.animState === 'fall' ? 0.25 : 0),
      poseRate
    );
    // Keep recursion duplicate oriented smoothly while shrinking is active
    if (this.recursionScale < 0.985) {
      this.setRecursionState(this.recursionScale);
    }
  }

  public dispose(): void {
    if (this.duplicateRoot) {
      this.root.remove(this.duplicateRoot);
      this.duplicateRoot = null;
    }
    this.clearRigMeshes();
    this.lensGlow.geometry.dispose();
    (this.lensGlow.material as THREE.Material).dispose();
    this.nameTex.dispose();
    (this.nameSprite.material as THREE.Material).dispose();
  }
}
