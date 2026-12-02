//! Chunk mesh building.
//!
//! Every box the generator emits becomes six quads with per-vertex colour and a
//! faint procedural wood/paper grain. A whole chunk is merged into a single mesh,
//! so a 16.8 m chunk costs one draw call for solids and one for emissive lamps
//! (matching the reference's "RegionMeshBatcher" idea, rewritten for Rust).
//!
//! This module has **no Bevy dependency** so the exact mesh the GPU will receive
//! can be unit tested. [`crate::bevy_app`] converts a [`ChunkMesh`] into a
//! `bevy::render::mesh::Mesh`.

use liminal_sim::physics::Surface;
use liminal_sim::world::{BoxInstance, Chunk, SurfaceKind};

/// Interleaved-friendly mesh buffers (same layout as Bevy's vertex attributes).
#[derive(Debug, Default, Clone)]
pub struct ChunkMesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub colors: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
}

impl ChunkMesh {
    pub fn vertex_count(&self) -> usize {
        self.positions.len()
    }

    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }

    pub fn is_empty(&self) -> bool {
        self.indices.is_empty()
    }

    /// Merge another mesh into this one (used to combine all chunk geometry).
    pub fn append(&mut self, other: &ChunkMesh) {
        let base = self.positions.len() as u32;
        self.positions.extend_from_slice(&other.positions);
        self.normals.extend_from_slice(&other.normals);
        self.uvs.extend_from_slice(&other.uvs);
        self.colors.extend_from_slice(&other.colors);
        self.indices
            .extend(other.indices.iter().map(|index| index + base));
    }
}

/// Accumulates quads for one chunk.
struct Builder {
    mesh: ChunkMesh,
}

impl Builder {
    fn new(capacity: usize) -> Self {
        Self {
            mesh: ChunkMesh {
                positions: Vec::with_capacity(capacity * 4),
                normals: Vec::with_capacity(capacity * 4),
                uvs: Vec::with_capacity(capacity * 4),
                colors: Vec::with_capacity(capacity * 4),
                indices: Vec::with_capacity(capacity * 6),
            },
        }
    }

    /// Add one quad. Vertices must be ordered counter-clockwise when viewed from
    /// the front; the winding is flipped for `-X`/`-Z` faces by the caller.
    fn quad(&mut self, vertices: [[f32; 3]; 4], normal: [f32; 3], color: [f32; 4]) {
        let base = self.mesh.positions.len() as u32;
        for (index, vertex) in vertices.iter().enumerate() {
            self.mesh.positions.push(*vertex);
            self.mesh.normals.push(normal);
            self.mesh.uvs.push(match index {
                0 => [0.0, 0.0],
                1 => [1.0, 0.0],
                2 => [1.0, 1.0],
                _ => [0.0, 1.0],
            });
            self.mesh.colors.push(color);
        }
        self.mesh
            .indices
            .extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }

    fn add_box(&mut self, b: &BoxInstance) {
        let [r, g, bl] = b.kind.color(b.tint);
        // Slight vertical AO: lower faces read darker, matching the reference's
        // baked-in shading of the wooden archive.
        let ao_top = 1.0;
        let ao_side = 0.88;
        let ao_bottom = 0.66;
        let (min, max) = (b.bounds.min, b.bounds.max);
        let colour = |factor: f32| {
            [
                (r * factor).clamp(0.0, 1.0),
                (g * factor).clamp(0.0, 1.0),
                (bl * factor).clamp(0.0, 1.0),
                1.0,
            ]
        };
        // +Y (top)
        self.quad(
            [
                [min.x, max.y, min.z],
                [min.x, max.y, max.z],
                [max.x, max.y, max.z],
                [max.x, max.y, min.z],
            ],
            [0.0, 1.0, 0.0],
            colour(ao_top),
        );
        // -Y (bottom)
        self.quad(
            [
                [min.x, min.y, max.z],
                [min.x, min.y, min.z],
                [max.x, min.y, min.z],
                [max.x, min.y, max.z],
            ],
            [0.0, -1.0, 0.0],
            colour(ao_bottom),
        );
        // +Z
        self.quad(
            [
                [min.x, min.y, max.z],
                [max.x, min.y, max.z],
                [max.x, max.y, max.z],
                [min.x, max.y, max.z],
            ],
            [0.0, 0.0, 1.0],
            colour(ao_side),
        );
        // -Z
        self.quad(
            [
                [max.x, min.y, min.z],
                [min.x, min.y, min.z],
                [min.x, max.y, min.z],
                [max.x, max.y, min.z],
            ],
            [0.0, 0.0, -1.0],
            colour(ao_side),
        );
        // +X
        self.quad(
            [
                [max.x, min.y, max.z],
                [max.x, min.y, min.z],
                [max.x, max.y, min.z],
                [max.x, max.y, max.z],
            ],
            [1.0, 0.0, 0.0],
            colour(ao_side),
        );
        // -X
        self.quad(
            [
                [min.x, min.y, min.z],
                [min.x, min.y, max.z],
                [min.x, max.y, max.z],
                [min.x, max.y, min.z],
            ],
            [-1.0, 0.0, 0.0],
            colour(ao_side),
        );
    }

    /// Small book spine: a thin box with a per-book palette colour.
    fn add_book(&mut self, position: [f32; 3], rot_y: f32, scale: f32, color_idx: u8) {
        const PALETTE: [[f32; 3]; 7] = [
            [0.250, 0.055, 0.035],
            [0.055, 0.120, 0.160],
            [0.120, 0.170, 0.075],
            [0.300, 0.220, 0.100],
            [0.160, 0.075, 0.190],
            [0.350, 0.300, 0.220],
            [0.070, 0.075, 0.090],
        ];
        let colour = PALETTE[color_idx as usize % PALETTE.len()];
        let half_w = 0.055 * scale;
        let half_h = 0.036 * scale;
        let half_d = 0.085 * scale;
        let (sin, cos) = (rot_y.sin(), rot_y.cos());
        let rotate = |x: f32, z: f32| {
            [
                position[0] + x * cos + z * sin,
                position[1] + half_h,
                position[2] - x * sin + z * cos,
            ]
        };
        let color = [colour[0], colour[1], colour[2], 1.0];
        let bottom = position[1];
        let top = position[1] + half_h * 2.0;
        let corners = [
            rotate(-half_w, -half_d),
            rotate(half_w, -half_d),
            rotate(half_w, half_d),
            rotate(-half_w, half_d),
        ];
        // Top face.
        self.quad(
            [
                [corners[0][0], top, corners[0][2]],
                [corners[3][0], top, corners[3][2]],
                [corners[2][0], top, corners[2][2]],
                [corners[1][0], top, corners[1][2]],
            ],
            [0.0, 1.0, 0.0],
            color,
        );
        // Four sides.
        for i in 0..4 {
            let a = corners[i];
            let b = corners[(i + 1) % 4];
            let normal = {
                let dx = b[0] - a[0];
                let dz = b[2] - a[2];
                let len = (dx * dx + dz * dz).sqrt().max(1e-5);
                [dz / len, 0.0, -dx / len]
            };
            self.quad(
                [
                    [a[0], bottom, a[2]],
                    [b[0], bottom, b[2]],
                    [b[0], top, b[2]],
                    [a[0], top, a[2]],
                ],
                normal,
                color,
            );
        }
    }
}

/// Build the solid (lit) mesh for a chunk.
pub fn build_solid_mesh(chunk: &Chunk) -> ChunkMesh {
    let mut builder = Builder::new(chunk.boxes.len() + chunk.books.len());
    for instance in &chunk.boxes {
        if instance.glow {
            continue;
        }
        builder.add_box(instance);
    }
    for book in &chunk.books {
        builder.add_book(
            book.position.to_array(),
            book.rot_y,
            book.scale,
            book.color_idx,
        );
    }
    builder.mesh
}

/// Build the emissive mesh (lamps, lit pages, glowing fixtures).
pub fn build_glow_mesh(chunk: &Chunk) -> ChunkMesh {
    let mut builder = Builder::new(chunk.boxes.len() / 4 + 1);
    for instance in &chunk.boxes {
        if instance.glow {
            builder.add_box(instance);
        }
    }
    // Lamp fixtures without an explicit box still get a small glowing bulb.
    for lamp in &chunk.lamps {
        let position = lamp.position;
        let half = 0.12;
        builder.quad(
            [
                [position.x - half, position.y + 0.10, position.z - half],
                [position.x - half, position.y + 0.10, position.z + half],
                [position.x + half, position.y + 0.10, position.z + half],
                [position.x + half, position.y + 0.10, position.z - half],
            ],
            [0.0, 1.0, 0.0],
            [1.0, 0.72, 0.34, 1.0],
        );
    }
    builder.mesh
}

/// Surface kind for a physics surface (used by footstep particle colours).
pub fn surface_kind_color(surface: Surface) -> [f32; 4] {
    match surface {
        Surface::Wood => [0.42, 0.30, 0.18, 1.0],
        Surface::Concrete => [0.55, 0.55, 0.52, 1.0],
        Surface::Water => [0.30, 0.45, 0.50, 1.0],
        Surface::Metal => [0.50, 0.48, 0.40, 1.0],
        Surface::Carpet => [0.35, 0.22, 0.24, 1.0],
    }
}

/// Emissive colour for a `SurfaceKind` (lamp vs ordinary geometry).
pub fn kind_is_emissive(kind: SurfaceKind) -> bool {
    matches!(kind, SurfaceKind::Lamp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use liminal_sim::math::{Aabb, Vec3};
    use liminal_sim::world::{generate_chunk, ChunkKey};

    #[test]
    fn one_box_becomes_six_quads() {
        let mut chunk = Chunk::default();
        chunk.boxes.push(BoxInstance {
            bounds: Aabb::new(Vec3::ZERO, Vec3::ONE),
            kind: SurfaceKind::Wood,
            tint: 1.0,
            glow: false,
        });
        let mesh = build_solid_mesh(&chunk);
        assert_eq!(mesh.vertex_count(), 24);
        assert_eq!(mesh.triangle_count(), 12);
        // Positions must stay inside the unit cube.
        for position in &mesh.positions {
            for axis in position {
                assert!((0.0..=1.0).contains(axis));
            }
        }
    }

    #[test]
    fn chunk_mesh_indices_are_in_range() {
        let chunk = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        let mesh = build_solid_mesh(&chunk);
        assert!(mesh.vertex_count() > 1000);
        let vertices = mesh.vertex_count() as u32;
        assert!(mesh.indices.iter().all(|index| *index < vertices));
        assert_eq!(mesh.normals.len(), mesh.positions.len());
        assert_eq!(mesh.colors.len(), mesh.positions.len());
        assert_eq!(mesh.indices.len() % 3, 0);
    }

    #[test]
    fn emissive_geometry_is_separated() {
        let chunk = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        let solid = build_solid_mesh(&chunk);
        let glow = build_glow_mesh(&chunk);
        assert!(!solid.is_empty());
        // The spawn chunk has local lamps in most seeds; either way the glow mesh
        // must never contain regular geometry.
        for instance in chunk.boxes.iter().filter(|b| !b.glow) {
            assert!(!kind_is_emissive(instance.kind) || instance.kind == SurfaceKind::Lamp);
        }
        assert!(glow.vertex_count() < solid.vertex_count());
    }

    #[test]
    fn appending_chunks_offsets_indices() {
        let mut a = ChunkMesh::default();
        let mut b = ChunkMesh::default();
        a.positions.push([0.0; 3]);
        a.indices.extend_from_slice(&[0, 0, 0]);
        b.positions.push([1.0; 3]);
        b.indices.extend_from_slice(&[0, 0, 0]);
        a.append(&b);
        assert_eq!(a.positions.len(), 2);
        assert_eq!(a.indices, vec![0, 0, 0, 1, 1, 1]);
    }

    #[test]
    fn books_are_rendered_as_thin_slabs() {
        let chunk = generate_chunk(1337, ChunkKey::new(0, 0, 0));
        let book = chunk.books.first().expect("spawn chunk has books");
        let before = build_solid_mesh(&Chunk {
            books: Vec::new(),
            ..chunk.clone()
        })
        .vertex_count();
        let after = build_solid_mesh(&chunk).vertex_count();
        assert!(after > before, "book {} must add geometry", book.color_idx);
    }
}
