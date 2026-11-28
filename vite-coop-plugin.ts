import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import type { Plugin } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';

const MAX_PLAYERS_PER_ROOM = 4;

interface PlayerConn {
  id: string;
  ws: WebSocket;
  roomCode: string | null;
  slotIndex: number;
  name: string;
  modelId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  anim: string;
  wallRight: boolean;
  flashlight: boolean;
  speaking: boolean;
  playing: boolean;
  eyeTrial: boolean;
}

interface CoopRoom {
  code: string;
  hostId: string;
  worldSeed: number;
  cycleCount: number;
  isAbyss: boolean;
  players: Map<string, PlayerConn>;
}

function generateRoomCode(existing: Map<string, CoopRoom>): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    if (!existing.has(code)) return code;
  }
  return 'LMN9';
}

function generatePlayerId(): string {
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

function serializePeer(p: PlayerConn) {
  return {
    id: p.id,
    slotIndex: p.slotIndex,
    name: p.name,
    modelId: p.modelId,
    x: p.x,
    y: p.y,
    z: p.z,
    vx: p.vx,
    vy: p.vy,
    vz: p.vz,
    yaw: p.yaw,
    pitch: p.pitch,
    anim: p.anim,
    wallRight: p.wallRight,
    flashlight: p.flashlight,
    speaking: p.speaking,
    playing: p.playing,
    eyeTrial: p.eyeTrial,
  };
}

function attachCoopWebSocketRelay(httpServer: {
  on: (event: string, listener: (...args: any[]) => void) => void;
}) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, CoopRoom>();
  let latestHostedRoomCode: string | null = null;

  const sendJson = (ws: WebSocket, payload: unknown) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const broadcastRoomJson = (room: CoopRoom, payload: unknown, excludeId?: string) => {
    const raw = JSON.stringify(payload);
    for (const [pid, peer] of room.players) {
      if (pid === excludeId) continue;
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(raw);
      }
    }
  };

  const removePlayerFromRoom = (conn: PlayerConn) => {
    if (!conn.roomCode) return;
    const room = rooms.get(conn.roomCode);
    conn.roomCode = null;
    if (!room) return;

    room.players.delete(conn.id);
    if (room.players.size === 0) {
      rooms.delete(room.code);
      if (latestHostedRoomCode === room.code) {
        const remaining = Array.from(rooms.keys());
        latestHostedRoomCode = remaining.length > 0 ? remaining[remaining.length - 1] : null;
      }
      return;
    }

    // Reassign host if previous host disconnected
    if (room.hostId === conn.id) {
      const nextHost = room.players.values().next().value as PlayerConn | undefined;
      if (nextHost) {
        room.hostId = nextHost.id;
      }
    }

    broadcastRoomJson(room, {
      type: 'peer_left',
      playerId: conn.id,
      hostId: room.hostId,
    });
  };

  const pickFreeSlot = (room: CoopRoom): number => {
    const used = new Set<number>();
    for (const p of room.players.values()) {
      used.add(p.slotIndex);
    }
    for (let s = 0; s < MAX_PLAYERS_PER_ROOM; s++) {
      if (!used.has(s)) return s;
    }
    return 0;
  };

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = req.url || '';
    if (!url.startsWith('/coop-ws')) {
      return; // Let Vite HMR handle its own WebSocket upgrades untouched
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    const conn: PlayerConn = {
      id: generatePlayerId(),
      ws,
      roomCode: null,
      slotIndex: 0,
      name: 'Странник',
      modelId: 'archivist',
      x: 0,
      y: 0,
      z: 2.35,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      anim: 'idle',
      wallRight: false,
      flashlight: true,
      speaking: false,
      playing: false,
      eyeTrial: false,
    };

    sendJson(ws, {
      type: 'welcome',
      playerId: conn.id,
      defaultRoomCode: latestHostedRoomCode,
    });

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      // 1. Binary voice frame relay (ultra-low-latency over TCP/Porthole/WS!)
      if (isBinary) {
        if (!conn.roomCode) return;
        const room = rooms.get(conn.roomCode);
        if (!room || room.players.size <= 1) return;

        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);

        if (buf.length < 4 || buf.length > 24576) return;

        // Prepend 16-byte sender header: [magic 0x56, slotIndex, 14-byte ASCII playerId]
        const out = Buffer.allocUnsafe(16 + buf.length);
        out[0] = 0x56; // 'V'
        out[1] = conn.slotIndex & 0xff;
        out.fill(0, 2, 16);
        out.write(conn.id.slice(0, 14), 2, 'utf8');
        buf.copy(out, 16);

        for (const [pid, peer] of room.players) {
          if (pid === conn.id) continue;
          if (peer.ws.readyState === WebSocket.OPEN) {
            peer.ws.send(out, { binary: true });
          }
        }
        return;
      }

      // 2. JSON signaling & state messages
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'create_room': {
          removePlayerFromRoom(conn);
          conn.name = String(msg.name || 'Хранитель').slice(0, 22);
          conn.modelId = String(msg.modelId || 'archivist');
          conn.slotIndex = 0;

          const code = generateRoomCode(rooms);
          const room: CoopRoom = {
            code,
            hostId: conn.id,
            worldSeed: Number.isFinite(msg.worldSeed) ? Number(msg.worldSeed) : 1337,
            cycleCount: Number.isFinite(msg.cycleCount) ? Number(msg.cycleCount) : 1,
            isAbyss: Boolean(msg.isAbyss),
            players: new Map([[conn.id, conn]]),
          };
          conn.roomCode = code;
          rooms.set(code, room);
          latestHostedRoomCode = code;

          sendJson(ws, {
            type: 'room_joined',
            roomCode: code,
            playerId: conn.id,
            hostId: room.hostId,
            slotIndex: conn.slotIndex,
            worldSeed: room.worldSeed,
            cycleCount: room.cycleCount,
            isAbyss: room.isAbyss,
            peers: [],
          });
          break;
        }

        case 'join_room': {
          const requestedCode = String(msg.roomCode || '')
            .trim()
            .toUpperCase();
          const targetCode = requestedCode || latestHostedRoomCode || '';
          const room = rooms.get(targetCode);

          if (!room) {
            sendJson(ws, {
              type: 'coop_error',
              message: targetCode
                ? `Комната «${targetCode}» не найдена на этом сервере.`
                : 'На этом адресе ещё не создана открытая комната.',
            });
            return;
          }

          if (!room.players.has(conn.id) && room.players.size >= MAX_PLAYERS_PER_ROOM) {
            sendJson(ws, {
              type: 'coop_error',
              message: `Комната «${room.code}» заполнена (максимум ${MAX_PLAYERS_PER_ROOM} человека).`,
            });
            return;
          }

          removePlayerFromRoom(conn);
          conn.name = String(msg.name || 'Странник').slice(0, 22);
          conn.modelId = String(msg.modelId || 'sleeper');
          conn.slotIndex = pickFreeSlot(room);
          conn.roomCode = room.code;

          const existingPeers = Array.from(room.players.values()).map(serializePeer);
          room.players.set(conn.id, conn);

          sendJson(ws, {
            type: 'room_joined',
            roomCode: room.code,
            playerId: conn.id,
            hostId: room.hostId,
            slotIndex: conn.slotIndex,
            worldSeed: room.worldSeed,
            cycleCount: room.cycleCount,
            isAbyss: room.isAbyss,
            peers: existingPeers,
          });

          broadcastRoomJson(
            room,
            {
              type: 'peer_joined',
              peer: serializePeer(conn),
              hostId: room.hostId,
            },
            conn.id
          );
          break;
        }

        case 'leave_room': {
          removePlayerFromRoom(conn);
          sendJson(ws, { type: 'room_left' });
          break;
        }

        case 'update_profile': {
          if (typeof msg.name === 'string' && msg.name.trim()) {
            conn.name = msg.name.trim().slice(0, 22);
          }
          if (typeof msg.modelId === 'string') {
            conn.modelId = msg.modelId;
          }
          if (conn.roomCode) {
            const room = rooms.get(conn.roomCode);
            if (room) {
              broadcastRoomJson(
                room,
                {
                  type: 'peer_profile',
                  playerId: conn.id,
                  name: conn.name,
                  modelId: conn.modelId,
                },
                conn.id
              );
            }
          }
          break;
        }

        case 'state': {
          if (!conn.roomCode) return;
          const room = rooms.get(conn.roomCode);
          if (!room) return;

          conn.x = Number(msg.x) || 0;
          conn.y = Number(msg.y) || 0;
          conn.z = Number(msg.z) || 0;
          conn.vx = Number(msg.vx) || 0;
          conn.vy = Number(msg.vy) || 0;
          conn.vz = Number(msg.vz) || 0;
          conn.yaw = Number(msg.yaw) || 0;
          conn.pitch = Number(msg.pitch) || 0;
          conn.anim = String(msg.anim || 'idle');
          conn.wallRight = Boolean(msg.wallRight);
          conn.flashlight = Boolean(msg.flashlight);
          conn.speaking = Boolean(msg.speaking);
          conn.playing = Boolean(msg.playing);
          conn.eyeTrial = Boolean(msg.eyeTrial);

          broadcastRoomJson(
            room,
            {
              type: 'peer_state',
              id: conn.id,
              x: conn.x,
              y: conn.y,
              z: conn.z,
              vx: conn.vx,
              vy: conn.vy,
              vz: conn.vz,
              yaw: conn.yaw,
              pitch: conn.pitch,
              anim: conn.anim,
              wallRight: conn.wallRight,
              flashlight: conn.flashlight,
              speaking: conn.speaking,
              playing: conn.playing,
              eyeTrial: conn.eyeTrial,
            },
            conn.id
          );
          break;
        }

        case 'sfx': {
          if (!conn.roomCode) return;
          const room = rooms.get(conn.roomCode);
          if (!room) return;
          broadcastRoomJson(
            room,
            {
              type: 'peer_sfx',
              id: conn.id,
              kind: String(msg.kind || 'footstep_walk'),
              surface: String(msg.surface || 'wood'),
              x: Number(msg.x) || conn.x,
              y: Number(msg.y) || conn.y,
              z: Number(msg.z) || conn.z,
            },
            conn.id
          );
          break;
        }

        // World mutations are authoritative: only the current room host may
        // publish them. Other players can request an action from that host.
        case 'world_event': {
          if (!conn.roomCode || Buffer.byteLength(data.toString(), 'utf8') > 8192) return;
          const room = rooms.get(conn.roomCode);
          if (!room || room.hostId !== conn.id) return;
          broadcastRoomJson(room, { type: 'world_event', playerId: conn.id, payload: msg }, conn.id);
          break;
        }

        case 'world_request': {
          if (!conn.roomCode || Buffer.byteLength(data.toString(), 'utf8') > 8192) return;
          const room = rooms.get(conn.roomCode);
          if (!room) return;
          const host = room.players.get(room.hostId);
          if (host && host.id !== conn.id) sendJson(host.ws, { type: 'world_request', playerId: conn.id, payload: msg });
          break;
        }

        case 'world_sync': {
          if (!conn.roomCode) return;
          const room = rooms.get(conn.roomCode);
          if (!room || room.hostId !== conn.id) return;

          room.worldSeed = Number.isFinite(msg.worldSeed) ? Number(msg.worldSeed) : room.worldSeed;
          room.cycleCount = Number.isFinite(msg.cycleCount) ? Number(msg.cycleCount) : room.cycleCount;
          room.isAbyss = Boolean(msg.isAbyss);

          broadcastRoomJson(room, {
            type: 'world_sync',
            worldSeed: room.worldSeed,
            cycleCount: room.cycleCount,
            isAbyss: room.isAbyss,
            resetPositions: Boolean(msg.resetPositions),
          });
          break;
        }
      }
    });

    ws.on('close', () => {
      removePlayerFromRoom(conn);
    });

    ws.on('error', () => {
      removePlayerFromRoom(conn);
    });
  });
}

export function coopRelayPlugin(): Plugin {
  return {
    name: 'liminal-coop-ws-relay',
    configureServer(server) {
      if (server.httpServer) {
        attachCoopWebSocketRelay(server.httpServer);
      }
    },
    configurePreviewServer(server) {
      if (server.httpServer) {
        attachCoopWebSocketRelay(server.httpServer);
      }
    },
  };
}
