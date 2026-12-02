//! Argument parsing for the headless binary.
//!
//! Deliberately dependency-free (no `clap`): the whole edition must build with
//! nothing but the standard library, so the parser is hand written and tested.

use liminal_sim::config::GameConfig;

/// What the binary should do.
#[derive(Debug, Clone, PartialEq)]
pub enum Command {
    /// Print usage and exit.
    Help,
    /// Print version/edition banner and exit.
    Version,
    /// Run the deterministic parkour self-test and print a report.
    SelfTest { seconds: f32 },
    /// Run a headless benchmark/trace of the simulation.
    Bench { seconds: f32, trace: bool },
    /// Describe the world at a coordinate (defaults to the entrance hall).
    Dump { cx: i32, cz: i32, tier: i32 },
    /// List the audio assets the renderer expects in `public/audio`.
    AudioAssets,
    /// Print the resolved configuration.
    Config,
}

/// Fully parsed invocation.
#[derive(Debug, Clone)]
pub struct Invocation {
    pub command: Command,
    pub config: GameConfig,
    /// Emit machine-readable JSON instead of a human report.
    pub json: bool,
    /// Windowed client: start borderless fullscreen.
    pub fullscreen: bool,
    /// Windowed client: explicit asset root (folder containing `audio/`).
    pub asset_root: Option<String>,
}

const USAGE: &str = "\
Liminal Library Dream — 0.1 Rust Edition (library only)

USAGE:
    liminal-library [COMMAND] [OPTIONS]

COMMANDS
    (none)            same as --selftest
    --selftest        determinism + parkour smoke test (default 8 s)
    --bench           simulate for N seconds on N threads and print throughput
    --dump [CELL]     describe one chunk; CELL is cx,cz,tier (default 0,0,0)
    --audio-assets    list audio files the renderer expects under public/audio
    --config          print the resolved configuration
    -h, --help        show this help
    -V, --version     print version, edition and rustc-style build info

GRAPHICAL CLIENT
    LiminalLibrary.exe (no console window) starts the game directly.
    --fullscreen          start borderless fullscreen
    --assets <dir>        folder containing audio/ (default: next to the exe)

OPTIONS
    --seed <u32>          world seed              (default 1337)
    --threads <n>         chunk worker threads    (0 = auto/detect, default auto)
    --seconds <f32>       duration for --selftest/--bench (default 8)
    --render-distance <n> chunk radius 1..=8      (default 4)
    --name <name>         player name             (default Reader)
    --trace               print a state line every second during --bench
    --json                machine-readable output for --selftest/--bench
";

/// Parse process arguments (excluding argv[0]).
pub fn parse<I, S>(args: I) -> Result<Invocation, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let args: Vec<String> = args.into_iter().map(Into::into).collect();
    let mut config = GameConfig::default();
    let mut command: Option<Command> = None;
    let mut seconds: f32 = 8.0;
    let mut trace = false;
    let mut json = false;
    let mut dump_cell: Option<(i32, i32, i32)> = None;
    let mut fullscreen = false;
    let mut asset_root: Option<String> = None;

    let mut index = 0;
    while index < args.len() {
        let arg = args[index].as_str();
        index += 1;
        match arg {
            "-h" | "--help" => command = Some(Command::Help),
            "-V" | "--version" => command = Some(Command::Version),
            "--selftest" => command = Some(Command::SelfTest { seconds }),
            "--bench" => command = Some(Command::Bench { seconds, trace }),
            "--dump" => {
                command = Some(Command::Dump {
                    cx: 0,
                    cz: 0,
                    tier: 0,
                })
            }
            "--audio-assets" => command = Some(Command::AudioAssets),
            "--config" => command = Some(Command::Config),
            "--fullscreen" => fullscreen = true,
            "--assets" => {
                asset_root = Some(next(&args, &mut index, "--assets")?);
            }
            "--trace" => trace = true,
            "--json" => json = true,
            "--seed" => {
                let value = next(&args, &mut index, "--seed")?;
                config.seed = value
                    .parse()
                    .map_err(|_| format!("--seed expects a u32, got `{value}`"))?;
            }
            "--threads" => {
                let value = next(&args, &mut index, "--threads")?;
                let count: usize = value
                    .parse()
                    .map_err(|_| format!("--threads expects a number, got `{value}`"))?;
                config.threads = if count == 0 {
                    liminal_sim::config::ThreadBudget::detect()
                } else {
                    liminal_sim::config::ThreadBudget::from_cpu_count(count)
                };
            }
            "--seconds" => {
                let value = next(&args, &mut index, "--seconds")?;
                seconds = value
                    .parse()
                    .map_err(|_| format!("--seconds expects a number, got `{value}`"))?;
                if !(0.1..=600.0).contains(&seconds) {
                    return Err(format!("--seconds must be within 0.1..=600, got {seconds}"));
                }
            }
            "--render-distance" => {
                let value = next(&args, &mut index, "--render-distance")?;
                let distance: i32 = value
                    .parse()
                    .map_err(|_| format!("--render-distance expects an integer, got `{value}`"))?;
                config.render_distance = distance.clamp(1, 8);
            }
            "--name" => {
                config.player_name = next(&args, &mut index, "--name")?;
            }
            // Optional numeric argument after --dump.
            other if other.starts_with("--") => {
                return Err(format!("unknown option `{other}` (try --help)"))
            }
            other => {
                // Positional: `--dump` cell, or an error.
                if matches!(command, Some(Command::Dump { .. })) {
                    let parts: Vec<&str> = other.split(',').collect();
                    if parts.len() != 3 {
                        return Err(format!(
                            "--dump expects cx,cz,tier (e.g. 0,0,0), got `{other}`"
                        ));
                    }
                    let mut numbers = [0i32; 3];
                    for (slot, text) in numbers.iter_mut().zip(parts) {
                        *slot = text
                            .trim()
                            .parse()
                            .map_err(|_| format!("--dump expects integers, got `{text}`"))?;
                    }
                    dump_cell = Some((numbers[0], numbers[1], numbers[2]));
                } else {
                    return Err(format!("unexpected argument `{other}` (try --help)"));
                }
            }
        }
    }

    // Re-resolve commands that carry late-parsed options.
    let command = match command {
        None => Command::SelfTest { seconds },
        Some(Command::SelfTest { .. }) => Command::SelfTest { seconds },
        Some(Command::Bench { .. }) => Command::Bench { seconds, trace },
        Some(Command::Dump { .. }) => {
            let (cx, cz, tier) = dump_cell.unwrap_or((0, 0, 0));
            Command::Dump { cx, cz, tier }
        }
        Some(other) => other,
    };

    Ok(Invocation {
        command,
        config,
        json,
        fullscreen,
        asset_root,
    })
}

fn next(args: &[String], index: &mut usize, flag: &str) -> Result<String, String> {
    if *index >= args.len() {
        return Err(format!("{flag} requires a value"));
    }
    let value = args[*index].clone();
    *index += 1;
    Ok(value)
}

/// Usage text (also printed by `--help`).
pub fn usage() -> &'static str {
    USAGE
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_ok(args: &[&str]) -> Invocation {
        parse(args.iter().copied()).expect("should parse")
    }

    #[test]
    fn defaults_to_a_self_test() {
        let invocation = parse_ok(&[]);
        assert_eq!(invocation.command, Command::SelfTest { seconds: 8.0 });
        assert_eq!(invocation.config.seed, 1337);
    }

    #[test]
    fn seed_and_threads_are_parsed() {
        // `--threads` means "pretend the machine has N cores"; the budget keeps a
        // core for the sim loop, so 4 cores is 2 chunk workers (4 - 2 reserved).
        let invocation = parse_ok(&["--seed", "42", "--threads", "4", "--selftest"]);
        assert_eq!(invocation.config.seed, 42);
        assert_eq!(
            invocation.config.threads,
            liminal_sim::config::ThreadBudget::from_cpu_count(4)
        );
        assert_eq!(invocation.config.threads.chunk_workers, 2);
    }

    #[test]
    fn zero_threads_means_auto_detect() {
        let invocation = parse_ok(&["--threads", "0"]);
        assert_eq!(
            invocation.config.threads,
            liminal_sim::config::ThreadBudget::detect()
        );
    }

    #[test]
    fn thread_count_is_capped() {
        let invocation = parse_ok(&["--threads", "512"]);
        assert_eq!(
            invocation.config.threads.chunk_workers,
            liminal_sim::config::MAX_CHUNK_WORKERS
        );
    }

    #[test]
    fn single_core_still_gets_one_worker() {
        let invocation = parse_ok(&["--threads", "1"]);
        assert_eq!(invocation.config.threads.chunk_workers, 1);
    }

    #[test]
    fn seconds_apply_to_selftest_and_bench() {
        assert_eq!(
            parse_ok(&["--seconds", "2.5"]).command,
            Command::SelfTest { seconds: 2.5 }
        );
        assert_eq!(
            parse_ok(&["--bench", "--seconds", "12"]).command,
            Command::Bench {
                seconds: 12.0,
                trace: false
            }
        );
    }

    #[test]
    fn trace_flag_reaches_bench() {
        assert_eq!(
            parse_ok(&["--bench", "--trace"]).command,
            Command::Bench {
                seconds: 8.0,
                trace: true
            }
        );
    }

    #[test]
    fn dump_parses_a_cell() {
        assert_eq!(
            parse_ok(&["--dump", "1,-2,3"]).command,
            Command::Dump {
                cx: 1,
                cz: -2,
                tier: 3
            }
        );
        assert_eq!(
            parse_ok(&["--dump"]).command,
            Command::Dump {
                cx: 0,
                cz: 0,
                tier: 0
            }
        );
    }

    #[test]
    fn fullscreen_and_assets_are_client_flags() {
        let invocation = parse_ok(&["--fullscreen", "--assets", "/opt/game"]);
        assert!(invocation.fullscreen);
        assert_eq!(invocation.asset_root.as_deref(), Some("/opt/game"));
        // Neither flag changes the command: the game still starts by default.
        assert_eq!(invocation.command, Command::SelfTest { seconds: 8.0 });
        // And they must not be required.
        let plain = parse_ok(&[]);
        assert!(!plain.fullscreen);
        assert!(plain.asset_root.is_none());
    }

    #[test]
    fn assets_requires_a_value() {
        assert!(parse(["--assets"]).unwrap_err().contains("requires a value"));
    }

    #[test]
    fn render_distance_is_clamped() {
        assert_eq!(parse_ok(&["--render-distance", "99"]).config.render_distance, 8);
        assert_eq!(parse_ok(&["--render-distance", "0"]).config.render_distance, 1);
    }

    #[test]
    fn name_is_parsed() {
        assert_eq!(parse_ok(&["--name", "bo"]).config.player_name, "bo");
    }

    #[test]
    fn help_and_version_win() {
        assert_eq!(parse_ok(&["--help"]).command, Command::Help);
        assert_eq!(parse_ok(&["-h"]).command, Command::Help);
        assert_eq!(parse_ok(&["-V"]).command, Command::Version);
    }

    #[test]
    fn bad_input_is_rejected_with_a_message() {
        assert!(parse(["--nope"]).unwrap_err().contains("unknown option"));
        assert!(parse(["--seed", "abc"]).unwrap_err().contains("u32"));
        assert!(parse(["--seed"]).unwrap_err().contains("requires a value"));
        assert!(parse(["--seconds", "0"]).unwrap_err().contains("0.1"));
        assert!(parse(["--dump", "1,2"]).unwrap_err().contains("cx,cz,tier"));
        assert!(parse(["1,2,3"]).unwrap_err().contains("unexpected argument"));
    }

    #[test]
    fn usage_lists_every_flag() {
        let text = usage();
        for flag in ["--selftest", "--bench", "--dump", "--seed", "--threads", "--help"] {
            assert!(text.contains(flag), "usage must document {flag}");
        }
    }
}
