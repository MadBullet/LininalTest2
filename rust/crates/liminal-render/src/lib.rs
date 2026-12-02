//! # liminal-render
//!
//! Bevy 0.14 presentation layer for *Liminal Library Dream — 0.1 Rust Edition
//! (Library only)*.
//!
//! The crate is split in two halves on purpose:
//!
//! * **Always compiled, no Bevy required** — [`mesh`] (chunk geometry building),
//!   [`palette`] (art direction), [`avatar`] (remote reader rigs), [`input`]
//!   (key mapping), [`audio`] (event → sound cue mapping) and [`hud`] (text
//!   formatting). These are unit tested against the simulation, so the visual
//!   data the GPU will receive is verified even without a GPU.
//! * **Behind the `bevy-app` feature** — [`bevy_app`], the actual ECS shell
//!   (window, camera, lights, mesh upload, avatars, audio, HUD systems).
//!
//! ## Why the split
//!
//! This port was produced in an environment without crates.io access, so the
//! Bevy dependency cannot be downloaded or compiled there. Everything that could
//! be verified without Bevy *is* verified; the ECS systems were written against
//! the Bevy 0.14 sources and are hand-checked only. See `rust/README.md` for the
//! exact steps (and the disclaimer) for building the graphical client.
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

#[cfg(feature = "bevy-app")]
pub mod bevy_app;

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
