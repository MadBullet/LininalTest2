//! Heads-up display: formatting for the debug readout, the mirror-frame overlay
//! and the co-op roster, ported from `src/ui/HUD.ts` / `src/ui/DebugOverlay.ts`.
//!
//! Pure string formatting so it can be tested without Bevy; the app attaches the
//! result to a `TextBundle`.

use liminal_sim::coop::{CharacterArchetype, CoopSession, VoiceFrame};
use liminal_sim::sim::SimStats;
use liminal_sim::world::World;

/// Which rows the debug overlay shows (toggled with F3 in the reference).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(missing_docs)] // modes are self-describing
pub enum OverlayMode {
    Hidden,
    Minimal,
    Full,
}

impl OverlayMode {
    pub fn cycle(self) -> Self {
        match self {
            Self::Hidden => Self::Minimal,
            Self::Minimal => Self::Full,
            Self::Full => Self::Hidden,
        }
    }
}

pub fn stats_line(stats: &SimStats) -> String {
    format!(
        "{:>5.1} fps  {} steps  {} chunks ({} pending / {} workers)  tier {}",
        stats.fps,
        stats.steps,
        stats.chunks_loaded,
        stats.chunks_pending,
        stats.workers,
        stats.tier,
    )
}

/// Frame-budget line: real frame time, worst frame in the window, and how many
/// audio cues were dropped by the mixer limiter. Shown in the full debug overlay so a
/// "it gets slow when I walk away" report can be told apart from a render stall.
pub fn budget_line(stats: &SimStats, cues_dropped: u64) -> String {
    format!(
        "frame {:.1} ms (peak {:.1})  sim {:.0} Hz  cues dropped {}",
        stats.frame_ms,
        stats.frame_ms_peak,
        stats.fps,
        cues_dropped,
    )
}

pub fn player_line(stats: &SimStats) -> String {
    format!(
        "{}  x {:.1}  y {:.1}  z {:.1}  {:.2} m/s",
        stats.player_phase,
        stats.player_position.x,
        stats.player_position.y,
        stats.player_position.z,
        stats.speed,
    )
}

/// Breathing-room indicator, from a precomputed breach flag (the renderer holds a
/// snapshot of the sim, not the world itself).
pub fn headroom_line_from(tier: i32, y: f32, breach: bool) -> String {
    let local_y = y - tier as f32 * liminal_sim::world::TIER_STRIDE;
    let headroom = (liminal_sim::world::CEILING_Y - local_y).max(0.0);
    format!(
        "headroom {:.2} m  ceiling {}",
        headroom,
        if breach { "BREACH" } else { "sealed" },
    )
}

/// Breathing-room indicator: how far the ceiling is above the player and whether
/// this column is a breach (i.e. whether a springboard can punch through into the
/// next tier).
pub fn headroom_line(world: &World, stats: &SimStats) -> String {
    let position = stats.player_position;
    let breach = world.is_ceiling_breach(position.x, position.z, stats.tier);
    let local_y = position.y - stats.tier as f32 * liminal_sim::world::TIER_STRIDE;
    let headroom = (liminal_sim::world::CEILING_Y - local_y).max(0.0);
    format!(
        "headroom {:.2} m  ceiling {}",
        headroom,
        if breach { "BREACH" } else { "sealed" },
    )
}


/// FPS in the reference is smoothed over ~0.5 s; this reproduces that curve so the
/// Rust HUD reads the same numbers as the TypeScript one.
pub fn smooth_fps(previous: f32, instant: f32) -> f32 {
    if previous <= 0.0 {
        instant
    } else {
        previous + (instant - previous) * 0.05
    }
}

/// Decode the little-endian `i16` payload of a [`VoiceFrame`] to `f32` samples.
pub fn decode_pcm16(payload: &[u8]) -> Vec<f32> {
    payload
        .chunks_exact(2)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]) as f32 / i16::MAX as f32)
        .collect()
}

/// One row per connected reader.
pub fn roster_lines(session: &CoopSession) -> Vec<String> {
    let mut lines = Vec::with_capacity(session.peers.len() + 1);
    lines.push(format!("{} (host)", session.nickname));
    for peer in session.peers.values() {
        let talking = if peer.speaking { " talking" } else { "" };
        lines.push(format!(
            "{}  {}  {}{}",
            peer.id,
            peer.name,
            peer.archetype.name(),
            talking
        ));
    }
    lines
}

/// A single roster entry, independent of the network struct.
pub fn roster_entry(id: u64, name: &str, archetype: CharacterArchetype, speaking: bool) -> String {
    format!(
        "{id}  {name}  {}{}",
        archetype.name(),
        if speaking { " talking" } else { "" },
    )
}

/// Roster rows built from render-side snapshots (`(id, name, archetype, speaking)`).
pub fn roster_lines_from(host: &str, peers: &[(u64, String, CharacterArchetype, bool)]) -> Vec<String> {
    let mut lines = Vec::with_capacity(peers.len() + 1);
    lines.push(format!("{host} (host)"));
    for (id, name, archetype, speaking) in peers {
        lines.push(roster_entry(*id, name, *archetype, *speaking));
    }
    lines
}

/// Voice activity bar, 0..=10 blocks.
pub fn voice_bar(frame: &VoiceFrame) -> String {
    let level = liminal_sim::voice::rms_level(&decode_pcm16(&frame.payload));
    let blocks = ((level * 30.0).clamp(0.0, 10.0)).round() as usize;
    let mut bar = String::with_capacity(12);
    bar.push('[');
    for index in 0..10 {
        bar.push(if index < blocks { '#' } else { '.' });
    }
    bar.push(']');
    bar
}

/// Title shown after the splash, including the recursion count (mirror tiers
/// descended), matching the reference's `titleCard` copy.
pub fn title_card(seed: u32, tier: i32) -> String {
    if tier <= 0 {
        format!("LIMINAL LIBRARY  —  seed {seed}\npress click to open your eyes")
    } else {
        format!("LIMINAL LIBRARY  —  seed {seed}\ndescent {tier}  (the archive repeats)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use liminal_sim::coop::CoopSession;
    use liminal_sim::sim::Simulation;

    fn stats() -> SimStats {
        let simulation = Simulation::new(liminal_sim::config::GameConfig::default());
        simulation.stats().clone()
    }

    #[test]
    fn stats_line_mentions_every_counter() {
        let line = stats_line(&stats());
        for token in ["fps", "steps", "chunks", "pending", "workers", "tier"] {
            assert!(line.contains(token), "{line}");
        }
    }

    #[test]
    fn budget_line_reports_frame_time_and_dropped_cues() {
        let line = budget_line(&stats(), 7);
        assert!(line.contains("ms"), "{line}");
        assert!(line.contains("peak"), "{line}");
        assert!(line.contains("cues dropped 7"), "{line}");
        assert!(!line.contains('\n'));
    }

    #[test]
    fn player_line_is_single_line() {
        let line = player_line(&stats());
        assert!(!line.contains('\n'));
        assert!(line.contains("m/s"));
    }

    #[test]
    fn smooth_fps_converges() {
        let mut fps = 60.0;
        for _ in 0..200 {
            fps = smooth_fps(fps, 30.0);
        }
        assert!((fps - 30.0).abs() < 0.5, "{fps}");
        assert_eq!(smooth_fps(-1.0, 45.0), 45.0);
    }

    #[test]
    fn roster_lists_the_host() {
        let session = CoopSession::offline("ada");
        let lines = roster_lines(&session);
        assert_eq!(lines.len(), 1);
        assert!(lines[0].contains("ada"));
        assert!(lines[0].contains("host"));
    }

    #[test]
    fn voice_bar_scales_with_level() {
        let quiet = VoiceFrame {
            sender_slot: 1,
            sender_id: 7,
            payload: quiet_payload(),
        };
        assert_eq!(voice_bar(&quiet), "[..........]");
        let loud = VoiceFrame {
            sender_slot: 2,
            sender_id: 8,
            payload: loud_payload(),
        };
        assert_eq!(voice_bar(&loud), "[##########]");
    }

    /// Little-endian `i16` PCM at amplitude `value`.
    fn pcm_payload(value: i16) -> Vec<u8> {
        let mut payload = Vec::with_capacity(320 * 2);
        for _ in 0..320 {
            payload.extend_from_slice(&value.to_le_bytes());
        }
        payload
    }

    fn quiet_payload() -> Vec<u8> {
        pcm_payload(0)
    }

    fn loud_payload() -> Vec<u8> {
        pcm_payload(12_000)
    }

    #[test]
    fn title_card_switches_on_descent() {
        assert!(title_card(1337, 0).contains("seed 1337"));
        assert!(!title_card(1337, 0).contains("descent"));
        assert!(title_card(1337, 3).contains("descent 3"));
    }

    #[test]
    fn overlay_mode_cycles() {
        let mut mode = OverlayMode::Hidden;
        mode = mode.cycle();
        assert_eq!(mode, OverlayMode::Minimal);
        mode = mode.cycle();
        assert_eq!(mode, OverlayMode::Full);
        assert_eq!(mode.cycle(), OverlayMode::Hidden);
    }
}
