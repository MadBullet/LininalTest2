import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createServer } from 'vite';
import { WebSocket } from 'ws';
import { createServer as createPortReservation } from 'node:net';
import { coopRelayPlugin } from '../vite-coop-plugin';
import { CoopManager } from '../src/coop/CoopManager';

class Peer {
  private messages: any[] = [];
  private waiters: Array<() => void> = [];
  constructor(readonly socket: WebSocket) {
    socket.on('message', data => {
      this.messages.push(JSON.parse(data.toString()));
      for (const wake of this.waiters.splice(0)) wake();
    });
  }
  async next(type: string): Promise<any> {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const index = this.messages.findIndex(m => m.type === type);
      if (index >= 0) return this.messages.splice(index, 1)[0];
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 100);
        this.waiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    throw new Error(`Timed out waiting for ${type}`);
  }
  send(msg: object): void { this.socket.send(JSON.stringify(msg)); }
  has(type: string): boolean { return this.messages.some(m => m.type === type); }
}

test('web relay creates rooms on request, relays player state, and transfers the host', async () => {
  const reservation = createPortReservation();
  await new Promise<void>((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', resolve);
  });
  const reserved = reservation.address();
  assert.ok(reserved && typeof reserved !== 'string');
  const port = reserved.port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const server = await createServer({
    configFile: false, logLevel: 'silent', plugins: [coopRelayPlugin()],
    server: { host: '127.0.0.1', port, strictPort: true },
  });
  const sockets: WebSocket[] = [];
  try {
    await server.listen();
    const address = server.httpServer?.address();
    assert.ok(address && typeof address !== 'string');
    const open = async (): Promise<Peer> => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/coop-ws`);
      sockets.push(socket);
      const peer = new Peer(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      });
      return peer;
    };
    const host = await open();
    const welcome = await host.next('welcome');
    assert.equal(welcome.defaultRoomCode, null);
    host.send({ type: 'create_room', name: 'Host', worldSeed: 42, cycleCount: 2 });
    const room = await host.next('room_joined');
    assert.equal(room.worldSeed, 42);
    assert.equal(room.hostId, welcome.playerId);

    const guest = await open();
    await guest.next('welcome');
    guest.send({ type: 'join_room', roomCode: room.roomCode, name: 'Guest' });
    const guestRoom = await guest.next('room_joined');
    assert.equal(guestRoom.worldSeed, 42);
    await host.next('peer_joined');
    const observer = await open();
    await observer.next('welcome');
    observer.send({ type: 'join_room', roomCode: room.roomCode, name: 'Observer' });
    await observer.next('room_joined');
    await host.next('peer_joined');
    await guest.next('peer_joined');

    guest.send({ type: 'state', x: 12, y: 3, z: -4, playing: true, eyeTrial: true, anim: 'springboard' });
    const state = await host.next('peer_state');
    assert.equal(state.x, 12);
    assert.equal(state.id, guestRoom.playerId);
    assert.equal(state.eyeTrial, true);
    assert.equal(state.anim, 'springboard');
    guest.send({ type: 'sfx', kind: 'springboard', surface: 'concrete', x: 12, y: 3, z: -4 });
    const springSfx = await host.next('peer_sfx');
    assert.equal(springSfx.kind, 'springboard');
    assert.equal(springSfx.surface, 'concrete');
    const late = await open();
    await late.next('welcome');
    late.send({ type: 'join_room', roomCode: room.roomCode, name: 'Late' });
    const lateRoom = await late.next('room_joined');
    assert.equal(lateRoom.peers.find((p: any) => p.id === guestRoom.playerId).eyeTrial, true);

    guest.send({ type: 'world_request', kind: 'shelf_tip', playerId: 'forged', data: { key: '0:1:1' } });
    const request = await host.next('world_request');
    assert.equal(request.playerId, guestRoom.playerId);
    assert.equal(request.payload.kind, 'shelf_tip');
    guest.send({ type: 'world_event', kind: 'forged' });
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(host.has('world_event'), false);
    assert.equal(observer.has('world_event'), false);
    assert.equal(observer.has('world_request'), false);
    host.send({ type: 'world_event', kind: 'shelf_state', playerId: 'forged', data: { key: '0:1:1' } });
    const event = await guest.next('world_event');
    assert.equal(event.playerId, welcome.playerId);
    assert.equal(event.payload.kind, 'shelf_state');
    assert.equal((await observer.next('world_event')).playerId, welcome.playerId);

    host.send({ type: 'leave_room' });
    const left = await guest.next('peer_left');
    assert.equal(left.hostId, guestRoom.playerId);
    await host.next('room_left');
    guest.send({ type: 'world_event', kind: 'after_host_change' });
    const afterTransfer = await observer.next('world_event');
    assert.equal(afterTransfer.playerId, guestRoom.playerId);
    assert.equal(afterTransfer.payload.kind, 'after_host_change');
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.close();
  }
});

test('switching to solo cancels a pending socket and ignores a delayed room response', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  let latest!: FakeSocket;
  class FakeSocket {
    static readonly OPEN = 1;
    readyState = 0;
    binaryType = '';
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    sent: string[] = [];
    constructor(_url: string) { latest = this; }
    close(): void { this.readyState = 3; this.onclose?.(); }
    send(data: string): void { this.sent.push(data); }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { protocol: 'http:', host: 'example.test' },
    setTimeout, clearTimeout,
  } });
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeSocket });
  try {
    const manager = Object.create(CoopManager.prototype) as any;
    Object.assign(manager, {
      connectionAttempt: 0, errorText: null, ws: null, roomCode: null,
      currentWsUrl: '', peers: new Map(), player: { coopSharedWorldMode: false },
      world: { replicateShelfState: false, setShelfInterestPositions() {} }, shelfRequests: new Map(),
      voice: { stopMicrophone() {}, clearAllPeers() {}, startMicrophone: async () => true },
      emitStatus() {},
    });
    const pending = manager.joinRoom('ABCD', '');
    assert.ok(latest);
    manager.leaveRoom();
    await pending;
    latest.onmessage?.({ data: JSON.stringify({ type: 'room_joined', roomCode: 'ABCD' }) });
    assert.equal(manager.roomCode, null);
    assert.equal(manager.player.coopSharedWorldMode, false);
    assert.deepEqual(latest.sent, []);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldSocket) Object.defineProperty(globalThis, 'WebSocket', oldSocket);
    else Reflect.deleteProperty(globalThis, 'WebSocket');
  }
});
