//! Remote reader avatars, ported from `src/coop/CharacterModel.ts`.
//!
//! The reference builds an articulated character out of primitives (coat, hood,
//! satchel, face mask) and animates it from the replicated `PlayerAnimState`. Here
//! we build the list of parts (box + colour + transform) so both the Bevy app and
//! the tests can consume the exact same layout.

use liminal_sim::coop::CharacterArchetype;
use liminal_sim::math::Vec3;
use liminal_sim::parkour::AnimState;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BodyPart {
    pub name: PartName,
    pub center: Vec3,
    pub half_extents: Vec3,
    pub color: [f32; 3],
    pub glow: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(missing_docs)] // part names are self-describing
pub enum PartName {
    Torso,
    Head,
    Hood,
    Mask,
    ArmLeft,
    ArmRight,
    LegLeft,
    LegRight,
    Satchel,
    Lantern,
}

/// Pose offsets applied on top of the base rig for each animation state.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Pose {
    /// Vertical body offset (crouch / roll / mantle).
    pub drop: f32,
    /// Forward pitch of the torso in radians (roll = full 360).
    pub torso_pitch: f32,
    /// Arm swing in radians (walk/sprint/wallrun).
    pub arm_swing: f32,
    /// Leg swing in radians.
    pub leg_swing: f32,
    /// Lateral lean in radians (wallrun).
    pub lean: f32,
    /// Overall scale (eye-trial / recursion anomalies in the reference).
    pub scale: f32,
}

impl Pose {
    pub fn for_anim(anim: AnimState, phase_time: f32) -> Self {
        let swing = (phase_time * 9.0).sin();
        let mut pose = Self {
            scale: 1.0,
            ..Default::default()
        };
        match anim {
            AnimState::Idle => {}
            AnimState::Walk => {
                pose.arm_swing = swing * 0.55;
                pose.leg_swing = swing * 0.62;
            }
            AnimState::Sprint => {
                pose.arm_swing = swing * 0.95;
                pose.leg_swing = swing * 1.05;
                pose.torso_pitch = 0.14;
            }
            AnimState::Crouch => {
                pose.drop = 0.34;
                pose.torso_pitch = 0.18;
            }
            AnimState::Slide => {
                pose.drop = 0.62;
                pose.torso_pitch = 0.42;
            }
            AnimState::Roll => {
                pose.drop = 0.55;
                pose.torso_pitch = phase_time * std::f32::consts::TAU;
            }
            AnimState::Jump => {
                pose.arm_swing = -0.55;
                pose.leg_swing = 0.35;
            }
            AnimState::Fall => {
                pose.arm_swing = -0.75;
                pose.leg_swing = -0.2;
            }
            AnimState::Mantle => {
                pose.drop = 0.22;
                pose.torso_pitch = 0.30;
                pose.arm_swing = -1.0;
            }
            AnimState::WallrunHoriz => {
                pose.lean = 0.34;
                pose.arm_swing = swing * 0.8;
                pose.leg_swing = swing * 0.9;
            }
            AnimState::WallrunVert => {
                pose.lean = -0.18;
                pose.arm_swing = swing * 0.45;
                pose.leg_swing = swing * 0.5;
            }
            AnimState::Springboard | AnimState::SpringboardForward => {
                pose.drop = -0.10;
                pose.arm_swing = -1.15;
                pose.leg_swing = 0.55;
            }
        }
        pose
    }
}

/// Build the avatar's parts for an archetype and pose.
pub fn build_rig(archetype: CharacterArchetype, pose: Pose, flashlight_on: bool) -> Vec<BodyPart> {
    let coat = archetype.coat_color();
    let accent = archetype.accent_color();
    let face = archetype.face_tone();
    let scale = pose.scale.max(0.05);
    let drop = pose.drop;
    let part = |name: PartName, center: Vec3, half: Vec3, color: [f32; 3], glow: bool| BodyPart {
        name,
        center: Vec3::new(center.x * scale, center.y * scale + drop, center.z * scale),
        half_extents: half * scale,
        color,
        glow,
    };

    // Legs swing about the hip: approximate by offsetting the feet forward/back.
    let leg_offset = pose.leg_swing * 0.18;
    let arm_offset = pose.arm_swing * 0.22;

    vec![
        part(PartName::Torso, Vec3::new(0.0, 1.05, 0.0), Vec3::new(0.24, 0.35, 0.13), coat, false),
        part(PartName::Head, Vec3::new(0.0, 1.59, 0.0), Vec3::new(0.15, 0.16, 0.14), face, false),
        // Hood shell, slightly larger than the head and pushed back.
        part(PartName::Hood, Vec3::new(0.0, 1.62, 0.06), Vec3::new(0.19, 0.19, 0.15), coat, false),
        // Porcelain half-mask.
        part(PartName::Mask, Vec3::new(0.0, 1.57, -0.13), Vec3::new(0.11, 0.10, 0.02), accent, false),
        part(
            PartName::ArmLeft,
            Vec3::new(-0.31, 1.03, arm_offset),
            Vec3::new(0.065, 0.36, 0.07),
            coat,
            false,
        ),
        part(
            PartName::ArmRight,
            Vec3::new(0.31, 1.03, -arm_offset),
            Vec3::new(0.065, 0.36, 0.07),
            coat,
            false,
        ),
        part(
            PartName::LegLeft,
            Vec3::new(-0.14, 0.38, leg_offset),
            Vec3::new(0.075, 0.36, 0.08),
            coat,
            false,
        ),
        part(
            PartName::LegRight,
            Vec3::new(0.14, 0.38, -leg_offset),
            Vec3::new(0.075, 0.36, 0.08),
            coat,
            false,
        ),
        // Satchel strap across the chest.
        part(PartName::Satchel, Vec3::new(0.16, 0.92, -0.10), Vec3::new(0.10, 0.14, 0.06), accent, false),
        part(
            PartName::Lantern,
            Vec3::new(-0.30, 1.22, -0.12),
            Vec3::new(0.06, 0.07, 0.06),
            [1.0, 0.72, 0.34],
            flashlight_on,
        ),
    ]
}

/// Simple velocity-driven animation timer used by remote readers.
#[derive(Debug, Clone, Copy, Default)]
pub struct AnimClock {
    pub phase: f32,
}

impl AnimClock {
    pub fn advance(&mut self, dt: f32, speed: f32) {
        self.phase += dt * (speed * 1.4).max(0.6);
        if self.phase > 1_000.0 {
            self.phase -= 1_000.0;
        }
    }

    pub fn pose(&self, anim: AnimState) -> Pose {
        Pose::for_anim(anim, self.phase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all_archetypes() -> [CharacterArchetype; 4] {
        [
            CharacterArchetype::Archivist,
            CharacterArchetype::Sleeper,
            CharacterArchetype::Surveyor,
            CharacterArchetype::Scribe,
        ]
    }

    #[test]
    fn rig_has_every_part_for_every_archetype() {
        for archetype in all_archetypes() {
            let parts = build_rig(archetype, Pose::default(), true);
            assert_eq!(parts.len(), 10);
            for name in [
                PartName::Torso,
                PartName::Head,
                PartName::Hood,
                PartName::Mask,
                PartName::ArmLeft,
                PartName::ArmRight,
                PartName::LegLeft,
                PartName::LegRight,
                PartName::Satchel,
                PartName::Lantern,
            ] {
                assert!(parts.iter().any(|p| p.name == name), "missing {name:?}");
            }
        }
    }

    #[test]
    fn lantern_glow_tracks_flashlight_state() {
        let on = build_rig(CharacterArchetype::Archivist, Pose::default(), true);
        let off = build_rig(CharacterArchetype::Archivist, Pose::default(), false);
        assert!(on.iter().find(|p| p.name == PartName::Lantern).unwrap().glow);
        assert!(!off.iter().find(|p| p.name == PartName::Lantern).unwrap().glow);
    }

    #[test]
    fn crouch_and_slide_lower_the_body() {
        let idle = Pose::for_anim(AnimState::Idle, 0.0);
        let crouch = Pose::for_anim(AnimState::Crouch, 0.0);
        let slide = Pose::for_anim(AnimState::Slide, 0.0);
        assert!(crouch.drop > idle.drop);
        assert!(slide.drop > crouch.drop);
    }

    #[test]
    fn roll_spins_the_torso_a_full_turn() {
        let start = Pose::for_anim(AnimState::Roll, 0.0);
        let mid = Pose::for_anim(AnimState::Roll, 0.5);
        assert!((start.torso_pitch).abs() < 1e-5);
        assert!((mid.torso_pitch - std::f32::consts::PI).abs() < 1e-4);
    }

    #[test]
    fn animation_clock_advances_with_speed() {
        let mut clock = AnimClock::default();
        clock.advance(0.1, 6.0);
        let fast = clock.phase;
        let mut slow = AnimClock::default();
        slow.advance(0.1, 0.5);
        assert!(fast > slow.phase);
    }
}
