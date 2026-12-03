import * as THREE from 'three';
import { AudioEngine, type SpatialCueHandle } from './audio/AudioEngine';
import { SOUND_CATALOG, SoundCategoryId } from './audio/SoundCatalog';
import { CHARACTER_ARCHETYPES, getArchetypeDef } from './coop/CharacterModel';
import { CoopManager, CoopStatusSnapshot } from './coop/CoopManager';
import { AtmosphereAndPost } from './graphics/AtmosphereAndPost';
import { FlashlightBounce } from './graphics/FlashlightBounce';
import {
  createLibraryTextures,
  createLibraryTexturesAsync,
  type TextureLoadProgress,
} from './graphics/ProceduralTextures';
import { loadLibraryMaterials, type LibraryMaterialSet } from './world/LibraryMaterials';
import { PlayerController } from './player/PlayerController';
import { PresenceSystem } from './world/PresenceSystem';
import { nearbySpatialFields, spatialFieldEffect, SpatialFieldWarnings } from './world/SpatialAnomalyField';
import { YellowAnomaly, isYellowShelf, YELLOW_GRAVITY } from './world/YellowAnomaly';
import { RecordPlayerDirector, RECORD_TRACKS, type RecordEvent } from './world/RecordPlayerDirector';
import { RecordPlayerVisuals, isLookingAtEye } from './world/RecordPlayerVisuals';
import { EyeEncounter } from './world/EyeEncounter';
import { EyeTrialSession, type CaptureLocation } from './world/EyeTrialSession';
import { EchoShelfDirector } from './world/EchoShelfDirector';
import { SovietWakeupRoom } from './world/SovietWakeupRoom';
import { PortalDoorAndElevatorSystem } from './world/PortalDoorAndElevator';
import { BiomeAnomalySystem } from './world/BiomeAnomalySystem';
import {
  getEffectiveWorldThemePalette,
  getWorldThemePalette,
  isValidWorldTheme,
  LIBRARY_SUBZONE_COORDS,
  pickStairwellVariantForSeed,
  pickThemeForSeed,
  type StairwellVariant,
  type WorldBiomeTheme,
} from './world/WorldThemes';
import {
  getTierIndexAtY,
  getTierCeilingY,
  AABBCollider,
  WorldGenerator,
} from './world/WorldGenerator';

function toRoman(num: number): string {
  const map: Array<[number, string]> = [
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.max(1, Math.floor(num));
  let res = '';
  for (const [val, sym] of map) {
    while (n >= val) {
      res += sym;
      n -= val;
    }
  }
  return res;
}

type MenuTabId = 'main' | 'coop' | 'sounds' | 'notes';

class LiminalLibraryGame {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private audio: AudioEngine;
  private archiveReady = false;
  private world!: WorldGenerator;
  private presence!: PresenceSystem;
  private atmosphere!: AtmosphereAndPost;
  private flashlightBounce!: FlashlightBounce;
  private wakeupRoom!: SovietWakeupRoom;
  private portalSystem!: PortalDoorAndElevatorSystem;
  private biomeAnomalies!: BiomeAnomalySystem;
  private biomeAnomalySyncTimer = 0;
  private lastAnnouncedBiomeAnomaly = '';
  private wakeupEyelidBlackout = 0;
  private coopWakeupEntered = false; // вошли ли уже в комнату пробуждения в текущей кооп-сессии
  private attachedCollidersScratch: AABBCollider[] = [];
  private lastSubzoneKey = '';
  private lastBannerBiomeKey = '';
  private pendingElevatorVariantBanner: string | null = null;
  private f4ModalOpen = false;
  private performanceMode = false;
  private player!: PlayerController;
  private coop!: CoopManager;
  private lastHazardRoom: string | null = null;
  private lastHazardWorld = '';
  private spatialWarnings = new SpatialFieldWarnings();
  private recordDirector = new RecordPlayerDirector();
  private echo = new EchoShelfDirector();
  private echoBroadcastTimer = 0;
  private echoWarningId = 0;
  private echoTriggerId = 0;
  private recordVisuals!: RecordPlayerVisuals;
  private eye = new EyeEncounter();
  private eyeTrial!: EyeTrialSession;
  private captureLocation: CaptureLocation | null = null;
  private recordBroadcastTimer = 0;
  private recordAudioKey = '';
  private recordAudioGeneration = 0;
  private recordAudio: SpatialCueHandle | null = null;
  private recordOcclusionTimer = 0;
  private yellow = new YellowAnomaly();
  private yellowRoom: string | null | undefined;
  private yellowWorld = '';
  private yellowBroadcast = 0;
  private yellowScan = 0;
  private yellowRequestAt = -Infinity;
  private yellowColliders: AABBCollider[] = [];
  private yellowMesh: THREE.InstancedMesh;

  private clock = new THREE.Clock();
  private elapsed = 0;

  // UI Elements
  private menuOverlay = document.getElementById('menu-overlay')!;
  private btnEnter = document.getElementById('btn-enter') as HTMLButtonElement;
  private archiveLoadingBox = document.getElementById('archive-loading-box');
  private archiveLoadingLabel = document.getElementById('archive-loading-label');
  private archiveLoadingPct = document.getElementById('archive-loading-pct');
  private archiveLoadingFill = document.getElementById('archive-loading-fill');
  private hud = document.getElementById('hud')!;
  private reticle = document.getElementById('reticle')!;
  private sectorBanner = document.getElementById('sector-banner')!;
  private plaqueCaption = document.getElementById('plaque-caption')!;
  private plaqueCode = document.getElementById('plaque-code')!;
  private plaqueSub = document.getElementById('plaque-sub')!;
  private plaqueNoteHint = document.getElementById('plaque-note-hint');
  private mantleHint = document.getElementById('mantle-hint')!;
  private deathOverlay = document.getElementById('death-overlay')!;
  private deathSub = document.getElementById('death-sub')!;

  private statusCycle = document.getElementById('status-cycle')!;
  private statusSector = document.getElementById('status-sector')!;
  private statusDist = document.getElementById('status-dist')!;
  private statusLight = document.getElementById('status-light')!;
  private statusYellow = document.getElementById('status-yellow')!;

  // Co-op HUD & Menu Elements
  private coopHud = document.getElementById('coop-hud')!;
  private coopHudRoom = document.getElementById('coop-hud-room')!;
  private coopHudMic = document.getElementById('coop-hud-mic')!;
  private coopHudPeers = document.getElementById('coop-hud-peers')!;

  private tabMain = document.getElementById('tab-main') as HTMLButtonElement;
  private tabCoop = document.getElementById('tab-coop') as HTMLButtonElement;
  private tabSounds = document.getElementById('tab-sounds') as HTMLButtonElement;
  private tabNotes = document.getElementById('tab-notes') as HTMLButtonElement;
  private panelNotes = document.getElementById('panel-notes')!;
  private notesList = document.getElementById('notes-list')!;
  private panelMain = document.getElementById('panel-main')!;
  private panelCoop = document.getElementById('panel-coop')!;
  private panelSounds = document.getElementById('panel-sounds')!;
  private categoriesContainer = document.getElementById('sound-categories-list')!;

  private coopNameInput = document.getElementById('coop-name-input') as HTMLInputElement;
  private coopArchetypeGrid = document.getElementById('coop-archetype-grid')!;
  private coopEndpointInput = document.getElementById('coop-endpoint-input') as HTMLInputElement;
  private coopCodeInput = document.getElementById('coop-code-input') as HTMLInputElement;
  private coopLobbyActions = document.getElementById('coop-lobby-actions')!;
  private coopActiveBox = document.getElementById('coop-active-box')!;
  private coopActiveCode = document.getElementById('coop-active-code')!;
  private coopActiveCount = document.getElementById('coop-active-count')!;
  private coopRosterList = document.getElementById('coop-roster-list')!;
  private coopErrorMsg = document.getElementById('coop-error-msg')!;
  private btnCoopHost = document.getElementById('btn-coop-host') as HTMLButtonElement;
  private btnCoopJoin = document.getElementById('btn-coop-join') as HTMLButtonElement;
  private btnCoopEnter = document.getElementById('btn-coop-enter') as HTMLButtonElement;
  private btnCoopCopy = document.getElementById('btn-coop-copy') as HTMLButtonElement;
  private btnCoopNewDream = document.getElementById('btn-coop-newdream') as HTMLButtonElement;
  private btnCoopLeave = document.getElementById('btn-coop-leave') as HTMLButtonElement;

  private voiceDeviceSelect = document.getElementById('voice-device-select') as HTMLSelectElement;
  private btnVoiceRefresh = document.getElementById('btn-voice-refresh') as HTMLButtonElement;
  private btnModePtt = document.getElementById('btn-mode-ptt') as HTMLButtonElement;
  private btnModeRadio = document.getElementById('btn-mode-radio') as HTMLButtonElement;
  private btnVoiceMute = document.getElementById('btn-voice-mute') as HTMLButtonElement;
  private micMeterFill = document.getElementById('mic-meter-fill')!;
  private optRadioVol = document.getElementById('opt-radio-vol') as HTMLInputElement;

  private bannerTimeout: number | null = null;
  private hudHidden = false;
  private hasStartedOnce = false;
  private hasStartedSolo = false;
  private listenerFwdScratch = new THREE.Vector3();
  private listenerUpScratch = new THREE.Vector3();
  private scratchCamDir = new THREE.Vector3();
  private scratchFieldPoint = new THREE.Vector3();
  private scratchFieldDir = new THREE.Vector3();
  private scratchYellowDummy = new THREE.Object3D();
  // Scratch hint objects — переиспользуются каждый кадр вместо аллокации новых (GC паузы!)
  private wakeHintScratch = { kind: null as string | null, text: '' as string };
  private portalHintScratch = { kind: null as string | null, text: '' as string };
  // Scratch spatial field effect — переиспользуется вместо аллокации нового объекта каждый кадр (GC паузы!)
  private spatialEffectScratch = { windX: 0, windZ: 0, gravityScale: 1, speedScale: 1, mist: 0 };
  // Scratch hazard effects — переиспользуется каждый кадр вместо new {windX, ...} (GC паузы!)
  private hazardEffectsScratch = { windX: 0, windZ: 0, speedScale: 1, gravityScale: 1, mist: 0 };
  // Scratch anomaly objects — переиспользуются каждый кадр вместо аллокации новых (GC паузы!)
  private chamberAnomalyScratch = { strength: 0, ndcX: 0.5, ndcY: 0.5 };
  private anomalyScratch = { active: false, strength: 0, uvX: 0.5, uvY: 0.5, radius: 0.25 };
  private anomalyActiveScratch = { active: true, strength: 0, uvX: 0.5, uvY: 0.5, radius: 0.25 };
  private crtCollapseScratch = { active: false, uvX: 0.5, uvY: 0.5, progress: 0 };
  private anomalyBedroomScratch = { active: false, strength: 0, uvX: 0.5, uvY: 0.5, radius: 0.25 };
  // Scratch Recursion state — переиспользуется вместо new {…} каждый кадр в animate() (GC паузы!)
  private recStateScratch = {
    playerScale: 1.0,
    inRecursion: false,
    recursionDepth: 0,
    anomalyCenter: null,
    cycleReturnPos: null,
    justCollapsed: false,
    crtCollapse: { active: false, uvX: 0.5, uvY: 0.5, progress: 0 },
    nearestActiveDist: Infinity,
  };
  // Scratch avatar state — переиспользуется вместо new {skinId, animState, …} каждый кадр (GC паузы!)
  private avatarStateScratch: any = { skinId: '', animState: '', flashlightOn: false, pitch: 0, vx: 0, vy: 0, vz: 0 };
  private frameSpatialFields: ReturnType<typeof nearbySpatialFields> = [];
  private frameSpatialOrigin = new THREE.Vector3(NaN, NaN, NaN);
  private hudLastCycleText = '';
  private hudLastDistMeters = -1;
  private hudLastYellowHidden: boolean | null = null;
  private hudLastYellowText = '';
  private hudLastMicKey = '';
  private hudLastReticleInteractive: boolean | null = null;
  private hudLastMantleHidden: boolean | null = null;
  private hudLastPlaqueVisible: boolean | null = null;
  private hudLastPlaqueCode = '';
  private hudLastPlaqueSub = '';

  constructor() {
    const container = document.getElementById('canvas-container')!;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0805);
    this.yellowMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.22, 1),
      new THREE.MeshStandardMaterial({ color: 0xf4c144, emissive: 0xc68414, emissiveIntensity: 1.3, roughness: 0.35 }), 48);
    this.yellowMesh.count = 0;
    this.yellowMesh.frustumCulled = false;
    this.scene.add(this.yellowMesh);
    this.camera = new THREE.PerspectiveCamera(
      80,
      window.innerWidth / window.innerHeight,
      0.08,
      600
    );

    this.audio = new AudioEngine();

    // Open menu immediately while procedural textures build across background CPU workers
    this.btnEnter.disabled = true;
    this.btnEnter.textContent = 'ПОДГОТОВКА АРХИВА...';
    this.btnCoopHost.disabled = true;
    this.btnCoopJoin.disabled = true;
    this.btnCoopEnter.disabled = true;

    this.buildSoundCatalogUI();
    this.setupUIEvents();

    window.addEventListener('beforeunload', () => {
      if (this.archiveReady) {
        this.world.dispose();
      }
    });

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    void this.initializeArchiveAsync();
  }

  private updateLoadingProgress(progress: TextureLoadProgress): void {
    const pct = Math.min(100, Math.round((progress.completed / Math.max(1, progress.total)) * 100));
    if (this.archiveLoadingFill) {
      this.archiveLoadingFill.style.width = `${pct}%`;
    }
    if (this.archiveLoadingPct) {
      this.archiveLoadingPct.textContent = `${pct}%`;
    }
    if (this.archiveLoadingLabel) {
      const threadsNote = progress.workerCount > 1 ? ` · ${progress.workerCount} пот.` : '';
      this.archiveLoadingLabel.textContent = `Подготовка текстур: ${progress.label}${threadsNote}`;
    }
  }

  private async initializeArchiveAsync(): Promise<void> {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    let textures;
    try {
      textures = await createLibraryTexturesAsync(maxAniso, (progress) => {
        this.updateLoadingProgress(progress);
      });
    } catch {
      textures = createLibraryTextures(maxAniso);
    }

    // Загружаем сгенерированные PNG текстуры библиотеки (512×512, seamless)
    let libMaterials: LibraryMaterialSet | null = null;
    try {
      libMaterials = await loadLibraryMaterials(window.location.origin);
    } catch {
      // Текстуры не загружены — используется процедурный фолбэк
    }

    // Variant B: any of the 4 gigastructure layers can become the starting realm on a fresh launch!
    const initialSeed = Math.floor(Math.random() * 899999) + 1000;
    this.world = new WorldGenerator(this.scene, textures, initialSeed === 1337 ? 1338 : initialSeed, {
      libMaterials: libMaterials ?? undefined,
    });
    this.presence = new PresenceSystem(this.scene, this.world, this.audio);
    this.atmosphere = new AtmosphereAndPost(this.renderer, this.scene, this.camera, textures);
    this.atmosphere.setWorldTheme(this.world.getWorldTheme(), this.world.getStairwellVariant());
    this.audio.setWorldTheme(this.world.getWorldTheme());
    this.wakeupRoom = new SovietWakeupRoom(this.scene, textures);
    this.portalSystem = new PortalDoorAndElevatorSystem(this.scene, textures);
    this.biomeAnomalies = new BiomeAnomalySystem(this.scene);
    this.flashlightBounce = new FlashlightBounce(this.scene, this.world);
    this.player = new PlayerController(this.camera, this.scene, this.world, this.audio);
    this.player.gazeLock = this.eye;
    this.recordVisuals = new RecordPlayerVisuals(this.scene);
    this.eyeTrial = new EyeTrialSession(this.world, this.player, textures);
    this.eyeTrial.onGustWarning = () => {
      this.showBannerText('ГЛАЗ · ПРИБЛИЖАЕТСЯ ПОРЫВ');
      this.audio.playSpatialPresenceCue('corner_retreat', this.player.position.x, this.player.position.y + 1.5, this.player.position.z - 4, false);
    };
    this.eyeTrial.onTrialRespawn = () => this.showBannerText('ИСПЫТАНИЕ · НАЧАЛО');
    this.eyeTrial.onFinish = () => { this.eye.finishTrial(); this.showBannerText('ВОЗВРАЩЕНИЕ'); };
    this.world.onShelfTipStarted = (concrete, x, y, z) => this.audio.playShelfTipStart3D(concrete, x, y, z);
    this.coop = new CoopManager(this.scene, this.world, this.player, this.audio);
    this.coop.onFootstep = (x, y, z) => {
      const status = this.coop.getStatusSnapshot();
      if ((!status.inRoom || status.isHost) && this.echo.footstep(x, y, z) && status.inRoom) {
        this.coop.publishWorldEvent('echo_snapshot', { state: this.echo.snapshot() });
      }
    };
    // Ceiling collapse (MajorCollapse) intentionally removed in v1.3 per player feedback.
    // Every death in solo mode wakes the player back up in bed inside the Soviet Wakeup Room!
    this.player.onRespawnOverride = (incrementCycle?: boolean) => {
      if (this.eyeTrial.isActive()) return false;
      this.player.phase = 'normal';
      this.player.blackoutProgress = 0;
      this.player.impactFlash = 0;
      this.deathOverlay.classList.add('hidden');
      // Возрождаемся В КРОВАТИ комнаты пробуждения (даже в коопе!), а не рядом с дверью.
      // В коопе мир общий — не меняем сид/биом, не инкрементим цикл.
      const inCoop = this.coop.getStatusSnapshot().inRoom;
      if (!inCoop && incrementCycle) this.player.cycleCount++;
      this.enterSovietWakeupRoom(true, false, false, true);
      return true;
    };
    this.coop.onWorldEvent = payload => {
      if (!payload.data || typeof payload.data !== 'object') return;
      // A room/world change and its first snapshot can arrive between frames.
      // Clear old state before applying the snapshot, not on the next frame.
      this.resetHazardsForWorldChange();
      const state = (payload.data as Record<string, unknown>).state;
      if (payload.kind === 'record_snapshot') this.recordDirector.restore(state, this.lastHazardWorld);
      if (payload.kind === 'echo_snapshot') this.echo.restore(state, this.lastHazardWorld);
      if (payload.kind === 'yellow_snapshot') {
        this.resetYellowForWorldChange();
        this.yellow.restore(state, this.yellowWorld);
      }
    };
    this.coop.onWorldRequest = (payload, senderId) => {
      this.resetYellowForWorldChange();
      if (!payload.data || typeof payload.data !== 'object') return;
      const data = payload.data as Record<string, unknown>;
      if (payload.kind === 'yellow_pickup' && typeof data.key === 'string') this.tryYellowPickup(senderId, data.key);
      if (payload.kind === 'yellow_use') this.useYellow(senderId);
    };

    this.player.onFlashlightChanged = (on) => {
      this.statusLight.textContent = `Фонарь [F]: ${on ? 'ВКЛ' : 'ВЫКЛ'}`;
    };

    this.player.onDeathOverlayUpdate = (visible, distMeters, cycle, fallMeters) => {
      if (visible) {
        this.deathOverlay.classList.remove('hidden');
        const fallInfo = fallMeters ? `Падение с высоты ${fallMeters} м · ` : '';
        const modeInfo = this.eyeTrial.isActive() ? 'Возвращение к началу испытания...' : this.player.coopSharedWorldMode
          ? 'Возвращение на общий балкон комнаты...'
          : `Сон ${toRoman(cycle)} пройден на ${distMeters} м · Возрождение на каменном балконе...`;
        this.deathSub.textContent = `${fallInfo}${modeInfo}`;
      } else {
        this.deathOverlay.classList.add('hidden');
        const cycleText = `СОН ${toRoman(cycle)}`;
        if (cycleText !== this.hudLastCycleText) {
          this.hudLastCycleText = cycleText;
          this.statusCycle.textContent = cycleText;
        }
        this.updateSubzoneStatusQuiet(true);
      }
    };

    this.coop.onStatusChanged = (snap) => {
      this.renderCoopStatus(snap);
      // Подключившийся игрок заходит в комнату пробуждения после применения shared world state.
      if (snap.inRoom && !this.coopWakeupEntered && this.player.coopSharedWorldMode) {
        this.coopWakeupEntered = true;
        this.enterSovietWakeupRoom(true, false);
      }
      if (!snap.inRoom) {
        this.coopWakeupEntered = false;
      }
    };

    this.buildCoopUI();
    this.archiveReady = true;

    // Apply current UI settings (including any adjustments made while textures were loading)
    const optSens = document.getElementById('opt-sens') as HTMLInputElement | null;
    const optFov = document.getElementById('opt-fov') as HTMLInputElement | null;
    const optRenderDist = document.getElementById('opt-render-dist') as HTMLInputElement | null;
    const optPerformance = document.getElementById('opt-performance') as HTMLInputElement | null;
    if (optSens) this.player.sensitivity = parseFloat(optSens.value) * 0.002;
    if (optFov) this.player.setBaseFov(parseFloat(optFov.value));
    if (optRenderDist) {
      this.applyRenderDistanceSetting(Number.parseInt(optRenderDist.value, 10), false);
    }
    if (optPerformance) {
      this.applyPerformanceSetting(optPerformance.checked);
    }

    // Immediate core spawns synchronously; outer circular rings stream on chunk workers!
    this.world.updateAroundPlayer(0, 0, 2.35);

    // Unlock menu actions cleanly
    if (this.archiveLoadingBox) {
      this.archiveLoadingBox.classList.add('hidden');
    }
    this.btnEnter.disabled = false;
    this.btnEnter.textContent = this.hasStartedSolo ? 'ПРОДОЛЖИТЬ ОДИНОЧНЫЙ СОН' : 'ОДИНОЧНАЯ ИГРА';
    this.btnCoopHost.disabled = false;
    this.btnCoopJoin.disabled = false;
    this.btnCoopEnter.disabled = false;
  }

  private applyRenderDistanceSetting(chunks: number, immediate: boolean): void {
    const optRenderDist = document.getElementById('opt-render-dist') as HTMLInputElement | null;
    const optRenderDistVal = document.getElementById('opt-render-dist-val') as HTMLElement | null;
    const clamped = Math.max(2, Math.min(6, Math.round(chunks)));
    const actual = this.archiveReady ? (this.world.setRenderDistance(clamped, immediate), this.world.getRenderDistance()) : clamped;
    const meters = this.archiveReady ? this.world.getRenderDistanceMeters() : Math.round(actual * 19.2);
    if (optRenderDist) optRenderDist.value = String(actual);
    if (optRenderDistVal) {
      const unit = actual === 1 ? 'чанк' : actual >= 2 && actual <= 4 ? 'чанка' : 'чанков';
      optRenderDistVal.textContent = `${actual} ${unit} (~${meters} м)`;
    }
    // Keep camera.far >= 600 so the radius-240 sky dome (voidSphere) is never clipped!
    this.camera.far = Math.max(600, meters * 3.0);
    this.camera.updateProjectionMatrix();
    try { localStorage.setItem('liminal-render-distance', String(actual)); } catch { /* storage is optional */ }
  }

  private applyPerformanceSetting(enabled: boolean): void {
    this.performanceMode = enabled;
    const ratio = Math.min(window.devicePixelRatio, enabled ? 1 : 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    if (this.archiveReady) {
      this.atmosphere.setPerformanceMode(enabled);
      this.atmosphere.setPixelRatio(ratio);
      this.atmosphere.setSize(window.innerWidth, window.innerHeight);
    }
    try { localStorage.setItem('liminal-performance-mode', enabled ? '1' : '0'); } catch { /* storage is optional */ }
  }

  private switchMenuTab(tab: MenuTabId): void {
    this.tabMain.classList.toggle('active', tab === 'main');
    this.tabCoop.classList.toggle('active', tab === 'coop');
    this.tabSounds.classList.toggle('active', tab === 'sounds');
    this.tabNotes.classList.toggle('active', tab === 'notes');

    this.panelMain.classList.toggle('hidden', tab !== 'main');
    this.panelCoop.classList.toggle('hidden', tab !== 'coop');
    this.panelSounds.classList.toggle('hidden', tab !== 'sounds');
    this.panelNotes.classList.toggle('hidden', tab !== 'notes');
    if (tab === 'notes') this.renderNotes();

    if (tab === 'coop' && this.archiveReady) {
      void this.coop.voice.refreshInputDevices();
    }
  }

  private renderNotes(): void {
    this.notesList.replaceChildren();
    if (!this.archiveReady) {
      this.notesList.textContent = 'Подготовка архива...';
      return;
    }
    const notes = this.world.getDiscoveredNotes();
    if (!notes.length) {
      this.notesList.textContent = "Пока здесь пусто. Найдите записку и нажмите E, чтобы сохранить её.";
      return;
    }
    for (const note of notes) {
      const card = document.createElement("article");
      card.className = "sound-cat-card journal-note";
      const title = document.createElement("h3");
      title.className = "sound-cat-title";
      title.textContent = note.title;
      const body = document.createElement("p");
      body.textContent = note.body;
      card.append(title, body);
      this.notesList.appendChild(card);
    }
  }

  private buildCoopUI(): void {
    this.coopNameInput.value = this.coop.getLocalName();
    this.renderArchetypeCards();

    this.coopNameInput.addEventListener('change', () => {
      this.coop.setLocalProfile(this.coopNameInput.value, this.coop.getLocalModelId());
    });

    this.btnCoopHost.addEventListener('click', async () => {
      await this.audio.init();
      this.coop.setLocalProfile(this.coopNameInput.value, this.coop.getLocalModelId());
      this.btnCoopHost.disabled = true;
      try {
        await this.coop.createRoom(this.coopEndpointInput.value);
      } catch {
        // Error banner handled by onStatusChanged
      } finally {
        this.btnCoopHost.disabled = false;
      }
    });

    this.btnCoopJoin.addEventListener('click', async () => {
      await this.audio.init();
      this.coop.setLocalProfile(this.coopNameInput.value, this.coop.getLocalModelId());
      this.btnCoopJoin.disabled = true;
      try {
        await this.coop.joinRoom(this.coopCodeInput.value, this.coopEndpointInput.value);
      } catch {
        // Error banner handled by onStatusChanged
      } finally {
        this.btnCoopJoin.disabled = false;
      }
    });

    this.btnCoopCopy.addEventListener('click', () => {
      const code = this.coopActiveCode.textContent || '';
      if (code && navigator.clipboard) {
        void navigator.clipboard.writeText(code);
        const orig = this.btnCoopCopy.textContent;
        this.btnCoopCopy.textContent = 'Скопировано!';
        window.setTimeout(() => {
          this.btnCoopCopy.textContent = orig;
        }, 1200);
      }
    });

    this.btnCoopNewDream.addEventListener('click', () => {
      this.coop.hostGenerateNewSharedDream();
    });

    this.btnCoopLeave.addEventListener('click', () => {
      this.coop.leaveRoom();
    });

    // Voice chat controls
    this.coop.voice.onDevicesUpdated = (devices) => {
      const prev = this.voiceDeviceSelect.value;
      this.voiceDeviceSelect.innerHTML = '';
      for (const dev of devices) {
        const opt = document.createElement('option');
        opt.value = dev.deviceId;
        opt.textContent = dev.label;
        this.voiceDeviceSelect.appendChild(opt);
      }
      if (devices.some((d) => d.deviceId === prev)) {
        this.voiceDeviceSelect.value = prev;
      }
    };

    this.btnVoiceRefresh.addEventListener('click', async () => {
      await this.coop.voice.startMicrophone(this.voiceDeviceSelect.value);
      await this.coop.voice.refreshInputDevices();
    });

    this.voiceDeviceSelect.addEventListener('change', async () => {
      await this.coop.voice.startMicrophone(this.voiceDeviceSelect.value);
    });

    this.btnModePtt.addEventListener('click', async () => {
      this.coop.voice.setMode('ptt');
      this.btnModePtt.classList.add('active');
      this.btnModeRadio.classList.remove('active');
      await this.coop.voice.startMicrophone(this.voiceDeviceSelect.value);
      this.updateVoiceHudBadge();
    });

    this.btnModeRadio.addEventListener('click', async () => {
      this.coop.voice.setMode('radio');
      this.btnModeRadio.classList.add('active');
      this.btnModePtt.classList.remove('active');
      await this.coop.voice.startMicrophone(this.voiceDeviceSelect.value);
      this.updateVoiceHudBadge();
    });

    this.btnVoiceMute.addEventListener('click', () => {
      const nextMuted = !this.coop.voice.isMuted();
      this.coop.voice.setMuted(nextMuted);
      this.btnVoiceMute.textContent = nextMuted ? 'Микрофон: ВЫКЛ' : 'Микрофон: ВКЛ';
      this.btnVoiceMute.classList.toggle('muted', nextMuted);
      this.updateVoiceHudBadge();
    });

    const optVoiceVol = document.getElementById('opt-voice-vol') as HTMLInputElement;
    const optMicGain = document.getElementById('opt-mic-gain') as HTMLInputElement;

    optVoiceVol.addEventListener('input', () => {
      this.coop.voice.setIncomingVolume(parseFloat(optVoiceVol.value));
    });
    this.optRadioVol.addEventListener('input', () => {
      this.coop.voice.setRadioGain(parseFloat(this.optRadioVol.value));
    });
    optMicGain.addEventListener('input', () => {
      this.coop.voice.setMicGain(parseFloat(optMicGain.value));
    });

    this.coop.voice.onLocalSpeechState = (_transmitting, level) => {
      this.micMeterFill.style.width = `${Math.min(100, Math.round(level * 100))}%`;
      this.updateVoiceHudBadge();
    };
  }

  private renderArchetypeCards(): void {
    const selectedId = this.coop.getLocalModelId();
    this.coopArchetypeGrid.innerHTML = '';

    for (const arch of CHARACTER_ARCHETYPES) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'archetype-card' + (arch.id === selectedId ? ' selected' : '');

      const swatch = document.createElement('div');
      swatch.className = 'archetype-swatch';
      swatch.style.background = `linear-gradient(180deg, ${arch.faceTone} 0%, ${arch.accentColor} 24%, ${arch.coatColor} 25%, ${arch.secondaryColor} 100%)`;

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'archetype-title';
      title.textContent = arch.title;

      const sub = document.createElement('div');
      sub.className = 'archetype-sub';
      sub.textContent = arch.subtitle;

      info.appendChild(title);
      info.appendChild(sub);
      card.appendChild(swatch);
      card.appendChild(info);

      card.addEventListener('click', () => {
        this.coop.setLocalProfile(this.coopNameInput.value, arch.id);
        this.renderArchetypeCards();
      });

      this.coopArchetypeGrid.appendChild(card);
    }
  }

  private updateVoiceHudBadge(): void {
    const voice = this.coop.voice;
    let micClass: string;
    let micText: string;
    if (voice.isMuted()) {
      micClass = 'coop-mic-muted';
      micText = 'МИКР: ВЫКЛ';
    } else if (voice.isTransmittingNow()) {
      micClass = 'coop-mic-live';
      micText = voice.getMode() === 'radio' ? '◉ РАЦИЯ: ЭФИР' : '◉ ПЕРЕДАЧА [V]';
    } else {
      micClass = 'coop-mic-idle';
      micText = voice.getMode() === 'radio' ? 'РАЦИЯ: ОЖИДАНИЕ' : 'ГОЛОС: [V]';
    }
    const key = `${micClass}|${micText}`;
    if (key === this.hudLastMicKey) return;
    this.hudLastMicKey = key;
    this.coopHudMic.className = micClass;
    this.coopHudMic.textContent = micText;
  }

  private renderCoopStatus(snap: CoopStatusSnapshot): void {
    this.btnEnter.textContent = snap.inRoom ? 'ПЕРЕЙТИ В ОДИНОЧНУЮ ИГРУ' : (this.hasStartedSolo ? 'ПРОДОЛЖИТЬ ОДИНОЧНЫЙ СОН' : 'ОДИНОЧНАЯ ИГРА');
    if (snap.defaultServerRoomCode && !this.coopCodeInput.value && !snap.inRoom) {
      this.coopCodeInput.placeholder = `АВТО (${snap.defaultServerRoomCode})`;
    }

    if (snap.errorText) {
      this.coopErrorMsg.textContent = snap.errorText;
      this.coopErrorMsg.classList.remove('hidden');
    } else {
      this.coopErrorMsg.classList.add('hidden');
    }

    this.coopLobbyActions.classList.toggle('hidden', snap.inRoom);
    this.coopActiveBox.classList.toggle('hidden', !snap.inRoom);

    if (snap.inRoom && snap.roomCode) {
      this.coopActiveCode.textContent = snap.roomCode;
      this.coopActiveCount.textContent = `(${snap.playerCount}/${snap.maxPlayers})`;
      this.btnCoopNewDream.classList.toggle('hidden', !snap.isHost);

      this.coopRosterList.innerHTML = '';
      for (const m of snap.roster) {
        const item = document.createElement('div');
        item.className = 'coop-roster-item' + (m.speaking ? ' speaking' : '');
        const arch = getArchetypeDef(m.modelId);
        const roleTag = m.isHost ? ' [ХОСТ]' : '';
        const selfTag = m.isSelf ? ' (Вы)' : '';
        const distTag = !m.isSelf && m.distanceMeters !== undefined ? ` · ${m.distanceMeters} м` : '';
        const micBadge = m.speaking ? '◉ ' : '';
        item.innerHTML = `<span>${micBadge}<strong>${m.name}</strong>${selfTag}${roleTag}</span><span style="opacity:0.74">${arch.title}${distTag}</span>`;
        this.coopRosterList.appendChild(item);
      }

      // In-game compact top-left HUD
      this.coopHud.classList.toggle('hidden', this.hudHidden);
      this.coopHudRoom.textContent = `КОМНАТА ${snap.roomCode} · ${snap.playerCount}/${snap.maxPlayers}`;
      this.updateVoiceHudBadge();

      this.coopHudPeers.innerHTML = '';
      for (const m of snap.roster) {
        if (m.isSelf) continue;
        const row = document.createElement('div');
        row.className = 'coop-hud-peer-row' + (m.speaking ? ' speaking' : '');
        const prefix = m.speaking ? '◉ ' : '· ';
        const leftSpan = document.createElement('span');
        leftSpan.textContent = `${prefix}${m.name}`;
        const rightSpan = document.createElement('span');
        rightSpan.textContent = `${m.distanceMeters ?? 0} м`;
        row.appendChild(leftSpan);
        row.appendChild(rightSpan);
        this.coopHudPeers.appendChild(row);
      }
    } else {
      this.coopHud.classList.add('hidden');
    }
  }

  private buildSoundCatalogUI(): void {
    this.categoriesContainer.innerHTML = '';

    const parkourCats = new Set<SoundCategoryId>([
      'jump',
      'springboard',
      'springboard_forward',
      'wallrun_vert',
      'wallrun_horiz',
      'land',
      'roll',
      'slide',
      'mantle',
      'freefall',
    ]);
    const presenceCats = new Set<SoundCategoryId>([
      'presence_whisper',
      'presence_breath',
      'presence_steps',
      'presence_retreat',
      'presence_dread',
    ]);

    for (const cat of SOUND_CATALOG) {
      const block = document.createElement('div');
      block.className = 'sound-cat-block sound-cat-card';
      block.dataset.catId = cat.id;
      block.dataset.group = parkourCats.has(cat.id)
        ? 'parkour'
        : presenceCats.has(cat.id)
          ? 'presence'
          : 'world';

      const header = document.createElement('div');
      header.className = 'sound-cat-title';
      header.textContent = cat.title;

      const sub = document.createElement('div');
      sub.className = 'sound-cat-sub';
      sub.textContent = cat.subtitle;

      const variantsWrap = document.createElement('div');
      variantsWrap.className = 'sound-variants';

      const selectedId = this.audio.getSelectedVariant(cat.id);

      for (const v of cat.variants) {
        const row = document.createElement('div');
        row.className = 'sound-var-row' + (v.id === selectedId ? ' selected' : '');
        row.dataset.varId = v.id;

        const info = document.createElement('div');
        info.className = 'sound-var-info';

        const lbl = document.createElement('div');
        lbl.className = 'sound-var-label';
        lbl.textContent = v.label;

        const desc = document.createElement('div');
        desc.className = 'sound-var-desc';
        desc.textContent = v.desc;

        info.appendChild(lbl);
        info.appendChild(desc);

        const actions = document.createElement('div');
        actions.className = 'sound-var-btns';

        const btnPreview = document.createElement('button');
        btnPreview.type = 'button';
        btnPreview.className = 'var-play-btn';
        btnPreview.textContent = '▶ Прослушать';
        btnPreview.addEventListener('click', async () => {
          await this.audio.previewVariant(cat.id, v.id);
        });

        const btnSelect = document.createElement('button');
        btnSelect.type = 'button';
        btnSelect.className = 'var-select-btn' + (v.id === selectedId ? ' active' : '');
        btnSelect.textContent = v.id === selectedId ? '✓ Выбрано' : 'Выбрать';
        btnSelect.addEventListener('click', async () => {
          this.audio.init();
          this.audio.setSelectedVariant(cat.id, v.id);
          this.refreshCategorySelectionUI(cat.id);
          await this.audio.previewVariant(cat.id, v.id);
        });

        actions.appendChild(btnPreview);
        actions.appendChild(btnSelect);

        row.appendChild(info);
        row.appendChild(actions);
        variantsWrap.appendChild(row);
      }

      block.appendChild(header);
      block.appendChild(sub);
      block.appendChild(variantsWrap);
      this.categoriesContainer.appendChild(block);
    }

    const filterBar = document.getElementById('sound-filter-bar');
    if (filterBar) {
      const filterBtns = filterBar.querySelectorAll<HTMLButtonElement>('.sound-filter-btn');
      filterBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const filter = btn.dataset.filter ?? 'all';
          filterBtns.forEach((b) => b.classList.toggle('active', b === btn));
          const blocks = this.categoriesContainer.querySelectorAll<HTMLElement>('.sound-cat-block');
          blocks.forEach((blk) => {
            const show = filter === 'all' || blk.dataset.group === filter;
            blk.classList.toggle('hidden', !show);
          });
          this.categoriesContainer.scrollTop = 0;
        });
      });
    }
  }

  private refreshCategorySelectionUI(catId: SoundCategoryId): void {
    const chosen = this.audio.getSelectedVariant(catId);
    const block = this.categoriesContainer.querySelector(
      `.sound-cat-block[data-cat-id="${catId}"]`
    );
    if (!block) return;

    const rows = block.querySelectorAll<HTMLElement>('.sound-var-row');
    rows.forEach((row) => {
      const isSel = row.dataset.varId === chosen;
      row.classList.toggle('selected', isSel);
      const selBtn = row.querySelector<HTMLButtonElement>('.var-select-btn');
      if (selBtn) {
        selBtn.classList.toggle('active', isSel);
        selBtn.textContent = isSel ? '✓ Выбрано' : 'Выбрать';
      }
    });
  }

  private setupUIEvents(): void {
    this.tabMain.addEventListener('click', () => this.switchMenuTab('main'));
    this.tabCoop.addEventListener('click', () => this.switchMenuTab('coop'));
    this.tabSounds.addEventListener('click', () => this.switchMenuTab('sounds'));
    this.tabNotes.addEventListener('click', () => this.switchMenuTab('notes'));

    const enterDream = async (solo: boolean) => {
      if (!this.archiveReady) return;
      await this.audio.init();
      this.audio.resume();
      this.menuOverlay.classList.add('hidden');
      this.hud.classList.remove('hidden');

      if (!this.hasStartedOnce) {
        this.hasStartedOnce = true;
        if (solo) {
          // First game start opens with waking up in bed inside the physically attached Soviet Bedroom!
          // The world is ALREADY generated behind the closed doorway.
          this.enterSovietWakeupRoom(true, false);
        } else {
          // Co-op: все игроки просыпаются в кровати комнаты пробуждения, а не в пустом мире.
          // Сид мира уже синхронизирован через room_joined / applySharedWorldState.
          this.coopWakeupEntered = true;
          this.enterSovietWakeupRoom(true, false);
        }
      } else {
        this.player.isPlaying = !this.wakeupRoom.isWakeupAnimationPlaying();
      }

      if (solo) {
        this.hasStartedSolo = true;
        this.btnEnter.textContent = 'ПРОДОЛЖИТЬ ОДИНОЧНЫЙ СОН';
      }
      try {
        this.renderer.domElement.requestPointerLock();
      } catch {
        // Fallback drag-look supported automatically
      }
    };

    this.btnEnter.addEventListener('click', () => {
      if (!this.archiveReady) return;
      const wasInRoom = this.coop.getStatusSnapshot().inRoom;
      this.coop.leaveRoom(); // Also cancels a connection still in progress.
      if (wasInRoom) this.player.respawnOnBalcony(false);
      void enterDream(true);
    });
    this.btnCoopEnter.addEventListener('click', () => {
      if (!this.archiveReady) return;
      if (this.coop.getStatusSnapshot().inRoom) void enterDream(false);
    });

    this.renderer.domElement.addEventListener('click', () => {
      if (this.archiveReady && this.player.isPlaying && !document.pointerLockElement) {
        try {
          this.renderer.domElement.requestPointerLock();
        } catch {
          // ignore
        }
      }
    });

    document.addEventListener('pointerlockchange', () => {
      if (this.archiveReady && !document.pointerLockElement && this.player.isPlaying && !this.f4ModalOpen) {
        this.openPauseOverlay(this.coop.getStatusSnapshot().inRoom ? 'coop' : 'main');
      }
    });

    window.addEventListener('keydown', (e) => {
      if (
        document.activeElement &&
        (document.activeElement.tagName === 'INPUT' ||
          document.activeElement.tagName === 'SELECT' ||
          document.activeElement.tagName === 'TEXTAREA')
      ) {
        if (e.code === 'Escape') {
          (document.activeElement as HTMLElement).blur();
        }
        return;
      }

      if (e.code === 'KeyE' && this.archiveReady && this.player.isPlaying && this.player.phase === 'normal' && !e.repeat) {
        if (this.wakeupRoom?.isActive()) {
          const hint = this.wakeupRoom.queryInteractionHint(this.player.position, this.camera);
          if (hint.kind === 'door') {
            const action = this.wakeupRoom.toggleExitDoor();
            if (action.changed) {
              if (action.opening) this.audio.playDoorCreak();
              else this.audio.playDoorClose();
              this.plaqueCaption.classList.add('hidden');
            }
            return;
          }
          if (hint.kind === 'window') {
            const secret = this.wakeupRoom.triggerWindowSecret();
            if (secret.triggered && secret.spec) {
              this.audio.playPencilWindowSecret();
              this.showBannerText(secret.spec.captionRu.toUpperCase());
            }
            return;
          }
        }
        // Portal Doors #37 & Rideable Stairwell Elevators
        if (this.portalSystem) {
          const interact = this.portalSystem.interact(this.player.position, this.camera);
          if (interact.handled) {
            if (interact.sound === 'door_open') this.audio.playDoorCreak();
            else if (interact.sound === 'door_close') this.audio.playDoorClose();
            else if (interact.sound === 'elevator_bell') this.audio.playElevatorBell();
            this.plaqueCaption.classList.add('hidden');
            return;
          }
        }
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        const note = this.world.findFocusedPlaque(this.camera.position, dir);
        if (note && this.world.collectNote(note)) {
          this.audio.playNotePickup();
          this.plaqueCaption.classList.add('hidden');
        }
      }
      if (e.code === 'KeyG' && this.archiveReady && this.player.isPlaying && this.player.phase !== 'dead_blackout' && !e.repeat) {
        const status = this.coop.getStatusSnapshot();
        if (!status.inRoom || status.isHost) this.useYellow(this.coop.getLocalPlayerId());
        else if (this.yellow.hasItem(this.coop.getLocalPlayerId())) this.coop.requestWorldAction('yellow_use', {});
      }
      if (e.code === 'KeyJ' && !e.repeat) {
        if (this.archiveReady && this.player.isPlaying) this.openPauseOverlay('notes');
        else this.switchMenuTab('notes');
      }

      if (e.code === 'KeyH' && this.archiveReady && this.player.isPlaying) {
        this.hudHidden = !this.hudHidden;
        this.hud.style.opacity = this.hudHidden ? '0' : '1';
      }

      if (e.code === 'KeyM') {
        if (this.archiveReady && this.player.isPlaying) {
          this.openPauseOverlay('sounds');
        } else {
          this.switchMenuTab('sounds');
        }
      }

      if (e.code === 'KeyK') {
        if (this.archiveReady && this.player.isPlaying) {
          this.openPauseOverlay('coop');
        } else {
          this.switchMenuTab('coop');
        }
      }

      if (e.code === 'F11' && !e.repeat && this.archiveReady) {
        e.preventDefault();
        this.hudHidden = !this.hudHidden;
        this.hud.style.opacity = this.hudHidden ? '0' : '1';
        return;
      }

      if (e.code === 'F10' && !e.repeat && this.archiveReady) {
        e.preventDefault();
        this.toggleFullscreen();
        return;
      }

      if (e.code === 'F4' && !e.repeat && this.archiveReady) {
        e.preventDefault();
        this.toggleF4DebugMenu();
        return;
      }

      if (e.code === 'Escape' && this.f4ModalOpen) {
        this.setF4DebugMenuOpen(false);
        return;
      }

      if (e.code === 'Escape' && this.archiveReady && this.player.isPlaying && !document.pointerLockElement) {
        this.openPauseOverlay(this.coop.getStatusSnapshot().inRoom ? 'coop' : 'main');
      }
    });

    this.setupF4DebugMenu();

    const optSens = document.getElementById('opt-sens') as HTMLInputElement;
    const optFov = document.getElementById('opt-fov') as HTMLInputElement;
    const optVol = document.getElementById('opt-vol') as HTMLInputElement;
    const optRenderDist = document.getElementById('opt-render-dist') as HTMLInputElement | null;
    const optPerformance = document.getElementById('opt-performance') as HTMLInputElement;
    try { optPerformance.checked = localStorage.getItem('liminal-performance-mode') === '1'; } catch { /* storage is optional */ }
    if (optRenderDist) {
      let savedDist = 4;
      try {
        const raw = localStorage.getItem('liminal-render-distance');
        if (raw !== null) {
          const parsed = Number.parseInt(raw, 10);
          if (Number.isFinite(parsed)) savedDist = parsed;
        }
      } catch { /* storage is optional */ }
      this.applyRenderDistanceSetting(savedDist, true);
      optRenderDist.addEventListener('input', () => {
        this.applyRenderDistanceSetting(Number.parseInt(optRenderDist.value, 10), false);
      });
    }
    optPerformance.addEventListener('change', () => {
      this.applyPerformanceSetting(optPerformance.checked);
    });
    this.applyPerformanceSetting(optPerformance.checked);

    optSens.addEventListener('input', () => {
      if (this.archiveReady) this.player.sensitivity = parseFloat(optSens.value) * 0.002;
    });
    optFov.addEventListener('input', () => {
      if (this.archiveReady) this.player.setBaseFov(parseFloat(optFov.value));
    });
    optVol.addEventListener('input', () => {
      this.audio.setVolume(parseFloat(optVol.value));
    });

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      if (this.archiveReady) {
        this.atmosphere.setSize(w, h);
      }
    });
  }

  private openPauseOverlay(tab: MenuTabId): void {
    this.player.isPlaying = false;
    this.player.cancelSpringboardVisual();
    this.menuOverlay.classList.remove('hidden');
    this.switchMenuTab(tab);
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  /** Переключение полноэкранного режима по F10. */
  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      // Выходим из pointer lock перед полноэкранным режимом, иначе браузер может заблокировать запрос
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
      document.body.requestFullscreen().catch(() => {
        // Fullscreen may be blocked by browser policy — silently ignore.
      });
    } else {
      document.exitFullscreen();
    }
  }

  /**
   * Unobtrusive zone/sublocation updater:
   * - ALWAYS keeps the quiet corner `#status-sector` synchronized with biome-native sublocation names.
   * - NEVER flashes the center `#sector-banner` on sublocation changes; only on main biome/variant shifts
   *   when explicitly requested via `allowMainBanner`.
   */
  private updateSubzoneStatusQuiet(allowMainBanner = false): void {
    if (!this.world || !this.player) return;
    const insideBedroom = this.wakeupRoom?.isActive() && this.wakeupRoom.isPlayerInsideRoom(this.player.position);
    if (insideBedroom) {
      if (this.lastSubzoneKey !== 'wakeup_room') {
        this.lastSubzoneKey = 'wakeup_room';
        this.statusSector.textContent = 'Комната пробуждения';
      }
      return;
    }

    const info = this.world.getSubzoneDisplayAtWorldPos(
      this.player.position.x,
      this.player.position.y,
      this.player.position.z
    );
    if (info.subzoneKey !== this.lastSubzoneKey) {
      this.lastSubzoneKey = info.subzoneKey;
      this.statusSector.textContent = `${info.biomeTitleRu} · ${info.subzoneRu}`;
    }

    if (allowMainBanner) {
      const biomeKey = `${this.world.getWorldTheme()}:${this.world.getStairwellVariant()}`;
      if (biomeKey !== this.lastBannerBiomeKey) {
        this.lastBannerBiomeKey = biomeKey;
        this.showBannerText(info.biomeTitleRu);
      }
    }
  }

  private syncAttachedDynamicColliders(): void {
    if (!this.world) return;
    const out = this.attachedCollidersScratch;
    out.length = 0;
    const wakeActive = this.wakeupRoom?.isActive() ?? false;
    if (wakeActive) {
      const wc = this.wakeupRoom.getActiveColliders();
      for (let i = 0; i < wc.length; i++) out.push(wc[i]);
    }
    if (this.portalSystem) {
      const pc = this.portalSystem.getDynamicColliders();
      for (let i = 0; i < pc.length; i++) out.push(pc[i]);
    }
    this.world.setAttachedDynamicColliders(out, wakeActive);
  }

  private showBannerText(text: string): void {
    this.sectorBanner.textContent = text;
    this.sectorBanner.classList.add('visible');
    if (this.bannerTimeout !== null) {
      window.clearTimeout(this.bannerTimeout);
    }
    this.bannerTimeout = window.setTimeout(() => {
      this.sectorBanner.classList.remove('visible');
    }, 3400);
  }

  private resetHazardsForWorldChange(): void {
    const status = this.coop.getStatusSnapshot();
    const worldKey = `${this.world.getSeed()}:${this.world.getIsAlternateAbyssRealm()}`;
    if (status.roomCode !== this.lastHazardRoom || worldKey !== this.lastHazardWorld) {
      const roomChanged = status.roomCode !== this.lastHazardRoom;
      this.lastHazardRoom = status.roomCode;
      this.lastHazardWorld = worldKey;
      if (this.eyeTrial.isActive()) this.eyeTrial.cancel();
      this.eye.reset();
      this.player.gazeTarget = null;
      this.captureLocation = null;
      this.recordDirector.reset(worldKey);
      this.echo.reset(worldKey);
      this.echoBroadcastTimer = 0; this.echoWarningId = 0; this.echoTriggerId = 0;
      this.world.markedEchoShelf = null;
      this.recordBroadcastTimer = 0;
      this.syncRecordAudio(null);
      this.spatialWarnings.reset();
      this.world.setCollapseState([], null);
      if (this.atmosphere && this.world) {
        const theme = this.world.getWorldTheme();
        this.atmosphere.setWorldTheme(theme, this.world.getStairwellVariant());
        this.audio.setWorldTheme(theme);
      }
      this.portalSystem?.resetForNewRealm();
      this.biomeAnomalies?.clear();
      this.lastAnnouncedBiomeAnomaly = '';
      this.syncF4ThemeLabel();
    }
  }

  /**
   * Places the player inside the physically attached Soviet Wakeup Room docked right behind
   * the current biome's rear entrance doorway (`z = 5.20`).
   * The real world is ALREADY generated and standing directly beyond the closed door — ZERO fake loading!
   */
  private enterSovietWakeupRoom(
    playBedAnimation = true,
    rerollRealm = false,
    doorStartsOpen = false,
    panicAfterDeath = false
  ): void {
    if (!this.wakeupRoom) return;
    if (this.eyeTrial.isActive()) this.eyeTrial.cancel();

    if (rerollRealm) {
      const nextSeed = Math.floor(Math.random() * 880000) + 2000;
      const nextTheme = pickThemeForSeed(nextSeed);
      const nextVariant = pickStairwellVariantForSeed(nextSeed);
      this.world.switchRealm(false, nextSeed, 0, 2.35, nextTheme, nextVariant);
      this.atmosphere.setWorldTheme(nextTheme, nextVariant);
      this.audio.setWorldTheme(nextTheme);
      this.portalSystem?.resetForNewRealm();
      this.biomeAnomalies?.clear();
      this.lastAnnouncedBiomeAnomaly = '';
      this.resetHazardsForWorldChange();
      this.syncF4ThemeLabel();
      this.lastBannerBiomeKey = '';
    } else {
      // Ensure spawn chunks directly outside z=5.20 are immediately generated and ready behind the door!
      this.world.updateAroundPlayer(0, 0, 2.35, true);
    }

    this.world.setExternalRoomMode(false);
    this.wakeupRoom.enter(playBedAnimation, doorStartsOpen, panicAfterDeath);
    this.syncAttachedDynamicColliders();
    this.audio.setWakeupAudioMix(1.0, doorStartsOpen ? 0.55 : 0.0);
    if (playBedAnimation && panicAfterDeath) {
      this.audio.playPanicWakeupBreath();
    }
    this.player.toggleFlashlight(false);
    this.player.recursionScale = 1.0;
    const spawnPos = doorStartsOpen
      ? new THREE.Vector3(0, 0.04, 6.25)
      : this.wakeupRoom.standFeetPos.clone();
    this.player.teleportTo(spawnPos, doorStartsOpen ? Math.PI : -1.18, -0.04);
    this.player.isPlaying = !playBedAnimation;
    this.wakeupEyelidBlackout = playBedAnimation ? 1.0 : 0.0;
    this.lastSubzoneKey = '';
    this.updateSubzoneStatusQuiet(false);
    if (playBedAnimation) {
      this.showBannerText('КОМНАТА ПРОБУЖДЕНИЯ');
    }
  }

  /**
   * Real-time seamless cross-biome transition triggered when walking through hidden passages
   * or cross-biome Portal Doors #37 during exploration — ZERO loading screen!
   */
  private executeSeamlessBiomeTransition(
    targetTheme: WorldBiomeTheme,
    forcedStairwellVariant?: StairwellVariant
  ): void {
    const newSeed = Math.floor(Math.random() * 840000) + 3000;
    const variant = forcedStairwellVariant ?? pickStairwellVariantForSeed(newSeed);

    // Keep Wakeup Room quietly closed & docked at the new realm's origin rear doorway
    if (this.wakeupRoom?.isActive()) {
      this.wakeupRoom.closeDoorImmediate();
    }

    this.world.switchRealm(false, newSeed, 0, 2.35, targetTheme, variant);
    this.atmosphere.setWorldTheme(targetTheme, variant);
    this.audio.setWorldTheme(targetTheme);
    this.portalSystem?.resetForNewRealm();
    this.biomeAnomalies?.clear();
    this.lastAnnouncedBiomeAnomaly = '';
    this.player.teleportTo(new THREE.Vector3(0, 0.08, 2.1), 0, -0.03);
    this.player.veilMistPulse = Math.max(this.player.veilMistPulse, 0.55);
    this.audio.playPortalStepWhoosh();
    this.resetHazardsForWorldChange();
    this.syncAttachedDynamicColliders();
    this.syncF4ThemeLabel();
    this.lastSubzoneKey = '';
    this.lastBannerBiomeKey = '';
    this.updateSubzoneStatusQuiet(true);
  }

  private setupF4DebugMenu(): void {
    const modal = document.getElementById('f4-debug-modal');
    const closeBtn = document.getElementById('btn-f4-close');
    const spawnBtn = document.getElementById('btn-f4-spawn-recursion');
    const tpLandmarkBtn = document.getElementById('btn-f4-tp-landmark');
    const wakeupBtn = document.getElementById('btn-f4-wakeup-room');
    const statusEl = document.getElementById('f4-status-msg');
    if (!modal) return;

    closeBtn?.addEventListener('click', () => this.setF4DebugMenuOpen(false));

    wakeupBtn?.addEventListener('click', () => {
      if (!this.archiveReady) return;
      this.enterSovietWakeupRoom(true, true, false, true);
      if (statusEl) statusEl.textContent = 'Резкое пробуждение в Советской комнате (мир уже загружен за дверью)...';
      this.setF4DebugMenuOpen(false);
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-f4-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.archiveReady) return;
        const raw = btn.dataset.f4Theme;
        if (!isValidWorldTheme(raw)) return;
        this.teleportToBiomeTheme(raw);
        const pal = getWorldThemePalette(raw);
        if (statusEl) statusEl.textContent = `Телепортация в слой: ${pal.titleRu}`;
        this.setF4DebugMenuOpen(false);
      });
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-f4-stairwell]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.archiveReady) return;
        const raw = btn.dataset.f4Stairwell as StairwellVariant | undefined;
        if (
          raw !== 'ruined_overgrown' &&
          raw !== 'fresh_renovated' &&
          raw !== 'unfinished_concrete' &&
          raw !== 'burned_emergency'
        ) {
          return;
        }
        if (this.world.getWorldTheme() === 'stairwell') {
          this.world.setStairwellVariant(raw, this.player.position.x, this.player.position.y, this.player.position.z);
          this.atmosphere.setWorldTheme('stairwell', raw);
          this.portalSystem?.resetForNewRealm();
          this.biomeAnomalies?.clear();
          this.lastAnnouncedBiomeAnomaly = '';
          this.syncF4ThemeLabel();
          this.lastBannerBiomeKey = '';
          this.updateSubzoneStatusQuiet(true);
        } else {
          this.teleportToBiomeTheme('stairwell', raw);
        }
        const pal = getEffectiveWorldThemePalette('stairwell', raw);
        if (statusEl) statusEl.textContent = `Состояние Подъезда №37: ${pal.titleRu}`;
        this.setF4DebugMenuOpen(false);
      });
    });

    tpLandmarkBtn?.addEventListener('click', () => {
      if (!this.archiveReady) return;
      const anchor = this.world.findNearestLandmark(
        this.player.position.x,
        this.player.position.y,
        this.player.position.z
      );
      if (anchor) {
        this.player.teleportTo(new THREE.Vector3(anchor.x, anchor.y, anchor.z), 0, 0);
        this.world.updateAroundPlayer(anchor.x, anchor.y, anchor.z, true, 0, 0, 0);
        if (statusEl) statusEl.textContent = `Телепорт: ${anchor.labelRu}`;
        this.showBannerText(anchor.labelRu.toUpperCase());
        this.setF4DebugMenuOpen(false);
      } else if (statusEl) {
        statusEl.textContent = 'Поблизости нет ориентиров — выберите один из новых слоёв выше.';
      }
    });

    modal.querySelectorAll<HTMLButtonElement>('[data-f4-lib-zone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.archiveReady) return;
        const zone = btn.dataset.f4LibZone as keyof typeof LIBRARY_SUBZONE_COORDS | undefined;
        if (!zone || !(zone in LIBRARY_SUBZONE_COORDS)) return;
        const coords = LIBRARY_SUBZONE_COORDS[zone];
        this.player.teleportTo(new THREE.Vector3(coords.x, coords.y, coords.z), 0, 0);
        this.world.updateAroundPlayer(coords.x, coords.y, coords.z, true, 0, 0, 0);
        const nameEl = document.getElementById('f4-current-theme');
        if (statusEl) statusEl.textContent = `Телепортация в зону библиотеки: ${zone}`;
        this.showBannerText(`ЗОНА: ${zone.toUpperCase()}`);
        this.setF4DebugMenuOpen(false);
      });
    });

  }

  private syncF4ThemeLabel(): void {
    if (!this.world) return;
    const theme = this.world.getWorldTheme();
    const variant = this.world.getStairwellVariant();
    const pal = getEffectiveWorldThemePalette(theme, variant);
    const label = document.getElementById('f4-current-theme');
    if (label) label.textContent = pal.titleRu;
    document.querySelectorAll<HTMLButtonElement>('[data-f4-theme]').forEach((btn) => {
      btn.classList.toggle('active-theme', btn.dataset.f4Theme === theme);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-f4-stairwell]').forEach((btn) => {
      btn.classList.toggle('active-theme', theme === 'stairwell' && btn.dataset.f4Stairwell === variant);
    });
  }

  private toggleF4DebugMenu(): void {
    this.setF4DebugMenuOpen(!this.f4ModalOpen);
  }

  private setF4DebugMenuOpen(open: boolean): void {
    const modal = document.getElementById('f4-debug-modal');
    if (!modal) return;
    this.f4ModalOpen = open;
    modal.classList.toggle('hidden', !open);
    if (open) {
      this.syncF4ThemeLabel();
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    } else if (this.archiveReady && this.player.isPlaying) {
      try {
        this.renderer.domElement.requestPointerLock();
      } catch {
        // Browser may require explicit canvas click
      }
    }
  }

  private teleportToBiomeTheme(theme: WorldBiomeTheme, forcedVariant?: StairwellVariant): void {
    if (this.wakeupRoom?.isActive()) {
      this.wakeupRoom.closeDoorImmediate();
      this.player.isPlaying = true;
    }
    const newSeed = Math.floor(Math.random() * 800000) + 2000;
    const variant = forcedVariant ?? pickStairwellVariantForSeed(newSeed);
    this.world.switchRealm(false, newSeed, 0, 2.35, theme, variant);
    this.atmosphere.setWorldTheme(theme, variant);
    this.audio.setWorldTheme(theme);
    this.portalSystem?.resetForNewRealm();
    this.biomeAnomalies?.clear();
    this.lastAnnouncedBiomeAnomaly = '';
    this.player.teleportTo(new THREE.Vector3(0, 0.05, 2.35), 0, -0.04);
    this.resetHazardsForWorldChange();
    this.syncAttachedDynamicColliders();
    this.syncF4ThemeLabel();
    this.lastSubzoneKey = '';
    this.lastBannerBiomeKey = '';
    this.updateSubzoneStatusQuiet(true);
  }

  private resetYellowForWorldChange(): void {
    const room = this.coop.getStatusSnapshot().roomCode;
    if (this.yellowRoom !== room) {
      this.yellowRoom = room;
      this.yellow.reset();
      this.yellowWorld = '';
    }
    const key = `${this.world.getSeed()}:${this.world.getIsAlternateAbyssRealm()}`;
    if (this.yellowWorld !== key) {
      this.yellowWorld = key;
      this.yellow.changeWorld(key);
      this.yellowScan = 0;
    }
  }

  private publishYellow(): void {
    const status = this.coop.getStatusSnapshot();
    if (status.inRoom && status.isHost) {
      this.coop.publishWorldEvent('yellow_snapshot', { state: this.yellow.snapshot() });
      this.yellowBroadcast = 0;
    }
  }

  private tryYellowPickup(id: string, key: string): boolean {
    const player = this.coop.getIdentifiedPlayerLocations().find(p => p.id === id);
    if (!player || !isYellowShelf(key, this.world.getSeed()) || !this.world.isShelfAvailable(key) || !this.world.isClearItemShelf(key)) return false;
    const shelf = this.world.getShelfCollider(key);
    if (!shelf || shelf.canTip || shelf.topY > getTierCeilingY(getTierIndexAtY(shelf.topY)) - 1.1) return false;
    const x = (shelf.minX + shelf.maxX) * 0.5, z = (shelf.minZ + shelf.maxZ) * 0.5;
    if (Math.hypot(player.x - x, player.z - z) > 1.3 || Math.abs(player.y - shelf.topY) > 1.2) return false;
    if (!this.yellow.pickup(id, key)) return false;
    if (id === this.coop.getLocalPlayerId()) this.showBannerText('ЖЁЛТАЯ АНОМАЛИЯ · [G]');
    this.publishYellow();
    return true;
  }

  private useYellow(id: string): void {
    if (!this.yellow.use(id, this.coop.getIdentifiedPlayerLocations())) return;
    this.publishYellow();
  }

  private updateYellow(dt: number): void {
    this.resetYellowForWorldChange();
    this.yellow.advance(dt);
    const status = this.coop.getStatusSnapshot();
    const id = this.coop.getLocalPlayerId();
    if (!status.inRoom || status.isHost) {
      this.yellow.retainPlayers(status.inRoom ? status.roster.map(p => p.id) : [id]);
      this.yellowBroadcast += dt;
      if (this.yellowBroadcast >= 0.5) this.publishYellow();
    }
    const remaining = this.yellow.remaining(id);
    const hasYellowItem = this.yellow.hasItem(id);
    const yellowHidden = !hasYellowItem && remaining <= 0;
    if (yellowHidden !== this.hudLastYellowHidden) {
      this.hudLastYellowHidden = yellowHidden;
      this.statusYellow.classList.toggle('hidden', yellowHidden);
    }
    if (!yellowHidden) {
      const yellowText = hasYellowItem ? 'Аномалия [G]: ГОТОВА' : `Низкая гравитация: ${Math.ceil(remaining)} с`;
      if (yellowText !== this.hudLastYellowText) {
        this.hudLastYellowText = yellowText;
        this.statusYellow.textContent = yellowText;
      }
    }
    this.yellowScan -= dt;
    if (this.yellowScan > 0) return;
    this.yellowScan = 0.25;
    if (!this.player.isPlaying || this.player.phase === 'dead_blackout' || this.eyeTrial.isActive()) { this.yellowMesh.count = 0; return; }
    const p = this.player.position;
    this.world.queryNearbyColliders(p.x, p.z, this.yellowColliders, 22, p.y - 8.5, p.y + 8.5);
    const dummy = this.scratchYellowDummy;
    let count = 0;
    for (const shelf of this.yellowColliders) {
      const key = shelf.cellKey;
      if (!key || shelf.canTip || !isYellowShelf(key, this.world.getSeed()) || !this.world.isClearItemShelf(key) || this.yellow.isConsumed(key) ||
          shelf.topY > getTierCeilingY(getTierIndexAtY(shelf.topY)) - 1.1 || Math.abs(p.y - shelf.topY) > 8) continue;
      const x = (shelf.minX + shelf.maxX) * 0.5, z = (shelf.minZ + shelf.maxZ) * 0.5;
      if (count < 48) {
        dummy.position.set(x, shelf.topY + 0.48, z);
        dummy.rotation.set(0.4, this.elapsed * 0.6, 0.25);
        dummy.updateMatrix();
        this.yellowMesh.setMatrixAt(count++, dummy.matrix);
      }
      if (!this.yellow.hasItem(id) && Math.hypot(p.x - x, p.z - z) <= 1.2 && Math.abs(p.y - shelf.topY) <= 1 && this.elapsed - this.yellowRequestAt > 1) {
        this.yellowRequestAt = this.elapsed;
        if (!status.inRoom || status.isHost) this.tryYellowPickup(id, key);
        else this.coop.requestWorldAction('yellow_pickup', { key });
      }
    }
    this.yellowMesh.count = count;
    if (count > 0) {
      this.yellowMesh.instanceMatrix.clearUpdateRanges();
      this.yellowMesh.instanceMatrix.addUpdateRange(0, count * 16);
      this.yellowMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private syncRecordAudio(event: Readonly<RecordEvent> | null): void {
    const key = event && !this.eyeTrial.isActive() ? `${this.lastHazardWorld}:${event.id}:${event.shelfKey}:${event.track}` : '';
    if (key === this.recordAudioKey) return;
    this.recordAudioKey = key;
    const generation = ++this.recordAudioGeneration;
    this.recordAudio?.stopFast();
    this.recordAudio = null;
    if (!event || !key) return;
    void this.audio.playRecordPlayer(RECORD_TRACKS[event.track], event.x, event.y + 0.3, event.z, event.age).then(handle => {
      if (generation !== this.recordAudioGeneration) { handle?.stopFast(); return; }
      this.recordAudio = handle;
    });
  }

  private updateEcho(dt: number): void {
    const status = this.coop.getStatusSnapshot();
    const authoritative = !status.inRoom || status.isHost;
    const players = this.coop.getSharedPlayerLocations();
    const result = this.echo.advance(players.length ? dt : 0, authoritative, () => {
      for (const p of players) {
        const site = this.world.findEchoShelfNear(p.x, p.y, p.z);
        if (site) return site;
      }
      return null;
    });
    const event = this.echo.getEvent();
    this.world.markedEchoShelf = event && !event.fallen ? event.shelfKey : null;
    if (result === 'fall' && event) {
      const shelf = this.world.getShelfCollider(event.shelfKey);
      if (shelf?.canTip) this.world.tryTriggerShelfTip(shelf, true);
    }
    if (status.inRoom && status.isHost) {
      this.echoBroadcastTimer += dt;
      if (result || this.echoBroadcastTimer >= 0.5) {
        this.echoBroadcastTimer = 0;
        this.coop.publishWorldEvent('echo_snapshot', { state: this.echo.snapshot() });
      }
    }
    if (this.eyeTrial.isActive() || !this.player.isPlaying || !event) return;
    if (this.echoWarningId !== event.id) {
      this.echoWarningId = event.id;
      if (event.age < 4) {
        const blocked = this.world.computeAcousticOcclusion(this.camera.position.x, this.camera.position.y, this.camera.position.z,
          event.x, event.y + 1.5, event.z) > 0;
        this.audio.playSpatialPresenceCue('corner_retreat', event.x, event.y + 1.5, event.z, blocked);
      }
    }
    if (event.triggeredAt !== null && this.echoTriggerId !== event.id) {
      this.echoTriggerId = event.id;
      if (event.age - event.triggeredAt < 3) this.audio.playRemotePlayerAction3D('step_walk', 'wood', event.x, event.y + 0.35, event.z);
    }
  }

  private updateRecordEvent(dt: number): void {
    const status = this.coop.getStatusSnapshot();
    const authoritative = !status.inRoom || status.isHost;
    const positions = this.coop.getSharedPlayerLocations().filter(p => Math.abs(p.x) < 10000 && Math.abs(p.z) < 10000);
    const anchor = positions[0];
    const changed = this.recordDirector.advance(positions.length ? dt : 0, authoritative,
      anchor ? () => this.world.findRecordSiteNear(anchor.x, anchor.y, anchor.z) : undefined);
    if (status.inRoom && status.isHost) {
      this.recordBroadcastTimer += dt;
      if (changed || this.recordBroadcastTimer >= 0.5) {
        this.recordBroadcastTimer = 0;
        this.coop.publishWorldEvent('record_snapshot', { state: this.recordDirector.snapshot() });
      }
    }
    const event = this.recordDirector.getEvent();
    this.recordVisuals.update(event, this.camera, !this.eyeTrial.isActive());
    this.syncRecordAudio(event);
    if (event && this.recordAudio && (this.recordOcclusionTimer -= dt) <= 0) {
      this.recordOcclusionTimer = 0.5;
      this.recordAudio.setOccluded(this.world.computeAcousticOcclusion(this.camera.position.x, this.camera.position.y,
        this.camera.position.z, event.x, event.y + 0.3, event.z) > 0);
    }
    if (this.eyeTrial.isActive()) return;
    if (!this.player.isPlaying || this.player.phase === 'dead_blackout') {
      this.eye.reset(); this.player.gazeTarget = null; this.captureLocation = null; return;
    }
    const target = event ? this.recordVisuals.eyePosition(event) : null;
    const looking = !!target && isLookingAtEye(this.camera, target) &&
      this.world.computeAcousticOcclusion(this.camera.position.x, this.camera.position.y, this.camera.position.z,
        target.x, target.y, target.z) === 0;
    const previous = this.eye.getPhase();
    const transition = this.eye.update(dt, !!event, looking);
    if (transition === 'captured' && target) {
      this.captureLocation = { position: this.player.position.clone(), yaw: this.player.yaw, pitch: this.player.pitch };
      this.player.gazeTarget = target;
      this.showBannerText('СОПРОТИВЛЯЙТЕСЬ ВЗГЛЯДУ · ДВИГАЙТЕ МЫШЬЮ');
    } else if (transition === 'trial' && this.captureLocation) {
      this.eyeTrial.start(this.captureLocation);
      this.captureLocation = null;
      this.syncRecordAudio(null);
      this.showBannerText('ИСПЫТАНИЕ');
    } else if (previous !== 'captured' && this.eye.getPhase() !== 'captured') {
      this.player.gazeTarget = null;
    }
  }

  private updateHazards(dt: number): void {
    if (this.wakeupRoom?.isActive() && this.wakeupRoom.isPlayerInsideRoom(this.player.position)) {
      this.spatialWarnings.reset();
      this.player.setHazardEffects({ windX: 0, windZ: 0, speedScale: 1, gravityScale: 1, mist: 0 });
      return;
    }
    this.resetHazardsForWorldChange();
    // Ceiling collapse (MajorCollapse) completely disabled in v1.3 — zero collapse events or debris!
    this.updateEcho(dt);
    this.updateRecordEvent(dt);
    const { x, y, z } = this.player.position;
    const trialWind = this.eyeTrial.update(dt);
    const effects = this.hazardEffectsScratch;
    effects.windX = trialWind.windX;
    effects.windZ = trialWind.windZ;
    effects.speedScale = 1;
    effects.gravityScale = 1;
    effects.mist = 0;
    const fields = this.eyeTrial.isActive()
      ? (this.frameSpatialFields.length = 0, this.frameSpatialFields)
      : nearbySpatialFields(x, y, z, this.world.getSeed(), true, this.frameSpatialFields);
    this.frameSpatialFields = fields;
    this.frameSpatialOrigin.set(x, y, z);
    if (this.player.isPlaying && this.player.phase !== 'dead_blackout') {
      for (const field of this.spatialWarnings.update(fields, x, y, z)) {
        const cue = field.kind === 'breath' ? 'behind_breath' : field.kind === 'frozen_time' ? 'corner_whisper' : 'corner_retreat';
        const blocked = this.world.computeAcousticOcclusion(x, y + 1.6, z, field.x, field.y + 1, field.z) > 0;
        this.audio.playSpatialPresenceCue(cue, field.x, field.y + 1, field.z, blocked);
      }
    } else this.spatialWarnings.reset();
    for (const field of fields) {
      if (Math.hypot(x - field.x, z - field.z) < 5 &&
          this.world.computeAcousticOcclusion(x, y + 1.6, z, field.x, field.y + 0.6, field.z) > 0) continue;
      // Переиспользуем scratch эффект вместо аллокации нового объекта каждый кадр (GC паузы!)
      this.spatialEffectScratch.windX = 0;
      this.spatialEffectScratch.windZ = 0;
      this.spatialEffectScratch.gravityScale = 1;
      this.spatialEffectScratch.speedScale = 1;
      this.spatialEffectScratch.mist = 0;
      spatialFieldEffect(field, x, y, z, this.spatialEffectScratch);
      effects.windX += this.spatialEffectScratch.windX;
      effects.windZ += this.spatialEffectScratch.windZ;
      if (this.spatialEffectScratch.gravityScale < 0) effects.gravityScale = this.spatialEffectScratch.gravityScale;
      effects.speedScale = Math.min(effects.speedScale, this.spatialEffectScratch.speedScale);
      effects.mist = Math.max(effects.mist, this.spatialEffectScratch.mist);
    }
    if (this.yellow.remaining(this.coop.getLocalPlayerId()) > 0 && effects.gravityScale > 0) effects.gravityScale *= YELLOW_GRAVITY;
    this.player.setHazardEffects(effects);
    this.coop.voice.setFrozenTime(this.player.isPlaying && effects.speedScale < 1);
  }

  private animate(): void {
    requestAnimationFrame(this.animate);

    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    if (!this.archiveReady) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.updateYellow(dt);
    this.updateHazards(dt);

    // Physically attached Soviet Wakeup Room (docked behind z = 5.20 of the pre-generated biome!)
    const wakeupAttached = this.wakeupRoom?.isActive() ?? false;
    const playerInsideBedroom = wakeupAttached && this.wakeupRoom.isPlayerInsideRoom(this.player.position);
    let closedInsideBedroom = playerInsideBedroom && !this.wakeupRoom.isDoorOpen() && !this.wakeupRoom.isDoorOpening();

    if (wakeupAttached) {
      const wakeStep = this.wakeupRoom.update(dt, this.elapsed, this.player.position);
      // wakeStep.audioMix — scratch-объект SovietWakeupRoom, копируем значения сразу!
      const wmRoomGain = wakeStep.audioMix.roomGain;
      const wmWorldGain = wakeStep.audioMix.worldGain;
      closedInsideBedroom = wakeStep.audioMix.playerInside && wmWorldGain < 0.04;
      if (wakeStep.justAutoClosedDoor) {
        this.audio.playDoorClose();
      }
      if (wakeStep.justSteppedOutIntoWorld) {
        this.updateSubzoneStatusQuiet(true);
      }
      if (wakeStep.pose.active) {
        this.wakeupEyelidBlackout = Math.max(0, 1 - wakeStep.pose.eyelidOpen);
        this.camera.position.copy(wakeStep.pose.eyePos);
        this.camera.rotation.set(wakeStep.pose.pitch, wakeStep.pose.yaw, wakeStep.pose.roll, 'YXZ');
      } else {
        this.wakeupEyelidBlackout = Math.max(0, this.wakeupEyelidBlackout - dt * 4.5);
        if (wakeStep.pose.justFinishedStandup) {
          this.player.teleportTo(
            wakeStep.pose.standFeetPos.clone(),
            wakeStep.pose.standYaw,
            wakeStep.pose.standPitch
          );
          this.player.isPlaying = true;
        }
      }
      this.audio.setWakeupAudioMix(wmRoomGain, wmWorldGain);
    } else {
      this.wakeupEyelidBlackout = 0;
      this.audio.setWakeupAudioMix(0.0, 1.0);
    }

    // Keep live colliders from SovietWakeupRoom (door leaf open/closed) + PortalSystem (elevator doors) synced
    this.syncAttachedDynamicColliders();

    if (this.player.isPlaying) {
      this.player.update(dt);
      this.world.updateAroundPlayer(
        this.player.position.x,
        this.player.position.y,
        this.player.position.z,
        false,
        this.player.velocity.x,
        this.player.velocity.z,
        this.player.yaw
      );

      if (this.player.phase !== 'dead_blackout' && !this.eyeTrial.isActive()) {
        this.updateSubzoneStatusQuiet(false);
      }
    } else if (!wakeupAttached || !this.wakeupRoom.isWakeupAnimationPlaying()) {
      if (this.world.getPendingChunkCount() > 0) {
        this.world.updateAroundPlayer(
          this.player.position.x,
          this.player.position.y,
          this.player.position.z,
          false,
          0,
          0,
          this.player.yaw
        );
      }
      const idleBaseY = this.player.position.y;
      this.camera.position.set(
        this.player.position.x + Math.sin(this.elapsed * 0.32) * 0.06,
        idleBaseY + 1.70 + Math.cos(this.elapsed * 0.45) * 0.025,
        this.player.position.z
      );
      this.camera.rotation.set(
        -0.03 + Math.sin(this.elapsed * 0.25) * 0.01,
        this.player.yaw + Math.sin(this.elapsed * 0.18) * 0.02,
        0,
        'YXZ'
      );
    }

    // Portal Doors #37 (live 512x512 RTT), Working Elevators (4 Stairwell variants), & Hidden Cross-Biome Transitions
    const avatarState = this.avatarStateScratch;
    avatarState.skinId = this.coop.getLocalModelId();
    avatarState.animState = this.player.getAnimState();
    avatarState.flashlightOn = this.player.flashlightOn;
    avatarState.pitch = this.player.pitch;
    avatarState.vx = this.player.velocity.x;
    avatarState.vy = this.player.velocity.y;
    avatarState.vz = this.player.velocity.z;
    if (this.portalSystem && !closedInsideBedroom) {
      this.portalSystem.syncWithWorldAnchors(
        this.player.position,
        this.world.getPortalDoors(),
        this.world.getElevators()
      );
    }
    const portalStep =
      this.portalSystem && this.player.isPlaying && !playerInsideBedroom && !this.eyeTrial.isActive()
        ? this.portalSystem.update(
            dt,
            this.elapsed,
            this.player.position,
            this.player.yaw,
            this.camera,
            this.world.getStairwellVariant(),
            this.world.getBiomeTransitions(),
            this.renderer,
            avatarState,
            this.wakeupRoom?.group
          )
        : null;

    if (portalStep) {
      if (portalStep.elevatorRideShake > 0.0005) {
        const amp = portalStep.elevatorRideShake;
        this.camera.position.x += Math.sin(this.elapsed * 43.0) * amp;
        this.camera.position.y += Math.cos(this.elapsed * 61.0) * amp * 1.4;
      }
      if (portalStep.playSound === 'door_open') this.audio.playDoorCreak();
      else if (portalStep.playSound === 'door_close') this.audio.playDoorClose();
      else if (portalStep.playSound === 'elevator_bell') {
        this.audio.playElevatorBell();
        if (this.pendingElevatorVariantBanner) {
          this.showBannerText(this.pendingElevatorVariantBanner);
          this.pendingElevatorVariantBanner = null;
        }
      } else if (portalStep.playSound === 'elevator_hum') this.audio.playElevatorRideHum(2.8);
      else if (portalStep.playSound === 'portal_whoosh') this.audio.playPortalStepWhoosh();

      if (portalStep.elevatorShiftVariant) {
        const nextVar = portalStep.elevatorShiftVariant;
        this.world.setStairwellVariant(
          nextVar,
          this.player.position.x,
          this.player.position.y,
          this.player.position.z
        );
        this.atmosphere.setWorldTheme('stairwell', nextVar);
        this.biomeAnomalies?.clear();
        this.lastAnnouncedBiomeAnomaly = '';
        this.syncF4ThemeLabel();
        const pal = getEffectiveWorldThemePalette('stairwell', nextVar);
        this.pendingElevatorVariantBanner = pal.titleRu;
        this.lastSubzoneKey = '';
      }
      if (portalStep.enterWakeupRoom) {
        this.audio.playPortalStepWhoosh();
        this.enterSovietWakeupRoom(false, false, true);
      } else if (portalStep.transitionToBiome) {
        this.executeSeamlessBiomeTransition(portalStep.transitionToBiome.theme);
      } else if (portalStep.teleportTo) {
        this.player.teleportTo(portalStep.teleportTo.pos, portalStep.teleportTo.yaw, portalStep.teleportTo.pitch);
        this.world.updateAroundPlayer(
          portalStep.teleportTo.pos.x,
          portalStep.teleportTo.pos.y,
          portalStep.teleportTo.pos.z,
          true,
          0,
          0,
          portalStep.teleportTo.yaw
        );
        this.player.veilMistPulse = Math.max(this.player.veilMistPulse, 0.28);
      }
    }

    // Sync & animate all 16 unique live 3D thematic biome anomalies across loaded chunks!
    if (this.biomeAnomalies) {
      this.biomeAnomalySyncTimer -= dt;
      if (this.biomeAnomalySyncTimer <= 0) {
        this.biomeAnomalySyncTimer = 0.45;
        this.biomeAnomalies.syncAnomalies(this.world.getLoadedBiomeAnomalies());
      }
      const anomFx = this.biomeAnomalies.update(this.elapsed, this.player.position);
      if (this.player.isPlaying && this.player.phase === 'normal') {
        if (anomFx.updraftAccel > 0.05) {
          this.player.velocity.y = Math.min(7.5, this.player.velocity.y + anomFx.updraftAccel * dt);
        } else if (anomFx.gravityScale < 0.98 && !this.player.isGrounded()) {
          // Gentle low-G cushion counteracting part of gravity inside floating anomalies
          const relief = (1.0 - anomFx.gravityScale) * 18.0;
          this.player.velocity.y += relief * dt;
        }
        if (anomFx.activeLabelRu && anomFx.activeLabelRu !== this.lastAnnouncedBiomeAnomaly) {
          this.lastAnnouncedBiomeAnomaly = anomFx.activeLabelRu;
          this.showBannerText(`АНОМАЛИЯ · ${anomFx.activeLabelRu.toUpperCase()}`);
        } else if (!anomFx.activeLabelRu && this.lastAnnouncedBiomeAnomaly) {
          this.lastAnnouncedBiomeAnomaly = '';
        }
      }
    }

    // Update 3D spatial listener orientation every frame for true HRTF head-tracking!
    this.listenerFwdScratch.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.listenerUpScratch.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.audio.updateListener(
      this.camera.position.x,
      this.camera.position.y,
      this.camera.position.z,
      this.listenerFwdScratch.x,
      this.listenerFwdScratch.y,
      this.listenerFwdScratch.z,
      this.listenerUpScratch.x,
      this.listenerUpScratch.y,
      this.listenerUpScratch.z
    );

    // Update Co-op 4-player sync, 3D avatars, and acoustic voice chat
    this.coop.update(dt);
    if (this.player.isPlaying) {
      this.updateVoiceHudBadge();
    }

    const horizSpeed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    this.presence.update(
      dt,
      this.camera,
      horizSpeed,
      this.player.flashlightOn,
      !playerInsideBedroom && this.player.isPlaying && this.player.phase !== 'dead_blackout',
      this.player.yaw
    );
    this.player.setPresenceLightMultiplier(this.presence.getFlashlightMultiplier());

    // Update water flashlight reflection uniform every frame (zero extra draw calls!)
    this.world.setFlashlightWaterUniforms(
      this.camera.position,
      this.listenerFwdScratch,
      this.player.isPlaying && this.player.flashlightOn
    );

    // A host pausing its own controls must not freeze shared world physics for guests.
    const worldDt = this.player.isPlaying || this.coop.getStatusSnapshot().inRoom ? dt : 0;
    const nearestLampDist = closedInsideBedroom ? 6.0 : this.world.updatePerFrame(this.camera, this.elapsed, worldDt);
    // Прекомпиляция шейдеров новых регионов — 1 группа за кадр, чтобы первый рендер не вызывал фриз!
    if (this.world) {
      this.world.compileShaders(this.renderer, this.camera);
    }
    const downwardSpeed = Math.max(0, -this.player.velocity.y);
    const desolationBlend = playerInsideBedroom
      ? 0
      : this.world.getDesolationFactorAtWorldPos(
          this.camera.position.x, this.camera.position.y, this.camera.position.z
        );
    this.audio.update(dt, nearestLampDist, this.player.isPlaying ? downwardSpeed : 0, desolationBlend);

    if (this.player.isPlaying && !this.hudHidden) {
      const canMantle = !playerInsideBedroom && this.player.canMantleAhead();
      this.scratchCamDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      // Переиспользуем scratch-хинты вместо аллокации новых объектов каждый кадр (GC паузы!)
      this.wakeHintScratch.kind = null;
      this.wakeHintScratch.text = '';
      const wakeHint = wakeupAttached
        ? this.wakeupRoom.queryInteractionHint(this.player.position, this.camera)
        : this.wakeHintScratch;
      this.portalHintScratch.kind = null;
      this.portalHintScratch.text = '';
      const portalHint =
        wakeHint.kind === null && this.portalSystem && !playerInsideBedroom
          ? this.portalSystem.queryHint(this.player.position, this.camera)
          : this.portalHintScratch;
      const plaque =
        wakeHint.kind === null && portalHint.kind === null && !playerInsideBedroom
          ? this.world.findFocusedPlaque(this.camera.position, this.scratchCamDir)
          : null;

      const reticleInteractive = canMantle || plaque !== null || wakeHint.kind !== null || portalHint.kind !== null;
      if (reticleInteractive !== this.hudLastReticleInteractive) {
        this.hudLastReticleInteractive = reticleInteractive;
        this.reticle.classList.toggle('interactive', reticleInteractive);
      }
      const mantleHidden = !canMantle;
      if (mantleHidden !== this.hudLastMantleHidden) {
        this.hudLastMantleHidden = mantleHidden;
        this.mantleHint.classList.toggle('hidden', mantleHidden);
      }

      const showCaption =
        (plaque !== null || wakeHint.kind !== null || portalHint.kind !== null) &&
        this.player.phase === 'normal';
      if (showCaption !== this.hudLastPlaqueVisible) {
        this.hudLastPlaqueVisible = showCaption;
        this.plaqueCaption.classList.toggle('hidden', !showCaption);
      }
      if (showCaption) {
        const codeTxt =
          wakeHint.kind !== null
            ? wakeHint.text
            : portalHint.kind !== null
              ? portalHint.text
              : plaque!.codeText;
        const subTxt =
          wakeHint.kind === 'door'
            ? (this.wakeupRoom.isDoorOpen() ? 'Прикрыть дверь комнаты' : 'Открыть дверь в слой сна')
            : wakeHint.kind === 'window'
              ? (this.wakeupRoom.isWindowSecretRevealed()
                  ? 'Рисунок меняется каждый раз, когда смотришь слишком долго'
                  : 'Нарисовано цветными карандашами прямо на обоях')
              : portalHint.kind === 'portal_door'
                ? 'Дверь №37 — за порогом видна другая часть пространства'
                : portalHint.kind === 'elevator_call'
                  ? 'Вызвать лифт на этот этаж'
                  : portalHint.kind === 'elevator_ride'
                    ? 'Створки закроются, а подъезд за ними изменится'
                    : portalHint.kind === 'biome_transition'
                      ? 'Скрытый переход в другой слой гигаструктуры'
                      : plaque!.subText;
        if (codeTxt !== this.hudLastPlaqueCode) {
          this.hudLastPlaqueCode = codeTxt;
          this.plaqueCode.textContent = codeTxt;
        }
        if (subTxt !== this.hudLastPlaqueSub) {
          this.hudLastPlaqueSub = subTxt;
          this.plaqueSub.textContent = subTxt;
        }
        // Show "[E] ВЗЯТЬ ЗАПИСКУ · [J] ЖУРНАЛ" STRICTLY for collectible plaques/notes — never on elevators, doors or transitions!
        const isCollectibleNote = wakeHint.kind === null && portalHint.kind === null && plaque !== null;
        this.plaqueNoteHint?.classList.toggle('hidden', !isCollectibleNote);
      }

      const cycleText = `СОН ${toRoman(this.player.cycleCount)}`;
      if (cycleText !== this.hudLastCycleText) {
        this.hudLastCycleText = cycleText;
        this.statusCycle.textContent = cycleText;
      }
      const distMeters = Math.round(this.player.maxDistanceMeters);
      if (distMeters !== this.hudLastDistMeters) {
        this.hudLastDistMeters = distMeters;
        this.statusDist.textContent = `${distMeters} м от входа`;
      }
    }

    const chamberAnomaly = this.eyeTrial.isActive()
      ? this.chamberAnomalyScratch
      : this.world.getAnomalyChamberDistortion(this.camera);
    this.chamberAnomalyScratch.strength = chamberAnomaly.strength;
    this.chamberAnomalyScratch.ndcX = chamberAnomaly.ndcX;
    this.chamberAnomalyScratch.ndcY = chamberAnomaly.ndcY;
    let anomaly = this.anomalyScratch;
    anomaly.active = chamberAnomaly.strength > 0;
    anomaly.strength = chamberAnomaly.strength;
    anomaly.uvX = chamberAnomaly.ndcX;
    anomaly.uvY = chamberAnomaly.ndcY;
    anomaly.radius = 0.25;
    // Reuse this frame's spatial fields from updateHazards unless the player teleported > 1m during player.update().
    const visibleFields = this.eyeTrial.isActive()
      ? (this.frameSpatialFields.length = 0, this.frameSpatialFields)
      : this.player.position.distanceToSquared(this.frameSpatialOrigin) <= 1.0
        ? this.frameSpatialFields
        : nearbySpatialFields(this.player.position.x, this.player.position.y, this.player.position.z, this.world.getSeed(), true, this.frameSpatialFields);
    if (visibleFields.length > 0) {
      this.camera.getWorldDirection(this.scratchCamDir);
      for (const field of visibleFields) {
        this.scratchFieldPoint.set(field.x, field.y + 1.5, field.z);
        const distance = this.scratchFieldPoint.distanceTo(this.camera.position);
        this.scratchFieldDir.copy(this.scratchFieldPoint).sub(this.camera.position).normalize();
        if (this.scratchFieldDir.dot(this.scratchCamDir) <= 0.15 ||
            this.world.computeAcousticOcclusion(this.camera.position.x, this.camera.position.y, this.camera.position.z,
              this.scratchFieldPoint.x, this.scratchFieldPoint.y, this.scratchFieldPoint.z) > 0) continue;
        this.scratchFieldPoint.project(this.camera);
        const strength = Math.max(0, 1 - distance / 18) * 0.9;
        if (strength > anomaly.strength && Math.abs(this.scratchFieldPoint.x) < 1.5 && Math.abs(this.scratchFieldPoint.y) < 1.5) {
          this.anomalyActiveScratch.active = true;
          this.anomalyActiveScratch.strength = strength;
          this.anomalyActiveScratch.uvX = this.scratchFieldPoint.x * 0.5 + 0.5;
          this.anomalyActiveScratch.uvY = this.scratchFieldPoint.y * 0.5 + 0.5;
          this.anomalyActiveScratch.radius = THREE.MathUtils.clamp(4 / Math.max(distance, 1), 0.08, 0.4);
          anomaly = this.anomalyActiveScratch;
        }
      }
    }

    // Recursion anomaly removed — default state (no recursion effects)
    // recStateScratch переиспользуется каждый кадр — нет аллокации в animate()
    const recState = this.recStateScratch;
    recState.playerScale = 1.0;
    recState.inRecursion = false;
    recState.recursionDepth = 0;
    recState.anomalyCenter = null;
    recState.cycleReturnPos = null;
    recState.justCollapsed = false;
    recState.crtCollapse.active = false;
    recState.crtCollapse.uvX = 0.5;
    recState.crtCollapse.uvY = 0.5;
    recState.crtCollapse.progress = 0;
    recState.nearestActiveDist = Infinity;
    this.player.recursionScale = recState.playerScale;

    // Underwater low-pass filter & ambient waterfall sound
    this.audio.setUnderwaterState(!playerInsideBedroom && this.player.isPlaying && this.player.isUnderwater);
    const wfDist = closedInsideBedroom
      ? Infinity
      : this.world.getNearestWaterfallDistance(
          this.player.position.x,
          this.player.position.y,
          this.player.position.z
        );
    this.audio.setWaterfallProximity(
      !closedInsideBedroom && this.player.isPlaying && wfDist < 28 ? Math.max(0, 1 - wfDist / 28) : 0
    );

    this.atmosphere.setWorldTheme(this.world.getWorldTheme(), this.world.getStairwellVariant());
    this.flashlightBounce.update(dt, this.camera, !closedInsideBedroom && this.player.isPlaying && this.player.flashlightOn && !this.performanceMode);
    const effectiveBlackout = Math.max(this.player.blackoutProgress, this.wakeupEyelidBlackout);
    this.atmosphere.updateAndRender(
      dt,
      this.elapsed,
      this.camera.position,
      downwardSpeed,
      this.player.veilMistPulse,
      this.player.impactFlash,
      effectiveBlackout,
      playerInsideBedroom ? 0 : this.presence.getDreadLevel(),
      this.anomalyBedroomScratch,
      desolationBlend,
      this.player.isPlaying && this.player.flashlightOn,
      this.player.isPlaying,
      !playerInsideBedroom && this.player.isPlaying && this.player.isUnderwater,
      recState.crtCollapse
    );
  }
}

new LiminalLibraryGame();
