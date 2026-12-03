import { hash3i } from '../../utils/noise';
import type { ChunkData } from '../ChunkBuilder';
import {
  CHUNK_SIZE,
  placeSolid,
  placeDecor,
  placeSpringboardBlock,
  buildStairFlight,
  placeSlabWithStairCutout,
  buildRearWakeupDoorWall,
  registerPortalDoor37,
  placeParkourHint,
  getRareBiomeSecretIndex,
} from './biomeShared';

// ============================================================================
// 2. FLOODED SLUICES ("Затопленные Шлюзы")
// Completely non-linear multi-tier hydro-megastructure: flooded wallrun canyons,
// half-lowered sluice gates (slide under / springboard over), multi-level pumping
// halls with giant pipes, cascading spillways, piling reservoirs & hidden transitions!
// ZERO floating lamps!
// ============================================================================

export function buildSluiceChunk(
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
  const h0 = hash3i(cx, tier, cz, worldSeed + 4111);
  const h1 = hash3i(cx, tier, cz, worldSeed + 5119);
  const h2 = hash3i(cx, tier, cz, worldSeed + 6131);

  // --- UNIQUE SLUICE SPAWN LOCK: (cx=-1..0, cz=0, tier=0) ---
  if (tier === 0 && cz === 0 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    const fx = isRight ? 4.2 : -4.2;
    placeSolid(chunk, 'sluice_concrete', fx, -0.35, 2.75, 8.4, 0.70, 5.5, 'concrete');
    buildRearWakeupDoorWall(chunk, 'sluice_concrete', isRight, 8.6);
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.8 : -7.8, 5.5, 2.6, 1.4, 12.0, 5.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', fx, 8.4, 2.6, 8.4, 1.1, 2.2, 'concrete');

    if (isRight) {
      placeDecor(chunk, 'emissive_blue', 0.0, 7.8, 2.6, 3.2, 0.12, 0.24, { color: 0x8eb4cc });
      placeDecor(chunk, 'chalk_0', 6.95, 1.85, 2.8, 0.04, 0.72, 1.92);
      chunk.lamps.push({ x: 0.0, y: 5.2, z: 2.0, intensity: 4.6, unstable: false, phase: 0.4, coldConcrete: true, fixture: 'none' });
    }
    return;
  }

  // Forward sluice approach channel at (cx=-1..0, cz=-1, tier=0) — dry central catwalk + side pipes + shallow water
  if (tier === 0 && cz === -1 && (cx === 0 || cx === -1)) {
    const isRight = cx === 0;
    placeSolid(chunk, 'sluice_concrete', isRight ? 1.1 : -1.1, -0.35, midZ, 2.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, -0.80, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: isRight ? 2.22 : ox + 0.2,
      maxX: isRight ? ox + CHUNK_SIZE - 0.2 : -2.22,
      minZ: oz + 0.05,
      maxZ: oz + CHUNK_SIZE - 0.05,
      bottomY: -0.45,
      surfaceY: -0.06,
      kind: 'shallow',
    });
    // Heavy brutalist angled buttresses & collector pipes mounted to side walls
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ - 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', isRight ? 7.6 : -7.6, 6.2, midZ + 4.0, 1.6, 15.0, 1.8, 'concrete');
    placeSolid(chunk, 'prop_accent', isRight ? 6.3 : -6.3, 3.2, midZ, 0.95, 0.95, CHUNK_SIZE, 'stone', { color: 0x2c363b });
    placeSolid(chunk, 'sluice_concrete', midX, 11.4, midZ, CHUNK_SIZE, 1.2, 2.2, 'concrete');
    if (isRight) {
      placeDecor(chunk, 'emissive_blue', 0.0, 10.75, midZ, 4.4, 0.12, 0.24, { color: 0x8eb4cc });
      chunk.lamps.push({ x: 0.0, y: 6.0, z: midZ, intensity: 4.4, unstable: false, phase: 1.5, coldConcrete: true, fixture: 'none' });
    }
    return;
  }

  // --- MONOLITH BLACK SPHERE CHAMBER (multi-tier gallery ring around glossy obsidian sphere!) ---
  const isMonolithChunk =
    (tier === 0 && cx === 0 && cz === -2) ||
    (tier === 0 && Math.abs(cx) + Math.abs(cz) >= 3 && h0 > 0.89);

  if (isMonolithChunk) {
    const floorY = base;
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY - 0.16, midZ, 6.8, 0.56, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 0.14, midZ, 4.4, 0.36, 4.4, 'concrete');
    placeSolid(chunk, 'monolith_sphere', midX, floorY + 3.25, midZ, 4.2, 4.2, 4.2, 'stone');
    for (const [px, pz] of [
      [ox + 1.5, oz + 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + 1.5],
      [ox + 1.5, oz + CHUNK_SIZE - 1.5],
      [ox + CHUNK_SIZE - 1.5, oz + CHUNK_SIZE - 1.5],
    ]) {
      placeSolid(chunk, 'sluice_concrete', px, floorY + 8.5, pz, 1.7, 19.0, 1.7, 'concrete');
    }
    // Elevated perimeter viewing balconies (+4.6m) reached via springboard crate!
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 4.6, oz + 1.5, CHUNK_SIZE - 0.8, 0.55, 2.8, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, floorY - 0.4, oz + 4.4, 1.4, 0.74, 1.2, 'z', 1, 0x3b4448);

    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, floorY + 13.8, oz + CHUNK_SIZE - 1.6, CHUNK_SIZE, 1.4, 3.2, 'concrete');
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + 3.25, 10.0, 0.14, 0.28);
    placeDecor(chunk, 'emissive_blue', midX, floorY + 13.0, oz + CHUNK_SIZE - 3.25, 10.0, 0.14, 0.28);

    const waterY = floorY - 0.04;
    const waterBot = floorY - 0.40;
    chunk.waterVolumes.push(
      { minX: ox + 0.1, maxX: midX - 3.42, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX + 3.42, maxX: ox + CHUNK_SIZE - 0.1, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: oz + 0.1, maxZ: midZ - 3.42, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' },
      { minX: midX - 3.40, maxX: midX + 3.40, minZ: midZ + 3.42, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: waterBot, surfaceY: waterY, kind: 'shallow' }
    );
    chunk.landmarkAnchors.push({ x: midX, y: floorY + 1.4, z: midZ + 5.8, kind: 'monolith_sphere', labelRu: 'Чёрная Сфера Монолита' });
    chunk.lamps.push({ x: midX, y: floorY + 7.6, z: midZ + 2.8, intensity: 6.0, unstable: false, phase: 0.2, coldConcrete: true, fixture: 'none' });
    return;
  }

  // --- 4 RARE, UNIQUE, HARD-TO-REACH SLUICE SECRETS (~8.5% total / ~2.1% each — ZERO generic spheres!) ---
  const elevOffset = h1 > 0.68 ? 3.2 : h1 < 0.26 ? -1.8 : 0.0;
  const flY = base + elevOffset;
  const sluiceSecretIdx = getRareBiomeSecretIndex(cx, cz, tier, worldSeed, 9202);
  if (sluiceSecretIdx >= 0) {
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.04,
      kind: 'shallow',
    });

    if (sluiceSecretIdx === 0) {
      // SLUICE SECRET #1: "Кессон Обратного Водопада" (+6.4m) — Rising Upward Waterfall + Updraft!
      placeSolid(chunk, 'sluice_concrete', ox + 2.4, flY + 0.1, oz + 13.2, 4.2, 0.9, 5.2, 'concrete');
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 2.6, flY + 0.55, oz + 11.8, 1.5, 0.72, 1.1, 'z', -1, 0x424d52);
      placeSolid(chunk, 'sluice_concrete', ox + 0.55, flY + 4.8, midZ, 0.75, 9.8, 13.8, 'concrete');
      placeParkourHint(chunk, 'parkour_hint_sluice', ox + 0.96, flY + 4.4, midZ - 0.8, 7.6, 1.35, 'x');
      placeSolid(chunk, 'prop_accent', ox + 2.6, flY + 2.8, oz + 7.4, 1.35, 1.35, 4.8, 'stone', { color: 0x313d42 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 2.6, flY + 3.48, oz + 5.8, 1.2, 0.66, 1.1, 'z', -1, 0x455256);

      const cX = ox + 11.4;
      const cZ = oz + 5.4;
      const cY = flY + 6.4;
      placeSolid(chunk, 'sluice_concrete', cX, cY - 0.25, cZ, 8.6, 0.50, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 4.6, cZ, 8.6, 0.50, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX + 4.1, cY + 2.2, cZ, 0.45, 4.6, 8.6, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 2.2, cZ - 4.1, 8.6, 4.6, 0.45, 'concrete');
      placeSolid(chunk, 'sluice_concrete', cX, cY + 2.2, cZ + 4.1, 8.6, 4.6, 0.45, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 5.6, cY - 0.25, oz + 2.6, 3.6, 0.50, 3.4, 'concrete');
      placeDecor(chunk, 'emissive_blue', cX, cY + 0.14, cZ, 3.0, 0.08, 3.0, { color: 0x6ec6e6 });
      chunk.biomeAnomalies.push({
        id: `anom_sluice_upfall_${cx}_${cz}_${tier}`,
        kind: 'sluice_upward_waterfall',
        x: cX,
        y: cY + 2.2,
        z: cZ,
        radius: 4.8,
        seed: cx * 23 + cz * 31,
        labelRu: 'Обратный Водопад',
      });
      chunk.plaques.push({
        x: cX - 2.4,
        y: cY + 0.04,
        z: cZ + 2.2,
        rotY: 0.7,
        variant: 1,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · КЕССОН ОБРАТНОГО ПОТОКА',
        subText: 'Вода здесь течёт вверх. Манометр остановился на отметке минус семьдесят атмосфер.',
        noteId: `secret_sluice_caisson_${cx}_${cz}_${tier}`,
        loreIdx: 23,
      });
      chunk.lamps.push({ x: cX, y: cY + 3.8, z: cZ, intensity: 5.6, unstable: false, phase: 1.9, coldConcrete: true, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: cX, y: cY + 1.5, z: cZ, kind: 'secret_sluice_caisson', labelRu: 'Кессон Обратного Водопада' });
      return;
    }

    if (sluiceSecretIdx === 1) {
      // SLUICE SECRET #2: "Затопленная Турбинная Камера №0" (+5.8m) — Perpetual Floating Phantom Rotor!
      const ty = flY + 5.8;
      // Overhead pipe trestle & springboard chain crossing to the high turbine gallery
      placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 1.6, oz + 12.6, 2.2, 0.45, 5.4, 'stone', { color: 0x354348 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.2, flY + 1.82, oz + 10.6, 1.4, 0.68, 1.1, 'z', -1, 0x4b595e);
      placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 3.8, oz + 6.4, 2.2, 0.45, 4.2, 'stone', { color: 0x354348 });
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, flY + 4.02, oz + 5.2, 1.3, 0.68, 1.1, 'x', 1, 0x4b595e);
      // Horseshoe observation balcony (+5.8m) encircling the suspended 5m rotor shaft!
      placeSolid(chunk, 'sluice_concrete', ox + 10.6, ty - 0.25, oz + 4.6, 8.2, 0.50, 3.0, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 13.8, ty - 0.25, midZ, 2.8, 0.50, 10.4, 'concrete');
      placeSolid(chunk, 'sluice_concrete', ox + 10.6, ty - 0.25, oz + 12.2, 8.2, 0.50, 3.0, 'concrete');
      chunk.biomeAnomalies.push({
        id: `anom_sluice_rotor_${cx}_${cz}_${tier}`,
        kind: 'sluice_phantom_rotor',
        x: ox + 9.4,
        y: ty + 1.8,
        z: midZ,
        radius: 5.4,
        seed: cx * 43 + cz * 19,
        labelRu: 'Вечный Ротор Турбины №0',
      });
      chunk.plaques.push({
        x: ox + 13.4,
        y: ty + 0.04,
        z: midZ,
        rotY: -1.57,
        variant: 2,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · ТУРБИНА №0',
        subText: 'Восемь ржавых лопастей вращаются без воды и без вала — словно крутят течение в соседнем сне.',
        noteId: `secret_sluice_abyss_turbine_${cx}_${cz}_${tier}`,
        loreIdx: 21,
      });
      chunk.lamps.push({ x: ox + 9.4, y: ty + 4.6, z: midZ, intensity: 5.4, unstable: true, phase: 2.3, coldConcrete: true, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: ox + 9.4, y: ty + 1.5, z: midZ, kind: 'secret_sluice_abyss_turbine', labelRu: 'Турбинная Камера №0' });
      return;
    }

    if (sluiceSecretIdx === 2) {
      // SLUICE SECRET #3: "Барокамера Немого Эха" (+7.0m) — Pulsing Standing-Wave Steel Membranes!
      const py = flY + 7.0;
      buildStairFlight(chunk, 'sluice_concrete', ox + 2.8, oz + 14.4, flY, 3.6, 6.2, 2.4, 'z', -1);
      placeSolid(chunk, 'sluice_concrete', ox + 2.8, flY + 3.6 - 0.25, oz + 6.4, 3.2, 0.50, 3.4, 'concrete');
      placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.6, flY + 3.6, oz + 5.8, 1.3, 0.72, 1.2, 'x', 1, 0x455358);
      // Heavy sealed decompression chamber (+7.0m) with lowered bulkhead hatch (clean 1.40m slide entrance!)
      const vx = ox + 11.2;
      const vz = oz + 8.4;
      placeSolid(chunk, 'sluice_concrete', vx, py - 0.25, vz, 8.8, 0.50, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 4.8, vz, 8.8, 0.50, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx + 4.2, py + 2.3, vz, 0.48, 4.8, 8.8, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 2.3, vz - 4.2, 8.8, 4.8, 0.48, 'concrete');
      placeSolid(chunk, 'sluice_concrete', vx, py + 2.3, vz + 4.2, 8.8, 4.8, 0.48, 'concrete');
      placeSolid(chunk, 'prop_accent', vx - 4.2, py + 2.85, vz, 0.52, 2.90, 4.2, 'stone', { color: 0x3b3532 });
      placeParkourHint(chunk, 'parkour_hint_sluice', vx - 4.48, py + 1.68, vz, 3.2, 0.46, 'x');
      chunk.biomeAnomalies.push({
        id: `anom_sluice_membranes_${cx}_${cz}_${tier}`,
        kind: 'sluice_standing_membranes',
        x: vx,
        y: py + 2.2,
        z: vz,
        radius: 5.0,
        seed: cx * 17 + cz * 59,
        labelRu: 'Конденсатор Стоячих Волн',
      });
      chunk.plaques.push({
        x: vx - 2.0,
        y: py + 0.04,
        z: vz + 2.4,
        rotY: 0.6,
        variant: 3,
        codeText: 'СЕКРЕТ ШЛЮЗОВ · БАРОКАМЕРА НЕМОГО ЭХА',
        subText: 'Четыре стальных кольца бьются как сердце под водой. Внутри барокамеры глохнут собственные шаги.',
        noteId: `secret_sluice_pressure_vault_${cx}_${cz}_${tier}`,
        loreIdx: 22,
      });
      chunk.lamps.push({ x: vx, y: py + 4.0, z: vz, intensity: 4.8, unstable: true, phase: 0.9, coldConcrete: false, fixture: 'none' });
      chunk.landmarkAnchors.push({ x: vx, y: py + 1.5, z: vz, kind: 'secret_sluice_pressure_vault', labelRu: 'Барокамера Немого Эха' });
      return;
    }

    // SLUICE SECRET #4: "Подводный Коллекторный Маяк" (+6.8m) — Sweeping Subterranean Beacon!
    const by = flY + 6.8;
    placeSolid(chunk, 'sluice_concrete', ox + 1.4, flY + 4.6, midZ, 0.65, 9.6, 13.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.78, flY + 4.8, midZ, 8.2, 1.35, 'x');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 3.4, flY, oz + 13.6, 1.5, 0.74, 1.2, 'z', -1, 0x455358);
    placeSolid(chunk, 'sluice_concrete', ox + 3.8, flY + 3.6, oz + 7.2, 3.0, 0.50, 3.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 4.2, flY + 3.85, oz + 6.2, 1.3, 0.68, 1.1, 'x', 1, 0x455358);
    // High octagonal beacon platform (+6.8m)
    const bx = ox + 10.6;
    const bz = oz + 6.8;
    placeSolid(chunk, 'sluice_concrete', bx, by - 0.25, bz, 7.6, 0.50, 7.6, 'concrete');
    placeSolid(chunk, 'prop_accent', bx, by + 0.55, bz, 2.2, 1.1, 2.2, 'stone', { color: 0x3b4448 });
    chunk.biomeAnomalies.push({
      id: `anom_sluice_beacon_${cx}_${cz}_${tier}`,
      kind: 'sluice_abyss_beacon',
      x: bx,
      y: by + 2.35,
      z: bz,
      radius: 5.4,
      seed: cx * 29 + cz * 37,
      labelRu: 'Подземный Прожектор-Маяк',
    });
    chunk.plaques.push({
      x: bx - 2.2,
      y: by + 0.04,
      z: bz + 2.2,
      rotY: 0.5,
      variant: 0,
      codeText: 'СЕКРЕТ ШЛЮЗОВ · КОЛЛЕКТОРНЫЙ МАЯК',
      subText: 'Прожектор вращается под сотней метров бетона. Неизвестно, какие корабли он ждёт в затопленных шлюзах.',
      noteId: `secret_sluice_beacon_${cx}_${cz}_${tier}`,
      loreIdx: 24,
    });
    chunk.lamps.push({ x: bx, y: by + 4.2, z: bz, intensity: 6.2, unstable: false, phase: 0.5, coldConcrete: true, fixture: 'none' });
    chunk.landmarkAnchors.push({ x: bx, y: by + 1.5, z: bz, kind: 'secret_sluice_beacon', labelRu: 'Подземный Коллекторный Маяк' });
    return;
  }

  // --- 7 NON-LINEAR MULTI-TIER SLUICE ARCHETYPES (varied elevations, geometry, parkour & slide gates!) ---
  const hArchSluice = hash3i(cx, tier, cz, worldSeed + 8888);
  const arch = Math.floor(hArchSluice * 7);

  if (arch === 0) {
    // 0. FLOODED WALLRUN CANYON: Deep water chasm (-2.4m) with sheer wet concrete walls + springboard piers!
    const waterBot = flY - 2.6;
    placeSolid(chunk, 'sluice_concrete', midX, waterBot - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Entry & exit dry concrete embankments (no straight bridge!)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 2.0, CHUNK_SIZE, 0.70, 4.0, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + CHUNK_SIZE - 2.0, CHUNK_SIZE, 0.70, 4.0, 'concrete');
    // Steep side canyon walls built for horizontal wallrunning above the dark water!
    placeSolid(chunk, 'sluice_concrete', ox + 2.2, flY + 3.2, midZ, 1.4, 9.6, 11.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.2, flY + 3.2, midZ, 1.4, 9.6, 11.4, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 2.94, flY + 1.9, midZ, 8.4, 1.45, 'x');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + CHUNK_SIZE - 2.94, flY + 1.9, midZ, 8.4, 1.45, 'x');
    // Springboard sluice valve boxes on both lips + staggered mid-water concrete pilings
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 2.6, flY, oz + 3.35, 1.7, 0.68, 0.95, 'z', -1, 0x3a4347);
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX + 2.6, flY, oz + CHUNK_SIZE - 3.35, 1.7, 0.68, 0.95, 'z', 1, 0x3a4347);
    placeSolid(chunk, 'sluice_concrete', midX - 1.2, flY - 1.3, midZ - 1.2, 2.0, 2.6, 2.0, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 1.8, flY - 1.1, midZ + 1.6, 2.0, 3.0, 2.0, 'concrete');
    // Submerged ladder steps back out if player splashes in
    for (let s = 0; s < 5; s++) {
      placeSolid(chunk, 'sluice_concrete', ox + 5.4, flY - 0.45 - s * 0.42, oz + 4.2 + s * 0.48, 2.0, 0.28, 0.48, 'concrete');
    }
    chunk.waterVolumes.push({
      minX: ox + 2.95,
      maxX: ox + CHUNK_SIZE - 2.95,
      minZ: oz + 4.05,
      maxZ: oz + CHUNK_SIZE - 4.05,
      bottomY: waterBot,
      surfaceY: flY - 0.18,
      kind: 'pool',
    });
  } else if (arch === 1) {
    // 1. SLUICE GATE LOCK: Half-lowered heavy steel bulkhead (1.40m clean clearance for smooth power-slide under OR keep left springboard onto +4.4m catwalk!)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    // Dry raised concrete spillway deck along center (top surface = flY + 0.04)
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.18, midZ, 8.8, 0.44, CHUNK_SIZE, 'concrete');
    // Massive lowered steel sluice gate with clean 1.40m gap underneath (bottom = flY + 1.44; blocks standing 1.80m, smooth slide/crouch 1.14m!)
    placeSolid(chunk, 'prop_accent', midX, flY + 3.54, midZ, 9.2, 4.20, 0.68, 'stone', { color: 0x2b3338 });
    placeParkourHint(chunk, 'parkour_hint_sluice', midX, flY + 1.74, midZ + 0.37, 4.8, 0.55, 'z');
    placeParkourHint(chunk, 'parkour_hint_sluice', midX, flY + 1.74, midZ - 0.37, 4.8, 0.55, 'z');
    // Heavy flanking concrete lock towers
    placeSolid(chunk, 'sluice_concrete', ox + 2.1, flY + 4.4, midZ, 4.2, 10.6, 5.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.1, flY + 4.4, midZ, 4.2, 10.6, 5.2, 'concrete');
    // Upper catwalk passing OVER the gate (+4.4m) — reached by left springboard block on south side (preserved verbatim!)
    placeSolid(chunk, 'sluice_concrete', midX, flY + 4.4, midZ, CHUNK_SIZE, 0.50, 3.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 2.8, flY + 0.04, midZ + 3.4, 1.6, 0.72, 1.1, 'z', 1, 0x454e52);
    // Shallow water trenches flanking the central lock
    chunk.waterVolumes.push(
      { minX: ox + 0.1, maxX: midX - 4.45, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: flY - 0.40, surfaceY: flY - 0.04, kind: 'shallow' },
      { minX: midX + 4.45, maxX: ox + CHUNK_SIZE - 0.1, minZ: oz + 0.1, maxZ: oz + CHUNK_SIZE - 0.1, bottomY: flY - 0.40, surfaceY: flY - 0.04, kind: 'shallow' }
    );
  } else if (arch === 2) {
    // 2. MULTI-TIER PUMPING CHAMBER: Giant horizontal/vertical pipes, elevated control booth (+4.6m) & hidden Door #37!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.02,
      kind: 'shallow',
    });
    // Giant walkable collector pipes spanning diagonally/orthogonally at +1.4m and +4.2m!
    placeSolid(chunk, 'prop_accent', midX - 3.6, flY + 1.2, midZ, 1.35, 1.35, CHUNK_SIZE, 'stone', { color: 0x2f3a3f });
    placeSolid(chunk, 'prop_accent', midX + 3.4, flY + 2.6, midZ, 1.45, 1.45, CHUNK_SIZE, 'stone', { color: 0x354248 });
    placeSolid(chunk, 'prop_accent', midX, flY + 4.4, midZ - 2.4, CHUNK_SIZE, 1.25, 1.25, 'stone', { color: 0x2b3438 });
    // Vertical turbine intake cylinders + springboard box to mount the pipes
    placeSolid(chunk, 'sluice_concrete', ox + 2.2, flY + 5.2, oz + 3.2, 2.2, 12.0, 2.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.2, flY + 5.2, oz + CHUNK_SIZE - 3.2, 2.2, 12.0, 2.2, 'concrete');
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', midX - 1.6, flY - 0.4, midZ + 2.2, 1.5, 0.78, 1.2, 'x', 1, 0x424d52);
    // Suspended concrete control booth at +4.8m on east wall with glowing blue instrument panel
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 2.6, flY + 4.8, midZ, 4.8, 0.55, 6.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 0.4, flY + 6.6, midZ, 0.55, 3.6, 6.4, 'concrete');
    placeDecor(chunk, 'emissive_blue', ox + CHUNK_SIZE - 0.72, flY + 6.2, midZ - 1.6, 0.08, 0.55, 1.2, { color: 0x6ea2c4 });
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + CHUNK_SIZE - 5.02, flY + 4.85, midZ, 3.6, 0.48, 'x');

    // Deeply camouflaged rusty steel bulkhead hatch behind the pumping booth pipes -> Stairwell #37!
    if (h2 > 0.82 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.72, flY + 5.05 + 1.22, midZ + 1.4, 0.12, 2.38, 1.24, { color: 0x2d383c });
      placeDecor(chunk, 'prop_accent', ox + CHUNK_SIZE - 0.80, flY + 5.05 + 1.16, midZ + 1.4, 0.08, 0.42, 0.42, { color: 0x4e423a });
      chunk.biomeTransitions.push({
        id: `sluice_hidden_stairwell_${cx}_${cz}_${tier}`,
        x: ox + CHUNK_SIZE - 1.35,
        y: flY + 5.05 + 1.1,
        z: midZ + 1.4,
        radius: 1.15,
        targetTheme: 'stairwell',
        style: 'door37',
        labelRu: 'Ржавый гермолюк-переход',
      });
    }
  } else if (arch === 3) {
    // 3. CASCADING SPILLWAY: Multi-stepped concrete weir with falling water sheets + parkour climb to sunlit Atrium shaft!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 13.4, CHUNK_SIZE, 0.70, 6.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY + 2.8 - 0.35, oz + 7.2, CHUNK_SIZE, 0.70, 5.6, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY + 5.8 - 0.35, oz + 2.2, CHUNK_SIZE, 0.70, 4.4, 'concrete');
    // Pouring waterfall curtains dropping between the weir tiers
    chunk.waterVolumes.push(
      { minX: midX - 4.2, maxX: midX + 0.6, minZ: oz + 4.42, maxZ: oz + 4.65, bottomY: flY + 2.75, surfaceY: flY + 5.88, kind: 'waterfall', rotY: 0 },
      { minX: midX - 1.2, maxX: midX + 3.8, minZ: oz + 10.02, maxZ: oz + 10.25, bottomY: flY - 0.05, surfaceY: flY + 2.88, kind: 'waterfall', rotY: 0 }
    );
    // Parkour springboard blocks + side wallrun wall to ascend the 2.8m & 3.0m spillway steps!
    placeSpringboardBlock(chunk, 'sluice_concrete', 'parkour_hint_sluice', ox + 3.2, flY, oz + 11.4, 1.8, 0.72, 1.1, 'z', 1);
    placeSpringboardBlock(chunk, 'sluice_concrete', 'parkour_hint_sluice', ox + CHUNK_SIZE - 3.2, flY + 2.8, oz + 6.0, 1.8, 0.72, 1.1, 'z', 1);
    placeSolid(chunk, 'sluice_concrete', ox + 0.55, flY + 4.2, midZ, 0.75, 10.8, CHUNK_SIZE, 'concrete');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 0.96, flY + 3.8, midZ, 8.2, 1.35, 'x');

    // Deeply hidden narrow concrete overflow shaft tucked behind top spillway weir -> Mega-Atrium!
    if (h2 > 0.80 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'sluice_concrete', midX - 1.2, flY + 5.8 + 1.5, oz + 1.1, 0.48, 3.0, 0.90, 'concrete');
      placeSolid(chunk, 'sluice_concrete', midX + 1.2, flY + 5.8 + 1.5, oz + 1.1, 0.48, 3.0, 0.90, 'concrete');
      placeSolid(chunk, 'sluice_concrete', midX, flY + 5.8 + 3.0, oz + 1.1, 2.88, 0.48, 0.90, 'concrete');
      placeDecor(chunk, 'prop_accent', midX, flY + 5.8 + 1.4, oz + 0.72, 1.8, 2.6, 0.12, { color: 0x3b484c });
      chunk.biomeTransitions.push({
        id: `sluice_to_atrium_${cx}_${cz}_${tier}`,
        x: midX,
        y: flY + 5.8 + 1.1,
        z: oz + 1.4,
        radius: 1.20,
        targetTheme: 'atrium',
        style: 'skylight_shaft',
        labelRu: 'Скрытая дренажная шахта',
      });
    }
  } else if (arch === 4) {
    // 4. DEEP SWIMMABLE PILING RESERVOIR: Deep dark basin + rising concrete pilings for aerial parkour!
    const basinBot = flY - 3.0;
    placeSolid(chunk, 'sluice_concrete', ox + 1.6, flY - 0.35, midZ, 3.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 1.6, flY - 0.35, midZ, 3.2, 0.70, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + 1.6, 10.4, 0.70, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.35, oz + CHUNK_SIZE - 1.6, 10.4, 0.70, 3.2, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, basinBot - 0.35, midZ, 10.8, 0.70, 10.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX - 5.2, (flY + basinBot) * 0.5, midZ, 0.4, 3.0, 10.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 5.2, (flY + basinBot) * 0.5, midZ, 0.4, 3.0, 10.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (flY + basinBot) * 0.5, midZ - 5.2, 10.4, 3.0, 0.4, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX, (flY + basinBot) * 0.5, midZ + 5.2, 10.4, 3.0, 0.4, 'concrete');
    // Staggered concrete pilings rising through the water for fast parkour jumps
    placeSolid(chunk, 'sluice_concrete', midX - 2.2, (flY + 0.5 + basinBot) * 0.5, midZ - 2.0, 1.8, 3.5, 1.8, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX + 2.0, (flY + 1.2 + basinBot) * 0.5, midZ + 0.6, 1.9, 4.2, 1.9, 'concrete');
    placeSolid(chunk, 'sluice_concrete', midX - 1.4, (flY + 0.7 + basinBot) * 0.5, midZ + 2.8, 1.8, 3.7, 1.8, 'concrete');
    for (let s = 0; s < 6; s++) {
      placeSolid(chunk, 'sluice_concrete', midX, flY - 0.4 - s * 0.44, midZ - 4.6 + s * 0.48, 2.6, 0.28, 0.48, 'concrete');
    }
    chunk.waterVolumes.push({
      minX: midX - 5.0,
      maxX: midX + 5.0,
      minZ: midZ - 5.0,
      maxZ: midZ + 5.0,
      bottomY: basinBot,
      surfaceY: flY - 0.16,
      kind: 'pool',
    });
    chunk.landmarkAnchors.push({ x: ox + 1.6, y: flY + 1.4, z: midZ, kind: 'sluice_basin', labelRu: 'Глубокий резервуар' });
  } else if (arch === 5) {
    // 5. COLLAPSED COLLECTOR & SURVIVOR CAMP + TRESTLE CATWALK + CAMOUFLAGED ARCHIVE CULVERT!
    placeSolid(chunk, 'sluice_concrete', midX, flY - 0.75, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: flY - 0.40,
      surfaceY: flY - 0.04,
      kind: 'shallow',
    });
    // Elevated asymmetrical trestle walkways (+2.4m and +5.2m) + broken concrete slab bridge
    placeSolid(chunk, 'sluice_concrete', ox + 3.2, flY + 0.2, midZ, 4.6, 0.85, 8.4, 'concrete');
    placeSolid(chunk, 'prop_accent', midX + 2.2, flY + 2.4, midZ, 3.0, 0.28, CHUNK_SIZE, 'wood', { color: 0x483c2e });
    placeSolid(chunk, 'sluice_concrete', ox + 13.6, flY + 5.2, oz + 4.4, 5.2, 0.55, 6.8, 'concrete');
    // Springboard crate to leap from survivor curb onto the +2.4m wooden trestle!
    placeSpringboardBlock(chunk, 'prop_accent', 'parkour_hint_sluice', ox + 4.8, flY + 0.62, midZ - 1.2, 1.3, 0.68, 1.3, 'x', -1, 0x524535);
    // Survivor camp props on dry concrete pier
    placeSolid(chunk, 'prop_accent', ox + 2.4, flY + 0.92, midZ + 1.4, 0.65, 0.62, 0.44, 'stone', { color: 0x3b4a34 });
    placeSolid(chunk, 'prop_accent', ox + 3.2, flY + 0.78, midZ + 1.8, 0.14, 0.34, 0.14, 'stone', { color: 0x749098 });
    placeDecor(chunk, 'chalk_0', ox + 0.92, flY + 1.85, midZ, 0.04, 0.70, 1.9);
    placeSolid(chunk, 'sluice_concrete', ox + 0.45, flY + 4.8, midZ, 0.90, 11.2, CHUNK_SIZE, 'concrete');
    chunk.landmarkAnchors.push({ x: ox + 3.2, y: flY + 1.6, z: midZ + 2.4, kind: 'survivor_camp', labelRu: 'Привал выжившего' });

    // Deeply hidden dark steel culvert recess tucked into upper concrete bulkhead -> Liminal Archive!
    if (h2 > 0.78 && Math.abs(cx) + Math.abs(cz) >= 3) {
      placeSolid(chunk, 'sluice_concrete', ox + 13.6, flY + 5.2 + 1.45, oz + 1.2, 2.6, 2.9, 0.42, 'concrete');
      placeDecor(chunk, 'prop_accent', ox + 13.6, flY + 5.2 + 1.25, oz + 1.44, 1.22, 2.38, 0.10, { color: 0x2e373a });
      chunk.biomeTransitions.push({
        id: `sluice_to_archive_${cx}_${cz}_${tier}`,
        x: ox + 13.6,
        y: flY + 5.2 + 1.1,
        z: oz + 2.0,
        radius: 1.15,
        targetTheme: 'library',
        style: 'archive_arch',
        labelRu: 'Глухой техлюк коллектора',
      });
    }
  } else if (arch === 6) {
    // 6. GIANT TURBINE WELL & DOUBLE SLIDE GAUNTLET (new Sluice POI + chained parkour!)
    const wellBot = flY - 2.6;
    placeSolid(chunk, 'sluice_concrete', midX, wellBot - 0.35, midZ, CHUNK_SIZE, 0.70, CHUNK_SIZE, 'concrete');
    chunk.waterVolumes.push({
      minX: ox + 0.1,
      maxX: ox + CHUNK_SIZE - 0.1,
      minZ: oz + 0.1,
      maxZ: oz + CHUNK_SIZE - 0.1,
      bottomY: wellBot,
      surfaceY: flY - 0.18,
      kind: 'pool',
    });
    // Perimeter service catwalks + massive central rusted steel turbine hub & 4 walkable blades!
    placeSolid(chunk, 'sluice_concrete', ox + 1.7, flY - 0.20, midZ, 3.4, 0.50, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'sluice_concrete', ox + CHUNK_SIZE - 1.7, flY - 0.20, midZ, 3.4, 0.50, CHUNK_SIZE, 'concrete');
    placeSolid(chunk, 'prop_accent', midX, flY + 0.8, midZ, 2.8, 6.8, 2.8, 'stone', { color: 0x2b363a });
    // Four huge turbine blades radiating at staggered heights for dynamic circular parkour!
    placeSolid(chunk, 'prop_accent', midX - 3.6, flY + 0.25, midZ, 4.4, 0.42, 1.85, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX + 3.6, flY + 1.35, midZ, 4.4, 0.42, 1.85, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX, flY + 0.80, midZ - 3.6, 1.85, 0.42, 4.4, 'stone', { color: 0x3b484d });
    placeSolid(chunk, 'prop_accent', midX, flY + 1.95, midZ + 3.6, 1.85, 0.42, 4.4, 'stone', { color: 0x3b484d });
    // Two consecutive lowered slide-under bulkhead beams along West walkway (clean 1.42m clearance!)
    placeSolid(chunk, 'prop_accent', ox + 1.7, flY + 2.65, oz + 5.0, 3.4, 2.40, 0.56, 'stone', { color: 0x2b3338 });
    placeSolid(chunk, 'prop_accent', ox + 1.7, flY + 2.65, oz + 11.8, 3.4, 2.40, 0.56, 'stone', { color: 0x2b3338 });
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.7, flY + 1.72, oz + 5.31, 2.6, 0.46, 'z');
    placeParkourHint(chunk, 'parkour_hint_sluice', ox + 1.7, flY + 1.72, oz + 12.11, 2.6, 0.46, 'z');
    // Overhead yellow-grey gantry maintenance crane
    placeSolid(chunk, 'prop_accent', midX, flY + 8.6, midZ, CHUNK_SIZE, 0.72, 1.4, 'stone', { color: 0x5c5842 });
    chunk.landmarkAnchors.push({ x: midX, y: flY + 2.4, z: midZ, kind: 'turbine_well', labelRu: 'Турбинный колодец' });
  }

  if (h1 > 0.46) {
    chunk.lamps.push({
      x: midX,
      y: flY + 5.8,
      z: midZ,
      intensity: 4.3,
      unstable: false,
      phase: h2 * 14,
      coldConcrete: true,
      fixture: 'none',
    });
  }
}

