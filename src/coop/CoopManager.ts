import * as THREE from 'three';
import { AudioEngine, RemotePlayerSoundKind, SurfaceMaterial } from '../audio/AudioEngine';
import { PlayerAnimState, PlayerController } from '../player/PlayerController';
import { GRID_PITCH, getTierIndexAtY, WorldGenerator } from '../world/WorldGenerator';
import {
  CHARACTER_ARCHETYPES,
  CharacterArchetypeId,
  RemoteCharacterAvatar,
} from './CharacterModel';
import { VoiceChat } from './VoiceChat';
import { startLocalCoopHost } from './HostLaunch';

export interface CoopRosterMember {
  id: string;
  name: string;
  modelId: CharacterArchetypeId;
  isHost: boolean;
  isSelf: boolean;
  speaking: boolean;
  distanceMeters?: number;
}

export interface CoopStatusSnapshot {
  connected: boolean;
  inRoom: boolean;
  roomCode: string | null;
  defaultServerRoomCode: string | null;
  isHost: boolean;
  playerCount: number;
  maxPlayers: number;
  roster: CoopRosterMember[];
  errorText: string | null;
}

const PROFILE_STORAGE_KEY = 'liminal_coop_profile_v9';

function normalizeWsUrl(customHostInput: string): string {
  const trimmed = customHostInput.trim();
  if (!trimmed) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/coop-ws`;
  }
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
    return trimmed.endsWith('/coop-ws') ? trimmed : `${trimmed.replace(/\/+$/, '')}/coop-ws`;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    const u = new URL(trimmed);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}/coop-ws`;
  }
  // Bare Porthole IP:port (e.g. "26.14.88.12:5173" or "127.0.0.1:5173")
  const cleanHost = trimmed.replace(/\/+$/, '');
  return `ws://${cleanHost}/coop-ws`;
}

export class CoopManager {
  private scene: THREE.Scene;
  private world: WorldGenerator;
  private player: PlayerController;
  private audio: AudioEngine;
  public readonly voice: VoiceChat;

  private ws: WebSocket | null = null;
  private currentWsUrl = '';
  private connectionAttempt = 0;
  private selfId = '';
  private hostId = '';
  private roomCode: string | null = null;
  private defaultServerRoomCode: string | null = null;
  private slotIndex = 0;
  private errorText: string | null = null;

  private localName = 'Странник';
  private localModelId: CharacterArchetypeId = 'archivist';

  private peers = new Map<
    string,
    {
      id: string;
      name: string;
      modelId: CharacterArchetypeId;
      avatar: RemoteCharacterAvatar;
      position: THREE.Vector3;
      yaw: number;
      playing: boolean;
      speaking: boolean;
      eyeTrial: boolean;
    }
  >();

  private peerHeadScratch = new Map<string, THREE.Vector3>();
  private listenerPosScratch = new THREE.Vector3();
  // Scratch isolated-peer set — переиспользуется вместо new Set<string>() каждый кадр в update() (GC паузы в коопе!)
  private isolatedScratch = new Set<string>();
  private stateSendAccum = 0;
  private rosterRefreshAccum = 0;
  private shelfSendAccum = 0;
  private shelfHistoryAccum = 0;
  private shelfRequests = new Map<string, number>();
  // Scratch для getIdentifiedPlayerLocations() — переиспользуется вместо new массива каждый вызов (GC паузы в коопе!)
  private readonly identifiedLocationsScratch: Array<{ id: string; x: number; y: number; z: number }> = [];

  public onStatusChanged?: (snapshot: CoopStatusSnapshot) => void;
  /** Transport hooks for host-authoritative world features (not simulation by themselves). */
  public onWorldRequest?: (payload: Record<string, unknown>, senderId: string) => void;
  public onWorldEvent?: (payload: Record<string, unknown>, senderId: string) => void;
  /** Host-side listener for real local or peer footsteps; peer positions come
   * from their latest state, not the untrusted coordinates in an SFX packet. */
  public onFootstep?: (x: number, y: number, z: number) => void;

  constructor(
    scene: THREE.Scene,
    world: WorldGenerator,
    player: PlayerController,
    audio: AudioEngine
  ) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.audio = audio;
    this.voice = new VoiceChat(audio, world);

    this.loadSavedProfile();

    this.player.onSharedShelfTouch = collider => {
      if (!collider.cellKey || !collider.canTip || !this.roomCode) return;
      if (this.selfId === this.hostId) {
        if (this.world.tryTriggerShelfTip(collider)) this.publishShelfSnapshots();
      } else {
        const now = performance.now();
        if (now - (this.shelfRequests.get(collider.cellKey) ?? -Infinity) < 2000) return;
        if (this.requestWorldAction('shelf_touch', { key: collider.cellKey })) {
          this.shelfRequests.set(collider.cellKey, now);
        }
      }
    };
    this.world.onShelfExpired = key => {
      if (this.roomCode && this.selfId === this.hostId) this.publishWorldEvent('shelf_expired', { key });
    };

    // Wire local player's parkour/footstep SFX -> Co-op room broadcast
    this.player.onLocalActionSfx = (kind, surface) => {
      if (!this.world.isEyeTrialActive() && (kind === 'step_walk' || kind === 'step_sprint' || kind === 'springboard' || kind === 'springboard_forward' || kind === 'roll')) {
        this.onFootstep?.(this.player.position.x, this.player.position.y, this.player.position.z);
      }
      if (this.world.isEyeTrialActive() || !this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.ws.send(
        JSON.stringify({
          type: 'sfx',
          kind,
          surface,
          x: Number(this.player.position.x.toFixed(2)),
          y: Number(this.player.position.y.toFixed(2)),
          z: Number(this.player.position.z.toFixed(2)),
        })
      );
    };

    // Wire VoiceChat outgoing binary packets -> WebSocket binary relay
    this.voice.onSendVoicePacket = (packet: Uint8Array) => {
      if (this.world.isEyeTrialActive() || !this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (this.peers.size === 0) return;
      this.ws.send(packet);
    };
  }

  private loadSavedProfile(): void {
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        this.localName = parsed.name.trim().slice(0, 22);
      }
      if (CHARACTER_ARCHETYPES.some((a) => a.id === parsed.modelId)) {
        this.localModelId = parsed.modelId;
      }
    } catch {
      // ignore storage issues
    }
  }

  private saveProfile(): void {
    try {
      localStorage.setItem(
        PROFILE_STORAGE_KEY,
        JSON.stringify({ name: this.localName, modelId: this.localModelId })
      );
    } catch {
      // ignore
    }
  }

  public getLocalName(): string {
    return this.localName;
  }

  public getLocalModelId(): CharacterArchetypeId {
    return this.localModelId;
  }

  public setLocalProfile(name: string, modelId: CharacterArchetypeId): void {
    const trimmed = name.trim().slice(0, 22);
    if (trimmed) this.localName = trimmed;
    this.localModelId = modelId;
    this.saveProfile();

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomCode) {
      this.ws.send(
        JSON.stringify({
          type: 'update_profile',
          name: this.localName,
          modelId: this.localModelId,
        })
      );
    }
    this.emitStatus();
  }

  private ensureSocket(customEndpoint = ''): Promise<WebSocket> {
    const targetUrl = normalizeWsUrl(customEndpoint);
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.currentWsUrl === targetUrl) {
      return Promise.resolve(this.ws);
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.currentWsUrl = targetUrl;
    this.errorText = null;

    return new Promise((resolve, reject) => {
      let settled = false;
      const socket = new WebSocket(targetUrl);
      socket.binaryType = 'arraybuffer';
      this.ws = socket;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.close();
          if (this.ws !== socket) {
            reject(new Error('Подключение отменено.'));
            return;
          }
          this.errorText = 'Не удалось подключиться к серверу комнаты (таймаут). Проверьте адрес Porthole.';
          this.emitStatus();
          reject(new Error(this.errorText));
        }
      }, 6500);

      socket.onopen = () => {
        window.clearTimeout(timer);
        if (this.ws !== socket) {
          if (!settled) {
            settled = true;
            reject(new Error('Подключение отменено.'));
          }
          socket.close();
          return;
        }
        settled = true;
        this.errorText = null;
        this.emitStatus();
        resolve(socket);
      };

      socket.onmessage = (ev) => {
        if (this.ws !== socket) return;
        if (ev.data instanceof ArrayBuffer) {
          const res = this.voice.receiveBinaryVoicePacket(ev.data);
          if (res) {
            const peer = this.peers.get(res.peerId);
            if (peer) {
              peer.speaking = true;
              peer.avatar.setVoiceActivity(true, res.level);
            }
          }
          return;
        }
        this.handleServerJson(String(ev.data));
      };

      socket.onerror = () => {
        if (!settled) {
          window.clearTimeout(timer);
          settled = true;
          if (this.ws !== socket) {
            reject(new Error('Подключение отменено.'));
            return;
          }
          this.errorText =
            'Ошибка соединения WebSocket. Проверьте, запущен ли хост и открыт ли порт в Porthole.';
          this.emitStatus();
          reject(new Error(this.errorText));
        }
      };

      socket.onclose = () => {
        window.clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new Error('Подключение отменено или соединение закрыто.'));
        }
        if (this.ws === socket) {
          this.ws = null;
          if (this.roomCode) {
            this.cleanupRoomPeers();
            this.roomCode = null;
            this.player.coopSharedWorldMode = false;
            this.world.replicateShelfState = false;
            this.world.setShelfInterestPositions(null);
            this.voice.stopMicrophone();
            this.errorText = 'Соединение с комнатой завершено.';
          }
          this.emitStatus();
        }
      };
    });
  }

  public async createRoom(customEndpoint = ''): Promise<void> {
    const attempt = ++this.connectionAttempt;
    this.voice.stopMicrophone();
    this.errorText = null;
    await this.voice.startMicrophone();
    if (attempt !== this.connectionAttempt) return;
    let endpoint = customEndpoint;
    try {
      if (!endpoint.trim()) endpoint = await startLocalCoopHost();
    } catch (error) {
      if (attempt !== this.connectionAttempt) return;
      this.errorText = error instanceof Error ? error.message : 'Не удалось запустить сервер.';
      this.voice.stopMicrophone();
      this.emitStatus();
      throw error;
    }
    if (attempt !== this.connectionAttempt) return;
    let socket: WebSocket;
    try {
      socket = await this.ensureSocket(endpoint);
    } catch (error) {
      if (attempt !== this.connectionAttempt) return;
      this.voice.stopMicrophone();
      throw error;
    }
    if (attempt !== this.connectionAttempt || this.ws !== socket) return;
    socket.send(
      JSON.stringify({
        type: 'create_room',
        name: this.localName,
        modelId: this.localModelId,
        worldSeed: this.world.getSeed(),
        cycleCount: this.player.cycleCount,
        isAbyss: this.world.getIsAlternateAbyssRealm(),
      })
    );
  }

  public async joinRoom(roomCodeInput: string, customEndpoint = ''): Promise<void> {
    const attempt = ++this.connectionAttempt;
    this.voice.stopMicrophone();
    this.errorText = null;
    let socket: WebSocket;
    try {
      socket = await this.ensureSocket(customEndpoint);
    } catch (error) {
      if (attempt !== this.connectionAttempt) return;
      throw error;
    }
    if (attempt !== this.connectionAttempt || this.ws !== socket) return;
    await this.voice.startMicrophone();
    if (attempt !== this.connectionAttempt || this.ws !== socket) return;
    socket.send(
      JSON.stringify({
        type: 'join_room',
        roomCode: roomCodeInput.trim().toUpperCase(),
        name: this.localName,
        modelId: this.localModelId,
      })
    );
  }

  public leaveRoom(): void {
    this.connectionAttempt++;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.roomCode) {
      this.ws.send(JSON.stringify({ type: 'leave_room' }));
    }
    this.cleanupRoomPeers();
    this.roomCode = null;
    this.player.coopSharedWorldMode = false;
    this.world.replicateShelfState = false;
    this.world.setShelfInterestPositions(null);
    this.shelfRequests.clear();
    this.voice.stopMicrophone();
    const socket = this.ws;
    this.ws = null;
    if (socket) socket.close();
    this.emitStatus();
  }

  /** Forward a requested world action to the current room host. */
  public requestWorldAction(kind: string, data: Record<string, unknown>): boolean {
    return this.sendWorldMessage('world_request', kind, data);
  }

  /** Only the host can publish authoritative world state. */
  public publishWorldEvent(kind: string, data: Record<string, unknown>): boolean {
    if (this.selfId !== this.hostId) return false;
    return this.sendWorldMessage('world_event', kind, data);
  }

  private sendWorldMessage(type: 'world_event' | 'world_request', kind: string, data: Record<string, unknown>): boolean {
    if (!this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(kind)) return false;
    const serialized = JSON.stringify({ type, kind, data });
    if (new TextEncoder().encode(serialized).length > 8192) return false;
    this.ws.send(serialized);
    return true;
  }

  private publishShelfSnapshots(): void {
    if (!this.roomCode || this.selfId !== this.hostId) return;
    for (const state of this.world.getSharedShelfStates()) this.publishWorldEvent('shelf_state', { state });
  }

  private publishShelfHistory(): void {
    if (!this.roomCode || this.selfId !== this.hostId) return;
    for (const key of this.world.getSpentShelfKeys()) this.publishWorldEvent('shelf_expired', { key });
  }

  public hostGenerateNewSharedDream(): void {
    if (!this.roomCode || this.selfId !== this.hostId) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const nextCycle = this.player.cycleCount + 1;
    const nextSeed = 1337 + (nextCycle - 1) * 7919 + Math.floor(Math.random() * 997);
    this.player.applySharedWorldState(nextSeed, nextCycle, false, this.slotIndex, true);

    this.ws.send(
      JSON.stringify({
        type: 'world_sync',
        worldSeed: nextSeed,
        cycleCount: nextCycle,
        isAbyss: false,
        resetPositions: true,
      })
    );
    this.emitStatus();
  }

  private handleServerJson(raw: string): void {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'welcome': {
        this.selfId = String(msg.playerId || '');
        this.defaultServerRoomCode = msg.defaultRoomCode ? String(msg.defaultRoomCode) : null;
        this.emitStatus();
        break;
      }

      case 'coop_error': {
        this.errorText = String(msg.message || 'Ошибка кооператива.');
        if (!this.roomCode) {
          this.voice.stopMicrophone();
          const socket = this.ws;
          this.ws = null;
          socket?.close();
        }
        this.emitStatus();
        break;
      }

      case 'room_joined': {
        this.cleanupRoomPeers();
        this.errorText = null;
        this.roomCode = String(msg.roomCode);
        this.selfId = String(msg.playerId);
        this.hostId = String(msg.hostId);
        this.slotIndex = Number(msg.slotIndex) || 0;

        this.player.coopSharedWorldMode = true;
        this.world.replicateShelfState = this.selfId !== this.hostId;
        this.shelfRequests.clear();
        const isCreatingHost = this.selfId === this.hostId && (!msg.peers || msg.peers.length === 0);
        this.player.applySharedWorldState(
          Number(msg.worldSeed) || 1337,
          Number(msg.cycleCount) || 1,
          Boolean(msg.isAbyss),
          this.slotIndex,
          !isCreatingHost
        );

        if (Array.isArray(msg.peers)) {
          for (const p of msg.peers) {
            this.upsertPeerFromPayload(p, true);
          }
        }

        this.sendImmediateLocalState();
        this.emitStatus();
        break;
      }

      case 'room_left': {
        this.cleanupRoomPeers();
        this.roomCode = null;
        this.player.coopSharedWorldMode = false;
        this.world.replicateShelfState = false;
        this.world.setShelfInterestPositions(null);
        this.emitStatus();
        break;
      }

      case 'peer_joined': {
        if (msg.hostId) this.hostId = String(msg.hostId);
        if (msg.peer) {
          this.upsertPeerFromPayload(msg.peer, true);
        }
        this.sendImmediateLocalState();
        this.publishShelfSnapshots();
        this.publishShelfHistory();
        this.emitStatus();
        break;
      }

      case 'peer_left': {
        const pid = String(msg.playerId || '');
        if (msg.hostId) this.hostId = String(msg.hostId);
        this.removePeer(pid);
        this.world.replicateShelfState = this.selfId !== this.hostId;
        this.publishShelfSnapshots();
        this.publishShelfHistory();
        this.emitStatus();
        break;
      }

      case 'peer_profile': {
        const peer = this.peers.get(String(msg.playerId || ''));
        if (peer) {
          const validModel: CharacterArchetypeId = CHARACTER_ARCHETYPES.some(
            (a) => a.id === msg.modelId
          )
            ? msg.modelId
            : 'archivist';
          peer.name = String(msg.name || peer.name);
          peer.modelId = validModel;
          peer.avatar.updateProfile(peer.name, peer.modelId);
          this.emitStatus();
        }
        break;
      }

      case 'peer_state': {
        const peer = this.peers.get(String(msg.id || ''));
        if (!peer) return;
        peer.speaking = Boolean(msg.speaking);
        peer.position.set(Number(msg.x) || 0, Number(msg.y) || 0, Number(msg.z) || 0);
        peer.yaw = Number(msg.yaw) || 0;
        peer.playing = Boolean(msg.playing);
        peer.eyeTrial = Boolean(msg.eyeTrial);
        peer.avatar.applyNetworkState(
          Number(msg.x) || 0,
          Number(msg.y) || 0,
          Number(msg.z) || 0,
          Number(msg.vx) || 0,
          Number(msg.vy) || 0,
          Number(msg.vz) || 0,
          Number(msg.yaw) || 0,
          Number(msg.pitch) || 0,
          (msg.anim as PlayerAnimState) || 'idle',
          Boolean(msg.wallRight),
          Boolean(msg.flashlight),
          peer.speaking
        );
        const recScale = typeof msg.recScale === 'number' ? msg.recScale : 1.0;
        peer.avatar.setRecursionState(recScale);
        break;
      }

      case 'peer_sfx': {
        const peer = this.peers.get(String(msg.id || ''));
        if (peer?.playing && !peer.eyeTrial && (msg.kind === 'step_walk' || msg.kind === 'step_sprint' || msg.kind === 'springboard' || msg.kind === 'springboard_forward' || msg.kind === 'roll') &&
            [peer.position.x, peer.position.y, peer.position.z].every(Number.isFinite)) {
          this.onFootstep?.(peer.position.x, peer.position.y, peer.position.z);
        }
        if (this.world.isEyeTrialActive() || peer?.eyeTrial) return;
        const sx = Number(msg.x) || 0;
        const sy = Number(msg.y) || 0;
        const sz = Number(msg.z) || 0;
        const distSq = this.player.position.distanceToSquared(this.listenerPosScratch.set(sx, sy, sz));
        if (distSq > 58 * 58) return;

        const occlusion = this.world.computeAcousticOcclusion(
          this.player.camera.position.x,
          this.player.camera.position.y,
          this.player.camera.position.z,
          sx,
          sy + 0.65,
          sz
        );
        this.audio.playRemotePlayerAction3D(
          (msg.kind as RemotePlayerSoundKind) || 'step_walk',
          (msg.surface as SurfaceMaterial) || 'wood',
          sx,
          sy + 0.35,
          sz,
          occlusion > 0.35
        );
        break;
      }

      case 'world_request': {
        if (!this.roomCode || this.selfId !== this.hostId) break;
        const senderId = String(msg.playerId);
        const peer = this.peers.get(senderId);
        if (!msg.payload || typeof msg.payload.kind !== 'string' || !peer) break;
        if (msg.payload.kind === 'shelf_touch' && typeof msg.payload.data?.key === 'string') {
          const key = msg.payload.data.key;
          // Check the requester's most recently reported position before generating
          // any distant geometry, and never let a guest choose an impulse.
          const parts: number[] = key.split(':').map(Number);
          if (parts.length === 3 && parts.every(Number.isSafeInteger) &&
              parts.every(n => Math.abs(n) <= 1000000)) {
            const [tier, gx, gz] = parts;
            const x = gx * GRID_PITCH, z = gz * GRID_PITCH;
            if (Number.isFinite(peer.position.x) && Number.isFinite(peer.position.y) && Number.isFinite(peer.position.z) &&
                Math.hypot(peer.position.x - x, peer.position.z - z) <= 6 &&
                Math.abs(getTierIndexAtY(peer.position.y) - tier) <= 1) {
              const collider = this.world.getShelfCollider(key);
              if (collider && Math.abs(peer.position.y - collider.topY) < 5 && this.world.tryTriggerShelfTip(collider)) {
                this.publishShelfSnapshots();
              }
            }
          }
        }
        this.onWorldRequest?.(msg.payload, senderId);
        break;
      }

      case 'world_event': {
        if (!this.roomCode || String(msg.playerId) !== this.hostId) break;
        if (!msg.payload || typeof msg.payload.kind !== 'string') break;
        if (msg.payload.kind === 'shelf_state') this.world.applySharedShelfState(msg.payload.data?.state);
        if (msg.payload.kind === 'shelf_expired' && typeof msg.payload.data?.key === 'string') {
          this.world.applySharedShelfExpired(msg.payload.data.key);
        }
        this.onWorldEvent?.(msg.payload, String(msg.playerId));
        break;
      }

      case 'world_sync': {
        this.player.applySharedWorldState(
          Number(msg.worldSeed) || 1337,
          Number(msg.cycleCount) || 1,
          Boolean(msg.isAbyss),
          this.slotIndex,
          Boolean(msg.resetPositions)
        );
        this.emitStatus();
        break;
      }
    }
  }

  private upsertPeerFromPayload(p: any, snap: boolean): void {
    const id = String(p.id || '');
    if (!id || id === this.selfId) return;

    const validModel: CharacterArchetypeId = CHARACTER_ARCHETYPES.some((a) => a.id === p.modelId)
      ? p.modelId
      : 'sleeper';
    const name = String(p.name || 'Странник');

    let entry = this.peers.get(id);
    if (!entry) {
      const avatar = new RemoteCharacterAvatar(name, validModel);
      this.scene.add(avatar.root);
      entry = { id, name, modelId: validModel, avatar, position: new THREE.Vector3(), yaw: 0, playing: Boolean(p.playing), speaking: Boolean(p.speaking), eyeTrial: Boolean(p.eyeTrial) };
      this.peers.set(id, entry);
    } else {
      entry.name = name;
      entry.modelId = validModel;
      entry.avatar.updateProfile(name, validModel);
    }

    entry.position.set(Number(p.x) || 0, Number(p.y) || 0, Number(p.z) || 0);
    entry.yaw = Number(p.yaw) || 0;
    entry.playing = Boolean(p.playing);
    entry.eyeTrial = Boolean(p.eyeTrial);
    entry.avatar.applyNetworkState(
      Number(p.x) || 0,
      Number(p.y) || 0,
      Number(p.z) || 2.35,
      Number(p.vx) || 0,
      Number(p.vy) || 0,
      Number(p.vz) || 0,
      Number(p.yaw) || 0,
      Number(p.pitch) || 0,
      (p.anim as PlayerAnimState) || 'idle',
      Boolean(p.wallRight),
      p.flashlight !== undefined ? Boolean(p.flashlight) : true,
      Boolean(p.speaking),
      snap
    );
  }

  private removePeer(id: string): void {
    const entry = this.peers.get(id);
    if (!entry) return;
    this.scene.remove(entry.avatar.root);
    entry.avatar.dispose();
    this.peers.delete(id);
    this.peerHeadScratch.delete(id);
    this.voice.removePeer(id);
  }

  private cleanupRoomPeers(): void {
    for (const id of Array.from(this.peers.keys())) {
      this.removePeer(id);
    }
    this.voice.clearAllPeers();
  }

  private sendImmediateLocalState(): void {
    if (!this.roomCode || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'state',
        x: Number(this.player.position.x.toFixed(3)),
        y: Number(this.player.position.y.toFixed(3)),
        z: Number(this.player.position.z.toFixed(3)),
        vx: Number(this.player.velocity.x.toFixed(2)),
        vy: Number(this.player.velocity.y.toFixed(2)),
        vz: Number(this.player.velocity.z.toFixed(2)),
        yaw: Number(this.player.yaw.toFixed(3)),
        pitch: Number(this.player.pitch.toFixed(3)),
        anim: this.player.getAnimState(),
        wallRight: this.player.getWallOnRight(),
        flashlight: this.player.flashlightOn,
        speaking: this.voice.isTransmittingNow(),
        playing: this.player.isPlaying,
        eyeTrial: this.world.isEyeTrialActive(),
        ...(this.player.recursionScale < 0.99
          ? { recScale: Number(this.player.recursionScale.toFixed(3)) }
          : {}),
      })
    );
  }

  public update(dt: number): void {
    if (!this.roomCode) return;

    this.shelfSendAccum += dt;
    this.shelfHistoryAccum += dt;
    if (this.shelfSendAccum >= 0.1) {
      this.shelfSendAccum = 0;
      this.publishShelfSnapshots();
    }
    if (this.shelfHistoryAccum >= 2) {
      this.shelfHistoryAccum = 0;
      const positions = [this.player.position, ...Array.from(this.peers.values(), p => p.position)];
      this.world.setShelfInterestPositions(positions);
      this.publishShelfHistory();
      // Do not keep one entry per shelf visited for an unbounded session.
      this.shelfRequests.clear();
    }

    // 1. Broadcast local player state at ~20 Hz
    this.stateSendAccum += dt;
    if (this.stateSendAccum >= 0.05) {
      this.stateSendAccum = 0;
      this.sendImmediateLocalState();
    }

    // 2. Update remote 3D avatars & collect head positions for 3D acoustic voice engine
    for (const [id, peer] of this.peers) {
      const voiceLvl = this.voice.getPeerVoiceLevel(id);
      peer.avatar.setVoiceActivity(peer.speaking || voiceLvl > 0.03, voiceLvl);
      peer.avatar.update(dt);
      peer.avatar.root.visible = !this.world.isEyeTrialActive() && !peer.eyeTrial;

      let headVec = this.peerHeadScratch.get(id);
      if (!headVec) {
        headVec = new THREE.Vector3();
        this.peerHeadScratch.set(id, headVec);
      }
      peer.avatar.getHeadWorldPosition(headVec);
    }

    // 3. Update 3D HRTF + Wall Occlusion + Concrete/Chasm Reverb & Echo on incoming voices
    this.isolatedScratch.clear();
    for (const [id, peer] of this.peers) if (this.world.isEyeTrialActive() || peer.eyeTrial) this.isolatedScratch.add(id);
    this.voice.updateAcoustics(this.player.camera.position, this.peerHeadScratch, this.isolatedScratch);

    // 4. Refresh HUD roster distances & speaking badges ~4 times/sec
    this.rosterRefreshAccum += dt;
    if (this.rosterRefreshAccum >= 0.25) {
      this.rosterRefreshAccum = 0;
      this.emitStatus();
    }
  }

  public getLocalPlayerId(): string { return this.roomCode ? this.selfId : 'solo'; }

  /** Identified active positions used by host-authoritative area effects. */
  public getIdentifiedPlayerLocations(): Array<{ id: string; x: number; y: number; z: number }> {
    this.identifiedLocationsScratch.length = 0;
    if (this.player.isPlaying && this.player.phase !== 'dead_blackout' && !this.world.isEyeTrialActive()) {
      this.identifiedLocationsScratch.push({ id: this.getLocalPlayerId(), x: this.player.position.x, y: this.player.position.y, z: this.player.position.z });
    }
    if (this.roomCode) for (const peer of this.peers.values()) {
      if (peer.playing && !peer.eyeTrial && [peer.position.x, peer.position.y, peer.position.z].every(Number.isFinite)) {
        this.identifiedLocationsScratch.push({ id: peer.id, x: peer.position.x, y: peer.position.y, z: peer.position.z });
      }
    }
    return this.identifiedLocationsScratch;
  }
  public getSharedPlayerLocations(activeOnly = true): Array<{ x: number; y: number; z: number; yaw: number }> {
    const locations = (!activeOnly || this.player.isPlaying) && !this.world.isEyeTrialActive()
      ? [{ x: this.player.position.x, y: this.player.position.y, z: this.player.position.z, yaw: this.player.yaw }]
      : [];
    if (this.roomCode) for (const peer of this.peers.values()) {
      if ((!activeOnly || peer.playing) && !peer.eyeTrial && [peer.position.x, peer.position.y, peer.position.z, peer.yaw].every(Number.isFinite)) {
        locations.push({ x: peer.position.x, y: peer.position.y, z: peer.position.z, yaw: peer.yaw });
      }
    }
    return locations;
  }

  public getStatusSnapshot(): CoopStatusSnapshot {
    const roster: CoopRosterMember[] = [];
    if (this.roomCode) {
      roster.push({
        id: this.selfId,
        name: this.localName,
        modelId: this.localModelId,
        isHost: this.selfId === this.hostId,
        isSelf: true,
        speaking: this.voice.isTransmittingNow(),
      });
      for (const peer of this.peers.values()) {
        const dist = Math.round(this.player.position.distanceTo(peer.avatar.root.position));
        roster.push({
          id: peer.id,
          name: peer.name,
          modelId: peer.modelId,
          isHost: peer.id === this.hostId,
          isSelf: false,
          speaking: peer.speaking || this.voice.getPeerVoiceLevel(peer.id) > 0.03,
          distanceMeters: dist,
        });
      }
    }

    return {
      connected: Boolean(this.ws && this.ws.readyState === WebSocket.OPEN),
      inRoom: Boolean(this.roomCode),
      roomCode: this.roomCode,
      defaultServerRoomCode: this.defaultServerRoomCode,
      isHost: Boolean(this.roomCode && this.selfId === this.hostId),
      playerCount: this.roomCode ? 1 + this.peers.size : 1,
      maxPlayers: 4,
      roster,
      errorText: this.errorText,
    };
  }

  private emitStatus(): void {
    this.onStatusChanged?.(this.getStatusSnapshot());
  }
}
