//! Headless command runner for the graphical crate.
//!
//! Kept as a separate binary target (`liminal-library`) so the packaged client can
//! be smoke-tested on a CI runner without a display:
//!
//! ```text
//! liminal-library --selftest --json
//! liminal-library --bench --seconds 5
//! ```
//!
//! The *game* is the `LiminalLibrary` binary (`src/main.rs`), which has no console
//! window on Windows and starts the Bevy app by default.

#[path = "app.rs"]
mod app;

use std::io::Write;
use std::time::Instant;

use liminal_library_cli::{cli, report};
use liminal_sim::config::GameConfig;
use liminal_sim::parkour::PlayerInput;
use liminal_sim::sim::{run_selftest, Simulation};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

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

/// Headless command execution.
pub fn execute(invocation: &cli::Invocation) -> report::Output {
    match &invocation.command {
        cli::Command::Help => report::Output::ok(cli::usage()),
        cli::Command::Version => report::Output::ok(format!(
            "{}\nbuild profile {}",
            liminal_render::about(),
            if cfg!(debug_assertions) { "debug" } else { "release" },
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
