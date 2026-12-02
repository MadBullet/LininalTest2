//! Report formatting for the headless binary.
//!
//! Kept separate from `main` so every line the CLI prints is unit tested
//! (including the JSON shape, which is what CI and the harness parse).

use liminal_sim::config::GameConfig;
use liminal_sim::sim::{SelfTestReport, SimStats};
use liminal_sim::world::{self, ChunkKey};

/// Outcome of a command: text to print, plus an exit code.
#[derive(Debug, Clone, PartialEq)]
pub struct Output {
    pub text: String,
    pub exit_code: i32,
}

impl Output {
    /// Successful output (exit code 0).
    pub fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            exit_code: 0,
        }
    }
}

/// JSON escaping for the handful of strings we emit (player names).
pub fn escape_json(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// Banner printed before any command output.
pub fn banner() -> String {
    format!(
        "Liminal Library Dream — {} v{}\nseed {} · {}",
        liminal_render::EDITION,
        liminal_render::VERSION,
        GameConfig::default().seed,
        std::env::consts::OS,
    )
}

/// Human-readable self-test report.
pub fn selftest_text(report: &SelfTestReport) -> String {
    format!(
        "self-test: {:.1}s simulated, {} fixed steps\n\
         \x20 start   x 0.0  y {:.2}  z {:.2}\n\
         \x20 final   x {:.2}  y {:.2}  z {:.2}\n\
         \x20 travelled {:.2} m, peak speed {:.2} m/s\n\
         \x20 events  wallruns {}  mantles {}  springboards {}  rolls {}\n\
         \x20 deaths  {}\n\
         \x20 chunks  {} loaded via {} worker thread(s)\n\
         \x20 verdict {}",
        report.steps as f32 * liminal_sim::sim::FIXED_DT,
        report.steps,
        liminal_sim::parkour::SPAWN_POSITION.y,
        liminal_sim::parkour::SPAWN_POSITION.z,
        report.final_position.x,
        report.final_position.y,
        report.final_position.z,
        report.max_distance,
        report.peak_speed,
        report.wallruns,
        report.mantles,
        report.springboards,
        report.rolls,
        report.deaths,
        report.chunks,
        report.workers,
        if report.is_healthy() { "PASS" } else { "FAIL" },
    )
}

/// Machine-readable self-test report.
pub fn selftest_json(config: &GameConfig, report: &SelfTestReport) -> String {
    format!(
        concat!(
            "{{\n",
            "  \"command\": \"selftest\",\n",
            "  \"edition\": \"{}\",\n",
            "  \"version\": \"{}\",\n",
            "  \"seed\": {},\n",
            "  \"name\": \"{}\",\n",
            "  \"steps\": {},\n",
            "  \"seconds\": {:.4},\n",
            "  \"final\": {{ \"x\": {:.4}, \"y\": {:.4}, \"z\": {:.4} }},\n",
            "  \"max_distance\": {:.4},\n",
            "  \"peak_speed\": {:.4},\n",
            "  \"events\": {{ \"wallruns\": {}, \"mantles\": {}, \"springboards\": {}, \"rolls\": {} }},\n",
            "  \"deaths\": {},\n",
            "  \"chunks\": {},\n",
            "  \"workers\": {},\n",
            "  \"verdict\": \"{}\"\n",
            "}}\n"
        ),
        liminal_render::EDITION,
        liminal_render::VERSION,
        config.seed,
        escape_json(&config.player_name),
        report.steps,
        report.steps as f32 * liminal_sim::sim::FIXED_DT,
        report.final_position.x,
        report.final_position.y,
        report.final_position.z,
        report.max_distance,
        report.peak_speed,
        report.wallruns,
        report.mantles,
        report.springboards,
        report.rolls,
        report.deaths,
        report.chunks,
        report.workers,
        if report.is_healthy() { "pass" } else { "fail" },
    )
}

/// Human-readable benchmark summary.
pub fn bench_text(
    config: &GameConfig,
    seconds: f32,
    wall_seconds: f64,
    steps: u64,
    stats: &SimStats,
    chunks_generated: u64,
) -> String {
    let realtime = if wall_seconds > 0.0 {
        seconds as f64 / wall_seconds
    } else {
        0.0
    };
    format!(
        "bench: {seconds:.1}s simulated in {wall_seconds:.3}s wall → {realtime:.1}× realtime\n\
         \x20 {steps} steps ({:.0} steps/s) on {} worker(s) + main thread\n\
         \x20 chunks generated {} · loaded {} · pending {}\n\
         \x20 final position x {:.2} y {:.2} z {:.2}, tier {}, {:.2} m/s",
        steps as f64 / wall_seconds.max(1e-9),
        config.threads.chunk_workers,
        chunks_generated,
        stats.chunks_loaded,
        stats.chunks_pending,
        stats.player_position.x,
        stats.player_position.y,
        stats.player_position.z,
        stats.tier,
        stats.speed,
    )
}

/// Machine-readable benchmark summary.
pub fn bench_json(
    config: &GameConfig,
    seconds: f32,
    wall_seconds: f64,
    steps: u64,
    stats: &SimStats,
    chunks_generated: u64,
) -> String {
    format!(
        concat!(
            "{{\n",
            "  \"command\": \"bench\",\n",
            "  \"seed\": {},\n",
            "  \"seconds\": {:.4},\n",
            "  \"wall_seconds\": {:.6},\n",
            "  \"realtime_factor\": {:.4},\n",
            "  \"steps\": {},\n",
            "  \"steps_per_second\": {:.2},\n",
            "  \"workers\": {},\n",
            "  \"chunks_generated\": {},\n",
            "  \"chunks_loaded\": {},\n",
            "  \"chunks_pending\": {},\n",
            "  \"final\": {{ \"x\": {:.4}, \"y\": {:.4}, \"z\": {:.4} }},\n",
            "  \"tier\": {},\n",
            "  \"speed\": {:.4}\n",
            "}}\n"
        ),
        config.seed,
        seconds,
        wall_seconds,
        seconds as f64 / wall_seconds.max(1e-9),
        steps,
        steps as f64 / wall_seconds.max(1e-9),
        config.threads.chunk_workers,
        chunks_generated,
        stats.chunks_loaded,
        stats.chunks_pending,
        stats.player_position.x,
        stats.player_position.y,
        stats.player_position.z,
        stats.tier,
        stats.speed,
    )
}

/// One line of the `--trace` stream.
pub fn trace_line(elapsed: f32, stats: &SimStats) -> String {
    format!(
        "t={:5.2}s  x {:7.2}  y {:7.2}  z {:8.2}  {:5.2} m/s  tier {}  chunks {}  fps {:5.1}",
        elapsed,
        stats.player_position.x,
        stats.player_position.y,
        stats.player_position.z,
        stats.speed,
        stats.tier,
        stats.chunks_loaded,
        stats.fps,
    )
}

/// Description of one generated chunk (`--dump`).
pub fn dump_text(seed: u32, key: ChunkKey) -> String {
    let chunk = world::generate_chunk(seed, key);
    let surfaces = [
        (world::SurfaceKind::Wood, "wood"),
        (world::SurfaceKind::Trim, "trim"),
        (world::SurfaceKind::Concrete, "concrete"),
        (world::SurfaceKind::Books, "books"),
        (world::SurfaceKind::Lamp, "lamps"),
        (world::SurfaceKind::Paper, "paper"),
        (world::SurfaceKind::Metal, "metal"),
        (world::SurfaceKind::Rope, "rope"),
    ];
    let mut lines = vec![
        format!(
            "chunk {}: {} boxes, {} colliders, {} lamps, {} books, {} plaques",
            key.label(),
            chunk.boxes.len(),
            chunk.colliders.len(),
            chunk.lamps.len(),
            chunk.books.len(),
            chunk.plaques.len(),
        ),
        format!(
            "  vertical span {:.2}..{:.2}  (tier floor {:.2}, tier ceiling {:.2}; \
             the slab above the ceiling belongs to the deck of the tier overhead)",
            chunk.min_y,
            chunk.max_y,
            world::tier_base_y(key.tier),
            world::tier_ceiling_y(key.tier),
        ),
        "  surfaces:".to_string(),
    ];
    for (kind, label) in surfaces {
        let count = chunk.boxes.iter().filter(|b| b.kind == kind).count();
        if count > 0 {
            lines.push(format!("    {label:<9} {count}"));
        }
    }
    let mesh = liminal_render::mesh::build_solid_mesh(&chunk);
    let glow = liminal_render::mesh::build_glow_mesh(&chunk);
    lines.push(format!(
        "  mesh: {} verts / {} tris solid, {} verts / {} tris emissive",
        mesh.vertex_count(),
        mesh.triangle_count(),
        glow.vertex_count(),
        glow.triangle_count(),
    ));
    lines.join("\n")
}

/// Resolved configuration (`--config`).
pub fn config_text(config: &GameConfig) -> String {
    format!(
        "seed              {}\n\
         player            {}\n\
         session           {:?}\n\
         render distance   {}\n\
         threads           {}\n\
         voice             {}\n\
         mouse sensitivity {:.4}\n\
         fog density       {:.4}\n\
         ports             tcp {} / udp {}\n\
         simulation        {} Hz fixed step, {} ms budget",
        config.seed,
        config.player_name,
        config.mode,
        config.render_distance,
        config.threads.summary(),
        if config.voice_enabled { "on" } else { "off" },
        config.mouse_sensitivity,
        config.fog_density,
        config.tcp_port,
        config.udp_port,
        (1.0 / liminal_sim::sim::FIXED_DT).round() as u32,
        (liminal_sim::sim::FIXED_DT * 1000.0 * 100.0).round() / 100.0,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use liminal_sim::sim::run_selftest;

    fn report() -> SelfTestReport {
        run_selftest(GameConfig::default(), 1.0)
    }

    #[test]
    fn json_escapes_special_characters() {
        assert_eq!(escape_json("a\"b\\c\nd\te"), "a\\\"b\\\\c\\nd\\te");
        assert_eq!(escape_json("plain"), "plain");
        assert_eq!(escape_json("\u{1}"), "\\u0001");
    }

    #[test]
    fn selftest_json_is_well_formed_enough() {
        let config = GameConfig::default();
        let json = selftest_json(&config, &report());
        assert!(json.starts_with("{\n") && json.trim_end().ends_with('}'));
        assert_eq!(json.matches('{').count(), json.matches('}').count());
        assert!(json.contains("\"command\": \"selftest\""));
        assert!(json.contains("\"seed\": 1337"));
        assert!(json.contains("\"verdict\":"));
    }

    #[test]
    fn selftest_text_reports_a_verdict() {
        let text = selftest_text(&report());
        assert!(text.contains("self-test"));
        assert!(text.contains("travelled"));
        assert!(text.contains("PASS") || text.contains("FAIL"));
    }

    #[test]
    fn bench_text_reports_a_realtime_factor() {
        let config = GameConfig::default();
        let simulation = liminal_sim::sim::Simulation::new(config.clone());
        let text = bench_text(&config, 4.0, 2.0, 480, simulation.stats(), 17);
        assert!(text.contains("2.0× realtime"), "{text}");
        assert!(text.contains("worker"));
    }

    #[test]
    fn trace_line_has_stable_columns() {
        let simulation = liminal_sim::sim::Simulation::new(GameConfig::default());
        let line = trace_line(1.5, simulation.stats());
        assert!(line.starts_with("t= 1.50s"));
        assert!(line.contains("tier"));
    }

    #[test]
    fn dump_matches_the_generator() {
        let text = dump_text(1337, ChunkKey::new(0, 0, 0));
        assert!(text.contains("chunk 0, 0, t0"));
        assert!(text.contains("colliders"));
        assert!(text.contains("mesh:"));
        // The spawn chunk always has its ceiling slab plus a floor.
        assert!(text.contains("wood"));
    }

    #[test]
    fn config_text_lists_every_option() {
        let text = config_text(&GameConfig::default());
        for key in ["seed", "player", "threads", "voice", "fog", "ports"] {
            assert!(text.contains(key), "missing {key} in: {text}");
        }
        assert!(text.contains("120 Hz"));
    }

    #[test]
    fn banner_mentions_the_edition() {
        assert!(banner().contains("0.1 Rust Edition"));
    }
}
