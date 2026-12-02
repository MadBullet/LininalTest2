//! # LiminalLibrary — the game
//!
//! This is the binary that ships in `LiminalLibraryRust_<version>_win64.zip`.
//!
//! Differences from the headless `liminal-library` binary in the same crate:
//!
//! * **No console window on Windows** (`windows_subsystem = "windows"`). Double
//!   clicking the exe must open the game, never a flashing command prompt.
//! * **The game starts by default.** No `--game` flag is required; the flag is
//!   still accepted for compatibility with the docs.
//! * **Failures are visible.** A GUI binary has no console to print to, so a panic
//!   or a graphics error is shown in a native message box (and written to
//!   `liminal-rust.log` next to the exe) instead of vanishing silently.
//!
//! Headless diagnostics live in the sibling `liminal-library` binary:
//!
//! ```text
//! liminal-library --selftest
//! liminal-library --bench --trace
//! ```

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[path = "app.rs"]
mod app;

use liminal_library_cli::cli;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    // `--help`/`-h`/`-V` and any explicit headless command are documented to run
    // without a window; without a console they would print into the void, so they
    // open the log file instead.
    let wants_text_output = args
        .iter()
        .any(|arg| matches!(arg.as_str(), "-h" | "--help" | "-V" | "--version" | "--config" | "--audio-assets"));

    let invocation = match cli::parse(args.clone()) {
        Ok(invocation) => invocation,
        Err(message) => {
            fatal(&format!(
                "Не удалось разобрать аргументы командной строки:\n\n{message}",
                message = message
            ));
            return;
        }
    };

    if wants_text_output {
        let text = match &invocation.command {
            cli::Command::Help => cli::usage().to_string(),
            cli::Command::Version => format!(
                "{}\n\nGUI build (LiminalLibrary.exe).\nFor --selftest/--bench use liminal-library.exe.",
                liminal_render::about()
            ),
            cli::Command::Config => liminal_library_cli::report::config_text(&invocation.config),
            cli::Command::AudioAssets => liminal_library_cli::audio_assets(),
            _ => cli::usage().to_string(),
        };
        show_text(&text);
        return;
    }

    // Default: play.
    let asset_root = args
        .iter()
        .position(|arg| arg == "--assets")
        .and_then(|index| args.get(index + 1))
        .cloned();

    install_panic_hook();
    append_log(&format!(
        "--- LiminalLibrary {} starting (seed {}, fullscreen {}, assets {:?}) ---",
        liminal_render::VERSION,
        invocation.config.seed,
        args.iter().any(|arg| arg == "--fullscreen"),
        asset_root,
    ));

    append_log("initialising Bevy (window + renderer)...");
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        app::run(app::AppOptions {
            config: invocation.config,
            fullscreen: args.iter().any(|arg| arg == "--fullscreen"),
            asset_root,
        })
    }));

    match result {
        Ok(()) => append_log("window closed, exiting normally"),
        Err(_) => {
            // The panic hook already logged the details and showed the dialog.
            append_log("startup failed; see the panic message above");
        }
    }
}

fn log_path() -> std::path::PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.to_path_buf()))
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("liminal-rust.log")
}

fn append_log(message: &str) {
    use std::io::Write;
    let path = log_path();
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(file, "{message}");
    }
}

fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        let text = format!("panic: {info}");
        append_log(&text);
        // eprintln! is a no-op without a console; the message box is what the player
        // actually sees. Bevy's own error handling goes through the same path.
        show_error(&format!(
            "Liminal Library Dream аварийно завершилась.\n\n{info}\n\n\
             Подробности записаны в liminal-rust.log рядом с .exe.\n\
             Если проблема повторяется, пришлите этот файл."
        ));
    }));
}

fn fatal(message: &str) {
    append_log(message);
    show_error(message);
}

#[cfg(windows)]
fn show_error(message: &str) {
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;

    // MessageBoxW from user32.dll: no extra crate needed for a blocking dialog.
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, utype: u32) -> i32;
    }
    const MB_ICONERROR: u32 = 0x0000_0010;
    const MB_OK: u32 = 0x0000_0000;

    let text: Vec<u16> = OsStr::new(message).encode_wide().chain(once(0)).collect();
    let caption: Vec<u16> = OsStr::new("Liminal Library Dream")
        .encode_wide()
        .chain(once(0))
        .collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            MB_ICONERROR | MB_OK,
        );
    }
}

#[cfg(not(windows))]
fn show_error(message: &str) {
    eprintln!("{message}");
}

/// Text output from a windowless binary: goes to stdout when a console is attached
/// (e.g. `LiminalLibrary.exe --version` from cmd) and always to `liminal-rust.log`.
/// No message box -- that would block scripted/automated runs forever.
fn show_text(text: &str) {
    println!("{text}");
    append_log(text);
}
