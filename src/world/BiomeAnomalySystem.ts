import * as THREE from 'three';
import type { BiomeAnomalyKind, BiomeAnomalySpec } from './GigastructureLandmarks';

export interface BiomeAnomalyEffect {
  /** Gravity multiplier applied to player physics (1.0 = normal, < 1.0 = low-G anomaly field) */
  gravityScale: number;
  /** Gentle upward acceleration (m/s^2) inside updraft / reverse-waterfall / acoustic anomalies */
  updraftAccel: number;
  /** Subtle camera / atmospheric resonance intensity [0..1] */
  resonance: number;
  /** Russian title of the active anomaly when player is inside its radius */
  activeLabelRu: string;
  /** Closest active anomaly kind (or null) */
  activeKind: BiomeAnomalyKind | null;
}

interface LiveAnomalyEntry {
  spec: BiomeAnomalySpec;
  root: THREE.Group;
  parts: THREE.Object3D[];
  disposables: Array<{ dispose(): void }>;
}

/**
 * Real-time animated 3D Thematic Biome Anomaly System (16 completely distinct anomalies,
 * 4 unique per biome — ZERO repetitive spheres!).
 *
 * Syncs dynamically with loaded chunks and runs lightweight per-frame animations + subtle
 * physical/environmental effects (low-G, reverse-waterfall updraft, acoustic lift, resonance)
 * when the player explores hard-to-reach secret locations.
 */
export class BiomeAnomalySystem {
  private readonly scene: THREE.Scene;
  private readonly entries = new Map<string, LiveAnomalyEntry>();

  // Shared lightweight geometries (reused across instances to keep GPU footprint minimal)
  private readonly boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  private readonly coneGeo = new THREE.ConeGeometry(0.5, 1, 10);
  private readonly torusThinGeo = new THREE.TorusGeometry(1.0, 0.045, 8, 28);
  private readonly torusMedGeo = new THREE.TorusGeometry(1.0, 0.085, 8, 24);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public syncAnomalies(specs: readonly BiomeAnomalySpec[]): void {
    const activeIds = new Set<string>();
    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      activeIds.add(sp.id);
      if (!this.entries.has(sp.id)) {
        const entry = this.buildAnomalyVisual(sp);
        this.scene.add(entry.root);
        this.entries.set(sp.id, entry);
      }
    }
    for (const [id, entry] of this.entries) {
      if (!activeIds.has(id)) {
        this.destroyEntry(entry);
        this.entries.delete(id);
      }
    }
  }

  public clear(): void {
    for (const entry of this.entries.values()) {
      this.destroyEntry(entry);
    }
    this.entries.clear();
  }

  public getActiveCount(): number {
    return this.entries.size;
  }

  private destroyEntry(entry: LiveAnomalyEntry): void {
    this.scene.remove(entry.root);
    for (let i = 0; i < entry.disposables.length; i++) {
      entry.disposables[i].dispose();
    }
  }

  private mkMat(
    color: number,
    opts?: {
      emissive?: number;
      emissiveIntensity?: number;
      roughness?: number;
      metalness?: number;
      transparent?: boolean;
      opacity?: number;
      side?: THREE.Side;
    }
  ): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      roughness: opts?.roughness ?? 0.65,
      metalness: opts?.metalness ?? 0.15,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1.0,
      side: opts?.side ?? THREE.FrontSide,
    });
  }

  private buildAnomalyVisual(spec: BiomeAnomalySpec): LiveAnomalyEntry {
    const root = new THREE.Group();
    root.position.set(spec.x, spec.y, spec.z);
    root.name = `BiomeAnomaly_${spec.kind}`;
    const parts: THREE.Object3D[] = [];
    const disposables: Array<{ dispose(): void }> = [];
    const track = <T extends { dispose(): void }>(r: T): T => {
      disposables.push(r);
      return r;
    };

    switch (spec.kind) {
      // =====================================================================
      // ARCHIVE (4 UNIQUE LITERARY / HOROLOGICAL / OPTICAL ANOMALIES)
      // =====================================================================
      case 'archive_book_vortex': {
        const covers = [0x6e241c, 0x22463a, 0x263552, 0x6b4b22, 0x4d2846];
        const coverMats = covers.map((c) => track(this.mkMat(c, { roughness: 0.78 })));
        const pageMat = track(this.mkMat(0xe8d9b8, { emissive: 0x705428, emissiveIntensity: 0.25, roughness: 0.85 }));
        for (let i = 0; i < 16; i++) {
          const g = new THREE.Group();
          const bookCover = new THREE.Mesh(this.boxGeo, coverMats[i % coverMats.length]);
          bookCover.scale.set(0.32, 0.06, 0.44);
          const pages = new THREE.Mesh(this.boxGeo, pageMat);
          pages.scale.set(0.29, 0.046, 0.41);
          pages.position.x = 0.012;
          g.add(bookCover, pages);
          root.add(g);
          parts.push(g);
        }
        break;
      }

      case 'archive_living_catalog': {
        const drawerMat = track(this.mkMat(0x5a3b22, { roughness: 0.76 }));
        const handleMat = track(this.mkMat(0xc49c4b, { metalness: 0.72, roughness: 0.32 }));
        const glowMat = track(this.mkMat(0xf2c872, { emissive: 0xe6a83a, emissiveIntensity: 0.9, roughness: 0.4 }));
        for (let i = 0; i < 12; i++) {
          const side = i % 4;
          const level = Math.floor(i / 4) - 1;
          const g = new THREE.Group();
          const box = new THREE.Mesh(this.boxGeo, drawerMat);
          box.scale.set(0.54, 0.24, 0.72);
          const handle = new THREE.Mesh(this.boxGeo, handleMat);
          handle.scale.set(0.18, 0.05, 0.06);
          handle.position.set(0, 0, 0.37);
          const cardGlow = new THREE.Mesh(this.boxGeo, glowMat);
          cardGlow.scale.set(0.42, 0.14, 0.45);
          cardGlow.position.set(0, 0.09, 0.06);
          g.add(box, handle, cardGlow);
          g.rotation.y = side * (Math.PI * 0.5);
          g.userData = { level, side };
          root.add(g);
          parts.push(g);
        }
        break;
      }

      case 'archive_armillary_clock': {
        const brassMat = track(this.mkMat(0xc8a156, { metalness: 0.78, roughness: 0.28, emissive: 0x3b280b, emissiveIntensity: 0.22 }));
        const glassMat = track(
          this.mkMat(0xf5e2b0, { emissive: 0xf0be62, emissiveIntensity: 0.85, transparent: true, opacity: 0.72, roughness: 0.18 })
        );
        for (const r of [1.55, 1.18, 0.82]) {
          const ring = new THREE.Mesh(this.torusThinGeo, brassMat);
          ring.scale.setScalar(r);
          root.add(ring);
          parts.push(ring);
        }
        // Central hovering hourglass double-cone
        const hg = new THREE.Group();
        const topCone = new THREE.Mesh(this.coneGeo, glassMat);
        topCone.scale.set(0.46, 0.54, 0.46);
        topCone.rotation.x = Math.PI;
        topCone.position.y = 0.27;
        const botCone = new THREE.Mesh(this.coneGeo, glassMat);
        botCone.scale.set(0.46, 0.54, 0.46);
        botCone.position.y = -0.27;
        hg.add(topCone, botCone);
        root.add(hg);
        parts.push(hg);
        break;
      }

      case 'archive_mirror_candelabra': {
        const frameMat = track(this.mkMat(0x3a2415, { roughness: 0.75 }));
        const mirrorMat = track(
          this.mkMat(0xaec4d4, { metalness: 0.88, roughness: 0.12, emissive: 0x2a4558, emissiveIntensity: 0.35 })
        );
        const flameMat = track(
          this.mkMat(0xffdf99, { emissive: 0xffb84d, emissiveIntensity: 1.5, roughness: 0.2 })
        );
        // Three tall antique mirrors arranged in a triangle
        for (let i = 0; i < 3; i++) {
          const ang = (i / 3) * Math.PI * 2;
          const mGroup = new THREE.Group();
          const frame = new THREE.Mesh(this.boxGeo, frameMat);
          frame.scale.set(1.38, 2.75, 0.12);
          const glass = new THREE.Mesh(this.boxGeo, mirrorMat);
          glass.scale.set(1.16, 2.48, 0.14);
          mGroup.add(frame, glass);
          mGroup.position.set(Math.cos(ang) * 2.15, 0.15, Math.sin(ang) * 2.15);
          mGroup.lookAt(spec.x, spec.y + 0.15, spec.z);
          root.add(mGroup);
          parts.push(mGroup);
        }
        // Hovering 5-branch candelabra at the center
        const cand = new THREE.Group();
        const stem = new THREE.Mesh(this.cylGeo, track(this.mkMat(0xb6934c, { metalness: 0.75, roughness: 0.3 })));
        stem.scale.set(0.10, 1.35, 0.10);
        cand.add(stem);
        for (let c = 0; c < 5; c++) {
          const a = (c / 5) * Math.PI * 2;
          const flame = new THREE.Mesh(this.coneGeo, flameMat);
          flame.scale.set(0.10, 0.26, 0.10);
          flame.position.set(Math.cos(a) * 0.38, 0.76, Math.sin(a) * 0.38);
          cand.add(flame);
        }
        cand.userData = { flameMat };
        root.add(cand);
        parts.push(cand);
        break;
      }

      // =====================================================================
      // ATRIUM (4 UNIQUE ARCHITECTURAL / KINETIC / ACOUSTIC ANOMALIES)
      // =====================================================================
      case 'atrium_foucault_pendulum': {
        const cableMat = track(this.mkMat(0x283034, { metalness: 0.75, roughness: 0.35 }));
        const bobMat = track(
          this.mkMat(0xcfa664, { metalness: 0.72, roughness: 0.25, emissive: 0x5c4218, emissiveIntensity: 0.45 })
        );
        const shardMat = track(this.mkMat(0x7e8789, { roughness: 0.88 }));
        const pivot = new THREE.Group();
        pivot.position.y = 5.4;
        const rod = new THREE.Mesh(this.cylGeo, cableMat);
        rod.scale.set(0.06, 5.2, 0.06);
        rod.position.y = -2.6;
        const bobTop = new THREE.Mesh(this.coneGeo, bobMat);
        bobTop.scale.set(0.85, 0.75, 0.85);
        bobTop.position.y = -5.0;
        const bobBot = new THREE.Mesh(this.coneGeo, bobMat);
        bobBot.scale.set(0.85, 1.15, 0.85);
        bobBot.rotation.x = Math.PI;
        bobBot.position.y = -5.92;
        const bobRing = new THREE.Mesh(this.torusMedGeo, bobMat);
        bobRing.scale.setScalar(0.62);
        bobRing.rotation.x = Math.PI * 0.5;
        bobRing.position.y = -5.36;
        pivot.add(rod, bobTop, bobBot, bobRing);
        root.add(pivot);
        parts.push(pivot);

        // 6 levitating concrete architectural fragments orbiting slowly below
        for (let i = 0; i < 6; i++) {
          const sh = new THREE.Mesh(this.boxGeo, shardMat);
          sh.scale.set(0.45 + (i % 3) * 0.18, 0.28 + (i % 2) * 0.14, 0.42);
          root.add(sh);
          parts.push(sh);
        }
        break;
      }

      case 'atrium_light_prism': {
        const glassMat = track(
          this.mkMat(0x78e2e6, {
            emissive: 0x3ebcc8,
            emissiveIntensity: 0.65,
            transparent: true,
            opacity: 0.58,
            roughness: 0.12,
            metalness: 0.18,
            side: THREE.DoubleSide,
          })
        );
        const sparkMat = track(this.mkMat(0xe8fcff, { emissive: 0x9ef0f8, emissiveIntensity: 1.4 }));
        const prismCluster = new THREE.Group();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const pane = new THREE.Mesh(this.boxGeo, glassMat);
          pane.scale.set(0.95, 2.35, 0.06);
          pane.position.set(Math.cos(a) * 1.15, 0, Math.sin(a) * 1.15);
          pane.rotation.y = -a + 0.35;
          pane.rotation.z = 0.22;
          prismCluster.add(pane);
        }
        root.add(prismCluster);
        parts.push(prismCluster);
        for (let i = 0; i < 10; i++) {
          const sp = new THREE.Mesh(this.boxGeo, sparkMat);
          sp.scale.setScalar(0.11);
          root.add(sp);
          parts.push(sp);
        }
        break;
      }

      case 'atrium_acoustic_fork': {
        const steelMat = track(this.mkMat(0x9aa6aa, { metalness: 0.85, roughness: 0.22 }));
        const pulseMat = track(
          this.mkMat(0x88e6f0, { emissive: 0x52d4e6, emissiveIntensity: 1.25, transparent: true, opacity: 0.72 })
        );
        // Twin tall steel prongs of the monumental tuning fork
        const leftProng = new THREE.Mesh(this.boxGeo, steelMat);
        leftProng.scale.set(0.26, 4.4, 0.34);
        leftProng.position.set(-0.92, 0.6, 0);
        const rightProng = new THREE.Mesh(this.boxGeo, steelMat);
        rightProng.scale.set(0.26, 4.4, 0.34);
        rightProng.position.set(0.92, 0.6, 0);
        const bridge = new THREE.Mesh(this.boxGeo, steelMat);
        bridge.scale.set(2.10, 0.32, 0.38);
        bridge.position.set(0, -1.55, 0);
        root.add(leftProng, rightProng, bridge);
        parts.push(leftProng, rightProng);
        // 3 ascending acoustic wave rings
        for (let r = 0; r < 3; r++) {
          const ring = new THREE.Mesh(this.torusThinGeo, pulseMat);
          ring.rotation.x = Math.PI * 0.5;
          root.add(ring);
          parts.push(ring);
        }
        break;
      }

      case 'atrium_crt_obelisk': {
        const bodyMat = track(this.mkMat(0x3a3f42, { roughness: 0.75, metalness: 0.25 }));
        const screenColors = [0x6fd8e0, 0xd9e8c8, 0x8cb8e0, 0xe8d08e];
        const screenMats = screenColors.map((c) =>
          track(this.mkMat(c, { emissive: c, emissiveIntensity: 0.95, roughness: 0.2 }))
        );
        for (let i = 0; i < 7; i++) {
          const g = new THREE.Group();
          const casing = new THREE.Mesh(this.boxGeo, bodyMat);
          casing.scale.set(0.76, 0.62, 0.64);
          const screen = new THREE.Mesh(this.boxGeo, screenMats[i % screenMats.length]);
          screen.scale.set(0.62, 0.46, 0.05);
          screen.position.z = 0.325;
          g.add(casing, screen);
          root.add(g);
          parts.push(g);
        }
        break;
      }

      // =====================================================================
      // SLUICES (4 UNIQUE HYDRAULIC / PRESSURE / ROTATIONAL ANOMALIES)
      // =====================================================================
      case 'sluice_upward_waterfall': {
        const streamMat = track(
          this.mkMat(0x52c2d4, {
            emissive: 0x268ca0,
            emissiveIntensity: 0.62,
            transparent: true,
            opacity: 0.46,
            roughness: 0.15,
          })
        );
        const dropMat = track(
          this.mkMat(0xa8f2ff, { emissive: 0x52d6eb, emissiveIntensity: 1.1, transparent: true, opacity: 0.82 })
        );
        // 6 translucent vertical water pillars
        for (let s = 0; s < 6; s++) {
          const a = (s / 6) * Math.PI * 2;
          const col = new THREE.Mesh(this.cylGeo, streamMat);
          col.scale.set(0.32, 6.4, 0.32);
          col.position.set(Math.cos(a) * 1.15, 0.6, Math.sin(a) * 1.15);
          root.add(col);
        }
        // 18 rising water droplets moving UPWARD against gravity!
        for (let d = 0; d < 18; d++) {
          const drop = new THREE.Mesh(this.boxGeo, dropMat);
          drop.scale.set(0.14, 0.48, 0.14);
          root.add(drop);
          parts.push(drop);
        }
        break;
      }

      case 'sluice_phantom_rotor': {
        const rustSteelMat = track(this.mkMat(0x54453c, { metalness: 0.68, roughness: 0.46 }));
        const hubGlowMat = track(this.mkMat(0xf09242, { emissive: 0xd96820, emissiveIntensity: 0.95 }));
        const rotor = new THREE.Group();
        const outerRim = new THREE.Mesh(this.torusMedGeo, rustSteelMat);
        outerRim.scale.setScalar(2.35);
        const innerHub = new THREE.Mesh(this.cylGeo, hubGlowMat);
        innerHub.scale.set(0.68, 0.48, 0.68);
        innerHub.rotation.x = Math.PI * 0.5;
        rotor.add(outerRim, innerHub);
        for (let b = 0; b < 8; b++) {
          const a = (b / 8) * Math.PI * 2;
          const blade = new THREE.Mesh(this.boxGeo, rustSteelMat);
          blade.scale.set(2.15, 0.44, 0.12);
          blade.position.set(Math.cos(a) * 1.15, Math.sin(a) * 1.15, 0);
          blade.rotation.z = a;
          blade.rotation.x = 0.34;
          rotor.add(blade);
        }
        root.add(rotor);
        parts.push(rotor);
        break;
      }

      case 'sluice_standing_membranes': {
        const ringMat = track(this.mkMat(0x505a5e, { metalness: 0.78, roughness: 0.34 }));
        const redCoreMat = track(this.mkMat(0xe84830, { emissive: 0xd02e18, emissiveIntensity: 1.25 }));
        for (let i = 0; i < 4; i++) {
          const ring = new THREE.Mesh(this.torusMedGeo, ringMat);
          ring.rotation.x = Math.PI * 0.5;
          ring.position.y = (i - 1.5) * 0.82;
          root.add(ring);
          parts.push(ring);
        }
        const core = new THREE.Mesh(this.cylGeo, redCoreMat);
        core.scale.set(0.28, 3.2, 0.28);
        root.add(core);
        parts.push(core);
        break;
      }

      case 'sluice_abyss_beacon': {
        const cageMat = track(this.mkMat(0x4a3c32, { metalness: 0.62, roughness: 0.55 }));
        const lampMat = track(this.mkMat(0xffd27a, { emissive: 0xf4a836, emissiveIntensity: 1.7 }));
        const beamMat = track(
          this.mkMat(0x98e6ec, {
            emissive: 0x62d0dc,
            emissiveIntensity: 0.85,
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
          })
        );
        // Static iron beacon cage posts
        for (let p = 0; p < 4; p++) {
          const a = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
          const post = new THREE.Mesh(this.cylGeo, cageMat);
          post.scale.set(0.10, 2.4, 0.10);
          post.position.set(Math.cos(a) * 0.78, 0, Math.sin(a) * 0.78);
          root.add(post);
        }
        // Rotating dual spotlight beams + glowing beacon lens
        const spinner = new THREE.Group();
        const lens = new THREE.Mesh(this.cylGeo, lampMat);
        lens.scale.set(0.62, 0.85, 0.62);
        spinner.add(lens);
        for (const dir of [-1, 1]) {
          const beam = new THREE.Mesh(this.coneGeo, beamMat);
          beam.scale.set(2.4, 7.6, 2.4);
          beam.rotation.z = dir * Math.PI * 0.5;
          beam.position.x = dir * 4.1;
          spinner.add(beam);
        }
        root.add(spinner);
        parts.push(spinner);
        break;
      }

      // =====================================================================
      // STAIRWELL #37 (4 UNIQUE SOVIET SURREAL ANOMALIES)
      // =====================================================================
      case 'stairwell_inverted_core': {
        const woodMat = track(this.mkMat(0x63452c, { roughness: 0.82 }));
        const emberMat = track(this.mkMat(0xf0a85a, { emissive: 0xd97828, emissiveIntensity: 1.0 }));
        for (let i = 0; i < 8; i++) {
          const piece = new THREE.Mesh(this.boxGeo, i % 3 === 0 ? emberMat : woodMat);
          piece.scale.set(0.26, 0.18, 0.34);
          root.add(piece);
          parts.push(piece);
        }
        break;
      }

      case 'stairwell_phantom_hoist': {
        const ironMat = track(this.mkMat(0x3a4246, { metalness: 0.72, roughness: 0.42 }));
        const weightMat = track(this.mkMat(0x6c7478, { metalness: 0.55, roughness: 0.5 }));
        const indMat = track(this.mkMat(0xf4b84a, { emissive: 0xe89c28, emissiveIntensity: 1.3 }));
        const drum = new THREE.Group();
        const wheel = new THREE.Mesh(this.cylGeo, ironMat);
        wheel.scale.set(2.1, 0.52, 2.1);
        wheel.rotation.z = Math.PI * 0.5;
        const rim = new THREE.Mesh(this.torusMedGeo, indMat);
        rim.scale.setScalar(1.08);
        rim.rotation.y = Math.PI * 0.5;
        drum.add(wheel, rim);
        root.add(drum);
        parts.push(drum);
        // 4 phantom counterweights cycling up & down independently
        for (let w = 0; w < 4; w++) {
          const cw = new THREE.Mesh(this.boxGeo, weightMat);
          cw.scale.set(0.28, 0.75, 0.48);
          cw.position.set(1.45 + (w % 2) * 0.42, 0, (w < 2 ? -0.6 : 0.6));
          root.add(cw);
          parts.push(cw);
        }
        break;
      }

      case 'stairwell_letter_swarm': {
        const envMat = track(this.mkMat(0xeadfc4, { emissive: 0x524528, emissiveIntensity: 0.25, roughness: 0.82 }));
        const bulbMat = track(this.mkMat(0xffe29c, { emissive: 0xffc65c, emissiveIntensity: 1.5 }));
        const bulb = new THREE.Mesh(this.cylGeo, bulbMat);
        bulb.scale.set(0.18, 0.28, 0.18);
        root.add(bulb);
        parts.push(bulb);
        for (let i = 0; i < 20; i++) {
          const letter = new THREE.Mesh(this.boxGeo, envMat);
          letter.scale.set(0.28, 0.015, 0.19);
          root.add(letter);
          parts.push(letter);
        }
        break;
      }

      case 'stairwell_floating_payphone': {
        const bodyMat = track(this.mkMat(0x3a6b6e, { metalness: 0.45, roughness: 0.45 }));
        const handsetMat = track(this.mkMat(0x1b1d1f, { roughness: 0.45 }));
        const sparkMat = track(this.mkMat(0xd6f4ff, { emissive: 0x8ce2ff, emissiveIntensity: 1.6 }));
        // Soviet AMT-69 payphone box
        const box = new THREE.Mesh(this.boxGeo, bodyMat);
        box.scale.set(0.46, 0.78, 0.30);
        const dial = new THREE.Mesh(this.cylGeo, handsetMat);
        dial.scale.set(0.20, 0.05, 0.20);
        dial.rotation.x = Math.PI * 0.5;
        dial.position.set(0, -0.04, 0.16);
        root.add(box, dial);
        // Floating black receiver suspended in midair beside the payphone!
        const handset = new THREE.Group();
        const grip = new THREE.Mesh(this.boxGeo, handsetMat);
        grip.scale.set(0.08, 0.42, 0.08);
        const ear = new THREE.Mesh(this.cylGeo, handsetMat);
        ear.scale.set(0.12, 0.10, 0.12);
        ear.position.set(0, 0.19, 0.05);
        ear.rotation.x = Math.PI * 0.5;
        const mic = new THREE.Mesh(this.cylGeo, handsetMat);
        mic.scale.set(0.12, 0.10, 0.12);
        mic.position.set(0, -0.19, 0.05);
        mic.rotation.x = Math.PI * 0.5;
        handset.add(grip, ear, mic);
        root.add(handset);
        parts.push(handset);
        // 4 electric sparks travelling along overhead wires
        for (let s = 0; s < 4; s++) {
          const sp = new THREE.Mesh(this.boxGeo, sparkMat);
          sp.scale.set(0.14, 0.06, 0.06);
          root.add(sp);
          parts.push(sp);
        }
        break;
      }
    }

    return { spec, root, parts, disposables };
  }

  public update(time: number, playerPos: THREE.Vector3): BiomeAnomalyEffect {
    let gravityScale = 1.0;
    let updraftAccel = 0.0;
    let resonance = 0.0;
    let activeLabelRu = '';
    let activeKind: BiomeAnomalyKind | null = null;
    let closestDist = Infinity;

    for (const entry of this.entries.values()) {
      const { spec, root, parts } = entry;
      const dx = playerPos.x - spec.x;
      const dy = playerPos.y + 1.0 - spec.y;
      const dz = playerPos.z - spec.z;
      const dist = Math.hypot(dx, dy, dz);

      // Cull animations beyond 48m for zero performance overhead
      root.visible = dist < 48.0;
      if (!root.visible) continue;

      const t = time + (spec.seed % 100) * 0.17;

      // Animate each of the 16 unique anomaly archetypes
      switch (spec.kind) {
        case 'archive_book_vortex': {
          for (let i = 0; i < parts.length; i++) {
            const a = t * (0.55 + (i % 3) * 0.12) + (i / parts.length) * Math.PI * 2;
            const rad = 1.15 + (i % 4) * 0.36;
            const h = Math.sin(t * 0.9 + i * 0.7) * 0.85 + ((i % 5) - 2) * 0.28;
            parts[i].position.set(Math.cos(a) * rad, h, Math.sin(a) * rad);
            parts[i].rotation.set(Math.sin(t + i) * 0.4, -a + Math.PI * 0.5, Math.cos(t * 0.8 + i) * 0.35);
          }
          break;
        }
        case 'archive_living_catalog': {
          for (let i = 0; i < parts.length; i++) {
            const p = parts[i];
            const { level, side } = p.userData as { level: number; side: number };
            const pull = 0.55 + (0.5 + 0.5 * Math.sin(t * 1.15 + i * 0.85)) * 0.65;
            const ang = side * Math.PI * 0.5;
            p.position.set(Math.sin(ang) * pull, level * 0.92, Math.cos(ang) * pull);
          }
          break;
        }
        case 'archive_armillary_clock': {
          if (parts[0]) parts[0].rotation.set(t * 0.35, t * 0.22, 0);
          if (parts[1]) parts[1].rotation.set(-t * 0.48, 0, t * 0.31);
          if (parts[2]) parts[2].rotation.set(0, -t * 0.65, t * 0.44);
          if (parts[3]) {
            parts[3].position.y = Math.sin(t * 1.4) * 0.18;
            parts[3].rotation.y = t * 0.9;
          }
          break;
        }
        case 'archive_mirror_candelabra': {
          const cand = parts[3];
          if (cand) {
            cand.position.y = 0.25 + Math.sin(t * 1.3) * 0.24;
            cand.rotation.y = t * 0.45;
            const fm = cand.userData.flameMat as THREE.MeshStandardMaterial | undefined;
            if (fm) {
              const blend = 0.5 + 0.5 * Math.sin(t * 0.85);
              fm.emissive.setRGB(1.0 - blend * 0.45, 0.72 + blend * 0.15, 0.30 + blend * 0.65);
            }
          }
          break;
        }
        case 'atrium_foucault_pendulum': {
          if (parts[0]) {
            parts[0].rotation.z = Math.sin(t * 1.05) * 0.48;
            parts[0].rotation.y = t * 0.08;
          }
          for (let i = 1; i < parts.length; i++) {
            const a = t * 0.4 + i * 1.05;
            parts[i].position.set(Math.cos(a) * 2.1, -0.4 + Math.sin(t * 1.2 + i) * 0.45, Math.sin(a) * 2.1);
            parts[i].rotation.set(t * 0.5 + i, t * 0.35, 0);
          }
          break;
        }
        case 'atrium_light_prism': {
          if (parts[0]) {
            parts[0].rotation.y = t * 0.42;
            parts[0].position.y = Math.sin(t * 0.9) * 0.25;
          }
          for (let i = 1; i < parts.length; i++) {
            const cyc = ((t * 0.55 + i * 0.31) % 1 + 1) % 1;
            const a = i * 2.3 + t * 0.5;
            parts[i].position.set(Math.cos(a) * (0.4 + cyc * 1.1), -1.4 + cyc * 3.8, Math.sin(a) * (0.4 + cyc * 1.1));
          }
          break;
        }
        case 'atrium_acoustic_fork': {
          const vib = Math.sin(t * 28.0) * 0.035;
          if (parts[0]) parts[0].position.x = -0.92 - vib;
          if (parts[1]) parts[1].position.x = 0.92 + vib;
          for (let r = 2; r < parts.length; r++) {
            const cyc = ((t * 0.65 + (r - 2) / 3) % 1 + 1) % 1;
            parts[r].position.y = -1.2 + cyc * 4.2;
            parts[r].scale.setScalar(0.55 + cyc * 1.65);
          }
          break;
        }
        case 'atrium_crt_obelisk': {
          for (let i = 0; i < parts.length; i++) {
            const a = (i / parts.length) * Math.PI * 2 + t * 0.22;
            const r = i === 0 ? 0.0 : 1.18;
            const baseH = (i - 3) * 0.52;
            parts[i].position.set(Math.cos(a) * r, baseH + Math.sin(t * 1.4 + i * 1.1) * 0.22, Math.sin(a) * r);
            parts[i].rotation.y = -a + Math.PI * 0.5;
          }
          break;
        }
        case 'sluice_upward_waterfall': {
          for (let i = 0; i < parts.length; i++) {
            const cyc = ((t * 0.85 + i * 0.17) % 1 + 1) % 1;
            const a = i * 1.7 + cyc * 1.5;
            const rad = 0.45 + (i % 4) * 0.34;
            parts[i].position.set(Math.cos(a) * rad, -2.4 + cyc * 6.0, Math.sin(a) * rad);
          }
          break;
        }
        case 'sluice_phantom_rotor': {
          if (parts[0]) {
            parts[0].rotation.z = -t * 1.35;
            parts[0].position.y = Math.sin(t * 0.85) * 0.18;
          }
          break;
        }
        case 'sluice_standing_membranes': {
          for (let i = 0; i < 4; i++) {
            const pulse = 1.15 + Math.sin(t * 3.1 - i * 0.72) * 0.42;
            parts[i].scale.set(pulse, pulse, 1.0);
          }
          if (parts[4]) {
            const s = 0.85 + 0.25 * Math.sin(t * 3.1);
            parts[4].scale.set(0.28 * s, 3.2, 0.28 * s);
          }
          break;
        }
        case 'sluice_abyss_beacon': {
          if (parts[0]) {
            parts[0].rotation.y = t * 0.72;
          }
          break;
        }
        case 'stairwell_inverted_core': {
          for (let i = 0; i < parts.length; i++) {
            const a = t * 0.52 + (i / parts.length) * Math.PI * 2;
            parts[i].position.set(Math.cos(a) * 1.45, Math.sin(t * 1.15 + i) * 0.75, Math.sin(a) * 1.45);
            parts[i].rotation.set(t * 0.6 + i, a, Math.PI + Math.sin(t + i) * 0.3);
          }
          break;
        }
        case 'stairwell_phantom_hoist': {
          if (parts[0]) {
            parts[0].rotation.x = t * 1.4 + Math.sin(t * 2.1) * 0.4;
          }
          for (let w = 1; w < parts.length; w++) {
            parts[w].position.y = Math.sin(t * 1.25 + w * 1.5) * 1.45;
          }
          break;
        }
        case 'stairwell_letter_swarm': {
          if (parts[0]) {
            parts[0].scale.setScalar(0.85 + 0.25 * Math.sin(t * 9.0));
          }
          for (let i = 1; i < parts.length; i++) {
            const a = t * (0.75 + (i % 3) * 0.14) + i * 0.95;
            const r = 0.75 + (i % 5) * 0.28;
            parts[i].position.set(Math.cos(a) * r, Math.sin(t * 1.6 + i * 0.6) * 0.95, Math.sin(a) * r);
            parts[i].rotation.set(Math.sin(t * 2.1 + i) * 0.6, a, Math.cos(t * 1.8 + i) * 0.5);
          }
          break;
        }
        case 'stairwell_floating_payphone': {
          if (parts[0]) {
            parts[0].position.set(0.56 + Math.sin(t * 1.3) * 0.08, 0.15 + Math.sin(t * 1.9) * 0.14, 0.28);
            parts[0].rotation.set(Math.sin(t * 1.5) * 0.22, -0.35 + Math.cos(t * 1.1) * 0.18, 0.15);
          }
          for (let s = 1; s < parts.length; s++) {
            const cyc = ((t * 1.35 + s * 0.25) % 1 + 1) % 1;
            parts[s].position.set(-1.6 + cyc * 3.2, 0.85 + (s % 2) * 0.22, -0.1);
          }
          break;
        }
      }

      // Compute subtle physical / atmospheric influence inside anomaly radius
      if (dist < spec.radius) {
        const falloff = 1.0 - dist / spec.radius;
        if (dist < closestDist) {
          closestDist = dist;
          activeLabelRu = spec.labelRu;
          activeKind = spec.kind;
        }
        resonance = Math.max(resonance, falloff);

        if (
          spec.kind === 'archive_book_vortex' ||
          spec.kind === 'archive_armillary_clock' ||
          spec.kind === 'atrium_foucault_pendulum' ||
          spec.kind === 'stairwell_inverted_core'
        ) {
          gravityScale = Math.min(gravityScale, 1.0 - falloff * 0.46);
        } else if (spec.kind === 'sluice_upward_waterfall') {
          updraftAccel = Math.max(updraftAccel, falloff * 7.8);
          gravityScale = Math.min(gravityScale, 1.0 - falloff * 0.35);
        } else if (spec.kind === 'atrium_acoustic_fork') {
          updraftAccel = Math.max(updraftAccel, falloff * 6.2);
        }
      }
    }

    return { gravityScale, updraftAccel, resonance, activeLabelRu, activeKind };
  }

  public dispose(): void {
    this.clear();
    this.boxGeo.dispose();
    this.cylGeo.dispose();
    this.coneGeo.dispose();
    this.torusThinGeo.dispose();
    this.torusMedGeo.dispose();
  }
}
