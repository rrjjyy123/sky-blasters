import * as THREE from 'three';
import {
  SKINS,
  WEAPONS,
  type AABB,
  type GameMode,
  type PlayerNetState,
  type TeamId
} from '../types';
import { AssetLoader } from '../engine/assetLoader';
import { moveWithColliders, raycastColliders } from '../engine/physics';
import { CharacterAnimator } from './characterAnimator';

export interface CombatTarget {
  id: string;
  name: string;
  isBot: boolean;
  isWaveMob: boolean;
  isBoss?: boolean;
  team: TeamId;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotY: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  kills: number;
  deaths: number;
  score: number;
  radius: number;
  height: number;
  root: THREE.Group;
  hpBarFill: THREE.Mesh;
  disposeVisuals: () => void;
  animator: CharacterAnimator | null;
  hitFlash: number;
  shootRecoil: number;
  grounded: boolean;
  lastPos: THREE.Vector3;
  // AI fields
  aiWaypoint: THREE.Vector3;
  aiStrafeDir: number;
  aiStrafeTimer: number;
  aiFireCooldown: number;
  aiSpeed: number;
  // Remote interpolation fields
  targetPos?: THREE.Vector3;
  targetRotY?: number;
  skinId?: string;
}

const BOT_NAMES = [
  'AI-번개', 'AI-노바', 'AI-스톰', 'AI-윈터', 'AI-타이거', 'AI-스타', 'AI-울프', 'AI-로켓'
];

const WAVE_MOB_MODELS = [
  { name: '사이버 드론', model: './assets/models/city/prop_drone.glb', height: 1.5, hp: 55, speed: 6.2 },
  { name: '배달 봇', model: './assets/models/city/prop_deliverybot.glb', height: 1.75, hp: 75, speed: 5.5 },
  { name: '꼬마 마녀', model: './assets/models/spooky/enemy_witch.glb', height: 1.8, hp: 80, speed: 6.0 },
  { name: '도깨비 파이터', model: './assets/models/spooky/enemy_dokkaebi.glb', height: 2.0, hp: 100, speed: 5.6 },
  { name: '뱀파이어', model: './assets/models/spooky/enemy_vampire.glb', height: 2.05, hp: 115, speed: 6.3 },
  { name: '프랑켄 거인', model: './assets/models/spooky/enemy_frankenstein.glb', height: 2.45, hp: 160, speed: 4.5 }
];

export class ActorManager {
  private loader: AssetLoader;
  private scene: THREE.Scene;
  public targets = new Map<string, CombatTarget>();
  private spawningIds = new Set<string>();
  private latestRemoteIds = new Set<string>();
  private sessionGen = 0;

  constructor(loader: AssetLoader, scene: THREE.Scene) {
    this.loader = loader;
    this.scene = scene;
  }

  public clearAll() {
    this.sessionGen++;
    this.spawningIds.clear();
    this.latestRemoteIds.clear();
    for (const t of this.targets.values()) {
      this.disposeActor(t);
    }
    this.targets.clear();
  }

  private disposeActor(t: CombatTarget) {
    this.scene.remove(t.root);
    t.disposeVisuals();
  }

  private createNameplate(name: string, team: TeamId, isBoss = false): { group: THREE.Group; hpFill: THREE.Mesh; dispose: () => void } {
    const group = new THREE.Group();

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = 'rgba(8, 13, 30, 0.72)';
    ctx.roundRect(8, 8, 240, 46, 14);
    ctx.fill();
    ctx.strokeStyle = isBoss ? '#facc15' : team === 'blue' ? '#38bdf8' : '#fb7185';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = isBoss ? '#fde047' : '#ffffff';
    ctx.font = 'bold 24px "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 12), 128, 32);

    const tex = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(1.35, 0.34, 1);
    sprite.position.y = 0.26;
    group.add(sprite);

    const bgGeo = new THREE.PlaneGeometry(0.95, 0.11);
    const bgMat = new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide });
    const bg = new THREE.Mesh(bgGeo, bgMat);
    group.add(bg);

    const hpGeo = new THREE.PlaneGeometry(0.90, 0.07);
    const hpMat = new THREE.MeshBasicMaterial({
      color: team === 'blue' ? 0x38bdf8 : isBoss ? 0xfacc15 : 0xf43f5e,
      side: THREE.DoubleSide
    });
    const hpFill = new THREE.Mesh(hpGeo, hpMat);
    hpFill.position.z = 0.01;
    group.add(hpFill);

    return {
      group,
      hpFill,
      dispose: () => {
        tex.dispose();
        spriteMat.dispose();
        bgGeo.dispose();
        bgMat.dispose();
        hpGeo.dispose();
        hpMat.dispose();
      }
    };
  }

  private async buildActorVisual(
    modelUrl: string,
    height: number,
    name: string,
    team: TeamId,
    isBoss = false,
    attachBlaster = false
  ): Promise<{ root: THREE.Group; hpFill: THREE.Mesh; disposeVisuals: () => void; animator: CharacterAnimator | null }> {
    const root = new THREE.Group();
    let fallbackGeo: THREE.BufferGeometry | null = null;
    let fallbackMat: THREE.Material | null = null;
    let animator: CharacterAnimator | null = null;
    try {
      const { root: model, animations } = await this.loader.spawnNormalizedGLB(modelUrl, height, 0);
      root.add(model);
      const isHoverUnit = modelUrl.includes('prop_drone');
      animator = new CharacterAnimator(model, animations, isHoverUnit);
      if (attachBlaster && animator.heroRig) {
        try {
          const wLoaded = await this.loader.loadGLB(WEAPONS[0].model);
          animator.attachHandWeapon(wLoaded.scene.clone(true));
        } catch {
          // ignore weapon clone failure
        }
      }
    } catch {
      fallbackGeo = new THREE.CapsuleGeometry(0.42, height - 0.85, 6, 12);
      fallbackMat = new THREE.MeshStandardMaterial({
        color: team === 'blue' ? 0x38bdf8 : 0xf43f5e,
        roughness: 0.35
      });
      const body = new THREE.Mesh(fallbackGeo, fallbackMat);
      body.position.y = height / 2;
      body.castShadow = true;
      root.add(body);
    }

    // Glowing ground aura ring so targets pop cleanly against every map!
    const ringColor = isBoss ? 0xfacc15 : team === 'blue' ? 0x38bdf8 : 0xf43f5e;
    const ringGeo = new THREE.RingGeometry(0.55, 0.72, 24);
    const ringMat = new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    root.add(ring);

    const plate = this.createNameplate(name, team, isBoss);
    plate.group.position.y = height + 0.32;
    plate.group.name = 'nameplate';
    root.add(plate.group);

    this.scene.add(root);
    return {
      root,
      hpFill: plate.hpFill,
      animator,
      disposeVisuals: () => {
        plate.dispose();
        ringGeo.dispose();
        ringMat.dispose();
        fallbackGeo?.dispose();
        fallbackMat?.dispose();
      }
    };
  }

  public async spawnBots(
    count: number,
    mode: GameMode,
    blueSpawns: THREE.Vector3[],
    redSpawns: THREE.Vector3[],
    ffaSpawns: THREE.Vector3[]
  ) {
    if (mode === 'wave') return;
    for (let i = 0; i < count; i++) {
      const id = `bot_${i}`;
      const team: TeamId = mode === 'tdm' ? (i % 2 === 0 ? 'red' : 'blue') : 'none';
      const skin = SKINS[(i + 1) % SKINS.length];
      const spawnPool = team === 'blue' ? blueSpawns : team === 'red' ? redSpawns : ffaSpawns;
      const sp = spawnPool[i % spawnPool.length].clone();
      const name = BOT_NAMES[i % BOT_NAMES.length];

      const { root, hpFill, disposeVisuals, animator } = await this.buildActorVisual(
        skin.model,
        1.95,
        name,
        team === 'none' ? 'red' : team,
        false,
        true
      );
      root.position.copy(sp);

      this.targets.set(id, {
        id,
        name,
        isBot: true,
        isWaveMob: false,
        team,
        pos: sp.clone(),
        vel: new THREE.Vector3(),
        rotY: Math.random() * Math.PI * 2,
        hp: 100,
        maxHp: 100,
        alive: true,
        respawnTimer: 0,
        kills: 0,
        deaths: 0,
        score: 0,
        radius: 0.58,
        height: 1.95,
        root,
        hpBarFill: hpFill,
        disposeVisuals,
        animator,
        hitFlash: 0,
        shootRecoil: 0,
        grounded: true,
        lastPos: sp.clone(),
        aiWaypoint: new THREE.Vector3((Math.random() - 0.5) * 44, 0, (Math.random() - 0.5) * 44),
        aiStrafeDir: Math.random() < 0.5 ? -1 : 1,
        aiStrafeTimer: 1 + Math.random() * 2,
        aiFireCooldown: 1 + Math.random() * 1.5,
        aiSpeed: 6.4 + Math.random() * 1.6,
        skinId: skin.id
      });
    }
  }

  public async spawnWave(wave: number, ffaSpawns: THREE.Vector3[]) {
    const mobCount = Math.min(12, 4 + wave * 2);
    const hasBoss = wave % 3 === 0;

    for (let i = 0; i < mobCount; i++) {
      const id = `wave_${wave}_${i}`;
      const isBoss = hasBoss && i === 0;
      const tpl = isBoss
        ? WAVE_MOB_MODELS[WAVE_MOB_MODELS.length - 1]
        : WAVE_MOB_MODELS[Math.min(WAVE_MOB_MODELS.length - 1, Math.floor(Math.random() * Math.min(WAVE_MOB_MODELS.length, 2 + wave)))];
      const sp = ffaSpawns[i % ffaSpawns.length].clone();
      sp.x += (Math.random() - 0.5) * 4;
      sp.z += (Math.random() - 0.5) * 4;

      const maxHp = Math.round((tpl.hp + wave * 14) * (isBoss ? 2.6 : 1));
      const height = isBoss ? 3.2 : tpl.height;
      const name = isBoss ? `👑 보스 ${tpl.name}` : tpl.name;
      const { root, hpFill, disposeVisuals, animator } = await this.buildActorVisual(tpl.model, height, name, 'red', isBoss, false);
      root.position.copy(sp);

      this.targets.set(id, {
        id,
        name,
        isBot: true,
        isWaveMob: true,
        isBoss,
        team: 'red',
        pos: sp,
        vel: new THREE.Vector3(),
        rotY: 0,
        hp: maxHp,
        maxHp,
        alive: true,
        respawnTimer: 0,
        kills: 0,
        deaths: 0,
        score: 0,
        radius: isBoss ? 0.95 : 0.62,
        height,
        root,
        hpBarFill: hpFill,
        disposeVisuals,
        animator,
        hitFlash: 0,
        shootRecoil: 0,
        grounded: true,
        lastPos: sp.clone(),
        aiWaypoint: new THREE.Vector3(0, 0, 0),
        aiStrafeDir: Math.random() < 0.5 ? -1 : 1,
        aiStrafeTimer: 1.5,
        aiFireCooldown: 1.2 + Math.random() * 1.4,
        aiSpeed: tpl.speed + Math.min(2.5, wave * 0.2)
      });
    }
  }

  public async syncRemotePlayers(remoteMap: Record<string, PlayerNetState>, localUid: string) {
    const gen = this.sessionGen;
    const activeIds = new Set<string>();
    for (const uid of Object.keys(remoteMap)) {
      if (uid !== localUid) activeIds.add(uid);
    }
    this.latestRemoteIds = activeIds;

    // Remove disconnected remote players immediately
    for (const [id, t] of this.targets.entries()) {
      if (!t.isBot && !activeIds.has(id)) {
        this.disposeActor(t);
        this.targets.delete(id);
      }
    }

    for (const [uid, st] of Object.entries(remoteMap)) {
      if (uid === localUid) continue;
      const existing = this.targets.get(uid);
      if (!existing) {
        if (this.spawningIds.has(uid)) continue;
        this.spawningIds.add(uid);
        try {
          const skin = SKINS.find((s) => s.id === st.skin) || SKINS[0];
          const { root, hpFill, disposeVisuals, animator } = await this.buildActorVisual(
            skin.model,
            1.95,
            st.name || '플레이어',
            st.team === 'blue' ? 'blue' : 'red',
            false,
            true
          );
          if (gen !== this.sessionGen || !this.latestRemoteIds.has(uid) || this.targets.has(uid)) {
            this.scene.remove(root);
            disposeVisuals();
            continue;
          }
          root.position.set(st.x, st.y, st.z);
          this.targets.set(uid, {
            id: uid,
            name: st.name || '플레이어',
            isBot: false,
            isWaveMob: false,
            team: st.team,
            pos: new THREE.Vector3(st.x, st.y, st.z),
            targetPos: new THREE.Vector3(st.x, st.y, st.z),
            vel: new THREE.Vector3(),
            rotY: st.ry,
            targetRotY: st.ry,
            hp: st.hp,
            maxHp: 100,
            alive: st.alive,
            respawnTimer: 0,
            kills: st.kills,
            deaths: st.deaths,
            score: st.score,
            radius: 0.58,
            height: 1.95,
            root,
            hpBarFill: hpFill,
            disposeVisuals,
            animator,
            hitFlash: 0,
            shootRecoil: 0,
            grounded: true,
            lastPos: new THREE.Vector3(st.x, st.y, st.z),
            aiWaypoint: new THREE.Vector3(),
            aiStrafeDir: 1,
            aiStrafeTimer: 1,
            aiFireCooldown: 1,
            aiSpeed: 7,
            skinId: st.skin
          });
        } finally {
          this.spawningIds.delete(uid);
        }
      } else if (!existing.isBot) {
        existing.name = st.name;
        existing.team = st.team;
        existing.hp = st.hp;
        existing.alive = st.alive;
        existing.kills = st.kills;
        existing.deaths = st.deaths;
        existing.score = st.score;
        existing.targetPos = new THREE.Vector3(st.x, st.y, st.z);
        existing.targetRotY = st.ry;
      }
    }
  }

  public raycastTargets(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    shooterTeam: TeamId,
    mode: GameMode
  ): { target: CombatTarget; dist: number; point: THREE.Vector3; headshot: boolean } | null {
    let best: { target: CombatTarget; dist: number; point: THREE.Vector3; headshot: boolean } | null = null;

    for (const t of this.targets.values()) {
      if (!t.alive) continue;
      if (mode === 'tdm' && shooterTeam !== 'none' && t.team === shooterTeam) continue;

      // Exact 2D XZ ray-circle + Y-slab vertical cylinder intersection (accurate at steep angles & point-blank!)
      const r = t.radius * 1.18;
      const minY = t.pos.y;
      const maxY = t.pos.y + t.height * 1.05;

      const ox = origin.x - t.pos.x;
      const oz = origin.z - t.pos.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      let tEnter = 0;
      let tExit = maxDist;

      if (a < 1e-6) {
        if (ox * ox + oz * oz > r * r) continue;
      } else {
        const b = 2 * (ox * dir.x + oz * dir.z);
        const c = ox * ox + oz * oz - r * r;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const sqrtD = Math.sqrt(disc);
        const t0 = (-b - sqrtD) / (2 * a);
        const t1 = (-b + sqrtD) / (2 * a);
        if (t1 < 0 || t0 > maxDist) continue;
        tEnter = Math.max(0, t0);
        tExit = Math.min(maxDist, t1);
      }

      // Intersect with vertical Y slab [minY, maxY]
      if (Math.abs(dir.y) < 1e-6) {
        if (origin.y < minY || origin.y > maxY) continue;
      } else {
        let ty0 = (minY - origin.y) / dir.y;
        let ty1 = (maxY - origin.y) / dir.y;
        if (ty0 > ty1) [ty0, ty1] = [ty1, ty0];
        tEnter = Math.max(tEnter, ty0);
        tExit = Math.min(tExit, ty1);
        if (tEnter > tExit) continue;
      }

      if (tEnter < 0 || tEnter > maxDist) continue;
      if (best && tEnter >= best.dist) continue;

      const hitPt = origin.clone().addScaledVector(dir, tEnter);
      const headThreshold = t.pos.y + t.height * 0.72;
      const headshot = hitPt.y >= headThreshold;
      best = { target: t, dist: tEnter, point: hitPt, headshot };
    }
    return best;
  }

  public checkSphereHitEnemy(pos: THREE.Vector3, radius: number, shooterTeam: TeamId, mode: GameMode): boolean {
    for (const t of this.targets.values()) {
      if (!t.alive) continue;
      if (mode === 'tdm' && shooterTeam !== 'none' && t.team === shooterTeam) continue;
      const horiz = Math.hypot(pos.x - t.pos.x, pos.z - t.pos.z);
      if (horiz <= t.radius + radius && pos.y >= t.pos.y - radius && pos.y <= t.pos.y + t.height + radius) {
        return true;
      }
    }
    return false;
  }

  public update(
    dt: number,
    camera: THREE.Camera,
    playerPos: THREE.Vector3,
    playerTeam: TeamId,
    playerAlive: boolean,
    mode: GameMode,
    colliders: AABB[],
    blueSpawns: THREE.Vector3[],
    redSpawns: THREE.Vector3[],
    ffaSpawns: THREE.Vector3[],
    onBotShootPlayer: (bot: CombatTarget, dmg: number, fromPos: THREE.Vector3, toPos: THREE.Vector3) => void,
    onBotKillBot: (killer: CombatTarget, victim: CombatTarget) => void
  ) {
    const camPos = camera.position;

    for (const t of this.targets.values()) {
      // Face nameplate to camera & gently clamp close-range scale so it never covers the HUD
      const plate = t.root.getObjectByName('nameplate');
      if (plate) {
        plate.lookAt(camPos);
        const distToCam = camPos.distanceTo(t.pos);
        const s = THREE.MathUtils.clamp(distToCam / 8.5, 0.42, 1.05);
        plate.scale.setScalar(s);
      }

      // Update HP bar scale
      const ratio = Math.max(0.001, t.hp / t.maxHp);
      t.hpBarFill.scale.x = ratio;
      t.hpBarFill.position.x = -(1 - ratio) * 0.45;

      // Hit flash & shoot recoil decay
      if (t.hitFlash > 0) {
        t.hitFlash = Math.max(0, t.hitFlash - dt * 5);
        t.root.scale.setScalar(1 + t.hitFlash * 0.10);
      } else {
        t.root.scale.setScalar(1);
      }
      if (t.shootRecoil > 0) {
        t.shootRecoil = Math.max(0, t.shootRecoil - dt * 4.5);
      }

      if (!t.isBot) {
        // Remote player smooth interpolation + full skeletal animation driven by real speed!
        t.root.visible = t.alive;
        t.lastPos.copy(t.pos);
        if (t.targetPos) {
          t.pos.lerp(t.targetPos, Math.min(1, dt * 14));
          t.root.position.copy(t.pos);
        }
        if (t.targetRotY !== undefined) {
          t.rotY = lerpAngle(t.rotY, t.targetRotY, Math.min(1, dt * 14));
          t.root.rotation.y = t.rotY + Math.PI;
        }
        if (t.alive && t.animator) {
          const movedDist = Math.hypot(t.pos.x - t.lastPos.x, t.pos.z - t.lastPos.z);
          const estSpeed = dt > 0.0001 ? movedDist / dt : 0;
          t.animator.update(dt, {
            speed: estSpeed,
            grounded: Math.abs(t.pos.y - t.lastPos.y) < 0.06,
            shootRecoil: t.shootRecoil,
            hitReact: t.hitFlash,
            holdingWeapon: true
          });
        }
        continue;
      }

      // Bot respawn logic
      if (!t.alive) {
        t.root.visible = false;
        if (t.isWaveMob) continue;
        t.respawnTimer -= dt;
        if (t.respawnTimer <= 0) {
          const pool = t.team === 'blue' ? blueSpawns : t.team === 'red' ? redSpawns : ffaSpawns;
          const sp = pool[Math.floor(Math.random() * pool.length)];
          t.pos.copy(sp);
          t.vel.set(0, 0, 0);
          t.hp = t.maxHp;
          t.alive = true;
          t.root.visible = true;
        }
        continue;
      }

      t.root.visible = true;

      // Pick nearest enemy (local player or opposing bot)
      let enemyPos: THREE.Vector3 | null = null;
      let enemyTarget: CombatTarget | null = null;
      let bestDist = Infinity;

      const canTargetPlayer =
        playerAlive && (mode === 'wave' || mode === 'ffa' || (mode === 'tdm' && t.team !== playerTeam));
      if (canTargetPlayer) {
        const d = t.pos.distanceTo(playerPos);
        bestDist = d;
        enemyPos = playerPos;
      }

      if (!t.isWaveMob) {
        for (const other of this.targets.values()) {
          if (other.id === t.id || !other.alive) continue;
          if (mode === 'tdm' && other.team === t.team) continue;
          const d = t.pos.distanceTo(other.pos);
          if (d < bestDist) {
            bestDist = d;
            enemyPos = other.pos;
            enemyTarget = other;
          }
        }
      }

      // Movement AI
      t.aiStrafeTimer -= dt;
      if (t.aiStrafeTimer <= 0) {
        t.aiStrafeDir = -t.aiStrafeDir;
        t.aiStrafeTimer = 1.1 + Math.random() * 1.8;
        t.aiWaypoint.set((Math.random() - 0.5) * 56, 0, (Math.random() - 0.5) * 56);
      }

      const desiredDir = new THREE.Vector3();
      if (enemyPos && bestDist < (t.isWaveMob ? 80 : 32)) {
        const toEnemy = new THREE.Vector3().subVectors(enemyPos, t.pos);
        toEnemy.y = 0;
        const horiz = toEnemy.length();
        if (horiz > 0.01) toEnemy.divideScalar(horiz);

        const right = new THREE.Vector3(-toEnemy.z, 0, toEnemy.x);
        const preferredDist = t.isWaveMob ? 8 : 13;
        if (horiz > preferredDist) desiredDir.add(toEnemy);
        else if (horiz < preferredDist * 0.55 && !t.isWaveMob) desiredDir.addScaledVector(toEnemy, -0.7);
        desiredDir.addScaledVector(right, t.aiStrafeDir * (t.isWaveMob ? 0.35 : 0.72));

        t.rotY = Math.atan2(toEnemy.x, toEnemy.z);
      } else {
        const toWp = new THREE.Vector3().subVectors(t.aiWaypoint, t.pos);
        toWp.y = 0;
        if (toWp.length() < 2.5) {
          t.aiWaypoint.set((Math.random() - 0.5) * 56, 0, (Math.random() - 0.5) * 56);
        } else {
          toWp.normalize();
          desiredDir.copy(toWp);
          t.rotY = Math.atan2(toWp.x, toWp.z);
        }
      }

      if (desiredDir.lengthSq() > 0.001) desiredDir.normalize();
      t.vel.x = desiredDir.x * t.aiSpeed;
      t.vel.z = desiredDir.z * t.aiSpeed;
      t.vel.y -= 26 * dt;

      const mv = moveWithColliders(t.pos, t.vel, dt, t.radius, t.height, colliders);
      t.grounded = mv.grounded;
      // Random hop over low obstacles or when stuck
      if (mv.grounded && Math.random() < dt * 0.35) {
        t.vel.y = 9.2;
        t.grounded = false;
      }

      // Clamp inside arena bounds
      t.pos.x = THREE.MathUtils.clamp(t.pos.x, -35.5, 35.5);
      t.pos.z = THREE.MathUtils.clamp(t.pos.z, -35.5, 35.5);

      t.root.position.copy(t.pos);
      t.root.rotation.y = t.rotY;

      // Update live skeletal / mixer / hover animation!
      if (t.animator) {
        const horizSpeed = Math.hypot(t.vel.x, t.vel.z);
        t.animator.update(dt, {
          speed: horizSpeed,
          grounded: t.grounded,
          shootRecoil: t.shootRecoil,
          hitReact: t.hitFlash,
          holdingWeapon: !t.isWaveMob
        });
      }

      // Shooting AI with line-of-sight check
      t.aiFireCooldown -= dt;
      if (enemyPos && bestDist < 28 && t.aiFireCooldown <= 0) {
        t.aiFireCooldown = t.isWaveMob ? 1.15 + Math.random() * 0.65 : 0.85 + Math.random() * 0.75;
        const eye = new THREE.Vector3(t.pos.x, t.pos.y + t.height * 0.75, t.pos.z);
        const aim = new THREE.Vector3(enemyPos.x, enemyPos.y + 1.25, enemyPos.z);
        const toAim = new THREE.Vector3().subVectors(aim, eye);
        const dist = toAim.length();
        const dir = toAim.clone().divideScalar(Math.max(0.01, dist));
        const blocked = raycastColliders(eye, dir, dist - 0.5, colliders);

        if (!blocked) {
          t.shootRecoil = 1.0;
          const hitChance = t.isWaveMob ? 0.55 : 0.45;
          const missOffset = new THREE.Vector3(
            (Math.random() - 0.5) * 1.4,
            (Math.random() - 0.5) * 0.8,
            (Math.random() - 0.5) * 1.4
          );
          if (!enemyTarget) {
            // Shooting local player
            const hit = Math.random() < hitChance;
            const dmg = hit ? (t.isBoss ? 18 : 9 + Math.floor(Math.random() * 6)) : 0;
            onBotShootPlayer(t, dmg, eye, hit ? aim : aim.clone().add(missOffset));
          } else {
            // Bot vs Bot combat!
            if (Math.random() < 0.5) {
              enemyTarget.hp -= 18;
              enemyTarget.hitFlash = 1;
              if (enemyTarget.hp <= 0) {
                enemyTarget.hp = 0;
                enemyTarget.alive = false;
                enemyTarget.respawnTimer = 3.5;
                enemyTarget.deaths++;
                t.kills++;
                t.score += 100;
                onBotKillBot(t, enemyTarget);
              }
            }
          }
        }
      }
    }
  }

  public countAliveWaveMobs(): number {
    let n = 0;
    for (const t of this.targets.values()) {
      if (t.isWaveMob && t.alive) n++;
    }
    return n;
  }

  public removeDeadWaveMobs() {
    for (const [id, t] of this.targets.entries()) {
      if (t.isWaveMob && !t.alive) {
        this.disposeActor(t);
        this.targets.delete(id);
      }
    }
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
