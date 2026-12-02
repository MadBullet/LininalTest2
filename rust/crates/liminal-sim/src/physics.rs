//! Collision primitives and the swept movement routine.
//!
//! Ported from `moveAndCollide` / `moveAndCollideStep` in
//! `src/player/PlayerController.ts` (v1.2.9). The original resolves motion by
//! moving horizontally then pushing the player circle out of every overlapping
//! AABB, then resolving vertical motion, ceiling bonks and landing support.
//! We keep that exact data flow because the parkour feel depends on it.

use crate::math::{Aabb, Vec3};

/// Physical surface under the player. Drives footstep/landing audio and the
/// springboard eligibility rules, matching `SurfaceMaterial` in the reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Surface {
    Wood,
    Concrete,
    Water,
    Metal,
    Carpet,
}

impl Surface {
    pub fn label(self) -> &'static str {
        match self {
            Self::Wood => "wood",
            Self::Concrete => "concrete",
            Self::Water => "water",
            Self::Metal => "metal",
            Self::Carpet => "carpet",
        }
    }
}

/// A world collider: AABB plus material and the flags the parkour rules read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Collider {
    pub bounds: Aabb,
    pub surface: Surface,
    /// Thin railing / cornice member (can be mantled with a tight cone).
    pub railing: bool,
    /// Low prop that qualifies as a Catalyst springboard (book stack, table...).
    pub springboard_prop: bool,
    /// Architectural arch that must not be treated as a floor edge.
    pub arch: bool,
    /// Constant push applied while standing on the collider (unstable shelves).
    pub slide_push: Vec3,
    pub can_tip: bool,
}

impl Collider {
    pub fn new(bounds: Aabb, surface: Surface) -> Self {
        Self {
            bounds,
            surface,
            railing: false,
            springboard_prop: false,
            arch: false,
            slide_push: Vec3::ZERO,
            can_tip: false,
        }
    }

    pub fn with_flags(mut self, railing: bool, springboard_prop: bool) -> Self {
        self.railing = railing;
        self.springboard_prop = springboard_prop;
        self
    }

    pub fn top_y(&self) -> f32 {
        self.bounds.max.y
    }

    pub fn min_y(&self) -> f32 {
        self.bounds.min.y
    }

    /// `isThinRailingCollider` from the reference controller.
    pub fn is_thin_railing(&self) -> bool {
        let size = self.bounds.size();
        size.x.min(size.z) <= 0.28 && self.bounds.height() <= 1.35
    }
}

/// Everything the simulation asks of the world.
pub trait CollisionProvider {
    /// Collect colliders whose XZ footprint is near `(x, z)` within `radius` and
    /// whose vertical span overlaps `[min_y, max_y]`.
    fn query_colliders(
        &self,
        x: f32,
        z: f32,
        radius: f32,
        min_y: f32,
        max_y: f32,
        out: &mut Vec<Collider>,
    );

    /// Highest solid ceiling above the player, or `f32::INFINITY` when the tier
    /// is open (ceiling breach shafts).
    fn ceiling_limit(&self, x: f32, y: f32, z: f32) -> f32;

    fn gravity_multiplier(&self, _x: f32, _y: f32, _z: f32) -> f32 {
        1.0
    }
}

pub const PLAYER_RADIUS: f32 = 0.27;
pub const STAND_PLAYER_HEIGHT: f32 = 1.80;
pub const CROUCH_PLAYER_HEIGHT: f32 = 1.14;
pub const STEP_HEIGHT: f32 = 0.39;
pub const GRAVITY: f32 = 20.5;

/// Result of one vertical step, so the caller can run landing reactions.
#[derive(Debug, Clone, Copy, Default)]
pub struct StepResult {
    /// Collider the player came to rest on this step.
    pub landed: Option<Collider>,
    /// True when the player was airborne before this step.
    pub was_grounded: bool,
    /// Downward speed at the moment of the step (positive = falling).
    pub pre_land_fall_speed: f32,
    /// Highest supporting surface found this step.
    pub support_y: f32,
    pub head_bonk: bool,
}

/// Outcome of a horizontal push-out pass.
pub struct SweepOutcome {
    pub position: Vec3,
    pub velocity: Vec3,
    pub hit_normal: Vec3,
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Horizontal circle-vs-AABB resolution, ported 1:1 from the reference.
pub fn resolve_horizontal(
    mut position: Vec3,
    mut velocity: Vec3,
    height: f32,
    crouching: bool,
    grounded: bool,
    colliders: &[Collider],
) -> SweepOutcome {
    let mut hit_normal = Vec3::ZERO;
    for collider in colliders {
        let c = &collider.bounds;
        let step_tolerance = if grounded { STEP_HEIGHT } else { 0.12 };
        if c.max.y <= position.y + step_tolerance {
            continue;
        }
        if c.min.y >= position.y + height {
            continue;
        }

        let (closest_x, closest_z) = c.closest_xz(position.x, position.z);
        let dx = position.x - closest_x;
        let dz = position.z - closest_z;
        let dist_sq = dx * dx + dz * dz;

        if dist_sq >= PLAYER_RADIUS * PLAYER_RADIUS {
            continue;
        }

        if dist_sq > 1e-6 {
            let dist = dist_sq.sqrt();
            let overlap = PLAYER_RADIUS - dist;
            let nx = dx / dist;
            let nz = dz / dist;
            position.x += nx * overlap;
            position.z += nz * overlap;

            let vn = velocity.x * nx + velocity.z * nz;
            if vn < 0.0 {
                velocity.x -= vn * nx;
                velocity.z -= vn * nz;
            }
            hit_normal = Vec3::new(nx, 0.0, nz);
        } else {
            // Degenerate: the circle centre is inside the box. Push out along the
            // shallowest face, exactly like the reference fallback.
            let pen_left = (position.x - c.min.x).abs();
            let pen_right = (c.max.x - position.x).abs();
            let pen_front = (position.z - c.min.z).abs();
            let pen_back = (c.max.z - position.z).abs();
            let smallest = pen_left.min(pen_right).min(pen_front).min(pen_back);
            if smallest == pen_left {
                position.x = c.min.x - PLAYER_RADIUS;
                hit_normal = Vec3::NEG_X;
            } else if smallest == pen_right {
                position.x = c.max.x + PLAYER_RADIUS;
                hit_normal = Vec3::X;
            } else if smallest == pen_front {
                position.z = c.min.z - PLAYER_RADIUS;
                hit_normal = Vec3::NEG_Z;
            } else {
                position.z = c.max.z + PLAYER_RADIUS;
                hit_normal = Vec3::Z;
            }
        }
    }
    let _ = crouching;
    SweepOutcome {
        position,
        velocity,
        hit_normal,
    }
}

/// Vertical resolution with an explicit time step.
///
/// Applies `velocity.y * dt`, clamps against the tier ceiling, resolves upward
/// head-bonks, then finds the highest supporting surface under the player.
pub fn resolve_vertical_dt(
    position: Vec3,
    previous_y: f32,
    velocity: Vec3,
    height: f32,
    was_grounded: bool,
    ceiling_limit: f32,
    colliders: &[Collider],
    dt: f32,
) -> (Vec3, Vec3, StepResult) {
    let mut position = position;
    position.y += velocity.y * dt;
    let pre_land_fall_speed = -velocity.y;
    let mut velocity = velocity;

    let mut head_bonk = false;
    if ceiling_limit.is_finite()
        && position.y + height > ceiling_limit - 0.1
        && previous_y + height <= ceiling_limit + 0.45
    {
        position.y = ceiling_limit - height - 0.1;
        if velocity.y > 0.0 {
            velocity.y = 0.0;
        }
        head_bonk = true;
    }

    if velocity.y > 0.0 {
        for collider in colliders {
            let c = &collider.bounds;
            let (cx, cz) = c.closest_xz(position.x, position.z);
            if (position.x - cx).powi(2) + (position.z - cz).powi(2) > 0.24 * 0.24 {
                continue;
            }
            if previous_y + height <= c.min.y + 0.08 && position.y + height > c.min.y {
                position.y = c.min.y - height;
                velocity.y = 0.0;
                head_bonk = true;
            }
        }
    }

    let mut landed: Option<Collider> = None;
    let mut highest_support_y = f32::NEG_INFINITY;

    for collider in colliders {
        let c = &collider.bounds;
        let (cx, cz) = c.closest_xz(position.x, position.z);
        let d2 = (position.x - cx).powi(2) + (position.z - cz).powi(2);
        if d2 > 0.25 * 0.25 {
            continue;
        }
        let max_step = if was_grounded { STEP_HEIGHT } else { 0.02 };
        if velocity.y <= 0.05
            && previous_y >= c.max.y - max_step
            && position.y <= c.max.y + if was_grounded { 0.10 } else { 0.03 }
            && c.max.y > highest_support_y
        {
            highest_support_y = c.max.y;
            landed = Some(*collider);
        }
    }

    if landed.is_some() {
        let target = highest_support_y;
        let snap_t = if target > previous_y + 0.05 { 0.55 } else { 1.0 };
        position.y = lerp(position.y, target, snap_t);
        if (position.y - target).abs() < 0.04 {
            position.y = target;
        }
    }

    (
        position,
        velocity,
        StepResult {
            landed,
            was_grounded,
            pre_land_fall_speed,
            support_y: highest_support_y,
            head_bonk,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn floor(y: f32) -> Collider {
        Collider::new(
            Aabb::new(Vec3::new(-10.0, y - 0.5, -10.0), Vec3::new(10.0, y, 10.0)),
            Surface::Wood,
        )
    }

    #[test]
    fn player_lands_exactly_on_the_floor_top() {
        let colliders = vec![floor(0.0)];
        let (position, _velocity, result) = resolve_vertical_dt(
            Vec3::new(0.0, 0.03, 0.0),
            0.03,
            Vec3::new(0.0, -6.0, 0.0),
            STAND_PLAYER_HEIGHT,
            false,
            f32::INFINITY,
            &colliders,
            1.0 / 60.0,
        );
        assert!(result.landed.is_some());
        assert!((position.y - 0.0).abs() < 1e-4, "y = {}", position.y);
        // Landing support zeroes vertical velocity in the caller (on_land) so
        // the same frame can apply a springboard launch; check the pre-land speed.
        assert!((result.pre_land_fall_speed - 6.0).abs() < 1e-4);
    }

    #[test]
    fn horizontal_push_out_keeps_player_outside_box() {
        let wall = Collider::new(
            Aabb::new(Vec3::new(1.0, 0.0, -2.0), Vec3::new(2.0, 3.0, 2.0)),
            Surface::Wood,
        );
        let outcome = resolve_horizontal(
            Vec3::new(1.05, 0.0, 0.0),
            Vec3::new(2.0, 0.0, 0.0),
            STAND_PLAYER_HEIGHT,
            false,
            true,
            &[wall],
        );
        // The circle centre started inside the box, so the reference resolves it
        // along the shallowest face (the -X face here) without touching velocity.
        assert!((outcome.position.x - (1.0 - PLAYER_RADIUS)).abs() < 1e-4);
        assert_eq!(outcome.hit_normal, Vec3::NEG_X);
    }

    #[test]
    fn ceiling_stops_upward_motion() {
        let ceiling = Collider::new(
            Aabb::new(Vec3::new(-5.0, 3.0, -5.0), Vec3::new(5.0, 3.4, 5.0)),
            Surface::Concrete,
        );
        let (position, velocity, result) = resolve_vertical_dt(
            Vec3::new(0.0, 1.4, 0.0),
            1.4,
            Vec3::new(0.0, 8.0, 0.0),
            STAND_PLAYER_HEIGHT,
            false,
            3.0,
            &[ceiling],
            0.1,
        );
        assert!(result.head_bonk);
        assert!(velocity.y <= 0.0);
        assert!((position.y - (3.0 - STAND_PLAYER_HEIGHT - 0.1)).abs() < 1e-3);
    }
}
