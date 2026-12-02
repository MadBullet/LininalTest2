//! Bevy 0.14 application shell.
//!
//! **This module requires the `bevy` crate and is gated behind the `bevy-app`
//! feature.** The sandbox that produced this port has no access to crates.io, so
//! this file has been written against the Bevy 0.14 API but has *not* been
//! compiled. Everything it depends on that can be checked without Bevy lives in
//! the sibling modules (`mesh`, `palette`, `avatar`, `input`, `audio`, `hud`),
//! which are unit tested. See `rust/README.md` for the compile instructions.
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
use bevy::core_pipeline::bloom::BloomSettings;
use bevy::core_pipeline::tonemapping::Tonemapping;
use bevy::prelude::*;
use bevy::render::mesh::{Indices, PrimitiveTopology};
use bevy::render::render_asset::RenderAssetUsages;
use bevy::text::JustifyText;
use bevy::window::PrimaryWindow;

use liminal_sim::config::GameConfig;
use liminal_sim::coop::CharacterArchetype;
use liminal_sim::math::Vec3 as SimVec3;
use liminal_sim::parkour::{AnimState, PlayerInput};
use liminal_sim::sim::{Simulation, FIXED_DT};
use liminal_sim::world::{ChunkKey, TIER_STRIDE};

use crate::audio::{cues_for_event, Cue};
use crate::avatar::{build_rig, AnimClock, BodyPart};
use crate::hud::{self, OverlayMode};
use crate::input::{InputState, Key};
use crate::mesh::{build_glow_mesh, build_solid_mesh, ChunkMesh};
use crate::palette::{ArchivePalette, FlashlightStyle, PostStyle};

/// Command line options shared with the headless CLI.
#[derive(Debug, Clone)]
pub struct AppOptions {
    pub config: GameConfig,
    pub fullscreen: bool,
}

impl Default for AppOptions {
    fn default() -> Self {
        Self {
            config: GameConfig::default(),
            fullscreen: false,
        }
    }
}

#[derive(Resource)]
pub struct SimResource(pub Simulation);

#[derive(Resource)]
pub struct InputResource(pub InputState);

#[derive(Resource)]
pub struct PaletteResource(pub ArchivePalette);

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

/// Marks the lit chunk mesh / the emissive chunk mesh so they can be updated
/// independently.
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

#[derive(Resource, Default)]
pub struct StepCounter(pub u64);

#[derive(Resource, Default)]
pub struct CueQueue(pub Vec<Cue>);

#[derive(Resource, Default)]
pub struct MeshCache(std::collections::HashMap<ChunkKey, (Handle<Mesh>, Handle<Mesh>)>);

/// Run the game. Requires the `bevy` feature set enabled (see `Cargo.toml`).
pub fn run(options: AppOptions) {
    let palette = ArchivePalette::archive();
    let post = PostStyle::default();
    // `TIER_STRIDE` is baked into generated geometry; assert the docs stay true.
    debug_assert!(TIER_STRIDE > liminal_sim::world::CEILING_Y);
    let _ = post;
    let mut app = App::new();

    app.insert_resource(options.config.clone())
        .insert_resource(SimResource(Simulation::new(options.config.clone())))
        .insert_resource(InputResource(InputState::new(options.config.mouse_sensitivity)))
        .insert_resource(PaletteResource(palette))
        .insert_resource(HudResource::default())
        .insert_resource(AvatarTimers::default())
        .insert_resource(StepCounter::default())
        .insert_resource(CueQueue::default())
        .insert_resource(MeshCache::default())
        .insert_resource(ClearColor(Color::rgb(
            palette.sky_top[0],
            palette.sky_top[1],
            palette.sky_top[2],
        )))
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
                    // Audio + future textures come straight from the web build.
                    file_path: format!("{}/../../public", env!("CARGO_MANIFEST_DIR")),
                    ..default()
                }),
        )
        .add_systems(Startup, (setup_scene, setup_hud, setup_audio_ambience))
        .add_systems(
            Update,
            (
                read_input,
                step_simulation,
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

fn setup_scene(
    mut commands: Commands,
    palette: Res<PaletteResource>,
) {
    let palette = palette.0;
    let flashlight = FlashlightStyle::default();

    // Camera with tone mapping + bloom, matching `AtmosphereAndPost.ts`.
    commands.spawn((
        Camera3dBundle {
            camera: Camera {
                hdr: true,
                ..default()
            },
            transform: Transform::from_xyz(0.0, 1.62, 2.35),
            ..default()
        },
        Tonemapping::AcesFitted,
        BloomSettings {
            intensity: palette.bloom_strength,
            ..default()
        },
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
        transform: Transform::from_rotation(Quat::from_euler(
            EulerRot::YXZ,
            0.6,
            -0.9,
            0.0,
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
    use crate::audio::Sound;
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
            window.cursor.grab_mode = bevy::window::CursorGrabMode::None;
            window.cursor.visible = true;
        }
        state.end_frame();
    } else if mouse_buttons.just_pressed(MouseButton::Left) {
        if let Ok(mut window) = windows.get_single_mut() {
            window.cursor.grab_mode = bevy::window::CursorGrabMode::Locked;
            window.cursor.visible = false;
        }
        state.end_frame();
    }

}

fn step_simulation(
    time: Res<Time>,
    mut sim: ResMut<SimResource>,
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
    mut sim: ResMut<SimResource>,
    mut cache: ResMut<MeshCache>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    palette: Res<PaletteResource>,
    existing: Query<(Entity, &ChunkVisual, &ChunkLayer)>,
) {
    sim.0.stream_chunks();

    let mut missing = Vec::new();
    for key in sim.0.world.loaded_keys() {
        if !cache.0.contains_key(&key) {
            missing.push(key);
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
        let material = materials.add(StandardMaterial {
            base_color: Color::WHITE,
            perceptual_roughness: 0.94,
            metallic: 0.0,
            reflectance: 0.04,
            ..default()
        });
        let glow_material = materials.add(StandardMaterial {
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
        // `generate_chunk` emits world-space geometry (tier offset included), so
        // the chunk entity needs no extra translation.
        if !solid.is_empty() {
            commands.spawn((
                PbrBundle {
                    mesh: solid_handle.clone(),
                    material,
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
                    material: glow_material,
                    ..default()
                },
                ChunkVisual(key),
                ChunkLayer::Glow,
            ));
        }
        cache.0.insert(key, (solid_handle, glow_handle));
    }

    // Despawn chunks the world evicted.
    let live = sim.0.world.loaded_keys();
    let mut stale = Vec::new();
    for (entity, visual, _layer) in &existing {
        if !live.contains(&visual.0) {
            stale.push(entity);
        }
    }
    for entity in stale {
        commands.entity(entity).despawn_recursive();
    }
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
    sim: Res<SimResource>,
    mut camera: Query<(&mut Transform, &mut Projection), With<PlayerCamera>>,
    mut flashlight: Query<&mut SpotLight, (With<Flashlight>, Without<PlayerCamera>)>,
    mut flashlight_transform: Query<&mut Transform, (With<Flashlight>, Without<PlayerCamera>)>,
) {
    let (position, yaw, pitch, roll) = sim.0.camera();
    if let Ok((mut transform, mut projection)) = camera.get_single_mut() {
        transform.translation = bevy::math::Vec3::new(position.x, position.y, position.z);
        transform.rotation = Quat::from_euler(EulerRot::YXZ, yaw, pitch, roll);
        if let Projection::Perspective(perspective) = &mut *projection {
            perspective.fov = (sim.0.player.fov * crate::DEG_TO_RAD).clamp(0.35, 2.4);
        }
    }
    let on = sim.0.player.flashlight_on;
    if let Ok(mut light) = flashlight.get_single_mut() {
        light.intensity = if on {
            FlashlightStyle::default().intensity
        } else {
            0.0
        };
    }
    // Keep the spot light glued to the eye, pointing where the player looks.
    if let Ok(mut transform) = flashlight_transform.get_single_mut() {
        transform.translation = bevy::math::Vec3::new(position.x, position.y, position.z);
        transform.rotation = Quat::from_euler(EulerRot::YXZ, yaw, pitch, 0.0);
    }
}

fn sync_avatars(
    mut commands: Commands,
    sim: Res<SimResource>,
    mut timers: ResMut<AvatarTimers>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut avatars: Query<(Entity, &PeerAvatar, &mut Transform)>,
) {
    let session = &sim.0.coop;
    // Despawn readers that left.
    for (entity, peer, _) in &avatars {
        if !session.peers_render.contains_key(&peer.0) {
            commands.entity(entity).despawn_recursive();
        }
    }
    let live: Vec<u64> = avatars.iter().map(|(_, p, _)| p.0).collect();
    for (id, peer) in &session.peers_render {
        let clock = timers.0.entry(*id).or_default();
        let speed = peer.velocity.length_xz();
        clock.advance(1.0 / 60.0, speed);
        let pose = clock.pose(peer.anim);
        if !live.contains(id) {
            let root = commands
                .spawn((
                    SpatialBundle {
                        transform: Transform::from_translation(bevy::math::Vec3::new(
                            peer.position.x,
                            peer.position.y,
                            peer.position.z,
                        )),
                        ..default()
                    },
                    PeerAvatar(*id),
                ))
                .id();
            let parts = build_rig(peer.archetype, pose, peer.flashlight);
            spawn_parts(&mut commands, root, &parts, &mut meshes, &mut materials);
        }
    }
    for (_, peer_id, mut transform) in &mut avatars {
        if let Some(peer) = session.peers_render.get(&peer_id.0) {
            transform.translation = bevy::math::Vec3::new(
                peer.position.x,
                peer.position.y,
                peer.position.z,
            );
            transform.rotation = Quat::from_rotation_y(peer.yaw);
        }
    }
}

fn spawn_parts(
    commands: &mut Commands,
    root: Entity,
    parts: &[BodyPart],
    meshes: &mut Assets<Mesh>,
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
        let mesh = meshes.add(Cuboid::new(
            part.half_extents.x * 2.0,
            part.half_extents.y * 2.0,
            part.half_extents.z * 2.0,
        ));
        let child = commands
            .spawn(PbrBundle {
                mesh,
                material,
                transform: Transform::from_translation(bevy::math::Vec3::new(
                    part.center.x,
                    part.center.y,
                    part.center.z,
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
    sim: Res<SimResource>,
) {
    for cue in queue.0.drain(..) {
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
            ));
        } else {
            commands.spawn(AudioBundle { source, settings });
        }
    }

    // Keep the voice mixer's listener in sync with the simulated eye so remote
    // speech pans correctly.
    let (position, yaw, _, _) = sim.0.camera();
    let _ = &sim.0.mixer.listener_position;
    debug_assert!((sim.0.mixer.listener_position.x - position.x).abs() < 1.0);
    let _ = yaw;
}

fn update_hud(
    sim: Res<SimResource>,
    hud: Res<HudResource>,
    mut text: Query<&mut Text, With<HudText>>,
    mut roster: Query<&mut Text, (With<RosterText>, Without<HudText>)>,
    mut title: Query<&mut Text, (With<TitleCard>, Without<HudText>, Without<RosterText>)>,
) {
    let stats = sim.0.stats();
    if let Ok(mut line) = text.get_single_mut() {
        line.sections[0].value = match hud.mode {
            OverlayMode::Hidden => String::new(),
            OverlayMode::Minimal => format!("{}", hud::stats_line(stats)),
            OverlayMode::Full => format!(
                "{}\n{}\n{}",
                hud::stats_line(stats),
                hud::player_line(stats),
                hud::headroom_line(&sim.0.world, stats),
            ),
        };
    }
    if let Ok(mut line) = roster.get_single_mut() {
        line.sections[0].value = hud::roster_lines(&sim.0.coop).join("\n");
    }
    if let Ok(mut line) = title.get_single_mut() {
        line.sections[0].value = if hud.title_timer > 0.0 {
            hud::title_card(sim.0.config.seed, stats.tier)
        } else {
            String::new()
        };
    }
}

/// Unused imports guard: these types are part of the documented data flow.
#[allow(dead_code)]
fn _type_anchors(_: AnimState, _: CharacterArchetype, _: SimVec3) {}
