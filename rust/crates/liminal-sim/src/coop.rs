//! Cooperative session model.
//!
//! Ports the semantics of `src/coop/CoopManager.ts` and the relay in
//! `vite-coop-plugin.ts`: rooms of up to four readers, a host that owns the
//! authoritative world (seed), peer state at ~20 Hz, chat, SFX relay, world
//! events and binary voice frames.
//!
//! The module is transport-agnostic: [`CoopSession`] holds the room/player state
//! and produces [`CoopOutgoing`] messages for whatever transports the app wires
//! up (TCP in `liminal-library`, WebSocket for browser peers). That keeps the
//! co-op logic unit-testable without sockets.

use crate::parkour::AnimState;
use crate::math::Vec3;
use std::collections::HashMap;

pub const MAX_PLAYERS_PER_ROOM: usize = 4;
const ROOM_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CharacterArchetype {
    Archivist,
    Sleeper,
    Surveyor,
    Scribe,
}

impl CharacterArchetype {
    pub fn from_name(name: &str) -> Self {
        match name {
            "sleeper" => Self::Sleeper,
            "surveyor" => Self::Surveyor,
            "scribe" => Self::Scribe,
            _ => Self::Archivist,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Archivist => "archivist",
            Self::Sleeper => "sleeper",
            Self::Surveyor => "surveyor",
            Self::Scribe => "scribe",
        }
    }

    /// Coat colour from `CHARACTER_ARCHETYPES` in `src/coop/CharacterModel.ts`.
    pub fn coat_color(self) -> [f32; 3] {
        match self {
            Self::Archivist => [0.122, 0.114, 0.106],
            Self::Sleeper => [0.227, 0.220, 0.208],
            Self::Surveyor => [0.145, 0.165, 0.149],
            Self::Scribe => [0.098, 0.102, 0.118],
        }
    }

    pub fn accent_color(self) -> [f32; 3] {
        match self {
            Self::Archivist => [0.608, 0.482, 0.282],
            Self::Sleeper => [0.553, 0.514, 0.451],
            Self::Surveyor => [0.651, 0.518, 0.306],
            Self::Scribe => [0.710, 0.690, 0.643],
        }
    }

    pub fn face_tone(self) -> [f32; 3] {
        match self {
            Self::Archivist => [0.796, 0.733, 0.651],
            Self::Sleeper => [0.812, 0.769, 0.706],
            Self::Surveyor => [0.776, 0.710, 0.624],
            Self::Scribe => [0.863, 0.843, 0.808],
        }
    }
}

/// Compact per-player replication state (20 Hz), matching the `state` message of
/// the TypeScript co-op manager.
#[derive(Debug, Clone, PartialEq)]
pub struct PeerState {
    pub id: u64,
    pub name: String,
    pub archetype: CharacterArchetype,
    pub position: Vec3,
    pub velocity: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub anim: AnimState,
    pub wall_on_right: bool,
    pub flashlight: bool,
    pub speaking: bool,
    pub playing: bool,
}

impl PeerState {
    pub fn new(id: u64, name: impl Into<String>) -> Self {
        Self {
            id,
            name: name.into(),
            archetype: CharacterArchetype::Archivist,
            position: Vec3::new(0.0, 0.0, 2.35),
            velocity: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            anim: AnimState::Idle,
            wall_on_right: false,
            flashlight: true,
            speaking: false,
            playing: false,
        }
    }

    pub fn lerp_towards(&mut self, other: &PeerState, blend: f32) {
        self.position = self.position.lerp(other.position, blend);
        self.yaw = lerp_angle(self.yaw, other.yaw, blend);
        self.pitch += (other.pitch - self.pitch) * blend;
        self.velocity = self.velocity.lerp(other.velocity, blend);
        self.anim = other.anim;
        self.wall_on_right = other.wall_on_right;
        self.flashlight = other.flashlight;
        self.speaking = other.speaking;
        self.playing = other.playing;
    }
}

fn lerp_angle(from: f32, to: f32, t: f32) -> f32 {
    let mut delta = to - from;
    while delta > std::f32::consts::PI {
        delta -= std::f32::consts::TAU;
    }
    while delta < -std::f32::consts::PI {
        delta += std::f32::consts::TAU;
    }
    from + delta * t
}

/// Local player's interactive action broadcast to peers (the `sfx` message).
#[derive(Debug, Clone, PartialEq)]
pub enum SfxKind {
    StepWalk,
    StepSprint,
    Jump,
    Land,
    Mantle,
    Roll,
    Springboard,
    SpringboardForward,
    Wallrun,
}

impl SfxKind {
    pub fn code(&self) -> &'static str {
        match self {
            Self::StepWalk => "step_walk",
            Self::StepSprint => "step_sprint",
            Self::Jump => "jump",
            Self::Land => "land",
            Self::Mantle => "mantle",
            Self::Roll => "roll",
            Self::Springboard => "springboard",
            Self::SpringboardForward => "springboard_forward",
            Self::Wallrun => "wallrun",
        }
    }
}

/// Authoritative world events published by the host.
#[derive(Debug, Clone, PartialEq)]
pub enum WorldEvent {
    ShelfState { key: String, state: f32 },
    ShelfExpired { key: String },
    SeedChanged { seed: u32 },
}

/// A binary voice frame addressed to peers.
#[derive(Debug, Clone, PartialEq)]
pub struct VoiceFrame {
    pub sender_slot: u8,
    pub sender_id: u64,
    pub payload: Vec<u8>,
}

/// Messages produced by the session for the transport layer to deliver.
#[derive(Debug, Clone, PartialEq)]
pub enum CoopOutgoing {
    /// Broadcast a state snapshot to every peer.
    State(PeerState),
    Chat { from: String, text: String },
    Sfx { slot: u8, kind: SfxKind, position: Vec3 },
    WorldEvent(WorldEvent),
    Voice(VoiceFrame),
}

#[derive(Debug, Clone, PartialEq)]
pub enum CoopEvent {
    RoomJoined { code: String, local_id: u64, host_id: u64, slot: u8 },
    RoomLeft,
    PeerJoined(u64),
    PeerLeft(u64),
    Chat { from: u64, text: String },
    Sfx { from: u64, kind: SfxKind, position: Vec3 },
    WorldEvent { from: u64, event: WorldEvent },
    Voice(VoiceFrame),
    Error(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoopRole {
    Unjoined,
    Host,
    Client,
}

/// The local participant's co-op session.
pub struct CoopSession {
    pub nickname: String,
    pub archetype: CharacterArchetype,
    pub local_id: u64,
    pub host_id: u64,
    pub room_code: Option<String>,
    pub slot: u8,
    pub world_seed: u32,
    pub role: CoopRole,
    /// Committed remote state (network-authoritative, interpolated by the renderer).
    pub peers: HashMap<u64, PeerState>,
    /// Smoothed render state used for avatars.
    pub peers_render: HashMap<u64, PeerState>,
    pub local_state: PeerState,
    outgoing: Vec<CoopOutgoing>,
    state_accumulator: f32,
}

impl CoopSession {
    pub fn offline(nickname: impl Into<String>) -> Self {
        Self {
            nickname: nickname.into(),
            archetype: CharacterArchetype::Archivist,
            local_id: 0,
            host_id: 0,
            room_code: None,
            slot: 0,
            world_seed: 1337,
            role: CoopRole::Unjoined,
            peers: HashMap::new(),
            peers_render: HashMap::new(),
            local_state: PeerState::new(0, "Reader"),
            outgoing: Vec::new(),
            state_accumulator: 0.0,
        }
    }

    pub fn is_connected(&self) -> bool {
        self.room_code.is_some()
    }

    pub fn is_host(&self) -> bool {
        self.role == CoopRole::Host
    }

    pub fn player_count(&self) -> usize {
        if self.is_connected() {
            1 + self.peers.len()
        } else {
            1
        }
    }

    pub fn mark_joined(&mut self, code: impl Into<String>, local_id: u64, host_id: u64, slot: u8) {
        self.room_code = Some(code.into());
        self.local_id = local_id;
        self.host_id = host_id;
        self.slot = slot;
        self.role = if local_id == host_id {
            CoopRole::Host
        } else {
            CoopRole::Client
        };
        self.local_state.id = local_id;
    }

    pub fn mark_left(&mut self) {
        self.room_code = None;
        self.role = CoopRole::Unjoined;
        self.peers.clear();
        self.peers_render.clear();
    }

    /// Update the local avatar state used for replication.
    pub fn set_local_state(&mut self, state: PeerState) {
        self.local_state = state;
        self.local_state.id = self.local_id;
    }

    /// Call every frame. Emits a state broadcast every `dt` accumulation of 50 ms
    /// (20 Hz), matching the TypeScript co-op manager.
    pub fn tick(&mut self, dt: f32) -> Vec<CoopOutgoing> {
        if !self.is_connected() {
            return Vec::new();
        }
        self.state_accumulator += dt;
        if self.state_accumulator >= 0.05 {
            self.state_accumulator = 0.0;
            self.outgoing.push(CoopOutgoing::State(self.local_state.clone()));
        }
        // Smooth remote avatars: 12/s blend like `sync_remote_avatars`.
        let blend = 1.0 - (-12.0 * dt).exp();
        for (id, target) in &self.peers {
            let entry = self
                .peers_render
                .entry(*id)
                .or_insert_with(|| target.clone());
            entry.lerp_towards(target, blend);
        }
        let known: Vec<u64> = self.peers_render.keys().copied().collect();
        for id in known {
            if !self.peers.contains_key(&id) {
                self.peers_render.remove(&id);
            }
        }
        std::mem::take(&mut self.outgoing)
    }

    pub fn queue(&mut self, message: CoopOutgoing) {
        self.outgoing.push(message);
    }

    pub fn queue_voice(&mut self, payload: Vec<u8>) {
        if self.is_connected() {
            self.outgoing.push(CoopOutgoing::Voice(VoiceFrame {
                sender_slot: self.slot,
                sender_id: self.local_id,
                payload,
            }));
        }
    }

    /// Apply an incoming peer state, returning the corresponding event.
    pub fn apply_peer_state(&mut self, state: PeerState) -> Option<CoopEvent> {
        if state.id == self.local_id {
            return None;
        }
        let is_new = !self.peers.contains_key(&state.id);
        self.peers.insert(state.id, state.clone());
        self.peers_render
            .entry(state.id)
            .or_insert_with(|| state.clone());
        if is_new {
            Some(CoopEvent::PeerJoined(state.id))
        } else {
            None
        }
    }

    pub fn remove_peer(&mut self, id: u64) -> Option<CoopEvent> {
        self.peers.remove(&id);
        self.peers_render.remove(&id);
        // Host migration: the reference promotes the next player when the host
        // disconnects.
        if id == self.host_id {
            if let Some(next) = self.peers.keys().min().copied() {
                self.host_id = next;
                self.role = if next == self.local_id {
                    CoopRole::Host
                } else {
                    CoopRole::Client
                };
            }
        }
        Some(CoopEvent::PeerLeft(id))
    }

    pub fn receive(&mut self, event: CoopEvent) -> Option<CoopEvent> {
        match &event {
            CoopEvent::PeerJoined(_) | CoopEvent::PeerLeft(_) | CoopEvent::RoomJoined { .. } => {
                Some(event)
            }
            CoopEvent::RoomLeft => {
                self.mark_left();
                Some(event)
            }
            CoopEvent::Voice(frame) => {
                // Voice is consumed by the audio mixer, not by session state.
                Some(CoopEvent::Voice(frame.clone()))
            }
            _ => Some(event),
        }
    }
}

/// Generate a room code using the reference alphabet (no ambiguous characters).
pub fn generate_room_code(existing: impl Fn(&str) -> bool, mut rng: impl FnMut() -> f32) -> String {
    for _ in 0..100 {
        let mut code = String::with_capacity(4);
        for _ in 0..4 {
            let index = (rng() * ROOM_ALPHABET.len() as f32) as usize;
            code.push(ROOM_ALPHABET[index.min(ROOM_ALPHABET.len() - 1)] as char);
        }
        if !existing(&code) {
            return code;
        }
    }
    "LMN9".to_string()
}

/// Pick the lowest free slot in a room of up to four readers.
pub fn pick_free_slot(used: &[u8]) -> u8 {
    for slot in 0..MAX_PLAYERS_PER_ROOM as u8 {
        if !used.contains(&slot) {
            return slot;
        }
    }
    0
}

/// Where a remote reader stands relative to the local listener, in metres, for
/// spatialised voice and positional SFX.
pub fn spatial_gain_and_pan(listener: Vec3, yaw: f32, source: Vec3) -> (f32, f32) {
    let right = Vec3::new(yaw.cos(), 0.0, -yaw.sin());
    let delta = source - listener;
    let distance = delta.length();
    let gain = (1.0 - distance / 26.0).clamp(0.0, 1.0).powi(2);
    let direction = delta.normalize_or_zero();
    let pan = (direction.dot(right) * 0.65).clamp(-0.8, 0.8);
    (gain, pan)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_broadcast_runs_at_twenty_hertz() {
        let mut session = CoopSession::offline("Reader");
        session.mark_joined("ABCD", 0, 0, 0);
        let mut messages = 0;
        for _ in 0..60 {
            messages += session
                .tick(1.0 / 60.0)
                .into_iter()
                .filter(|m| matches!(m, CoopOutgoing::State(_)))
                .count();
        }
        assert_eq!(messages, 20, "one second of frames must yield 20 broadcasts");
    }

    #[test]
    fn joining_a_room_sets_role_and_slots() {
        let mut session = CoopSession::offline("Reader");
        session.mark_joined("QWER", 7, 3, 2);
        assert!(session.is_connected());
        assert_eq!(session.role, CoopRole::Client);
        assert_eq!(session.player_count(), 1);

        let mut host = CoopSession::offline("Host");
        host.mark_joined("QWER", 3, 3, 0);
        assert!(host.is_host());
    }

    #[test]
    fn peer_states_interpolate_and_expire() {
        let mut session = CoopSession::offline("Reader");
        session.mark_joined("ABCD", 0, 0, 0);
        let mut state = PeerState::new(5, "Surveyor");
        state.position = Vec3::new(10.0, 0.0, 10.0);
        assert_eq!(session.apply_peer_state(state).unwrap(), CoopEvent::PeerJoined(5));
        assert_eq!(session.apply_peer_state(PeerState::new(5, "Surveyor")), None);
        for _ in 0..30 {
            session.tick(1.0 / 60.0);
        }
        let render = session.peers_render.get(&5).unwrap();
        assert!(render.position.x < 10.0, "render state must chase the target");
        assert_eq!(session.remove_peer(5), Some(CoopEvent::PeerLeft(5)));
        assert!(session.peers.is_empty());
    }

    #[test]
    fn host_migrates_when_the_host_leaves() {
        let mut session = CoopSession::offline("Client");
        session.mark_joined("ABCD", 1, 1, 0);
        session.apply_peer_state(PeerState::new(4, "Scribe"));
        session.apply_peer_state(PeerState::new(9, "Sleeper"));
        session.remove_peer(1);
        assert_eq!(session.host_id, 4);
    }

    #[test]
    fn voice_frames_carry_the_sender_slot() {
        let mut session = CoopSession::offline("Reader");
        session.mark_joined("ABCD", 2, 0, 2);
        session.queue_voice(vec![1, 2, 3]);
        let out = session.tick(0.06);
        let frame = out
            .iter()
            .find_map(|m| match m {
                CoopOutgoing::Voice(frame) => Some(frame.clone()),
                _ => None,
            })
            .expect("voice frame");
        assert_eq!(frame.sender_slot, 2);
        assert_eq!(frame.sender_id, 2);
    }

    #[test]
    fn room_codes_avoid_ambiguous_characters() {
        let code = generate_room_code(|_| false, || 0.5);
        assert_eq!(code.len(), 4);
        for ch in code.chars() {
            assert!("ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(ch));
        }
    }

    #[test]
    fn slots_are_reused_after_leaving() {
        assert_eq!(pick_free_slot(&[0, 1, 2, 3]), 0);
        assert_eq!(pick_free_slot(&[0, 2, 3]), 1);
    }

    #[test]
    fn spatial_gain_falls_off_with_distance() {
        let (near, _) = spatial_gain_and_pan(Vec3::ZERO, 0.0, Vec3::new(0.0, 0.0, -2.0));
        let (far, _) = spatial_gain_and_pan(Vec3::ZERO, 0.0, Vec3::new(0.0, 0.0, -20.0));
        assert!(near > far);
        assert!(far < near * 0.2, "near {near} far {far}");
    }
}
