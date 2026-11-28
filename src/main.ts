import * as THREE from 'three';
import { AudioEngine } from './audio/AudioEngine';
import { SOUND_CATALOG, SoundCategoryId } from './audio/SoundCatalog';
import { CHARACTER_ARCHETYPES, getArchetypeDef } from './coop/CharacterModel';
import { CoopManager, CoopStatusSnapshot } from './coop/CoopManager';
import { AtmosphereAndPost } from './graphics/AtmosphereAndPost';
import { createLibraryTextures } from './graphics/ProceduralTextures';
import { PlayerController } from './player/PlayerController';
import { PresenceSystem } from './world/PresenceSystem';
import { AnomalyHazards, HazardKind, HazardTarget, HAZARD_LABELS, HAZARD_WARNING_SECONDS } from './world/AnomalyHazards';
import { HazardVisuals } from './world/HazardVisuals';
import { MajorCollapse } from './world/MajorCollapse';
import { CollapseVisuals } from './world/CollapseVisuals';
import {
  getTierIndexAtY,
  SECTOR_NAMES_RU,
  SectorKind,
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

function formatTierLabel(tierIdx: number): string {
  if (tierIdx === 0) return 'ЯРУС 0';
  if (tierIdx > 0) return `ЯРУС +${toRoman(tierIdx)}`;
  return `ЯРУС −${toRoman(Math.abs(tierIdx))}`;
}

type MenuTabId = 'main' | 'coop' | 'sounds' | 'notes';

class LiminalLibraryGame {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private audio: AudioEngine;
  private world: WorldGenerator;
  private presence: PresenceSystem;
  private atmosphere: AtmosphereAndPost;
  private player: PlayerController;
  private coop: CoopManager;
  private hazards = new AnomalyHazards();
  private hazardVisuals: HazardVisuals;
  private collapse = new MajorCollapse();
  private collapseVisuals: CollapseVisuals;
  private collapseBroadcastTimer = 0;
  private hazardBroadcastTimer = 0;
  private lastHazardRoom: string | null = null;
  private lastHazardWorld = '';

  private clock = new THREE.Clock();
  private elapsed = 0;

  // UI Elements
  private menuOverlay = document.getElementById('menu-overlay')!;
  private btnEnter = document.getElementById('btn-enter') as HTMLButtonElement;
  private hud = document.getElementById('hud')!;
  private reticle = document.getElementById('reticle')!;
  private sectorBanner = document.getElementById('sector-banner')!;
  private plaqueCaption = document.getElementById('plaque-caption')!;
  private plaqueCode = document.getElementById('plaque-code')!;
  private plaqueSub = document.getElementById('plaque-sub')!;
  private mantleHint = document.getElementById('mantle-hint')!;
  private deathOverlay = document.getElementById('death-overlay')!;
  private deathSub = document.getElementById('death-sub')!;

  private statusCycle = document.getElementById('status-cycle')!;
  private statusTier = document.getElementById('status-tier')!;
  private statusSector = document.getElementById('status-sector')!;
  private statusDist = document.getElementById('status-dist')!;
  private statusLight = document.getElementById('status-light')!;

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

  private currentSector: SectorKind = 'threshold';
  private currentTier = 0;
  private bannerTimeout: number | null = null;
  private hudHidden = false;
  private hasStartedOnce = false;
  private hasStartedSolo = false;
  private listenerFwdScratch = new THREE.Vector3();
  private listenerUpScratch = new THREE.Vector3();

  constructor() {
    const container = document.getElementById('canvas-container')!;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      80,
      window.innerWidth / window.innerHeight,
      0.08,
      600
    );

    const textures = createLibraryTextures();
    this.audio = new AudioEngine();
    this.world = new WorldGenerator(this.scene, textures, 1337);
    this.presence = new PresenceSystem(this.scene, this.world, this.audio);
    this.atmosphere = new AtmosphereAndPost(this.renderer, this.scene, this.camera, textures);
    this.player = new PlayerController(this.camera, this.scene, this.world, this.audio);
    this.world.onShelfTipStarted = (concrete, x, y, z) => this.audio.playShelfTipStart3D(concrete, x, y, z);
    this.coop = new CoopManager(this.scene, this.world, this.player, this.audio);
    this.hazardVisuals = new HazardVisuals(this.scene);
    this.collapseVisuals = new CollapseVisuals(this.scene);
    this.collapse.onWarning = event => {
      this.audio.playShelfTipStart3D(true, event.x, event.y + 8, event.z);
      if (this.player.isPlaying && Math.hypot(this.player.position.x - event.x, this.player.position.z - event.z) < 45) this.showBannerText('СВОД ТРЕЩИТ · ОСТОРОЖНО');
    };
    this.collapse.onImpact = event => this.audio.playShelfTipStart3D(true, event.x, event.y + 4, event.z);
    this.player.onPlayerDeath = () => {
      const status = this.coop.getStatusSnapshot();
      if (!status.inRoom || status.isHost) this.collapse.recordDeath();
      else this.coop.requestWorldAction('player_death', {});
    };
    this.coop.onWorldRequest = payload => {
      if (payload.kind === 'player_death') this.collapse.recordDeath();
    };
    this.hazards.onWarning = event => {
      this.audio.playShelfTipStart3D(false, event.x, event.y + 1, event.z);
      if (this.player.isPlaying && Math.hypot(this.player.position.x - event.x, this.player.position.z - event.z) < 24) {
        this.showBannerText(`${HAZARD_LABELS[event.kind]} · ОСТОРОЖНО`);
      }
    };
    this.coop.onWorldEvent = payload => {
      if (!payload.data || typeof payload.data !== 'object') return;
      // A room/world change and its first snapshot can arrive between frames.
      // Clear old state before applying the snapshot, not on the next frame.
      this.resetHazardsForWorldChange();
      const state = (payload.data as Record<string, unknown>).state;
      if (payload.kind === 'hazard_snapshot') this.hazards.restore(state);
      if (payload.kind === 'collapse_snapshot') this.collapse.restore(state);
    };

    this.player.onFlashlightChanged = (on) => {
      this.statusLight.textContent = `Фонарь [F]: ${on ? 'ВКЛ' : 'ВЫКЛ'}`;
    };

    this.player.onDeathOverlayUpdate = (visible, distMeters, cycle, fallMeters) => {
      if (visible) {
        this.deathOverlay.classList.remove('hidden');
        const fallInfo = fallMeters ? `Падение с высоты ${fallMeters} м · ` : '';
        const modeInfo = this.player.coopSharedWorldMode
          ? 'Возвращение на общий балкон комнаты...'
          : `Сон ${toRoman(cycle)} пройден на ${distMeters} м · Возрождение на каменном балконе...`;
        this.deathSub.textContent = `${fallInfo}${modeInfo}`;
      } else {
        this.deathOverlay.classList.add('hidden');
        this.statusCycle.textContent = `СОН ${toRoman(cycle)}`;
        this.currentTier = 0;
        this.statusTier.textContent = formatTierLabel(0);
        this.showSectorBanner('threshold');
      }
    };

    this.coop.onStatusChanged = (snap) => {
      this.renderCoopStatus(snap);
    };

    this.world.updateAroundPlayer(0, 0, 2.35);

    this.buildSoundCatalogUI();
    this.buildCoopUI();
    this.setupUIEvents();

    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);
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

    if (tab === 'coop') {
      void this.coop.voice.refreshInputDevices();
    }
  }

  private renderNotes(): void {
    this.notesList.replaceChildren();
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
    this.coopHudMic.className = '';
    if (voice.isMuted()) {
      this.coopHudMic.textContent = 'МИКР: ВЫКЛ';
      this.coopHudMic.classList.add('coop-mic-muted');
    } else if (voice.isTransmittingNow()) {
      this.coopHudMic.textContent =
        voice.getMode() === 'radio' ? '◉ РАЦИЯ: ЭФИР' : '◉ ПЕРЕДАЧА [V]';
      this.coopHudMic.classList.add('coop-mic-live');
    } else {
      this.coopHudMic.textContent =
        voice.getMode() === 'radio' ? 'РАЦИЯ: ОЖИДАНИЕ' : 'ГОЛОС: [V]';
      this.coopHudMic.classList.add('coop-mic-idle');
    }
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

    for (const cat of SOUND_CATALOG) {
      const block = document.createElement('div');
      block.className = 'sound-cat-block sound-cat-card';
      block.dataset.catId = cat.id;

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
      await this.audio.init();
      this.audio.resume();
      this.menuOverlay.classList.add('hidden');
      this.hud.classList.remove('hidden');
      this.player.isPlaying = true;

      if (!this.hasStartedOnce) {
        this.hasStartedOnce = true;
        this.showSectorBanner('threshold');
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
      const wasInRoom = this.coop.getStatusSnapshot().inRoom;
      this.coop.leaveRoom(); // Also cancels a connection still in progress.
      if (wasInRoom) this.player.respawnOnBalcony(false);
      void enterDream(true);
    });
    this.btnCoopEnter.addEventListener('click', () => {
      if (this.coop.getStatusSnapshot().inRoom) void enterDream(false);
    });

    this.renderer.domElement.addEventListener('click', () => {
      if (this.player.isPlaying && !document.pointerLockElement) {
        try {
          this.renderer.domElement.requestPointerLock();
        } catch {
          // ignore
        }
      }
    });

    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.player.isPlaying) {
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

      if (e.code === 'KeyE' && this.player.isPlaying && this.player.phase === 'normal' && !e.repeat) {
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        const note = this.world.findFocusedPlaque(this.camera.position, dir);
        if (note && this.world.collectNote(note)) {
          this.audio.playNotePickup();
          this.plaqueCaption.classList.add('hidden');
        }
      }
      if (e.code === 'KeyJ' && !e.repeat) {
        if (this.player.isPlaying) this.openPauseOverlay('notes');
        else this.switchMenuTab('notes');
      }

      if (e.code === 'KeyH' && this.player.isPlaying) {
        this.hudHidden = !this.hudHidden;
        this.hud.style.opacity = this.hudHidden ? '0' : '1';
      }

      if (e.code === 'KeyM') {
        if (this.player.isPlaying) {
          this.openPauseOverlay('sounds');
        } else {
          this.switchMenuTab('sounds');
        }
      }

      if (e.code === 'KeyK') {
        if (this.player.isPlaying) {
          this.openPauseOverlay('coop');
        } else {
          this.switchMenuTab('coop');
        }
      }

      if (e.code === 'Escape' && this.player.isPlaying && !document.pointerLockElement) {
        this.openPauseOverlay(this.coop.getStatusSnapshot().inRoom ? 'coop' : 'main');
      }
    });

    const optSens = document.getElementById('opt-sens') as HTMLInputElement;
    const optFov = document.getElementById('opt-fov') as HTMLInputElement;
    const optVol = document.getElementById('opt-vol') as HTMLInputElement;

    optSens.addEventListener('input', () => {
      this.player.sensitivity = parseFloat(optSens.value) * 0.002;
    });
    optFov.addEventListener('input', () => {
      this.player.setBaseFov(parseFloat(optFov.value));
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
      this.atmosphere.setSize(w, h);
    });
  }

  private openPauseOverlay(tab: MenuTabId): void {
    this.player.isPlaying = false;
    this.menuOverlay.classList.remove('hidden');
    this.switchMenuTab(tab);
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  private showSectorBanner(sector: SectorKind): void {
    const label = SECTOR_NAMES_RU[sector];
    this.statusSector.textContent = label;
    this.showBannerText(label);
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

  private selectHazardTarget(kind: HazardKind, anchor: { x: number; y: number; z: number; yaw: number }): HazardTarget | null {
    const forwardX = -Math.sin(anchor.yaw), forwardZ = -Math.cos(anchor.yaw);
    const directionX = Math.cos(anchor.yaw), directionZ = -Math.sin(anchor.yaw);
    if (kind === 'breath' || kind === 'footstep_echo') {
      const shelf = this.world.findUnstableShelfNear(anchor.x + forwardX * 4, anchor.y, anchor.z + forwardZ * 4);
      if (!shelf?.cellKey) return null;
      const sx = (shelf.minX + shelf.maxX) / 2, sz = (shelf.minZ + shelf.maxZ) / 2;
      if (kind === 'footstep_echo') {
        return { x: sx, y: shelf.topY, z: sz, directionX, directionZ, shelfKey: shelf.cellKey };
      }
      // Eligible isolated shelves point towards a neighbouring empty cell.
      return { x: sx + (shelf.tipDirX ?? 0) * 2.1, y: shelf.topY, z: sz + (shelf.tipDirZ ?? 0) * 2.1, directionX, directionZ };
    }
    return { x: anchor.x + forwardX * 4, y: anchor.y, z: anchor.z + forwardZ * 4, directionX, directionZ };
  }

  private resetHazardsForWorldChange(): void {
    const status = this.coop.getStatusSnapshot();
    const worldKey = `${this.world.getSeed()}:${this.world.getIsAlternateAbyssRealm()}`;
    if (status.roomCode !== this.lastHazardRoom || worldKey !== this.lastHazardWorld) {
      const roomChanged = status.roomCode !== this.lastHazardRoom;
      this.lastHazardRoom = status.roomCode;
      this.lastHazardWorld = worldKey;
      this.hazards.reset();
      if (roomChanged) this.collapse.reset();
      else this.collapse.clearWorld();
      this.world.markedEchoShelf = null;
      this.world.setCollapseState([], null);
      this.hazardBroadcastTimer = 0;
      this.collapseBroadcastTimer = 0;
    }
  }

  private updateHazards(dt: number): void {
    this.resetHazardsForWorldChange();
    const status = this.coop.getStatusSnapshot();
    const authoritative = !status.inRoom || status.isHost;
    const positions = this.coop.getSharedPlayerLocations();
    const allPositions = this.coop.getSharedPlayerLocations(false);
    const running = positions.length > 0;
    let changed = false;
    if (running) {
      changed = this.hazards.advance(dt, authoritative, positions.length
        ? kind => this.selectHazardTarget(kind, positions[0])
        : undefined);
    }
    const event = this.hazards.getEvent();
    this.world.markedEchoShelf = event?.kind === 'footstep_echo' && !event.triggered ? event.shelfKey ?? null : null;
    if (authoritative && event?.kind === 'footstep_echo' && !event.triggered && event.shelfKey && event.age >= HAZARD_WARNING_SECONDS) {
      const touched = positions.some(p => Math.abs(p.y - event.y) < 0.7 && Math.abs(p.x - event.x) < 0.72 && Math.abs(p.z - event.z) < 0.72);
      if (touched && this.world.crumbleMarkedShelf(event.shelfKey)) {
        changed = this.hazards.markEchoTriggered() || changed;
        this.world.markedEchoShelf = null;
      }
    }
    if (status.inRoom && status.isHost) {
      this.hazardBroadcastTimer += dt;
      if (changed || this.hazardBroadcastTimer >= 0.5) {
        this.hazardBroadcastTimer = 0;
        this.coop.publishWorldEvent('hazard_snapshot', { state: this.hazards.snapshot() });
      }
    }
    const anchor = positions[0];
    const collapseTarget = anchor ? {
      x: anchor.x - Math.sin(anchor.yaw) * 12,
      y: anchor.y,
      z: anchor.z - Math.cos(anchor.yaw) * 12,
      tier: getTierIndexAtY(anchor.y),
    } : null;
    const collapseChanged = running ? this.collapse.advance(dt, authoritative, collapseTarget, allPositions) : false;
    this.world.setCollapseState(this.collapse.getAreas(), this.collapse.getEvent());
    this.collapseVisuals.update(this.collapse.getEvent(), this.collapse.getAreas());
    if (this.player.isPlaying && this.collapse.isImpactAt(this.player.position.x, this.player.position.y, this.player.position.z)) {
      this.player.killByCollapse();
    }
    if (status.inRoom && status.isHost) {
      this.collapseBroadcastTimer += dt;
      if (collapseChanged || this.collapseBroadcastTimer >= 0.5) {
        this.collapseBroadcastTimer = 0;
        this.coop.publishWorldEvent('collapse_snapshot', { state: this.collapse.snapshot() });
      }
    }
    this.hazardVisuals.update(this.hazards.getEvent());
    this.player.setHazardEffects(this.hazards.effectsAt(this.player.position.x, this.player.position.y, this.player.position.z));
  }

  private animate(): void {
    requestAnimationFrame(this.animate);

    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    this.updateHazards(dt);

    if (this.player.isPlaying) {
      this.player.update(dt);
      this.world.updateAroundPlayer(
        this.player.position.x,
        this.player.position.y,
        this.player.position.z
      );

      if (this.player.phase !== 'dead_blackout') {
        const newTier = getTierIndexAtY(this.player.position.y);
        const sec = this.world.getSectorAtWorldPos(
          this.player.position.x,
          this.player.position.z,
          this.player.position.y
        );

        if (newTier !== this.currentTier) {
          const ascended = newTier > this.currentTier;
          this.currentTier = newTier;
          this.currentSector = sec;
          this.statusTier.textContent = formatTierLabel(newTier);
          this.statusSector.textContent = SECTOR_NAMES_RU[sec];
          this.showBannerText(
            `${formatTierLabel(newTier)} · ${ascended ? 'ВЕРХНИЙ СВОД' : 'НИЖНИЙ СВОД'}`
          );
        } else if (sec !== this.currentSector) {
          this.currentSector = sec;
          this.showSectorBanner(sec);
        }
      }
    } else {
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
      this.player.isPlaying && this.player.phase !== 'dead_blackout',
      this.player.yaw
    );
    this.player.setPresenceLightMultiplier(this.presence.getFlashlightMultiplier());

    // A host pausing its own controls must not freeze shared world physics for guests.
    const worldDt = this.player.isPlaying || this.coop.getStatusSnapshot().inRoom ? dt : 0;
    const nearestLampDist = this.world.updatePerFrame(this.camera, this.elapsed, worldDt);
    const downwardSpeed = Math.max(0, -this.player.velocity.y);
    const desolationBlend = this.world.getDesolationFactorAtWorldPos(
      this.camera.position.x, this.camera.position.y, this.camera.position.z
    );
    this.audio.update(dt, nearestLampDist, this.player.isPlaying ? downwardSpeed : 0, desolationBlend);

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
      this.statusTier.textContent = formatTierLabel(this.currentTier);
      this.statusDist.textContent = `${Math.round(this.player.maxDistanceMeters)} м от входа`;
    }

    const presenceAnomaly = this.presence.getSpatialAnomalyScreenInfo();
    const chamberAnomaly = this.world.getAnomalyChamberDistortion(this.camera);
    const anomaly = chamberAnomaly.strength > presenceAnomaly.strength
      ? { active: true, strength: chamberAnomaly.strength, uvX: chamberAnomaly.ndcX, uvY: chamberAnomaly.ndcY, radius: 0.25 }
      : presenceAnomaly;

    this.atmosphere.updateAndRender(
      dt,
      this.elapsed,
      this.camera.position,
      downwardSpeed,
      Math.max(this.player.veilMistPulse, this.hazards.effectsAt(this.player.position.x, this.player.position.y, this.player.position.z).mist),
      this.player.impactFlash,
      this.player.blackoutProgress,
      this.presence.getDreadLevel(),
      anomaly,
      desolationBlend
    );
  }
}

new LiminalLibraryGame();
