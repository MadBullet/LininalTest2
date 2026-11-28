import './style.css';
import * as THREE from 'three';
import { createLibraryTextures } from './graphics/ProceduralTextures';
import { SECTOR_NAMES_RU, SectorKind, WorldGenerator } from './world/WorldGenerator';
import { AudioEngine } from './audio/AudioEngine';
import { PlayerController } from './player/PlayerController';
import { AtmosphereAndPost } from './graphics/AtmosphereAndPost';

function toRoman(num: number): string {
  const romans: Array<[number, string]> = [
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = Math.max(1, Math.floor(num));
  let res = '';
  for (const [val, sym] of romans) {
    while (n >= val) {
      res += sym;
      n -= val;
    }
  }
  return res;
}

class LiminalLibraryGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private audio: AudioEngine;
  private world: WorldGenerator;
  private player: PlayerController;
  private atmosphere: AtmosphereAndPost;

  private clock = new THREE.Clock();
  private elapsed = 0;
  private hudHidden = false;
  private currentSector: SectorKind = 'threshold';
  private bannerHideTimeout: number | null = null;

  // UI elements
  private menuOverlay = document.getElementById('menu-overlay')!;
  private playBtn = document.getElementById('play-btn') as HTMLButtonElement;
  private hud = document.getElementById('hud')!;
  private reticle = document.getElementById('reticle')!;
  private mantleHint = document.getElementById('mantle-hint')!;
  private sectorBanner = document.getElementById('sector-banner')!;
  private sectorBannerText = document.getElementById('sector-banner-text')!;
  private plaqueCaption = document.getElementById('plaque-caption')!;
  private plaqueCode = document.getElementById('plaque-code')!;
  private plaqueSub = document.getElementById('plaque-sub')!;
  private statusCycle = document.getElementById('status-cycle')!;
  private statusSector = document.getElementById('status-sector')!;
  private statusDist = document.getElementById('status-dist')!;
  private statusFlashlight = document.getElementById('status-flashlight')!;
  private deathOverlay = document.getElementById('death-overlay')!;
  private deathStats = document.getElementById('death-stats')!;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#4a3e33', 0.0115);

    this.camera = new THREE.PerspectiveCamera(
      73,
      window.innerWidth / window.innerHeight,
      0.08,
      500
    );

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const textures = createLibraryTextures(maxAniso);

    this.audio = new AudioEngine();
    this.world = new WorldGenerator(this.scene, textures, 1337);
    this.player = new PlayerController(this.camera, this.scene, this.world, this.audio);
    this.atmosphere = new AtmosphereAndPost(this.renderer, this.scene, this.camera, textures);

    this.setupUI();
    this.setupResize();

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
  }

  private showSectorBanner(sector: SectorKind): void {
    const label = SECTOR_NAMES_RU[sector];
    this.statusSector.textContent = label;
    this.sectorBannerText.textContent = label;
    this.sectorBanner.classList.remove('hidden');
    requestAnimationFrame(() => {
      this.sectorBanner.classList.add('visible');
    });

    if (this.bannerHideTimeout !== null) {
      window.clearTimeout(this.bannerHideTimeout);
    }
    this.bannerHideTimeout = window.setTimeout(() => {
      this.sectorBanner.classList.remove('visible');
    }, 3200);
  }

  private setupUI(): void {
    const enterGame = () => {
      this.audio.init();
      this.player.isPlaying = true;
      this.menuOverlay.classList.add('hidden');
      if (!this.hudHidden) {
        this.hud.classList.remove('hidden');
      }
      this.playBtn.textContent = 'ПРОДОЛЖИТЬ СОН';

      try {
        const req = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (req && typeof req.catch === 'function') {
          req.catch(() => {});
        }
      } catch {
        // Fallback active
      }
    };

    const pauseGame = () => {
      this.player.isPlaying = false;
      this.menuOverlay.classList.remove('hidden');
      this.hud.classList.add('hidden');
    };

    this.playBtn.addEventListener('click', enterGame);

    this.canvas.addEventListener('click', () => {
      if (this.player.isPlaying && !document.pointerLockElement) {
        try {
          const req = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
          req?.catch?.(() => {});
        } catch {
          // Fallback active
        }
      }
    });

    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.player.isPlaying) {
        pauseGame();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.player.isPlaying && !document.pointerLockElement) {
        pauseGame();
      }
      if (e.code === 'KeyH' && this.player.isPlaying) {
        this.hudHidden = !this.hudHidden;
        this.hud.classList.toggle('hidden', this.hudHidden);
      }
    });

    const sensSlider = document.getElementById('sens-slider') as HTMLInputElement;
    sensSlider.addEventListener('input', () => {
      this.player.sensitivity = parseFloat(sensSlider.value) * 0.001;
    });

    const volSlider = document.getElementById('vol-slider') as HTMLInputElement;
    volSlider.addEventListener('input', () => {
      this.audio.setVolume(parseFloat(volSlider.value));
    });

    const expSlider = document.getElementById('exp-slider') as HTMLInputElement;
    expSlider.addEventListener('input', () => {
      this.renderer.toneMappingExposure = parseFloat(expSlider.value);
    });

    const fogSlider = document.getElementById('fog-slider') as HTMLInputElement;
    fogSlider.addEventListener('input', () => {
      const d = parseFloat(fogSlider.value);
      this.world.fogUniforms.uFogDensity.value = d;
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.density = d;
      }
    });

    this.player.onFlashlightChanged = (on) => {
      this.statusFlashlight.textContent = on ? 'Фонарик: вкл [F]' : 'Фонарик: выкл [F]';
    };

    this.player.onDeathOverlayUpdate = (visible, distMeters, cycle) => {
      this.deathOverlay.classList.toggle('hidden', !visible);
      if (visible) {
        this.deathStats.textContent = `Сон ${toRoman(cycle)} завершён · Углубление от входа: ${distMeters} м`;
      } else {
        this.currentSector = 'threshold';
        this.statusSector.textContent = SECTOR_NAMES_RU.threshold;
      }
      this.statusCycle.textContent = `СОН ${toRoman(this.player.cycleCount)}`;
    };
  }

  private setupResize(): void {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.atmosphere.setSize(w, h);
    });
  }

  private animate(): void {
    requestAnimationFrame(this.animate);

    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    if (this.player.isPlaying) {
      this.player.update(dt);
      this.world.updateAroundPlayer(this.player.position.x, this.player.position.z);

      if (this.player.phase === 'normal') {
        const sec = this.world.getSectorAtWorldPos(this.player.position.x, this.player.position.z);
        if (sec !== this.currentSector) {
          this.currentSector = sec;
          this.showSectorBanner(sec);
        }
      }
    } else {
      this.camera.position.set(
        Math.sin(this.elapsed * 0.32) * 0.06,
        1.70 + Math.cos(this.elapsed * 0.45) * 0.025,
        2.35
      );
      this.camera.rotation.set(
        -0.03 + Math.sin(this.elapsed * 0.25) * 0.01,
        Math.sin(this.elapsed * 0.18) * 0.02,
        0,
        'YXZ'
      );
    }

    const nearestLampDist = this.world.updatePerFrame(this.camera, this.elapsed);
    const downwardSpeed = Math.max(0, -this.player.velocity.y);
    this.audio.update(dt, nearestLampDist, this.player.isPlaying ? downwardSpeed : 0);

    if (this.player.isPlaying && !this.hudHidden) {
      const canMantle = this.player.canMantleAhead();
      const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const plaque = this.world.findFocusedPlaque(this.camera.position, camDir);

      this.reticle.classList.toggle('interactive', canMantle || plaque !== null);
      this.mantleHint.classList.toggle('hidden', !canMantle);

      if (plaque && this.player.phase === 'normal') {
        this.plaqueCaption.classList.remove('hidden');
        this.plaqueCode.textContent = plaque.codeText;
        this.plaqueSub.textContent = plaque.subText;
      } else {
        this.plaqueCaption.classList.add('hidden');
      }

      this.statusCycle.textContent = `СОН ${toRoman(this.player.cycleCount)}`;
      this.statusDist.textContent = `${Math.round(this.player.maxDistanceMeters)} м от входа`;
    }

    this.atmosphere.updateAndRender(
      dt,
      this.elapsed,
      this.camera.position,
      downwardSpeed,
      this.player.veilMistPulse,
      this.player.impactFlash,
      this.player.blackoutProgress
    );
  }
}

new LiminalLibraryGame();
