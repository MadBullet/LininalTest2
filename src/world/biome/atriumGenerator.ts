import { hash3i } from '../../utils/noise';
import type { ChunkData } from '../ChunkBuilder';
import {
  CHUNK_SIZE,
  placeSolid,
  placeDecor,
  placeSpringboardBlock,
  buildStairFlight,
  placeRootSegment,
  placeSlabWithStairCutout,
  buildRearWakeupDoorWall,
  registerPortalDoor37,
  placeParkourHint,
  getRareBiomeSecretIndex,
} from './biomeShared';

// ============================================================================
// 1. BRIGHT MEGA-ATRIUM ("Светлый Мега-Атриум")
// Zero floating lamps! Mandatory horizontal wallrun chasms, upward/forward
// springboard blocks with subtle terracotta-sand hints, pools, waterfalls,
// mundane fragments, and hidden real-time cross-biome transitions!
// ============================================================================

export function buildAtriumChunk(
  chunk: ChunkData,
  cx: number,
  cz: number,
  tier: number,
  worldSeed: number
): void {
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  const midX = ox + CHUNK_SIZE * 0.5;
  const midZ = oz + CHUNK_SIZE * 0.5;
  const base = tier * 30.0;
  const h0 = hash3i(cx, tier, cz, worldSeed + 1011);
  const h1 = hash3i(cx, tier, cz, worldSeed + 2027);
  const h2 = hash3i(cx, tier, cz, worldSeed + 3041);

  // Coffered luminous skylight slabs high above (attached to concrete beams — zero floating bulbs!)
  if (tier >= 0 && (Math.abs(cx + cz) % 2 === 0 || (cx === 0 && cz === 0))) {
    placeDecor(chunk, 'atrium_ceiling', midX, base + 24.5, midZ, CHUNK_SIZE - 0.6, 0.35, CHUNK_SIZE - 0.6);
  }

  // --- UNIQUE ATRIUM SPAWN GALLERY: (cx=-1..0, cz=0, tier=0) ---
  // Rear wall at z = +5.20 has a flush doorway opening directly into SovietWakeupRoom!
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const floorX = isRight ? 4.2 : -4.2;
    placeSolid(chunk, 'atrium_concrete', floorX, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, 'atrium_concrete', isRight, 7.2);
    // Side colonnade piers framing the hall
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 1.4, 1.35, 12.2, 1.35, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 7.6 : -7.6, 5.8, 4.6, 1.35, 12.2, 1.35, 'concrete');
    placeSolid(chunk, 'atrium_concrete', floorX, 7.1, 2.75, 8.4, 0.65, 5.5, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 8.15 : -8.15, 0.55, 2.75, 0.45, 1.1, 5.1, 'concrete', { railing: true });

    if (isRight) {
      // Flush ceiling light strip (no floating desk lamp!)
      placeDecor(chunk, 'emissive_warm', 0.0, 6.72, 2.4, 3.6, 0.12, 0.35);
      chunk.lamps.push({ x: 0.0, y: 5.0, z: 2.2, intensity: 4.8, unstable: false, phase: 0.3, fixture: 'none' });
    }
    return;
  }

  // Forward welcoming atrium concourse at (cx=-1..0, cz=-1, tier=0) with an introductory optional parkour side-wall
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    // Clear straight promenade x ∈ [-6.4, +6.4] leading straight ahead to pool & waterfall
    placeSolid(chunk, 'atrium_concrete', isRight ? 3.2 : -3.2, -0.35, midZ, 6.4, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.2 : -6.2, 6.5, midZ - 4.4, 1.3, 18.0, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', isRight ? 6.2 : -6.2, 6.5, midZ + 4.4, 1.3, 18.0, 1.3, 'concrete');
    // Upper skybridge gallery crossing 4.2m above (reachable via the springboard block on the right!)
    placeSolid(chunk, 'atrium_concrete', midX, 4.2, oz + 3.2, CHUNK_SIZE, 0.65, 4.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, 5.0, oz + 5.25, CHUNK_SIZE, 0.90, 0.28, 'concrete', { railing: true });

    if (isRight) {
      // Intro springboard bench + upward vertical wallrun panel leading up to the +4.2m gallery!
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', 4.6, 0.0, oz + 7.2, 2.0, 0.68, 1.15, 'z', 1);
      placeSolid(chunk, 'atrium_concrete', 5.9, 2.5, oz + 7.0, 0.45, 5.0, 5.8, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', 5.65, 2.2, oz + 7.0, 4.2, 1.35, 'x');
      chunk.lamps.push({ x: 1.5, y: 4.5, z: midZ, intensity: 4.8, unstable: false, phase: 1.1, fixture: 'none' });
    }
    return;
  }

  // --- DEDICATED ATRIUM SWIMMING POOL CHUNK (with overhead wallrun wall & springboard to upper terrace!) ---
  const isPoolChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.88);

  if (isPoolChunk) {
    const floorY = base;
    const poolBottom = floorY - 2.6;
    const waterY = floorY - 0.14;
    const basinW = 10.4;
    const basinL = 10.8;
    const rimW = (CHUNK_SIZE - basinW) * 0.5;
    const rimL = (CHUNK_SIZE - basinL) * 0.5;

    placeSolid(chunk, 'atrium_concrete', ox + rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - rimW * 0.5, floorY - 0.35, midZ, rimW, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + rimL * 0.5, basinW, 0.70, rimL, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.35, oz + CHUNK_SIZE - rimL * 0.5, basinW, 0.70, rimL, 'concrete');

    placeSolid(chunk, 'pool_tile', midX, poolBottom - 0.25, midZ, basinW + 0.4, 0.50, basinL + 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX - basinW * 0.5 - 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX + basinW * 0.5 + 0.2, (floorY + poolBottom) * 0.5, midZ, 0.4, 2.65, basinL, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ - basinL * 0.5 - 0.2, basinW, 2.65, 0.4, 'stone');
    placeSolid(chunk, 'pool_tile', midX, (floorY + poolBottom) * 0.5, midZ + basinL * 0.5 + 0.2, basinW, 2.65, 0.4, 'stone');

    for (let s = 0; s < 5; s++) {
      const sy = floorY - 0.45 - s * 0.42;
      const sz = midZ + basinL * 0.5 - 0.45 - s * 0.52;
      placeSolid(chunk, 'pool_tile', midX, sy - 0.16, sz, 3.4, 0.32, 0.54, 'stone');
    }

    // Parkour springboard bench on east rim + horizontal wallrun wall soaring above pool to upper balcony!
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 1.6, floorY, midZ + 4.2, 1.5, 0.68, 1.1, 'z', 1);
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 0.35, floorY + 3.0, midZ, 0.55, 6.2, 11.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + CHUNK_SIZE - 0.65, floorY + 2.5, midZ, 8.6, 1.4, 'x');
    // Elevated upper concrete balcony across north edge (only reachable via springboard + wallrun!)
    placeSolid(chunk, 'atrium_concrete', midX, floorY + 3.6, oz + 1.5, CHUNK_SIZE - 0.4, 0.55, 3.0, 'concrete');

    for (const [px, pz] of [
      [ox + 1.4, oz + 1.4],
      [ox + CHUNK_SIZE - 1.4, oz + 1.4],
      [ox + 1.4, oz + CHUNK_SIZE - 1.4],
      [ox + CHUNK_SIZE - 1.4, oz + CHUNK_SIZE - 1.4],
    ]) {
      placeSolid(chunk, 'atrium_concrete', px, floorY + 7.5, pz, 1.25, 16.0, 1.25, 'concrete');
    }

    chunk.waterVolumes.push({
      minX: midX - basinW * 0.5,
      maxX: midX + basinW * 0.5,
      minZ: midZ - basinL * 0.5,
      maxZ: midZ + basinL * 0.5,
      bottomY: poolBottom,
      surfaceY: waterY,
      kind: 'pool',
    });
    chunk.landmarkAnchors.push({ x: midX, y: floorY + 1.5, z: midZ + basinL * 0.5 + 1.4, kind: 'pool', labelRu: 'Атриумный бассейн' });
    chunk.lamps.push({ x: midX, y: floorY + 5.8, z: midZ, intensity: 5.5, unstable: false, phase: 0.7, fixture: 'none' });
    return;
  }

  // --- DEDICATED CLIFFSIDE WATERFALL CHUNK + PARKOUR LEDGE TO HIDDEN SLUICE TRANSITION ---
  const isWaterfallChunk =
    (tier === 0 && cx === -1 && cz === -2) ||
    (Math.abs(cx) + Math.abs(cz) >= 3 && h0 >= 0.79 && h0 <= 0.88);

  if (isWaterfallChunk) {
    const floorY = base;
    placeSolid(chunk, 'atrium_concrete', midX, floorY - 0.4, oz + 3.8, CHUNK_SIZE, 0.8, 7.6, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.2, floorY - 0.4, midZ + 3.2, 4.4, 0.8, 10.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 4.25, floorY + 0.5, midZ + 3.2, 0.3, 1.0, 10.0, 'concrete', { railing: true });
    // Springboard block on viewing bridge + sheer horizontal wallrun slab along the chasm to a hidden drainage ledge!
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 2.4, floorY, oz + 12.2, 1.8, 0.70, 1.1, 'z', 1);
    placeSolid(chunk, 'atrium_concrete', ox + 0.45, floorY + 2.2, midZ + 3.6, 0.65, 5.4, 9.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 0.80, floorY + 1.8, midZ + 3.6, 7.2, 1.35, 'x');
    // Hidden rocky/concrete drain shelf on far side across the waterfall chasm -> Flooded Sluices!
    placeSolid(chunk, 'sluice_concrete', ox + 3.0, floorY - 0.4, oz + 14.4, 5.2, 0.8, 4.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + 1.1, floorY + 1.3, oz + 14.4, 0.45, 2.8, 2.8, 'concrete');
    placeDecor(chunk, 'emissive_blue', ox + 1.36, floorY + 2.4, oz + 14.4, 0.08, 0.14, 1.8, { color: 0x729ab5 });
    if (Math.abs(cx) + Math.abs(cz) >= 3) {
      chunk.biomeTransitions.push({
        id: `atrium_wf_sluice_${cx}_${cz}_${tier}`,
        x: ox + 2.1,
        y: floorY + 1.1,
        z: oz + 14.4,
        radius: 1.45,
        targetTheme: 'sluice',
        style: 'drain_tunnel',
        labelRu: 'Водосброс в Затопленные Шлюзы',
      });
    }

    placeSolid(chunk, 'sluice_concrete', midX - 2.6, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 1.8, floorY - 0.15, oz + 7.45, 0.55, 0.9, 1.4, 'concrete');
    chunk.waterVolumes.push({
      minX: midX - 2.3,
      maxX: midX + 1.5,
      minZ: oz + 0.5,
      maxZ: oz + 7.65,
      bottomY: floorY - 0.05,
      surfaceY: floorY + 0.16,
      kind: 'shallow',
    });
    chunk.waterVolumes.push({
      minX: midX - 2.25,
      maxX: midX + 1.45,
      minZ: oz + 7.65,
      maxZ: oz + 7.95,
      bottomY: floorY - 19.5,
      surfaceY: floorY + 0.14,
      kind: 'waterfall',
      rotY: 0,
    });
    chunk.landmarkAnchors.push({ x: ox + CHUNK_SIZE - 2.2, y: floorY + 1.5, z: midZ + 3.2, kind: 'waterfall', labelRu: 'Обрыв с водопадом' });
    return;
  }

  // --- 4 RARE, UNIQUE, HARD-TO-REACH ATRIUM SECRETS (~8.5% total / ~2.1% each — ZERO generic spheres!) ---
  const atriumSecretIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9101);
  if (atriumSecretIdx >= 0) {
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');

    if (atriumSecretIdx === 0) {
      // ATRIUM SECRET #1: "Купол Маятника Фуко" (+9.6m) — Swinging Foucault Pendulum + Low-G!
      placeSolid(chunk, 'atrium_concrete', ox + 2.2, base + 5.6, midZ, 0.65, 11.4, 12.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.2, base + 5.6, midZ, 0.65, 11.4, 12.2, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 2.56, base + 3.2, midZ + 1.2, 7.2, 1.35, 'x');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + CHUNK_SIZE - 2.56, base + 6.8, midZ - 1.2, 7.2, 1.35, 'x');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 5.0, base, midZ + 4.2, 1.6, 0.74, 1.2, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 4.4, base + 3.6, midZ - 3.6, 3.6, 0.55, 3.6, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 5.2, base + 3.88, midZ - 2.2, 1.4, 0.68, 1.2, 'x', -1);
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 4.4, base + 6.9, midZ + 3.4, 3.6, 0.55, 3.6, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 4.8, base + 7.18, midZ + 1.8, 1.4, 0.68, 1.2, 'z', 1);
      placeSolid(chunk, 'atrium_concrete', midX, base + 9.6, midZ - 0.6, 7.6, 0.55, 7.6, 'concrete');
      for (const [cxOff, czOff] of [[-3.3, -3.3], [3.3, -3.3], [-3.3, 3.3], [3.3, 3.3]]) {
        placeSolid(chunk, 'atrium_concrete', midX + cxOff, base + 12.6, midZ - 0.6 + czOff, 0.48, 5.6, 0.48, 'concrete');
      }
      // Circular brass compass dial inset on observatory floor beneath the giant swinging pendulum
      placeDecor(chunk, 'prop_accent', midX, base + 9.90, midZ - 0.6, 3.6, 0.05, 3.6, { color: 0x5c4f3a });
      chunk.biomeAnomalies.push({
        id: `anom_atrium_pendulum_${cx}_${cz}_${tier}`,
        kind: 'atrium_foucault_pendulum',
        x: midX,
        y: base + 10.6,
        z: midZ - 0.6,
        radius: 5.5,
        seed: cx * 37 + cz * 19,
        labelRu: 'Маятник Невозможной Гравитации',
      });
      chunk.plaques.push({
        x: midX,
        y: base + 9.90,
        z: midZ + 2.3,
        rotY: 0,
        variant: 2,
        codeText: 'СЕКРЕТ АТРИУМА · КУПОЛ МАЯТНИКА',
        subText: 'Бронзовый отвес раскачивается по кругу, который никому не удавалось измерить. Здесь тело весит вдвое меньше.',
        noteId: `secret_atrium_pendulum_${cx}_${cz}_${tier}`,
        loreIdx: 22,
      });
      chunk.lamps.push({ x: midX, y: base + 14.0, z: midZ - 0.6, intensity: 6.0, unstable: false, phase: 0.8, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX, y: base + 10.8, z: midZ - 0.6, kind: 'secret_atrium_pendulum', labelRu: 'Купол Маятника Фуко' });
      return;
    }

    if (atriumSecretIdx === 1) {
      // ATRIUM SECRET #2: "Стеклянный Зимний Сад в Пустоте" (+7.4m) — Rotating Light Prism Conservatory!
      const gy = base + 7.4;
      buildStairFlight(chunk, 'atrium_concrete', ox + 3.2, oz + 14.2, base, 4.2, 7.0, 2.4, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 3.2, base + 4.2 - 0.25, oz + 5.6, 3.2, 0.50, 3.2, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.0, base + 4.2, oz + 5.2, 1.3, 0.70, 1.2, 'x', 1);
      // Low aluminum greenhouse truss requiring clean 1.40m slide onto the glass deck!
      placeSolid(chunk, 'atrium_concrete', midX + 1.2, gy - 0.25, midZ - 0.6, 8.2, 0.50, 8.2, 'concrete');
      placeSolid(chunk, 'prop_accent', ox + 6.8, gy + 2.25, midZ - 0.6, 0.65, 1.70, 4.8, 'stone', { color: 0x566468 });
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 6.44, gy + 1.62, midZ - 0.6, 3.6, 0.44, 'x');
      // Perimeter glass conservatory arches & dead concrete planters
      for (const side of [-1, 1]) {
        placeDecor(chunk, 'glass_cyan', midX + 1.2, gy + 2.2, midZ - 0.6 + side * 3.9, 7.6, 4.2, 0.10, { color: 0x62b4bc });
      }
      chunk.biomeAnomalies.push({
        id: `anom_atrium_prism_${cx}_${cz}_${tier}`,
        kind: 'atrium_light_prism',
        x: midX + 1.6,
        y: gy + 2.2,
        z: midZ - 0.6,
        radius: 5.0,
        seed: cx * 29 + cz * 43,
        labelRu: 'Кристаллическая Призма Света',
      });
      chunk.plaques.push({
        x: midX + 1.6,
        y: gy + 0.04,
        z: midZ + 2.2,
        rotY: 0,
        variant: 1,
        codeText: 'СЕКРЕТ АТРИУМА · СТЕКЛЯННЫЙ САД',
        subText: 'Оранжерея без единого растения и без неба сверху — только стекло, собирающее свет из пустоты.',
        noteId: `secret_atrium_conservatory_${cx}_${cz}_${tier}`,
        loreIdx: 21,
      });
      chunk.lamps.push({ x: midX + 1.6, y: gy + 4.2, z: midZ - 0.6, intensity: 5.8, unstable: false, phase: 1.4, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX + 1.6, y: gy + 1.5, z: midZ - 0.6, kind: 'secret_atrium_conservatory', labelRu: 'Стеклянный Зимний Сад' });
      return;
    }

    if (atriumSecretIdx === 2) {
      // ATRIUM SECRET #3: "Зал Резонансного Камертона" (+8.0m) — Vibrating Acoustic Tuning Fork + Updraft!
      const ay = base + 8.0;
      placeSolid(chunk, 'atrium_concrete', ox + 2.0, base + 4.8, midZ, 0.60, 9.6, 13.0, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', ox + 2.34, base + 5.2, midZ, 8.6, 1.4, 'x');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.2, base, oz + 13.4, 1.6, 0.74, 1.2, 'z', -1);
      placeSolid(chunk, 'atrium_concrete', ox + 4.2, base + 4.2, oz + 7.4, 3.2, 0.50, 3.4, 'concrete');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.2, base + 4.45, oz + 6.4, 1.4, 0.68, 1.1, 'z', -1);
      // Resonant Acoustic Balcony (+8.0m)
      placeSolid(chunk, 'atrium_concrete', midX + 1.0, ay - 0.25, midZ - 1.2, 8.0, 0.50, 7.6, 'concrete');
      placeSolid(chunk, 'prop_accent', midX + 1.0, ay + 0.35, midZ - 1.2, 2.8, 0.70, 2.2, 'stone', { color: 0x5c6266 });
      chunk.biomeAnomalies.push({
        id: `anom_atrium_fork_${cx}_${cz}_${tier}`,
        kind: 'atrium_acoustic_fork',
        x: midX + 1.0,
        y: ay + 2.25,
        z: midZ - 1.2,
        radius: 4.8,
        seed: cx * 17 + cz * 53,
        labelRu: 'Резонансный Камертон',
      });
      chunk.plaques.push({
        x: midX + 1.0,
        y: ay + 0.04,
        z: midZ + 1.8,
        rotY: 0,
        variant: 0,
        codeText: 'СЕКРЕТ АТРИУМА · РЕЗОНАНСНЫЙ КАМЕРТОН',
        subText: 'Две стальные дуги гудят на частоте, от которой ноги сами отрываются от бетона.',
        noteId: `secret_atrium_acoustic_${cx}_${cz}_${tier}`,
        loreIdx: 23,
      });
      chunk.lamps.push({ x: midX + 1.0, y: ay + 4.4, z: midZ - 1.2, intensity: 5.5, unstable: false, phase: 2.1, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: midX + 1.0, y: ay + 1.5, z: midZ - 1.2, kind: 'secret_atrium_acoustic_hall', labelRu: 'Зал Камертона' });
      return;
    }

    // ATRIUM SECRET #4: "Подвесной Командный Пункт" (+8.8m) — Levitating CRT Monitor Obelisk!
    const by = base + 8.8;
    // Alternating twin concrete pylons for zigzag wallrun climb
    placeSolid(chunk, 'atrium_concrete', midX - 4.4, base + 5.2, midZ + 2.2, 0.65, 10.4, 7.2, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX + 4.4, base + 6.4, midZ - 1.8, 0.65, 10.4, 7.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 4.04, base + 3.8, midZ + 2.2, 5.2, 1.3, 'x');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX + 4.04, base + 7.2, midZ - 1.8, 5.2, 1.3, 'x');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX - 2.6, base, midZ + 4.8, 1.5, 0.72, 1.2, 'z', -1);
    placeSolid(chunk, 'atrium_concrete', midX + 2.2, base + 4.8, midZ + 1.4, 3.0, 0.45, 3.0, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX + 2.2, base + 5.02, midZ + 0.6, 1.3, 0.68, 1.1, 'z', -1);
    // Cantilevered panoramic dispatcher booth (+8.8m)
    placeSolid(chunk, 'atrium_concrete', midX, by - 0.25, midZ - 2.4, 7.4, 0.50, 6.2, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, by + 4.2, midZ - 2.4, 7.4, 0.42, 6.2, 'concrete');
    placeDecor(chunk, 'glass_cyan', midX, by + 2.0, midZ - 5.4, 7.0, 3.8, 0.10, { color: 0x629ca8 });
    chunk.biomeAnomalies.push({
      id: `anom_atrium_crt_${cx}_${cz}_${tier}`,
      kind: 'atrium_crt_obelisk',
      x: midX,
      y: by + 2.1,
      z: midZ - 2.4,
      radius: 4.8,
      seed: cx * 41 + cz * 13,
      labelRu: 'ЭЛТ-Обелиск Дежурного',
    });
    chunk.plaques.push({
      x: midX - 2.1,
      y: by + 0.04,
      z: midZ - 0.2,
      rotY: 0.4,
      variant: 3,
      codeText: 'СЕКРЕТ АТРИУМА · КОМАНДНЫЙ ПУНКТ',
      subText: 'Семь экранов показывают пустые коридоры этажом ниже — но с задержкой в три минуты.',
      noteId: `secret_atrium_sky_booth_${cx}_${cz}_${tier}`,
      loreIdx: 24,
    });
    chunk.lamps.push({ x: midX, y: by + 3.7, z: midZ - 2.4, intensity: 5.2, unstable: true, phase: 3.2, fixture: 'none' });
    chunk.landmarkAnchors.push({ x: midX, y: by + 1.5, z: midZ - 2.4, kind: 'secret_atrium_sky_booth', labelRu: 'Подвесной Командный Пункт' });
    return;
  }

  // --- 6 DISTINCT MANDATORY-PARKOUR & EXPLORATION ATRIUM ARCHETYPES ---
  const hArchAtrium = hash3i(cx, tier, cz, worldSeed + 7777);
  const archetype = Math.floor(hArchAtrium * 6);
  const primaryY = base + (h1 > 0.68 ? 4.4 : 0.0);

  if (archetype === 0) {
    // MANDATORY WALLRUN + FORWARD SPRINGBOARD CHASM!
    const nsChasm = (cx + cz) % 2 === 0;
    if (nsChasm) {
      // North & South landing decks (z ∈ [oz, oz+4.2] and [oz+12.6, oz+16.8])
      placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + 2.1, CHUNK_SIZE, 0.70, 4.2, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + CHUNK_SIZE - 2.1, CHUNK_SIZE, 0.70, 4.2, 'concrete');
      // Twin smooth horizontal wallrun walls flanking the chasm (x = midX ± 3.3) with subtle terracotta hints!
      placeSolid(chunk, 'atrium_concrete', midX - 3.6, primaryY + 2.3, midZ, 0.65, 5.4, 9.6, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX + 3.6, primaryY + 2.3, midZ, 0.65, 5.4, 9.6, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX - 3.24, primaryY + 1.9, midZ, 7.6, 1.45, 'x');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX + 3.24, primaryY + 1.9, midZ, 7.6, 1.45, 'x');
      // Forward springboard blocks right on the abyss lips (run + hold Space/E to launch across!)
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + 3.55, 2.2, 0.66, 0.95, 'z', -1);
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + CHUNK_SIZE - 3.55, 2.2, 0.66, 0.95, 'z', 1);
      // Small mid-chasm stepping pier offset to the side for wall-to-wall momentum chains
      placeSolid(chunk, 'atrium_concrete', midX + 1.4, primaryY - 0.25, midZ, 2.2, 0.55, 2.2, 'concrete');
    } else {
      // East & West landing decks separated by an X-chasm
      placeSolid(chunk, 'atrium_concrete', ox + 2.1, primaryY - 0.35, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.1, primaryY - 0.35, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 2.3, midZ - 3.6, 9.6, 5.4, 0.65, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 2.3, midZ + 3.6, 9.6, 5.4, 0.65, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 1.9, midZ - 3.24, 7.6, 1.45, 'z');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 1.9, midZ + 3.24, 7.6, 1.45, 'z');
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 3.55, primaryY, midZ, 0.95, 0.66, 2.2, 'x', -1);
      placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + CHUNK_SIZE - 3.55, primaryY, midZ, 0.95, 0.66, 2.2, 'x', 1);
    }
  } else if (archetype === 1) {
    // STEPPED CONCRETE AMPHITHEATER WITH MANDATORY UPWARD SPRINGBOARD TO MEZZANINE (+3.9m, NO STAIRS!)
    placeSolid(chunk, 'atrium_concrete', ox + 4.6, base - 0.35, midZ, 9.2, 0.70, CHUNK_SIZE, 'concrete');
    // Upper concrete mezzanine +3.9m high along east half — no stairs, climb via springboard up + vertical wallrun!
    placeSolid(chunk, 'atrium_concrete', ox + 13.0, base + 3.9 - 0.35, midZ, 7.6, 0.70, CHUNK_SIZE, 'concrete');
    // Sheer wall below mezzanine edge with subtle parkour hint
    placeSolid(chunk, 'atrium_concrete', ox + 9.45, base + 1.85, midZ, 0.55, 4.0, 12.6, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 9.14, base + 1.95, midZ, 8.2, 1.4, 'x');
    // Twin springboard blocks positioned at exact upward launch distance from the +3.9m lip
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 7.2, base, midZ - 2.8, 1.15, 0.74, 2.1, 'x', -1);
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 7.2, base, midZ + 2.8, 1.15, 0.74, 2.1, 'x', -1);
    // Second higher overhanging terrace (+7.8m) reachable from mezzanine via another springboard!
    placeSolid(chunk, 'atrium_concrete', ox + 4.4, base + 7.8 - 0.35, oz + 4.2, 8.2, 0.65, 6.2, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 10.6, base + 3.9, oz + 4.2, 1.2, 0.72, 2.0, 'x', 1);

    // Deeply hidden, host-biome-blended concrete service recess tucked behind upper terrace (+7.8m) -> Stairwell #37!
    if (h2 > 0.84 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'atrium_concrete', ox + 1.2, base + 7.8 + 1.5, oz + 2.1, 0.55, 3.0, 2.6, 'concrete');
      placeSolid(chunk, 'atrium_concrete', ox + 2.3, base + 7.8 + 2.8, oz + 1.4, 2.2, 0.45, 1.8, 'concrete');
      placeDecor(chunk, 'prop_accent', ox + 1.50, base + 7.8 + 1.28, oz + 1.9, 0.08, 2.46, 1.18, { color: 0x8e897f });
      placeDecor(chunk, 'prop_accent', ox + 1.56, base + 7.8 + 1.12, oz + 2.32, 0.05, 0.16, 0.04, { color: 0x5c5850 });
      chunk.biomeTransitions.push({
        id: `atrium_hidden_stairwell_${cx}_${cz}_${tier}`,
        x: ox + 2.05,
        y: base + 7.8 + 1.1,
        z: oz + 1.9,
        radius: 1.15,
        targetTheme: 'stairwell',
        style: 'door37',
        labelRu: 'Потайная бетонная створка',
      });
    }
  } else if (archetype === 2) {
    // INTERSECTING SKYBRIDGES WITH BROKEN CENTER SPAN + PARALLEL WALLRUN WALLS
    placeSolid(chunk, 'atrium_concrete', ox + 2.8, primaryY - 0.35, midZ, 5.6, 0.70, 5.0, 'concrete');
    placeSolid(chunk, 'atrium_concrete', ox + CHUNK_SIZE - 2.8, primaryY - 0.35, midZ, 5.6, 0.70, 5.0, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + 2.8, 5.0, 0.70, 5.6, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, oz + CHUNK_SIZE - 2.8, 5.0, 0.70, 5.6, 'concrete');
    // Floating center concrete island + springboard launch curbs on bridge tips
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.10, midZ, 2.6, 0.50, 2.6, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 4.9, primaryY, midZ, 0.85, 0.62, 1.9, 'x', -1);
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX, primaryY, oz + 4.9, 1.9, 0.62, 0.85, 'z', -1);
    // Flanking curved/offset wallrun fins spanning diagonally above the gap
    placeSolid(chunk, 'atrium_concrete', midX - 3.6, primaryY + 2.4, midZ - 3.6, 0.55, 5.2, 5.6, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 3.29, primaryY + 1.9, midZ - 3.6, 4.4, 1.3, 'x');
    // High dramatic skybridge 9.2m overhead
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 9.2, midZ, 4.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX - 1.95, primaryY + 10.0, midZ, 0.30, 0.90, CHUNK_SIZE, 'concrete', { railing: true });
    placeSolid(chunk, 'atrium_concrete', midX + 1.95, primaryY + 10.0, midZ, 0.30, 0.90, CHUNK_SIZE, 'concrete', { railing: true });
  } else if (archetype === 3) {
    // GRAND GALLERY WITH UNCANNY MUNDANE FRAGMENTS + UPPER PARKOUR BALCONIES
    placeSolid(chunk, 'atrium_concrete', midX, primaryY - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    for (const dx of [-6.4, 6.4]) {
      for (const dz of [-6.4, 6.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, primaryY + 7.0, midZ + dz, 1.35, 14.8, 1.35, 'concrete');
      }
    }
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ - 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 11.2, midZ + 6.4, CHUNK_SIZE, 1.1, 1.3, 'concrete');

    // Perimeter upper walkway (+4.2m) reached by springboarding off the mundane objects below!
    placeSolid(chunk, 'atrium_concrete', midX, primaryY + 4.2, oz + 1.8, CHUNK_SIZE - 1.2, 0.55, 3.2, 'concrete');

    if (h2 > 0.78) {
      // Surreal bus stop shelter + payphone booth (the bench acts as a springboard!)
      placeSolid(chunk, 'concrete', midX, primaryY + 1.5, midZ - 2.4, 5.4, 3.0, 0.28, 'concrete', { color: 0x807e78 });
      placeSolid(chunk, 'concrete', midX, primaryY + 3.1, midZ - 1.2, 5.8, 0.24, 2.7, 'concrete', { color: 0x6c6a64 });
      placeSolid(chunk, 'prop_accent', midX - 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSolid(chunk, 'prop_accent', midX + 2.4, primaryY + 1.5, midZ - 0.1, 0.16, 3.0, 0.16, 'stone', { color: 0x3b4448 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ - 1.4, 3.2, 0.56, 0.64, 'z', 1, 0x7c5d3a);
      placeSolid(chunk, 'prop_accent', midX + 3.8, primaryY + 1.3, midZ - 1.5, 1.05, 2.6, 1.05, 'stone', { color: 0x7d362c });
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 1.6, kind: 'bus_stop', labelRu: 'Автобусная остановка' });
    } else if (h2 > 0.56) {
      // Surreal lone concrete office desk & glowing monitor
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ, 2.2, 0.78, 1.1, 'z', 1, 0x6b5c49);
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.16, midZ - 0.2, 0.78, 0.56, 0.42, 'stone', { color: 0x8e8a7d });
      placeDecor(chunk, 'emissive_blue', midX, primaryY + 1.18, midZ + 0.04, 0.62, 0.40, 0.04);
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 2.4, kind: 'floating_office', labelRu: 'Одинокий офис' });
    } else if (h2 > 0.34) {
      // Dry circular monumental fountain basin with sculpted dry plinths + springboard ledge
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 0.35, midZ - 2.6, 5.6, 0.70, 0.55, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 0.35, midZ + 2.6, 5.6, 0.70, 0.55, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX - 2.6, primaryY + 0.35, midZ, 0.55, 0.70, 4.8, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX + 2.6, primaryY + 0.35, midZ, 0.55, 0.70, 4.8, 'concrete');
      placeSolid(chunk, 'atrium_concrete', midX, primaryY + 1.1, midZ, 1.6, 2.2, 1.6, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_atrium', midX, primaryY + 0.38, midZ + 2.90, 3.2, 0.48, 'z');
    } else {
      // Empty supermarket gondola rack + waiting-hall bench
      placeSolid(chunk, 'prop_accent', midX, primaryY + 1.25, midZ, 5.2, 2.5, 0.24, 'stone', { color: 0x9b968a });
      for (let sh = 0; sh < 4; sh++) {
        placeSolid(chunk, 'prop_accent', midX, primaryY + 0.35 + sh * 0.58, midZ, 5.1, 0.08, 1.18, 'stone', { color: 0xb6b0a2 });
      }
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_atrium', midX, primaryY, midZ + 2.4, 2.6, 0.58, 0.72, 'z', 1, 0x6f7578);
      chunk.landmarkAnchors.push({ x: midX, y: primaryY + 1.4, z: midZ + 3.2, kind: 'supermarket_rack', labelRu: 'Стеллаж супермаркета' });
    }
  } else if (archetype === 4) {
    // MONUMENTAL COLONNADE HALL WITH PARKOUR WALLS & DEEPLY HIDDEN CONCRETE ARCHIVE RECESS
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX, base + 12.5, midZ, CHUNK_SIZE, 0.90, CHUNK_SIZE, 'concrete');
    for (const dx of [-4.8, 4.8]) {
      for (const dz of [-5.4, 0, 5.4]) {
        placeSolid(chunk, 'atrium_concrete', midX + dx, base + 6.2, midZ + dz, 1.35, 12.6, 1.35, 'concrete');
      }
    }
    // Floating mid-air parkour ledges along the colonnade columns
    placeSolid(chunk, 'atrium_concrete', midX - 2.6, base + 3.2, midZ - 3.2, 3.0, 0.50, 3.4, 'concrete');
    placeSolid(chunk, 'atrium_concrete', midX + 2.6, base + 5.6, midZ + 2.4, 3.2, 0.50, 3.8, 'concrete');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', midX - 2.6, base, midZ + 1.4, 1.8, 0.72, 1.1, 'z', 1);
    // Wallrun panel bridging the two elevated pads
    placeSolid(chunk, 'atrium_concrete', midX + 0.1, base + 4.8, midZ - 0.4, 0.45, 3.6, 5.8, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', midX - 0.15, base + 4.5, midZ - 0.4, 4.6, 1.25, 'x');

    // Deeply camouflaged narrow concrete service seam hidden behind the far +5.6m colonnade pillar -> Liminal Archive!
    if (h2 > 0.84 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'atrium_concrete', midX + 2.6, base + 5.6 + 1.5, midZ + 4.25, 2.4, 3.0, 0.44, 'concrete');
      placeDecor(chunk, 'prop_accent', midX + 2.6, base + 5.6 + 1.3, midZ + 3.98, 1.15, 2.45, 0.08, { color: 0x868176 });
      chunk.biomeTransitions.push({
        id: `atrium_to_archive_${cx}_${cz}_${tier}`,
        x: midX + 2.6,
        y: base + 5.6 + 1.1,
        z: midZ + 3.45,
        radius: 1.15,
        targetTheme: 'library',
        style: 'archive_arch',
        labelRu: 'Скрытая бетонная ниша',
      });
    }
  } else if (archetype === 5) {
    // 5. FROZEN ESCALATOR CONCOURSE & HANGING WAITING GALLERY (new Atrium POI + parkour beams!)
    placeSolid(chunk, 'atrium_concrete', midX, base - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Broad ceremonial concrete escalator ramp ascending smoothly from z = oz+14 -> oz+2 (+5.2m upper concourse!)
    buildStairFlight(chunk, 'atrium_concrete', midX, oz + 13.4, base, 5.2, 9.2, 3.4, 'z', -1);
    // Sleek dark rubber/aluminum escalator balustrades flanking the frozen steps
    placeSolid(chunk, 'prop_accent', midX - 1.95, base + 3.1, oz + 8.8, 0.24, 1.1, 9.6, 'stone', { color: 0x5c6064, rotX: 0.51 });
    placeSolid(chunk, 'prop_accent', midX + 1.95, base + 3.1, oz + 8.8, 0.24, 1.1, 9.6, 'stone', { color: 0x5c6064, rotX: 0.51 });
    // Upper sunlit concourse deck (+5.2m) with empty waiting benches & glass balustrade
    placeSolid(chunk, 'atrium_concrete', midX, base + 5.2 - 0.30, oz + 2.2, CHUNK_SIZE - 0.8, 0.60, 4.2, 'concrete');
    placeSolid(chunk, 'prop_accent', midX - 4.4, base + 5.55, oz + 2.2, 2.8, 0.48, 0.65, 'stone', { color: 0x7a756b });
    placeSolid(chunk, 'prop_accent', midX + 4.4, base + 5.55, oz + 2.2, 2.8, 0.48, 0.65, 'stone', { color: 0x7a756b });
    // Side high-speed parkour wallrun beams spanning alongside the escalator (+3.4m)
    placeSolid(chunk, 'atrium_concrete', ox + 1.6, base + 4.2, midZ, 0.55, 6.4, 11.2, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_atrium', ox + 1.92, base + 3.6, midZ, 8.0, 1.35, 'x');
    placeSpringboardBlock(chunk, 'atrium_concrete', 'parkour_hint_atrium', ox + 3.2, base, oz + 12.6, 1.5, 0.72, 1.1, 'z', -1);
    // Overhead suspended departure sign board (completely blank — eerie liminal concourse!)
    placeSolid(chunk, 'prop_accent', midX, base + 8.8, oz + 4.8, 6.2, 1.15, 0.28, 'stone', { color: 0x3b4044 });
    placeDecor(chunk, 'emissive_warm', midX, base + 8.8, oz + 4.98, 5.6, 0.78, 0.04, { color: 0xe6d9be });
    chunk.landmarkAnchors.push({ x: midX, y: base + 6.4, z: oz + 2.2, kind: 'escalator_concourse', labelRu: 'Застывший эскалатор' });
  }

  // Ambient architectural light strictly without floating desk-lamp mesh!
  if (h2 > 0.42) {
    chunk.lamps.push({
      x: midX,
      y: primaryY + 5.4,
      z: midZ,
      intensity: 4.5,
      unstable: false,
      phase: h1 * 12,
      coldConcrete: false,
      fixture: 'none',
    });
  }
}

