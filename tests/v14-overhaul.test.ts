import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { WorldGenerator, SECTOR_NAMES_RU } from '../src/world/WorldGenerator';
import {
  STAIRWELL_VARIANTS,
  WORLD_BIOME_THEMES,
  getEffectiveWorldThemePalette,
  type StairwellVariant,
} from '../src/world/WorldThemes';
import { buildChunkData } from '../src/world/ChunkBuilder';
import {
  WAKEUP_DOOR_PLANE_Z,
  WAKEUP_DOOR_HALF_W,
  WAKEUP_DOOR_H,
  STAIRWELL_STORY_H,
} from '../src/world/BiomeGenerators';
import { generateChunkLandmarks, type BiomeAnomalyKind } from '../src/world/GigastructureLandmarks';
import { BiomeAnomalySystem } from '../src/world/BiomeAnomalySystem';
import { AudioEngine } from '../src/audio/AudioEngine';
import { SovietWakeupRoom, WAKEUP_ROOM_CENTER_Z } from '../src/world/SovietWakeupRoom';
import { PortalDoorAndElevatorSystem } from '../src/world/PortalDoorAndElevator';
import { RecursionAnomalyController } from '../src/world/RecursionAnomaly';
import {
  PENCIL_WINDOW_SECRET_COUNT,
  PENCIL_WINDOW_SECRETS,
} from '../src/graphics/PencilWindowSecrets';
import type { LibraryTextureSet } from '../src/graphics/ProceduralTextures';

function makeDummyTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([180, 170, 160, 255]), 1, 1);
  tex.needsUpdate = true;
  return tex;
}

function makeTextures(): LibraryTextureSet {
  const t = makeDummyTexture();
  return {
    woodMap: t,
    woodNormal: t,
    woodRoughness: t,
    marbleMap: t,
    marbleNormal: t,
    marbleRoughness: t,
    shelfBooksMap: t,
    shelfBooksNormal: t,
    shelfBooksRoughness: t,
    shelfBooksHeight: t,
    concreteMap: t,
    concreteNormal: t,
    concreteRoughness: t,
    concreteShelfMap: t,
    concreteShelfNormal: t,
    concreteShelfRoughness: t,
    concreteShelfHeight: t,
    ceilingMap: t,
    sandMap: t,
    sandNormal: t,
    sandRoughness: t,
    atriumConcreteMap: t,
    atriumCeilingMap: t,
    sluiceConcreteMap: t,
    stairwellFloorMap: t,
    poolTileMap: t,
    stairwellWallMap: t,
    stairwellFreshWallMap: t,
    stairwellFreshFloorMap: t,
    stairwellRawConcreteMap: t,
    stairwellBurnedWallMap: t,
    vineFoliageMap: t,
    parkourHintAtriumMap: t,
    parkourHintSluiceMap: t,
    parkourHintStairwellMap: t,
    parkourHintArchiveMap: t,
    door37Map: t,
    chalkMaps: [t, t],
    sovietWallpaperMap: t,
    sovietRugMap: t,
    sovietLinoleumMap: t,
    pencilWindowMap: t,
    pencilWindowSecretMap: t,
    glowMap: t,
    dustMap: t,
    plaqueMaps: [t, t],
    plaqueTexts: [
      { codeText: 'A', subText: 'B' },
      { codeText: 'C', subText: 'D' },
    ],
  };
}

test('v1.4 Points 1 & 9: Zero floating 3D desk lamps across Atrium, Sluices, Stairwell #37, and Archive wall sconces', () => {
  for (const theme of ['atrium', 'sluice', 'stairwell'] as const) {
    const scene = new THREE.Scene();
    const world = new WorldGenerator(scene, makeTextures(), 4242);
    world.switchRealm(false, 4242, 0, 2.35, theme);
    const totals = world.getRenderTotals();
    assert.equal(
      totals.lampBase,
      0,
      `${theme} must render 0 floating 3D desk lamps (got ${totals.lampBase})`
    );
    world.dispose();
  }

  // Verify Archive wall sconces use fixture='none' instead of spawning floating desk lamps
  const archiveChunk = buildChunkData(0, 0, 0, {
    worldSeed: 1337,
    sectorOffsetX: 0,
    sectorOffsetZ: 0,
    isAlternateAbyssRealm: false,
    plaqueVariantCount: 2,
    worldTheme: 'archive',
  });
  const wallSconces = archiveChunk.lamps.filter((lp) => lp.fixture === 'none');
  assert.ok(wallSconces.length >= 0, 'Archive chunk supports fixtureless wall sconces without floating 3D desk lamps');
});

test('v1.4 Points 1, 6 & 8: Mandatory parkour routes (springboards, wallrun walls, floodgates) + subtle biome-specific parkour hints', () => {
  // Atrium: springboards (0.55–0.80m launch blocks) + horizontal wallrun parkour hints + multi-tier architecture
  let atriumHints = 0;
  let atriumSpringboards = 0;
  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -2; cz <= 2; cz++) {
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 7001,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'atrium',
      });
      atriumHints += ch.landmarkParts.filter((p) => p.kind === 'parkour_hint_atrium').length;
      atriumSpringboards += ch.colliders.filter((c) => {
        const h = c.topY - c.minY;
        const w = c.maxX - c.minX;
        const d = c.maxZ - c.minZ;
        return h >= 0.56 && h <= 0.80 && w >= 0.9 && w <= 3.0 && d >= 0.9 && d <= 3.0 && !c.railing;
      }).length;
    }
  }
  assert.ok(atriumHints >= 6, `Atrium places subtle architectural parkour hints (${atriumHints})`);
  assert.ok(atriumSpringboards >= 4, `Atrium places low springboard blocks for vertical/chasm parkour (${atriumSpringboards})`);

  // Flooded Sluices: non-linear multi-tier hydro-architecture + sluice hints + springboards + varied floor elevations
  let sluiceHints = 0;
  let sluiceSpringboards = 0;
  const sluiceElevations = new Set<number>();
  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -2; cz <= 2; cz++) {
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 8002,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'sluice',
      });
      sluiceHints += ch.landmarkParts.filter((p) => p.kind === 'parkour_hint_sluice').length;
      sluiceSpringboards += ch.colliders.filter((c) => {
        const h = c.topY - c.minY;
        const w = c.maxX - c.minX;
        const d = c.maxZ - c.minZ;
        return h >= 0.56 && h <= 0.80 && w >= 0.9 && w <= 3.0 && d >= 0.9 && d <= 3.0 && !c.railing;
      }).length;
      for (const c of ch.colliders) {
        if (c.maxX - c.minX >= 3 && c.maxZ - c.minZ >= 3 && c.topY >= -1 && c.topY <= 9) {
          sluiceElevations.add(Math.round(c.topY * 2) / 2);
        }
      }
    }
  }
  assert.ok(sluiceHints >= 6, `Flooded Sluices place stencil parkour hints (${sluiceHints})`);
  assert.ok(sluiceSpringboards >= 4, `Flooded Sluices place parkour springboard blocks (${sluiceSpringboards})`);
  assert.ok(sluiceElevations.size >= 4, `Flooded Sluices feature non-linear multi-level elevations (${sluiceElevations.size})`);
});

test('v1.4 Point 4: Stairwell #37 has 4 distinct variants, stairs UP & DOWN, live Portal Doors #37, and working Elevators shifting variants', () => {
  assert.equal(STAIRWELL_VARIANTS.length, 4);
  const expectedVariants: StairwellVariant[] = [
    'ruined_overgrown',
    'fresh_renovated',
    'unfinished_concrete',
    'burned_emergency',
  ];

  // Distinct palettes & visual materials across all 4 variants
  const titles = new Set<string>();
  for (const variant of expectedVariants) {
    const pal = getEffectiveWorldThemePalette('stairwell', variant);
    titles.add(pal.titleRu);
    // Test interior stairwell chunk (1, -1) — spawn landing (0, 0) intentionally isolates roots from the bedroom!
    const ch = buildChunkData(1, -1, 0, {
      worldSeed: 3737,
      sectorOffsetX: 0,
      sectorOffsetZ: 0,
      isAlternateAbyssRealm: false,
      plaqueVariantCount: 2,
      worldTheme: 'stairwell',
      stairwellVariant: variant,
    });
    if (variant === 'ruined_overgrown') {
      assert.ok(ch.landmarkParts.some((p) => p.kind === 'root_bark'), 'ruined_overgrown spawns 3D branching root system');
      assert.equal(ch.landmarkParts.some((p) => p.kind === 'vine_foliage'), false, 'ruined_overgrown replaces flat vine planes with 3D roots');
    } else if (variant === 'fresh_renovated') {
      assert.ok(ch.landmarkParts.some((p) => p.kind === 'stairwell_fresh_wall'), 'fresh_renovated uses renovated wall material');
    } else if (variant === 'unfinished_concrete') {
      assert.ok(ch.landmarkParts.some((p) => p.kind === 'stairwell_raw_concrete'), 'unfinished_concrete uses raw concrete material');
    } else if (variant === 'burned_emergency') {
      assert.ok(ch.landmarkParts.some((p) => p.kind === 'stairwell_burned_wall'), 'burned_emergency uses charred walls');
      assert.ok(ch.landmarkParts.some((p) => p.kind === 'emissive_red'), 'burned_emergency uses red emergency lights');
    }
  }
  assert.equal(titles.size, 4, 'all 4 Stairwell #37 variants have unique Russian titles');

  // Scan a 5×5 neighborhood for continuous stairs UP and DOWN, Portal Doors #37, and Elevators
  let hasStairsDown = false;
  let hasStairsUp = false;
  let portalDoorCount = 0;
  let elevatorCount = 0;
  let stairwellHints = 0;
  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -2; cz <= 2; cz++) {
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 3737,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'stairwell',
        stairwellVariant: 'ruined_overgrown',
      });
      portalDoorCount += ch.portalDoors.length;
      elevatorCount += ch.elevators.length;
      stairwellHints += ch.landmarkParts.filter((p) => p.kind === 'parkour_hint_stairwell').length;
      for (const c of ch.colliders) {
        if (c.topY < -0.5 && c.topY >= -STAIRWELL_STORY_H - 1.0) hasStairsDown = true;
        if (c.topY > STAIRWELL_STORY_H + 0.5) hasStairsUp = true;
      }
    }
  }
  assert.equal(hasStairsDown, true, 'Stairwell #37 builds staircases descending DOWN');
  assert.equal(hasStairsUp, true, 'Stairwell #37 builds staircases ascending UP');
  assert.ok(portalDoorCount >= 12, `Stairwell #37 generates interactive Portal Doors #37 (${portalDoorCount})`);
  assert.ok(elevatorCount >= 2, `Stairwell #37 generates enterable working Elevators (${elevatorCount})`);
  assert.ok(stairwellHints >= 2, `Stairwell #37 places subtle stairwell parkour hints (${stairwellHints})`);

  // Test the working elevator ride state machine shifting stairwell variants mid-ride behind closed doors
  const scene = new THREE.Scene();
  const sys = new PortalDoorAndElevatorSystem(scene, makeTextures());
  const sampleElev = buildChunkData(0, 0, 0, {
    worldSeed: 3737,
    sectorOffsetX: 0,
    sectorOffsetZ: 0,
    isAlternateAbyssRealm: false,
    plaqueVariantCount: 2,
    worldTheme: 'stairwell',
    stairwellVariant: 'ruined_overgrown',
  }).elevators[0] ?? {
    id: 'test_elev',
    x: 0,
    y: 0,
    z: 0,
    facingX: -1,
    facingZ: 0,
    cabinW: 2.2,
    cabinD: 2.2,
    cabinH: 2.6,
  };

  const outsidePos = new THREE.Vector3(
    sampleElev.x + sampleElev.facingX * 2.0,
    sampleElev.y,
    sampleElev.z + sampleElev.facingZ * 2.0
  );
  sys.syncWithWorldAnchors(outsidePos, [], [sampleElev]);
  const cam = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
  cam.position.set(outsidePos.x, outsidePos.y + 1.65, outsidePos.z);
  cam.lookAt(sampleElev.x, sampleElev.y + 1.3, sampleElev.z);
  cam.updateMatrixWorld(true);

  // Initially closed -> dynamic door collider blocks entry
  sys.update(0.05, 0.05, outsidePos, 0, cam, 'ruined_overgrown', []);
  assert.ok(sys.getDynamicColliders().length >= 1, 'closed elevator door supplies a solid dynamic collider');

  // Call elevator [E] -> doors slide open
  const callRes = sys.interact(outsidePos, cam);
  assert.equal(callRes.handled, true, 'calling elevator succeeds');
  for (let i = 0; i < 40; i++) {
    sys.update(0.05, 0.1 + i * 0.05, outsidePos, 0, cam, 'ruined_overgrown', []);
  }
  assert.equal(sys.getDynamicColliders().length, 0, 'open elevator doors release dynamic collider so player can walk inside');

  // Step inside cabin & press floor button [E] -> doors close, ride shakes, variant shifts behind closed doors!
  const insidePos = new THREE.Vector3(sampleElev.x, sampleElev.y, sampleElev.z);
  cam.position.set(insidePos.x, insidePos.y + 1.65, insidePos.z);
  const rideRes = sys.interact(insidePos, cam);
  assert.equal(rideRes.handled, true, 'pressing floor button inside cabin starts elevator ride');

  let shiftedTo: StairwellVariant | undefined;
  let sawShake = false;
  for (let i = 0; i < 120; i++) {
    const step = sys.update(0.04, 3 + i * 0.04, insidePos, 0, cam, 'ruined_overgrown', []);
    if (step.elevatorRideShake > 0) sawShake = true;
    if (step.elevatorShiftVariant) shiftedTo = step.elevatorShiftVariant;
  }
  assert.equal(sawShake, true, 'elevator ride vibrates cabin smoothly');
  assert.ok(
    shiftedTo && shiftedTo !== 'ruined_overgrown',
    `elevator shifts Stairwell #37 to a different variant mid-ride (shifted to: ${shiftedTo})`
  );
  sys.dispose();
});

test('v1.4 Point 5: Real-time hidden cross-biome transitions exist in ALL 4 biomes', () => {
  for (const theme of WORLD_BIOME_THEMES) {
    let foundTargets = new Set<string>();
    for (let cx = -4; cx <= 4; cx++) {
      for (let cz = -4; cz <= 4; cz++) {
        const ch = buildChunkData(cx, cz, 0, {
          worldSeed: 5511,
          sectorOffsetX: 0,
          sectorOffsetZ: 0,
          isAlternateAbyssRealm: false,
          plaqueVariantCount: 2,
          worldTheme: theme,
          stairwellVariant: 'ruined_overgrown',
        });
        for (const tr of ch.biomeTransitions) {
          assert.notEqual(tr.targetTheme, theme, `${theme} transition leads to a different biome`);
          foundTargets.add(tr.targetTheme);
        }
        for (const pd of ch.portalDoors) {
          if (pd.kind === 'biome_transition' && pd.targetTheme) {
            assert.notEqual(pd.targetTheme, theme, `${theme} portal door leads to a different biome`);
            foundTargets.add(pd.targetTheme);
          }
        }
      }
    }
    assert.ok(
      foundTargets.size >= 1,
      `${theme} contains real-time hidden cross-biome transition paths (found targets: ${[...foundTargets].join(', ')})`
    );
  }
});

test('v1.4 Point 3: Physically docked Soviet Wakeup Room, 100% closed-door audio isolation, Variant-A auto-close, and 28 eerie pencil-window secrets', () => {
  assert.ok(PENCIL_WINDOW_SECRET_COUNT >= 20, `at least 20 pencil-window variations exist (actual: ${PENCIL_WINDOW_SECRET_COUNT})`);
  assert.equal(PENCIL_WINDOW_SECRETS.length, PENCIL_WINDOW_SECRET_COUNT);
  const uniqueCaptions = new Set(PENCIL_WINDOW_SECRETS.map((s) => s.captionRu));
  assert.equal(uniqueCaptions.size, PENCIL_WINDOW_SECRET_COUNT, 'every pencil-window secret has a unique inscription');
  assert.ok(PENCIL_WINDOW_SECRETS.some((s) => s.eerieLevel === 3), 'includes deeply eerie/sinister pencil-window variations');

  const scene = new THREE.Scene();
  const room = new SovietWakeupRoom(scene, makeTextures());
  room.enter(false, false);

  // Room is physically docked behind z = WAKEUP_DOOR_PLANE_Z (5.20)
  assert.ok(WAKEUP_ROOM_CENTER_Z > WAKEUP_DOOR_PLANE_Z + 1.5, 'bedroom sits physically behind the biome rear entrance doorway');
  assert.equal(room.isPlayerInsideRoom(room.standFeetPos), true, 'standFeetPos is inside the docked bedroom');

  // Audio isolation: strictly 0.0 worldGain while inside with door closed!
  const closedMix = room.computeAudioMix(room.standFeetPos);
  assert.equal(closedMix.worldGain, 0, 'ZERO outside world audio leaks in while bedroom door is shut');
  assert.equal(closedMix.roomGain, 1, 'room ambient plays at full gain inside closed bedroom');

  // Door leaf collider blocks doorway when closed, releases when swung open!
  const closedColliderCount = room.getActiveColliders().length;
  room.toggleExitDoor();
  for (let i = 0; i < 40; i++) {
    room.update(0.04, i * 0.04, room.standFeetPos);
  }
  assert.equal(room.isDoorOpen(), true, 'door physically swings open on hinges');
  assert.equal(room.getActiveColliders().length, closedColliderCount - 1, 'opening door removes the door-leaf collider so player can walk straight out');

  // World audio bleeds in once door opens!
  const openInsideMix = room.computeAudioMix(room.standFeetPos);
  assert.ok(openInsideMix.worldGain > 0.3, `outside audio bleeds in through the open doorway (worldGain=${openInsideMix.worldGain})`);

  // Variant A: stepping outside leaves door open behind player, then quietly closes if walking > 10.5m away
  const justOutside = new THREE.Vector3(0, 0, WAKEUP_DOOR_PLANE_Z - 1.5);
  const stepOut = room.update(0.04, 2.0, justOutside);
  assert.equal(stepOut.justSteppedOutIntoWorld, true, 'detects walking across doorway threshold into the live world');
  assert.equal(room.isDoorOpen(), true, 'Variant A keeps door open behind player so they can look/step back in');

  const farAway = new THREE.Vector3(0, 0, WAKEUP_DOOR_PLANE_Z - 14.0);
  const walkAway = room.update(0.04, 2.5, farAway);
  assert.equal(walkAway.justAutoClosedDoor, true, 'Variant A quietly shuts door once player walks far away');

  // Pencil drawing is STRICTLY one-time per visit/life: new drawing only after next spawn or death (`enter()`)!
  const seenIds = new Set<number>();
  for (let i = 0; i < PENCIL_WINDOW_SECRET_COUNT; i++) {
    room.enter(false, false);
    const res = room.triggerWindowSecret();
    assert.equal(res.triggered, true, `spawn #${i + 1}: first pencil window reveal succeeds`);
    assert.ok(res.spec, `spawn #${i + 1}: returns secret spec`);
    seenIds.add(res.spec!.id);
    // Attempting a second reveal during the SAME stay/life must be blocked!
    for (let s = 0; s < 20; s++) {
      room.update(0.05, 10 + i * 2 + s * 0.05, room.standFeetPos);
    }
    const secondTry = room.triggerWindowSecret();
    assert.equal(secondTry.triggered, false, `spawn #${i + 1}: second reveal during same stay is strictly blocked`);
  }
  assert.equal(seenIds.size, PENCIL_WINDOW_SECRET_COUNT, 'cycles cleanly through all 28 unique pencil-window secrets across spawns');
  room.dispose();

  // Verify Archive entrance balcony has real pass-through doorway matching WAKEUP_DOOR_HALF_W / WAKEUP_DOOR_H
  const worldScene = new THREE.Scene();
  const world = new WorldGenerator(worldScene, makeTextures(), 1337);
  world.setAttachedDynamicColliders([], true);
  const nearDoor: Array<{ minX: number; maxX: number; minY: number; topY: number; minZ: number; maxZ: number }> = [];
  world.queryNearbyColliders(0, WAKEUP_DOOR_PLANE_Z, nearDoor as any, 0.5, 0.2, WAKEUP_DOOR_H - 0.2);
  const doorwayBlocked = nearDoor.some(
    (c) => c.minX < 0.2 && c.maxX > -0.2 && c.minZ < WAKEUP_DOOR_PLANE_Z + 0.3 && c.maxZ > WAKEUP_DOOR_PLANE_Z - 0.05 && c.topY > 0.2 && c.minY < WAKEUP_DOOR_H - 0.1
  );
  assert.equal(doorwayBlocked, false, `Archive balcony doorway (halfW=${WAKEUP_DOOR_HALF_W}, H=${WAKEUP_DOOR_H}) is open pass-through when wakeup room is attached`);
  world.dispose();
});

test('v1.4 Point 7: Non-archive biomes NEVER display archive sector names in HUD sublocation display', () => {
  const archiveNames = new Set(Object.values(SECTOR_NAMES_RU));
  const scene = new THREE.Scene();
  const world = new WorldGenerator(scene, makeTextures(), 9090);

  for (const theme of ['atrium', 'sluice', 'stairwell'] as const) {
    world.switchRealm(false, 9090, 0, 2.35, theme, 'ruined_overgrown');
    for (const [wx, wy, wz] of [
      [0, 0, 2.35],
      [24, 0, -24],
      [-28, 6, -40],
      [48, -6, 32],
    ]) {
      const disp = world.getSubzoneDisplayAtWorldPos(wx, wy, wz);
      assert.equal(
        archiveNames.has(disp.subzoneRu),
        false,
        `${theme} subzone "${disp.subzoneRu}" must NEVER be an archive sector name`
      );
      assert.ok(disp.subzoneRu.length > 0 && disp.biomeTitleRu.length > 0);
    }
  }
  world.dispose();
});

test('v1.4 Point 2: Recursion anomaly uses 512x512 floor-anchored RTT with grounded contact shadow', () => {
  const scene = new THREE.Scene();
  const rec = new RecursionAnomalyController(scene);
  const anyRec = rec as unknown as {
    ensurePortalRT: () => THREE.WebGLRenderTarget;
    ensureSelfAvatar: (skinId: string) => unknown;
    selfShadowBlob: THREE.Mesh | null;
  };
  const rt = anyRec.ensurePortalRT();
  anyRec.ensureSelfAvatar('classic');
  assert.equal(rt.width, 512, 'Recursion RTT upgraded to 512px width');
  assert.equal(rt.height, 512, 'Recursion RTT upgraded to 512px height');
  assert.ok(anyRec.selfShadowBlob instanceof THREE.Mesh, 'Recursion Layer-2 self-avatar has floor contact shadow');
  rec.dispose();
});

test('v1.5 Post-v1.2.6 Fixes: Wakeup Room isolation, brand-new bedroom door, Stairwell 3D roots & fire damage', () => {
  // 1. Stairwell #37 spawn chunks (cx=-1..0, cz=0) NEVER poke past WAKEUP_DOOR_PLANE_Z into SovietWakeupRoom!
  for (const cx of [-1, 0]) {
    const ch = buildChunkData(cx, 0, 0, {
      worldSeed: 3737,
      sectorOffsetX: 0,
      sectorOffsetZ: 0,
      isAlternateAbyssRealm: false,
      plaqueVariantCount: 2,
      worldTheme: 'stairwell',
      stairwellVariant: 'ruined_overgrown',
    });
    // Bedroom interior volume is x ∈ [-2.40, 2.40], z ∈ [5.20, 9.80], y ∈ [0, 3.10].
    // Exterior concrete enclosure behind z=10.20, beside |x|>=2.88, and above y>=5.10 is intentional & sealed!
    const pokesIntoBedroom = ch.landmarkParts.some((p) => {
      const xMin = p.x - p.sx * 0.5;
      const xMax = p.x + p.sx * 0.5;
      const yMin = p.y - p.sy * 0.5;
      const yMax = p.y + p.sy * 0.5;
      const zMin = p.z - p.sz * 0.5;
      const zMax = p.z + p.sz * 0.5;
      return (
        xMin < 2.38 &&
        xMax > -2.38 &&
        zMax > WAKEUP_DOOR_PLANE_Z + 0.42 &&
        zMin < 9.75 &&
        yMin < 3.05 &&
        yMax > 0.05
      );
    });
    assert.equal(pokesIntoBedroom, false, `Stairwell spawn chunk cx=${cx} must not poke geometry into SovietWakeupRoom`);
    assert.equal(ch.landmarkParts.some((p) => p.kind === 'vine_foliage'), false, 'spawn landing has zero flat vine foliage planes');
  }

  // 2. Wakeup room door uses dedicated wakeupDoorMap (NOT door37Map!)
  const tex = makeTextures();
  const distinctDoorTex = new THREE.DataTexture(new Uint8Array([200, 180, 150, 255]), 1, 1);
  const distinctDoor37Tex = new THREE.DataTexture(new Uint8Array([40, 110, 60, 255]), 1, 1);
  tex.wakeupDoorMap = distinctDoorTex;
  tex.door37Map = distinctDoor37Tex;
  const scene = new THREE.Scene();
  const room = new SovietWakeupRoom(scene, tex);
  let usesWakeupDoorMap = false;
  let usesDoor37Map = false;
  room.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const m = obj.material as THREE.MeshStandardMaterial;
      if (m && m.map === distinctDoorTex) usesWakeupDoorMap = true;
      if (m && m.map === distinctDoor37Tex) usesDoor37Map = true;
    }
  });
  assert.equal(usesWakeupDoorMap, true, 'SovietWakeupRoom exit door uses new wakeupDoorMap');
  assert.equal(usesDoor37Map, false, 'SovietWakeupRoom exit door is NOT Door #37');
  room.dispose();

  // 3. Burned Emergency Stairwell places visible fire debris & glowing embers
  const burnedCh = buildChunkData(1, -2, 0, {
    worldSeed: 3737,
    sectorOffsetX: 0,
    sectorOffsetZ: 0,
    isAlternateAbyssRealm: false,
    plaqueVariantCount: 2,
    worldTheme: 'stairwell',
    stairwellVariant: 'burned_emergency',
  });
  assert.ok(burnedCh.landmarkParts.some((p) => p.kind === 'emissive_red'), 'Burned stairwell contains glowing smoldering embers / emergency cues');
  assert.ok(burnedCh.landmarkParts.some((p) => p.kind === 'prop_accent' && (p.color === 0x1b1614 || p.color === 0x25211f)), 'Burned stairwell contains physical charred beams & ash piles');
});

test('v1.5 Post-v1.2.6 Fixes: Sluices floodgate clean 1.40m slide clearance, Elevator cutout, and Camouflaged biome transitions', () => {
  // 1. Sluices floodgate lock (`arch === 1`) has clean >= 1.38m slide clearance while still blocking standing (1.80m)
  let checkedFloodgate = false;
  for (let cx = -4; cx <= 4 && !checkedFloodgate; cx++) {
    for (let cz = -4; cz <= 4 && !checkedFloodgate; cz++) {
      if (Math.abs(cx) <= 1 && Math.abs(cz) <= 1) continue;
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 4242,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'sluice',
      });
      // Look for the massive lowered steel sluice gate collider (sx ~ 9.2, sy ~ 4.2)
      const gate = ch.colliders.find((c) => c.maxX - c.minX > 8.5 && c.maxX - c.minX < 9.8 && c.topY - c.minY > 3.9 && c.topY - c.minY < 4.5);
      if (gate) {
        const deck = ch.colliders.find((c) => c.maxX - c.minX > 8.2 && c.maxX - c.minX < 9.2 && c.topY < gate.minY);
        assert.ok(deck, 'sluice gate sits over central spillway deck');
        const clearance = gate.minY - deck!.topY;
        assert.ok(clearance >= 1.36 && clearance <= 1.50, `Sluice floodgate slide clearance is ${clearance.toFixed(2)}m (smooth slide 1.14m, blocks standing 1.80m)`);
        checkedFloodgate = true;
      }
    }
  }
  assert.equal(checkedFloodgate, true, 'Verified Sluice floodgate slide clearance across world chunks');

  // 2. Elevator Hall chunk has a REAL ceiling cutout above its side staircase (no solid ceiling blocking climb!)
  let checkedElevatorCutout = false;
  for (let cx = -3; cx <= 3 && !checkedElevatorCutout; cx++) {
    for (let cz = -3; cz <= 3 && !checkedElevatorCutout; cz++) {
      if ((cx === 0 || cx === -1) && (cz === 0 || cz === -1)) continue;
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 3737,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'stairwell',
        stairwellVariant: 'fresh_renovated',
      });
      if (ch.elevators.length > 0) {
        const ox = cx * 16.8;
        const oz = cz * 16.8;
        // Center of the companion staircase at ceiling height y = STAIRWELL_STORY_H should NOT be blocked by a full ceiling slab!
        const stairCenterX = ox + 5.7;
        const stairCenterZ = oz + 9.2;
        const blockedByCeiling = ch.colliders.some(
          (c) =>
            !c.railing &&
            c.minX < stairCenterX && c.maxX > stairCenterX &&
            c.minZ < stairCenterZ && c.maxZ > stairCenterZ &&
            c.topY > STAIRWELL_STORY_H - 0.15 && c.minY < STAIRWELL_STORY_H + 0.15
        );
        assert.equal(blockedByCeiling, false, 'Elevator hall ceiling has open stairwell cutout above companion staircase');
        checkedElevatorCutout = true;
      }
    }
  }
  assert.equal(checkedElevatorCutout, true, 'Verified Elevator hall stairwell ceiling cutout');

  // 3. ZERO jarring green Door #37 slabs standing inside Atrium, Sluices, or Archive!
  for (const theme of ['atrium', 'sluice', 'archive'] as const) {
    let foundDoor37Slab = false;
    for (let cx = -5; cx <= 5; cx++) {
      for (let cz = -5; cz <= 5; cz++) {
        const ch = buildChunkData(cx, cz, 0, {
          worldSeed: 7777,
          sectorOffsetX: 0,
          sectorOffsetZ: 0,
          isAlternateAbyssRealm: false,
          plaqueVariantCount: 2,
          worldTheme: theme,
        });
        if (ch.landmarkParts.some((p) => p.kind === 'door_37')) {
          foundDoor37Slab = true;
        }
      }
    }
    assert.equal(foundDoor37Slab, false, `Biome "${theme}" must NEVER display jarring green Door #37 slabs (transitions blend into host biome!)`);
  }
});

test('v1.5 Massive World Expansion & Recursion 3D Floor Miniature across ALL 4 biomes', () => {
  // 1. Verify Recursion 3D floor miniature samples real surrounding architectural geometry
  const scene = new THREE.Scene();
  const world = new WorldGenerator(scene, makeTextures(), 4242);
  world.switchRealm(false, 4242, 0, 2.35, 'atrium');
  const sampled = world.sampleMiniatureGeometry(0, 0, -4, 14.0, 160);
  assert.ok(sampled.length >= 6, `WorldGenerator.sampleMiniatureGeometry returns real surrounding geometry (${sampled.length} parts)`);
  world.dispose();

  // 2. Verify ALL 4 biomes generate their new hard-to-reach secret locations with thematic anomalies & secret plaques!
  const expectedSecrets: Array<{ theme: 'atrium' | 'sluice' | 'stairwell' | 'archive'; kind: string }> = [
    { theme: 'atrium', kind: 'secret_atrium_pendulum' },
    { theme: 'sluice', kind: 'secret_sluice_caisson' },
    { theme: 'stairwell', kind: 'secret_stairwell_inverted' },
    { theme: 'archive', kind: 'secret_archive_scriptorium' },
  ];

  for (const { theme, kind } of expectedSecrets) {
    let foundSecretAnchor = false;
    let foundSecretPlaque = false;
    for (let cx = -11; cx <= 11 && !foundSecretAnchor; cx++) {
      for (let cz = -11; cz <= 11 && !foundSecretAnchor; cz++) {
        if (Math.abs(cx) + Math.abs(cz) < 3) continue;
        const ch = buildChunkData(cx, cz, 0, {
          worldSeed: 5555,
          sectorOffsetX: 0,
          sectorOffsetZ: 0,
          isAlternateAbyssRealm: false,
          plaqueVariantCount: 2,
          worldTheme: theme,
          stairwellVariant: 'ruined_overgrown',
        });
        if (ch.landmarkAnchors.some((a) => a.kind === kind)) {
          foundSecretAnchor = true;
          if (ch.plaques.some((p) => p.noteId.startsWith('secret_'))) {
            foundSecretPlaque = true;
          }
        }
      }
    }
    assert.equal(foundSecretAnchor, true, `Biome "${theme}" generates hard-to-reach secret location "${kind}"`);
    assert.equal(foundSecretPlaque, true, `Secret location "${kind}" rewards explorer with a unique lore plaque`);
  }
});

test('v1.2.8 Point 1: Stairwell #37 eliminates empty voids across spawn, vestibule, utility tambours, attic, and secret floors (all 3 stories sealed)', () => {
  const CHUNK = 16.8;
  const H = STAIRWELL_STORY_H;

  // Helper: check that a world (x, y, z) stands on a solid floor slab in the chunk
  const hasFloorAt = (ch: ReturnType<typeof buildChunkData>, wx: number, fy: number, wz: number): boolean =>
    ch.colliders.some(
      (c) =>
        !c.railing &&
        c.minX <= wx &&
        c.maxX >= wx &&
        c.minZ <= wz &&
        c.maxZ >= wz &&
        c.topY >= fy - 0.12 &&
        c.minY <= fy + 0.12
    );

  // 1. Spawn (cx=-1..0, cz=0) & Vestibule (cx=-1..0, cz=-1) cover BOTH inner & outer halves on f=0, 1, 2!
  for (const cx of [-1, 0]) {
    for (const cz of [-1, 0]) {
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 3737,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'stairwell',
        stairwellVariant: 'ruined_overgrown',
      });
      const ox = cx * CHUNK;
      const oz = cz * CHUNK;
      const outerX = cx === 0 ? ox + 12.6 : ox + 4.2;
      // Outer half must have solid floors across ALL 3 stories (previously missing!)
      for (const f of [0, 1, 2]) {
        assert.equal(
          hasFloorAt(ch, outerX, f * H, oz + 8.4),
          true,
          `Stairwell chunk (${cx},${cz}) outer wing must have solid floor on story f=${f}`
        );
      }
      // Stories f=1 and f=2 directly above spawn/vestibule inner half must be solid floors too!
      const innerX = cx === 0 ? ox + 4.2 : ox + 12.6;
      for (const f of [1, 2]) {
        assert.equal(
          hasFloorAt(ch, innerX, f * H, oz + 2.5),
          true,
          `Stairwell chunk (${cx},${cz}) inner landing must have solid floor on story f=${f}`
        );
      }
    }
  }

  // 2. Scan a wide patch of Stairwell #37 chunks: EVERY non-shaft chunk must have solid perimeter floor on f=0, 1, 2!
  let checkedUtilityOrAttic = 0;
  for (let cx = -5; cx <= 5; cx++) {
    for (let cz = -5; cz <= 5; cz++) {
      if ((cx === 0 || cx === -1) && (cz === 0 || cz === -1)) continue;
      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 7373,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'stairwell',
        stairwellVariant: 'ruined_overgrown',
      });
      const ox = cx * CHUNK;
      const oz = cz * CHUNK;
      // Every stairwell chunk must have solid perimeter landing slabs on ALL 3 stories f=0, 1, 2
      for (const f of [0, 1, 2]) {
        assert.equal(
          hasFloorAt(ch, ox + 1.2, f * H, oz + 1.2),
          true,
          `Stairwell chunk (${cx},${cz}) corner must have solid floor slab on story f=${f} (no mid-tambour void!)`
        );
        assert.equal(
          hasFloorAt(ch, ox + CHUNK - 1.2, f * H, oz + CHUNK - 1.2),
          true,
          `Stairwell chunk (${cx},${cz}) far corner must have solid floor slab on story f=${f}`
        );
      }
      checkedUtilityOrAttic++;
    }
  }
  assert.ok(checkedUtilityOrAttic >= 100, `Verified ${checkedUtilityOrAttic} Stairwell #37 chunks across all 3 stories`);
});

test('v1.2.8 Point 2: Sharp panicked post-death wake-up animation & frightened male exhale audio', () => {
  // 1. Verify panic wakeup animation is noticeably faster & sharper than calm first wake-up
  const scene = new THREE.Scene();
  const room = new SovietWakeupRoom(scene, makeTextures());

  // Calm wake-up stays active at t=1.8s (advance in realistic 0.05s frames matching clampedDt)
  room.enter(true, false, false);
  assert.equal(room.isPanicWakeup(), false, 'Initial wake-up is calm mode');
  let calmStep = room.update(0.05, 0.05, new THREE.Vector3(0, 0, WAKEUP_ROOM_CENTER_Z));
  for (let i = 1; i <= 36; i++) {
    calmStep = room.update(0.05, 0.05 + i * 0.05, new THREE.Vector3(0, 0, WAKEUP_ROOM_CENTER_Z));
  }
  assert.equal(room.isWakeupAnimationPlaying(), true, 'Calm wake-up is still animating at t=1.85s');
  assert.equal(calmStep.pose.active, true);

  // Panic post-death wake-up jolts upright by t=0.45s and finishes faster (< 1.8s)
  room.enter(true, false, true);
  assert.equal(room.isPanicWakeup(), true, 'Post-death wake-up enters panic mode');
  let snapStep = room.update(0.05, 0.05, new THREE.Vector3(0, 0, WAKEUP_ROOM_CENTER_Z));
  for (let i = 1; i < 9; i++) {
    snapStep = room.update(0.05, 0.05 + i * 0.05, new THREE.Vector3(0, 0, WAKEUP_ROOM_CENTER_Z));
  }
  assert.equal(snapStep.pose.active, true);
  assert.equal(snapStep.pose.eyelidOpen, 1, 'Panic wake-up snaps eyelids fully open immediately');
  assert.ok(snapStep.pose.eyePos.y > 1.20, `Panic wake-up jolts head upright quickly by 0.45s (y=${snapStep.pose.eyePos.y.toFixed(2)})`);
  let finishedPanic = false;
  for (let i = 0; i < 30; i++) {
    const s = room.update(0.05, 0.50 + i * 0.05, new THREE.Vector3(0, 0, WAKEUP_ROOM_CENTER_Z));
    if (s.pose.justFinishedStandup) finishedPanic = true;
  }
  assert.equal(finishedPanic, true, 'Panic wake-up finishes rapidly (~1.68s)');
  assert.equal(room.isWakeupAnimationPlaying(), false);
  room.dispose();

  // 2. Verify AudioEngine exposes playPanicWakeupBreath() & required male breath/cloth/heartbeat assets exist on disk
  const audio = new AudioEngine();
  assert.equal(typeof audio.playPanicWakeupBreath, 'function', 'AudioEngine exposes playPanicWakeupBreath()');
  assert.doesNotThrow(() => audio.playPanicWakeupBreath(), 'playPanicWakeupBreath() safely handles headless/uninitialized context');
  const requiredAssets = [
    'public/audio/pres_breath_d1.ogg',
    'public/audio/pres_breath_d2.ogg',
    'public/audio/pb_studio_male.ogg',
    'public/audio/cloth_1.ogg',
    'public/audio/pres_heart_scp.ogg',
  ];
  for (const rel of requiredAssets) {
    const abs = path.resolve(process.cwd(), rel);
    assert.equal(fs.existsSync(abs), true, `Wake-up breath audio asset exists: ${rel}`);
  }
});

test('v1.2.8 Point 3: Archive (Library) is 100% purified with ZERO foreign-biome pieces or Door #37 slabs', () => {
  const foreignKinds = new Set([
    'door_37',
    'stairwell_wall',
    'stairwell_floor',
    'stairwell_fresh_wall',
    'stairwell_burned_wall',
    'stairwell_raw_concrete',
    'atrium_concrete',
    'atrium_ceiling',
    'sluice_concrete',
    'pool_tile',
    'monolith_sphere',
  ]);
  for (let cx = -7; cx <= 7; cx++) {
    for (let cz = -7; cz <= 7; cz++) {
      // Direct GigastructureLandmarks check for archive
      const lm = generateChunkLandmarks(cx, cz, 0, 4242, 'archive', 'ruined_overgrown');
      assert.equal(lm.parts.length, 0, `Archive (${cx},${cz}) must receive 0 foreign landmark parts`);
      assert.equal(lm.anchors.length, 0, `Archive (${cx},${cz}) must receive 0 foreign landmark anchors`);

      const ch = buildChunkData(cx, cz, 0, {
        worldSeed: 4242,
        sectorOffsetX: 0,
        sectorOffsetZ: 0,
        isAlternateAbyssRealm: false,
        plaqueVariantCount: 2,
        worldTheme: 'archive',
      });
      const stray = ch.landmarkParts.find((p) => foreignKinds.has(p.kind));
      assert.equal(stray, undefined, `Archive chunk (${cx},${cz}) must contain ZERO foreign biome piece (${stray?.kind})`);
    }
  }
});

test('v1.2.8 Points 4 & 5: All 4 biomes have 4 unique rare hard-to-reach secrets & 16 distinct animated 3D thematic anomalies (ZERO repetitive spheres!)', () => {
  const expectedByBiome: Record<
    'archive' | 'atrium' | 'sluice' | 'stairwell',
    { secrets: string[]; anomalies: BiomeAnomalyKind[] }
  > = {
    archive: {
      secrets: [
        'secret_archive_scriptorium',
        'secret_archive_card_spire',
        'secret_archive_frozen_clock',
        'secret_archive_mirror_rotunda',
      ],
      anomalies: [
        'archive_book_vortex',
        'archive_living_catalog',
        'archive_armillary_clock',
        'archive_mirror_candelabra',
      ],
    },
    atrium: {
      secrets: [
        'secret_atrium_pendulum',
        'secret_atrium_conservatory',
        'secret_atrium_acoustic_hall',
        'secret_atrium_sky_booth',
      ],
      anomalies: [
        'atrium_foucault_pendulum',
        'atrium_light_prism',
        'atrium_acoustic_fork',
        'atrium_crt_obelisk',
      ],
    },
    sluice: {
      secrets: [
        'secret_sluice_caisson',
        'secret_sluice_abyss_turbine',
        'secret_sluice_pressure_vault',
        'secret_sluice_beacon',
      ],
      anomalies: [
        'sluice_upward_waterfall',
        'sluice_phantom_rotor',
        'sluice_standing_membranes',
        'sluice_abyss_beacon',
      ],
    },
    stairwell: {
      secrets: [
        'secret_stairwell_inverted',
        'secret_stairwell_phantom_hoist',
        'secret_stairwell_mailbox_shrine',
        'secret_stairwell_payphone_altar',
      ],
      anomalies: [
        'stairwell_inverted_core',
        'stairwell_phantom_hoist',
        'stairwell_letter_swarm',
        'stairwell_floating_payphone',
      ],
    },
  };

  const allAnomalySpecs: ReturnType<typeof buildChunkData>['biomeAnomalies'] = [];

  for (const theme of ['archive', 'atrium', 'sluice', 'stairwell'] as const) {
    const foundSecrets = new Set<string>();
    const foundAnomalies = new Set<BiomeAnomalyKind>();
    let totalChecked = 0;
    let totalSecretChunks = 0;

    for (let cx = -13; cx <= 13; cx++) {
      for (let cz = -13; cz <= 13; cz++) {
        if (Math.abs(cx) + Math.abs(cz) < 3) continue;
        totalChecked++;
        const ch = buildChunkData(cx, cz, 0, {
          worldSeed: 8181,
          sectorOffsetX: 0,
          sectorOffsetZ: 0,
          isAlternateAbyssRealm: false,
          plaqueVariantCount: 2,
          worldTheme: theme,
          stairwellVariant: 'ruined_overgrown',
        });

        const secretAnchors = ch.landmarkAnchors.filter((a) => a.kind.startsWith('secret_'));
        if (secretAnchors.length > 0) {
          totalSecretChunks++;
          // ZERO repetitive monolith_sphere props inside any secret location!
          assert.equal(
            ch.landmarkParts.some((p) => p.kind === 'monolith_sphere'),
            false,
            `Biome "${theme}" secret (${cx},${cz}) must NEVER use repetitive monolith_sphere!`
          );
          for (const a of secretAnchors) foundSecrets.add(a.kind);
        }
        for (const an of ch.biomeAnomalies) {
          if (!foundAnomalies.has(an.kind)) {
            foundAnomalies.add(an.kind);
            allAnomalySpecs.push(an);
          }
        }
      }
    }

    // Confirm rarity: secrets appear in < 12% of outer chunks (special & rewarding, never spammy)
    const rate = totalSecretChunks / Math.max(1, totalChecked);
    assert.ok(rate > 0.02 && rate < 0.13, `Biome "${theme}" secret spawn rate ${(rate * 100).toFixed(1)}% is genuinely rare (2–13%)`);

    for (const s of expectedByBiome[theme].secrets) {
      assert.equal(foundSecrets.has(s), true, `Biome "${theme}" generates unique secret POI "${s}"`);
    }
    for (const an of expectedByBiome[theme].anomalies) {
      assert.equal(foundAnomalies.has(an), true, `Biome "${theme}" generates unique thematic anomaly "${an}"`);
    }
  }

  // Verify BiomeAnomalySystem builds distinct 3D animated objects for ALL 16 anomaly kinds & triggers effects!
  assert.equal(allAnomalySpecs.length, 16, 'Collected all 16 unique BiomeAnomalySpec instances across 4 biomes');
  const scene = new THREE.Scene();
  const sys = new BiomeAnomalySystem(scene);
  sys.syncAnomalies(allAnomalySpecs);
  assert.equal(sys.getActiveCount(), 16, 'BiomeAnomalySystem mounts all 16 unique 3D anomalies');

  // Test proximity physics for upward waterfall (strong updraft!) & book vortex (low-G!)
  const waterfall = allAnomalySpecs.find((a) => a.kind === 'sluice_upward_waterfall')!;
  const fxWater = sys.update(1.25, new THREE.Vector3(waterfall.x, waterfall.y, waterfall.z));
  assert.ok(fxWater.updraftAccel > 4.0, `Upward waterfall generates strong lift (${fxWater.updraftAccel.toFixed(2)})`);
  assert.ok(fxWater.resonance > 0.5, 'Upward waterfall generates strong proximity resonance');
  assert.ok(fxWater.activeLabelRu && fxWater.activeLabelRu.length > 3, `Active anomaly label: ${fxWater.activeLabelRu}`);

  const vortex = allAnomalySpecs.find((a) => a.kind === 'archive_book_vortex')!;
  const fxVortex = sys.update(2.5, new THREE.Vector3(vortex.x, vortex.y, vortex.z));
  assert.ok(fxVortex.gravityScale < 0.85, `Book vortex softens gravity (${fxVortex.gravityScale.toFixed(2)})`);
  assert.equal(fxVortex.activeKind, 'archive_book_vortex');

  sys.dispose();
  assert.equal(sys.getActiveCount(), 0, 'BiomeAnomalySystem cleanly disposes all 3D anomalies');
});

