import * as THREE from 'three';
import type { AABB, ArenaId, JumpPad, PickupItem, QualityPreset } from '../types';
import { AssetLoader } from '../engine/assetLoader';

export interface ArenaData {
  id: ArenaId;
  name: string;
  group: THREE.Group;
  colliders: AABB[];
  jumpPads: JumpPad[];
  jumpPadMeshes: THREE.Object3D[];
  pickups: PickupItem[];
  pickupMeshes: Map<string, THREE.Object3D>;
  blueSpawns: THREE.Vector3[];
  redSpawns: THREE.Vector3[];
  ffaSpawns: THREE.Vector3[];
  weatherParticles: THREE.Points | null;
  halfSize: number;
  ambientTick: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export class ArenaBuilder {
  private loader: AssetLoader;
  private renderer: THREE.WebGLRenderer;

  constructor(loader: AssetLoader, renderer: THREE.WebGLRenderer) {
    this.loader = loader;
    this.renderer = renderer;
  }

  public async buildArena(
    id: ArenaId,
    scene: THREE.Scene,
    quality: QualityPreset
  ): Promise<ArenaData> {
    const group = new THREE.Group();
    const colliders: AABB[] = [];
    const jumpPads: JumpPad[] = [];
    const jumpPadMeshes: THREE.Object3D[] = [];
    const pickups: PickupItem[] = [];
    const pickupMeshes = new Map<string, THREE.Object3D>();
    const halfSize = 38;
    const ownedGeos: THREE.BufferGeometry[] = [];
    const ownedMats: THREE.Material[] = [];
    const ownedTex: THREE.Texture[] = [];
    const trackMesh = (m: THREE.Mesh) => {
      ownedGeos.push(m.geometry);
      if (Array.isArray(m.material)) ownedMats.push(...m.material);
      else ownedMats.push(m.material);
      return m;
    };

    const arenaName =
      id === 'city' ? '네온 시티 스퀘어' : id === 'snow' ? '스노우 플라자' : '스푸키 캐슬';

    // 1. Lighting, Fog & HDRI Environment (tuned for rich color contrast & zero washout!)
    const hdrPath =
      id === 'city'
        ? './assets/hdr/day.hdr'
        : id === 'snow'
          ? './assets/hdr/night.hdr'
          : './assets/hdr/night.hdr';

    if (quality !== 'low') {
      try {
        const envTex = await this.loader.loadHDR(hdrPath, this.renderer);
        scene.environment = envTex;
        scene.background =
          id === 'snow' ? new THREE.Color(0x1b365d) : envTex;
        scene.backgroundBlurriness = id === 'spooky' ? 0.12 : 0.05;
      } catch {
        scene.background = new THREE.Color(id === 'spooky' ? 0x0b0a1f : id === 'snow' ? 0x1b365d : 0x5aa9f5);
      }
    } else {
      scene.environment = null;
      scene.background = new THREE.Color(id === 'spooky' ? 0x0b0a1f : id === 'snow' ? 0x1e3a5f : 0x60a5fa);
    }

    scene.fog = new THREE.FogExp2(
      id === 'spooky' ? 0x0c0a22 : id === 'snow' ? 0x26446e : 0x9bd2ff,
      id === 'spooky' ? 0.013 : id === 'snow' ? 0.010 : 0.006
    );

    const hemi = new THREE.HemisphereLight(
      id === 'spooky' ? 0x7c5cff : id === 'snow' ? 0x93c5fd : 0xdbeafe,
      id === 'spooky' ? 0x1e1b4b : id === 'snow' ? 0x334155 : 0x334155,
      id === 'spooky' ? 0.95 : id === 'snow' ? 0.85 : 1.05
    );
    group.add(hemi);

    const sun = new THREE.DirectionalLight(
      id === 'spooky' ? 0xa78bfa : id === 'snow' ? 0xffe4b5 : 0xfff8e7,
      id === 'spooky' ? 1.35 : id === 'snow' ? 1.55 : 1.9
    );
    sun.position.set(28, 42, 20);
    if (quality !== 'low') {
      sun.castShadow = true;
      const sz = quality === 'high' ? 2048 : 1024;
      sun.shadow.mapSize.set(sz, sz);
      sun.shadow.camera.near = 5;
      sun.shadow.camera.far = 110;
      const d = 44;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      sun.shadow.bias = -0.0008;
    }
    group.add(sun);

    // Helper to add solid box + AABB
    const addSolidBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      accentTrimColor?: number
    ) => {
      const mesh = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
      mesh.position.set(x, y + h / 2, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      if (accentTrimColor !== undefined) {
        const trimMat = new THREE.MeshStandardMaterial({
          color: accentTrimColor,
          emissive: accentTrimColor,
          emissiveIntensity: 1.6,
          roughness: 0.2
        });
        const trim = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08), trimMat));
        trim.position.set(x, y + h - 0.08, z);
        group.add(trim);
      }

      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: y,
        maxY: y + h,
        minZ: z - d / 2,
        maxZ: z + d / 2
      });
      return mesh;
    };

    // Helper for walkable ramp (stepped wedge visual + ramp AABB)
    const addRamp = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      dir: '+x' | '-x' | '+z' | '-z',
      mat: THREE.Material
    ) => {
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const frac = (i + 1) / steps;
        const sh = h * frac;
        let sx = x;
        let sz = z;
        let sw = w;
        let sd = d;
        if (dir === '+z') {
          sd = d / steps;
          sz = z - d / 2 + sd * (i + 0.5);
        } else if (dir === '-z') {
          sd = d / steps;
          sz = z + d / 2 - sd * (i + 0.5);
        } else if (dir === '+x') {
          sw = w / steps;
          sx = x - w / 2 + sw * (i + 0.5);
        } else {
          sw = w / steps;
          sx = x + w / 2 - sw * (i + 0.5);
        }
        const m = trackMesh(new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), mat));
        m.position.set(sx, y + sh / 2, sz);
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
      }
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: y,
        maxY: y + h,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        isRamp: true,
        rampDir: dir
      });
    };

    // 2. Ground Plane with Curated PBR Textures
    const groundMat =
      id === 'city'
        ? this.loader.makePBRMaterial('paving', 18, 18, 0xd8e2ee)
        : id === 'snow'
          ? new THREE.MeshStandardMaterial({
              color: 0xdbeafe,
              roughness: 0.82,
              metalness: 0.04,
              normalMap: this.loader.loadTiledTexture('./assets/tex/paving_nor.jpg', 14, 14, false),
              normalScale: new THREE.Vector2(0.32, 0.32)
            })
          : this.loader.makePBRMaterial('asphalt', 16, 16, 0x6d7098);

    const floor = trackMesh(new THREE.Mesh(new THREE.PlaneGeometry(halfSize * 2 + 8, halfSize * 2 + 8), groundMat));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);

    // Center court inlay
    const courtMat =
      id === 'city'
        ? this.loader.makePBRMaterial('asphalt', 8, 8, 0x94a3b8)
        : id === 'snow'
          ? this.loader.makePBRMaterial('wood_deck', 6, 6, 0xcbd5e1)
          : this.loader.makePBRMaterial('concrete', 8, 8, 0x4c1d95);
    const court = trackMesh(new THREE.Mesh(new THREE.PlaneGeometry(24, 24), courtMat));
    court.rotation.x = -Math.PI / 2;
    court.position.y = 0.02;
    court.receiveShadow = true;
    group.add(court);

    // Perimeter glowing arena walls
    const wallMat =
      id === 'city'
        ? this.loader.makePBRMaterial('concrete', 12, 2, 0xcbd5e1)
        : id === 'snow'
          ? this.loader.makePBRMaterial('concrete', 10, 2, 0xdbeafe)
          : this.loader.makePBRMaterial('concrete', 10, 2, 0x312e81);
    const wallAccent = id === 'city' ? 0x00f0ff : id === 'snow' ? 0x38bdf8 : 0xc084fc;
    const wallH = 6.5;
    addSolidBox(0, 0, -halfSize, halfSize * 2, wallH, 1.8, wallMat, wallAccent);
    addSolidBox(0, 0, halfSize, halfSize * 2, wallH, 1.8, wallMat, wallAccent);
    addSolidBox(-halfSize, 0, 0, 1.8, wallH, halfSize * 2, wallMat, wallAccent);
    addSolidBox(halfSize, 0, 0, 1.8, wallH, halfSize * 2, wallMat, wallAccent);

    // 3. Tactical Symmetric Multi-Level Architecture (Awesome FPS Sightlines + Cover!)
    const deckMat = this.loader.makePBRMaterial('concrete', 4, 4, id === 'spooky' ? 0x4338ca : 0xdbeafe);
    const coverMat = this.loader.makePBRMaterial('wood_deck', 2, 2, id === 'snow' ? 0xbae6fd : 0xf1f5f9);
    const neonBlue = 0x38bdf8;
    const neonRed = 0xfb7185;
    const neonGold = 0xfacc15;

    // Central High-Ground Platform (Y=3.2m) with 2 ramps + central cover pillar
    addSolidBox(0, 0, 0, 10, 3.2, 10, deckMat, neonGold);
    addRamp(0, 0, 8.5, 4.2, 3.2, 7.0, '-z', deckMat);
    addRamp(0, 0, -8.5, 4.2, 3.2, 7.0, '+z', deckMat);
    // Low cover walls on central platform
    addSolidBox(-3.6, 3.2, 0, 1.0, 1.35, 4.5, coverMat, neonGold);
    addSolidBox(3.6, 3.2, 0, 1.0, 1.35, 4.5, coverMat, neonGold);

    // Blue & Red Base Sniper Balconies (Z = -26 and Z = +26, height 4.2m)
    addSolidBox(0, 0, -26, 18, 4.2, 7, deckMat, neonBlue);
    addRamp(-12.5, 0, -26, 7.0, 4.2, 4.0, '+x', deckMat);
    addRamp(12.5, 0, -26, 7.0, 4.2, 4.0, '-x', deckMat);
    addSolidBox(-5, 4.2, -23, 3.2, 1.25, 0.7, coverMat, neonBlue);
    addSolidBox(5, 4.2, -23, 3.2, 1.25, 0.7, coverMat, neonBlue);

    addSolidBox(0, 0, 26, 18, 4.2, 7, deckMat, neonRed);
    addRamp(-12.5, 0, 26, 7.0, 4.2, 4.0, '+x', deckMat);
    addRamp(12.5, 0, 26, 7.0, 4.2, 4.0, '-x', deckMat);
    addSolidBox(-5, 4.2, 23, 3.2, 1.25, 0.7, coverMat, neonRed);
    addSolidBox(5, 4.2, 23, 3.2, 1.25, 0.7, coverMat, neonRed);

    // Side Flank Bunkers (X = -22 and X = +22)
    addSolidBox(-22, 0, 0, 6.5, 3.5, 11, deckMat, wallAccent);
    addSolidBox(22, 0, 0, 6.5, 3.5, 11, deckMat, wallAccent);

    // Tactical Waist/Chest Cover Blocks across the arena
    const coverCoords: [number, number, number, number, number][] = [
      [-12, -12, 3.2, 2.2, 2.4],
      [12, -12, 3.2, 2.2, 2.4],
      [-12, 12, 3.2, 2.2, 2.4],
      [12, 12, 3.2, 2.2, 2.4],
      [-26, -15, 3.5, 2.6, 2.2],
      [26, -15, 3.5, 2.6, 2.2],
      [-26, 15, 3.5, 2.6, 2.2],
      [26, 15, 3.5, 2.6, 2.2]
    ];
    for (const [cx, cz, cw, ch, cd] of coverCoords) {
      addSolidBox(cx, 0, cz, cw, ch, cd, coverMat, wallAccent);
    }

    // 4. Jump Pads (Blender custom jump_pad.glb)
    const padSpots: JumpPad[] = [
      { x: -16, y: 0, z: 0, radius: 1.7, powerY: 16.5, boostX: -3.5, boostZ: 0 },
      { x: 16, y: 0, z: 0, radius: 1.7, powerY: 16.5, boostX: 3.5, boostZ: 0 },
      { x: 0, y: 0, z: -16.5, radius: 1.7, powerY: 16.0, boostX: 0, boostZ: -4.0 },
      { x: 0, y: 0, z: 16.5, radius: 1.7, powerY: 16.0, boostX: 0, boostZ: 4.0 }
    ];
    for (const jp of padSpots) {
      jumpPads.push(jp);
      try {
        const { root } = await this.loader.spawnNormalizedGLB('./assets/models/props/jump_pad.glb', 0.55);
        root.position.set(jp.x, jp.y, jp.z);
        group.add(root);
        jumpPadMeshes.push(root);
      } catch {
        const fallback = new THREE.Mesh(
          new THREE.CylinderGeometry(1.3, 1.4, 0.25, 16),
          new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00f0ff, emissiveIntensity: 2.2 })
        );
        fallback.position.set(jp.x, jp.y + 0.12, jp.z);
        group.add(fallback);
        jumpPadMeshes.push(fallback);
      }
    }

    // 5. Pickups (Blender custom pickup_crate.glb — Health, Shield, Speed)
    const pickupDefs: Array<{ id: string; type: 'heal' | 'shield' | 'speed'; x: number; y: number; z: number }> = [
      { id: 'pk_center', type: 'shield', x: 0, y: 3.25, z: 0 },
      { id: 'pk_w', type: 'heal', x: -22, y: 3.55, z: 0 },
      { id: 'pk_e', type: 'heal', x: 22, y: 3.55, z: 0 },
      { id: 'pk_n', type: 'speed', x: 0, y: 4.25, z: -26 },
      { id: 'pk_s', type: 'speed', x: 0, y: 4.25, z: 26 },
      { id: 'pk_nw', type: 'heal', x: -30, y: 0.1, z: -28 },
      { id: 'pk_se', type: 'heal', x: 30, y: 0.1, z: 28 }
    ];
    for (const p of pickupDefs) {
      const item: PickupItem = { ...p, active: true, respawnTimer: 0 };
      pickups.push(item);
      try {
        const { root } = await this.loader.spawnNormalizedGLB('./assets/models/props/pickup_crate.glb', 0.95);
        root.position.set(p.x, p.y + 0.35, p.z);
        // Tint emissive by pickup type
        const color = p.type === 'heal' ? 0x22c55e : p.type === 'shield' ? 0x00f0ff : 0xfacc15;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.55, 0.78, 24),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(p.x, p.y + 0.06, p.z);
        group.add(ring);
        group.add(root);
        pickupMeshes.set(p.id, root);
      } catch {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(0.7, 0.7, 0.7),
          new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.5 })
        );
        box.position.set(p.x, p.y + 0.6, p.z);
        group.add(box);
        pickupMeshes.set(p.id, box);
      }
    }

    // 6. Epic Blender 5.2 Neon Esports Archways flanking the center court!
    try {
      const { root: archN } = await this.loader.spawnNormalizedGLB('./assets/models/props/neon_arch.glb', 6.4, 0);
      archN.position.set(0, 0, -14);
      group.add(archN);
      const { root: archS } = await this.loader.spawnNormalizedGLB('./assets/models/props/neon_arch.glb', 6.4, Math.PI);
      archS.position.set(0, 0, 14);
      group.add(archS);
    } catch {
      // ignore
    }

    // 7. Curated Theme Props & Scenic Skyline from User's Asset Folders!
    await this.placeThemeScenery(id, group, colliders, halfSize);

    // 7. Ambient Weather / Atmosphere Particles
    const weatherParticles = this.createWeatherParticles(id, quality === 'low' ? 180 : 600);
    if (weatherParticles) {
      group.add(weatherParticles);
      ownedGeos.push(weatherParticles.geometry);
      const pm = weatherParticles.material as THREE.PointsMaterial;
      ownedMats.push(pm);
      if (pm.map) ownedTex.push(pm.map);
    }

    const blueSpawns = [
      new THREE.Vector3(-18, 0.1, -31),
      new THREE.Vector3(-6, 0.1, -33),
      new THREE.Vector3(6, 0.1, -33),
      new THREE.Vector3(18, 0.1, -31),
      new THREE.Vector3(0, 4.3, -27)
    ];
    const redSpawns = [
      new THREE.Vector3(-18, 0.1, 31),
      new THREE.Vector3(-6, 0.1, 33),
      new THREE.Vector3(6, 0.1, 33),
      new THREE.Vector3(18, 0.1, 31),
      new THREE.Vector3(0, 4.3, 27)
    ];
    const ffaSpawns = [
      ...blueSpawns,
      ...redSpawns,
      new THREE.Vector3(-31, 0.1, 0),
      new THREE.Vector3(31, 0.1, 0),
      new THREE.Vector3(-28, 0.1, -24),
      new THREE.Vector3(28, 0.1, 24)
    ];

    const ambientTick = (dt: number, elapsed: number) => {
      // Spin jump pad rings & hover pickups
      for (const m of jumpPadMeshes) {
        m.rotation.y += dt * 1.1;
      }
      for (const pk of pickups) {
        const mesh = pickupMeshes.get(pk.id);
        if (!mesh) continue;
        mesh.visible = pk.active;
        if (pk.active) {
          mesh.rotation.y += dt * 1.8;
          mesh.position.y = pk.y + 0.42 + Math.sin(elapsed * 3.0 + pk.x) * 0.14;
        }
      }
      if (weatherParticles) {
        const pos = weatherParticles.geometry.getAttribute('position') as THREE.BufferAttribute;
        const speedY = id === 'snow' ? -3.4 : id === 'spooky' ? 0.65 : 0.35;
        for (let i = 0; i < pos.count; i++) {
          let y = pos.getY(i) + speedY * dt;
          let x = pos.getX(i) + Math.sin(elapsed + i) * 0.35 * dt;
          if (y < 0.2) y = 24;
          if (y > 24) y = 0.5;
          pos.setXY(i, x, y);
        }
        pos.needsUpdate = true;
      }
    };

    const dispose = () => {
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      for (const g of new Set(ownedGeos)) g.dispose();
      for (const m of new Set(ownedMats)) m.dispose();
      for (const t of new Set(ownedTex)) t.dispose();
    };

    scene.add(group);
    return {
      id,
      name: arenaName,
      group,
      colliders,
      jumpPads,
      jumpPadMeshes,
      pickups,
      pickupMeshes,
      blueSpawns,
      redSpawns,
      ffaSpawns,
      weatherParticles,
      halfSize,
      ambientTick,
      dispose
    };
  }

  private async placeThemeScenery(
    id: ArenaId,
    group: THREE.Group,
    colliders: AABB[],
    halfSize: number
  ) {
    const placeGLB = async (
      url: string,
      x: number,
      y: number,
      z: number,
      height: number,
      rotY = 0,
      addColliderSize?: [number, number, number]
    ) => {
      try {
        const { root } = await this.loader.spawnNormalizedGLB(url, height, rotY);
        root.position.set(x, y, z);
        group.add(root);
        if (addColliderSize) {
          const [w, h, d] = addColliderSize;
          colliders.push({
            minX: x - w / 2,
            maxX: x + w / 2,
            minY: y,
            maxY: y + h,
            minZ: z - d / 2,
            maxZ: z + d / 2
          });
        }
      } catch {
        // Non-fatal fallback
      }
    };

    const jobs: Promise<void>[] = [];

    if (id === 'city') {
      // Iconic surrounding city buildings from datarium-deployed
      const ringDist = halfSize + 10;
      const blds = [
        './assets/models/city/bld_apartment.glb',
        './assets/models/city/bld_office.glb',
        './assets/models/city/bld_govt.glb',
        './assets/models/city/bld_lowrise.glb'
      ];
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2;
        const bx = Math.cos(ang) * ringDist;
        const bz = Math.sin(ang) * ringDist;
        jobs.push(placeGLB(blds[i % blds.length], bx, 0, bz, 18 + (i % 3) * 5, -ang));
      }
      // Interior tactical city props (BRT buses, trees, street lamps, crates)
      jobs.push(placeGLB('./assets/models/city/prop_brtbus.glb', -15, 0, -21, 3.6, 0.25, [3.2, 3.2, 7.5]));
      jobs.push(placeGLB('./assets/models/city/prop_brtbus.glb', 15, 0, 21, 3.6, Math.PI + 0.25, [3.2, 3.2, 7.5]));
      jobs.push(placeGLB('./assets/models/city/prop_brtstation.glb', 18, 0, -21, 3.8, -0.2));
      jobs.push(placeGLB('./assets/models/city/prop_brtstation.glb', -18, 0, 21, 3.8, Math.PI - 0.2));
      jobs.push(placeGLB('./assets/models/city/prop_tree_round.glb', -32, 0, -10, 5.2));
      jobs.push(placeGLB('./assets/models/city/prop_tree_round.glb', 32, 0, 10, 5.2));
      jobs.push(placeGLB('./assets/models/city/prop_tree_wide.glb', -32, 0, 10, 5.0));
      jobs.push(placeGLB('./assets/models/city/prop_tree_wide.glb', 32, 0, -10, 5.0));
      jobs.push(placeGLB('./assets/models/city/prop_lamp.glb', -8, 0, -14, 4.8));
      jobs.push(placeGLB('./assets/models/city/prop_lamp.glb', 8, 0, 14, 4.8));
    } else if (id === 'snow') {
      // Santa Village magical twilight winter wonderland arena with warm golden lanterns!
      for (const [lx, lz] of [[-16, -16], [16, -16], [-16, 16], [16, 16]]) {
        const pt = new THREE.PointLight(0xffb74d, 16, 28);
        pt.position.set(lx, 7, lz);
        group.add(pt);
      }
      jobs.push(placeGLB('./assets/models/snow/station.glb', 0, 0, -halfSize - 9, 13, 0));
      jobs.push(placeGLB('./assets/models/snow/station.glb', 0, 0, halfSize + 9, 13, Math.PI));
      jobs.push(placeGLB('./assets/models/snow/prop_gingerbread_house.glb', -halfSize - 8, 0, -16, 10, Math.PI / 2));
      jobs.push(placeGLB('./assets/models/snow/prop_gingerbread_house.glb', halfSize + 8, 0, 16, 10, -Math.PI / 2));
      jobs.push(placeGLB('./assets/models/snow/prop_gift_sled.glb', -15, 0, -18, 2.8, 0.5, [2.8, 2.4, 4.2]));
      jobs.push(placeGLB('./assets/models/snow/prop_gift_sled.glb', 15, 0, 18, 2.8, Math.PI + 0.5, [2.8, 2.4, 4.2]));
      jobs.push(placeGLB('./assets/models/snow/prop_cocoa_cart.glb', 18, 0, -18, 3.0, -0.4, [2.8, 2.6, 2.8]));
      jobs.push(placeGLB('./assets/models/snow/prop_cocoa_cart.glb', -18, 0, 18, 3.0, Math.PI - 0.4, [2.8, 2.6, 2.8]));
      jobs.push(placeGLB('./assets/models/snow/npc_snowman.glb', -31, 0, -28, 3.4, 0.6));
      jobs.push(placeGLB('./assets/models/snow/npc_snowman.glb', 31, 0, 28, 3.4, -2.5));
      jobs.push(placeGLB('./assets/models/snow/npc_snowman.glb', -31, 0, 28, 3.4, 2.2));
      jobs.push(placeGLB('./assets/models/snow/npc_snowman.glb', 31, 0, -28, 3.4, -0.8));
    } else {
      // Spooky Neon Castle Arena!
      const towerMat = new THREE.MeshStandardMaterial({ color: 0x1e1b4b, roughness: 0.6, metalness: 0.25 });
      const glowOrange = new THREE.MeshStandardMaterial({
        color: 0xff7b00,
        emissive: 0xff6a00,
        emissiveIntensity: 3.2
      });
      const corners: [number, number][] = [
        [-halfSize + 2, -halfSize + 2],
        [halfSize - 2, -halfSize + 2],
        [-halfSize + 2, halfSize - 2],
        [halfSize - 2, halfSize - 2]
      ];
      for (const [tx, tz] of corners) {
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.8, 17, 8), towerMat);
        tower.position.set(tx, 8.5, tz);
        tower.castShadow = true;
        group.add(tower);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 6.5, 8), towerMat);
        roof.position.set(tx, 20.2, tz);
        group.add(roof);
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.9, 14, 14), glowOrange);
        orb.position.set(tx, 14.5, tz);
        group.add(orb);
        const pt = new THREE.PointLight(0xff7b00, 18, 26);
        pt.position.set(tx * 0.85, 9, tz * 0.85);
        group.add(pt);
      }
      // Giant floating neon pumpkin-candy statues & spooky pillars
      jobs.push(placeGLB('./assets/models/spooky/pickup_candy.glb', -15, 0.2, -19, 2.6, 0.3));
      jobs.push(placeGLB('./assets/models/spooky/pickup_candy.glb', 15, 0.2, 19, 2.6, -0.3));
      jobs.push(placeGLB('./assets/models/city/prop_lamp.glb', -14, 0, 16, 5.2));
      jobs.push(placeGLB('./assets/models/city/prop_lamp.glb', 14, 0, -16, 5.2));
    }

    await Promise.all(jobs);
  }

  private createWeatherParticles(id: ArenaId, count: number): THREE.Points {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 80;
      pos[i * 3 + 1] = Math.random() * 24;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 80;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));

    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.65)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const circleTex = new THREE.CanvasTexture(c);

    const mat = new THREE.PointsMaterial({
      color: id === 'snow' ? 0xffffff : id === 'spooky' ? 0xd946ef : 0x38bdf8,
      map: circleTex,
      size: id === 'snow' ? 0.42 : 0.28,
      transparent: true,
      opacity: id === 'snow' ? 0.9 : 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    return new THREE.Points(geo, mat);
  }
}
