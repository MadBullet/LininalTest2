import { hash3i } from '../utils/noise';
import type { WorldBiomeTheme } from './WorldThemes';
import type { AABBCollider, SurfaceMaterial } from './ChunkBuilder';

export type WaterKind = 'pool' | 'shallow' | 'waterfall';

export interface WaterVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottomY: number;
  surfaceY: number;
  kind: WaterKind;
  /** Optional waterfall facing axis/side */
  rotY?: number;
}

export type LandmarkPartKind =
  | 'concrete'
  | 'atrium_concrete'
  | 'atrium_ceiling'
  | 'sluice_concrete'
  | 'stairwell_floor'
  | 'pool_tile'
  | 'stairwell_wall'
  | 'stairwell_fresh_wall'
  | 'stairwell_fresh_floor'
  | 'stairwell_raw_concrete'
  | 'stairwell_burned_wall'
  | 'vine_foliage'
  | 'root_bark'
  | 'door_37'
  | 'glass_cyan'
  | 'emissive_warm'
  | 'emissive_blue'
  | 'emissive_red'
  | 'monolith_sphere'
  | 'prop_accent'
  | 'chalk_0'
  | 'chalk_1'
  | 'parkour_hint_atrium'
  | 'parkour_hint_sluice'
  | 'parkour_hint_stairwell'
  | 'parkour_hint_archive'
  | 'parkour_hint_library'
  // Library biome materials
  | 'library_concrete'
  | 'library_wood'
  | 'library_books'
  | 'library_glass'
  | 'library_teleport'
  // Library zone-specific materials (from generated PNG textures)
  | 'lib_concrete_brutalist'
  | 'lib_concrete_cracked'
  | 'lib_concrete_floor'
  | 'lib_concrete_pillar'
  | 'lib_concrete_stair_tread'
  | 'lib_concrete_ceiling_panel'
  | 'lib_concrete_abyss_dark'
  | 'lib_bookshelf_wood'
  | 'lib_book_spines_closeup'
  | 'lib_library_book_pages'
  | 'lib_library_reading_table'
  | 'lib_wooden_crate'
  | 'lib_wooden_desk'
  | 'lib_wooden_floor_planks'
  | 'lib_metal_handrail'
  | 'lib_metal_shelving_frame'
  | 'lib_metal_stair_railing'
  | 'lib_industrial_pipe_conduit'
  | 'lib_glass_skylight'
  | 'lib_fog_mist'
  | 'lib_library_carpet'
  | 'lib_library_carpet_pattern';

export interface LandmarkPart {
  kind: LandmarkPartKind;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  /** Optional RGB hex tint (used by prop_accent / concrete / emissive) */
  color?: number;
}

export type PortalDoorDestinationKind =
  | 'stairwell_portal'
  | 'recursion_self'
  | 'wakeup_return'
  | 'biome_transition';

export interface PortalDoorAnchor {
  id: string;
  /** Center of door threshold on the floor (y = floor level) */
  x: number;
  y: number;
  z: number;
  /** Unit normal pointing OUT into the corridor toward the player */
  normalX: number;
  normalZ: number;
  kind: PortalDoorDestinationKind;
  /** Optional target biome when kind === 'biome_transition' */
  targetTheme?: WorldBiomeTheme;
  /** Optional deterministic world coordinates inside the same realm for stairwell_portal */
  destX?: number;
  destY?: number;
  destZ?: number;
  destYaw?: number;
  labelRu?: string;
}

export interface ElevatorAnchor {
  id: string;
  /** Center of elevator cabin interior floor */
  x: number;
  y: number;
  z: number;
  /** Direction the elevator doors face (pointing out into the hall) */
  facingX: number;
  facingZ: number;
}

export interface BiomeTransitionAnchor {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  targetTheme: WorldBiomeTheme;
  style: 'portal_door' | 'door37' | 'drain_tunnel' | 'skylight_shaft' | 'archive_arch';
  labelRu: string;
}

export type BiomeAnomalyKind =
  // Archive (4 unique literary / horological / optical anomalies)
  | 'archive_book_vortex'
  | 'archive_living_catalog'
  | 'archive_armillary_clock'
  | 'archive_mirror_candelabra'
  // Atrium (4 unique architectural / acoustic / kinetic anomalies)
  | 'atrium_foucault_pendulum'
  | 'atrium_light_prism'
  | 'atrium_acoustic_fork'
  | 'atrium_crt_obelisk'
  // Sluices (4 unique hydraulic / pressure / rotational anomalies)
  | 'sluice_upward_waterfall'
  | 'sluice_phantom_rotor'
  | 'sluice_standing_membranes'
  | 'sluice_abyss_beacon'
  // Stairwell #37 (4 unique Soviet surreal anomalies)
  | 'stairwell_inverted_core'
  | 'stairwell_phantom_hoist'
  | 'stairwell_letter_swarm'
  | 'stairwell_floating_payphone';

export interface BiomeAnomalySpec {
  id: string;
  kind: BiomeAnomalyKind;
  x: number;
  y: number;
  z: number;
  radius: number;
  seed: number;
  labelRu: string;
}

export interface LandmarkAnchor {
  x: number;
  y: number;
  z: number;
  kind:
    | 'pool'
    | 'bus_stop'
    | 'floating_office'
    | 'supermarket_rack'
    | 'waterfall'
    | 'monolith_sphere'
    | 'survivor_camp'
    | 'sluice_basin'
    | 'door37_enfilade'
    | 'stairwell37_shaft'
    | 'escalator_concourse'
    | 'turbine_well'
    | 'attic_machine'
    | 'archive_sky_scriptorium'
    // 4 Archive rare hard-to-reach secrets
    | 'secret_archive_scriptorium'
    | 'secret_archive_card_spire'
    | 'secret_archive_frozen_clock'
    | 'secret_archive_mirror_rotunda'
    // 4 Atrium rare hard-to-reach secrets
    | 'secret_atrium_pendulum'
    | 'secret_atrium_conservatory'
    | 'secret_atrium_acoustic_hall'
    | 'secret_atrium_sky_booth'
    // 4 Sluices rare hard-to-reach secrets
    | 'secret_sluice_caisson'
    | 'secret_sluice_abyss_turbine'
    | 'secret_sluice_pressure_vault'
    | 'secret_sluice_beacon'
    // 4 Stairwell #37 rare hard-to-reach secrets
    | 'secret_stairwell_inverted'
    | 'secret_stairwell_phantom_hoist'
    | 'secret_stairwell_mailbox_shrine'
    | 'secret_stairwell_payphone_altar'
    // Library teleport anchors
    | 'library_teleport';
  labelRu: string;
}

export interface ChunkLandmarkOutput {
  parts: LandmarkPart[];
  colliders: AABBCollider[];
  waters: WaterVolume[];
  anchors: LandmarkAnchor[];
}

function pushBoxCollider(
  out: AABBCollider[],
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  surface: SurfaceMaterial = 'concrete'
): void {
  out.push({
    minX: x - sx * 0.5,
    maxX: x + sx * 0.5,
    minZ: z - sz * 0.5,
    maxZ: z + sz * 0.5,
    minY: y - sy * 0.5,
    topY: y + sy * 0.5,
    surface,
  });
}

/**
 * Generates a swimmable turquoise concrete pool tower (Photo 1) or flooded brutalist basin (Photo 2).
 * Built with walkable rim ledges, open entry step, solid bottom, and a WaterVolume.
 */
function buildPoolLandmark(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number,
  w: number,
  d: number,
  depth: number,
  isAtrium: boolean
): void {
  const wallT = 0.65;
  const floorT = 0.45;
  const innerW = w - wallT * 2;
  const innerD = d - wallT * 2;
  const bottomY = baseY - depth;
  const surfaceY = baseY - 0.22;

  // Solid pool bottom (tiled in Atrium, brutalist concrete in Sluice)
  const tileKind: LandmarkPartKind = isAtrium ? 'pool_tile' : 'concrete';
  out.parts.push({ kind: tileKind, x: cx, y: bottomY - floorT * 0.5, z: cz, sx: w, sy: floorT, sz: d });
  pushBoxCollider(out.colliders, cx, bottomY - floorT * 0.5, cz, w, floorT, d, 'concrete');

  // Four enclosing basin walls with walkable rim at y = baseY + 0.12
  const wallH = depth + 0.32;
  const wallMidY = bottomY + wallH * 0.5;
  // North & South rims
  for (const s of [-1, 1]) {
    const wz = cz + s * (d * 0.5 - wallT * 0.5);
    out.parts.push({ kind: 'concrete', x: cx, y: wallMidY, z: wz, sx: w, sy: wallH, sz: wallT });
    out.parts.push({ kind: tileKind, x: cx, y: bottomY + depth * 0.5, z: wz - s * (wallT * 0.5 + 0.03), sx: innerW, sy: depth, sz: 0.06 });
    pushBoxCollider(out.colliders, cx, wallMidY, wz, w, wallH, wallT, 'concrete');
  }
  // West & East rims
  for (const s of [-1, 1]) {
    const wx = cx + s * (w * 0.5 - wallT * 0.5);
    out.parts.push({ kind: 'concrete', x: wx, y: wallMidY, z: cz, sx: wallT, sy: wallH, sz: innerD });
    out.parts.push({ kind: tileKind, x: wx - s * (wallT * 0.5 + 0.03), y: bottomY + depth * 0.5, z: cz, sx: 0.06, sy: depth, sz: innerD });
    pushBoxCollider(out.colliders, wx, wallMidY, cz, wallT, wallH, innerD, 'concrete');
  }

  // Submerged entry steps on the +Z side so players can easily walk in & climb back out
  for (let step = 0; step < 3; step++) {
    const stepY = bottomY + 0.35 + step * 0.55;
    const stepZ = cz + innerD * 0.5 - 0.45 - (2 - step) * 0.55;
    out.parts.push({ kind: tileKind, x: cx, y: stepY - 0.16, z: stepZ, sx: 2.2, sy: 0.32, sz: 0.55 });
    pushBoxCollider(out.colliders, cx, stepY - 0.16, stepZ, 2.2, 0.32, 0.55, 'concrete');
  }

  // Surrounding walkable concrete deck skirt so players can walk around the pool edge
  const deckW = w + 3.2;
  const deckD = d + 3.2;
  for (const s of [-1, 1]) {
    const sz = cz + s * (d * 0.5 + 0.8);
    out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.25, z: sz, sx: deckW, sy: 0.5, sz: 1.6 });
    pushBoxCollider(out.colliders, cx, baseY - 0.25, sz, deckW, 0.5, 1.6, 'concrete');
    const sx = cx + s * (w * 0.5 + 0.8);
    out.parts.push({ kind: 'concrete', x: sx, y: baseY - 0.25, z: cz, sx: 1.6, sy: 0.5, sz: d });
    pushBoxCollider(out.colliders, sx, baseY - 0.25, cz, 1.6, 0.5, d, 'concrete');
  }

  // Support plinth plunging into the chasm below (like the concrete pool tower in Photo 1)
  out.parts.push({ kind: 'concrete', x: cx, y: bottomY - 5.5, z: cz, sx: w * 0.92, sy: 10.6, sz: d * 0.92 });

  // Soft underwater turquoise strip lights on the inner walls for Atrium pool
  if (isAtrium) {
    out.parts.push({
      kind: 'emissive_blue',
      x: cx,
      y: bottomY + depth * 0.55,
      z: cz - innerD * 0.5 + 0.08,
      sx: innerW * 0.72,
      sy: 0.14,
      sz: 0.06,
      color: 0x5ae8f2,
    });
    out.parts.push({
      kind: 'emissive_blue',
      x: cx,
      y: bottomY + depth * 0.55,
      z: cz + innerD * 0.5 - 0.08,
      sx: innerW * 0.72,
      sy: 0.14,
      sz: 0.06,
      color: 0x5ae8f2,
    });
  }

  // Swimmable WaterVolume
  out.waters.push({
    minX: cx - innerW * 0.5,
    maxX: cx + innerW * 0.5,
    minZ: cz - innerD * 0.5,
    maxZ: cz + innerD * 0.5,
    bottomY,
    surfaceY,
    kind: 'pool',
  });

  out.anchors.push({
    x: cx,
    y: baseY + 0.25,
    z: cz + d * 0.5 + 0.9,
    kind: isAtrium ? 'pool' : 'sluice_basin',
    labelRu: isAtrium ? 'Бирюзовый бассейн' : 'Затопленный резервуар',
  });
}

/**
 * Generates an uncanny liminal bus stop + row of wall payphones on an overpass (Photo 1).
 */
function buildBusStopAndPayphones(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number
): void {
  // Walkable concrete overpass deck
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.28, z: cz, sx: 11.0, sy: 0.56, sz: 4.4 });
  pushBoxCollider(out.colliders, cx, baseY - 0.28, cz, 11.0, 0.56, 4.4, 'concrete');

  // Bus stop shelter frame + bench + translucent canopy
  const sx = cx + 1.8;
  const sz = cz - 0.8;
  // Steel posts
  for (const px of [-1.8, 1.8]) {
    for (const pz of [-0.65, 0.65]) {
      out.parts.push({ kind: 'prop_accent', x: sx + px, y: baseY + 1.35, z: sz + pz, sx: 0.09, sy: 2.7, sz: 0.09, color: 0x2c3640 });
    }
  }
  // Curved-look dark canopy roof + glass back panel
  out.parts.push({ kind: 'prop_accent', x: sx, y: baseY + 2.72, z: sz, sx: 3.9, sy: 0.10, sz: 1.65, color: 0x2a333c });
  out.parts.push({ kind: 'glass_cyan', x: sx, y: baseY + 1.45, z: sz - 0.65, sx: 3.55, sy: 2.2, sz: 0.06, color: 0x89aab8 });
  // Bench
  out.parts.push({ kind: 'prop_accent', x: sx, y: baseY + 0.48, z: sz - 0.2, sx: 2.6, sy: 0.08, sz: 0.48, color: 0x6b5642 });
  pushBoxCollider(out.colliders, sx, baseY + 0.26, sz - 0.2, 2.6, 0.52, 0.48, 'wood');
  // Subtle illuminated timetable box
  out.parts.push({ kind: 'emissive_warm', x: sx - 1.85, y: baseY + 1.5, z: sz, sx: 0.14, sy: 1.3, sz: 0.9, color: 0xf6e6be });

  // Wall behind the left side with a row of 4 payphones + two closed doors
  const wx = cx - 2.6;
  const wz = cz - 1.85;
  out.parts.push({ kind: 'concrete', x: wx, y: baseY + 1.9, z: wz, sx: 5.4, sy: 3.8, sz: 0.42 });
  pushBoxCollider(out.colliders, wx, baseY + 1.9, wz, 5.4, 3.8, 0.42, 'concrete');
  for (let p = 0; p < 4; p++) {
    const px = wx - 1.15 + p * 0.76;
    out.parts.push({ kind: 'prop_accent', x: px, y: baseY + 1.42, z: wz + 0.30, sx: 0.34, sy: 0.54, sz: 0.20, color: 0x3b444c });
    out.parts.push({ kind: 'prop_accent', x: px + 0.02, y: baseY + 1.45, z: wz + 0.41, sx: 0.18, sy: 0.24, sz: 0.05, color: 0x9aa4ab });
  }
  for (const dx of [-2.1, 2.1]) {
    out.parts.push({ kind: 'prop_accent', x: wx + dx, y: baseY + 1.15, z: wz + 0.24, sx: 1.05, sy: 2.28, sz: 0.08, color: 0x52483e });
  }

  out.anchors.push({
    x: cx,
    y: baseY + 0.2,
    z: cz + 1.2,
    kind: 'bus_stop',
    labelRu: 'Остановка и таксофоны в пустоте',
  });
}

/**
 * Generates an open-sided floating miniature office room with sofa, desk & glowing monitor (Photo 1).
 */
function buildFloatingOffice(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number
): void {
  const w = 5.4, d = 5.2, h = 3.2;
  // Floor & Roof slabs
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.18, z: cz, sx: w, sy: 0.36, sz: d });
  pushBoxCollider(out.colliders, cx, baseY - 0.18, cz, w, 0.36, d, 'concrete');
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + h + 0.16, z: cz, sx: w, sy: 0.32, sz: d });
  pushBoxCollider(out.colliders, cx, baseY + h + 0.16, cz, w, 0.32, d, 'concrete');
  // Warm interior ceiling panel
  out.parts.push({ kind: 'emissive_warm', x: cx, y: baseY + h - 0.03, z: cz, sx: w * 0.65, sy: 0.06, sz: d * 0.65, color: 0xf7e4b6 });
  // Back & right walls (front + left open to the void like a diorama!)
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + h * 0.5, z: cz - d * 0.5 + 0.14, sx: w, sy: h, sz: 0.28, color: 0xc2b8a3 });
  pushBoxCollider(out.colliders, cx, baseY + h * 0.5, cz - d * 0.5 + 0.14, w, h, 0.28, 'concrete');
  out.parts.push({ kind: 'concrete', x: cx + w * 0.5 - 0.14, y: baseY + h * 0.5, z: cz, sx: 0.28, sy: h, sz: d, color: 0xbcb29d });
  pushBoxCollider(out.colliders, cx + w * 0.5 - 0.14, baseY + h * 0.5, cz, 0.28, h, d, 'concrete');
  // Slender column underneath
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 6.5, z: cz, sx: 0.9, sy: 12.6, sz: 0.9 });

  // Office carpet
  out.parts.push({ kind: 'prop_accent', x: cx, y: baseY + 0.02, z: cz, sx: w - 0.9, sy: 0.04, sz: d - 0.9, color: 0x86745d });
  // Desk + glowing blue monitor
  out.parts.push({ kind: 'prop_accent', x: cx + 0.7, y: baseY + 0.42, z: cz - 1.2, sx: 1.8, sy: 0.84, sz: 0.85, color: 0x6b4f35 });
  pushBoxCollider(out.colliders, cx + 0.7, baseY + 0.42, cz - 1.2, 1.8, 0.84, 0.85, 'wood');
  out.parts.push({ kind: 'emissive_blue', x: cx + 0.7, y: baseY + 1.16, z: cz - 1.32, sx: 0.88, sy: 0.52, sz: 0.08, color: 0x7bcaff });
  // Sofa on left
  out.parts.push({ kind: 'prop_accent', x: cx - 1.4, y: baseY + 0.36, z: cz + 0.4, sx: 0.95, sy: 0.72, sz: 2.1, color: 0x4b4a46 });
  pushBoxCollider(out.colliders, cx - 1.4, baseY + 0.36, cz + 0.4, 0.95, 0.72, 2.1, 'wood');

  out.anchors.push({
    x: cx - 0.4,
    y: baseY + 0.2,
    z: cz + 1.4,
    kind: 'floating_office',
    labelRu: 'Парящий офис',
  });
}

/**
 * Generates an out-of-place supermarket aisle rack balanced on a narrow beam over the abyss (Photo 1).
 */
function buildSupermarketBeam(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number
): void {
  const len = 10.5;
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.28, z: cz, sx: len, sy: 0.56, sz: 2.8 });
  pushBoxCollider(out.colliders, cx, baseY - 0.28, cz, len, 0.56, 2.8, 'concrete');

  // White metal supermarket gondola rack
  out.parts.push({ kind: 'prop_accent', x: cx, y: baseY + 1.15, z: cz, sx: len - 1.2, sy: 2.2, sz: 0.86, color: 0xd9d6ce });
  pushBoxCollider(out.colliders, cx, baseY + 1.15, cz, len - 1.2, 2.2, 0.86, 'wood');

  // Rows of colorful product blocks on both sides
  const colors = [0xb94a3e, 0xd8a842, 0x457ea8, 0x568d54, 0xd6cfc2, 0xc96e3a];
  for (let row = 0; row < 3; row++) {
    const py = baseY + 0.45 + row * 0.62;
    for (let i = 0; i < 8; i++) {
      const px = cx - 3.6 + i * 1.02;
      const col = colors[(i + row * 3) % colors.length];
      out.parts.push({ kind: 'prop_accent', x: px, y: py, z: cz + 0.46, sx: 0.76, sy: 0.38, sz: 0.14, color: col });
      out.parts.push({ kind: 'prop_accent', x: px, y: py, z: cz - 0.46, sx: 0.76, sy: 0.38, sz: 0.14, color: colors[(i + row + 2) % colors.length] });
    }
  }

  out.anchors.push({
    x: cx,
    y: baseY + 0.2,
    z: cz + 1.05,
    kind: 'supermarket_rack',
    labelRu: 'Стеллаж супермаркета над бездной',
  });
}

/**
 * Generates a waterfall cascading directly from a concrete ledge into the chasm (Photo 1).
 */
function buildWaterfallLedge(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number
): void {
  // Wet feeder trough on top of the ledge
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.22, z: cz - 1.6, sx: 4.2, sy: 0.44, sz: 3.4 });
  pushBoxCollider(out.colliders, cx, baseY - 0.22, cz - 1.6, 4.2, 0.44, 3.4, 'concrete');
  out.waters.push({
    minX: cx - 1.5,
    maxX: cx + 1.5,
    minZ: cz - 3.0,
    maxZ: cz + 0.08,
    bottomY: baseY - 0.08,
    surfaceY: baseY + 0.08,
    kind: 'shallow',
  });
  // Vertical animated waterfall curtain plunging 22m down
  out.waters.push({
    minX: cx - 1.35,
    maxX: cx + 1.35,
    minZ: cz + 0.02,
    maxZ: cz + 0.34,
    bottomY: baseY - 22.0,
    surfaceY: baseY + 0.06,
    kind: 'waterfall',
    rotY: 0,
  });

  out.anchors.push({
    x: cx,
    y: baseY + 0.2,
    z: cz - 1.8,
    kind: 'waterfall',
    labelRu: 'Водопад в бездну',
  });
}

/**
 * Generates the monumental polished Black Monolith Sphere on concentric stepped rings surrounded
 * by shallow reflective water + survivor chalk markings (Photo 2).
 */
function buildMonolithSphereAndCamp(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number
): void {
  // Huge brutalist platform with recessed shallow reflective water basin
  const platW = 14.0, platD = 14.0;
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.55, z: cz, sx: platW, sy: 0.7, sz: platD });
  pushBoxCollider(out.colliders, cx, baseY - 0.55, cz, platW, 0.7, platD, 'concrete');

  // Shallow ankle-deep reflective water covering the basin (walkable with splash SFX!)
  out.waters.push({
    minX: cx - platW * 0.46,
    maxX: cx + platW * 0.46,
    minZ: cz - platD * 0.46,
    maxZ: cz + platD * 0.46,
    bottomY: baseY - 0.20,
    surfaceY: baseY + 0.10,
    kind: 'shallow',
  });

  // Stepped concentric pedestal rings around the sphere
  const rings = [
    { s: 7.4, h: 0.42, y: baseY + 0.04 },
    { s: 5.8, h: 0.48, y: baseY + 0.46 },
    { s: 4.2, h: 0.44, y: baseY + 0.86 },
  ];
  for (const r of rings) {
    out.parts.push({ kind: 'concrete', x: cx, y: r.y, z: cz, sx: r.s, sy: r.h, sz: r.s, color: 0x5c6266 });
    pushBoxCollider(out.colliders, cx, r.y, cz, r.s, r.h, r.s, 'concrete');
  }

  // Polished colossal Black Monolith Sphere (R = 2.15m)
  out.parts.push({
    kind: 'monolith_sphere',
    x: cx,
    y: baseY + 3.0,
    z: cz,
    sx: 2.15,
    sy: 2.15,
    sz: 2.15,
  });
  pushBoxCollider(out.colliders, cx, baseY + 3.0, cz, 3.6, 3.6, 3.6, 'concrete');

  // Parapet wall along the +Z approach with survivor chalk writing ("НАЗАД   ВОДА →") + backpack & water bottle
  const parZ = cz + platD * 0.5 - 0.35;
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + 0.52, z: parZ, sx: platW, sy: 1.04, sz: 0.62 });
  pushBoxCollider(out.colliders, cx, baseY + 0.52, parZ, platW, 1.04, 0.62, 'concrete');
  // Chalk markings facing the player
  out.parts.push({ kind: 'chalk_0', x: cx - 1.8, y: baseY + 0.58, z: parZ + 0.33, sx: 2.8, sy: 0.82, sz: 0.03 });
  // Dry ledge beside parapet with abandoned backpack & water bottle
  out.parts.push({ kind: 'concrete', x: cx + 2.4, y: baseY - 0.14, z: parZ + 1.5, sx: 5.2, sy: 0.48, sz: 2.6 });
  pushBoxCollider(out.colliders, cx + 2.4, baseY - 0.14, parZ + 1.5, 5.2, 0.48, 2.6, 'concrete');
  // Backpack
  out.parts.push({ kind: 'prop_accent', x: cx + 3.1, y: baseY + 0.30, z: parZ + 1.35, sx: 0.52, sy: 0.42, sz: 0.36, rotY: 0.42, color: 0x3b3e38 });
  // Plastic bottle near water spout
  out.parts.push({ kind: 'glass_cyan', x: cx + 1.2, y: baseY + 0.24, z: parZ + 0.72, sx: 0.11, sy: 0.28, sz: 0.11, color: 0xaad8ec });

  // Heavy brutalist overhead bridge beams framing the sphere (Photo 2)
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + 7.2, z: cz - 3.6, sx: platW + 2, sy: 1.5, sz: 1.4 });
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + 7.2, z: cz + 3.6, sx: platW + 2, sy: 1.5, sz: 1.4 });

  out.anchors.push({
    x: cx + 1.8,
    y: baseY + 0.25,
    z: parZ + 1.6,
    kind: 'monolith_sphere',
    labelRu: 'Чёрная Сфера Монолита',
  });
}

/**
 * Generates the Recursive Stairwell #37 Enfilade & Vertical Shaft (Photo 3):
 * Repeating green-and-white peeling walls, identical wooden doors numbered "37",
 * nested open door frames, mailboxes, overhead wire bundles, warm bulbs & twilight-blue windows!
 */
function buildRecursiveStairwell37(
  out: ChunkLandmarkOutput,
  cx: number,
  baseY: number,
  cz: number,
  levels = 3
): void {
  const corW = 3.2;
  const segLen = 3.6;
  const levelH = 3.35;

  // 1. Recursive horizontal enfilade of 4 nested identical door frames #37 (Photo 3 left)
  const frameCount = 4;
  const totalLen = frameCount * segLen;
  // Continuous concrete floor & ceiling for the enfilade
  out.parts.push({ kind: 'concrete', x: cx, y: baseY - 0.16, z: cz - totalLen * 0.5, sx: corW + 0.6, sy: 0.32, sz: totalLen + 1.0, color: 0x908f89 });
  pushBoxCollider(out.colliders, cx, baseY - 0.16, cz - totalLen * 0.5, corW + 0.6, 0.32, totalLen + 1.0, 'concrete');
  out.parts.push({ kind: 'concrete', x: cx, y: baseY + levelH + 0.14, z: cz - totalLen * 0.5, sx: corW + 0.6, sy: 0.28, sz: totalLen + 1.0, color: 0xbcb8ab });
  pushBoxCollider(out.colliders, cx, baseY + levelH + 0.14, cz - totalLen * 0.5, corW + 0.6, 0.28, totalLen + 1.0, 'concrete');

  // Two-tone green-and-white side walls
  for (const s of [-1, 1]) {
    const wx = cx + s * (corW * 0.5 + 0.12);
    out.parts.push({ kind: 'stairwell_wall', x: wx, y: baseY + levelH * 0.5, z: cz - totalLen * 0.5, sx: 0.24, sy: levelH, sz: totalLen });
    pushBoxCollider(out.colliders, wx, baseY + levelH * 0.5, cz - totalLen * 0.5, 0.24, levelH, totalLen, 'concrete');
  }

  for (let i = 0; i < frameCount; i++) {
    const fz = cz - 0.8 - i * segLen;
    // Wooden jambs + lintel + open wooden door #37 swung inward to the left (exact Photo 3 motif!)
    out.parts.push({ kind: 'prop_accent', x: cx - 0.88, y: baseY + 1.25, z: fz, sx: 0.16, sy: 2.5, sz: 0.24, color: 0x7c5b38 });
    out.parts.push({ kind: 'prop_accent', x: cx + 0.88, y: baseY + 1.25, z: fz, sx: 0.16, sy: 2.5, sz: 0.24, color: 0x7c5b38 });
    out.parts.push({ kind: 'prop_accent', x: cx, y: baseY + 2.52, z: fz, sx: 1.92, sy: 0.18, sz: 0.24, color: 0x7c5b38 });
    // Upper transom wall above each doorway
    out.parts.push({ kind: 'stairwell_wall', x: cx, y: baseY + 2.98, z: fz, sx: corW, sy: 0.74, sz: 0.22 });
    // Side wall pillars narrowing to the doorway
    out.parts.push({ kind: 'stairwell_wall', x: cx - 1.28, y: baseY + 1.3, z: fz, sx: 0.64, sy: 2.6, sz: 0.22 });
    out.parts.push({ kind: 'stairwell_wall', x: cx + 1.28, y: baseY + 1.3, z: fz, sx: 0.64, sy: 2.6, sz: 0.22 });
    // Open door #37 swung open on the left side
    out.parts.push({ kind: 'door_37', x: cx - 0.82, y: baseY + 1.22, z: fz + 0.56, sx: 0.08, sy: 2.38, sz: 1.06, rotY: 0.14 });
    // Overhead dark bundle of hallway wires
    out.parts.push({ kind: 'prop_accent', x: cx, y: baseY + 2.74, z: fz + 0.14, sx: corW - 0.2, sy: 0.07, sz: 0.06, color: 0x26282a });
    // Row of Soviet grey metal mailboxes on left wall
    out.parts.push({ kind: 'prop_accent', x: cx - corW * 0.5 + 0.10, y: baseY + 1.55, z: fz - 1.4, sx: 0.18, sy: 0.78, sz: 1.05, color: 0x626a6d });
    // Bare warm incandescent bulb overhead
    out.parts.push({ kind: 'emissive_warm', x: cx, y: baseY + levelH - 0.12, z: fz - segLen * 0.5, sx: 0.20, sy: 0.20, sz: 0.20, color: 0xffd78c });
  }

  // 2. Recursive stacked vertical stairwell shaft at the far end of the enfilade (Photo 3 right)
  const shaftZ = cz - totalLen - 3.6;
  const shaftW = 6.8;
  const shaftD = 6.8;
  for (let lv = 0; lv < levels; lv++) {
    const ly = baseY + (lv - 1) * levelH;
    // Landing floor (south half & north half with open central stairwell void!)
    out.parts.push({ kind: 'concrete', x: cx, y: ly - 0.14, z: shaftZ + 2.1, sx: shaftW, sy: 0.28, sz: 2.4, color: 0x8e8d87 });
    pushBoxCollider(out.colliders, cx, ly - 0.14, shaftZ + 2.1, shaftW, 0.28, 2.4, 'concrete');
    out.parts.push({ kind: 'concrete', x: cx, y: ly + levelH * 0.5 - 0.14, z: shaftZ - 2.1, sx: shaftW, sy: 0.28, sz: 2.4, color: 0x8e8d87 });
    pushBoxCollider(out.colliders, cx, ly + levelH * 0.5 - 0.14, shaftZ - 2.1, shaftW, 0.28, 2.4, 'concrete');

    // Green metal railings overlooking the recursive central shaft
    out.parts.push({ kind: 'prop_accent', x: cx, y: ly + 0.56, z: shaftZ + 0.92, sx: shaftW - 0.8, sy: 0.08, sz: 0.08, color: 0x3b634d });
    out.parts.push({ kind: 'prop_accent', x: cx, y: ly + 0.98, z: shaftZ + 0.92, sx: shaftW - 0.8, sy: 0.08, sz: 0.10, color: 0x5c4632 });

    // Climbing stair steps on the right (+X) and returning steps on the left (-X)
    const steps = 6;
    for (let st = 0; st < steps; st++) {
      const frac = (st + 0.5) / steps;
      const stepY1 = ly + frac * (levelH * 0.5);
      const stepZ1 = shaftZ + 0.85 - frac * 1.9;
      out.parts.push({ kind: 'concrete', x: cx + 2.1, y: stepY1 - 0.14, z: stepZ1, sx: 2.2, sy: 0.28, sz: 0.42, color: 0x8b8a84 });
      pushBoxCollider(out.colliders, cx + 2.1, stepY1 - 0.14, stepZ1, 2.2, 0.28, 0.42, 'concrete');

      const stepY2 = ly + levelH * 0.5 + frac * (levelH * 0.5);
      const stepZ2 = shaftZ - 0.85 + frac * 1.9;
      out.parts.push({ kind: 'concrete', x: cx - 2.1, y: stepY2 - 0.14, z: stepZ2, sx: 2.2, sy: 0.28, sz: 0.42, color: 0x8b8a84 });
      pushBoxCollider(out.colliders, cx - 2.1, stepY2 - 0.14, stepZ2, 2.2, 0.28, 0.42, 'concrete');
    }

    // Back wall with identical door #37 + tall twilight-blue window into the void!
    const backZ = shaftZ - shaftD * 0.5 - 0.12;
    out.parts.push({ kind: 'stairwell_wall', x: cx - 1.7, y: ly + levelH * 0.5, z: backZ, sx: 3.4, sy: levelH, sz: 0.24 });
    pushBoxCollider(out.colliders, cx - 1.7, ly + levelH * 0.5, backZ, 3.4, levelH, 0.24, 'concrete');
    out.parts.push({ kind: 'door_37', x: cx - 1.5, y: ly + levelH * 0.5 + 1.15, z: backZ + 0.15, sx: 1.08, sy: 2.32, sz: 0.08 });
    // Glowing twilight-blue stairwell window pane
    out.parts.push({ kind: 'emissive_blue', x: cx + 1.65, y: ly + levelH * 0.5 + 1.15, z: backZ + 0.08, sx: 1.85, sy: 2.2, sz: 0.10, color: 0x628fd6 });
    // Side walls of shaft
    for (const s of [-1, 1]) {
      const wx = cx + s * (shaftW * 0.5 + 0.12);
      out.parts.push({ kind: 'stairwell_wall', x: wx, y: ly + levelH * 0.5, z: shaftZ, sx: 0.24, sy: levelH, sz: shaftD });
      pushBoxCollider(out.colliders, wx, ly + levelH * 0.5, shaftZ, 0.24, levelH, shaftD, 'concrete');
    }
    // Warm ceiling bulb on each repeating level
    out.parts.push({ kind: 'emissive_warm', x: cx, y: ly + levelH - 0.15, z: shaftZ - 1.6, sx: 0.22, sy: 0.22, sz: 0.22, color: 0xffd584 });
  }

  out.anchors.push({
    x: cx,
    y: baseY + 0.2,
    z: cz - 0.4,
    kind: 'door37_enfilade',
    labelRu: 'Анфилада дверей №37',
  });
  out.anchors.push({
    x: cx,
    y: baseY + 0.2,
    z: shaftZ + 1.8,
    kind: 'stairwell37_shaft',
    labelRu: 'Рекурсивная шахта подъезда №37',
  });
}

/**
 * Generates deterministic gigastructure landmarks & water volumes for chunk `(cx, cz, tier)`.
 * Runs inside the chunk worker pool and directly feeds RegionMeshBatcher (zero extra draw calls per prop!).
 */
export function generateChunkLandmarks(
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number,
  theme: WorldBiomeTheme,
  chunkSpan: number,
  tierBaseY: number
): ChunkLandmarkOutput {
  const out: ChunkLandmarkOutput = { parts: [], colliders: [], waters: [], anchors: [] };
  const centerX = (cx + 0.5) * chunkSpan;
  const centerZ = (cz + 0.5) * chunkSpan;

  // Mega-Atrium luminous overhead coffered skylight canopy across upper tier ceiling
  if (theme === 'atrium' && tier >= 0) {
    out.parts.push({
      kind: 'emissive_warm',
      x: centerX,
      y: tierBaseY + 16.55,
      z: centerZ,
      sx: chunkSpan * 0.96,
      sy: 0.16,
      sz: chunkSpan * 0.96,
      color: 0xf4e8ce,
    });
  }

  // Guaranteed signature hero landmarks right ahead of spawn so each Variant B biome feels immediately unmistakable!
  if (tier === 0 && cx === 0 && cz === -1) {
    if (theme === 'atrium') {
      buildBusStopAndPayphones(out, -5.5, 0.2, -13.5);
      buildWaterfallLedge(out, -9.8, 0.2, -13.2);
      buildPoolLandmark(out, 9.5, 0.2, -19.5, 8.2, 6.2, 2.35, true);
      buildFloatingOffice(out, -1.0, 3.8, -23.0);
      return out;
    }
    if (theme === 'sluice') {
      buildMonolithSphereAndCamp(out, 0.0, 0.0, -18.5);
      buildPoolLandmark(out, 11.5, 0.0, -12.5, 7.6, 5.8, 2.45, false);
      return out;
    }
    if (theme === 'stairwell') {
      buildRecursiveStairwell37(out, 0.0, 0.0, -9.5, 4);
      return out;
    }
  }

  // Keep immediate spawn balcony clear
  if (tier === 0 && Math.abs(cx) <= 0 && cz === 0) {
    return out;
  }

  // Deterministic scattered gigastructure points of interest across chunks
  const roll = hash3i(cx, tier, cz, worldSeed + 9143);
  if (roll > 0.36) return out;

  const sub = hash3i(cx * 7 + 3, tier * 13, cz * 5 - 1, worldSeed + 9277);
  const offsetX = (hash3i(cx, tier, cz, worldSeed + 9311) - 0.5) * (chunkSpan * 0.32);
  const offsetZ = (hash3i(cx, tier, cz, worldSeed + 9341) - 0.5) * (chunkSpan * 0.32);
  const lx = centerX + offsetX;
  const lz = centerZ + offsetZ;
  const ly = tierBaseY + Math.floor(hash3i(cx, tier, cz, worldSeed + 9391) * 5) * 1.5;

  if (theme === 'atrium') {
    if (sub < 0.24) buildPoolLandmark(out, lx, ly, lz, 7.8, 5.8, 2.35, true);
    else if (sub < 0.44) buildBusStopAndPayphones(out, lx, ly, lz);
    else if (sub < 0.64) buildFloatingOffice(out, lx, ly + 2.0, lz);
    else if (sub < 0.82) buildSupermarketBeam(out, lx, ly, lz);
    else buildWaterfallLedge(out, lx, ly + 1.5, lz);
  } else if (theme === 'sluice') {
    if (sub < 0.34) buildMonolithSphereAndCamp(out, lx, ly, lz);
    else if (sub < 0.68) buildPoolLandmark(out, lx, ly, lz, 8.0, 6.0, 2.5, false);
    else if (sub < 0.88) buildWaterfallLedge(out, lx, ly + 2.0, lz);
    else {
      // Rare liminal intrusion of Stairwell #37 or Bus Stop inside the Sluice!
      buildBusStopAndPayphones(out, lx, ly, lz);
    }
  } else if (theme === 'stairwell') {
    if (sub < 0.68) buildRecursiveStairwell37(out, lx, ly, lz, 3);
    else if (sub < 0.86) buildFloatingOffice(out, lx, ly + 1.2, lz);
    else buildPoolLandmark(out, lx, ly, lz, 6.8, 5.2, 2.2, true);
  } else {
    // Classic Archive stays 100% pure Library: ZERO alien chunks from Atrium, Sluices, or Stairwell #37!
    return out;
  }

  return out;
}
