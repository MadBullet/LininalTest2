//! Deterministic hashing + value noise, ported bit-exactly from
//! `src/utils/noise.ts` of the TypeScript v1.2.9 reference.
//!
//! All arithmetic is wrapping `i32`/`u32` so results match JavaScript's
//! `Math.imul` semantics on every platform.

/// `hash2i(x, z, seed)` — 2D integer hash in `[0, 1)`.
#[inline]
pub fn hash2i(x: i32, z: i32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(374_761_393)
        ^ z.wrapping_mul(668_265_263)
        ^ (seed as i32).wrapping_mul(1_442_695_041);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1_274_126_177);
    h ^= (h as u32 >> 16) as i32;
    (h as u32) as f32 / 4_294_967_296.0
}

/// `hash3i(x, y, z, seed)` — 3D integer hash in `[0, 1)`.
#[inline]
pub fn hash3i(x: i32, y: i32, z: i32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(374_761_393)
        ^ y.wrapping_mul(2_246_822_519_u32 as i32)
        ^ z.wrapping_mul(668_265_263)
        ^ (seed as i32).wrapping_mul(-1_028_477_379);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1_274_126_177);
    h ^= (h as u32 >> 16) as i32;
    (h as u32) as f32 / 4_294_967_296.0
}

/// `mulberry32` PRNG. Deterministic stream, same algorithm as the reference.
#[derive(Debug, Clone)]
pub struct Mulberry32 {
    state: u32,
}

impl Mulberry32 {
    pub fn new(seed: u32) -> Self {
        Self { state: seed }
    }

    pub fn next_f32(&mut self) -> f32 {
        self.state = self.state.wrapping_add(0x6d2b_79f5);
        let mut t = self.state;
        t = (t ^ (t >> 15)).wrapping_mul(1 | t);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        ((t ^ (t >> 14)) as f32) / 4_294_967_296.0
    }
}

#[inline]
fn smoothstep(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Bilinear value noise, matching `valueNoise2D`.
pub fn value_noise_2d(x: f32, z: f32, seed: u32) -> f32 {
    let xi = x.floor();
    let zi = z.floor();
    let xf = smoothstep(x - xi);
    let zf = smoothstep(z - zi);
    let (xi, zi) = (xi as i32, zi as i32);

    let n00 = hash2i(xi, zi, seed);
    let n10 = hash2i(xi + 1, zi, seed);
    let n01 = hash2i(xi, zi + 1, seed);
    let n11 = hash2i(xi + 1, zi + 1, seed);

    lerp(lerp(n00, n10, xf), lerp(n01, n11, xf), zf)
}

/// Fractal brownian motion over [`value_noise_2d`], matching `fbm2D`.
pub fn fbm_2d(x: f32, z: f32, seed: u32, octaves: u32) -> f32 {
    let mut value = 0.0;
    let mut amplitude = 0.5;
    let mut frequency = 1.0;
    let mut norm = 0.0;
    for i in 0..octaves {
        value += amplitude * value_noise_2d(x * frequency, z * frequency, seed.wrapping_add(i * 97));
        norm += amplitude;
        amplitude *= 0.5;
        frequency *= 2.0;
    }
    if norm > 0.0 {
        value / norm
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Golden values produced by running the original TypeScript
    /// `hash2i`/`hash3i` in Node 22. This pins the Rust port to the JS reference.
    #[test]
    fn hashes_match_typescript_reference() {
        let expected_2d = [
            (0, 0, 0.513_521_77_f32),
            (1, 2, 0.940_897_75),
            (-3, 7, 0.901_666_53),
            (123, -456, 0.785_940_1),
        ];
        for (x, z, expected) in expected_2d {
            let actual = hash2i(x, z, 1337);
            assert!(
                (actual - expected).abs() < 1e-6,
                "hash2i({x},{z}) = {actual}, expected {expected}"
            );
        }

        let expected_3d = [
            (0, 0, 0, 0.532_613_5_f32),
            (1, 2, 3, 0.678_877_23),
            (-3, 7, 11, 0.317_202_6),
            (123, -456, 77, 0.090_857_97),
        ];
        for (x, y, z, expected) in expected_3d {
            let actual = hash3i(x, y, z, 1337);
            assert!(
                (actual - expected).abs() < 1e-6,
                "hash3i({x},{y},{z}) = {actual}, expected {expected}"
            );
        }
    }

    #[test]
    fn hashes_are_in_unit_interval() {
        for i in -64..64 {
            let value = hash2i(i, i * 7, 1337);
            assert!((0.0..1.0).contains(&value));
            let value = hash3i(i, i * 3, -i, 99);
            assert!((0.0..=1.0).contains(&value));
        }
    }

    #[test]
    fn mulberry_is_deterministic_and_bounded() {
        let mut a = Mulberry32::new(1234);
        let mut b = Mulberry32::new(1234);
        for _ in 0..1000 {
            let (x, y) = (a.next_f32(), b.next_f32());
            assert_eq!(x, y);
            assert!((0.0..1.0).contains(&x));
        }
    }

    #[test]
    fn fbm_stays_normalised() {
        for i in 0..50 {
            let value = fbm_2d(i as f32 * 0.37, i as f32 * -0.11, 1337, 4);
            assert!((0.0..=1.0).contains(&value));
        }
    }
}
