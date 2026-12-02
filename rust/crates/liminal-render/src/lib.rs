//! # liminal-render
//!
//! Bevy 0.14 presentation layer for *Liminal Library Dream — 0.1 Rust Edition
//! (Library only)*.
//!
//! This crate is deliberately **Bevy-free**: it produces and describes everything
//! the GPU will receive, and it can be built and tested with no dependencies at
//! all.
//!
//! * [`mesh`] — chunk geometry (6 quads per box, baked vertical AO, book spines,
//!   separate emissive layer for lamps).
//! * [`palette`] — art direction: archive palette, sRGB→linear, flashlight cone,
//!   post stack values.
//! * [`avatar`] — remote reader rig and per-animation poses.
//! * [`input`] — key → `PlayerInput` mapping with hold/press distinction.
//! * [`audio`] — event → sound cue table (paths verified against `public/audio`).
//! * [`hud`] — text formatting for the overlay, roster and title card.
//!
//! The Bevy ECS shell lives in the separate `crates/liminal-game` workspace, which
//! depends on this crate and on `bevy`. Keeping it out of this crate means the
//! whole simulation/render-data half of the edition stays testable offline, and
//! only the small shell needs network access to build.
//!
//! ## Rendering approach
//!
//! A chunk (16.8 m × 16.8 m) is merged into one mesh for lit geometry and one for
//! emissive geometry. Static box geometry is a few thousand vertices per chunk,
//! which keeps draw calls in the low hundreds at the default render distance
//! while allowing the whole archive to be regenerated on a thread pool.

// Public API is documented where behaviour is non-obvious; catalogue types
// (sounds, keys, body parts) mirror the reference one-to-one and are
// self-describing, so missing-doc lints are off for build hygiene.
#![allow(missing_docs)]

pub mod audio;
pub mod avatar;
pub mod hud;
pub mod input;
pub mod mesh;
pub mod palette;

/// Degrees → radians, used to feed the sim's FOV into Bevy's perspective camera.
pub const DEG_TO_RAD: f32 = std::f32::consts::PI / 180.0;

/// Edition label reported by the binary banner and the HUD.
pub const EDITION: &str = "0.1 Rust Edition (Library only)";

/// Version string shared with the simulation crate.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Human-readable summary used by `liminal-library --about`.
pub fn about() -> String {
    format!(
        "Liminal Library Dream — {EDITION} v{VERSION}\n\
         Headless core + Bevy 0.14 presentation layer.\n\
         Simulation: liminal-sim {}",
        liminal_sim::VERSION,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn about_mentions_the_edition_and_version() {
        let text = about();
        assert!(text.contains("0.1 Rust Edition"));
        assert!(text.contains(VERSION));
        assert!(text.contains(liminal_sim::VERSION));
    }

    #[test]
    fn degree_conversion_is_exact_enough() {
        assert!((90.0 * DEG_TO_RAD - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
    }
}
