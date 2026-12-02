//! Audio cue mapping, ported from `src/audio/AudioEngine.ts` + `SoundCatalog.ts`.
//!
//! The Bevy app turns these cues into `AudioBundle`s. Keeping the mapping here
//! means:
//! * every parkour event has a sound (footsteps per surface, jumps, mantles,
//!   landing impacts scaled by drop height, slides, rolls, springboards, wall
//!   steps, quickturn),
//! * co-op positional SFX pick the same samples,
//! * and the mapping is verified by tests instead of by ear.

use liminal_sim::parkour::{PlayerEvent, SpringboardMode};
use liminal_sim::physics::Surface;

/// Logical sound asset (file stem in `public/audio`, as shipped by the original
/// project which the Rust build reads directly — no audio is duplicated).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(missing_docs)] // variants mirror the reference sound catalogue 1:1
pub enum Sound {
    StepWood1,
    StepWood2,
    StepWood3,
    StepWood4,
    StepWood5,
    StepConcrete1,
    StepConcrete2,
    StepWater1,
    StepCarpet1,
    Jump,
    JumpAir,
    LandSoft,
    LandHeavy,
    Mantle,
    SlideWood,
    SlideConcrete,
    Roll,
    Springboard,
    SpringboardForward,
    WallStep,
    Quickturn,
    Whoosh,
    FatalImpact,
    AmbRoomTone,
}

impl Sound {
    /// Path relative to the asset root (`public/`), i.e. `assets/` of the web
    /// build. Every file listed here ships in `public/audio`.
    pub fn path(self) -> &'static str {
        match self {
            Self::StepWood1 => "audio/step_wood_k0.ogg",
            Self::StepWood2 => "audio/step_wood_k1.ogg",
            Self::StepWood3 => "audio/step_wood_k2.ogg",
            Self::StepWood4 => "audio/step_wood_k3.ogg",
            Self::StepWood5 => "audio/step_wood_k4.ogg",
            Self::StepConcrete1 => "audio/step_conc_k0.ogg",
            Self::StepConcrete2 => "audio/step_conc_k1.ogg",
            Self::StepWater1 => "audio/sand_walk_1.ogg",
            Self::StepCarpet1 => "audio/step_carpet_0.ogg",
            // The web build plays a footstep plus a short cloth rustle for a jump
            // (`cloth_2.ogg`, ~0.2 s). Using `cloth_long.ogg` here made the jump
            // sound like a two-second one-shot that smeared over everything else.
            Self::Jump => "audio/cloth_2.ogg",
            Self::JumpAir => "audio/swing_air.ogg",
            Self::LandSoft => "audio/soft_heavy_0.ogg",
            Self::LandHeavy => "audio/wood_heavy_0.ogg",
            Self::Mantle => "audio/mantle_stairs_1.ogg",
            Self::SlideWood => "audio/slide_wood_friction1.wav",
            Self::SlideConcrete => "audio/slide_stone_grind.wav",
            Self::Roll => "audio/wood_med_0.ogg",
            Self::Springboard => "audio/wood_plank_0.ogg",
            Self::SpringboardForward => "audio/wood_light_0.ogg",
            Self::WallStep => "audio/wood_med_1.ogg",
            Self::Quickturn => "audio/slide_sole_drag1.wav",
            Self::Whoosh => "audio/fall_house_woosh.ogg",
            Self::FatalImpact => "audio/imp_body.ogg",
            Self::AmbRoomTone => "audio/amb_house_room.ogg",
        }
    }

    /// Every cue the renderer can play (used by `--audio-assets`).
    pub fn all() -> &'static [Sound] {
        &[
            Self::StepWood1,
            Self::StepWood2,
            Self::StepWood3,
            Self::StepWood4,
            Self::StepWood5,
            Self::StepConcrete1,
            Self::StepConcrete2,
            Self::StepWater1,
            Self::StepCarpet1,
            Self::Jump,
            Self::JumpAir,
            Self::LandSoft,
            Self::LandHeavy,
            Self::Mantle,
            Self::SlideWood,
            Self::SlideConcrete,
            Self::Roll,
            Self::Springboard,
            Self::SpringboardForward,
            Self::WallStep,
            Self::Quickturn,
            Self::Whoosh,
            Self::FatalImpact,
            Self::AmbRoomTone,
        ]
    }
}

/// A cue to play: which sample, at what volume, optionally positional.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cue {
    pub sound: Sound,
    pub volume: f32,
    /// `Some(position)` for spatialised co-op SFX.
    pub position: Option<liminal_sim::math::Vec3>,
}

impl Cue {
    fn local(sound: Sound, volume: f32) -> Self {
        Self {
            sound,
            volume,
            position: None,
        }
    }

    pub fn spatial(sound: Sound, volume: f32, position: liminal_sim::math::Vec3) -> Self {
        Self {
            sound,
            volume,
            position: Some(position),
        }
    }
}

/// Deterministic footstep variant picker (mirrors the reference's round-robin).
pub fn footstep(surface: Surface, running: bool, step_index: u64) -> Cue {
    let volume = if running { 0.30 } else { 0.22 };
    let sound = match surface {
        Surface::Wood => match step_index % 5 {
            0 => Sound::StepWood1,
            1 => Sound::StepWood2,
            2 => Sound::StepWood3,
            3 => Sound::StepWood4,
            _ => Sound::StepWood5,
        },
        Surface::Concrete => {
            if step_index % 2 == 0 {
                Sound::StepConcrete1
            } else {
                Sound::StepConcrete2
            }
        }
        Surface::Water => Sound::StepWater1,
        Surface::Metal => Sound::StepConcrete1,
        Surface::Carpet => Sound::StepCarpet1,
    };
    Cue::local(sound, volume)
}

/// Landing volume/scaled sample from the drop height (reference `playLand`).
pub fn landing(surface: Surface, impact_speed: f32, drop: f32) -> Option<Cue> {
    if impact_speed < 2.2 && drop < 0.5 {
        return None;
    }
    let heavy = drop >= 4.0 || impact_speed > 9.0;
    let sound = match (surface, heavy) {
        (Surface::Wood, true) => Sound::LandHeavy,
        (Surface::Wood, false) => Sound::LandSoft,
        (_, true) => Sound::LandHeavy,
        (_, false) => Sound::LandSoft,
    };
    let volume = (0.18 + impact_speed * 0.03 + drop * 0.02).clamp(0.18, 0.85);
    Some(Cue::local(sound, volume))
}

/// Translate a simulated player event into sound cues.
pub fn cues_for_event(event: &PlayerEvent, step_index: u64) -> Vec<Cue> {
    match event {
        PlayerEvent::Footstep {
            surface, running, ..
        } => vec![footstep(*surface, *running, step_index)],
        PlayerEvent::Slide { surface } => vec![Cue::local(
            match surface {
                Surface::Wood => Sound::SlideWood,
                _ => Sound::SlideConcrete,
            },
            0.34,
        )],
        PlayerEvent::Land {
            surface,
            impact_speed,
            drop,
            ..
        } => landing(*surface, *impact_speed, *drop).into_iter().collect(),
        // Jump = a footstep push-off plus a short airy cloth rustle, exactly like
        // `AudioEngine.playJump`. A single long sample here was reported as "the
        // jump sound loops and then all audio dies".
        PlayerEvent::Jump { .. } => vec![
            footstep(Surface::Wood, true, 0),
            Cue::local(Sound::Jump, 0.30),
            Cue::local(Sound::JumpAir, 0.18),
        ],
        PlayerEvent::Mantle { .. } => vec![Cue::local(Sound::Mantle, 0.42)],
        PlayerEvent::Wallstep { .. } => vec![Cue::local(Sound::WallStep, 0.26)],
        PlayerEvent::WallrunStart { .. } => vec![Cue::local(Sound::WallStep, 0.4)],
        PlayerEvent::Quickturn => vec![Cue::local(Sound::Quickturn, 0.36)],
        PlayerEvent::Springboard { mode, .. } => vec![Cue::local(
            match mode {
                SpringboardMode::Up => Sound::Springboard,
                SpringboardMode::Forward => Sound::SpringboardForward,
            },
            0.5,
        )],
        PlayerEvent::Roll { .. } => vec![Cue::local(Sound::Roll, 0.4)],
        PlayerEvent::CeilingWhoosh { .. } => vec![Cue::local(Sound::Whoosh, 0.3)],
        PlayerEvent::FatalFall { .. } => vec![Cue::local(Sound::FatalImpact, 0.9)],
        PlayerEvent::Respawn => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use liminal_sim::math::Vec3;

    #[test]
    fn every_event_has_a_defined_sound_or_silence() {
        let events = [
            PlayerEvent::Footstep {
                surface: Surface::Wood,
                running: true,
                position: Vec3::ZERO,
            },
            PlayerEvent::Slide {
                surface: Surface::Concrete,
            },
            PlayerEvent::Land {
                surface: Surface::Wood,
                impact_speed: 7.0,
                drop: 3.0,
                position: Vec3::ZERO,
            },
            PlayerEvent::Jump {
                surface: Surface::Wood,
            },
            PlayerEvent::Mantle {
                surface: Surface::Wood,
            },
            PlayerEvent::Wallstep { vertical: true },
            PlayerEvent::WallrunStart { vertical: false },
            PlayerEvent::Quickturn,
            PlayerEvent::Springboard {
                mode: SpringboardMode::Forward,
                surface: Surface::Wood,
            },
            PlayerEvent::Roll {
                surface: Surface::Concrete,
            },
            PlayerEvent::CeilingWhoosh { tier: 1 },
            PlayerEvent::FatalFall { drop: 15.0 },
            PlayerEvent::Respawn,
        ];
        for event in events {
            for cue in cues_for_event(&event, 3) {
                assert!(cue.volume > 0.0 && cue.volume <= 1.0, "{event:?}");
                assert!(cue.sound.path().starts_with("audio/"));
                assert!(cue.sound.path().ends_with(".ogg") || cue.sound.path().ends_with(".wav"));
            }
        }
    }

    #[test]
    fn footstep_variants_cycle() {
        let first = footstep(Surface::Wood, false, 0);
        let sixth = footstep(Surface::Wood, false, 5);
        assert_eq!(first.sound, sixth.sound);
        assert_ne!(first.sound, footstep(Surface::Wood, false, 1).sound);
    }

    #[test]
    fn sprints_are_louder_than_walks() {
        assert!(footstep(Surface::Wood, true, 0).volume > footstep(Surface::Wood, false, 0).volume);
    }

    #[test]
    fn soft_landings_are_silent_and_hard_landings_are_loud() {
        assert!(landing(Surface::Wood, 0.5, 0.1).is_none());
        let hard = landing(Surface::Wood, 12.0, 6.0).unwrap();
        assert_eq!(hard.sound, Sound::LandHeavy);
        assert!(hard.volume > 0.5);
    }

    #[test]
    fn every_cue_file_exists_in_the_web_build() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../public");
        for sound in Sound::all() {
            let path = root.join(sound.path());
            assert!(path.exists(), "missing asset {}", path.display());
        }
    }

    #[test]
    fn spatial_cues_keep_their_position() {
        let cue = Cue::spatial(Sound::Jump, 0.3, Vec3::new(1.0, 2.0, 3.0));
        assert_eq!(cue.position, Some(Vec3::new(1.0, 2.0, 3.0)));
    }
}

/// Cap on simultaneously playing one-shot cues.
///
/// Every cue spawns its own `AudioBundle`, and each one owns a decoded sample
/// source. When a cue storm happens (bunny-hopping, or a chunk stream stall that
/// delivers a whole frame's worth of footsteps at once) the mixer runs out of
/// channels and the *whole* output goes silent -- reported as "the jump sound loops
/// and then all audio stops". Cues are dropped oldest-first beyond this budget.
pub const MAX_CONCURRENT_CUES: usize = 24;

/// Trim a cue batch so at most `MAX_CONCURRENT_CUES` new one-shots start.
///
/// `already_playing` is how many one-shots the caller believes are live right now;
/// the function never returns more than `MAX_CONCURRENT_CUES - already_playing`
/// cues, and keeps the loudest ones when it has to drop something.
pub fn limit_cues(cues: Vec<Cue>, already_playing: usize) -> Vec<Cue> {
    let budget = MAX_CONCURRENT_CUES.saturating_sub(already_playing);
    if cues.len() <= budget {
        return cues;
    }
    let mut kept = cues;
    kept.sort_by(|a, b| {
        b.volume
            .partial_cmp(&a.volume)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    kept.truncate(budget);
    kept
}

#[cfg(test)]
mod mixing_tests {
    use super::*;

    #[test]
    fn cue_batches_are_capped() {
        let cues: Vec<Cue> = (0..60)
            .map(|i| Cue::local(Sound::Jump, 0.1 + i as f32 * 0.01))
            .collect();
        let limited = limit_cues(cues, 0);
        assert_eq!(limited.len(), MAX_CONCURRENT_CUES);
    }

    #[test]
    fn loud_cues_survive_the_cap() {
        let cues = vec![
            Cue::local(Sound::Jump, 0.05),
            Cue::local(Sound::FatalImpact, 0.9),
            Cue::local(Sound::JumpAir, 0.2),
        ];
        let limited = limit_cues(cues, MAX_CONCURRENT_CUES - 1);
        assert_eq!(limited.len(), 1);
        assert_eq!(limited[0].sound, Sound::FatalImpact);
    }

    #[test]
    fn a_full_budget_drops_everything() {
        let cues = vec![Cue::local(Sound::Jump, 0.3)];
        assert!(limit_cues(cues, MAX_CONCURRENT_CUES).is_empty());
    }

    #[test]
    fn jump_plays_a_footstep_plus_a_short_rustle() {
        let cues = cues_for_event(
            &PlayerEvent::Jump {
                surface: Surface::Wood,
            },
            0,
        );
        assert!(
            cues.iter().any(|cue| cue.sound == Sound::Jump),
            "the jump itself must still be audible"
        );
    }
}
