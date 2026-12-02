//! Bevy 0.14 application shell.
//!
//! This is the only file in the edition that cannot be compiled offline: it needs
//! the `bevy` crate, which is fetched by the `rust-windows.yml` GitHub Actions
//! workflow. Everything it consumes — chunk meshes, palette, avatar rigs, input
//! mapping, audio cues, HUD strings — comes from `liminal-render` and is unit
//! tested there.
//!
//! Systems, in execution order:
//! 1. `stream_world`     — feed the sim the player position, generate chunks on
//!    the thread pool, upload new chunk meshes, despawn evicted ones.
//! 2. `read_input`       — window events -> `InputState` -> `PlayerInput`.
//! 3. `step_simulation`  — fixed 120 Hz accumulator, applies look deltas.
//! 4. `sync_camera`      — camera transform, FOV, roll, head bob, flashlight cone.
//! 5. `sync_avatars`     — remote readers from `CoopSession::peers_render`.
//! 6. `play_cues`        — `PlayerEvent`s -> `AudioBundle`s.
//! 7. `update_hud`       — text from `SimStats`.

#![allow(clippy::too_many_arguments, clippy::type_complexity)]

use bevy::audio::{PlaybackSettings, Volume};
use bevy::input::mouse::MouseMotion;
use bevy::core_pipeline::bloom::BloomSettings;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::hierarchy::DespawnRecursiveExt;
use bevy::prelude::*;
use bevy::render::camera::Exposure;
use bevy::render::mesh::{Indices, PrimitiveTopology};
use bevy::render::render_asset::RenderAssetUsages;
use bevy::text::JustifyText;
use bevy::window::PrimaryWindow;

use liminal_sim::config::GameConfig;
use liminal_sim::parkour::PlayerInput;
use liminal_sim::sim::Simulation;
use liminal_sim::world::ChunkKey;

use liminal_sim::coop::CharacterArchetype;
use liminal_sim::parkour::AnimState;
use liminal_sim::sim::SimStats;
use liminal_render::audio::{cues_for_event, Cue};
use liminal_render::avatar::{build_rig, AnimClock, BodyPart};
use liminal_render::hud::{self, OverlayMode};
use liminal_render::input::{InputState, Key};
use liminal_render::mesh::{build_glow_mesh, build_solid_mesh, ChunkMesh};
use liminal_render::palette::{ArchivePalette, FlashlightStyle, PostStyle};

/// Command line options shared with the headless CLI.
#[derive(Debug, Clone)]
pub struct AppOptions {
    pub config: GameConfig,
    pub fullscreen: bool,
    /// Explicit asset root; `None` = `<repo>/public` (the web build's assets).
    pub asset_root: Option<String>,
}

impl Default for AppOptions {
    fn default() -> Self {
        Self {
            config: GameConfig::default(),
            fullscreen: false,
            asset_root: None,
        }
    }
}

/// Wraps the simulation for the ECS.
///
/// `Simulation` owns a chunk worker pool (mpsc receiver + join handles) and is
/// deliberately `!Send`: the whole point is that world generation runs on the
/// threads it owns, not on Bevy's task pool. Bevy's `Res`/`ResMut` require `Send`,
/// so the sim lives in a `NonSend` resource instead (main thread only, which is
/// exactly where the fixed-step loop runs).
pub struct SimResource(pub Simulation);

#[derive(Resource, Clone)]
pub struct ConfigResource(pub GameConfig);

#[derive(Resource)]
pub struct InputResource(pub InputState);

#[derive(Resource)]
pub struct PaletteResource(pub ArchivePalette);

/// Tone-mapping exposure derived from the archive palette (brightness value of
/// 0.92 in the reference maps to an `ev100` offset here).
#[derive(Resource)]
pub struct ExposureResource(pub Exposure);

#[derive(Resource)]
pub struct HudResource {
    pub mode: OverlayMode,
    pub title_timer: f32,
}

impl Default for HudResource {
    fn default() -> Self {
        Self {
            mode: OverlayMode::Minimal,
            title_timer: 6.0,
        }
    }
}

/// Marks an entity that renders one streamed chunk.
#[derive(Component)]
pub struct ChunkVisual(pub ChunkKey);

/// Marks the lit chunk mesh / the emissive chunk mesh.
#[derive(Component, PartialEq, Eq, Clone, Copy)]
pub enum ChunkLayer {
    Solid,
    Glow,
}

#[derive(Component)]
pub struct PlayerCamera;

#[derive(Component)]
pub struct Flashlight;

#[derive(Component)]
pub struct HudText;

#[derive(Component)]
pub struct RosterText;

#[derive(Component)]
pub struct TitleCard;

#[derive(Component)]
pub struct PeerAvatar(pub u64);

#[derive(Resource, Default)]
pub struct AvatarTimers(std::collections::HashMap<u64, AnimClock>);

/// Render-side snapshot of the simulation state that Bevy systems need.
///
/// The sim itself is a `NonSend` resource (not `Send`), so Bevy cannot read it
/// from a parallel schedule. Everything the renderer needs is copied here once per
/// frame by `publish_sim_state`, which runs first in the chain.
#[derive(Resource)]
pub struct SimView {
    pub position: [f32; 3],
    pub yaw: f32,
    pub pitch: f32,
    pub roll: f32,
    pub fov: f32,
    pub flashlight_on: bool,
    pub stats: SimStats,
    /// Whether the column above the player is a ceiling breach (springboard hole).
    pub breach: bool,
    pub loaded_chunks: Vec<ChunkKey>,
    pub peers: Vec<PeerView>,
    /// Pre-formatted roster rows (id, name, archetype, speaking).
    pub roster: Vec<(u64, String, CharacterArchetype, bool)>,
    pub local_name: String,
    pub seed: u32,
}

impl Default for SimView {
    fn default() -> Self {
        Self {
            position: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
            fov: 1.2566,
            flashlight_on: false,
            stats: SimStats::default(),
            breach: false,
            loaded_chunks: Vec::new(),
            peers: Vec::new(),
            roster: Vec::new(),
            local_name: String::new(),
            seed: 0,
        }
    }
}

/// Per-frame copy of one remote reader.
#[derive(Clone)]
pub struct PeerView {
    pub id: u64,
    pub position: [f32; 3],
    pub yaw: f32,
    pub archetype: CharacterArchetype,
    pub anim: AnimState,
    pub flashlight: bool,
    pub speed: f32,
}

fn publish_sim_state(sim: NonSendMut<SimResource>, mut view: ResMut<SimView>) {
    let simulation = &sim.0;
    let (position, yaw, pitch, roll) = simulation.camera();
    view.position = [position.x, position.y, position.z];
    view.yaw = yaw;
    view.pitch = pitch;
    view.roll = roll;
    view.fov = simulation.player.fov;
    view.flashlight_on = simulation.player.flashlight_on;
    view.stats = simulation.stats().clone();
    view.breach = simulation
        .world
        .is_ceiling_breach(position.x, position.z, simulation.stats().tier);
    view.loaded_chunks = simulation.world.loaded_keys();
    view.seed = simulation.config.seed;
    let mut peers = Vec::with_capacity(simulation.coop.peers_render.len());
    for peer in simulation.coop.peers_render.values() {
        peers.push(PeerView {
            id: peer.id,
            position: [peer.position.x, peer.position.y, peer.position.z],
            yaw: peer.yaw,
            archetype: peer.archetype,
            anim: peer.anim,
            flashlight: peer.flashlight,
            speed: peer.velocity.length_xz(),
        });
    }
    view.peers = peers;
    view.roster = simulation
        .coop
        .peers_render
        .values()
        .map(|peer| (peer.id, peer.name.clone(), peer.archetype, peer.speaking))
        .collect();
    view.local_name = simulation.coop.nickname.clone();
}

/// Shared unit cube used for every avatar body part (scaled per part).
#[derive(Resource)]
pub struct AvatarCube(pub Handle<Mesh>);

#[derive(Resource, Default)]
pub struct StepCounter(pub u64);

#[derive(Resource, Default)]
pub struct CueQueue(pub Vec<Cue>);

/// Counts cues discarded by the concurrency limiter (shown in the debug overlay).
#[derive(Resource, Default)]
pub struct DroppedCues(pub u64);

/// Marks a one-shot audio entity so the cue limiter can count live voices.
#[derive(Component)]
pub struct OneShot;

#[derive(Resource, Default)]
pub struct MeshCache(std::collections::HashMap<ChunkKey, (Handle<Mesh>, Handle<Mesh>)>);

/// Shared materials, created once (one solid, one emissive). Creating a material
/// per chunk would upload thousands of identical `StandardMaterial`s.
#[derive(Resource)]
pub struct SharedMaterials {
    pub solid: Handle<StandardMaterial>,
    pub glow: Handle<StandardMaterial>,
}

/// Marks the chunk entity that also owns a point light for a local lamp.
#[derive(Component)]
pub struct LampLight;

/// Default asset root: the folder next to the executable, so the packaged
/// `LiminalLibraryRust.exe` finds its bundled `audio/` directory without flags.
/// Returns `None` when the exe sits in a build directory (cargo run), falling back
/// to the repository's `public/`.
fn default_asset_root() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    if dir.join("audio").is_dir() {
        return Some(dir.to_string_lossy().into_owned());
    }
    None
}

/// Run the game. Requires the `bevy` crate (this crate's workspace).
pub fn run(options: AppOptions) {
    let palette = ArchivePalette::archive();
    let post = PostStyle::default();
    let exposure = Exposure { ev100: post.exposure };
    let mut app: App = App::new();

    app.insert_resource(ConfigResource(options.config.clone()))
        .insert_non_send_resource(SimResource(Simulation::new(options.config.clone())))
        .insert_resource(InputResource(InputState::new(options.config.mouse_sensitivity)))
        .insert_resource(PaletteResource(palette))
        .insert_resource(ExposureResource(exposure))
        .insert_resource(HudResource::default())
        .insert_resource(AvatarTimers::default())
        .insert_resource(StepCounter::default())
        .insert_resource(CueQueue::default())
        .insert_resource(DroppedCues::default())
        .insert_resource(MeshCache::default())
        .insert_resource(SimView {
            seed: options.config.seed,
            ..Default::default()
        })
        .add_plugins(
            DefaultPlugins
                .set(WindowPlugin {
                    primary_window: Some(Window {
                        title: format!(
                            "Liminal Library Dream — 0.1 Rust Edition (seed {})",
                            options.config.seed
                        ),
                        resolution: (1600.0, 900.0).into(),
                        mode: if options.fullscreen {
                            bevy::window::WindowMode::BorderlessFullscreen
                        } else {
                            bevy::window::WindowMode::Windowed
                        },
                        ..default()
                    }),
                    ..default()
                })
                .set(AssetPlugin {
                    // Audio + textures come straight from the web build. In a
                    // packaged build the CI passes `--assets <dir>` next to the exe;
                    // during development we fall back to `<repo>/public`.
                    file_path: options
                        .asset_root
                        .clone()
                        .or_else(default_asset_root)
                        .unwrap_or_else(|| format!("{}/../../public", env!("CARGO_MANIFEST_DIR"))),
                    ..default()
                }),
        )
        .add_systems(
            Startup,
            (
                setup_materials,
                setup_scene,
                setup_hud,
                setup_audio_ambience,
                lock_cursor_on_start,
            ),
        )
        .add_systems(
            Update,
            (
                read_input,
                step_simulation,
                publish_sim_state,
                stream_world,
                sync_camera,
                sync_avatars,
                play_cues,
                update_hud,
            )
                .chain(),
        )
        .run();
}

/// Shared chunk materials (one lit, one emissive for the whole world).
fn setup_materials(
    mut commands: Commands,
    palette: Res<PaletteResource>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut meshes: ResMut<Assets<Mesh>>,
) {
    commands.insert_resource(AvatarCube(meshes.add(Cuboid::from_size(
        bevy::math::Vec3::ONE,
    ))));
    let solid = materials.add(StandardMaterial {
        base_color: Color::rgb(0.62, 0.55, 0.46),
        perceptual_roughness: 0.94,
        metallic: 0.0,
        reflectance: 0.04,
        ..default()
    });
    let glow = materials.add(StandardMaterial {
        base_color: Color::rgb(
            palette.0.lamp_color[0],
            palette.0.lamp_color[1],
            palette.0.lamp_color[2],
        ),
        emissive: LinearRgba::rgb(
            palette.0.lamp_color[0] * 4.0,
            palette.0.lamp_color[1] * 4.0,
            palette.0.lamp_color[2] * 4.0,
        ),
        ..default()
    });
    commands.insert_resource(SharedMaterials { solid, glow });
}

fn setup_scene(
    mut commands: Commands,
    palette: Res<PaletteResource>,
    exposure: Res<ExposureResource>,
) {
    let palette = palette.0;
    let flashlight = FlashlightStyle::default();

    // Camera with tone mapping + bloom, matching `AtmosphereAndPost.ts`.
    //
    // `Camera3dBundle` in Bevy 0.14 already carries `Tonemapping` (default
    // `TonyMcMapface`) and `Exposure`, so they must be set *inside the bundle*.
    // Listing them as sibling components panics the moment the camera is spawned:
    // "Bundle (...) has duplicate components: Tonemapping, Exposure" -- which is
    // exactly how the first 0.1.AR upload died one frame after the window opened.
    commands.spawn((
        Camera3dBundle {
            camera: Camera {
                hdr: true,
                ..default()
            },
            tonemapping: Tonemapping::AcesFitted,
            exposure: exposure.0,
            transform: Transform::from_xyz(0.0, 1.62, 2.35),
            ..default()
        },
        BloomSettings {
            intensity: palette.bloom_strength,
            ..default()
        },
        SpatialListener::new(0.34),
        PlayerCamera,
    ));

    // Directional "zenith" light, warm and very dim.
    commands.spawn(DirectionalLightBundle {
        directional_light: DirectionalLight {
            color: Color::rgb(palette.zenith[0], palette.zenith[1], palette.zenith[2]),
            illuminance: palette.zenith_intensity,
            shadows_enabled: false,
            ..default()
        },
        // A directional light shines along its local -Z: tilt around X, spin around
        // Y. Rotating around Z would tilt the horizon instead of the light.
        transform: Transform::from_rotation(Quat::from_euler(
            EulerRot::YXZ,
            0.0,
            -0.9,
            -0.6,
        )),
        ..default()
    });

    // Ambient fill.
    commands.insert_resource(AmbientLight {
        color: Color::rgb(
            palette.hemi_sky[0],
            palette.hemi_sky[1],
            palette.hemi_sky[2],
        ),
        brightness: palette.hemi_intensity,
    });

    // Player flashlight: a spot light parented to the camera so it follows look.
    commands.spawn((
        SpotLightBundle {
            spot_light: SpotLight {
                color: Color::rgb(flashlight.color[0], flashlight.color[1], flashlight.color[2]),
                intensity: flashlight.intensity,
                range: flashlight.range,
                inner_angle: flashlight.inner_angle,
                outer_angle: flashlight.outer_angle,
                shadows_enabled: true,
                ..default()
            },
            transform: Transform::from_xyz(0.0, -0.08, 0.0),
            ..default()
        },
        Flashlight,
    ));
}

fn setup_hud(mut commands: Commands) {
    commands.spawn((
        TextBundle::from_section(
            "",
            TextStyle {
                font_size: 15.0,
                color: Color::rgba(0.85, 0.82, 0.75, 0.92),
                ..default()
            },
        )
        .with_style(Style {
            position_type: PositionType::Absolute,
            left: Val::Px(18.0),
            top: Val::Px(14.0),
            ..default()
        }),
        HudText,
    ));

    commands.spawn((
        TextBundle::from_section(
            "",
            TextStyle {
                font_size: 13.0,
                color: Color::rgba(0.72, 0.74, 0.70, 0.85),
                ..default()
            },
        )
        .with_style(Style {
            position_type: PositionType::Absolute,
            right: Val::Px(18.0),
            top: Val::Px(14.0),
            ..default()
        }),
        RosterText,
    ));

    commands.spawn((
        TextBundle::from_section(
            "",
            TextStyle {
                font_size: 30.0,
                color: Color::rgba(0.88, 0.86, 0.80, 0.95),
                ..default()
            },
        )
        .with_style(Style {
            position_type: PositionType::Absolute,
            left: Val::Percent(50.0),
            top: Val::Percent(38.0),
            ..default()
        })
        .with_text_justify(JustifyText::Center),
        TitleCard,
    ));
}

fn setup_audio_ambience(mut commands: Commands, asset_server: Res<AssetServer>) {
    use liminal_render::audio::Sound;
    commands.spawn(AudioBundle {
        source: asset_server.load(Sound::AmbRoomTone.path()),
        settings: PlaybackSettings::LOOP.with_volume(Volume::new(0.22)),
    });
}

/// Map a Bevy key code to our testable `Key`.
pub fn map_key(code: KeyCode) -> Option<Key> {
    Some(match code {
        KeyCode::KeyW => Key::W,
        KeyCode::KeyA => Key::A,
        KeyCode::KeyS => Key::S,
        KeyCode::KeyD => Key::D,
        KeyCode::ArrowUp => Key::Up,
        KeyCode::ArrowDown => Key::Down,
        KeyCode::ArrowLeft => Key::Left,
        KeyCode::ArrowRight => Key::Right,
        KeyCode::ShiftLeft | KeyCode::ShiftRight => Key::Shift,
        KeyCode::Space => Key::Space,
        KeyCode::ControlLeft | KeyCode::ControlRight => Key::Ctrl,
        KeyCode::KeyC => Key::C,
        KeyCode::KeyE => Key::E,
        KeyCode::KeyQ => Key::Q,
        KeyCode::KeyF => Key::F,
        KeyCode::KeyV => Key::V,
        KeyCode::KeyR => Key::R,
        KeyCode::Escape => Key::Escape,
        _ => return None,
    })
}

/// Lock the cursor for mouse look (reference: grabbing on first click).
pub fn grab_cursor(window: &mut Window) {
    window.cursor.grab_mode = bevy::window::CursorGrabMode::Locked;
    window.cursor.visible = false;
}

/// Release the cursor so the player can use the OS (Escape).
pub fn release_cursor(window: &mut Window) {
    window.cursor.grab_mode = bevy::window::CursorGrabMode::None;
    window.cursor.visible = true;
}

fn lock_cursor_on_start(mut windows: Query<&mut Window, With<PrimaryWindow>>) {
    if let Ok(mut window) = windows.get_single_mut() {
        grab_cursor(&mut window);
    }
}

fn read_input(
    mut input: ResMut<InputResource>,
    mut hud: ResMut<HudResource>,
    keys: Res<ButtonInput<KeyCode>>,
    mut mouse_motion: EventReader<MouseMotion>,
    mouse_buttons: Res<ButtonInput<MouseButton>>,
    mut windows: Query<&mut Window, With<PrimaryWindow>>,
) {
    let mut state = &mut input.0;
    for code in keys.get_just_pressed() {
        if let Some(key) = map_key(*code) {
            state.press(key);
        }
        if *code == KeyCode::F3 {
            hud.mode = hud.mode.cycle();
        }
    }
    for code in keys.get_just_released() {
        if let Some(key) = map_key(*code) {
            state.release(key);
        }
    }
    for motion in mouse_motion.read() {
        state.add_mouse(motion.delta.x, motion.delta.y);
    }

    // Escape releases the cursor, a click re-captures it (reference behaviour).
    if state.escape_pressed {
        if let Ok(mut window) = windows.get_single_mut() {
            release_cursor(&mut window);
        }
        state.end_frame();
    } else if mouse_buttons.just_pressed(MouseButton::Left) {
        if let Ok(mut window) = windows.get_single_mut() {
            grab_cursor(&mut window);
        }
        state.end_frame();
    }

}

fn step_simulation(
    time: Res<Time>,
    mut sim: NonSendMut<SimResource>,
    mut input: ResMut<InputResource>,
    mut cues: ResMut<CueQueue>,
    mut title: ResMut<HudResource>,
) {
    // Mouse look is applied by the controller; we only feed the raw delta in.
    sim.0.player.apply_look(input.0.look_delta().0, input.0.look_delta().1);

    let player_input: PlayerInput = input.0.to_player_input();
    sim.0.advance(player_input, time.delta_seconds());

    let events = std::mem::take(&mut sim.0.events);
    for event in &events {
        cues.0.extend(cues_for_event(event, 0));
    }
    title.title_timer = (title.title_timer - time.delta_seconds()).max(0.0);
    input.0.end_frame();
}

fn stream_world(
    mut commands: Commands,
    mut sim: NonSendMut<SimResource>,
    view: Res<SimView>,
    mut cache: ResMut<MeshCache>,
    mut meshes: ResMut<Assets<Mesh>>,
    palette: Res<PaletteResource>,
    shared: Res<SharedMaterials>,
    existing: Query<(Entity, &ChunkVisual)>,
) {
    // Kick the generation pool (the sim owns it and is not `Send`, which is why
    // this system takes it as a non-send resource).
    sim.0.stream_chunks();

    let mut missing = Vec::new();
    for key in &view.loaded_chunks {
        if !cache.0.contains_key(key) {
            missing.push(*key);
        }
    }
    for key in missing {
        let Some(chunk) = sim.0.world.chunk(key) else {
            continue;
        };
        let solid = build_solid_mesh(&chunk);
        let glow = build_glow_mesh(&chunk);
        let solid_handle = meshes.add(to_bevy_mesh(&solid));
        let glow_handle = meshes.add(to_bevy_mesh(&glow));
        // `generate_chunk` emits world-space geometry (tier offset included), so
        // the chunk entity needs no extra translation.
        if !solid.is_empty() {
            commands.spawn((
                PbrBundle {
                    mesh: solid_handle.clone(),
                    material: shared.solid.clone(),
                    ..default()
                },
                ChunkVisual(key),
                ChunkLayer::Solid,
            ));
        }
        if !glow.is_empty() {
            commands.spawn((
                PbrBundle {
                    mesh: glow_handle.clone(),
                    material: shared.glow.clone(),
                    ..default()
                },
                ChunkVisual(key),
                ChunkLayer::Glow,
            ));
        }
        // Local lamps: cap at four per chunk. Bevy 0.14 (like three.js here) gets
        // expensive fast with many shadow-less point lights, and the archive is
        // lit by the flashlight anyway.
        for lamp in chunk.lamps.iter().take(4) {
            let intensity = (1_600.0 * lamp.intensity).max(120.0);
            commands.spawn((
                PointLightBundle {
                    point_light: PointLight {
                        color: Color::rgb(
                            palette.0.lamp_color[0],
                            palette.0.lamp_color[1],
                            palette.0.lamp_color[2],
                        ),
                        intensity: if lamp.cold { intensity * 0.6 } else { intensity },
                        range: 9.0,
                        shadows_enabled: false,
                        ..default()
                    },
                    transform: Transform::from_translation(bevy::math::Vec3::new(
                        lamp.position.x,
                        lamp.position.y,
                        lamp.position.z,
                    )),
                    ..default()
                },
                ChunkVisual(key),
                LampLight,
            ));
        }
        cache.0.insert(key, (solid_handle, glow_handle));
    }

    // Despawn chunks the world evicted.
    let live = &view.loaded_chunks;
    let mut stale = Vec::new();
    for (entity, visual) in &existing {
        if !live.contains(&visual.0) {
            stale.push(entity);
        }
    }
    for entity in stale {
        commands.entity(entity).despawn_recursive();
    }
    // Lamp entities carry the same `ChunkVisual` marker, so the query above already
    // despawns them with their chunk. Keeping separate meshes per chunk in `MeshCache`
    // while dropping them from the asset server only leaks GPU memory, so evict both.
    cache.0.retain(|key, _| live.contains(key));
}

/// Convert a tested `ChunkMesh` into a Bevy `Mesh`.
pub fn to_bevy_mesh(mesh: &ChunkMesh) -> Mesh {
    let mut bevy_mesh = Mesh::new(
        PrimitiveTopology::TriangleList,
        RenderAssetUsages::RENDER_WORLD | RenderAssetUsages::MAIN_WORLD,
    );
    bevy_mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, mesh.positions.clone());
    bevy_mesh.insert_attribute(Mesh::ATTRIBUTE_NORMAL, mesh.normals.clone());
    bevy_mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, mesh.uvs.clone());
    bevy_mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, mesh.colors.clone());
    bevy_mesh.insert_indices(Indices::U32(mesh.indices.clone()));
    bevy_mesh
}

fn sync_camera(
    view: Res<SimView>,
    mut camera: Query<(&mut Transform, &mut Projection), With<PlayerCamera>>,
    mut flashlight: Query<&mut SpotLight, (With<Flashlight>, Without<PlayerCamera>)>,
    mut flashlight_transform: Query<&mut Transform, (With<Flashlight>, Without<PlayerCamera>)>,
) {
    let [x, y, z] = view.position;
    let (yaw, pitch, roll) = (view.yaw, view.pitch, view.roll);
    if let Ok((mut transform, mut projection)) = camera.get_single_mut() {
        transform.translation = bevy::math::Vec3::new(x, y, z);
        transform.rotation = Quat::from_euler(EulerRot::YXZ, yaw, pitch, roll);
        if let Projection::Perspective(perspective) = &mut *projection {
            // `Player::fov` is already in radians (72° base expressed as 1.2566).
            perspective.fov = view.fov.clamp(0.35, 2.4);
        }
    }
    let on = view.flashlight_on;
    if let Ok(mut light) = flashlight.get_single_mut() {
        light.intensity = if on {
            FlashlightStyle::default().intensity
        } else {
            0.0
        };
    }
    // Keep the spot light glued to the eye, pointing where the player looks.
    if let Ok(mut transform) = flashlight_transform.get_single_mut() {
        transform.translation = bevy::math::Vec3::new(x, y, z);
        transform.rotation = Quat::from_euler(EulerRot::YXZ, yaw, pitch, 0.0);
    }
}

fn sync_avatars(
    mut commands: Commands,
    view: Res<SimView>,
    mut timers: ResMut<AvatarTimers>,
    cube: Res<AvatarCube>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut avatars: Query<(Entity, &PeerAvatar, &mut Transform)>,
) {
    // Despawn readers that left.
    for (entity, peer, _) in &avatars {
        if !view.peers.iter().any(|candidate| candidate.id == peer.0) {
            commands.entity(entity).despawn_recursive();
        }
    }
    let live: std::collections::HashSet<u64> = avatars.iter().map(|(_, p, _)| p.0).collect();
    for peer in &view.peers {
        let clock = timers.0.entry(peer.id).or_default();
        clock.advance(1.0 / 60.0, peer.speed);
        let pose = clock.pose(peer.anim);
        if !live.contains(&peer.id) {
            let [x, y, z] = peer.position;
            let root = commands
                .spawn((
                    SpatialBundle {
                        transform: Transform::from_translation(bevy::math::Vec3::new(x, y, z)),
                        ..default()
                    },
                    PeerAvatar(peer.id),
                ))
                .id();
            let parts = build_rig(peer.archetype, pose, peer.flashlight);
            spawn_parts(&mut commands, root, &parts, &cube.0, &mut materials);
        }
    }
    for (_, peer_id, mut transform) in &mut avatars {
        if let Some(peer) = view.peers.iter().find(|candidate| candidate.id == peer_id.0) {
            let [x, y, z] = peer.position;
            transform.translation = bevy::math::Vec3::new(x, y, z);
            transform.rotation = Quat::from_rotation_y(peer.yaw);
        }
    }
}

fn spawn_parts(
    commands: &mut Commands,
    root: Entity,
    parts: &[BodyPart],
    unit_cube: &Handle<Mesh>,
    materials: &mut Assets<StandardMaterial>,
) {
    for part in parts {
        let material = materials.add(StandardMaterial {
            base_color: Color::rgb(part.color[0], part.color[1], part.color[2]),
            emissive: if part.glow {
                LinearRgba::rgb(4.0, 2.8, 1.2)
            } else {
                LinearRgba::BLACK
            },
            perceptual_roughness: 0.85,
            ..default()
        });
        // One shared unit cube, scaled per part: no per-part mesh allocation.
        let child = commands
            .spawn(PbrBundle {
                mesh: unit_cube.clone(),
                material,
                transform: Transform::from_translation(bevy::math::Vec3::new(
                    part.center.x,
                    part.center.y,
                    part.center.z,
                ))
                .with_scale(bevy::math::Vec3::new(
                    part.half_extents.x * 2.0,
                    part.half_extents.y * 2.0,
                    part.half_extents.z * 2.0,
                )),
                ..default()
            })
            .id();
        commands.entity(root).add_child(child);
    }
}

fn play_cues(
    mut commands: Commands,
    asset_server: Res<AssetServer>,
    mut queue: ResMut<CueQueue>,
    // `AudioSourceBundle` is not a component, so track our own one-shot marker
    // (despawned automatically with the bundle via `PlaybackSettings::DESPAWN`).
    playing: Query<Entity, With<OneShot>>,
    mut dropped: ResMut<DroppedCues>,
) {
    let live = playing.iter().count();
    let batch = std::mem::take(&mut queue.0);
    let total = batch.len();
    let cues = liminal_render::audio::limit_cues(batch, live);
    // Every cue is its own `AudioBundle` with its own decoded sample. Letting the
    // count grow without bound (a cue storm, or a stream stall delivering dozens of
    // footsteps in one frame) exhausts the mixer's channels and the *whole* output
    // goes silent -- reported as "the jump sound loops, then all audio dies".
    dropped.0 += total.saturating_sub(cues.len()) as u64;
    for cue in cues {
        let settings = PlaybackSettings::DESPAWN
            .with_volume(Volume::new(cue.volume))
            .with_spatial(cue.position.is_some());
        let source = asset_server.load(cue.sound.path());
        if let Some(position) = cue.position {
            // Spatial sounds need a transform; Bevy 0.14 pans L/R by default.
            commands.spawn((
                AudioBundle { source, settings },
                Transform::from_translation(bevy::math::Vec3::new(
                    position.x, position.y, position.z,
                )),
                GlobalTransform::default(),
                OneShot,
            ));
        } else {
            commands.spawn((AudioBundle { source, settings }, OneShot));
        }
    }
}

fn update_hud(
    view: Res<SimView>,
    hud: Res<HudResource>,
    dropped: Res<DroppedCues>,
    mut text: Query<&mut Text, With<HudText>>,
    mut roster: Query<&mut Text, (With<RosterText>, Without<HudText>)>,
    mut title: Query<&mut Text, (With<TitleCard>, Without<HudText>, Without<RosterText>)>,
) {
    let stats = &view.stats;
    if let Ok(mut line) = text.get_single_mut() {
        line.sections[0].value = match hud.mode {
            OverlayMode::Hidden => String::new(),
            OverlayMode::Minimal => format!("{}", hud::stats_line(stats)),
            OverlayMode::Full => format!(
                "{}\n{}\n{}\n{}",
                hud::stats_line(stats),
                hud::player_line(stats),
                hud::budget_line(stats, dropped.0),
                hud::headroom_line_from(view.stats.tier, view.position[1], view.breach),
            ),
        };
    }
    if let Ok(mut line) = roster.get_single_mut() {
        line.sections[0].value = hud::roster_lines_from(&view.local_name, &view.roster).join("\n");
    }
    if let Ok(mut line) = title.get_single_mut() {
        line.sections[0].value = if hud.title_timer > 0.0 {
            hud::title_card(view.seed, stats.tier)
        } else {
            String::new()
        };
    }
}

#[cfg(test)]
mod bundle_tests {
    //! Bundle-shape tests.
    //!
    //! `Bundle::component_ids` panics when a bundle tuple contains the same
    //! component twice, and the panic happens when the entity is *spawned* -- i.e.
    //! after the window is already open, so the player just sees a flash. It is
    //! not a compile error, hence these tests: the first 0.1.AR upload shipped
    //! `Camera3dBundle + Tonemapping + Exposure` (both already inside
    //! `Camera3dBundle` in Bevy 0.14) and died on the first frame.

    use super::*;

    fn spawn_or_panic<B: Bundle>(label: &str, bundle: B) {
        let mut world = World::new();
        // Panics with "Bundle (...) has duplicate components: ..." if malformed.
        world.spawn(bundle);
        println!("spawned {label}");
    }

    #[test]
    fn camera_bundle_has_no_duplicate_components() {
        spawn_or_panic(
            "camera",
            (
                Camera3dBundle {
                    tonemapping: Tonemapping::AcesFitted,
                    exposure: Exposure { ev100: 12.5 },
                    ..default()
                },
                BloomSettings::default(),
                SpatialListener::new(0.34),
                PlayerCamera,
            ),
        );
    }

    #[test]
    fn camera_override_components_live_inside_the_bundle() {
        let mut world = World::new();
        let handle = world
            .spawn(Camera3dBundle {
                tonemapping: Tonemapping::AcesFitted,
                exposure: Exposure { ev100: 12.5 },
                ..default()
            })
            .id();

        let entity = world.entity(handle);
        assert_eq!(
            entity.get::<Tonemapping>().copied(),
            Some(Tonemapping::AcesFitted),
            "Tonemapping must be set through Camera3dBundle"
        );
        let exposure = *entity.get::<Exposure>().expect("Exposure component");
        assert!((exposure.ev100 - 12.5).abs() < f32::EPSILON);
    }

    #[test]
    fn light_and_mesh_bundles_are_spawnable() {
        spawn_or_panic("directional light", DirectionalLightBundle::default());
        spawn_or_panic("point light", PointLightBundle::default());
        spawn_or_panic("spot light", SpotLightBundle::default());
        spawn_or_panic("pbr", PbrBundle::default());
        spawn_or_panic("spatial", SpatialBundle::default());
    }

    #[test]
    fn marker_components_spawn_next_to_render_bundles() {
        // Mirrors the spawns in `stream_world` / `sync_avatars`.
        spawn_or_panic(
            "chunk",
            (
                PbrBundle::default(),
                ChunkVisual(ChunkKey::new(0, 0, 0)),
                ChunkLayer::Solid,
            ),
        );
        spawn_or_panic(
            "peer avatar root",
            (
                SpatialBundle::default(),
                PeerAvatar(1),
            ),
        );
        spawn_or_panic(
            "flashlight",
            (SpotLightBundle::default(), Flashlight),
        );
    }
}
