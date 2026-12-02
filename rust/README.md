# Liminal Library Dream — 0.1 Rust Edition (library only)

A Rust port of the browser game *Liminal Library Dream* (v1.2.9). The repository root
still contains the original TypeScript/three.js build (untouched, `npm test` →
128/128 passing); this directory is the Rust edition.

```
rust/
├── Cargo.toml                     workspace (resolver 2) — fully offline, no deps
├── rust-toolchain.toml            pinned toolchain
├── VERSION                        0.1.0
└── crates/
    ├── liminal-sim/               headless deterministic simulation — NO dependencies
    ├── liminal-render/            render data (meshes, palette, rigs, cues) — NO dependencies
    ├── liminal-cli/               argument parsing + report formatting — NO dependencies
    ├── liminal-library/           headless binary (the offline workspace ends here)
    └── liminal-game/              SEPARATE workspace: Bevy 0.14 client → .exe
```

Two workspaces on purpose: `rust/` has zero external dependencies, so it builds and
tests with no network (`cargo test --workspace --offline`). `rust/crates/liminal-game`
is its own workspace and is the only thing that needs crates.io, because it is the only
part that depends on Bevy. That keeps CI honest: the simulation is proven offline, and
the shell is compiled on a Windows runner (see [Windows build](#windows-build-github-actions)).

**Status of this edition: 0.1 — library only.** The simulation core is complete,
dependency-free, deterministic and covered by tests. The Bevy presentation layer is
written but *not compile-verified* (see [What is and is not verified](#what-is-and-is-not-verified)).

---

## Quick start

The workspace builds with **nothing but the Rust toolchain** — no crates.io access,
no system libraries, no GPU, no window:

```bash
cd rust
cargo test --workspace      # 106 tests, no network needed
cargo run -p liminal-library -- --selftest
```

Expected output:

```
self-test: 8.0s simulated, 959 fixed steps
  start   x 0.0  y 0.00  z 2.35
  final   x 2.73  y 0.96  z -43.40
  travelled 45.83 m, peak speed 7.60 m/s
  events  wallruns 0  mantles 1  springboards 0  rolls 0
  deaths  0
  chunks  154 loaded via 1 worker thread(s)
  verdict PASS
```

The self-test is deterministic: repeated runs print byte-identical numbers (the only
non-deterministic figure is `--bench`'s wall clock).

Exit code `0` = healthy, `1` = the controller failed its smoke test, `2` = bad
arguments, `3` = `--game` requested but the binary was built without Bevy.

## Commands

| Command | What it does |
| --- | --- |
| `liminal-library` | same as `--selftest` (8 s sprint/jump run from the entrance hall) |
| `--selftest [--seconds N] [--json]` | determinism + parkour smoke test; `PASS`/`FAIL` verdict |
| `--bench [--seconds N] [--trace] [--json]` | simulate at 60 fps, print throughput, ×realtime, chunk stats; `--trace` prints one state line per simulated second |
| `--dump [cx,cz,tier]` | describe a generated chunk: box/collider/lamp/book counts, vertical span, per-surface counts, mesh size |
| `--audio-assets` | check every audio cue the renderer needs against `public/audio` |
| `--config` | resolved configuration (seed, threads, ports, voice, sensitivity, fog) |
| `-h/--help`, `-V/--version` | usage / edition + build info |

Options: `--seed <u32>` (default 1337), `--threads <n>` (0 = auto-detect; n = pretend
the machine has n cores), `--seconds <f32>`, `--render-distance <n>` (1..8), `--name <s>`,
`--json`.

`--threads` semantics: the value is the *CPU count* to plan against, not the raw worker
count. `ThreadBudget` keeps cores free for the loop and audio, so
`--threads 4` → 2 chunk workers, `--threads 1` → 1 chunk worker, and the result is
capped at `MAX_CHUNK_WORKERS` (16).

## What is ported

### `liminal-sim` — the whole game logic, dependency-free

| Module | Contents |
| --- | --- |
| `math` | `Vec2`/`Vec3`, `Aabb`, scalar helpers (no `glam`) |
| `noise` | bit-exact `hash2i`/`hash3i` (`Math.imul` port), `Mulberry32`, `value_noise_2d`, `fbm_2d` |
| `config` | `GameConfig`, `ThreadBudget` (auto-detect, cap, reserve), `SessionMode` |
| `physics` | surface/collider types, AABB sweep resolution, vertical resolve with landing impact |
| `parkour` | the full `PlayerController`: walk/sprint ramp, crouch, `canStandUp`, slide (entry rules, speed clamp, `Slide` event), landing roll, mantle, horizontal/vertical wallrun, springboard (up + forward), quickturn, fatal fall + respawn, head bob, dynamic FOV, camera roll, animation state machine |
| `world` | analytic archive generator: 2.1 m cells × 8 = 16.8 m chunks, tiers every 30 m, shelves, books, plaques, lamps, coffered ceiling + slab collider, continuous `is_ceiling_breach`, streamed `World` with `desired_chunks`/`evict_far`/collider queries |
| `coop` | `CharacterArchetype` palette, `PeerState` interpolation, 20 Hz state replication, room codes, slot allocation, host migration, SFX/voice message types, `spatial_gain_and_pan` (`(1 − d/26)²`, pan ±0.65) |
| `voice` | 48/44.1 kHz → 16 kHz linear resampler, 320-sample PCM16 frames, 500 ms jitter buffer, `VoiceMixer::fill_stereo`, push-to-talk gate, RMS metering |
| `sim` | 120 Hz fixed timestep with accumulator clamp, chunk worker pool (std threads + mpsc + atomic counter), stats, event stream, `run_selftest` |

Deliberate design points:

* **No dependencies at all.** No `glam`, no `serde`, no `tokio`. The deterministic core
  must be verifiable anywhere, which is also what let it be written without crates.io.
* **Bit-exact noise.** `hash2i`/`hash3i` reproduce the TypeScript (`Math.imul`) results
  exactly; four golden fixtures per function guard that.
* **Generation is a pure function** of `(seed, cx, cz, tier)`, so chunks can be built in
  any order on any thread and the result is identical.
* **The physics uses the same numbers as the TS original** (`WALK_SPEED`, sprint ramp
  0.65/s, slide `min(8.35, max(speed·1.15, 7.45))`, `FATAL_FALL_HEIGHT 13.8`,
  `SPRINGBOARD_UP_VELOCITY 11.85`, bob amplitude 0.042/0.066 …).

### `liminal-render` — render data (Bevy-free)

Compiled and tested with no dependencies and no GPU:

| Module | Contents |
| --- | --- |
| `mesh` | chunk → mesh builder: 6 quads per box with baked vertical AO, per-book coloured spines, separate emissive mesh for lamps, `ChunkMesh::append` for merging |
| `palette` | archive palette (`WorldThemes.ts`), sRGB→linear conversion, flashlight cone (85 000 lm, 48 m, 0.20/0.46 rad), post stack values |
| `avatar` | remote reader rig from `CharacterModel.ts`: torso/hood/mask/arms/legs/satchel/lantern, per-`AnimState` pose (roll spins a full turn), `AnimClock` |
| `input` | key → `PlayerInput` mapping with hold/press distinction, mouse look scaling, one-shot flags |
| `audio` | event → `Sound` cue mapping; every path verified to exist in `public/audio` |
| `hud` | stats/player/headroom lines, FPS smoothing, roster, PCM16 decode + voice bar, title card |

### `liminal-cli` + `liminal-library`

`liminal-cli` is the shared command layer: a hand-written argument parser (no `clap`),
report formatting with JSON output, and the audio-asset audit. `liminal-library` is the
headless binary built on it; it also explains how to get the graphical build when
`--game` is passed.

### `liminal-game` — the Bevy client (separate workspace)

`app.rs` contains the ECS shell: window, camera + bloom + exposure, flashlight
spotlight glued to the eye, chunk mesh upload/despawn, lamp point lights, avatar
spawning from the shared unit cube, spatial audio playback and HUD text.

The crate builds **two binaries**, on purpose:

| Binary | What it is |
| --- | --- |
| `LiminalLibrary.exe` | **the game**. `windows_subsystem = "windows"`, so no console window; running it without arguments starts the game. Takes `--seed N`, `--fullscreen`, `--assets <dir>`, and `--help`/`--version`/`--config`/`--audio-assets` (which print to `liminal-rust.log`, since there is no console). |
| `liminal-library.exe` | headless runner: `--selftest`, `--bench`, `--dump`, `--config`, `--audio-assets`. This is what CI smoke-tests. |

A GUI binary has nowhere to print, so every failure path is made visible: a panic is
written to `liminal-rust.log` next to the executable *and* shown in a native message
box, and a startup banner (version, seed, asset root, fullscreen) is appended to the
same log so a player's report is actionable. Never launch the GUI binary from a script
or CI -- a message box would block forever; check the PE subsystem instead.

## What is and is not verified

Verified here, offline, on every `cargo test`:

* 106 unit tests across the four offline crates (41 sim + 35 render + 22 CLI-lib + 8 CLI-bin).
* Golden noise fixtures against the TypeScript values.
* Chunk generation invariants (ceiling slab present in every chunk, boundary collider
  queries, books/plaques/lamps emitted, mesh indices in range).
* Controller behaviour via probes: walk 100 % grounded, sprint ~86 % grounded (step
  lips), crouch/strafe 100 %, fatal-fall respawn, slide entry window, `canStandUp`.
* Every audio cue path exists in `public/audio` (23 cues, `--audio-assets` reports 0
  missing).
* CLI: parsing, JSON shape, exit codes, `--dump` matching the generator.

**Not verified locally:** `crates/liminal-game` has not been compiled here — this
environment has no crates.io access. It was written against the Bevy 0.14 sources
(bundles, `Mesh::new` + `RenderAssetUsages`, `PlaybackSettings::with_spatial`,
`JustifyText`, `Projection::Perspective`, `Exposure`, `AmbientLight` fields, light
intensity units) and hand-checked. The first real compile is the Windows workflow
below, which also smoke-tests the built `.exe` headlessly before packaging.

## Windows build (GitHub Actions)

`.github/workflows/rust-windows.yml` builds the graphical client on `windows-latest`
and produces `LiminalLibraryRust_<version>_win64.zip` (exe + `audio/` + notices), plus a
raw `.exe` artifact. It runs on every push that touches `rust/`, on tags matching
`rust-v*`, and on demand.

**Download:** [release `rust-v0.1.AR`](../../releases/tag/rust-v0.1.AR) —
`LiminalLibraryRust_0.1.AR_win64.zip` (exe + `audio/` + notices), built by CI on
`windows-latest`.

Versioning: the edition has its own line, **0.1.AR**, tagged `rust-v0.1.AR`, so it never
collides with the web build's `v1.2.9` releases. Cargo keeps semver (`0.1.0`) because
`0.1.AR` is not valid semver; everything user-facing says `0.1.AR`.

To rebuild: **Actions → “Rust 0.1 Edition — Windows build” → Run workflow** (tick
`make_release` to publish a release), or

```bash
git tag rust-v0.1.AR && git push origin rust-v0.1.AR
```

The workflow runs three jobs: offline `cargo test --workspace` (no network), a Linux
`cargo check` of the Bevy crate (fast API feedback), then the Windows release build. That
job smoke-tests `liminal-library.exe` with `--selftest` and asserts that
`LiminalLibrary.exe` has **PE subsystem 2** (`WINDOWS_GUI`), i.e. that the shipped game
really is a windowed build and can never again regress into a console binary that flashes
and exits. Each check reports as its own annotation, so a failure is readable straight
from the checks API. If a build fails, its compiler log is committed to `.ci-logs/` so it
can be read from any clone.

Building the client locally:

```bash
cd rust/crates/liminal-game
cargo run --release --bin LiminalLibrary -- --seed 1337 --assets ../../../public
```

`--assets` points the asset root at a folder containing `audio/`; it defaults to
`<repo>/public` during development and is set to the folder next to the exe in the
packaged build.

Controls (matching the TS original): `WASD`/arrows move, mouse looks, `Shift` sprint,
`Space` jump (hold in the air over a springboard prop for the upward springboard),
`Ctrl`/`C` crouch → slide → landing roll, `E` forward springboard, `Q` wallrun
quickturn, `F` flashlight, `V` push-to-talk, `R` return to entrance, `F3` cycles the
debug overlay, `Esc` releases the cursor, click re-captures it.

## Toolchain notes

* `rust-toolchain.toml` pins the edition's toolchain. Any stable ≥ 1.80 works.
* `rust/crates/liminal-game` is excluded from the offline workspace and has its own
  `Cargo.lock`; it is the only crate that downloads anything.
* The workspace has **no external dependencies**, so `cargo build --offline` and
  `cargo test --offline` succeed in a bare container.
* `cargo build` and `cargo test` emit zero warnings.

## Relationship to the TypeScript build

The web game in the repository root is unchanged and remains the reference
implementation: `npm test` (128 tests) and `npm run build` still work. Parity targets
for future work:

1. Replace the analytic chunk generator with a 1:1 port of `ChunkBuilder.ts`
   (the current generator reproduces the spawn hall, tiers, ceiling and breach rules,
   but not every prop of every region).
2. Port the remaining themed locations (the archive theme is the only one implemented).
3. Networking transport: `coop`/`voice` model the messages but intentionally carry no
   sockets; the TS build uses WebSocket + WebRTC, which need `tokio`/`webrtc` crates.
4. Desktop-only extras (window icon, fullscreen toggle on F11, settings persistence).
