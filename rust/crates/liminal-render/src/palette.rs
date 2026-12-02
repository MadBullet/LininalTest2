//! Art direction for the archive, ported from `src/world/WorldThemes.ts`
//! (`archive` palette) and `src/graphics/AtmosphereAndPost.ts`.
//!
//! Stored as plain `[f32; N]` so this module stays dependency-free and the values
//! can be asserted against the TypeScript source in tests.

/// Archive palette (the library location).
#[derive(Debug, Clone, Copy)]
pub struct ArchivePalette {
    pub fog_near: [f32; 3],
    pub fog_horizon: [f32; 3],
    pub fog_abyss: [f32; 3],
    pub sky_top: [f32; 3],
    pub fog_density: f32,
    pub hemi_sky: [f32; 3],
    pub hemi_ground: [f32; 3],
    pub hemi_intensity: f32,
    pub zenith: [f32; 3],
    pub zenith_intensity: f32,
    pub lamp_color: [f32; 3],
    pub lamp_intensity_scale: f32,
    pub exposure: f32,
    pub bloom_strength: f32,
    pub architecture_tint: [f32; 3],
    pub trim_tint: [f32; 3],
    pub paper: [f32; 3],
    pub void_sphere: [f32; 3],
}

/// sRGB hex -> linear RGB, matching how three.js/Bevy interpret the reference
/// hex values (`SRGBToLinear`).
pub fn srgb_hex_to_linear(hex: u32) -> [f32; 3] {
    let r = ((hex >> 16) & 0xFF) as f32 / 255.0;
    let g = ((hex >> 8) & 0xFF) as f32 / 255.0;
    let b = (hex & 0xFF) as f32 / 255.0;
    fn to_linear(c: f32) -> f32 {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }
    [to_linear(r), to_linear(g), to_linear(b)]
}

impl ArchivePalette {
    /// Values from `WORLD_THEME_PALETTES.archive`.
    pub fn archive() -> Self {
        Self {
            fog_near: srgb_hex_to_linear(0x091116),
            fog_horizon: srgb_hex_to_linear(0x0f1b22),
            fog_abyss: srgb_hex_to_linear(0x030609),
            sky_top: srgb_hex_to_linear(0x070d12),
            fog_density: 0.0175,
            hemi_sky: srgb_hex_to_linear(0x4f6470),
            hemi_ground: srgb_hex_to_linear(0x3d342c),
            hemi_intensity: 0.16,
            zenith: srgb_hex_to_linear(0xc0ae90),
            zenith_intensity: 0.0,
            lamp_color: srgb_hex_to_linear(0xe8b878),
            lamp_intensity_scale: 1.0,
            exposure: 0.92,
            bloom_strength: 0.18,
            architecture_tint: srgb_hex_to_linear(0xa68767),
            trim_tint: srgb_hex_to_linear(0x7c5e41),
            paper: srgb_hex_to_linear(0xbdb49f),
            void_sphere: srgb_hex_to_linear(0x02040a),
        }
    }
}

/// Flashlight parameters, from `PlayerController.setupFlashlight`.
#[derive(Debug, Clone, Copy)]
pub struct FlashlightStyle {
    pub color: [f32; 3],
    /// Reference uses 85 000 lumens in Bevy terms for the physical spot light.
    pub intensity: f32,
    pub range: f32,
    pub inner_angle: f32,
    pub outer_angle: f32,
    pub radius: f32,
}

impl Default for FlashlightStyle {
    fn default() -> Self {
        Self {
            color: srgb_hex_to_linear(0xffe8bd),
            intensity: 85_000.0,
            range: 48.0,
            inner_angle: 0.20,
            outer_angle: 0.46,
            radius: 0.11,
        }
    }
}

/// Post-processing, from `AtmosphereAndPost.ts`.
#[derive(Debug, Clone, Copy)]
pub struct PostStyle {
    pub exposure: f32,
    pub bloom_strength: f32,
    pub vignette: f32,
    pub film_grain: f32,
    pub chromatic_aberration: f32,
    pub fog_density: f32,
}

impl Default for PostStyle {
    fn default() -> Self {
        let palette = ArchivePalette::archive();
        Self {
            exposure: palette.exposure,
            bloom_strength: palette.bloom_strength,
            vignette: 0.42,
            film_grain: 0.035,
            chromatic_aberration: 0.0012,
            fog_density: palette.fog_density,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srgb_conversion_matches_reference_curve() {
        assert_eq!(srgb_hex_to_linear(0x000000), [0.0, 0.0, 0.0]);
        let white = srgb_hex_to_linear(0xFFFFFF);
        for channel in white {
            assert!((channel - 1.0).abs() < 1e-5);
        }
        // Mid grey 0.5 sRGB is ~0.2140 linear.
        let mid = srgb_hex_to_linear(0x808080);
        assert!((mid[0] - 0.2158).abs() < 0.002, "{:?}", mid);
    }

    #[test]
    fn archive_palette_matches_typescript_values() {
        let palette = ArchivePalette::archive();
        assert!((palette.fog_density - 0.0175).abs() < 1e-9);
        assert!((palette.hemi_intensity - 0.16).abs() < 1e-9);
        assert!((palette.exposure - 0.92).abs() < 1e-9);
        assert!((palette.bloom_strength - 0.18).abs() < 1e-9);
        // Warm lamp colour: red > green > blue.
        assert!(palette.lamp_color[0] > palette.lamp_color[1]);
        assert!(palette.lamp_color[1] > palette.lamp_color[2]);
    }

    #[test]
    fn flashlight_is_a_tight_warm_cone() {
        let light = FlashlightStyle::default();
        assert!(light.inner_angle < light.outer_angle);
        assert!(light.outer_angle < std::f32::consts::FRAC_PI_2);
        assert_eq!(light.range, 48.0);
    }
}
