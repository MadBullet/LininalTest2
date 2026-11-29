import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { blocksForRegion } from '../src/world/BlockArchitecture';
import { WorldGenerator } from '../src/world/WorldGenerator';
import { ANCIENT_LORE_RANGE, ANOMALY_LORE_RANGE } from '../src/world/PlaqueLore';

const makeTextures = () => {
  const t = new THREE.Texture();
  return new Proxy({ plaqueMaps: [t, t, t, t] }, { get(o, k) { return Reflect.get(o, k) ?? t; } });
};

test('aligned platform railings run straight and flush along unchipped edges', () => {
  const world = new WorldGenerator(new THREE.Scene(), makeTextures() as never, 1337) as any;
  let alignedPairs = 0;
  let misaligned = 0;

  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -3; cz <= 1; cz++) {
      const ch = world.generateChunk(cx, cz, 0);
      // Top handrails have sy === 0.06 and span along X or Z (>= 1.8m)
      const topRails = ch.bridgeSupports.filter((b: any) => Math.abs(b.sy - 0.06) < 0.002 && (b.sx >= 1.8 || b.sz >= 1.8));
      for (let i = 0; i < topRails.length; i++) {
        for (let j = i + 1; j < topRails.length; j++) {
          const a = topRails[i], b = topRails[j];
          if (Math.abs(a.y - b.y) > 0.01) continue;
          // Same X-aligned railing run along Z (exclude opposite-facing diagonal corner 0.09m and narrow rope-bridge junction 0.205m)
          if (a.sx < 0.1 && b.sx < 0.1 && Math.abs(a.z - b.z) < 2.2 && Math.abs(a.x - b.x) < 0.8) {
            const dx = Math.abs(a.x - b.x);
            if (dx < 0.005) alignedPairs++;
            else if (Math.abs(dx - 0.09) > 0.005 && Math.abs(dx - 0.205) > 0.005) misaligned++;
          }
          // Same Z-aligned railing run along X
          if (a.sz < 0.1 && b.sz < 0.1 && Math.abs(a.x - b.x) < 2.2 && Math.abs(a.z - b.z) < 0.8) {
            const dz = Math.abs(a.z - b.z);
            if (dz < 0.005) alignedPairs++;
            else if (Math.abs(dz - 0.09) > 0.005 && Math.abs(dz - 0.205) > 0.005) misaligned++;
          }
        }
      }
    }
  }
  assert.ok(alignedPairs >= 20, `expected many aligned straight railing runs, got ${alignedPairs}`);
  assert.equal(misaligned, 0, `expected zero jagged misaligned adjacent railings, got ${misaligned}`);
});

test('climbable springboard book stacks generate near entrance and throughout the world', () => {
  const world = new WorldGenerator(new THREE.Scene(), makeTextures() as never, 1337) as any;
  const starterChunk = world.generateChunk(-1, -1, 0);
  const starterStack = starterChunk.colliders.find((c: any) =>
    !c.railing && !c.bridgePlank && !c.arch &&
    c.surface === 'wood' &&
    Math.abs((c.maxX - c.minX) - 0.72) < 0.02 &&
    Math.abs((c.maxZ - c.minZ) - 0.72) < 0.02 &&
    (c.topY - c.minY) >= 0.42 && (c.topY - c.minY) <= 0.68
  );
  assert.ok(starterStack, 'starter entrance-terrace springboard book stack exists');

  let worldStacks = 0;
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -4; cz <= 2; cz++) {
      const ch = world.generateChunk(cx, cz, 0);
      worldStacks += ch.colliders.filter((c: any) =>
        !c.railing && !c.bridgePlank && !c.arch &&
        c.surface === 'wood' &&
        Math.abs((c.maxX - c.minX) - 0.72) < 0.02 &&
        Math.abs((c.maxZ - c.minZ) - 0.72) < 0.02 &&
        (c.topY - c.minY) >= 0.42 && (c.topY - c.minY) <= 0.68
      ).length;
    }
  }
  assert.ok(worldStacks >= 10, `expected climbable book stacks across explored chunks, got ${worldStacks}`);
});

test('unusual landmarks generate: ancient forgotten books vaults, anomaly rooms, and precipices', () => {
  let ancientCount = 0, anomalyCount = 0, precipiceCount = 0;
  for (let rx = -2; rx <= 2; rx++) {
    for (let rz = -2; rz <= 2; rz++) {
      for (const v of blocksForRegion(rx, 0, rz, 1337)) {
        if (v.special === 'ancient_vault') ancientCount++;
        if (v.special === 'anomaly_room') anomalyCount++;
        if (v.special === 'precipice') precipiceCount++;
      }
    }
  }
  assert.ok(ancientCount >= 2, `ancient_vault count=${ancientCount}`);
  assert.ok(anomalyCount >= 2, `anomaly_room count=${anomalyCount}`);
  assert.ok(precipiceCount >= 3, `precipice count=${precipiceCount}`);

  const world = new WorldGenerator(new THREE.Scene(), makeTextures() as never, 1337) as any;
  assert.equal(world.anomalyGroup.visible, true, 'anomaly visuals group is enabled for orbiting books');

  let anomalyChambers = 0;
  let ancientTomes = 0;
  let ancientPlaques = 0;
  let anomalyPlaques = 0;
  for (let cx = -5; cx <= 5; cx++) {
    for (let cz = -5; cz <= 5; cz++) {
      const ch = world.generateChunk(cx, cz, 0);
      anomalyChambers += ch.anomalyChambers.length;
      ancientTomes += ch.bookStacks.filter((b: any) => b.colorIdx >= 8).length;
      ancientPlaques += ch.plaques.filter((p: any) => p.loreIdx >= ANCIENT_LORE_RANGE[0] && p.loreIdx < ANCIENT_LORE_RANGE[1]).length;
      anomalyPlaques += ch.plaques.filter((p: any) => p.loreIdx >= ANOMALY_LORE_RANGE[0] && p.loreIdx < ANOMALY_LORE_RANGE[1]).length;
    }
  }
  assert.ok(anomalyChambers >= 1, `expected active anomaly room chambers, got ${anomalyChambers}`);
  assert.ok(ancientTomes >= 20, `expected ancient gilded/crimson tomes, got ${ancientTomes}`);
  assert.ok(ancientPlaques >= 1, `expected ancient forgotten books lore plaques, got ${ancientPlaques}`);
  assert.ok(anomalyPlaques >= 1, `expected anomaly room lore plaques, got ${anomalyPlaques}`);

  // Updating anomaly chambers keeps geometric cores invisible (no bright gamey markers)
  world.updateAroundPlayer(0, 0, 0);
  world.updateAnomalyChambers(1.5, new THREE.Vector3(0, 1.7, 0));
  for (const core of world.anomalyCoreMeshes) {
    assert.equal(core.visible, false, 'anomaly geometric marker core remains invisible');
  }
});
