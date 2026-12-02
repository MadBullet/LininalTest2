//! # liminal-library
//!
//! The headless binary for *Liminal Library Dream — 0.1 Rust Edition (Library
//! only)*, plus the entry point that hands off to the Bevy client.
//!
//! ```text
//! liminal-library                     # default: 8 s parkour self-test
//! liminal-library --selftest --json   # machine-readable
//! liminal-library --bench --trace     # throughput + per-second trace
//! liminal-library --dump 1,-2,3       # inspect one generated chunk
//! liminal-library --audio-assets      # assets the renderer expects
//! liminal-library --config            # resolved settings
//! ```
//!
//! Every command runs without a GPU, a window or a network, which is what makes
//! this edition verifiable in CI.

pub mod cli;
pub mod report;

use std::io::Write;
use std::time::Instant;

use cli::{Command, Invocation};
use liminal_sim::config::GameConfig;
use liminal_sim::parkour::PlayerInput;
use liminal_sim::sim::{run_selftest, Simulation, FIXED_DT};

/// Outcome of a command: text to print, plus an exit code.
#[derive(Debug, Clone, PartialEq)]
pub struct Output {
    pub text: String,
    pub exit_code: i32,
}

impl Output {
    fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            exit_code: 0,
        }
    }
}

/// Run an already-parsed invocation. Pure apart from the simulation's threads and
/// the wall-clock measurement, so tests can call it directly.
pub fn execute(invocation: &Invocation) -> Output {
    match &invocation.command {
        Command::Help => Output::ok(cli::usage()),
        Command::Version => Output::ok(format!(
            "{}\n{}\n{}",
            liminal_render::about(),
            format!("build profile {}", build_profile()),
            format!("fixed timestep {:.6}s", FIXED_DT),
        )),
        Command::Config => Output::ok(report::config_text(&invocation.config)),
        Command::AudioAssets => Output::ok(audio_assets()),
        Command::Dump { cx, cz, tier } => Output::ok(report::dump_text(
            invocation.config.seed,
            liminal_sim::world::ChunkKey::new(*cx, *cz, *tier),
        )),
        Command::SelfTest { seconds } => {
            let report = run_selftest(invocation.config.clone(), *seconds);
            let text = if invocation.json {
                report::selftest_json(&invocation.config, &report)
            } else {
                report::selftest_text(&report)
            };
            Output {
                text,
                exit_code: if report.is_healthy() { 0 } else { 1 },
            }
        }
        Command::Bench { seconds, trace } => bench(&invocation.config, *seconds, *trace, invocation.json),
    }
}

/// Simulate at the fixed rate for `seconds`, measuring wall time.
fn bench(config: &GameConfig, seconds: f32, trace: bool, json: bool) -> Output {
    const FRAME_DT: f32 = 1.0 / 60.0;
    let mut simulation = Simulation::new(config.clone());
    simulation.block_on_chunks(600);
    let total_frames = (seconds / FRAME_DT).round().max(1.0) as u32;
    let mut steps = 0u64;
    let mut next_trace = 1.0f32;
    let mut trace_log = String::new();

    let started = Instant::now();
    for frame in 0..total_frames {
        // Sprint forward, jumping every ~1.8 s: exercises the whole parkour stack.
        let input = PlayerInput {
            forward: 1.0,
            sprint: true,
            jump_pressed: frame % 108 == 0,
            jump_held: frame % 108 < 12,
            ..Default::default()
        };
        let before = simulation.stats().steps;
        simulation.advance(input, FRAME_DT);
        steps += simulation.stats().steps - before;

        let elapsed = (frame + 1) as f32 * FRAME_DT;
        if trace && elapsed >= next_trace {
            let stats = simulation.stats().clone();
            trace_log.push_str(&report::trace_line(elapsed, &stats));
            trace_log.push('\n');
            next_trace += 1.0;
        }
    }
    let wall = started.elapsed().as_secs_f64();

    let stats = simulation.stats().clone();
    let generated = simulation.workers_used();
    let text = if json {
        report::bench_json(config, seconds, wall, steps, &stats, generated)
    } else {
        let mut text = report::bench_text(config, seconds, wall, steps, &stats, generated);
        if trace {
            text.push('\n');
            text.push_str(&trace_log);
        }
        text
    };
    Output::ok(text)
}

const fn build_profile() -> &'static str {
    if cfg!(debug_assertions) {
        "debug"
    } else {
        "release"
    }
}

/// Audio files the renderer expects, taken from the tested cue table.
fn audio_assets() -> String {
    let sounds = liminal_render::audio::Sound::all();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|path| path.parent())
        .and_then(|path| path.parent())
        .expect("crate lives at rust/crates/liminal-library")
        .join("public");
    let mut lines = vec![format!("{} audio cues → {}", sounds.len(), root.display())];
    let mut missing = 0;
    for sound in sounds {
        let present = root.join(sound.path()).exists();
        if !present {
            missing += 1;
        }
        lines.push(format!(
            "  [{}] {}",
            if present { "ok" } else { "!!" },
            sound.path()
        ));
    }
    lines.push(format!(
        "{missing} missing · the web build's public/audio directory is used directly"
    ));
    lines.join("\n")
}

/// Process entry point.
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    // `--game` hands control to the Bevy client (only when built with the feature).
    if args.iter().any(|arg| arg == "--game") {
        run_game(&args);
        return;
    }

    let invocation = match cli::parse(args) {
        Ok(invocation) => invocation,
        Err(message) => {
            eprintln!("error: {message}\n");
            eprintln!("{}", cli::usage());
            std::process::exit(2);
        }
    };

    let output = execute(&invocation);
    let stdout = std::io::stdout();
    let mut lock = stdout.lock();
    let _ = writeln!(lock, "{}", output.text);
    let _ = lock.flush();
    std::process::exit(output.exit_code);
}

#[cfg(not(feature = "bevy-app"))]
fn run_game(_args: &[String]) {
    eprintln!(
        "error: this binary was built without the graphical client.\n\
         \n\
         The 0.1 Rust Edition ships the headless core only; Bevy cannot be vendored\n\
         in this environment. To build the client:\n\
         \n\
         1. uncomment the `bevy = ...` dependency in rust/crates/liminal-render/Cargo.toml\n\
         2. cargo run -p liminal-library --features bevy-app -- --game\n\
         \n\
         Meanwhile `liminal-library --selftest` exercises the same simulation."
    );
    std::process::exit(3);
}

#[cfg(feature = "bevy-app")]
fn run_game(args: &[String]) {
    let invocation = cli::parse(args.iter().filter(|arg| *arg != "--game").cloned())
        .unwrap_or_else(|_| Invocation {
            command: Command::Help,
            config: GameConfig::default(),
            json: false,
        });
    let options = liminal_render::bevy_app::AppOptions {
        config: invocation.config,
        fullscreen: args.iter().any(|arg| arg == "--fullscreen"),
    };
    liminal_render::bevy_app::run(options);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn invoke(args: &[&str]) -> Output {
        let invocation = cli::parse(args.iter().copied()).expect("parse");
        execute(&invocation)
    }

    #[test]
    fn help_exits_zero() {
        let output = invoke(&["--help"]);
        assert_eq!(output.exit_code, 0);
        assert!(output.text.contains("USAGE"));
    }

    #[test]
    fn version_reports_the_edition_and_timestep() {
        let output = invoke(&["--version"]);
        assert!(output.text.contains("0.1 Rust Edition"));
        assert!(output.text.contains("fixed timestep"));
        assert!(output.text.contains("build profile"));
    }

    #[test]
    fn short_selftest_passes() {
        let output = invoke(&["--selftest", "--seconds", "2"]);
        assert_eq!(output.exit_code, 0, "{}", output.text);
        assert!(output.text.contains("PASS"));
    }

    #[test]
    fn selftest_json_is_machine_readable() {
        let output = invoke(&["--selftest", "--seconds", "1", "--json"]);
        assert!(output.text.contains("\"command\": \"selftest\""));
        assert!(!output.text.contains("self-test:"));
    }

    #[test]
    fn bench_runs_and_prints_a_factor() {
        let output = invoke(&["--bench", "--seconds", "1", "--threads", "2"]);
        assert_eq!(output.exit_code, 0);
        assert!(output.text.contains("realtime"));
    }

    #[test]
    fn bench_trace_adds_state_lines() {
        let output = invoke(&["--bench", "--seconds", "2", "--trace"]);
        assert!(output.text.contains("t= 1.00s"));
        assert!(output.text.contains("t= 2.00s"));
    }

    #[test]
    fn dump_describes_the_entrance_hall() {
        let output = invoke(&["--dump", "0,0,0"]);
        assert!(output.text.contains("chunk 0, 0, t0"));
        assert!(output.text.contains("mesh:"));
    }

    #[test]
    fn config_lists_the_seed() {
        let output = invoke(&["--config"]);
        assert!(output.text.contains("1337"));
    }

    #[test]
    fn audio_assets_are_all_present_in_the_web_build() {
        let output = invoke(&["--audio-assets"]);
        assert!(
            !output.text.contains("!!"),
            "missing assets:\n{}",
            output.text
        );
        assert!(output.text.ends_with("the web build's public/audio directory is used directly"));
    }

    #[test]
    fn spawn_position_matches_the_controller() {
        use liminal_sim::parkour::SPAWN_POSITION;

        assert_eq!(SPAWN_POSITION.z, 2.35);
    }
}
