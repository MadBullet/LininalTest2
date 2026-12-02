# Liminal Library Dream — 0.1.AR Rust Edition

Windows x64 build of the Rust edition, published under its own version line **0.1.AR**
(tag `rust-v0.1.AR`) so it never collides with the web build's `v1.2.9` release.

This is the **first playable Rust build**: the whole simulation is a faithful port of the
TypeScript original, while the renderer is a new Bevy 0.14 client rather than a
line-by-line port of the three.js scene.

## Download

`LiminalLibraryRust_0.1.AR_win64.zip` contains:

| File | Contents |
| --- | --- |
| `LiminalLibraryRust.exe` | **the game** — double-click it |
| `liminal-library.exe` | headless diagnostics (`--selftest`, `--bench`, ...) |
| `audio/` | the original soundtrack/SFX, loaded directly from this folder |
| `README.txt` | controls and headless commands |
| `THIRD_PARTY_NOTICES.txt` | licences |
| `VERSION` | `0.1.AR` |
| `selftest.txt` | output of the build's own `--selftest` run |

Unzip anywhere and run `LiminalLibraryRust.exe`. No installer, no runtime, no
.NET/Visual C++ redistributable — a single statically linked Rust binary.

## If the game does not start

The game window opens without a console window. If anything goes wrong you get a
native error dialog **and** a `liminal-rust.log` file next to the exe with the full
Rust backtrace — please send that file. The dialogue covers the common cases:

* *"Graphics adapter not found"* — the GPU does not expose Vulkan/DX12 (very old
  hardware, a remote-desktop session, or a VM without GPU passthrough).
* Audio: if there is no usable output device the game still starts, silently.
* The window opens but is black for a few seconds: the archive is generated on a
  thread pool; a full tier can take a moment on a slow disk.

## Controls

`WASD`/arrows move · mouse looks · `Shift` sprint · `Space` jump (hold in the air over a
springboard prop to launch upward) · `Ctrl`/`C` crouch → slide → landing roll · `E`
forward springboard · `Q` wallrun quickturn · `F` flashlight · `V` push-to-talk · `R`
return to the entrance · `F3` debug overlay · `Esc` release cursor, click to recapture.

## What is ported

* **Parkour, 1:1 with the TS controller** — walk/sprint acceleration ramp, head bob
  (0.042 walk / 0.066 sprint), jump nod, crouch with `canStandUp` clearance checks,
  slide (entry at ≥ 4.9 m/s while sprinting, speed `min(8.35, max(speed·1.15, 7.45))`),
  landing roll (0.56 s, survives ≤ 20.5 m drops), mantle, horizontal and vertical
  wallrun with quickturn, upward/forward springboards (11.85 m/s / 11.6 m/s), fatal
  falls past 13.8 m with blackout + respawn, dynamic FOV and camera roll.
* **The archive** — 16.8 m chunks on a 2.1 m cell grid, tiers every 30 m, shelves,
  books and plaques generated from the original hash functions (bit-exact with the
  TypeScript `Math.imul` noise), coffered ceilings with a collider slab, continuous
  ceiling-breach columns, streamed generation on a thread pool.
* **Co-op plumbing and voice** — 20 Hz state replication, interpolation, room codes,
  host migration, 16 kHz push-to-talk voice pipeline with a 500 ms jitter buffer and
  distance panning. The message model is complete; the network transport is not part of
  0.1 (the build is single-player).
* **Audio** — every parkour event mapped to the original samples (footsteps per
  surface, sliding, rolling, mantles, springboards, wall steps, landings scaled by
  impact).

## Headless modes (no window needed)

```bat
liminal-library.exe --selftest          :: 8 s parkour smoke test, PASS/FAIL
liminal-library.exe --selftest --json   :: machine-readable
liminal-library.exe --bench --trace     :: throughput + per-second trace
liminal-library.exe --dump 0,0,0        :: inspect one generated chunk
liminal-library.exe --config            :: resolved settings
liminal-library.exe --audio-assets      :: verify the audio folder
```

Exit codes: `0` healthy, `1` self-test failed, `2` bad arguments.

The game binary takes the same flags for flipping settings (`--seed 42`,
`--fullscreen`, `--assets <dir>`) and prints them to `liminal-rust.log`; it never
opens a console, so run `liminal-library.exe` when you want output on the terminal.

## Changes since the previous upload of this tag

* **Fixed the crash that closed the window immediately.** The camera was spawned with
  `Tonemapping` and `Exposure` as extra components, but Bevy 0.14's `Camera3dBundle`
  already contains both — Bevy panics on duplicate components, so the process aborted
  on the first frame. The values are now set inside the bundle, and a new CI test spans
  every bundle the game builds (camera, lights, meshes, markers) in a bare `World`, so
  this class of bug cannot ship again: it is not a compile error.
* Corrected the directional light rotation (tilt/spin instead of rolling the horizon).


* **The exe now actually plays.** The first upload accidentally shipped the headless
  runner: double-clicking it did nothing (its default action is a self-test that
  prints a report and exits). The archive now contains two binaries, and the game is
  `LiminalLibraryRust.exe` — a windowed build with no console at all.
* Errors are reported: a panic or a graphics failure shows a dialog and is written to
  `liminal-rust.log`, instead of the process vanishing.
* `--version` / `--help` print to the log instead of opening a blocking dialog.
* CI verifies the executable's PE subsystem, so a console build cannot ship again.

## Known limitations of 0.1

* Graphics require a Vulkan/DX12 driver; on very old GPUs the window may stay black.
* Single-player only: the co-op transport is modelled but not wired to sockets.
* Only the archive location/theme is implemented; the other themes of the web build
  are not ported yet.
* The visual language is approximate: box geometry with baked AO, one flashlight
  spotlight, bloom and ACES tone mapping — not the full three.js post stack.

Feedback on frame rate, control feel and anything that looks wrong is very welcome —
please include your GPU model and the output of `--bench`.
