//! # liminal-library (headless)
//!
//! The dependency-free binary of the 0.1 Rust Edition. It runs the simulation
//! without a GPU, a window or a network:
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
//! The graphical client lives in the separate `crates/liminal-game` crate, which
//! needs Bevy (and therefore crates.io access) to build.

use std::io::Write;
use std::time::Instant;

use liminal_library_cli::{cli, report};
use liminal_sim::config::GameConfig;
use liminal_sim::parkour::PlayerInput;
use liminal_sim::sim::{run_selftest, Simulation};

/// Run an already-parsed invocation.
pub fn execute(invocation: &cli::Invocation) -> report::Output {
    match &invocation.command {
        cli::Command::Help => report::Output::ok(cli::usage()),
        cli::Command::Version => report::Output::ok(format!(
            "{}\nbuild profile {}",
            liminal_render::about(),
            if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            },
        )),
        cli::Command::Config => report::Output::ok(report::config_text(&invocation.config)),
        cli::Command::AudioAssets => report::Output::ok(liminal_library_cli::audio_assets()),
        cli::Command::Dump { cx, cz, tier } => report::Output::ok(report::dump_text(
            invocation.config.seed,
            liminal_sim::world::ChunkKey::new(*cx, *cz, *tier),
        )),
        cli::Command::SelfTest { seconds } => {
            let report = run_selftest(invocation.config.clone(), *seconds);
            let text = if invocation.json {
                report::selftest_json(&invocation.config, &report)
            } else {
                report::selftest_text(&report)
            };
            report::Output {
                text,
                exit_code: if report.is_healthy() { 0 } else { 1 },
            }
        }
        cli::Command::Bench { seconds, trace } => {
            bench(&invocation.config, *seconds, *trace, invocation.json)
        }
    }
}

fn bench(config: &GameConfig, seconds: f32, trace: bool, json: bool) -> report::Output {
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
            trace_log.push_str(&report::trace_line(elapsed, simulation.stats()));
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
    report::Output::ok(text)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    if args.iter().any(|arg| arg == "--game") {
        eprintln!(
            "error: this is the headless binary; the graphical client is a separate build.\n\
             \n\
             Build it with the CI workflow (.github/workflows/rust-windows.yml) or locally:\n\
             cd rust/crates/liminal-game && cargo run --release -- --game\n\
             \n\
             Meanwhile `liminal-library --selftest` exercises the same simulation."
        );
        std::process::exit(3);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn invoke(args: &[&str]) -> report::Output {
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
    fn version_reports_the_edition_and_build_profile() {
        let output = invoke(&["--version"]);
        assert!(output.text.contains("0.1 Rust Edition"));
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
}
