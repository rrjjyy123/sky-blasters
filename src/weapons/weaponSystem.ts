import * as THREE from 'three';
import { WEAPONS, type AABB, type WeaponDef } from '../types';
import { AssetLoader } from '../engine/assetLoader';
import { raycastColliders } from '../engine/physics';

interface TracerBeam {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

export interface BouncyOrb {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  bouncesLeft: number;
  life: number;
  ownerId: string;
  splashRadius: number;
  damage: number;
}

export class WeaponSystem {
  private loader: AssetLoader;
  private worldScene: THREE.Scene;
  public viewScene = new THREE.Scene();
  public viewCamera = new THREE.PerspectiveCamera(60, 1, 0.02, 10);

  private weaponPivot = new THREE.Group();
  private weaponMeshes: THREE.Object3D[] = [];
  private muzzleLight = new THREE.PointLight(0x00f0ff, 0, 5);
  private muzzleFlashMesh: THREE.Mesh;

  public currentIndex = 0;
  public ammo: number[] = WEAPONS.map((w) => w.magSize);
  public reloading = false;
  public reloadProgress = 0;
  private reloadTimer = 0;
  private fireCooldown = 0;
  private recoilZ = 0;
  private recoilPitch = 0;
  private swapAnim = 0;
  private bobPhase = 0;
  public adsBlend = 0;

  private tracers: TracerBeam[] = [];
  private sparks: SparkParticle[] = [];
  private shockwaves: ShockwaveRing[] = [];
  public orbs: BouncyOrb[] = [];

  private sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
  private orbGeo = new THREE.SphereGeometry(0.22, 14, 14);
  private ringGeo = new THREE.RingGeometry(0.3, 0.55, 24);

  constructor(loader: AssetLoader, worldScene: THREE.Scene) {
    this.loader = loader;
    this.worldScene = worldScene;

    // Dedicated viewmodel lighting so Blender weapons look crisp & never clip walls!
    const vHemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 1.5);
    const vDir = new THREE.DirectionalLight(0xffffff, 2.2);
    vDir.position.set(1.5, 2.5, 2.0);
    const vRim = new THREE.DirectionalLight(0x38bdf8, 1.2);
    vRim.position.set(-2, 1, -2);
    this.viewScene.add(vHemi, vDir, vRim);

    this.weaponPivot.position.set(0.28, -0.25, -0.48);
    this.viewScene.add(this.weaponPivot);

    // Muzzle flash star
    this.muzzleFlashMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.09, 0),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0 })
    );
    this.muzzleFlashMesh.position.set(0, 0.03, -0.58);
    this.weaponPivot.add(this.muzzleFlashMesh);
    this.muzzleLight.position.set(0, 0.05, -0.55);
    this.weaponPivot.add(this.muzzleLight);
  }

  public async init() {
    for (let i = 0; i < WEAPONS.length; i++) {
      const def = WEAPONS[i];
      let obj: THREE.Object3D;
      try {
        const loaded = await this.loader.loadGLB(def.model);
        obj = loaded.scene.clone(true);
        // Scale to crisp FPS viewmodel proportions
        const scale = def.key === 'sniper' ? 0.92 : def.key === 'launcher' ? 0.95 : 1.0;
        obj.scale.setScalar(scale);
      } catch {
        obj = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 0.15, 0.55),
          new THREE.MeshStandardMaterial({ color: def.color, metalness: 0.4, roughness: 0.3 })
        );
      }
      obj.visible = i === 0;
      this.weaponPivot.add(obj);
      this.weaponMeshes.push(obj);
    }
  }

  public onResize(aspect: number) {
    this.viewCamera.aspect = aspect;
    this.viewCamera.updateProjectionMatrix();
  }

  public get currentWeapon(): WeaponDef {
    return WEAPONS[this.currentIndex];
  }

  public get currentAmmo(): number {
    return this.ammo[this.currentIndex];
  }

  public resetAllAmmo() {
    this.ammo = WEAPONS.map((w) => w.magSize);
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadProgress = 0;
  }

  public clearEffects() {
    for (const tr of this.tracers) {
      this.worldScene.remove(tr.mesh);
      tr.mesh.geometry.dispose();
      (tr.mesh.material as THREE.Material).dispose();
    }
    this.tracers = [];
    for (const sp of this.sparks) {
      this.worldScene.remove(sp.mesh);
      (sp.mesh.material as THREE.Material).dispose();
    }
    this.sparks = [];
    for (const orb of this.orbs) {
      this.worldScene.remove(orb.mesh);
      (orb.mesh.material as THREE.Material).dispose();
    }
    this.orbs = [];
    for (const sw of this.shockwaves) {
      this.worldScene.remove(sw.mesh);
      (sw.mesh.material as THREE.Material).dispose();
    }
    this.shockwaves = [];
  }

  public switchWeapon(index: number) {
    if (index < 0 || index >= WEAPONS.length || index === this.currentIndex) return;
    this.currentIndex = index;
    this.reloading = false;
    this.reloadTimer = 0;
    this.reloadProgress = 0;
    this.swapAnim = 1.0;
    this.weaponMeshes.forEach((m, i) => {
      m.visible = i === index;
    });
  }

  public startReload(): boolean {
    const def = this.currentWeapon;
    if (this.reloading || this.ammo[this.currentIndex] >= def.magSize) return false;
    this.reloading = true;
    this.reloadTimer = def.reloadTime;
    this.reloadProgress = 0;
    return true;
  }

  public canFire(): boolean {
    return !this.reloading && this.fireCooldown <= 0 && this.ammo[this.currentIndex] > 0;
  }

  public consumeShot(overdrive = false): boolean {
    if (!this.canFire()) return false;
    const def = this.currentWeapon;
    if (!overdrive) {
      this.ammo[this.currentIndex]--;
    }
    this.fireCooldown = (1 / def.fireRate) * (overdrive ? 0.55 : 1.0);
    this.recoilZ = Math.min(0.18, this.recoilZ + def.recoilKick);
    this.recoilPitch = Math.min(0.24, this.recoilPitch + def.recoilKick * 1.4);

    // Muzzle flash burst
    const flashColor = overdrive ? 0xfacc15 : def.color;
    (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).color.setHex(flashColor);
    (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).opacity = 0.95;
    this.muzzleFlashMesh.scale.setScalar(0.8 + Math.random() * 0.6);
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    this.muzzleLight.color.setHex(flashColor);
    this.muzzleLight.intensity = 6.5;

    if (!overdrive && this.ammo[this.currentIndex] === 0) {
      this.startReload();
    }
    return true;
  }

  public spawnShockwave(point: THREE.Vector3, colorHex: number, maxScale = 4.5) {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.copy(point);
    mesh.rotation.x = -Math.PI / 2;
    this.worldScene.add(mesh);
    this.shockwaves.push({ mesh, life: 0.35, maxLife: 0.35, maxScale });
  }

  public getMuzzleWorldPosition(mainCamera: THREE.Camera): THREE.Vector3 {
    const localOffset = new THREE.Vector3(0.24 * (1 - this.adsBlend * 0.85), -0.17 * (1 - this.adsBlend * 0.6), -0.85);
    return localOffset.applyMatrix4(mainCamera.matrixWorld);
  }

  public spawnTracer(from: THREE.Vector3, to: THREE.Vector3, colorHex: number, thickness = 0.032) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 0.05) return;
    const geo = new THREE.CylinderGeometry(thickness, thickness, len, 6);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.lookAt(to);
    this.worldScene.add(mesh);
    this.tracers.push({ mesh, life: 0.11, maxLife: 0.11 });
  }

  public spawnSparks(point: THREE.Vector3, colorHex: number, count = 10, scale = 1.0) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(point);
      mesh.scale.setScalar((0.6 + Math.random() * 0.9) * scale);
      this.worldScene.add(mesh);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 10 * scale,
        (Math.random() * 6 + 1.5) * scale,
        (Math.random() - 0.5) * 10 * scale
      );
      this.sparks.push({ mesh, vel, life: 0.36 + Math.random() * 0.22, maxLife: 0.58 });
    }
  }

  public spawnBouncyOrb(origin: THREE.Vector3, dir: THREE.Vector3, ownerId: string, def: WeaponDef) {
    const mat = new THREE.MeshStandardMaterial({
      color: def.color,
      emissive: def.color,
      emissiveIntensity: 3.5,
      roughness: 0.1
    });
    const mesh = new THREE.Mesh(this.orbGeo, mat);
    mesh.position.copy(origin);
    this.worldScene.add(mesh);
    this.orbs.push({
      mesh,
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(def.projectileSpeed || 32),
      bouncesLeft: 2,
      life: 2.6,
      ownerId,
      splashRadius: def.splashRadius || 5.5,
      damage: def.damage
    });
  }

  public update(
    dt: number,
    isMoving: boolean,
    isGrounded: boolean,
    isAds: boolean,
    colliders: AABB[],
    onOrbExplode: (orb: BouncyOrb) => void,
    checkOrbDirectHit?: (pos: THREE.Vector3) => boolean
  ) {
    if (this.fireCooldown > 0) this.fireCooldown -= dt;

    if (this.reloading) {
      const def = this.currentWeapon;
      this.reloadTimer -= dt;
      this.reloadProgress = Math.min(1, 1 - this.reloadTimer / def.reloadTime);
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        this.ammo[this.currentIndex] = def.magSize;
        this.reloadProgress = 0;
      }
    }

    // Smooth ADS blend
    const targetAds = isAds && !this.reloading ? 1 : 0;
    this.adsBlend += (targetAds - this.adsBlend) * Math.min(1, dt * 14);

    // Hide sniper 3D model when fully zoomed into sniper scope overlay
    if (this.weaponMeshes[2]) {
      this.weaponMeshes[2].visible = this.currentIndex === 2 && this.adsBlend < 0.72;
    }

    // Recoil & swap decay
    this.recoilZ = Math.max(0, this.recoilZ - dt * 0.85);
    this.recoilPitch = Math.max(0, this.recoilPitch - dt * 1.4);
    this.swapAnim = Math.max(0, this.swapAnim - dt * 4.2);

    // Muzzle flash fade
    const flashMat = this.muzzleFlashMesh.material as THREE.MeshBasicMaterial;
    if (flashMat.opacity > 0) flashMat.opacity = Math.max(0, flashMat.opacity - dt * 18);
    if (this.muzzleLight.intensity > 0) this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 75);

    // Walk bob
    if (isMoving && isGrounded) {
      this.bobPhase += dt * 10.5;
    } else {
      this.bobPhase += dt * 1.8;
    }
    const bobScale = (isMoving && isGrounded ? 0.015 : 0.003) * (1 - this.adsBlend * 0.8);
    const bobX = Math.cos(this.bobPhase) * bobScale;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * bobScale;

    // Viewmodel position & rotation (angled cleanly clear of bottom-right HUD slots)
    const hipX = 0.21;
    const hipY = -0.21;
    const hipZ = -0.46;
    const adsX = 0.0;
    const adsY = -0.155;
    const adsZ = -0.36;

    const reloadDip = this.reloading ? Math.sin(this.reloadProgress * Math.PI) * 0.16 : 0;
    const swapDip = this.swapAnim * 0.35;

    this.weaponPivot.position.set(
      THREE.MathUtils.lerp(hipX, adsX, this.adsBlend) + bobX,
      THREE.MathUtils.lerp(hipY, adsY, this.adsBlend) - bobY - reloadDip - swapDip,
      THREE.MathUtils.lerp(hipZ, adsZ, this.adsBlend) + this.recoilZ
    );

    this.weaponPivot.rotation.set(
      this.recoilPitch - (this.reloading ? Math.sin(this.reloadProgress * Math.PI) * 0.45 : 0),
      0,
      this.reloading ? Math.sin(this.reloadProgress * Math.PI) * 0.42 : 0
    );

    // Update Tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.worldScene.remove(tr.mesh);
        tr.mesh.geometry.dispose();
        (tr.mesh.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      } else {
        (tr.mesh.material as THREE.MeshBasicMaterial).opacity = tr.life / tr.maxLife;
      }
    }

    // Update Sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.worldScene.remove(sp.mesh);
        (sp.mesh.material as THREE.Material).dispose();
        this.sparks.splice(i, 1);
      } else {
        sp.vel.y -= 18 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.rotation.x += dt * 8;
        sp.mesh.rotation.y += dt * 6;
        (sp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, sp.life / sp.maxLife);
      }
    }

    // Update Bouncy Energy Orbs
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const orb = this.orbs[i];
      orb.life -= dt;
      orb.vel.y -= 15.5 * dt;
      const step = orb.vel.clone().multiplyScalar(dt);
      const stepLen = step.length();
      const dir = stepLen > 0.0001 ? step.clone().divideScalar(stepLen) : new THREE.Vector3(0, -1, 0);

      const hit = raycastColliders(orb.pos, dir, stepLen + 0.22, colliders);
      if (hit) {
        orb.pos.copy(hit.point).addScaledVector(hit.normal, 0.26);
        if (orb.bouncesLeft > 0) {
          orb.bouncesLeft--;
          orb.vel.reflect(hit.normal).multiplyScalar(0.76);
          this.spawnSparks(orb.pos, 0x76ff2a, 6, 0.8);
        } else {
          orb.life = 0;
        }
      } else {
        orb.pos.add(step);
      }
      if (orb.life > 0 && checkOrbDirectHit && checkOrbDirectHit(orb.pos)) {
        orb.life = 0;
      }
      orb.mesh.position.copy(orb.pos);

      if (orb.life <= 0) {
        onOrbExplode(orb);
        this.spawnSparks(orb.pos, 0x76ff2a, 24, 1.8);
        this.spawnShockwave(orb.pos, 0x76ff2a, 7.2);
        this.worldScene.remove(orb.mesh);
        (orb.mesh.material as THREE.Material).dispose();
        this.orbs.splice(i, 1);
      }
    }

    // Update Expanding Shockwave Rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.worldScene.remove(sw.mesh);
        (sw.mesh.material as THREE.Material).dispose();
        this.shockwaves.splice(i, 1);
      } else {
        const p = 1 - sw.life / sw.maxLife;
        sw.mesh.scale.setScalar(0.5 + p * sw.maxScale);
        (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.85;
      }
    }
  }
}
