//! Infinite archive ("library") world generation.
//!
//! Ported from `src/world/BlockArchitecture.ts` + `src/world/ChunkBuilder.ts` of
//! the TypeScript v1.2.9 reference, restricted to the **library** location: the
//! `archive` theme with wooden catalogues, coffered ceilings, book stacks,
//! reading tables, rope/plank/masonry bridges, precipices and the entrance
//! balcony. The other biomes of the reference (atrium, sluice, stairwell) are
//! deliberately not ported — this edition is library-only.
//!
//! Design notes for the Rust rewrite:
//! * Generation is a pure function of `(seed, chunk coord, tier)`, so chunks can
//!   be built on any worker thread and always agree with the collision geometry.
//! * The generator emits *boxes* with flat colours plus *colliders*; the renderer
//!   turns boxes into one merged mesh per chunk. This keeps `liminal-sim`
//!   headless (no GPU types) while still reproducing the look.
//! * Neighbouring chunks are queried for colliders directly, so a player standing
//!   on a chunk border still collides with the shelf that spans it.

use crate::math::{Aabb, Vec3};
use crate::noise::hash3i;
use crate::physics::{Collider, CollisionProvider, Surface};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};

// --- grid / tier constants (identical to the reference) ---------------------
/// Horizontal pitch of one architecture cell in metres.
pub const CELL_PITCH: f32 = 2.1;
/// Cells per chunk edge -> 16.8 m chunks.
pub const CHUNK_CELLS: i32 = 8;
pub const CHUNK_SIZE: f32 = CELL_PITCH * CHUNK_CELLS as f32;
/// Vertical distance between library tiers.
pub const TIER_STRIDE: f32 = 30.0;
/// Ceiling height above a tier floor.
pub const CEILING_Y: f32 = 16.8;
/// Lower tier's ceiling meets the upper tier's floor.
pub const TIER_BOTTOM_OFFSET: f32 = -13.2;
pub const ABYSS_DEPTH: f32 = 38.0;

const REGION_CELLS: i32 = 12;
const REGION_HEIGHT: i32 = 23;

/// Material category for a generated box. The renderer maps these to palettes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SurfaceKind {
    Wood,
    Trim,
    Concrete,
    Books,
    Lamp,
    Paper,
    Metal,
    Rope,
}

impl SurfaceKind {
    pub fn color(self, tint: f32) -> [f32; 3] {
        // sRGB-ish linear values sampled from the reference palette.
        let base: [f32; 3] = match self {
            Self::Wood => [0.212, 0.128, 0.070],
            Self::Trim => [0.135, 0.078, 0.042],
            Self::Concrete => [0.196, 0.192, 0.180],
            Self::Books => [0.30, 0.16, 0.10],
            Self::Lamp => [1.0, 0.72, 0.38],
            Self::Paper => [0.72, 0.68, 0.58],
            Self::Metal => [0.34, 0.30, 0.22],
            Self::Rope => [0.36, 0.29, 0.18],
        };
        [
            (base[0] * tint).clamp(0.0, 1.0),
            (base[1] * tint).clamp(0.0, 1.0),
            (base[2] * tint).clamp(0.0, 1.0),
        ]
    }
}

/// One renderable box emitted by the generator.
#[derive(Debug, Clone, Copy)]
pub struct BoxInstance {
    pub bounds: Aabb,
    pub kind: SurfaceKind,
    pub tint: f32,
    /// Emissive (lamps, pages catching light).
    pub glow: bool,
}

impl BoxInstance {
    fn new(min: Vec3, max: Vec3, kind: SurfaceKind, tint: f32) -> Self {
        Self {
            bounds: Aabb::new(min, max),
            kind,
            tint,
            glow: false,
        }
    }

    fn glowing(mut self) -> Self {
        self.glow = true;
        self
    }
}

#[derive(Debug, Clone, Copy)]
pub struct LampInstance {
    pub position: Vec3,
    pub intensity: f32,
    pub phase: f32,
    pub cold: bool,
}

#[derive(Debug, Clone)]
pub struct PlaqueInstance {
    pub id: String,
    pub position: Vec3,
    pub rot_y: f32,
    pub code_text: String,
    pub sub_text: String,
    pub variant: u8,
}

/// Book / paper decorative instance (rendered as small rotated slabs).
#[derive(Debug, Clone, Copy)]
pub struct BookInstance {
    pub position: Vec3,
    pub rot_y: f32,
    pub scale: f32,
    pub color_idx: u8,
}

/// Fully generated chunk.
#[derive(Debug, Clone, Default)]
pub struct Chunk {
    pub coord: ChunkKey,
    pub boxes: Vec<BoxInstance>,
    pub colliders: Vec<Collider>,
    pub lamps: Vec<LampInstance>,
    pub plaques: Vec<PlaqueInstance>,
    pub books: Vec<BookInstance>,
    pub min_y: f32,
    pub max_y: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct ChunkKey {
    pub cx: i32,
    pub cz: i32,
    pub tier: i32,
}

impl ChunkKey {
    pub fn new(cx: i32, cz: i32, tier: i32) -> Self {
        Self { cx, cz, tier }
    }

    pub fn label(&self) -> String {
        format!("{}, {}, t{}", self.cx, self.cz, self.tier)
    }
}

pub fn chunk_of(position: Vec3) -> (i32, i32) {
    (
        (position.x / CHUNK_SIZE).floor() as i32,
        (position.z / CHUNK_SIZE).floor() as i32,
    )
}

pub fn tier_of(position: Vec3) -> i32 {
    ((position.y - TIER_BOTTOM_OFFSET) / TIER_STRIDE).floor() as i32
}

pub fn tier_base_y(tier: i32) -> f32 {
    tier as f32 * TIER_STRIDE
}

pub fn tier_ceiling_y(tier: i32) -> f32 {
    tier as f32 * TIER_STRIDE + CEILING_Y
}

// ---------------------------------------------------------------------------
// Block architecture (3D regions -> volumes)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockKind {
    Archive,
    Hall,
    Ruin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Special {
    None,
    AncientVault,
    AnomalyRoom,
    Precipice,
}

#[derive(Debug, Clone)]
pub struct BlockVolume {
    pub x: i32,
    pub z: i32,
    pub half_x: i32,
    pub half_z: i32,
    pub floor: f32,
    pub height: f32,
    pub kind: BlockKind,
    pub wall_axis_x: bool,
    pub wall_side: i32,
    pub roof: bool,
    pub bridge_axis_x: bool,
    pub bridge_direction: i32,
    pub bridge_length: i32,
    pub broken: bool,
    pub gap: i32,
    pub stairs: bool,
    pub damage: bool,
    pub bridge_style: BridgeStyle,
    pub special: Special,
    pub cliff_axis_x: bool,
    pub cliff_side: i32,
    pub id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BridgeStyle {
    Plank,
    Rope,
    Masonry,
}

/// Volumes owned by one 3D region. Ported from `blocksForRegion`.
pub fn blocks_for_region(rx: i32, ry: i32, rz: i32, seed: u32) -> Vec<BlockVolume> {
    let mut result = Vec::new();

    // The single entrance hall: a real 3D feature rather than a hidden ground
    // plane, matching the reference's `entrance-hall` volume.
    if rx == 0 && ry == 0 && rz == -1 {
        let side = if hash3i(0, 0, -1, seed.wrapping_add(6983)) > 0.5 { 1 } else { -1 };
        let x = (hash3i(0, 0, -1, seed.wrapping_add(6989)) * 5.0).floor() as i32 - 2;
        result.push(BlockVolume {
            x,
            z: -15,
            half_x: 4,
            half_z: 5,
            floor: 0.0,
            height: 7.25,
            kind: BlockKind::Hall,
            wall_axis_x: true,
            wall_side: side,
            roof: true,
            bridge_axis_x: false,
            bridge_direction: -1,
            bridge_length: 5,
            broken: true,
            gap: 3,
            stairs: false,
            damage: false,
            bridge_style: BridgeStyle::Rope,
            special: Special::None,
            cliff_axis_x: false,
            cliff_side: 0,
            id: "entrance-hall".to_string(),
        });
    }

    for i in 0..2 {
        let h = |salt: u32| hash3i(rx * 3 + i, ry, rz * 3 + i, seed.wrapping_add(salt));
        if h(7001) < 0.15 {
            continue;
        }
        let kind_roll = h(7003);
        let kind = if kind_roll < 0.24 {
            BlockKind::Archive
        } else if kind_roll < 0.67 {
            BlockKind::Hall
        } else {
            BlockKind::Ruin
        };
        let x = rx * REGION_CELLS + 2 + (h(7013) * 9.0).floor() as i32;
        let z = rz * REGION_CELLS + 2 + (h(7019) * 9.0).floor() as i32;
        let floor = ry as f32 * REGION_HEIGHT as f32 + 2.0 + (h(7027) * 84.0).floor() * 0.25;
        let height = if h(7037) < 0.23 {
            5.25
        } else {
            6.0 + (h(7043) * 33.0).floor() * 0.25
        };
        let half_x = 3 + (h(7049) * 3.0).floor() as i32;
        let half_z = 2 + (h(7057) * 3.0).floor() as i32;
        let wall_axis_x = h(7069) < 0.5;
        let wall_side = if h(7079) < 0.5 { -1 } else { 1 };
        let bridge_axis_x = h(7103) < 0.5;
        let bridge_direction = if h(7109) < 0.5 { -1 } else { 1 };
        let stairs = (height - 5.25).abs() < 1e-4 && h(7129) > 0.3;
        let far_from_spawn = ry != 0 || (x * x + z * z) as f32 > 121.0;
        let special_roll = h(7211);
        let mut special = Special::None;
        let mut cliff_axis_x = false;
        let mut cliff_side = 0;
        if kind == BlockKind::Archive {
            if far_from_spawn && special_roll < 0.34 {
                special = Special::AnomalyRoom;
            } else if special_roll < 0.78 {
                special = Special::AncientVault;
            }
        } else if !stairs {
            if special_roll < 0.34 {
                special = Special::Precipice;
                cliff_axis_x = !wall_axis_x;
                cliff_side = if h(7229) < 0.5 { -1 } else { 1 };
            } else if kind == BlockKind::Hall && half_x >= 4 && half_z >= 3 && special_roll > 0.82 {
                special = Special::AncientVault;
            }
        }
        let style_roll = h(7141);
        let bridge_style = if style_roll < 0.32 {
            BridgeStyle::Rope
        } else if style_roll < 0.58 {
            BridgeStyle::Masonry
        } else {
            BridgeStyle::Plank
        };
        result.push(BlockVolume {
            x,
            z,
            half_x,
            half_z,
            floor,
            height,
            kind,
            wall_axis_x,
            wall_side,
            roof: kind == BlockKind::Archive || h(7097) > 0.4,
            bridge_axis_x,
            bridge_direction,
            bridge_length: 3 + (h(7117) * 5.0).floor() as i32,
            broken: h(7121) > 0.55,
            gap: 2 + (h(7127) * 3.0).floor() as i32,
            stairs,
            damage: h(7133) > 0.8,
            bridge_style,
            special,
            cliff_axis_x,
            cliff_side,
            id: format!("{rx}:{ry}:{rz}:{i}"),
        });
    }
    result
}

// ---------------------------------------------------------------------------
// Architecture cell plan
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
pub struct Deck {
    pub y: f32,
    pub bridge: bool,
    pub bridge_axis_x: bool,
    pub broken_edge: f32,
    pub style: Option<BridgeStyle>,
    pub span_index: Option<i32>,
    pub span_length: Option<i32>,
    pub span_direction: Option<i32>,
    pub special: Special,
    pub entrance_hall: bool,
    pub block_center: bool,
    pub cliff_axis_x: bool,
    pub cliff_side: i32,
}

#[derive(Debug, Clone, Copy)]
pub struct ShelfSpec {
    pub y: f32,
    pub height: f32,
    pub structural: bool,
    pub solid: bool,
    pub special: Special,
}

#[derive(Debug, Clone, Copy)]
pub struct Flight {
    pub y: f32,
    pub along: i32,
    pub axis_x: bool,
    pub direction: i32,
    pub broken: bool,
    pub gap_start: i32,
    pub rise: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct Room {
    pub y: f32,
    pub door: bool,
    pub axis_x: bool,
    pub table: bool,
    pub special: Special,
    pub center: bool,
    pub block_height: f32,
}

#[derive(Debug, Clone, Default)]
pub struct CellPlan {
    pub decks: Vec<Deck>,
    pub shelves: Vec<ShelfSpec>,
    pub flights: Vec<Flight>,
    pub rooms: Vec<Room>,
    pub spawn: bool,
}

/// `inSpawn` from `BlockArchitecture.ts`: the entrance apron plus its side
/// wings and the long south corridor. Total walkable spawn area, not a disc.
fn in_spawn(x: i32, z: i32) -> bool {
    (x.abs() <= 4 && (-5..=4).contains(&z))
        || (x > 4 && x <= 9 && (-3..=2).contains(&z))
        || (x < -4 && x >= -9 && (-2..=3).contains(&z))
        || (z < -5 && z >= -13 && (-2..=3).contains(&x))
}

fn at_wall(block: &BlockVolume, x: i32, z: i32) -> bool {
    let dx = x - block.x;
    let dz = z - block.z;
    if block.wall_axis_x {
        dx.abs() == block.half_x
    } else {
        dz.abs() == block.half_z
    }
}

fn in_block(block: &BlockVolume, x: i32, z: i32) -> bool {
    (x - block.x).abs() <= block.half_x && (z - block.z).abs() <= block.half_z
}

/// Port of `architectureCell`. Pure and deterministic.
pub fn architecture_cell(x: i32, z: i32, band: i32, seed: u32) -> CellPlan {
    let base = band as f32 * TIER_STRIDE;
    let mut plan = CellPlan::default();
    plan.spawn = in_spawn(x, z);

    let mut features = Vec::new();
    let rx0 = (x as f32 / REGION_CELLS as f32).floor() as i32;
    let rz0 = (z as f32 / REGION_CELLS as f32).floor() as i32;
    for dz in -1..=1 {
        for dx in -1..=1 {
            features.extend(blocks_for_region(rx0 + dx, band, rz0 + dz, seed));
        }
    }

    if plan.spawn && band == 0 {
        plan.decks.push(Deck {
            y: 0.0,
            bridge: false,
            bridge_axis_x: true,
            broken_edge: 0.0,
            style: None,
            span_index: None,
            span_length: None,
            span_direction: None,
            special: Special::None,
            entrance_hall: false,
            block_center: false,
            cliff_axis_x: false,
            cliff_side: 0,
        });
    }

    for block in &features {
        if (block.floor / TIER_STRIDE).floor() as i32 != band {
            continue;
        }
        let dx = x - block.x;
        let dz = z - block.z;
        let inside = in_block(block, x, z);
        let edge_x = dx.abs() == block.half_x;
        let edge_z = dz.abs() == block.half_z;
        let protected_entry = plan.spawn && block.floor < 3.2 && block.floor + block.height > -1.0;

        if inside && !protected_entry {
            let ruin_cut = block.kind == BlockKind::Ruin
                && ((dx > 0 && dz > 0 && dx + dz > block.half_x + block.half_z - 2)
                    || (dx < 0 && dz < 0 && -dx - dz > block.half_x + block.half_z - 1));
            let cliff_coord = if block.cliff_axis_x { dx } else { dz };
            let cliff_limit = if block.cliff_axis_x { block.half_x } else { block.half_z };
            let cliff_cross = if block.cliff_axis_x { dz } else { dx };
            let cliff_cut = block.special == Special::Precipice
                && block.cliff_side != 0
                && !at_wall(block, x, z)
                && !(block.bridge_axis_x == block.cliff_axis_x
                    && block.bridge_direction == block.cliff_side
                    && cliff_cross == 0)
                && cliff_coord == block.cliff_side * cliff_limit
                && (cliff_cross.abs() <= 1
                    || hash3i(x, block.floor.floor() as i32, z, seed.wrapping_add(7237)) > 0.42);
            let cut = ruin_cut || cliff_cut;
            if !cut {
                plan.decks.push(Deck {
                    y: block.floor - base,
                    bridge: false,
                    bridge_axis_x: true,
                    broken_edge: 0.0,
                    style: None,
                    span_index: None,
                    span_length: None,
                    span_direction: None,
                    special: block.special,
                    entrance_hall: false,
                    block_center: dx == 0 && dz == 0,
                    cliff_axis_x: block.cliff_axis_x,
                    cliff_side: block.cliff_side,
                });
            }
            let shelf_y = block.floor - base;
            if at_wall(block, x, z) {
                plan.shelves.push(ShelfSpec {
                    y: shelf_y,
                    height: block.height,
                    structural: true,
                    solid: block.kind == BlockKind::Ruin,
                    special: block.special,
                });
            }
            let face = if block.wall_axis_x { dx } else { dz };
            let side = if block.wall_axis_x { dz } else { dx };
            let limit = if block.wall_axis_x { block.half_x } else { block.half_z };
            let door = face == block.wall_side * limit && side == 0;
            if door && block.kind == BlockKind::Archive {
                plan.shelves.push(ShelfSpec {
                    y: shelf_y + 3.7,
                    height: (block.height - 3.7).max(0.6),
                    structural: true,
                    solid: true,
                    special: block.special,
                });
                plan.rooms.push(Room {
                    y: shelf_y,
                    door: true,
                    axis_x: block.wall_axis_x,
                    table: false,
                    special: block.special,
                    center: false,
                    block_height: block.height,
                });
            }
            if block.kind == BlockKind::Archive && !edge_x && !edge_z {
                plan.rooms.push(Room {
                    y: shelf_y,
                    door: false,
                    axis_x: block.wall_axis_x,
                    table: dx == 1 && dz == 1,
                    special: block.special,
                    center: dx == 0 && dz == 0,
                    block_height: block.height,
                });
            }
            let roof_breach = block.special == Special::AnomalyRoom && dx == 0 && dz == 0;
            if block.roof && !roof_breach && (block.kind == BlockKind::Archive || edge_x || edge_z) {
                plan.decks.push(Deck {
                    y: block.floor + block.height - base,
                    bridge: false,
                    bridge_axis_x: true,
                    broken_edge: 0.0,
                    style: None,
                    span_index: None,
                    span_length: None,
                    span_direction: None,
                    special: block.special,
                    entrance_hall: false,
                    block_center: false,
                    cliff_axis_x: false,
                    cliff_side: 0,
                });
            }
            // Independent stair flights inside halls.
            let axis_x = !block.wall_axis_x;
            let along = if axis_x { dx } else { dz };
            let across = if axis_x { dz } else { dx };
            let half = if axis_x { block.half_x } else { block.half_z };
            if block.stairs && block.roof && half >= 3 && across == 0 && (-half..(-half + 6)).contains(&along) {
                plan.flights.push(Flight {
                    y: shelf_y,
                    along: along + half,
                    axis_x,
                    direction: 1,
                    broken: block.damage,
                    gap_start: if block.damage { 8 } else { 0 },
                    rise: block.height,
                });
            }
        }

        // Bridges extending out of the block.
        let along = if block.bridge_axis_x { dx } else { dz };
        let across = if block.bridge_axis_x { dz } else { dx };
        let half = if block.bridge_axis_x { block.half_x } else { block.half_z };
        let extension = along * block.bridge_direction - half;
        if !protected_entry
            && across == 0
            && extension > 0
            && extension <= block.bridge_length
            && !(block.broken && extension == block.gap)
        {
            let broken_edge = if block.broken {
                if extension == block.gap - 1 {
                    block.bridge_direction as f32
                } else if extension == block.gap + 1 {
                    -(block.bridge_direction as f32)
                } else {
                    0.0
                }
            } else {
                0.0
            };
            plan.decks.push(Deck {
                y: block.floor - base,
                bridge: true,
                bridge_axis_x: block.bridge_axis_x,
                broken_edge,
                style: Some(block.bridge_style),
                span_index: Some(extension),
                span_length: Some(block.bridge_length),
                span_direction: Some(block.bridge_direction),
                special: block.special,
                entrance_hall: false,
                block_center: false,
                cliff_axis_x: false,
                cliff_side: 0,
            });
        }
    }

    // Deduplicate decks by height/bridge flag.
    plan.decks.dedup_by(|a, b| (a.y - b.y).abs() < 0.001 && a.bridge == b.bridge);
    plan
}

// ---------------------------------------------------------------------------
// Chunk builder
// ---------------------------------------------------------------------------

struct Builder {
    chunk: Chunk,
    seed: u32,
    tier: i32,
    gx: i32,
    gz: i32,
    wx: f32,
    wz: f32,
    base: f32,
}

impl Builder {
    fn rand(&self, salt: u32) -> f32 {
        hash3i(self.gx, self.tier, self.gz, self.seed.wrapping_add(salt))
    }

    fn add_box(&mut self, min: Vec3, max: Vec3, kind: SurfaceKind, tint: f32) {
        self.chunk.boxes.push(BoxInstance::new(min, max, kind, tint));
    }

    fn add_collider(&mut self, min: Vec3, max: Vec3, surface: Surface, railing: bool, prop: bool) {
        let mut collider = Collider::new(Aabb::new(min, max), surface);
        collider.railing = railing;
        collider.springboard_prop = prop;
        self.chunk.colliders.push(collider);
        self.chunk.min_y = self.chunk.min_y.min(min.y);
        self.chunk.max_y = self.chunk.max_y.max(max.y);
    }

    /// A floor slab. `top` is the walkable height.
    fn add_slab(&mut self, x: f32, z: f32, sx: f32, sz: f32, top: f32, thickness: f32, stone: bool) {
        let kind = if stone { SurfaceKind::Concrete } else { SurfaceKind::Wood };
        let surface = if stone { Surface::Concrete } else { Surface::Wood };
        self.add_box(
            Vec3::new(x - sx * 0.5, top - thickness, z - sz * 0.5),
            Vec3::new(x + sx * 0.5, top, z + sz * 0.5),
            kind,
            1.0,
        );
        self.add_collider(
            Vec3::new(x - sx * 0.5, top - thickness, z - sz * 0.5),
            Vec3::new(x + sx * 0.5, top, z + sz * 0.5),
            surface,
            false,
            false,
        );
    }

    fn add_rail(&mut self, x: f32, y: f32, z: f32, sx: f32, sy: f32, sz: f32) {
        self.add_box(
            Vec3::new(x - sx * 0.5, y - sy * 0.5, z - sz * 0.5),
            Vec3::new(x + sx * 0.5, y + sy * 0.5, z + sz * 0.5),
            SurfaceKind::Trim,
            1.0,
        );
        self.add_collider(
            Vec3::new(x - sx * 0.5, y - sy * 0.5, z - sz * 0.5),
            Vec3::new(x + sx * 0.5, y + sy * 0.5, z + sz * 0.5),
            Surface::Wood,
            true,
            false,
        );
    }

    /// A tall bookshelf: solid body + cornice + rows of book spines.
    fn add_shelf(&mut self, origin: Vec3, height: f32, along_x: bool, solid: bool) {
        let (sx, sz) = if along_x { (1.10, 1.06) } else { (1.06, 1.10) };
        let center = origin + Vec3::Y * height * 0.5;
        let min = Vec3::new(center.x - sx * 0.5, origin.y, center.z - sz * 0.5);
        let max = Vec3::new(center.x + sx * 0.5, origin.y + height, center.z + sz * 0.5);
        let tint = 0.82 + self.rand(31) * 0.36;
        self.add_box(min, max, SurfaceKind::Wood, tint);
        // Recessed back panel gives the shelf silhouette a readable edge.
        self.add_box(
            Vec3::new(min.x, origin.y + 0.1, min.z),
            Vec3::new(max.x, max.y - 0.12, min.z + 0.06),
            SurfaceKind::Trim,
            0.7,
        );
        self.add_collider(min, max, Surface::Wood, false, false);

        // Cornice: a thin lip that reads as a mantle target.
        let trim = 0.12;
        self.add_box(
            Vec3::new(min.x - trim, max.y, min.z - trim),
            Vec3::new(max.x + trim, max.y + trim, max.z + trim),
            SurfaceKind::Trim,
            0.85,
        );

        // Boards and book spines.
        let levels = (height / 0.48).floor() as i32;
        for level in 0..levels {
            let y = origin.y + 0.18 + level as f32 * 0.48;
            self.add_box(
                Vec3::new(min.x + 0.02, y, min.z + 0.03),
                Vec3::new(max.x - 0.02, y + 0.055, max.z - 0.03),
                SurfaceKind::Trim,
                0.8,
            );
            let count = 7 + (hash3i(self.gx + level, self.tier, self.gz, self.seed.wrapping_add(40)) * 4.0) as i32;
            for side in [-1.0f32, 1.0] {
                for book in 0..count {
                    let t = (book as f32 + 0.5) / count as f32;
                    let spine_height = 0.25 + hash3i(self.gx + book, self.tier, self.gz, self.seed.wrapping_add(60)) * 0.15;
                    if along_x {
                        let bx = min.x + 0.06 + t * (sx - 0.12);
                        let bz = center.z + side * 0.50;
                        self.chunk.books.push(BookInstance {
                            position: Vec3::new(bx, y + 0.055, bz),
                            rot_y: if side > 0.0 { 0.0 } else { std::f32::consts::PI },
                            scale: spine_height * 3.0,
                            color_idx: (hash3i(self.gx + book, level, self.gz + side as i32, self.seed.wrapping_add(70)) * 7.0) as u8,
                        });
                    } else {
                        let bz = min.z + 0.06 + t * (sz - 0.12);
                        let bx = center.x + side * 0.50;
                        self.chunk.books.push(BookInstance {
                            position: Vec3::new(bx, y + 0.055, bz),
                            rot_y: if side > 0.0 { std::f32::consts::FRAC_PI_2 } else { -std::f32::consts::FRAC_PI_2 },
                            scale: spine_height * 3.0,
                            color_idx: (hash3i(self.gx + book, level, self.gz + side as i32, self.seed.wrapping_add(70)) * 7.0) as u8,
                        });
                    }
                }
            }
        }
        let _ = solid;
    }

    /// Stacked book pile usable as a springboard (0.5-0.9 m tall).
    fn add_book_step(&mut self, x: f32, top: f32, z: f32, layers: i32, salt: u32) {
        let mut height = 0.0;
        for i in 0..layers {
            let jitter_x = (self.rand(salt + i as u32 * 13) - 0.5) * 0.045;
            let jitter_z = (self.rand(salt + i as u32 * 17 + 5) - 0.5) * 0.045;
            let y = top + 0.036 + i as f32 * 0.072;
            height = (i as f32 + 1.0) * 0.072 + 0.03;
            self.chunk.books.push(BookInstance {
                position: Vec3::new(x + jitter_x, y, z + jitter_z),
                rot_y: self.rand(salt + i as u32 * 29) * std::f32::consts::TAU,
                scale: 1.42 + (layers - i) as f32 * 0.035,
                color_idx: (self.rand(salt + i as u32 * 23) * 6.0) as u8,
            });
        }
        self.add_box(
            Vec3::new(x - 0.36, top, z - 0.36),
            Vec3::new(x + 0.36, top + height, z + 0.36),
            SurfaceKind::Books,
            1.0,
        );
        self.add_collider(
            Vec3::new(x - 0.36, top, z - 0.36),
            Vec3::new(x + 0.36, top + height, z + 0.36),
            Surface::Wood,
            false,
            true,
        );
    }

    fn add_reading_table(&mut self, x: f32, top: f32, z: f32, salt: u32) {
        let width = 1.45;
        let depth = 1.05;
        let table_top = top + 0.85;
        self.add_box(
            Vec3::new(x - width * 0.5, table_top - 0.12, z - depth * 0.5),
            Vec3::new(x + width * 0.5, table_top, z + depth * 0.5),
            SurfaceKind::Wood,
            1.05,
        );
        self.add_collider(
            Vec3::new(x - width * 0.5, table_top - 0.12, z - depth * 0.5),
            Vec3::new(x + width * 0.5, table_top, z + depth * 0.5),
            Surface::Wood,
            false,
            true,
        );
        for dx in [-1.0f32, 1.0] {
            for dz in [-1.0f32, 1.0] {
                let lx = x + dx * (width * 0.5 - 0.18);
                let lz = z + dz * (depth * 0.5 - 0.16);
                self.add_box(
                    Vec3::new(lx - 0.05, top, lz - 0.05),
                    Vec3::new(lx + 0.05, top + 0.72, lz + 0.05),
                    SurfaceKind::Trim,
                    0.9,
                );
            }
        }
        for i in 0..4 {
            self.chunk.books.push(BookInstance {
                position: Vec3::new(x - 0.28, table_top + 0.04 + i as f32 * 0.074, z),
                rot_y: self.rand(salt + 31 + i) * 0.5,
                scale: 0.92,
                color_idx: (self.rand(salt + 19 + i) * 6.0) as u8,
            });
        }
        self.chunk.lamps.push(LampInstance {
            position: Vec3::new(x + 0.38, table_top, z),
            intensity: 5.0,
            phase: self.rand(salt + 83) * 20.0,
            cold: false,
        });
        // Brass lamp shade so the light has a physical fixture.
        self.add_box(
            Vec3::new(x + 0.26, table_top, z - 0.12),
            Vec3::new(x + 0.50, table_top + 0.22, z + 0.12),
            SurfaceKind::Metal,
            1.0,
        );
        self.chunk.boxes.push(
            BoxInstance::new(
                Vec3::new(x + 0.30, table_top + 0.14, z - 0.08),
                Vec3::new(x + 0.46, table_top + 0.20, z + 0.08),
                SurfaceKind::Lamp,
                1.0,
            )
            .glowing(),
        );
    }

    /// Curved arch made of segment colliders (door frames, masonry spans).
    fn add_arch(&mut self, x: f32, z: f32, top: f32, axis_x: bool, width: f32, height: f32, stone: bool) {
        let thickness = 0.15;
        let segments = 6;
        for i in 0..segments {
            let a = std::f32::consts::PI - (i as f32 * std::f32::consts::PI) / segments as f32;
            let b = std::f32::consts::PI - ((i + 1) as f32 * std::f32::consts::PI) / segments as f32;
            let p1 = width * a.cos();
            let p2 = width * b.cos();
            let y1 = height + 0.88 * a.sin();
            let y2 = height + 0.88 * b.sin();
            let du = p2 - p1;
            let dy = y2 - y1;
            let length = (du * du + dy * dy).sqrt();
            let angle = dy.atan2(du);
            let px = x + if axis_x { (p1 + p2) * 0.5 } else { 0.0 };
            let pz = z + if axis_x { 0.0 } else { (p1 + p2) * 0.5 };
            let py = top + (y1 + y2) * 0.5;
            let span = angle.cos().abs() * length + angle.sin().abs() * thickness;
            let high = angle.sin().abs() * length + angle.cos().abs() * thickness;
            let (sx, sz) = if axis_x {
                (span, thickness)
            } else {
                (thickness, span)
            };
            let kind = if stone { SurfaceKind::Concrete } else { SurfaceKind::Trim };
            self.add_box(
                Vec3::new(px - sx * 0.5, py - high * 0.5, pz - sz * 0.5),
                Vec3::new(px + sx * 0.5, py + high * 0.5, pz + sz * 0.5),
                kind,
                0.9,
            );
            self.add_collider(
                Vec3::new(px - sx * 0.5, py - high * 0.5, pz - sz * 0.5),
                Vec3::new(px + sx * 0.5, py + high * 0.5, pz + sz * 0.5),
                if stone { Surface::Concrete } else { Surface::Wood },
                false,
                false,
            );
        }
    }
}

/// Generate one library chunk. Pure function of `(seed, coord)`.
pub fn generate_chunk(seed: u32, coord: ChunkKey) -> Chunk {
    let mut chunk = Chunk {
        coord,
        min_y: f32::INFINITY,
        max_y: f32::NEG_INFINITY,
        ..Default::default()
    };
    let base = tier_base_y(coord.tier);
    let start_gx = coord.cx * CHUNK_CELLS;
    let start_gz = coord.cz * CHUNK_CELLS;

    let mut builder = Builder {
        chunk: std::mem::take(&mut chunk),
        seed,
        tier: coord.tier,
        gx: 0,
        gz: 0,
        wx: 0.0,
        wz: 0.0,
        base,
    };

    // Continuous ceiling with coffers and beams. The ceiling slab is also a
    // collider (as in the reference `addSlab`), so the renderer, the tier ceiling
    // query and the physics all agree on where the roof is.
    let chunk_min_x = coord.cx as f32 * CHUNK_SIZE;
    let chunk_min_z = coord.cz as f32 * CHUNK_SIZE;
    builder.add_box(
        Vec3::new(chunk_min_x, base + CEILING_Y, chunk_min_z),
        Vec3::new(chunk_min_x + CHUNK_SIZE, base + CEILING_Y + 0.45, chunk_min_z + CHUNK_SIZE),
        SurfaceKind::Wood,
        0.62,
    );
    builder.add_collider(
        Vec3::new(chunk_min_x, base + CEILING_Y, chunk_min_z),
        Vec3::new(chunk_min_x + CHUNK_SIZE, base + CEILING_Y + 0.45, chunk_min_z + CHUNK_SIZE),
        Surface::Wood,
        false,
        false,
    );
    for lz in 0..CHUNK_CELLS {
        for lx in 0..CHUNK_CELLS {
            let x = chunk_min_x + (lx as f32 + 0.5) * CELL_PITCH;
            let z = chunk_min_z + (lz as f32 + 0.5) * CELL_PITCH;
            // Cross beams, matching the reference coffered ceiling.
            builder.add_box(
                Vec3::new(x - CELL_PITCH * 0.5, base + CEILING_Y - 0.26, z - 0.11),
                Vec3::new(x + CELL_PITCH * 0.5, base + CEILING_Y, z + 0.11),
                SurfaceKind::Trim,
                0.72,
            );
            builder.add_box(
                Vec3::new(x - 0.11, base + CEILING_Y - 0.26, z - CELL_PITCH * 0.5),
                Vec3::new(x + 0.11, base + CEILING_Y, z + CELL_PITCH * 0.5),
                SurfaceKind::Trim,
                0.72,
            );
        }
    }

    for lz in 0..CHUNK_CELLS {
        for lx in 0..CHUNK_CELLS {
            let gx = start_gx + lx;
            let gz = start_gz + lz;
            builder.gx = gx;
            builder.gz = gz;
            builder.wx = gx as f32 * CELL_PITCH;
            builder.wz = gz as f32 * CELL_PITCH;
            append_cell(&mut builder, gx, gz);
        }
    }

    let mut out = builder.chunk;
    out.coord = coord;
    if !out.min_y.is_finite() {
        out.min_y = base;
    }
    if !out.max_y.is_finite() {
        out.max_y = base + CEILING_Y;
    }
    out
}

fn append_cell(builder: &mut Builder, gx: i32, gz: i32) {
    let seed = builder.seed;
    let tier = builder.tier;
    let base = builder.base;
    let wx = builder.wx;
    let wz = builder.wz;
    let plan = architecture_cell(gx, gz, tier, seed);
    let key = format!("{tier}:{gx}:{gz}");

    // --- decks -------------------------------------------------------------
    for deck in &plan.decks {
        let top = base + deck.y;
        let salt = (deck.y * 4.0).round() as u32;
        let free = !plan
            .shelves
            .iter()
            .any(|s| s.y <= deck.y + 0.01 && s.y + s.height > deck.y + 0.01);
        let has_flight = plan
            .flights
            .iter()
            .any(|f| (f.y - deck.y).abs() < 0.001 || (f.y + f.rise - deck.y).abs() < 0.001);
        let has_room = plan.rooms.iter().any(|r| (r.y - deck.y).abs() < 0.001);
        let has_door = plan
            .rooms
            .iter()
            .any(|r| r.door && (r.y - deck.y).abs() < 0.001);
        let can_rail = !deck.bridge && !plan.spawn && !has_flight && free;

        let mut exposed: Vec<(i32, i32, bool, bool)> = Vec::new();
        let mut adjacent_wall: Option<(i32, i32)> = None;
        let mut has_adjacent_bridge = false;
        let mut has_adjacent_flight = false;
        if !deck.bridge {
            for (dx, dz) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
                let neighbour = architecture_cell(gx + dx, gz + dz, tier, seed);
                if neighbour
                    .decks
                    .iter()
                    .any(|q| q.bridge && (q.y - deck.y).abs() < 0.001)
                {
                    has_adjacent_bridge = true;
                }
                let neighbouring_flight = neighbour.flights.iter().any(|f| {
                    (f.y - deck.y).abs() < 0.001 || (f.y + f.rise - deck.y).abs() < 0.001
                });
                if neighbouring_flight {
                    has_adjacent_flight = true;
                }
                if neighbour
                    .shelves
                    .iter()
                    .any(|s| s.y <= deck.y + 0.5 && s.y + s.height > deck.y + 1.8)
                {
                    adjacent_wall = Some((dx, dz));
                }
                if neighbour.decks.iter().any(|q| (q.y - deck.y).abs() < 0.001) || neighbouring_flight {
                    continue;
                }
                let is_cliff_face = deck.special == Special::Precipice
                    && deck.cliff_side != 0
                    && ((deck.cliff_axis_x && dx == deck.cliff_side)
                        || (!deck.cliff_axis_x && dz == deck.cliff_side));
                let mut wants_rail = false;
                if can_rail && !is_cliff_face && !has_door {
                    let run_idx = ((if dx != 0 { gz } else { gx }) as f32 / 4.0).floor() as i32;
                    let line_roll = if dx != 0 {
                        hash3i(gx * 5 + dx, tier * 127 + salt as i32, run_idx, seed.wrapping_add(5211))
                    } else {
                        hash3i(run_idx, tier * 127 + salt as i32, gz * 5 + dz, seed.wrapping_add(5211))
                    };
                    wants_rail = line_roll > 0.38;
                }
                exposed.push((dx, dz, wants_rail, is_cliff_face));
            }
        }

        let mut sx = CELL_PITCH;
        let mut sz = CELL_PITCH;
        let mut x = wx;
        let mut z = wz;
        if deck.bridge {
            let span = CELL_PITCH - if deck.broken_edge != 0.0 { 0.4 } else { 0.0 };
            if deck.bridge_axis_x {
                sx = span;
                sz = 1.76;
                x -= deck.broken_edge * 0.2;
            } else {
                sz = span;
                sx = 1.76;
                z -= deck.broken_edge * 0.2;
            }
        } else if !plan.spawn && !has_room && free && !has_flight {
            // Chipped floor edges: the reference's "missing slab" look.
            for (dx, dz, wants_rail, is_cliff_face) in &exposed {
                if *wants_rail {
                    continue;
                }
                let roll = hash3i(gx * 7 + dx, tier * 127 + salt as i32, gz * 7 + dz, seed.wrapping_add(5369));
                let chip = if *is_cliff_face {
                    if roll > 0.2 {
                        0.16 + (roll * 4.0).floor() * 0.12
                    } else {
                        0.0
                    }
                } else if roll > 0.45 {
                    0.12 + (roll * 3.0).floor() * 0.11
                } else {
                    0.0
                };
                if *dx != 0 {
                    sx -= chip;
                    x -= (*dx as f32 * chip) / 2.0;
                } else {
                    sz -= chip;
                    z -= (*dz as f32 * chip) / 2.0;
                }
            }
        }

        if !deck.bridge {
            builder.add_slab(x, z, sx, sz, top, 0.42, false);
        } else {
            match deck.style.unwrap_or(BridgeStyle::Plank) {
                BridgeStyle::Masonry => builder.add_slab(x, z, sx, sz, top, 0.32, true),
                _ => {
                    // Five individual planks, each a collider (the gaps are real).
                    for n in 0..5 {
                        let offset = (n as f32 - 2.0) * if deck.bridge_axis_x { sx } else { sz } / 5.0;
                        let px = x + if deck.bridge_axis_x { offset } else { 0.0 };
                        let pz = z + if deck.bridge_axis_x { 0.0 } else { offset };
                        let psx = if deck.bridge_axis_x { sx / 5.0 - 0.025 } else { sx };
                        let psz = if deck.bridge_axis_x { sz } else { sz / 5.0 - 0.025 };
                        builder.add_box(
                            Vec3::new(px - psx * 0.5, top - 0.09, pz - psz * 0.5),
                            Vec3::new(px + psx * 0.5, top, pz + psz * 0.5),
                            SurfaceKind::Wood,
                            1.0 - (n as f32) * 0.03,
                        );
                        builder.add_collider(
                            Vec3::new(px - psx * 0.5, top - 0.09, pz - psz * 0.5),
                            Vec3::new(px + psx * 0.5, top, pz + psz * 0.5),
                            Surface::Wood,
                            false,
                            false,
                        );
                    }
                }
            }
            // Bridge rails (rope or plank), ported from the reference.
            match deck.style.unwrap_or(BridgeStyle::Plank) {
                BridgeStyle::Rope => {
                    for side in [-1.0f32, 1.0] {
                        let rx = x + if deck.bridge_axis_x { 0.0 } else { side * 0.8 };
                        let rz = z + if deck.bridge_axis_x { side * 0.8 } else { 0.0 };
                        builder.add_rail(
                            rx,
                            top + 0.94,
                            rz,
                            if deck.bridge_axis_x { sx } else { 0.06 },
                            0.06,
                            if deck.bridge_axis_x { 0.06 } else { sz },
                        );
                        builder.add_rail(
                            rx,
                            top + 0.48,
                            rz,
                            if deck.bridge_axis_x { sx } else { 0.045 },
                            0.045,
                            if deck.bridge_axis_x { 0.045 } else { sz },
                        );
                    }
                }
                _ => {
                    for side in [-1.0f32, 1.0] {
                        let rx = x + if deck.bridge_axis_x { 0.0 } else { side * 0.86 };
                        let rz = z + if deck.bridge_axis_x { side * 0.86 } else { 0.0 };
                        builder.add_rail(
                            rx,
                            top + 0.94,
                            rz,
                            if deck.bridge_axis_x { sx } else { 0.06 },
                            0.06,
                            if deck.bridge_axis_x { 0.06 } else { sz },
                        );
                    }
                }
            }
        }

        // Railings along exposed edges, plus cliff juts and support beams.
        let mut has_cliff_edge = false;
        for (dx, dz, wants_rail, is_cliff_face) in &exposed {
            if *wants_rail {
                let full = if *dx != 0 { sz } else { sx };
                let ex = x + *dx as f32 * (sx * 0.5 - 0.045);
                let ez = z + *dz as f32 * (sz * 0.5 - 0.045);
                builder.add_rail(
                    ex,
                    top + 0.94,
                    ez,
                    if *dx != 0 { 0.06 } else { full },
                    0.06,
                    if *dz != 0 { 0.06 } else { full },
                );
                builder.add_rail(
                    ex,
                    top + 0.48,
                    ez,
                    if *dx != 0 { 0.045 } else { full },
                    0.045,
                    if *dz != 0 { 0.045 } else { full },
                );
                for side in [-1.0f32, 1.0] {
                    builder.add_rail(
                        ex + if *dz != 0 { side * (full * 0.5 - 0.045) } else { 0.0 },
                        top + 0.47,
                        ez + if *dx != 0 { side * (full * 0.5 - 0.045) } else { 0.0 },
                        0.08,
                        0.94,
                        0.08,
                    );
                }
            } else if *is_cliff_face {
                has_cliff_edge = true;
                let beam_roll = hash3i(gx * 11 + dx, tier * 73 + salt as i32, gz * 11 + dz, seed.wrapping_add(7411));
                let jut = 0.55 + beam_roll * 0.55;
                let bx = x + *dx as f32 * (sx * 0.5 + jut * 0.35);
                let bz = z + *dz as f32 * (sz * 0.5 + jut * 0.35);
                builder.add_box(
                    Vec3::new(
                        bx - if *dx != 0 { jut * 0.5 } else { 0.06 },
                        top - 0.27 - beam_roll * 0.1,
                        bz - if *dz != 0 { jut * 0.5 } else { 0.06 },
                    ),
                    Vec3::new(
                        bx + if *dx != 0 { jut * 0.5 } else { 0.06 },
                        top - 0.17 - beam_roll * 0.1,
                        bz + if *dz != 0 { jut * 0.5 } else { 0.06 },
                    ),
                    SurfaceKind::Trim,
                    0.8,
                );
            }
        }

        // Entrance balcony book step (the first shortcut in the reference).
        if plan.spawn
            && !deck.bridge
            && tier == 0
            && gx == -2
            && gz == -2
            && deck.y.abs() < 0.001
        {
            builder.add_book_step(wx, top, wz, 7, 5699);
        }

        // Floor props.
        let mut placed_prop = false;
        let safe_for_prop = !deck.bridge
            && free
            && !plan.spawn
            && !has_flight
            && !has_adjacent_flight
            && !has_door;
        if safe_for_prop {
            let is_ancient = deck.special == Special::AncientVault;
            let near_wall = adjacent_wall.is_some()
                && builder.rand(5717 + salt) > if is_ancient { 0.68 } else { 0.85 };
            let near_leap = (has_cliff_edge || has_adjacent_bridge) && builder.rand(5723 + salt) > 0.64;
            let entrance_demo = deck.entrance_hall
                && (has_adjacent_bridge
                    || (adjacent_wall.is_some() && builder.rand(5701 + salt) > 0.72));
            if entrance_demo || near_wall || near_leap {
                let (off_x, off_z) = match adjacent_wall {
                    Some((dx, dz)) => (dx as f32 * 0.38, dz as f32 * 0.38),
                    None => (
                        (builder.rand(5731 + salt) - 0.5) * 0.45,
                        (builder.rand(5737 + salt) - 0.5) * 0.45,
                    ),
                };
                let layers = 6 + (builder.rand(5741 + salt) * 3.0) as i32;
                builder.add_book_step(wx + off_x, top, wz + off_z, layers, 5743 + salt);
                placed_prop = true;
            }
        }
        if safe_for_prop && !placed_prop && !has_room && deck.special != Special::AnomalyRoom {
            if builder.rand(5783 + salt) > 0.978 {
                builder.add_reading_table(wx, top, wz, 5791 + salt);
                placed_prop = true;
            }
        }

        // Floor lamps and plaques.
        if !deck.bridge && free && !plan.spawn && !placed_prop {
            let threshold = if has_cliff_edge {
                0.80
            } else if deck.special == Special::AncientVault {
                0.89
            } else {
                0.955
            };
            if builder.rand(5231 + salt) > threshold {
                builder.chunk.lamps.push(LampInstance {
                    position: Vec3::new(wx, top, wz),
                    intensity: if has_cliff_edge { 5.0 } else { 4.6 },
                    phase: builder.rand(5239 + salt) * 20.0,
                    cold: false,
                });
                // Hanging fixture: a thin rod to the ceiling and a glowing bulb.
                builder.add_box(
                    Vec3::new(wx - 0.035, top + 0.16, wz - 0.035),
                    Vec3::new(wx + 0.035, base + CEILING_Y, wz + 0.035),
                    SurfaceKind::Trim,
                    0.55,
                );
                builder.chunk.boxes.push(
                    BoxInstance::new(
                        Vec3::new(wx - 0.16, top + 0.10, wz - 0.16),
                        Vec3::new(wx + 0.16, top + 0.34, wz + 0.16),
                        SurfaceKind::Lamp,
                        1.0,
                    )
                    .glowing(),
                );
            }
        }

        // Scattered paper and loose book stacks.
        if !deck.bridge && free && !plan.spawn && !placed_prop && builder.rand(5521 + salt) > 0.958 {
            let count = 4 + (builder.rand(5527 + salt) * 5.0) as i32;
            for i in 0..count {
                let angle = builder.rand(5531 + i as u32 + salt) * std::f32::consts::TAU;
                let radius = 0.18 + builder.rand(5563 + i as u32 + salt) * 0.68;
                builder.chunk.books.push(BookInstance {
                    position: Vec3::new(
                        wx + angle.cos() * radius,
                        top + 0.04 + (i % 3) as f32 * 0.074,
                        wz + angle.sin() * radius,
                    ),
                    rot_y: builder.rand(5591 + i as u32) * std::f32::consts::PI,
                    scale: 0.85 + builder.rand(5617 + i as u32) * 0.52,
                    color_idx: (builder.rand(5639 + i as u32) * 6.0) as u8,
                });
            }
            for i in 0..2 {
                let px = wx + (builder.rand(5651 + i) - 0.5) * 1.6;
                let pz = wz + (builder.rand(5669 + i) - 0.5) * 1.6;
                builder.chunk.boxes.push(BoxInstance::new(
                    Vec3::new(px - 0.11, top + 0.004, pz - 0.08),
                    Vec3::new(px + 0.11, top + 0.012, pz + 0.08),
                    SurfaceKind::Paper,
                    0.9,
                ));
            }
        }

        // Plaques (lore).
        if !deck.bridge && free && !plan.spawn && !placed_prop && builder.rand(5261 + salt) > 0.995 {
            let lore_idx = (builder.rand(5267 + salt) * 12.0) as usize % 12;
            builder.chunk.plaques.push(PlaqueInstance {
                id: format!("{seed}:{key}:{salt}"),
                position: Vec3::new(wx, top + 0.02, wz),
                rot_y: builder.rand(5273 + salt) * std::f32::consts::TAU,
                code_text: format!("ARC-{:03}", lore_idx + 1),
                sub_text: PLAQUE_LORE[lore_idx % PLAQUE_LORE.len()].to_string(),
                variant: 0,
            });
        }
    }

    // --- shelves -----------------------------------------------------------
    for shelf in &plan.shelves {
        let origin = Vec3::new(wx, base + shelf.y, wz);
        let along_x = (wx as i32 + wz as i32) % 2 == 0;
        builder.add_shelf(origin, shelf.height, along_x, shelf.solid);
    }

    // --- stair flights -----------------------------------------------------
    for flight in &plan.flights {
        let steps = 10;
        for step in 0..steps {
            if flight.broken && step >= flight.gap_start && step < flight.gap_start + 2 {
                continue;
            }
            let t = step as f32 / steps as f32;
            let rise = t * flight.rise;
            let offset = (flight.along as f32 - 3.0 + step as f32 * 0.9) * CELL_PITCH;
            let sx = if flight.axis_x { 0.90 } else { 1.30 };
            let sz = if flight.axis_x { 1.30 } else { 0.90 };
            let px = wx + if flight.axis_x { offset } else { 0.0 };
            let pz = wz + if flight.axis_x { 0.0 } else { offset };
            let top = base + flight.y + rise;
            builder.add_box(
                Vec3::new(px - sx * 0.5, top - 0.22, pz - sz * 0.5),
                Vec3::new(px + sx * 0.5, top, pz + sz * 0.5),
                SurfaceKind::Wood,
                0.95,
            );
            builder.add_collider(
                Vec3::new(px - sx * 0.5, top - 0.22, pz - sz * 0.5),
                Vec3::new(px + sx * 0.5, top, pz + sz * 0.5),
                Surface::Wood,
                false,
                false,
            );
        }
    }

    // --- rooms: door arches, tables, vault props ---------------------------
    for room in &plan.rooms {
        if !plan.decks.iter().any(|d| (d.y - room.y).abs() < 0.001) {
            continue;
        }
        let top = base + room.y;
        if room.door {
            builder.add_arch(wx, wz, top, room.axis_x, 0.98, 2.65, false);
        }
        if room.table && !plan.shelves.iter().any(|s| s.y <= room.y + 0.01 && s.y + s.height > room.y + 0.01) {
            builder.add_reading_table(wx, top, wz, 5420);
        }
        if room.special == Special::AncientVault && room.center {
            for i in 0..7 {
                let a = (i as f32 / 7.0) * std::f32::consts::TAU + builder.rand(5861 + i) * 0.4;
                let r = 0.55 + (i % 2) as f32 * 0.28;
                builder.chunk.books.push(BookInstance {
                    position: Vec3::new(wx + a.cos() * r, top + 0.04 + (i % 3) as f32 * 0.074, wz + a.sin() * r),
                    rot_y: a + 0.4,
                    scale: 1.15,
                    color_idx: if i % 2 == 0 { 8 } else { 9 },
                });
            }
            builder.chunk.lamps.push(LampInstance {
                position: Vec3::new(wx, top, wz),
                intensity: 5.8,
                phase: builder.rand(5879) * 12.0,
                cold: false,
            });
        }
    }

    // --- entrance balcony --------------------------------------------------
    if gx == -2 && gz == -2 && tier == 0 {
        // Raised stone balcony plus the four broad steps toward the stacks
        // (matches the reference entrance, `addBookStep`-adjacent geometry).
        let min = Vec3::new(wx - CELL_PITCH * 1.6, -0.4, wz - CELL_PITCH * 1.6);
        let max = Vec3::new(wx + CELL_PITCH * 1.6, 0.0, wz + CELL_PITCH * 1.6);
        builder.add_box(min, max, SurfaceKind::Concrete, 0.9);
        builder.add_collider(min, max, Surface::Concrete, false, false);
    }
}

/// Archive plaque lore (short excerpts, ported as flavour text).
const PLAQUE_LORE: [&str; 12] = [
    "Каталог не заканчивается. Он лишь меняет направление.",
    "Полки помнят шаги тех, кто не вернулся.",
    "Тише. Между стеллажами кто-то перелистывает страницы.",
    "Вход всегда там, где ты его оставил.",
    "Не читай вслух названия на корешках.",
    "Здесь хранят книги, которых ещё не написали.",
    "Каждый ярус — это ещё один сон.",
    "Свет лампы не доходит до конца прохода.",
    "Библиотекарь не отвечает на вопросы.",
    "Если услышишь шаги — не оборачивайся.",
    "Пыль оседает только на забытых страницах.",
    "Обрыв ведёт туда, где каталог начинается заново.",
];

// ---------------------------------------------------------------------------
// Streaming world
// ---------------------------------------------------------------------------

/// Loaded chunk registry. Chunks are generated on worker threads and inserted
/// here; queries take a read lock so the simulation never blocks on generation.
pub struct World {
    pub seed: u32,
    pub render_distance: i32,
    chunks: RwLock<HashMap<ChunkKey, Arc<Chunk>>>,
    /// Chunks currently being generated (avoid duplicate work).
    pending: Mutex<std::collections::HashSet<ChunkKey>>,
    pub fog_density: f32,
}

impl World {
    pub fn new(seed: u32, render_distance: i32) -> Self {
        Self {
            seed,
            render_distance: render_distance.clamp(1, 8),
            chunks: RwLock::new(HashMap::new()),
            pending: Mutex::new(std::collections::HashSet::new()),
            fog_density: 0.0175,
        }
    }

    pub fn insert(&self, chunk: Arc<Chunk>) {
        let key = chunk.coord;
        if let Ok(mut chunks) = self.chunks.write() {
            chunks.insert(key, chunk);
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&key);
        }
    }

    pub fn loaded_count(&self) -> usize {
        self.chunks.read().map(|c| c.len()).unwrap_or(0)
    }

    pub fn loaded_keys(&self) -> Vec<ChunkKey> {
        self.chunks
            .read()
            .map(|c| c.keys().copied().collect())
            .unwrap_or_default()
    }

    pub fn chunk(&self, key: ChunkKey) -> Option<Arc<Chunk>> {
        self.chunks.read().ok()?.get(&key).cloned()
    }

    pub fn mark_pending(&self, key: ChunkKey) -> bool {
        self.pending
            .lock()
            .map(|mut pending| pending.insert(key))
            .unwrap_or(false)
    }

    pub fn clear_pending(&self, key: ChunkKey) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&key);
        }
    }

    pub fn pending_count(&self) -> usize {
        self.pending.lock().map(|p| p.len()).unwrap_or(0)
    }

    pub fn chunk_of_position(&self, position: Vec3) -> (i32, i32) {
        chunk_of(position)
    }

    pub fn tier_of_position(&self, position: Vec3) -> i32 {
        tier_of(position)
    }

    /// Drop chunks beyond `render_distance + 1`.
    pub fn evict_far(&self, center: Vec3) {
        let (ccx, ccz) = chunk_of(center);
        let tier = tier_of(center);
        let limit = (self.render_distance + 1) * (self.render_distance + 1);
        let mut evicted = Vec::new();
        if let Ok(mut chunks) = self.chunks.write() {
            chunks.retain(|key, _| {
                let dx = key.cx - ccx;
                let dz = key.cz - ccz;
                let keep = dx * dx + dz * dz <= limit && (key.tier - tier).abs() <= 1;
                if !keep {
                    evicted.push(*key);
                }
                keep
            });
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.retain(|key| {
                let dx = key.cx - ccx;
                let dz = key.cz - ccz;
                dx * dx + dz * dz <= limit && (key.tier - tier).abs() <= 1
            });
        }
    }

    /// Chunk keys that should exist around a position, ordered by distance.
    pub fn desired_chunks(&self, center: Vec3) -> Vec<ChunkKey> {
        let (ccx, ccz) = chunk_of(center);
        let tier = tier_of(center);
        let radius = self.render_distance;
        let mut keys = Vec::new();
        for dz in -radius..=radius {
            for dx in -radius..=radius {
                if dx * dx + dz * dz > (radius + 1) * (radius + 1) {
                    continue;
                }
                for dt in -1..=0 {
                    keys.push(ChunkKey::new(ccx + dx, ccz + dz, tier + dt));
                }
            }
        }
        keys.sort_by_key(|key| {
            let dx = key.cx - ccx;
            let dz = key.cz - ccz;
            dx * dx + dz * dz + (key.tier - tier).abs() * 4
        });
        keys
    }

    /// Column breach test: cells where the tier ceiling opens into the tier above.
    pub fn is_ceiling_breach(&self, x: f32, z: f32, tier: i32) -> bool {
        let gx = (x / CELL_PITCH).floor() as i32;
        let gz = (z / CELL_PITCH).floor() as i32;
        hash3i(gx, tier, gz, self.seed.wrapping_add(8123)) > 0.955
    }

    /// Nearest solid colliders around a point (across chunk borders).
    pub fn query_colliders(
        &self,
        x: f32,
        z: f32,
        radius: f32,
        min_y: f32,
        max_y: f32,
        out: &mut Vec<Collider>,
    ) {
        let Ok(chunks) = self.chunks.read() else {
            return;
        };
        // Chunks are 16.8 m; a 2.8 m query can touch at most 4.
        let min_cx = ((x - radius) / CHUNK_SIZE).floor() as i32;
        let max_cx = ((x + radius) / CHUNK_SIZE).floor() as i32;
        let min_cz = ((z - radius) / CHUNK_SIZE).floor() as i32;
        let max_cz = ((z + radius) / CHUNK_SIZE).floor() as i32;
        let min_tier = ((min_y - TIER_BOTTOM_OFFSET) / TIER_STRIDE).floor() as i32 - 1;
        let max_tier = ((max_y - TIER_BOTTOM_OFFSET) / TIER_STRIDE).floor() as i32 + 1;
        for tier in min_tier..=max_tier {
            for cz in min_cz..=max_cz {
                for cx in min_cx..=max_cx {
                    let Some(chunk) = chunks.get(&ChunkKey::new(cx, cz, tier)) else {
                        continue;
                    };
                    for collider in &chunk.colliders {
                        let b = &collider.bounds;
                        if b.max.y < min_y || b.min.y > max_y {
                            continue;
                        }
                        if !b.contains_xz(x, z, radius) {
                            continue;
                        }
                        out.push(*collider);
                    }
                }
            }
        }
    }
}

impl CollisionProvider for World {
    fn query_colliders(
        &self,
        x: f32,
        z: f32,
        radius: f32,
        min_y: f32,
        max_y: f32,
        out: &mut Vec<Collider>,
    ) {
        World::query_colliders(self, x, z, radius, min_y, max_y, out);
    }

    fn ceiling_limit(&self, x: f32, _y: f32, z: f32) -> f32 {
        let mut tier = tier_of(Vec3::new(x, _y, z));
        // Inside a breach shaft the tier opens upward.
        while self.is_ceiling_breach(x, z, tier) {
            tier += 1;
            if tier > 64 {
                break;
            }
        }
        tier_ceiling_y(tier)
    }

    fn gravity_multiplier(&self, _x: f32, _y: f32, _z: f32) -> f32 {
        1.0
    }
}

/// Convenience for tests: build a small set of chunks synchronously.
pub fn generate_region(seed: u32, radius: i32, tier: i32) -> Vec<Chunk> {
    let mut out = Vec::new();
    for cz in -radius..=radius {
        for cx in -radius..=radius {
            out.push(generate_chunk(seed, ChunkKey::new(cx, cz, tier)));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generation_is_deterministic() {
        let a = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        let b = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        assert_eq!(a.colliders.len(), b.colliders.len());
        assert_eq!(a.boxes.len(), b.boxes.len());
        assert_eq!(a.colliders, b.colliders);
    }

    #[test]
    fn different_seeds_change_the_library() {
        let a = generate_chunk(1337, ChunkKey::new(2, -1, 0));
        let b = generate_chunk(99, ChunkKey::new(2, -1, 0));
        assert_ne!(a.colliders, b.colliders);
    }

    #[test]
    fn spawn_chunk_has_floor_and_ceiling() {
        let chunk = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        assert!(!chunk.colliders.is_empty());
        assert!(chunk.max_y > CEILING_Y, "ceiling must be present");
        // The balcony at the spawn cell must be walkable.
        let balcony = chunk.colliders.iter().any(|c| {
            c.bounds.contains_xz(0.0, 2.35, 0.1) && (c.top_y() - 0.0).abs() < 0.01
        });
        assert!(balcony, "spawn balcony collider missing");
    }

    #[test]
    fn every_chunk_produces_shelves_and_books() {
        let chunk = generate_chunk(1337, ChunkKey::new(1, 1, 0));
        assert!(!chunk.books.is_empty());
        assert!(chunk.colliders.len() > 10);
    }

    #[test]
    fn world_streams_and_answers_collision_queries() {
        let world = World::new(1337, 2);
        for key in world.desired_chunks(Vec3::new(0.0, 0.0, 2.35)) {
            world.insert(Arc::new(generate_chunk(1337, key)));
        }
        assert!(world.loaded_count() > 0);
        let mut out = Vec::new();
        world.query_colliders(0.0, 2.35, 2.8, -1.5, 3.0, &mut out);
        assert!(!out.is_empty());
        assert!(world.ceiling_limit(0.0, 0.0, 2.35).is_finite());
    }

    #[test]
    fn chunk_queries_cross_boundaries() {
        let world = World::new(1337, 1);
        world.insert(Arc::new(generate_chunk(1337, ChunkKey::new(0, 0, 0))));
        world.insert(Arc::new(generate_chunk(1337, ChunkKey::new(1, 0, 0))));
        let mut out = Vec::new();
        // Query exactly on the boundary between the two chunks: the continuous
        // ceiling must be found, proving both chunks answer the query.
        world.query_colliders(CHUNK_SIZE, 0.0, 1.0, 16.0, 18.0, &mut out);
        assert!(!out.is_empty(), "boundary query must return the ceiling");
        out.clear();
        // And floors are found on either side of the boundary.
        world.query_colliders(CHUNK_SIZE - 0.2, 0.0, 1.0, -2.0, 2.0, &mut out);
        assert!(!out.is_empty());
        out.clear();
        world.query_colliders(CHUNK_SIZE + 0.2, 0.0, 1.0, -2.0, 2.0, &mut out);
        assert!(!out.is_empty());
    }
}
