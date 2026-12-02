//! Parkour controller — the heart of the port.
//!
//! Direct port of `PlayerController` from `src/player/PlayerController.ts`
//! (v1.2.9 "Natural movement"). It implements, in the same order and with the
//! same constants as the TypeScript reference:
//!
//! * smooth sprint acceleration (`sprintLerp`, 0.65/s ramp between 4.15 and 6.85 m/s)
//! * head bob (8.2/11.2 Hz, 0.042/0.066 m) with half-cycle footsteps
//! * jump nod, landing dip, height-scaled landing squat
//! * crouch / power slide with friction decay
//! * landing skill roll with 360° camera roll-over and fall survival up to 20.5 m
//! * automatic ledge mantle + Catalyst springboard (up / forward) plants
//! * Mirror's Edge vertical climb & curved horizontal wallrun with quickturn
//! * coyote time, jump buffering, ceiling bonks, ceiling-breach climbing
//! * fatal falls, blackout and respawn on the entrance balcony

use crate::math::{Vec2, Vec3};
use crate::physics::{
    resolve_horizontal, resolve_vertical_dt, Collider, CollisionProvider, Surface, StepResult,
    CROUCH_PLAYER_HEIGHT, GRAVITY, PLAYER_RADIUS, STAND_PLAYER_HEIGHT,
};

// ---------------------------------------------------------------------------
// Constants — mirrored verbatim from the TypeScript reference.
// ---------------------------------------------------------------------------
pub const STAND_EYE_HEIGHT: f32 = 1.70;
pub const CROUCH_EYE_HEIGHT: f32 = 1.04;
pub const SLIDE_EYE_HEIGHT: f32 = 0.76;

pub const WALK_SPEED: f32 = 4.15;
pub const CROUCH_SPEED: f32 = 2.25;
pub const SPRINT_SPEED: f32 = 6.85;
pub const JUMP_VELOCITY: f32 = 7.35;

pub const SPRINT_RAMP_SPEED: f32 = 0.65;
pub const BOB_FREQ_WALK: f32 = 8.2;
pub const BOB_FREQ_SPRINT: f32 = 11.2;
pub const BOB_FREQ_CROUCH: f32 = 6.0;
pub const BOB_AMP_WALK: f32 = 0.042;
pub const BOB_AMP_SPRINT: f32 = 0.066;
pub const BOB_AMP_CROUCH: f32 = 0.022;
pub const JUMP_NOD: f32 = 0.07;

// Springboard (Catalyst rebound) tuning.
pub const SPRINGBOARD_MAX_HEIGHT: f32 = 1.05;
pub const SPRINGBOARD_MIN_HEIGHT: f32 = 0.08;
pub const SPRINGBOARD_MIN_SPEED: f32 = 1.15;
pub const SPRINGBOARD_LIFETIME: f32 = 1.65;
pub const SPRINGBOARD_HOLD_THRESHOLD: f32 = 0.085;
pub const SPRINGBOARD_PLANT_UP_DURATION: f32 = 0.22;
pub const SPRINGBOARD_PLANT_FWD_DURATION: f32 = 0.175;
pub const SPRINGBOARD_POST_MANTLE_UP_DURATION: f32 = 0.11;
pub const SPRINGBOARD_POST_MANTLE_FWD_DURATION: f32 = 0.085;
pub const SPRINGBOARD_UP_VELOCITY: f32 = 11.85;
pub const SPRINGBOARD_UP_MAX_CARRY: f32 = 3.15;
pub const SPRINGBOARD_FWD_UP_VELOCITY: f32 = 7.45;
pub const SPRINGBOARD_FWD_SPEED: f32 = 11.6;
pub const SPRINGBOARD_FWD_BOOST_TIME: f32 = 0.85;
pub const SPRINGBOARD_GRACE_TIME: f32 = 0.14;

// Mirror's Edge wallrun limits.
pub const WALLRUN_HORIZ_AWAY_MAX_YAW: f32 = 68.0 * std::f32::consts::PI / 180.0;
pub const WALLRUN_HORIZ_WALL_MAX_YAW: f32 = 10.0 * std::f32::consts::PI / 180.0;
pub const WALLRUN_VERT_MAX_YAW: f32 = 1.32;
pub const QUICKTURN_DURATION: f32 = 0.32;
pub const QUICKTURN_HORIZ_DURATION: f32 = 0.22;
pub const QUICKTURN_HORIZ_ANGLE_RAD: f32 = 62.0 * std::f32::consts::PI / 180.0;
pub const QUICKTURN_TARGET_PITCH: f32 = 0.055;
pub const WALLRUN_QUICKTURN_HANG: f32 = 0.42;

// Landing roll.
pub const ROLL_MIN_DROP: f32 = 2.4;
pub const ROLL_DURATION: f32 = 0.56;
pub const ROLL_BUFFER_WINDOW: f32 = 0.30;
pub const ROLL_SURVIVAL_MAX_HEIGHT: f32 = 20.5;

// Landing squat + fatal falls.
pub const MIN_SQUAT_DROP: f32 = 1.75;
pub const MAX_SQUAT_DROP: f32 = 11.5;
pub const MIN_SQUAT_DIP: f32 = 0.26;
pub const MAX_SQUAT_DIP: f32 = 0.78;
pub const FATAL_FALL_HEIGHT: f32 = 13.8;

pub const SPAWN_POSITION: Vec3 = Vec3::new(0.0, 0.0, 2.35);
pub const SPAWN_YAW: f32 = 0.0;
pub const SPAWN_PITCH: f32 = -0.05;
pub const COYOTE_TIME: f32 = 0.13;
pub const JUMP_BUFFER_TIME: f32 = 0.14;
pub const DEATH_DURATION: f32 = 3.35;

/// Movement state machine, matching `DreamPhase` in the reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MovePhase {
    Normal,
    Mantling,
    SpringboardPlant,
    WallrunVert,
    WallrunHoriz,
    Rolling,
    Sliding,
    DeadBlackout,
}

impl MovePhase {
    pub fn label(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Mantling => "mantling",
            Self::SpringboardPlant => "springboard_plant",
            Self::WallrunVert => "wallrun_vert",
            Self::WallrunHoriz => "wallrun_horiz",
            Self::Rolling => "rolling",
            Self::Sliding => "sliding",
            Self::DeadBlackout => "dead_blackout",
        }
    }

    pub fn is_wallrun(self) -> bool {
        matches!(self, Self::WallrunVert | Self::WallrunHoriz)
    }
}

/// Animation state broadcast to co-op peers, matching `PlayerAnimState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum AnimState {
    #[default]
    Idle,
    Walk,
    Sprint,
    Crouch,
    Slide,
    Roll,
    Jump,
    Fall,
    Mantle,
    WallrunHoriz,
    WallrunVert,
    Springboard,
    SpringboardForward,
}

impl AnimState {
    pub fn code(self) -> u8 {
        match self {
            Self::Idle => 0,
            Self::Walk => 1,
            Self::Sprint => 2,
            Self::Crouch => 3,
            Self::Slide => 4,
            Self::Roll => 5,
            Self::Jump => 6,
            Self::Fall => 7,
            Self::Mantle => 8,
            Self::WallrunHoriz => 9,
            Self::WallrunVert => 10,
            Self::Springboard => 11,
            Self::SpringboardForward => 12,
        }
    }

    pub fn from_code(code: u8) -> Self {
        match code {
            1 => Self::Walk,
            2 => Self::Sprint,
            3 => Self::Crouch,
            4 => Self::Slide,
            5 => Self::Roll,
            6 => Self::Jump,
            7 => Self::Fall,
            8 => Self::Mantle,
            9 => Self::WallrunHoriz,
            10 => Self::WallrunVert,
            11 => Self::Springboard,
            12 => Self::SpringboardForward,
            _ => Self::Idle,
        }
    }
}

/// One frame of player intent. Produced by the keyboard (or by a test).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PlayerInput {
    pub forward: f32,
    pub strafe: f32,
    pub sprint: bool,
    pub crouch_held: bool,
    pub crouch_pressed: bool,
    /// Space held (long hold enables the upward springboard).
    pub jump_held: bool,
    /// Space pressed this frame (consumed by the controller).
    pub jump_pressed: bool,
    /// E held (forward springboard / mantle assist).
    pub use_held: bool,
    /// Q pressed (quickturn during a wallrun).
    pub quickturn_pressed: bool,
    /// Push-to-talk for voice chat.
    pub talk: bool,
    /// Toggle the flashlight (F). One-shot, like `flashlight_toggle` in the TS
    /// controller.
    pub flashlight_toggle: bool,
    /// Return to the entrance hall (R): respawns on the balcony.
    pub return_to_entrance: bool,
}

impl PlayerInput {
    pub fn holding_spring_key(&self) -> bool {
        self.jump_held || self.use_held
    }

    pub fn has_move_intent(&self) -> bool {
        self.forward != 0.0 || self.strafe != 0.0
    }
}

/// Side-effects emitted by a simulation step: audio cues, death events, network
/// SFX broadcasts and cosmetic timers. The renderer consumes these instead of the
/// controller owning audio devices, which keeps the sim headless and testable.
#[derive(Debug, Clone, PartialEq)]
pub enum PlayerEvent {
    Footstep { surface: Surface, running: bool, position: Vec3 },
    Slide { surface: Surface },
    Land { surface: Surface, impact_speed: f32, drop: f32, position: Vec3 },
    Jump { surface: Surface },
    Mantle { surface: Surface },
    Wallstep { vertical: bool },
    WallrunStart { vertical: bool },
    Quickturn,
    Springboard { mode: SpringboardMode, surface: Surface },
    Roll { surface: Surface },
    CeilingWhoosh { tier: i32 },
    FatalFall { drop: f32 },
    Respawn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpringboardMode {
    Up,
    Forward,
}

impl SpringboardMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Up => "up",
            Self::Forward => "forward",
        }
    }
}

/// Water sample for the chunk under the player (ported from `queryWaterAt`).
/// The archive theme has no pools by default, so this is `None` on dry land.
#[derive(Debug, Clone, Copy)]
pub struct WaterSample {
    pub in_water: bool,
    pub shallow: bool,
    pub eye_submerged: bool,
    pub submerged_depth: f32,
    pub surface_y: f32,
}

/// The local player. Field order mirrors the reference class so the port is easy
/// to diff against the TypeScript.
#[derive(Debug, Clone)]
pub struct Player {
    // -- transform -----------------------------------------------------------
    pub position: Vec3,
    pub velocity: Vec3,
    pub yaw: f32,
    pub pitch: f32,

    // -- locomotion ----------------------------------------------------------
    pub phase: MovePhase,
    pub grounded: bool,
    pub sprint_lerp: f32,
    pub crouching: bool,
    pub sliding: bool,
    pub slide_timer: f32,
    pub slide_speed: f32,
    pub slide_dir: Vec2,
    pub rolling: bool,
    pub roll_timer: f32,
    pub roll_speed: f32,
    pub roll_dir: Vec2,
    pub roll_buffer_timer: f32,
    pub roll_pitch_offset: f32,
    pub roll_cam_roll_offset: f32,
    pub roll_eye_dip: f32,
    pub forward_spring_boost_timer: f32,

    // -- timers --------------------------------------------------------------
    pub coyote_timer: f32,
    pub jump_buffer_timer: f32,
    pub space_hold_time: f32,
    pub use_hold_time: f32,
    pub fall_peak_y: f32,
    pub has_jumped_in_air: bool,
    pub has_vert_wallran_in_air: bool,
    pub death_timer: f32,
    pub blackout_progress: f32,
    pub was_in_water: bool,
    pub in_shallow_water: bool,
    pub is_swimming: bool,
    pub is_underwater: bool,
    pub swim_stroke_timer: f32,
    pub last_whoosh_tier: i32,

    // -- camera feel ---------------------------------------------------------
    pub bob_phase: f32,
    pub bob_amount: f32,
    pub current_eye_height: f32,
    pub landing_dip: f32,
    pub squat_timer: f32,
    pub squat_duration: f32,
    pub squat_amplitude: f32,
    pub camera_roll: f32,
    pub target_camera_roll: f32,
    pub lateral_eye_offset: f32,
    pub jump_nod_pitch: f32,
    pub wallrun_nod_pitch: f32,
    pub base_fov: f32,
    pub fov: f32,

    // -- mantle --------------------------------------------------------------
    pub mantle_timer: f32,
    pub mantle_duration: f32,
    pub mantle_start: Vec3,
    pub mantle_end: Vec3,
    pub mantle_collider: Option<Collider>,
    pub mantle_rise: f32,
    pub mantle_entry_speed: f32,
    pub last_mantle_collider: Option<Collider>,
    pub mantle_same_cooldown: f32,

    // -- wallrun -------------------------------------------------------------
    pub wall_normal: Vec2,
    pub wall_tangent: Vec2,
    pub wall_climb_collider: Option<Collider>,
    pub wall_timer: f32,
    pub wall_step_timer: f32,
    pub wall_speed: f32,
    pub wall_speed_ratio: f32,
    pub wall_max_duration: f32,
    pub wall_on_right: bool,
    pub wall_base_yaw: f32,
    pub wall_quickturned: bool,
    pub wall_apex_hang_timer: f32,
    pub vert_sway_phase: f32,
    pub neck_strain_roll: f32,
    pub wallrun_shake_x: f32,
    pub wallrun_shake_z: f32,
    pub wallrun_shake_timer: f32,
    pub last_wall_normal: Vec2,
    pub same_wall_lock_timer: f32,

    // -- quickturn -----------------------------------------------------------
    pub quickturn_active: bool,
    pub quickturn_timer: f32,
    pub quickturn_duration: f32,
    pub quickturn_start_yaw: f32,
    pub quickturn_start_pitch: f32,
    pub quickturn_target_yaw: f32,
    pub quickturn_target_pitch: f32,
    pub quickturn_roll_offset: f32,
    pub quickturn_dir: f32,

    // -- springboard ---------------------------------------------------------
    pub springboard_ready: bool,
    pub springboard_used: bool,
    pub jump_from_ground: bool,
    pub springboard_start_y: f32,
    pub springboard_time: f32,
    pub springboard_grace_timer: f32,
    pub springboard_grace_collider: Option<Collider>,
    pub springboard_plant_timer: f32,
    pub springboard_plant_duration: f32,
    pub springboard_plant_mode: SpringboardMode,
    pub springboard_plant_collider: Option<Collider>,
    pub springboard_plant_start: Vec3,
    pub springboard_plant_end: Vec3,
    pub springboard_plant_vel: Vec2,
    pub springboard_plant_carry_speed: f32,
    pub springboard_visual_time: f32,
    pub springboard_visual_mode: SpringboardMode,

    // -- world interaction ---------------------------------------------------
    pub current_surface: Surface,
    pub flashlight_on: bool,
    pub max_distance: f32,
    pub cycle_count: u32,
    pub fatal_drop: f32,
    pub last_impact_speed: f32,
    pub step_count: u64,
    pub anim: AnimState,

    // -- intent hints captured by the caller before helper scans ------------
    pub moving_forward_hint: bool,
    pub holding_spring_hint: bool,

    // -- scratch -------------------------------------------------------------
    nearby: Vec<Collider>,
    pub events: Vec<PlayerEvent>,
}

impl Default for Player {
    fn default() -> Self {
        Self {
            position: SPAWN_POSITION,
            velocity: Vec3::ZERO,
            yaw: SPAWN_YAW,
            pitch: SPAWN_PITCH,
            phase: MovePhase::Normal,
            grounded: true,
            sprint_lerp: 0.0,
            crouching: false,
            sliding: false,
            slide_timer: 0.0,
            slide_speed: 0.0,
            slide_dir: Vec2::ZERO,
            rolling: false,
            roll_timer: 0.0,
            roll_speed: 0.0,
            roll_dir: Vec2::ZERO,
            roll_buffer_timer: 0.0,
            roll_pitch_offset: 0.0,
            roll_cam_roll_offset: 0.0,
            roll_eye_dip: 0.0,
            forward_spring_boost_timer: 0.0,
            coyote_timer: COYOTE_TIME,
            jump_buffer_timer: 0.0,
            space_hold_time: 0.0,
            use_hold_time: 0.0,
            fall_peak_y: SPAWN_POSITION.y,
            has_jumped_in_air: false,
            has_vert_wallran_in_air: false,
            death_timer: 0.0,
            blackout_progress: 0.0,
            was_in_water: false,
            in_shallow_water: false,
            is_swimming: false,
            is_underwater: false,
            swim_stroke_timer: 0.0,
            last_whoosh_tier: 0,
            bob_phase: 0.0,
            bob_amount: 0.0,
            current_eye_height: STAND_EYE_HEIGHT,
            landing_dip: 0.0,
            squat_timer: 0.0,
            squat_duration: 0.0,
            squat_amplitude: 0.0,
            camera_roll: 0.0,
            target_camera_roll: 0.0,
            lateral_eye_offset: 0.0,
            jump_nod_pitch: 0.0,
            wallrun_nod_pitch: 0.0,
            base_fov: 72.0,
            fov: 72.0,
            mantle_timer: 0.0,
            mantle_duration: 0.36,
            mantle_start: SPAWN_POSITION,
            mantle_end: SPAWN_POSITION,
            mantle_collider: None,
            mantle_rise: 0.0,
            mantle_entry_speed: 0.0,
            last_mantle_collider: None,
            mantle_same_cooldown: 0.0,
            wall_normal: Vec2::ZERO,
            wall_tangent: Vec2::ZERO,
            wall_climb_collider: None,
            wall_timer: 0.0,
            wall_step_timer: 0.0,
            wall_speed: 0.0,
            wall_speed_ratio: 0.0,
            wall_max_duration: 0.0,
            wall_on_right: false,
            wall_base_yaw: 0.0,
            wall_quickturned: false,
            wall_apex_hang_timer: 0.0,
            vert_sway_phase: 0.0,
            neck_strain_roll: 0.0,
            wallrun_shake_x: 0.0,
            wallrun_shake_z: 0.0,
            wallrun_shake_timer: 0.0,
            last_wall_normal: Vec2::ZERO,
            same_wall_lock_timer: 0.0,
            quickturn_active: false,
            quickturn_timer: 0.0,
            quickturn_duration: QUICKTURN_DURATION,
            quickturn_start_yaw: 0.0,
            quickturn_start_pitch: 0.0,
            quickturn_target_yaw: 0.0,
            quickturn_target_pitch: 0.0,
            quickturn_roll_offset: 0.0,
            quickturn_dir: 1.0,
            springboard_ready: false,
            springboard_used: false,
            jump_from_ground: false,
            springboard_start_y: 0.0,
            springboard_time: 0.0,
            springboard_grace_timer: 0.0,
            springboard_grace_collider: None,
            springboard_plant_timer: 0.0,
            springboard_plant_duration: SPRINGBOARD_PLANT_UP_DURATION,
            springboard_plant_mode: SpringboardMode::Up,
            springboard_plant_collider: None,
            springboard_plant_start: Vec3::ZERO,
            springboard_plant_end: Vec3::ZERO,
            springboard_plant_vel: Vec2::ZERO,
            springboard_plant_carry_speed: 0.0,
            springboard_visual_time: 0.0,
            springboard_visual_mode: SpringboardMode::Up,
            current_surface: Surface::Wood,
            flashlight_on: false,
            max_distance: 0.0,
            cycle_count: 1,
            fatal_drop: 0.0,
            last_impact_speed: 0.0,
            step_count: 0,
            anim: AnimState::Idle,
            moving_forward_hint: false,
            holding_spring_hint: false,
            nearby: Vec::with_capacity(64),
            events: Vec::new(),
        }
    }
}

#[inline]
fn wrap_angle(angle: f32) -> f32 {
    let mut value = angle;
    while value > std::f32::consts::PI {
        value -= std::f32::consts::TAU;
    }
    while value < -std::f32::consts::PI {
        value += std::f32::consts::TAU;
    }
    value
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Nearest vertical shelf face beside the airborne player (wallrun probe).
#[derive(Debug, Clone, Copy)]
struct WallCandidate {
    collider: Collider,
    nx: f32,
    nz: f32,
    closest_x: f32,
    closest_z: f32,
}

impl Player {
    pub fn new() -> Self {
        Self::default()
    }

    /// Vertical eye offset ignoring cosmetic layers.
    pub fn eye_height(&self) -> f32 {
        self.current_eye_height
    }

    pub fn horizontal_speed(&self) -> f32 {
        self.velocity.length_xz()
    }

    pub fn take_events(&mut self) -> Vec<PlayerEvent> {
        std::mem::take(&mut self.events)
    }

    pub fn active_height(&self) -> f32 {
        if self.crouching || self.sliding {
            CROUCH_PLAYER_HEIGHT
        } else {
            STAND_PLAYER_HEIGHT
        }
    }

    fn emit(&mut self, event: PlayerEvent) {
        // Keep the queue bounded for long sessions; the renderer drains every frame.
        if self.events.len() < 64 {
            self.events.push(event);
        }
    }

    /// Debug/telemetry snapshot used by the CLI and the co-op nameplate HUD.
    pub fn debug_line(&self) -> String {
        format!(
            "pos ({:.2}, {:.2}, {:.2}) vel |{:.2}| sprint {:.2} phase {} anim {:?} grounded {} surface {}",
            self.position.x,
            self.position.y,
            self.position.z,
            self.horizontal_speed(),
            self.sprint_lerp,
            self.phase.label(),
            self.anim,
            self.grounded,
            self.current_surface.label()
        )
    }

    /// Mouse/keyboard look. `delta` is in radians; the caller applies sensitivity.
    pub fn apply_look(&mut self, delta_yaw: f32, delta_pitch: f32) {
        self.yaw = wrap_angle(self.yaw + delta_yaw);
        self.pitch = (self.pitch + delta_pitch).clamp(-std::f32::consts::FRAC_PI_2 * 0.99, std::f32::consts::FRAC_PI_2 * 0.99);
        if let Some((min, max)) = self.wallrun_yaw_bounds() {
            let relative = wrap_angle(self.yaw - self.wall_base_yaw);
            self.yaw = self.wall_base_yaw + relative.clamp(min, max);
        }
    }

    /// Neck-tethered look limits during wallruns (see `getWallrunYawBounds`).
    fn wallrun_yaw_bounds(&self) -> Option<(f32, f32)> {
        match self.phase {
            MovePhase::WallrunHoriz => Some(if self.wall_on_right {
                (-WALLRUN_HORIZ_WALL_MAX_YAW, WALLRUN_HORIZ_AWAY_MAX_YAW)
            } else {
                (-WALLRUN_HORIZ_AWAY_MAX_YAW, WALLRUN_HORIZ_WALL_MAX_YAW)
            }),
            MovePhase::WallrunVert => Some((-WALLRUN_VERT_MAX_YAW, WALLRUN_VERT_MAX_YAW)),
            _ => None,
        }
    }

    fn refresh_nearby<W: CollisionProvider>(
        &mut self,
        world: &W,
        radius: f32,
        min_y: f32,
        max_y: f32,
    ) {
        self.nearby.clear();
        world.query_colliders(
            self.position.x,
            self.position.z,
            radius,
            min_y,
            max_y,
            &mut self.nearby,
        );
    }

    fn is_springboard_prop(&self, collider: &Collider) -> bool {
        if collider.springboard_prop {
            return true;
        }
        // Low vertical surfaces with a walkable top act as springboards too.
        collider.bounds.height() <= SPRINGBOARD_MAX_HEIGHT + 0.05 && collider.top_y() > collider.min_y()
    }

    fn is_shelf_top_clear<W: CollisionProvider>(
        &self,
        world: &W,
        target_x: f32,
        target_z: f32,
        shelf_top_y: f32,
        ignore: &Collider,
    ) -> bool {
        let ceiling = world.ceiling_limit(target_x, shelf_top_y, target_z);
        if shelf_top_y > ceiling - STAND_PLAYER_HEIGHT - 0.15 {
            return false;
        }
        for other in &self.nearby {
            if other.bounds == ignore.bounds {
                continue;
            }
            let b = &other.bounds;
            if target_x + 0.18 > b.min.x
                && target_x - 0.18 < b.max.x
                && target_z + 0.18 > b.min.z
                && target_z - 0.18 < b.max.z
                && b.max.y > shelf_top_y + 0.35
                && b.min.y < shelf_top_y + STAND_PLAYER_HEIGHT
            {
                return false;
            }
        }
        true
    }

    fn has_springboard_headroom<W: CollisionProvider>(
        &self,
        world: &W,
        collider: &Collider,
        x: f32,
        z: f32,
    ) -> bool {
        let b = &collider.bounds;
        let (fx, fz) = b.closest_xz(x, z);
        if (x - fx).hypot(z - fz) > PLAYER_RADIUS + 0.03 {
            return false;
        }
        if world.ceiling_limit(fx, collider.top_y(), fz) < collider.top_y() + STAND_PLAYER_HEIGHT + 0.35 {
            return false;
        }
        self.is_shelf_top_clear(world, fx, fz, collider.top_y(), collider)
    }

    fn held_springboard_mode(&self) -> Option<SpringboardMode> {
        if self.use_hold_time >= SPRINGBOARD_HOLD_THRESHOLD {
            Some(SpringboardMode::Forward)
        } else if self.space_hold_time >= SPRINGBOARD_HOLD_THRESHOLD {
            Some(SpringboardMode::Up)
        } else {
            None
        }
    }

    fn key_springboard_mode(&self, input: &PlayerInput) -> Option<SpringboardMode> {
        // The physics-time variant used by landing/contact paths: any hold counts.
        if input.use_held {
            Some(SpringboardMode::Forward)
        } else if input.jump_held {
            Some(SpringboardMode::Up)
        } else {
            None
        }
    }

    /// Port of `getSpringboardMode`: eligibility gate for a landing rebound.
    fn springboard_mode_for<W: CollisionProvider>(
        &self,
        world: &W,
        collider: &Collider,
        x: f32,
        z: f32,
        input: &PlayerInput,
    ) -> Option<SpringboardMode> {
        let rise = collider.top_y() - self.springboard_start_y;
        if !self.springboard_ready
            || self.springboard_used
            || self.phase != MovePhase::Normal
            || !self.has_jumped_in_air
            || self.crouching
            || self.sliding
            || self.rolling
            || self.springboard_time > SPRINGBOARD_LIFETIME
            || rise < SPRINGBOARD_MIN_HEIGHT
            || rise > SPRINGBOARD_MAX_HEIGHT + 1e-6
        {
            return None;
        }
        let mode = self.key_springboard_mode(input)?;
        if self.horizontal_speed() < SPRINGBOARD_MIN_SPEED {
            return None;
        }
        if !self.has_springboard_headroom(world, collider, x, z) {
            return None;
        }
        Some(mode)
    }
}


// ---------------------------------------------------------------------------
// Main update
// ---------------------------------------------------------------------------

impl Player {
    /// Advance the controller by `dt` seconds. `dt` is clamped to 50 ms like the
    /// reference (`Math.min(0.05, dt)`), so a stalled frame cannot tunnel through
    /// the world.
    pub fn update<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: PlayerInput,
        dt: f32,
        water: Option<WaterSample>,
    ) -> &[PlayerEvent] {
        let dt = dt.clamp(0.0, 0.05);
        if dt <= 0.0 {
            return &self.events;
        }
        // One-shot actions from the keyboard. Handle them before anything else so
        // they cannot be swallowed by a phase transition in the same step.
        if input.flashlight_toggle {
            self.flashlight_on = !self.flashlight_on;
        }
        if input.return_to_entrance && self.phase != MovePhase::DeadBlackout {
            self.respawn_on_balcony();
            self.emit(PlayerEvent::Respawn);
        }

        self.update_hold_timers(&input, dt);
        self.update_quickturn(dt);
        self.decay_transient_camera_state(dt);
        self.update_springboard_timers(dt);

        let active_squat = self.update_landing_squat(dt);

        match self.phase {
            MovePhase::DeadBlackout => {
                self.death_timer += dt;
                self.blackout_progress = (self.blackout_progress + dt * 5.5).min(1.0);
                if self.death_timer >= DEATH_DURATION {
                    self.respawn_on_balcony();
                    self.emit(PlayerEvent::Respawn);
                }
                self.sync_camera_pose();
                return &self.events;
            }
            MovePhase::Mantling => {
                self.step_mantle(world, dt);
                self.sync_camera_pose();
                return &self.events;
            }
            MovePhase::SpringboardPlant => {
                self.step_springboard_plant(world, &input, dt);
                self.sync_camera_pose();
                return &self.events;
            }
            MovePhase::WallrunVert => {
                self.step_wallrun_vert(world, &input, dt);
                self.sync_camera_pose();
                return &self.events;
            }
            MovePhase::WallrunHoriz => {
                self.step_wallrun_horiz(world, &input, dt);
                self.sync_camera_pose();
                return &self.events;
            }
            _ => {}
        }

        self.update_ground_state(world, water, &input, dt);
        self.update_crouch_lifecycle(&input);
        let wish = self.compute_wish(&input);
        self.moving_forward_hint = input.forward > 0.0;
        self.holding_spring_hint = input.holding_spring_key();

        if self.rolling {
            self.step_roll(&input, dt);
        } else if self.sliding {
            self.step_slide(&input, dt);
        } else {
            self.target_camera_roll = 0.0;
            self.step_normal_locomotion(&input, wish, dt, active_squat);
        }

        if self.try_springboard_grace(world, &input, dt) {
            self.sync_camera_pose();
            return &self.events;
        }
        if self.try_springboard_under_feet(world, &input, dt) {
            self.sync_camera_pose();
            return &self.events;
        }

        self.try_jump(&input);

        let gravity_scale = world.gravity_multiplier(self.position.x, self.position.y, self.position.z).max(0.05);
        let max_up = 16.0;
        self.velocity.y = (self.velocity.y - GRAVITY * gravity_scale * dt).max(-26.5).min(max_up);

        let look_fx = -self.yaw.sin();
        let look_fz = -self.yaw.cos();
        let moving_forward_speed = self.velocity.x * look_fx + self.velocity.z * look_fz;
        let pure_strafe = input.forward <= 0.0 && input.strafe != 0.0;
        let wants_auto_climb = input.forward >= 0.0
            && !pure_strafe
            && (input.forward > 0.0
                || input.jump_held
                || input.use_held
                || self.jump_buffer_timer > 0.0
                || moving_forward_speed > 1.45);

        if !self.grounded && self.phase == MovePhase::Normal && wants_auto_climb {
            if let Some((target, collider)) = self.find_mantle_target(world, None) {
                self.start_mantle(target, Some(collider), &input);
                self.sync_camera_pose();
                return &self.events;
            }
        }

        if !self.grounded && self.phase == MovePhase::Normal && self.try_enter_wallrun(world, &input) {
            self.sync_camera_pose();
            return &self.events;
        }

        self.move_and_collide(world, &input, dt);
        if self.phase == MovePhase::DeadBlackout || self.phase == MovePhase::SpringboardPlant {
            self.sync_camera_pose();
            return &self.events;
        }

        if !self.grounded && self.phase == MovePhase::Normal && wants_auto_climb {
            if let Some((target, collider)) = self.find_mantle_target(world, None) {
                self.start_mantle(target, Some(collider), &input);
                self.sync_camera_pose();
                return &self.events;
            }
        }

        // Furthest exploration distance from the entrance balcony.
        if self.phase == MovePhase::Normal {
            let distance = (self.position.x * self.position.x
                + (self.position.z - SPAWN_POSITION.z).powi(2))
            .sqrt();
            if distance > self.max_distance {
                self.max_distance = distance;
            }
        }

        // Wind whoosh when crossing a tier during a long fall.
        if !self.grounded {
            let active_drop = self.fall_peak_y - self.position.y;
            let tier = tier_index_at_y(self.position.y);
            if active_drop > 11.0 && tier != self.last_whoosh_tier {
                self.last_whoosh_tier = tier;
                self.emit(PlayerEvent::CeilingWhoosh { tier });
            }
        } else {
            self.last_whoosh_tier = tier_index_at_y(self.position.y);
        }

        self.update_head_motion(&input, dt);
        self.update_camera_targets(&input, dt);
        self.sync_camera_pose();
        self.sync_animation();

        // Fall out of the world (the abyss has no floor by design).
        if self.position.y < -60.0 {
            self.trigger_fatal_fall(0.0);
        }
        if self.position.y > -60.0 && self.position.y < -14.0 && self.phase == MovePhase::Normal {
            // Deep abyss: treat as a fall into the shaft, respawn on the balcony.
            self.respawn_on_balcony();
            self.emit(PlayerEvent::Respawn);
        }

        &self.events
    }

    fn update_hold_timers(&mut self, input: &PlayerInput, dt: f32) {
        self.space_hold_time = if input.jump_held {
            self.space_hold_time + dt
        } else {
            0.0
        };
        self.use_hold_time = if input.use_held {
            self.use_hold_time + dt
        } else {
            0.0
        };
        if self.roll_buffer_timer > 0.0 {
            self.roll_buffer_timer = (self.roll_buffer_timer - dt).max(0.0);
        }
        if self.mantle_same_cooldown > 0.0 {
            self.mantle_same_cooldown = (self.mantle_same_cooldown - dt).max(0.0);
            if self.mantle_same_cooldown <= 0.0 {
                self.last_mantle_collider = None;
            }
        }
        if input.jump_pressed {
            self.jump_buffer_timer = JUMP_BUFFER_TIME;
        }
        if input.crouch_pressed && !self.grounded {
            self.roll_buffer_timer = ROLL_BUFFER_WINDOW;
        }
    }

    fn update_quickturn(&mut self, dt: f32) {
        if self.quickturn_active {
            self.quickturn_timer += dt;
            let t = (self.quickturn_timer / self.quickturn_duration.max(0.05)).min(1.0);
            let ease = 0.5 - 0.5 * (t * std::f32::consts::PI).cos();
            self.yaw = lerp(self.quickturn_start_yaw, self.quickturn_target_yaw, ease);
            self.pitch = lerp(self.quickturn_start_pitch, self.quickturn_target_pitch, ease);
            self.quickturn_roll_offset = (t * std::f32::consts::PI).sin() * 0.085 * self.quickturn_dir;
            if t >= 1.0 {
                self.quickturn_active = false;
                self.yaw = self.quickturn_target_yaw;
                self.pitch = self.quickturn_target_pitch;
                self.quickturn_roll_offset = 0.0;
            }
        } else {
            self.quickturn_roll_offset = lerp(self.quickturn_roll_offset, 0.0, dt * 18.0);
        }
    }

    fn decay_transient_camera_state(&mut self, dt: f32) {
        if !self.phase.is_wallrun() {
            self.neck_strain_roll = lerp(self.neck_strain_roll, 0.0, dt * 14.0);
            self.wallrun_shake_x = lerp(self.wallrun_shake_x, 0.0, dt * 14.0);
            self.wallrun_shake_z = lerp(self.wallrun_shake_z, 0.0, dt * 14.0);
        }
        self.wallrun_nod_pitch = lerp(self.wallrun_nod_pitch, 0.0, dt * 9.0);
        self.jump_nod_pitch = lerp(self.jump_nod_pitch, 0.0, dt * 10.0);
        if self.landing_dip > 0.001 {
            self.landing_dip *= (-12.0 * dt).exp();
        } else {
            self.landing_dip = 0.0;
        }
        if self.same_wall_lock_timer > 0.0 && !self.grounded {
            self.same_wall_lock_timer = (self.same_wall_lock_timer - dt).max(0.0);
        }
    }

    fn update_springboard_timers(&mut self, dt: f32) {
        if self.forward_spring_boost_timer > 0.0 {
            self.forward_spring_boost_timer = (self.forward_spring_boost_timer - dt).max(0.0);
            if self.grounded || self.phase != MovePhase::Normal {
                self.forward_spring_boost_timer = 0.0;
            }
        }
        if self.springboard_grace_timer > 0.0 {
            self.springboard_grace_timer = (self.springboard_grace_timer - dt).max(0.0);
            if self.springboard_grace_timer <= 0.0 || !self.grounded || self.phase != MovePhase::Normal {
                self.springboard_grace_timer = 0.0;
                self.springboard_grace_collider = None;
            }
        }
        if self.jump_from_ground && self.phase == MovePhase::Normal {
            self.springboard_time += dt;
            if self.springboard_time > SPRINGBOARD_LIFETIME {
                self.springboard_ready = false;
                self.jump_from_ground = false;
            }
        }
        self.springboard_visual_time = (self.springboard_visual_time - dt).max(0.0);
    }

    /// Height-scaled landing knee squat. Returns the current camera offset.
    fn update_landing_squat(&mut self, dt: f32) -> f32 {
        if self.squat_timer >= self.squat_duration || self.squat_duration <= 0.0 {
            return 0.0;
        }
        self.squat_timer += dt;
        let u = (self.squat_timer / self.squat_duration).min(1.0);
        let curve = if u < 0.26 {
            ((u / 0.26) * (std::f32::consts::PI * 0.5)).sin()
        } else {
            (1.0 - (u - 0.26) / 0.74).powf(1.65)
        };
        self.squat_amplitude * curve
    }

    fn update_ground_state<W: CollisionProvider>(
        &mut self,
        world: &W,
        water: Option<WaterSample>,
        input: &PlayerInput,
        dt: f32,
    ) {
        // Water wading (the archive theme keeps water out of most chunks; the
        // sample is optional so dry areas cost nothing).
        if let Some(sample) = water {
            if sample.in_water {
                if !self.was_in_water {
                    self.was_in_water = true;
                    self.fall_peak_y = self.position.y;
                }
                self.is_underwater = sample.eye_submerged;
                self.in_shallow_water = sample.shallow || sample.submerged_depth <= 0.62;
                if !sample.shallow && sample.submerged_depth > 0.62 {
                    self.step_swimming(&sample, input, dt);
                    return;
                }
            } else {
                self.was_in_water = false;
                self.in_shallow_water = false;
                self.is_underwater = false;
            }
        } else {
            self.was_in_water = false;
            self.in_shallow_water = false;
            self.is_underwater = false;
        }
        self.is_swimming = false;

        if self.grounded {
            self.coyote_timer = COYOTE_TIME;
            self.has_vert_wallran_in_air = false;
            self.last_wall_normal = Vec2::ZERO;
            self.same_wall_lock_timer = 0.0;
            self.fall_peak_y = self.position.y;
            if self.in_shallow_water {
                self.current_surface = Surface::Water;
            }
        } else {
            self.coyote_timer = (self.coyote_timer - dt).max(0.0);
            self.fall_peak_y = self.fall_peak_y.max(self.position.y);
        }
        let _ = world;
    }

    fn step_swimming(&mut self, sample: &WaterSample, input: &PlayerInput, dt: f32) {
        self.is_swimming = true;
        self.grounded = false;
        self.sliding = false;
        self.rolling = false;
        self.has_jumped_in_air = false;
        self.fall_peak_y = self.position.y;

        let sin_y = self.yaw.sin();
        let cos_y = self.yaw.cos();
        let cos_p = self.pitch.cos();
        let sin_p = self.pitch.sin();
        let forward = input.forward;
        let strafe = input.strafe;
        let fast = input.sprint;
        let speed = if fast { 4.45 } else { 3.35 };

        let mut wx = -sin_y * cos_p * forward + cos_y * strafe;
        let mut wy = sin_p * forward;
        let mut wz = -cos_y * cos_p * forward - sin_y * strafe;
        if self.space_hold_time > 0.0 {
            wy += 0.95;
        }
        let length = (wx * wx + wy * wy + wz * wz).sqrt();
        if length > 0.001 {
            wx = wx / length * speed;
            wy = wy / length * speed;
            wz = wz / length * speed;
        } else {
            wy = if sample.submerged_depth > 1.2 { 0.42 } else { 0.08 };
        }
        let drag = 1.0 - (-5.4 * dt).exp();
        self.velocity.x = lerp(self.velocity.x, wx, drag);
        self.velocity.y = lerp(self.velocity.y, wy, drag);
        self.velocity.z = lerp(self.velocity.z, wz, drag);
        self.sync_camera_pose();
        self.sync_animation();
    }


    fn update_crouch_lifecycle(&mut self, input: &PlayerInput) {
        if !input.crouch_held && !self.sliding && !self.rolling && self.crouching {
            if self.can_stand_up() {
                self.crouching = false;
            }
        }
    }

    fn compute_wish(&self, input: &PlayerInput) -> Vec2 {
        let sin_y = self.yaw.sin();
        let cos_y = self.yaw.cos();
        let mut wish = Vec2::new(
            -sin_y * input.forward + cos_y * input.strafe,
            -cos_y * input.forward - sin_y * input.strafe,
        );
        if wish.length() > 0.001 {
            wish = wish.normalize_or_zero();
        }
        wish
    }

    fn step_roll(&mut self, input: &PlayerInput, dt: f32) {
        self.roll_timer += dt;
        let u = (self.roll_timer / ROLL_DURATION).min(1.0);
        let smooth = u * u * (3.0 - 2.0 * u);
        self.roll_pitch_offset = -std::f32::consts::TAU * smooth;
        self.roll_cam_roll_offset = (u * std::f32::consts::PI).sin() * 0.24;
        self.roll_eye_dip = (u * std::f32::consts::PI).sin() * 0.94;

        let speed = lerp(self.roll_speed, (self.roll_speed * 0.78).max(4.35), u);
        self.velocity.x = self.roll_dir.x * speed;
        self.velocity.z = self.roll_dir.y * speed;
        self.target_camera_roll = 0.0;

        if u >= 1.0 {
            self.rolling = false;
            self.roll_timer = 0.0;
            self.roll_pitch_offset = 0.0;
            self.roll_cam_roll_offset = 0.0;
            self.roll_eye_dip = 0.0;
            if !input.crouch_held && self.can_stand_up() {
                self.crouching = false;
            }
        }
    }

    fn step_slide(&mut self, input: &PlayerInput, dt: f32) {
        self.slide_timer += dt;
        self.slide_speed = (self.slide_speed - 6.8 * dt).max(CROUCH_SPEED);
        self.velocity.x = self.slide_dir.x * self.slide_speed;
        self.velocity.z = self.slide_dir.y * self.slide_speed;
        self.target_camera_roll = 0.085;

        if !self.grounded || self.slide_timer >= 0.72 || self.slide_speed <= CROUCH_SPEED + 0.25 {
            self.sliding = false;
            self.target_camera_roll = 0.0;
            if !input.crouch_held && self.can_stand_up() {
                self.crouching = false;
            }
        }
    }

    fn step_normal_locomotion(
        &mut self,
        input: &PlayerInput,
        wish: Vec2,
        dt: f32,
        squat_offset: f32,
    ) {
        let sprinting = !self.crouching && !self.rolling && input.sprint;
        let wish_length = wish.length();

        // `handleCrouchOrSlidePress`: sprinting on the ground at >= 4.9 m/s starts
        // the Mirror's Edge power slide; otherwise the press just crouches.
        if input.crouch_pressed && self.grounded && !self.sliding && !self.rolling {
            if sprinting && self.horizontal_speed() >= 4.9 {
                self.start_slide();
                return;
            }
            self.crouching = true;
        }
        // Airborne crouch press arms the landing-roll buffer (already set in
        // `update_hold_timers`); a ground press only crouches.

        let sprint_target = if sprinting && input.forward > 0.0 && !self.crouching {
            1.0
        } else {
            0.0
        };
        if sprint_target > self.sprint_lerp {
            self.sprint_lerp = (self.sprint_lerp + dt * SPRINT_RAMP_SPEED).min(1.0);
        } else if sprint_target < self.sprint_lerp {
            self.sprint_lerp = (self.sprint_lerp - dt * SPRINT_RAMP_SPEED).max(0.0);
        }

        let base_speed = if self.crouching {
            CROUCH_SPEED
        } else {
            WALK_SPEED + (SPRINT_SPEED - WALK_SPEED) * self.sprint_lerp
        };
        let squat_slowdown = if squat_offset > 0.05 { 0.72 } else { 1.0 };
        let water_drag = if self.in_shallow_water { 0.84 } else { 1.0 };
        let target_speed = base_speed * squat_slowdown * water_drag * if wish_length > 0.0 { 1.0 } else { 0.0 };

        let current_speed = self.horizontal_speed();
        let reversing = wish_length > 0.0
            && current_speed > 0.1
            && ((self.velocity.x * wish.x + self.velocity.z * wish.y) / current_speed) < -0.25;
        let preserve_boost = !self.grounded
            && self.forward_spring_boost_timer > 0.0
            && current_speed > target_speed
            && !reversing;
        let acceleration = if self.grounded {
            26.0
        } else if preserve_boost {
            1.35
        } else {
            8.5
        };
        let blend = 1.0 - (-acceleration * dt).exp();
        self.velocity.x = lerp(self.velocity.x, wish.x * target_speed, blend);
        self.velocity.z = lerp(self.velocity.z, wish.y * target_speed, blend);
        let _ = input;
    }

    fn start_slide(&mut self) {
        let speed = self.horizontal_speed();
        if speed < 0.1 {
            return;
        }
        self.sliding = true;
        self.crouching = true;
        self.slide_timer = 0.0;
        self.slide_dir = Vec2::new(self.velocity.x / speed, self.velocity.z / speed);
        self.slide_speed = (speed * 1.15).max(7.45).min(8.35);
        self.velocity.x = self.slide_dir.x * self.slide_speed;
        self.velocity.z = self.slide_dir.y * self.slide_speed;
        self.target_camera_roll = 0.085;
        let surface = self.current_surface;
        self.emit(PlayerEvent::Slide { surface });
    }

    fn try_jump(&mut self, input: &PlayerInput) {
        if self.jump_buffer_timer <= 0.0 || self.coyote_timer <= 0.0 || self.rolling {
            return;
        }
        self.jump_from_ground = true;
        self.springboard_ready = true;
        self.springboard_used = false;
        self.springboard_start_y = self.position.y;
        self.springboard_time = 0.0;
        self.springboard_grace_timer = 0.0;
        self.springboard_grace_collider = None;
        self.velocity.y = JUMP_VELOCITY;
        self.jump_nod_pitch = JUMP_NOD;

        let wish = self.compute_wish(input);
        if self.sliding {
            self.sliding = false;
            self.crouching = false;
            self.target_camera_roll = 0.0;
        } else if input.sprint && wish.length() > 0.0 {
            self.velocity.x += wish.x * 0.75;
            self.velocity.z += wish.y * 0.75;
        } else if self.crouching && self.can_stand_up() {
            self.crouching = false;
        }

        self.grounded = false;
        self.has_jumped_in_air = true;
        self.coyote_timer = 0.0;
        self.jump_buffer_timer = 0.0;
        self.fall_peak_y = self.position.y;
        let surface = self.current_surface;
        self.emit(PlayerEvent::Jump { surface });
    }

    fn try_springboard_grace<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: &PlayerInput,
        _dt: f32,
    ) -> bool {
        if !self.grounded
            || self.springboard_grace_timer <= 0.0
            || self.springboard_grace_collider.is_none()
            || self.crouching
            || self.sliding
            || self.rolling
        {
            return false;
        }
        let wish = self.compute_wish(input);
        if self.horizontal_speed() < SPRINGBOARD_MIN_SPEED && wish.length() <= 0.0 {
            return false;
        }
        let mode = match self.key_springboard_mode(input) {
            Some(mode) => mode,
            None => return false,
        };
        let collider = self.springboard_grace_collider.take().unwrap();
        self.springboard_grace_timer = 0.0;
        if self.has_springboard_headroom(world, &collider, self.position.x, self.position.z) {
            self.start_springboard_plant(world, &collider, mode, None, None);
            true
        } else {
            false
        }
    }

    /// Hold Space/E while standing on a low prop to springboard off it.
    fn try_springboard_under_feet<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: &PlayerInput,
        _dt: f32,
    ) -> bool {
        if !self.grounded
            || self.crouching
            || self.sliding
            || self.rolling
            || self.springboard_used
        {
            return false;
        }
        let wish = self.compute_wish(input);
        if wish.length() <= 0.0 && self.horizontal_speed() < SPRINGBOARD_MIN_SPEED {
            return false;
        }
        let Some(mode) = self.held_springboard_mode() else {
            return false;
        };
        let Some(collider) = self.find_springboard_under_feet(world) else {
            return false;
        };
        if self.has_springboard_headroom(world, &collider, self.position.x, self.position.z) {
            self.start_springboard_plant(world, &collider, mode, None, None);
            true
        } else {
            false
        }
    }

    fn find_springboard_under_feet<W: CollisionProvider>(&mut self, world: &W) -> Option<Collider> {
        self.refresh_nearby(world, 2.8, self.position.y - 1.5, self.position.y + 0.5);
        let nearby = self.nearby.clone();
        let mut support: Option<Collider> = None;
        for collider in &nearby {
            if (collider.top_y() - self.position.y).abs() > 0.14 {
                continue;
            }
            let (cx, cz) = collider.bounds.closest_xz(self.position.x, self.position.z);
            if (self.position.x - cx).powi(2) + (self.position.z - cz).powi(2) > 0.26 * 0.26 {
                continue;
            }
            if self.is_springboard_prop(collider) {
                return Some(*collider);
            }
            let has_lower_neighbor = nearby.iter().any(|other| {
                other.bounds != collider.bounds
                    && collider.top_y() - other.top_y() >= SPRINGBOARD_MIN_HEIGHT
                    && collider.top_y() - other.top_y() <= SPRINGBOARD_MAX_HEIGHT + 0.05
                    && (other.bounds.closest_xz(self.position.x, self.position.z).0 - self.position.x).abs() < 1.35
            });
            if has_lower_neighbor {
                support = Some(*collider);
            }
        }
        support
    }

    fn start_springboard_plant<W: CollisionProvider>(
        &mut self,
        world: &W,
        collider: &Collider,
        mode: SpringboardMode,
        duration_override: Option<f32>,
        carry_override: Option<f32>,
    ) {
        self.phase = MovePhase::SpringboardPlant;
        self.springboard_plant_timer = 0.0;
        self.springboard_plant_duration = duration_override.unwrap_or(match mode {
            SpringboardMode::Forward => SPRINGBOARD_PLANT_FWD_DURATION,
            SpringboardMode::Up => SPRINGBOARD_PLANT_UP_DURATION,
        });
        self.springboard_plant_mode = mode;
        self.springboard_plant_collider = Some(*collider);
        self.springboard_plant_start = self.position;
        let bounds = &collider.bounds;
        let mut fx = self.position.x.clamp(bounds.min.x + 0.001, bounds.max.x - 0.001);
        let mut fz = self.position.z.clamp(bounds.min.z + 0.001, bounds.max.z - 0.001);
        let carry_speed = carry_override.unwrap_or(self.horizontal_speed());
        if mode == SpringboardMode::Forward {
            let raw_speed = self.horizontal_speed();
            let (dir_x, dir_z) = if raw_speed > 0.25 {
                (self.velocity.x / raw_speed, self.velocity.z / raw_speed)
            } else {
                (-self.yaw.sin(), -self.yaw.cos())
            };
            let step_distance = (carry_speed.max(3.2) * self.springboard_plant_duration * 0.72).min(0.45);
            let gx = (fx + dir_x * step_distance).clamp(bounds.min.x + 0.04, bounds.max.x - 0.04);
            let gz = (fz + dir_z * step_distance).clamp(bounds.min.z + 0.04, bounds.max.z - 0.04);
            if self.is_shelf_top_clear(world, gx, gz, collider.top_y(), collider) {
                fx = gx;
                fz = gz;
            }
        }
        self.springboard_plant_end = Vec3::new(fx, collider.top_y(), fz);
        self.springboard_plant_vel = Vec2::new(self.velocity.x, self.velocity.z);
        self.springboard_plant_carry_speed = carry_speed;
        self.velocity = Vec3::ZERO;
        self.grounded = true;
        self.current_surface = collider.surface;
        self.emit(PlayerEvent::Footstep {
            surface: collider.surface,
            running: true,
            position: self.position,
        });
    }

    fn step_springboard_plant<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: &PlayerInput,
        dt: f32,
    ) {
        self.springboard_plant_timer += dt;
        let t = (self.springboard_plant_timer / self.springboard_plant_duration.max(0.05)).min(1.0);
        let ease = 1.0 - (1.0 - t).powi(2);
        self.position.x = lerp(self.springboard_plant_start.x, self.springboard_plant_end.x, ease);
        self.position.z = lerp(self.springboard_plant_start.z, self.springboard_plant_end.z, ease);
        self.position.y = lerp(self.springboard_plant_start.y, self.springboard_plant_end.y, ease);

        self.landing_dip = (t * std::f32::consts::PI).sin() * 0.13;
        let target_roll = match self.springboard_plant_mode {
            SpringboardMode::Forward => 0.032,
            SpringboardMode::Up => -0.022,
        };
        self.camera_roll = lerp(self.camera_roll, target_roll, dt * 18.0);

        // Seamlessly switch from Space to E during the plant beat.
        if input.use_held {
            self.springboard_plant_mode = SpringboardMode::Forward;
        }

        if t >= 1.0 {
            let plant_collider = self.springboard_plant_collider.take();
            let final_mode = if input.use_held {
                Some(SpringboardMode::Forward)
            } else if input.jump_held {
                Some(SpringboardMode::Up)
            } else {
                None
            };
            let carry = self
                .springboard_plant_vel
                .length()
                .max(self.springboard_plant_carry_speed);
            let end = self.springboard_plant_end;
            let vel = self.springboard_plant_vel;
            self.position = end;
            self.phase = MovePhase::Normal;
            self.springboard_plant_carry_speed = 0.0;

            match (plant_collider, final_mode) {
                (Some(collider), Some(mode)) => {
                    if self.has_springboard_headroom(world, &collider, self.position.x, self.position.z) {
                        self.velocity = Vec3::new(vel.x, 0.0, vel.y);
                        self.launch_springboard(&collider, mode, carry, input);
                    } else {
                        self.settle_after_plant();
                    }
                }
                _ => self.settle_after_plant(),
            }
        }
    }

    fn settle_after_plant(&mut self) {
        self.velocity = Vec3::new(
            self.springboard_plant_vel.x * 0.45,
            0.0,
            self.springboard_plant_vel.y * 0.45,
        );
        self.grounded = true;
        self.has_jumped_in_air = false;
        self.springboard_ready = false;
        self.springboard_used = false;
        self.jump_from_ground = false;
        self.fall_peak_y = self.position.y;
    }

    fn launch_springboard(
        &mut self,
        collider: &Collider,
        mode: SpringboardMode,
        entry_horizontal_speed: f32,
        input: &PlayerInput,
    ) {
        self.springboard_ready = false;
        self.springboard_used = true;
        self.jump_from_ground = false;
        self.springboard_grace_timer = 0.0;
        self.springboard_grace_collider = None;
        self.position.y = collider.top_y();

        let sin_y = self.yaw.sin();
        let cos_y = self.yaw.cos();
        let mut dir_x = -sin_y * input.forward + cos_y * input.strafe;
        let mut dir_z = -cos_y * input.forward - sin_y * input.strafe;
        let dir_length = (dir_x * dir_x + dir_z * dir_z).sqrt();
        if dir_length > 0.01 {
            dir_x /= dir_length;
            dir_z /= dir_length;
        } else {
            let current_speed = self.horizontal_speed();
            if current_speed > 0.25 {
                dir_x = self.velocity.x / current_speed;
                dir_z = self.velocity.z / current_speed;
            } else {
                dir_x = -sin_y;
                dir_z = -cos_y;
            }
        }

        let horizontal_speed = self.horizontal_speed().max(entry_horizontal_speed);
        match mode {
            SpringboardMode::Forward => {
                let launch_speed = (horizontal_speed * 1.48).clamp(SPRINGBOARD_FWD_SPEED, 12.6);
                self.velocity.x = dir_x * launch_speed;
                self.velocity.z = dir_z * launch_speed;
                self.velocity.y = SPRINGBOARD_FWD_UP_VELOCITY;
                self.forward_spring_boost_timer = SPRINGBOARD_FWD_BOOST_TIME;
            }
            SpringboardMode::Up => {
                let carry_speed = (horizontal_speed * 0.46).clamp(1.75, SPRINGBOARD_UP_MAX_CARRY);
                self.velocity.x = dir_x * carry_speed;
                self.velocity.z = dir_z * carry_speed;
                self.velocity.y = SPRINGBOARD_UP_VELOCITY;
                self.forward_spring_boost_timer = 0.0;
            }
        }

        self.grounded = false;
        self.has_jumped_in_air = true;
        self.coyote_timer = 0.0;
        self.jump_buffer_timer = 0.0;
        self.fall_peak_y = collider.top_y();
        self.current_surface = collider.surface;
        self.springboard_visual_mode = mode;
        self.springboard_visual_time = 0.34;
        let surface = collider.surface;
        self.emit(PlayerEvent::Springboard { mode, surface });
    }

    fn start_landing_roll(&mut self, surface: Surface, drop_height: f32) {
        self.rolling = true;
        self.crouching = true;
        self.sliding = false;
        self.roll_timer = 0.0;
        self.roll_buffer_timer = 0.0;
        self.roll_pitch_offset = 0.0;
        self.roll_cam_roll_offset = 0.0;
        self.roll_eye_dip = 0.0;
        self.squat_timer = 0.0;
        self.squat_duration = 0.0;
        self.squat_amplitude = 0.0;
        self.landing_dip = 0.0;

        let speed = self.horizontal_speed();
        if speed > 0.65 {
            self.roll_dir = Vec2::new(self.velocity.x / speed, self.velocity.z / speed);
        } else {
            self.roll_dir = Vec2::new(-self.yaw.sin(), -self.yaw.cos());
        }
        self.roll_speed = speed.max(5.55).min(7.6);
        self.velocity.x = self.roll_dir.x * self.roll_speed;
        self.velocity.z = self.roll_dir.y * self.roll_speed;
        let _ = drop_height;
        self.emit(PlayerEvent::Roll { surface });
    }

    fn trigger_fatal_fall(&mut self, drop: f32) {
        if self.phase == MovePhase::DeadBlackout {
            return;
        }
        self.phase = MovePhase::DeadBlackout;
        self.death_timer = 0.0;
        self.blackout_progress = 0.85;
        self.target_camera_roll = 0.0;
        self.fatal_drop = drop;
        self.velocity = Vec3::ZERO;
        self.emit(PlayerEvent::FatalFall { drop });
    }

    pub fn respawn_on_balcony(&mut self) {
        self.position = SPAWN_POSITION;
        self.velocity = Vec3::ZERO;
        self.yaw = SPAWN_YAW;
        self.pitch = SPAWN_PITCH;
        self.phase = MovePhase::Normal;
        self.grounded = true;
        self.crouching = false;
        self.sliding = false;
        self.rolling = false;
        self.sprint_lerp = 0.0;
        self.cycle_count += 1;
        self.death_timer = 0.0;
        self.blackout_progress = 0.0;
        self.landing_dip = 0.0;
        self.squat_duration = 0.0;
        self.fall_peak_y = SPAWN_POSITION.y;
        self.current_eye_height = STAND_EYE_HEIGHT;
        self.reset_transient_parkour();
    }

    fn reset_transient_parkour(&mut self) {
        self.mantle_collider = None;
        self.springboard_plant_collider = None;
        self.springboard_grace_collider = None;
        self.springboard_ready = false;
        self.springboard_used = false;
        self.jump_from_ground = false;
        self.quickturn_active = false;
        self.wall_quickturned = false;
        self.wall_apex_hang_timer = 0.0;
        self.wall_climb_collider = None;
        self.springboard_visual_time = 0.0;
    }

    // -- mantle -------------------------------------------------------------

    /// Port of `canStandUp`: refuses to stand when geometry overlaps the upper
    /// body volume (uses the collider list cached by the last movement query).
    fn can_stand_up(&mut self) -> bool {
        let center = self.position + Vec3::Y * (STAND_PLAYER_HEIGHT * 0.5 + 0.4);
        let clearance = 0.85 * PLAYER_RADIUS;
        for collider in &self.nearby {
            let b = &collider.bounds;
            if self.position.x + clearance > b.min.x
                && self.position.x - clearance < b.max.x
                && self.position.z + clearance > b.min.z
                && self.position.z - clearance < b.max.z
                && b.max.y > self.position.y + 0.5
                && b.min.y < self.position.y + STAND_PLAYER_HEIGHT
            {
                return false;
            }
        }
        let _ = center;
        true
    }

    fn find_mantle_target<W: CollisionProvider>(
        &mut self,
        world: &W,
        ignore: Option<&Collider>,
    ) -> Option<(Vec3, Collider)> {
        if self.velocity.y < -15.5 {
            return None;
        }
        self.refresh_nearby(world, 2.8, self.position.y - 0.5, self.position.y + 4.5);
        let nearby = self.nearby.clone();

        let forward_x = -self.yaw.sin();
        let forward_z = -self.yaw.cos();
        let feet_y = self.position.y;
        let horizontal_speed = self.horizontal_speed();
        let holding_forward = self.moving_forward_hint;
        let holding_spring = self.holding_spring_hint;
        let in_wallrun = self.phase.is_wallrun();

        let mut best: Option<(f32, Vec3, Collider)> = None;

        for collider in &nearby {
            if let Some(ignore) = ignore {
                if ignore.bounds == collider.bounds {
                    continue;
                }
            }
            if let Some(last) = self.last_mantle_collider {
                if last.bounds == collider.bounds && self.mantle_same_cooldown > 0.0 {
                    continue;
                }
            }

            let b = &collider.bounds;
            let delta_top = b.max.y - feet_y;
            if delta_top < 0.24 || delta_top > 2.15 {
                continue;
            }
            if b.min.y > feet_y + STAND_PLAYER_HEIGHT {
                continue;
            }
            if self.fall_peak_y - b.max.y >= FATAL_FALL_HEIGHT {
                continue;
            }

            let is_thin_railing = collider.is_thin_railing();
            let is_low_prop = is_thin_railing
                || self.is_springboard_prop(collider)
                || (delta_top <= 1.08 && b.height() <= 1.25);
            let is_intentional_low_spring =
                is_low_prop && delta_top <= SPRINGBOARD_MAX_HEIGHT + 0.05 && holding_spring;

            if !is_intentional_low_spring {
                let min_non_spring_height = if !is_thin_railing && self.velocity.y < -0.45 {
                    0.30
                } else {
                    0.58
                };
                if delta_top < min_non_spring_height {
                    continue;
                }
                if is_low_prop {
                    if !holding_forward {
                        continue;
                    }
                    if self.velocity.y > 2.8 && delta_top < 0.88 {
                        continue;
                    }
                }
            }

            if is_low_prop && (self.pitch > 1.05 || self.pitch < -1.12) {
                continue;
            }

            let max_inset: f32 = if is_intentional_low_spring { 0.015 } else { 0.20 };
            let inset_x = max_inset.min(((b.max.x - b.min.x) * 0.35).max(0.0));
            let inset_z = max_inset.min(((b.max.z - b.min.z) * 0.35).max(0.0));
            let clamped_x = self.position.x.clamp(b.min.x + inset_x, b.max.x - inset_x);
            let clamped_z = self.position.z.clamp(b.min.z + inset_z, b.max.z - inset_z);

            let dx = clamped_x - self.position.x;
            let dz = clamped_z - self.position.z;
            let horizontal_distance = (dx * dx + dz * dz).sqrt();

            let max_reach = if is_thin_railing {
                PLAYER_RADIUS + if is_intentional_low_spring { 0.36 } else { 0.22 }
            } else if is_low_prop {
                PLAYER_RADIUS + if is_intentional_low_spring { 0.52 } else { 0.26 }
            } else {
                PLAYER_RADIUS + 0.42
            };
            if horizontal_distance > max_reach || horizontal_distance < 0.01 {
                continue;
            }

            let dir_x = dx / horizontal_distance;
            let dir_z = dz / horizontal_distance;
            let dot = dir_x * forward_x + dir_z * forward_z;
            let min_gaze_dot = if is_thin_railing {
                0.86
            } else if is_low_prop {
                0.80
            } else if in_wallrun {
                0.58
            } else {
                0.68
            };
            if dot < min_gaze_dot {
                continue;
            }

            if !in_wallrun && horizontal_speed > 0.75 {
                let velocity_dot =
                    (self.velocity.x * dir_x + self.velocity.z * dir_z) / horizontal_speed;
                let min_velocity_dot = if is_thin_railing {
                    0.50
                } else if is_low_prop {
                    0.42
                } else if horizontal_speed > 1.1 {
                    0.24
                } else {
                    0.0
                };
                if velocity_dot < min_velocity_dot {
                    continue;
                }
            } else if is_thin_railing && !holding_forward {
                continue;
            }

            if !self.is_shelf_top_clear(world, clamped_x, clamped_z, b.max.y, collider) {
                continue;
            }

            let score = horizontal_distance - dot * 0.38 + if is_thin_railing { 0.16 } else { 0.0 };
            let better = best.map(|(best_score, _, _)| score < best_score).unwrap_or(true);
            if better {
                best = Some((score, Vec3::new(clamped_x, b.max.y, clamped_z), *collider));
            }
        }

        best.map(|(_, target, collider)| (target, collider))
    }

    fn start_mantle(&mut self, target: Vec3, collider: Option<Collider>, input: &PlayerInput) {
        let base_y = if self.jump_from_ground {
            self.springboard_start_y
        } else {
            self.position.y
        };
        let rise = target.y - base_y;
        let is_low_obstacle = (SPRINGBOARD_MIN_HEIGHT..=SPRINGBOARD_MAX_HEIGHT + 0.05).contains(&rise)
            || collider.map(|c| self.is_springboard_prop(&c)).unwrap_or(false);

        self.phase = MovePhase::Mantling;
        self.mantle_timer = 0.0;
        self.mantle_duration = if is_low_obstacle { 0.21 } else { 0.36 };
        self.mantle_start = self.position;
        self.mantle_end = target;
        self.mantle_collider = collider;
        self.mantle_rise = rise;
        self.mantle_entry_speed = self.horizontal_speed();
        self.sliding = false;
        self.crouching = false;
        self.rolling = false;
        self.target_camera_roll = 0.0;
        self.lateral_eye_offset = 0.0;
        let surface = self.current_surface;
        self.emit(PlayerEvent::Mantle { surface });
        let _ = input;
    }

    fn step_mantle<W: CollisionProvider>(&mut self, world: &W, dt: f32) {
        self.mantle_timer += dt;
        let t = (self.mantle_timer / self.mantle_duration.max(0.05)).min(1.0);
        let ease = 1.0 - (1.0 - t).powi(3);

        let y_ease = (t * 1.35).min(1.0);
        let xz_ease = ((t - 0.22) / 0.78).max(0.0);

        self.position.x = lerp(self.mantle_start.x, self.mantle_end.x, xz_ease);
        self.position.z = lerp(self.mantle_start.z, self.mantle_end.z, xz_ease);
        self.position.y = lerp(self.mantle_start.y, self.mantle_end.y, 1.0 - (1.0 - y_ease).powi(2));

        self.target_camera_roll = (t * std::f32::consts::PI).sin() * 0.05;
        self.camera_roll = lerp(self.camera_roll, self.target_camera_roll, dt * 16.0);
        self.landing_dip = (t * std::f32::consts::PI).sin() * 0.09;

        if ease >= 0.999 {
            let collider = self.mantle_collider;
            let rise = self.mantle_rise;
            let entry_speed = self.mantle_entry_speed;
            self.position = self.mantle_end;
            self.velocity = Vec3::ZERO;
            self.grounded = true;
            self.has_jumped_in_air = false;
            self.has_vert_wallran_in_air = false;
            self.fall_peak_y = self.position.y;
            if let Some(c) = collider {
                self.current_surface = c.surface;
            }
            self.phase = MovePhase::Normal;
            self.target_camera_roll = 0.0;
            self.last_mantle_collider = collider;
            self.mantle_same_cooldown = 0.24;
            self.mantle_collider = None;

            let has_move_intent = entry_speed >= SPRINGBOARD_MIN_SPEED || self.moving_forward_hint;
            let eligible_low = collider
                .map(|c| {
                    (SPRINGBOARD_MIN_HEIGHT..=SPRINGBOARD_MAX_HEIGHT + 0.05).contains(&rise)
                        || self.is_springboard_prop(&c)
                })
                .unwrap_or(false);
            let held_mode = self.held_springboard_mode();
            if let (true, Some(mode), Some(c)) = (eligible_low && has_move_intent, held_mode, collider) {
                if !self.springboard_used
                    && self.has_springboard_headroom(world, &c, self.position.x, self.position.z)
                {
                    let post_mantle_delay = match mode {
                        SpringboardMode::Forward => SPRINGBOARD_POST_MANTLE_FWD_DURATION,
                        SpringboardMode::Up => SPRINGBOARD_POST_MANTLE_UP_DURATION,
                    };
                    self.start_springboard_plant(
                        world,
                        &c,
                        mode,
                        Some(post_mantle_delay),
                        Some(entry_speed),
                    );
                    self.phase = MovePhase::SpringboardPlant;
                    return;
                }
            }
            self.springboard_ready = false;
            self.springboard_used = false;
            self.jump_from_ground = false;
        }
    }

    // -- wallrun ------------------------------------------------------------

    fn find_wall_candidate<W: CollisionProvider>(&mut self, world: &W, max_margin: f32) -> Option<WallCandidate> {
        self.refresh_nearby(world, 2.8, self.position.y - 0.5, self.position.y + 2.5);
        let nearby = self.nearby.clone();
        let mut best: Option<WallCandidate> = None;
        let mut best_distance = PLAYER_RADIUS + max_margin;

        for collider in &nearby {
            let b = &collider.bounds;
            if b.max.y < self.position.y + 1.15 {
                continue;
            }
            if b.min.y > self.position.y + 0.65 {
                continue;
            }
            let (closest_x, closest_z) = b.closest_xz(self.position.x, self.position.z);
            let dx = self.position.x - closest_x;
            let dz = self.position.z - closest_z;
            let distance = (dx * dx + dz * dz).sqrt();
            if distance < 0.001 || distance > best_distance {
                continue;
            }
            // Snap to the dominant cardinal face so connected shelves stay smooth.
            let (mut nx, mut nz) = (dx / distance, dz / distance);
            if nx.abs() >= nz.abs() {
                nx = nx.signum();
                nz = 0.0;
            } else {
                nx = 0.0;
                nz = nz.signum();
            }
            best_distance = distance;
            best = Some(WallCandidate {
                collider: *collider,
                nx,
                nz,
                closest_x,
                closest_z,
            });
        }
        best
    }

    fn is_wall_still_present<W: CollisionProvider>(&mut self, world: &W) -> Option<Collider> {
        self.refresh_nearby(world, 2.8, self.position.y + 0.8, self.position.y + 0.9);
        let nearby = self.nearby.clone();
        let probe_x = self.position.x - self.wall_normal.x * (PLAYER_RADIUS + 0.26);
        let probe_z = self.position.z - self.wall_normal.y * (PLAYER_RADIUS + 0.26);
        for collider in &nearby {
            let b = &collider.bounds;
            if b.max.y < self.position.y + 0.85 || b.min.y > self.position.y + 0.85 {
                continue;
            }
            if probe_x >= b.min.x - 0.06
                && probe_x <= b.max.x + 0.06
                && probe_z >= b.min.z - 0.06
                && probe_z <= b.max.z + 0.06
            {
                return Some(*collider);
            }
        }
        None
    }

    fn try_enter_wallrun<W: CollisionProvider>(&mut self, world: &W, input: &PlayerInput) -> bool {
        if self.grounded || self.phase != MovePhase::Normal || self.velocity.y < -8.0 {
            return false;
        }
        // Exposed for the mantle scan, which is called before this point.
        self.moving_forward_hint = input.forward > 0.0;
        self.holding_spring_hint = input.holding_spring_key();
        if input.forward <= 0.0 {
            return false;
        }

        let Some(candidate) = self.find_wall_candidate(world, 0.30) else {
            return false;
        };
        let look_fx = -self.yaw.sin();
        let look_fz = -self.yaw.cos();
        let into_wall_dot = -(look_fx * candidate.nx + look_fz * candidate.nz);
        let delta_top = candidate.collider.top_y() - self.position.y;

        // 1) Vertical wallrun.
        if !self.has_vert_wallran_in_air
            && into_wall_dot >= 0.73
            && self.velocity.y > -2.4
            && delta_top > 1.75
        {
            self.phase = MovePhase::WallrunVert;
            self.has_vert_wallran_in_air = true;
            self.wall_normal = Vec2::new(candidate.nx, candidate.nz);
            self.wall_climb_collider = Some(candidate.collider);
            self.wall_timer = 0.0;
            self.wall_step_timer = 0.19;
            self.vert_sway_phase = 0.0;
            self.wall_quickturned = false;
            self.wall_apex_hang_timer = 0.0;
            self.wall_base_yaw = candidate.nx.atan2(candidate.nz);
            let relative = wrap_angle(self.yaw - self.wall_base_yaw);
            self.yaw = self.wall_base_yaw + relative.clamp(-WALLRUN_VERT_MAX_YAW, WALLRUN_VERT_MAX_YAW);
            self.neck_strain_roll = 0.0;
            self.sliding = false;
            self.crouching = false;

            self.position.x = candidate.closest_x + candidate.nx * (PLAYER_RADIUS + 0.03);
            self.position.z = candidate.closest_z + candidate.nz * (PLAYER_RADIUS + 0.03);
            self.velocity = Vec3::new(0.0, (self.velocity.y * 0.45 + 4.35).max(5.55), 0.0);
            self.fall_peak_y = self.fall_peak_y.max(self.position.y);
            self.emit(PlayerEvent::Wallstep { vertical: true });
            self.emit(PlayerEvent::WallrunStart { vertical: true });
            return true;
        }

        // 2) Curved horizontal wallrun.
        let same_as_last = self.same_wall_lock_timer > 0.0
            && candidate.nx * self.last_wall_normal.x + candidate.nz * self.last_wall_normal.y > 0.85;
        if !same_as_last
            && self.fall_peak_y - self.position.y < FATAL_FALL_HEIGHT
            && self.velocity.y > -15.5
            && (0.12..=0.73).contains(&into_wall_dot)
        {
            let mut tx = -candidate.nz;
            let mut tz = candidate.nx;
            if tx * look_fx + tz * look_fz < 0.0 {
                tx = -tx;
                tz = -tz;
            }
            let velocity_along_tangent = self.velocity.x * tx + self.velocity.z * tz;
            let total_horizontal_speed = self.horizontal_speed();
            if velocity_along_tangent >= 3.15 && total_horizontal_speed >= 3.45 {
                self.phase = MovePhase::WallrunHoriz;
                self.wall_normal = Vec2::new(candidate.nx, candidate.nz);
                self.wall_tangent = Vec2::new(tx, tz);
                self.wall_speed = (total_horizontal_speed * 0.98).clamp(3.65, 7.35);
                self.wall_speed_ratio =
                    ((self.wall_speed - 3.45) / (SPRINT_SPEED - 3.45)).clamp(0.15, 1.15);
                self.wall_max_duration = 0.85 + 0.48 * self.wall_speed_ratio;
                self.wall_timer = 0.0;
                self.wall_step_timer = 0.18;
                self.wall_quickturned = false;
                self.wall_apex_hang_timer = 0.0;
                self.sliding = false;
                self.crouching = false;

                let right_x = self.yaw.cos();
                let right_z = -self.yaw.sin();
                self.wall_on_right = (-candidate.nx * right_x + -candidate.nz * right_z) >= 0.0;

                self.wall_base_yaw = (-tx).atan2(-tz);
                let (min_rel, max_rel) = if self.wall_on_right {
                    (-WALLRUN_HORIZ_WALL_MAX_YAW, WALLRUN_HORIZ_AWAY_MAX_YAW)
                } else {
                    (-WALLRUN_HORIZ_AWAY_MAX_YAW, WALLRUN_HORIZ_WALL_MAX_YAW)
                };
                let relative = wrap_angle(self.yaw - self.wall_base_yaw);
                self.yaw = self.wall_base_yaw + relative.clamp(min_rel, max_rel);
                self.neck_strain_roll = 0.0;

                let upward_arc_kick = 1.03 + 0.55 * self.wall_speed_ratio;
                self.velocity.y = (self.velocity.y * 0.22).clamp(0.0, 0.65) + upward_arc_kick;
                self.velocity.x = tx * self.wall_speed;
                self.velocity.z = tz * self.wall_speed;

                self.position.x = candidate.closest_x + candidate.nx * (PLAYER_RADIUS + 0.03);
                self.position.z = candidate.closest_z + candidate.nz * (PLAYER_RADIUS + 0.03);

                self.last_wall_normal = Vec2::new(candidate.nx, candidate.nz);
                self.same_wall_lock_timer = 0.65;
                self.fall_peak_y = self.position.y;
                self.emit(PlayerEvent::Wallstep { vertical: false });
                self.emit(PlayerEvent::WallrunStart { vertical: false });
                return true;
            }
        }
        false
    }

    fn start_wall_quickturn(&mut self) {
        self.quickturn_active = true;
        self.quickturn_timer = 0.0;
        self.quickturn_start_yaw = self.yaw;
        self.quickturn_start_pitch = self.pitch;
        self.quickturn_target_pitch = QUICKTURN_TARGET_PITCH;
        self.wall_quickturned = true;

        if self.phase == MovePhase::WallrunHoriz {
            let away_sign = if self.wall_on_right { 1.0 } else { -1.0 };
            let current_away = wrap_angle(self.yaw - self.wall_base_yaw) * away_sign;
            let target_angle = if current_away > 48.0_f32.to_radians() {
                66.0_f32.to_radians()
            } else {
                QUICKTURN_HORIZ_ANGLE_RAD
            };
            let desired_yaw = self.wall_base_yaw + away_sign * target_angle;
            let delta = wrap_angle(desired_yaw - self.yaw);
            self.quickturn_dir = if delta >= 0.0 { 1.0 } else { -1.0 };
            self.quickturn_target_yaw = self.yaw + delta;
            self.quickturn_duration = QUICKTURN_HORIZ_DURATION;
        } else {
            self.quickturn_dir = 1.0;
            self.quickturn_target_yaw = self.yaw + std::f32::consts::PI;
            self.quickturn_duration = QUICKTURN_DURATION;
            self.wall_base_yaw = wrap_angle(self.wall_base_yaw + std::f32::consts::PI);
            self.wall_apex_hang_timer = WALLRUN_QUICKTURN_HANG;
            self.velocity.y = 0.0;
        }
        self.emit(PlayerEvent::Quickturn);
    }

    fn step_wallrun_vert<W: CollisionProvider>(&mut self, world: &W, input: &PlayerInput, dt: f32) {
        self.wall_timer += dt;
        self.jump_buffer_timer = (self.jump_buffer_timer - dt).max(0.0);
        if self.wall_apex_hang_timer > 0.0 {
            self.wall_apex_hang_timer = (self.wall_apex_hang_timer - dt).max(0.0);
        }

        if self.wall_apex_hang_timer > 0.0 {
            self.velocity.y = 0.0;
        } else {
            self.velocity.y -= 6.35 * dt;
            self.position.y += self.velocity.y * dt;
            self.fall_peak_y = self.fall_peak_y.max(self.position.y);
        }

        // Ceiling bonk safety, respecting open breach shafts.
        let ceiling = world.ceiling_limit(self.position.x, self.position.y, self.position.z);
        if self.position.y + STAND_PLAYER_HEIGHT > ceiling - 0.12 {
            self.position.y = ceiling - STAND_PLAYER_HEIGHT - 0.12;
            self.velocity.y = self.velocity.y.min(0.0);
        }

        self.wall_step_timer += dt;
        if self.wall_step_timer >= 0.21 && self.velocity.y > 0.6 && !self.wall_quickturned {
            self.wall_step_timer = 0.0;
            self.emit(PlayerEvent::Wallstep { vertical: true });
        }
        self.vert_sway_phase += dt * 21.0;
        self.target_camera_roll = if self.wall_quickturned {
            0.0
        } else {
            self.vert_sway_phase.sin() * 0.025
        };
        self.lateral_eye_offset = if self.wall_quickturned {
            0.0
        } else {
            self.vert_sway_phase.sin() * 0.020
        };

        if input.quickturn_pressed && !self.wall_quickturned {
            self.start_wall_quickturn();
        }

        // 1) Automatic ledge grab (skipped right after a quickturn).
        if !self.wall_quickturned {
            if let Some(collider) = self.wall_climb_collider {
                let delta_top = collider.top_y() - self.position.y;
                if (0.22..=1.72).contains(&delta_top) {
                    let b = &collider.bounds;
                    let inset_x = (b.size().x * 0.35).clamp(0.0, 0.22);
                    let inset_z = (b.size().z * 0.35).clamp(0.0, 0.22);
                    let target_x = (self.position.x - self.wall_normal.x * 0.32)
                        .clamp(b.min.x + inset_x, b.max.x - inset_x);
                    let target_z = (self.position.z - self.wall_normal.y * 0.32)
                        .clamp(b.min.z + inset_z, b.max.z - inset_z);
                    if self.is_shelf_top_clear(world, target_x, target_z, collider.top_y(), &collider) {
                        self.start_mantle(Vec3::new(target_x, collider.top_y(), target_z), Some(collider), input);
                        return;
                    }
                }
            }
            if let Some((target, collider)) = self.find_mantle_target(world, None) {
                self.start_mantle(target, Some(collider), input);
                return;
            }
        }

        // 2) Wall kick-back jump.
        let min_kick_time = if self.wall_quickturned { 0.06 } else { 0.18 };
        if self.wall_timer > min_kick_time && self.jump_buffer_timer > 0.0 {
            self.jump_buffer_timer = 0.0;
            let look_fx = -self.yaw.sin();
            let look_fz = -self.yaw.cos();
            let kick_out = if self.wall_quickturned { 5.85 } else { 4.5 };
            let kick_look = if self.wall_quickturned { 2.45 } else { 1.8 };
            self.velocity.x = self.wall_normal.x * kick_out + look_fx * kick_look;
            self.velocity.z = self.wall_normal.y * kick_out + look_fz * kick_look;
            self.velocity.y = if self.wall_quickturned { 7.65 } else { 6.35 };
            self.phase = MovePhase::Normal;
            self.target_camera_roll = 0.0;
            self.lateral_eye_offset = 0.0;
            self.same_wall_lock_timer = 0.55;
            self.wall_quickturned = false;
            self.wallrun_nod_pitch = 0.09;
            self.wall_apex_hang_timer = 0.0;
            let surface = self.current_surface;
            self.emit(PlayerEvent::Jump { surface });
            return;
        }

        // 3) End the climb smoothly at apex.
        let still_on_wall = self.is_wall_still_present(world).is_some();
        let max_vert_time = if self.wall_quickturned { 1.18 } else { 0.92 };
        if !still_on_wall
            || (self.velocity.y <= 0.15 && self.wall_apex_hang_timer <= 0.0)
            || self.wall_timer >= max_vert_time
        {
            self.phase = MovePhase::Normal;
            self.target_camera_roll = 0.0;
            self.lateral_eye_offset = 0.0;
            self.wall_quickturned = false;
            self.wall_apex_hang_timer = 0.0;
            self.velocity.x = self.wall_normal.x * 0.9;
            self.velocity.z = self.wall_normal.y * 0.9;
        }

        self.camera_roll = lerp(self.camera_roll, self.target_camera_roll, dt * 15.0);
    }

    fn step_wallrun_horiz<W: CollisionProvider>(&mut self, world: &W, input: &PlayerInput, dt: f32) {
        self.wall_timer += dt;
        self.jump_buffer_timer = (self.jump_buffer_timer - dt).max(0.0);

        if input.quickturn_pressed && !self.wall_quickturned {
            self.start_wall_quickturn();
        }

        let arc_gravity = if self.quickturn_active {
            3.8
        } else {
            5.35 - 0.85 * self.wall_speed_ratio
        };
        self.velocity.y -= arc_gravity * dt;

        self.wall_speed = (self.wall_speed - 0.85 * dt).max(3.2);
        self.velocity.x = self.wall_tangent.x * self.wall_speed - self.wall_normal.x * 0.65;
        self.velocity.z = self.wall_tangent.y * self.wall_speed - self.wall_normal.y * 0.65;

        self.move_and_collide(world, input, dt);
        self.fall_peak_y = self.fall_peak_y.max(self.position.y);
        if self.phase != MovePhase::WallrunHoriz {
            return;
        }

        self.target_camera_roll = if self.wall_quickturned {
            0.0
        } else if self.wall_on_right {
            0.23
        } else {
            -0.23
        };
        self.camera_roll = lerp(self.camera_roll, self.target_camera_roll, dt * 13.0);

        self.wallrun_shake_timer += dt;
        let shake_amount = 0.0055 * self.wall_speed_ratio;
        let t = self.wallrun_shake_timer * 30.0;
        self.wallrun_shake_x = (t * 2.3).sin() * shake_amount;
        self.wallrun_shake_z = (t * 1.9).cos() * shake_amount * 0.7;

        self.wall_step_timer += dt * (self.wall_speed / 5.4);
        if self.wall_step_timer >= 0.20 {
            self.wall_step_timer = 0.0;
            self.emit(PlayerEvent::Wallstep { vertical: false });
        }

        self.bob_phase += dt * 13.0;
        self.bob_amount = lerp(self.bob_amount, 0.038, dt * 10.0);

        // 1) Directional wall-jump kick-off.
        if self.jump_buffer_timer > 0.0 {
            self.jump_buffer_timer = 0.0;
            let look_fx = -self.yaw.sin();
            let look_fz = -self.yaw.cos();
            if self.wall_quickturned {
                self.velocity.x = self.wall_normal.x * 5.25 + look_fx * 3.85;
                self.velocity.z = self.wall_normal.y * 5.25 + look_fz * 3.85;
                self.velocity.y = 7.35;
            } else {
                self.velocity.x = self.wall_tangent.x * (self.wall_speed * 0.72)
                    + self.wall_normal.x * 4.55
                    + look_fx * 1.65;
                self.velocity.z = self.wall_tangent.y * (self.wall_speed * 0.72)
                    + self.wall_normal.y * 4.55
                    + look_fz * 1.65;
                self.velocity.y = 6.90;
            }
            self.phase = MovePhase::Normal;
            self.target_camera_roll = 0.0;
            self.same_wall_lock_timer = 0.55;
            self.wall_quickturned = false;
            self.wallrun_nod_pitch = 0.09;
            let surface = self.current_surface;
            self.emit(PlayerEvent::Jump { surface });
            return;
        }

        // 2) Seamless ledge grab while the arc carries us up to a lip.
        if self.wall_timer > 0.12 && !self.wall_quickturned {
            if let Some((target, collider)) = self.find_mantle_target(world, None) {
                self.start_mantle(target, Some(collider), input);
                return;
            }
        }

        // 3) Exit conditions.
        let holding_forward = input.forward > 0.0;
        let wall_still_here = self.is_wall_still_present(world).is_some();
        if self.grounded
            || (!holding_forward && !self.quickturn_active && !self.wall_quickturned)
            || !wall_still_here
            || self.wall_timer >= self.wall_max_duration
            || self.velocity.y < -5.2
        {
            self.phase = MovePhase::Normal;
            self.target_camera_roll = 0.0;
            self.same_wall_lock_timer = 0.45;
            self.wall_quickturned = false;
        }
    }

    // -- movement & collision ----------------------------------------------

    fn move_and_collide<W: CollisionProvider>(&mut self, world: &W, input: &PlayerInput, dt: f32) {
        let total_displacement = self.velocity.length() * dt;
        let sub_steps = ((total_displacement / 0.65).ceil() as i32).clamp(1, 4);
        let sub_dt = dt / sub_steps as f32;
        for _ in 0..sub_steps {
            if !self.move_and_collide_step(world, input, sub_dt) {
                return;
            }
        }
    }

    /// One collision sub-step. Returns `false` when the phase changed to a state
    /// that must not continue integrating (springboard plant / death).
    fn move_and_collide_step<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: &PlayerInput,
        dt: f32,
    ) -> bool {
        let step_delta_y = self.velocity.y * dt;
        let move_min_y = self.position.y + step_delta_y.min(0.0) - 1.5;
        let move_max_y = self.position.y + step_delta_y.max(0.0) + STAND_PLAYER_HEIGHT + 1.5;
        self.refresh_nearby(world, 2.8, move_min_y, move_max_y);
        let colliders = self.nearby.clone();

        let height = self.active_height();
        let previous_y = self.position.y;
        let was_grounded = self.grounded;

        // 1) Horizontal movement with circle-vs-AABB push-out.
        self.position.x += self.velocity.x * dt;
        self.position.z += self.velocity.z * dt;

        // Vertical support-topping before the push-out, mirroring the reference's
        // "plant foot onto a low obstacle" springboard interception.
        for collider in &colliders {
            let b = &collider.bounds;
            let step_tolerance = if self.grounded { 0.39 } else { 0.12 };
            if b.max.y <= self.position.y + step_tolerance {
                continue;
            }
            if b.min.y >= self.position.y + height {
                continue;
            }
            let (closest_x, closest_z) = b.closest_xz(self.position.x, self.position.z);
            let dx = self.position.x - closest_x;
            let dz = self.position.z - closest_z;
            let dist_sq = dx * dx + dz * dz;
            if dist_sq >= PLAYER_RADIUS * PLAYER_RADIUS || dist_sq <= 1e-6 {
                continue;
            }
            if !self.grounded
                && self.velocity.y > -6.5
                && self.position.y <= b.max.y + 0.08
                && b.max.y - self.position.y <= SPRINGBOARD_MAX_HEIGHT
            {
                let distance = dist_sq.sqrt();
                let nx = dx / distance;
                let nz = dz / distance;
                let inward = -(self.velocity.x * nx + self.velocity.z * nz);
                let foot_x = self.position.x.clamp(b.min.x + 0.001, b.max.x - 0.001);
                let foot_z = self.position.z.clamp(b.min.z + 0.001, b.max.z - 0.001);
                if inward > 0.65 {
                    if let Some(mode) = self.springboard_mode_for(world, collider, foot_x, foot_z, input) {
                        self.position.x = foot_x;
                        self.position.z = foot_z;
                        self.start_springboard_plant(world, collider, mode, None, None);
                        return false;
                    }
                }
            }
        }

        let outcome = resolve_horizontal(
            self.position,
            self.velocity,
            height,
            self.crouching || self.sliding,
            self.grounded,
            &colliders,
        );
        self.position = outcome.position;
        self.velocity = outcome.velocity;

        // 2) Vertical movement, ceiling bonks and landing.
        let ceiling = world.ceiling_limit(self.position.x, previous_y, self.position.z);
        let (position, velocity, step) = resolve_vertical_dt(
            self.position,
            previous_y,
            self.velocity,
            height,
            was_grounded,
            ceiling,
            &colliders,
            dt,
        );
        self.position = position;
        self.velocity = velocity;

        match step.landed {
            Some(collider) => {
                self.on_land(world, input, &step, collider, dt);
                true
            }
            None => {
                self.grounded = false;
                true
            }
        }
    }

    fn on_land<W: CollisionProvider>(
        &mut self,
        world: &W,
        input: &PlayerInput,
        step: &StepResult,
        collider: Collider,
        dt: f32,
    ) {
        if !step.was_grounded {
            if let Some(mode) = self.springboard_mode_for(world, &collider, self.position.x, self.position.z, input) {
                self.start_springboard_plant(world, &collider, mode, None, None);
                return;
            }
            let rise = collider.top_y() - self.springboard_start_y;
            if self.springboard_ready
                && !self.springboard_used
                && self.has_jumped_in_air
                && (SPRINGBOARD_MIN_HEIGHT..=SPRINGBOARD_MAX_HEIGHT).contains(&rise)
            {
                self.springboard_grace_timer = SPRINGBOARD_GRACE_TIME;
                self.springboard_grace_collider = Some(collider);
            } else {
                self.springboard_grace_timer = 0.0;
                self.springboard_grace_collider = None;
            }
        }
        self.springboard_ready = false;
        self.springboard_used = false;
        self.jump_from_ground = false;
        self.forward_spring_boost_timer = 0.0;
        self.springboard_visual_time = 0.0;

        if !step.was_grounded {
            let drop_height = (self.fall_peak_y - step.support_y).max(0.0);
            let wants_roll = (input.crouch_held || self.roll_buffer_timer > 0.0) && !self.rolling;

            if drop_height >= FATAL_FALL_HEIGHT {
                if wants_roll && drop_height < ROLL_SURVIVAL_MAX_HEIGHT {
                    self.position.y = step.support_y;
                    self.start_landing_roll(collider.surface, drop_height);
                } else {
                    self.position.y = step.support_y;
                    self.velocity = Vec3::ZERO;
                    self.trigger_fatal_fall(drop_height);
                    return;
                }
            } else if drop_height >= ROLL_MIN_DROP && wants_roll {
                self.start_landing_roll(collider.surface, drop_height);
            } else if drop_height >= MIN_SQUAT_DROP {
                let squat_t = ((drop_height - MIN_SQUAT_DROP) / (MAX_SQUAT_DROP - MIN_SQUAT_DROP))
                    .clamp(0.0, 1.0);
                self.squat_amplitude = lerp(MIN_SQUAT_DIP, MAX_SQUAT_DIP, squat_t);
                self.squat_duration = lerp(0.32, 0.66, squat_t);
                self.squat_timer = 0.0;
                let damp = lerp(0.84, 0.52, squat_t);
                self.velocity.x *= damp;
                self.velocity.z *= damp;
                self.emit(PlayerEvent::Land {
                    surface: collider.surface,
                    impact_speed: step.pre_land_fall_speed,
                    drop: drop_height,
                    position: self.position,
                });
            } else if step.pre_land_fall_speed > 2.6 {
                self.landing_dip = (step.pre_land_fall_speed * 0.012).min(0.10);
                self.emit(PlayerEvent::Land {
                    surface: collider.surface,
                    impact_speed: step.pre_land_fall_speed,
                    drop: drop_height,
                    position: self.position,
                });
            }
            self.fall_peak_y = step.support_y;
        }

        self.last_impact_speed = step.pre_land_fall_speed;
        self.velocity.y = 0.0;
        self.grounded = true;
        self.has_jumped_in_air = false;
        self.has_vert_wallran_in_air = false;
        self.current_surface = if self.in_shallow_water {
            Surface::Water
        } else {
            collider.surface
        };
        self.velocity.x += collider.slide_push.x * dt * 4.0;
        self.velocity.z += collider.slide_push.z * dt * 4.0;
    }

    // -- camera & animation -------------------------------------------------

    fn update_head_motion(&mut self, input: &PlayerInput, dt: f32) {
        let horizontal_speed = self.horizontal_speed();
        if self.grounded && !self.sliding && !self.rolling && horizontal_speed > 0.45 {
            let sprinting = input.sprint && !self.crouching && self.sprint_lerp > 0.55;
            let step_frequency = if sprinting {
                BOB_FREQ_SPRINT
            } else if self.crouching {
                BOB_FREQ_CROUCH
            } else {
                BOB_FREQ_WALK
            };
            let reference_speed = if sprinting {
                SPRINT_SPEED
            } else if self.crouching {
                CROUCH_SPEED
            } else {
                WALK_SPEED
            };
            let previous_half_cycle = (self.bob_phase / std::f32::consts::PI).floor();
            self.bob_phase += dt * step_frequency * (horizontal_speed / reference_speed);
            if (self.bob_phase / std::f32::consts::PI).floor() > previous_half_cycle {
                self.step_count += 1;
                let running = sprinting && !self.crouching;
                let surface = self.current_surface;
                let position = self.position;
                self.emit(PlayerEvent::Footstep {
                    surface,
                    running,
                    position,
                });
            }
            let target_bob = if sprinting {
                BOB_AMP_SPRINT
            } else if self.crouching {
                BOB_AMP_CROUCH
            } else {
                BOB_AMP_WALK
            };
            self.bob_amount = lerp(self.bob_amount, target_bob, dt * 10.0);
        } else {
            self.bob_amount = lerp(self.bob_amount, 0.0, dt * 8.0);
        }
    }

    fn update_camera_targets(&mut self, input: &PlayerInput, dt: f32) {
        self.camera_roll = lerp(self.camera_roll, self.target_camera_roll, dt * 12.0);
        self.lateral_eye_offset = lerp(self.lateral_eye_offset, 0.0, dt * 14.0);

        let desired_eye = if self.rolling || self.crouching {
            CROUCH_EYE_HEIGHT
        } else if self.sliding {
            SLIDE_EYE_HEIGHT
        } else {
            STAND_EYE_HEIGHT
        };
        self.current_eye_height = lerp(self.current_eye_height, desired_eye, dt * 13.5);

        // Dynamic FOV: high-speed fall rush, forward springboard, roll, slide, sprint.
        let active_drop = if !self.grounded {
            (self.fall_peak_y - self.position.y).max(0.0)
        } else {
            0.0
        };
        let horizontal_speed = self.horizontal_speed();
        let mut target_fov = self.base_fov;
        if active_drop > 9.0 && self.velocity.y < -9.0 {
            let fall_t = ((-self.velocity.y - 9.0) / 17.0).clamp(0.0, 1.0);
            target_fov = self.base_fov + fall_t * 13.0;
        } else if self.forward_spring_boost_timer > 0.0 && !self.grounded {
            let boost_t = (self.forward_spring_boost_timer / SPRINGBOARD_FWD_BOOST_TIME).min(1.0);
            target_fov = self.base_fov + 3.5 + boost_t * 6.5;
        } else if self.springboard_visual_time > 0.0 && !self.grounded {
            target_fov = self.base_fov + 3.2;
        } else if self.rolling {
            target_fov = self.base_fov + 4.5;
        } else if self.sliding {
            target_fov = self.base_fov + 5.5;
        } else if input.sprint && horizontal_speed > 4.5 {
            target_fov = self.base_fov + 4.5;
        }
        if (self.fov - target_fov).abs() > 0.05 {
            self.fov = lerp(self.fov, target_fov, dt * 7.5);
        }
    }

    fn sync_animation(&mut self) {
        let speed = self.horizontal_speed();
        self.anim = match self.phase {
            MovePhase::Mantling => AnimState::Mantle,
            MovePhase::SpringboardPlant => match self.springboard_plant_mode {
                SpringboardMode::Forward => AnimState::SpringboardForward,
                SpringboardMode::Up => AnimState::Springboard,
            },
            MovePhase::WallrunHoriz => AnimState::WallrunHoriz,
            MovePhase::WallrunVert => AnimState::WallrunVert,
            MovePhase::Rolling => AnimState::Roll,
            MovePhase::Sliding => AnimState::Slide,
            MovePhase::DeadBlackout => AnimState::Idle,
            MovePhase::Normal => {
                if !self.grounded {
                    if self.velocity.y > 0.5 {
                        AnimState::Jump
                    } else {
                        AnimState::Fall
                    }
                } else if self.crouching {
                    AnimState::Crouch
                } else if self.sprint_lerp > 0.55 && speed > 4.6 {
                    AnimState::Sprint
                } else if speed > 0.45 {
                    AnimState::Walk
                } else {
                    AnimState::Idle
                }
            }
        };
    }

    /// Camera eye position, matching `syncCamera` (without the cosmetic
    /// springboard-view offsets, which are renderer-side).
    pub fn camera_position(&self) -> Vec3 {
        let bob_y = self.bob_phase.sin() * self.bob_amount;
        let bob_x = (self.bob_phase * 0.5).cos() * self.bob_amount * 0.55 + self.lateral_eye_offset;
        let eye_y = ((self.current_eye_height
            + bob_y
            - self.landing_dip
            - self.roll_eye_dip)
            * 1.0)
            .max(0.16);
        Vec3::new(
            self.position.x + self.yaw.cos() * bob_x + self.wallrun_shake_x,
            self.position.y + eye_y + self.wallrun_shake_z,
            self.position.z - self.yaw.sin() * bob_x,
        )
    }

    /// Total camera pitch including jump nod, wallrun nod and quickturn pitch.
    pub fn total_pitch(&self) -> f32 {
        (self.pitch + self.wallrun_nod_pitch + self.jump_nod_pitch)
            .clamp(-std::f32::consts::PI * 0.49, std::f32::consts::PI * 0.49)
    }

    pub fn total_roll(&self) -> f32 {
        self.camera_roll + self.quickturn_roll_offset + self.neck_strain_roll + self.roll_cam_roll_offset
    }

    fn sync_camera_pose(&mut self) {
        // The Bevy layer reads camera_position()/total_pitch()/total_roll() each
        // frame; this hook exists for parity with the reference's single call site
        // and for future camera-shake extensions.
    }
}

/// Tier index for a world Y, matching `getTierIndexAtY` (30 m vertical stride).
pub fn tier_index_at_y(y: f32) -> i32 {
    ((y + 13.2) / 30.0).floor() as i32
}
