//! # liminal-library-cli
//!
//! The dependency-free command layer shared by both binaries of the edition:
//! [`cli`] parses arguments, [`report`] formats every line the tool prints. It has
//! no dependencies at all, so the headless build works offline and every printed
//! string is covered by tests.
//!
//! The graphical client (`crates/liminal-game`) reuses this crate for its
//! `--selftest`, `--bench`, `--dump`, `--config` and `--audio-assets` commands.

#![allow(missing_docs)]

pub mod cli;
pub mod report;

pub use cli::{parse, usage, Command, Invocation};
pub use report::Output;

/// Audio files the renderer expects, taken from the tested cue table.
pub fn audio_assets() -> String {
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


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audio_assets_are_all_present_in_the_web_build() {
        let text = audio_assets();
        assert!(!text.contains("!!"), "missing assets:\n{text}");
        assert!(text.ends_with("the web build's public/audio directory is used directly"));
    }
}
