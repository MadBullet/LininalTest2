//! # liminal-sim
//!
//! Headless, deterministic simulation core for **Liminal Library Dream — 0.1 Rust
//! Edition (Library only)**.
//!
//! Every system in this crate is a direct port of the TypeScript v1.2.9 reference
//! (`src/player/PlayerController.ts`, `src/world/ChunkBuilder.ts`,
//! `src/coop/CoopManager.ts`, `src/coop/VoiceChat.ts`). The crate intentionally has
//! **zero external dependencies**: it can be compiled and unit-tested anywhere,
//! which makes the ported behaviour verifiable instead of merely "looks right".
//!
//! The renderer / app shell lives in the sibling crates `liminal-render` and
//! `liminal-library`.

pub mod math;
pub mod noise;
pub mod parkour;
pub mod physics;
pub mod world;
pub mod coop;
pub mod voice;
pub mod config;
pub mod sim;

pub use config::{GameConfig, SessionMode, ThreadBudget};
pub use coop::{CoopEvent, CoopSession};
pub use math::{Aabb, Vec3, Vec2};
pub use parkour::{MovePhase, Player, PlayerInput};
pub use sim::Simulation;
pub use world::{Chunk, ChunkKey, World};

/// Human-readable edition banner. Kept in the simulation crate so the CLI and the
/// Bevy HUD share one source of truth.
pub const EDITION: &str = "0.1 Rust Edition (Library only)";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
