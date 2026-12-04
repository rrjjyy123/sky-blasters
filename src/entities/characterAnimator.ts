import * as THREE from 'three';

interface BoneSpec {
  name: string;
  parent: number;
  pos: [number, number, number];
}

// Exact 23-bone skeleton hierarchy matching Santa Village Meshy hero GLBs (JOINTS_0 / WEIGHTS_0)
const SA = [Math.cos((52 * Math.PI) / 180), -Math.sin((52 * Math.PI) / 180)];
const CA = [0.112, 0.765];
const LA = [CA[0] + SA[0] * 0.18, CA[1] + SA[1] * 0.18];
const UA = [LA[0] + SA[0] * 0.165, LA[1] + SA[1] * 0.165];

const HERO_BONE_SPEC: BoneSpec[] = [
  { name: 'root', parent: -1, pos: [0, 0.55, 0] },
  { name: 'spine', parent: 0, pos: [0, 0.62, 0] },
  { name: 'chest', parent: 1, pos: [0, 0.7, 0] },
  { name: 'neck', parent: 2, pos: [0, 0.785, -0.005] },
  { name: 'head', parent: 3, pos: [0, 0.83, 0] },
  { name: 'earL', parent: 4, pos: [0.122, 0.968, -0.012] },
  { name: 'earR', parent: 4, pos: [-0.122, 0.968, -0.012] },
  { name: 'upperArmL', parent: 19, pos: [CA[0], CA[1], 0] },
  { name: 'foreArmL', parent: 7, pos: [LA[0], LA[1], 0] },
  { name: 'handL', parent: 8, pos: [UA[0], UA[1], 0] },
  { name: 'upperArmR', parent: 20, pos: [-CA[0], CA[1], 0] },
  { name: 'foreArmR', parent: 10, pos: [-LA[0], LA[1], 0] },
  { name: 'handR', parent: 11, pos: [-UA[0], UA[1], 0] },
  { name: 'thighL', parent: 0, pos: [0.074, 0.53, 0] },
  { name: 'shinL', parent: 13, pos: [0.074, 0.29, 0.006] },
  { name: 'footL', parent: 14, pos: [0.074, 0.072, -0.004] },
  { name: 'thighR', parent: 0, pos: [-0.074, 0.53, 0] },
  { name: 'shinR', parent: 16, pos: [-0.074, 0.29, 0.006] },
  { name: 'footR', parent: 17, pos: [-0.074, 0.072, -0.004] },
  { name: 'shoulderL', parent: 2, pos: [0.03, 0.752, -0.004] },
  { name: 'shoulderR', parent: 2, pos: [-0.03, 0.752, -0.004] },
  { name: 'wingL', parent: 2, pos: [0.04, 0.74, -0.08] },
  { name: 'wingR', parent: 2, pos: [-0.04, 0.74, -0.08] }
];

export interface HeroRig {
  bones: Record<string, THREE.Bone>;
  restY: number;
  skinnedMesh: THREE.SkinnedMesh;
  handRSocket: THREE.Object3D;
}

/**
 * Converts a Santa Village hero Mesh (with JOINTS_0, WEIGHTS_0, and userData.bones)
 * into a live THREE.SkinnedMesh with all 23 anatomical bones bound cleanly!
 * Also hides duplicate `body_low` LOD meshes to prevent Z-fighting.
 */
export function buildHeroSkinnedRig(container: THREE.Object3D): HeroRig | null {
  let targetMesh: THREE.Mesh | null = null;
  const toHide: THREE.Object3D[] = [];

  container.traverse((obj) => {
    if (obj.name === 'body_low') {
      toHide.push(obj);
      return;
    }
    if ((obj as THREE.Mesh).isMesh && !targetMesh) {
      const m = obj as THREE.Mesh;
      if (m.geometry?.attributes?.skinIndex && m.geometry?.attributes?.skinWeight) {
        targetMesh = m;
      }
    }
  });

  for (const h of toHide) {
    h.visible = false;
  }

  if (!targetMesh) return null;
  const srcMesh = targetMesh as THREE.Mesh;
  const parent = srcMesh.parent;
  if (!parent) return null;

  const extraBones = (srcMesh.userData?.bones || parent.userData?.bones || {}) as Record<
    string,
    [number, number, number]
  >;

  // Compute world bind positions for all 23 bones
  const worldPos: THREE.Vector3[] = HERO_BONE_SPEC.map((spec) => {
    const custom = extraBones[spec.name];
    const p = custom || spec.pos;
    return new THREE.Vector3(p[0], p[1], p[2]);
  });

  const boneList: THREE.Bone[] = HERO_BONE_SPEC.map((spec) => {
    const b = new THREE.Bone();
    b.name = spec.name;
    return b;
  });

  // Wire parent-child hierarchy with exact local offsets
  for (let i = 0; i < HERO_BONE_SPEC.length; i++) {
    const spec = HERO_BONE_SPEC[i];
    if (spec.parent >= 0) {
      boneList[spec.parent].add(boneList[i]);
      boneList[i].position.copy(worldPos[i]).sub(worldPos[spec.parent]);
    } else {
      boneList[i].position.copy(worldPos[i]);
    }
  }

  // Create SkinnedMesh sharing geometry & full-color material
  const skinned = new THREE.SkinnedMesh(srcMesh.geometry, srcMesh.material);
  skinned.name = srcMesh.name;
  skinned.castShadow = true;
  skinned.receiveShadow = true;
  skinned.frustumCulled = false;
  skinned.position.copy(srcMesh.position);
  skinned.rotation.copy(srcMesh.rotation);
  skinned.scale.copy(srcMesh.scale);
  skinned.add(boneList[0]);

  parent.remove(srcMesh);
  parent.add(skinned);
  container.updateMatrixWorld(true);

  const skeleton = new THREE.Skeleton(boneList);
  skinned.bind(skeleton);

  const bones: Record<string, THREE.Bone> = {};
  for (let i = 0; i < HERO_BONE_SPEC.length; i++) {
    bones[HERO_BONE_SPEC[i].name] = boneList[i];
  }

  const handRSocket = new THREE.Group();
  handRSocket.name = 'handRSocket';
  bones.handR.add(handRSocket);

  return {
    bones,
    restY: worldPos[0].y,
    skinnedMesh: skinned,
    handRSocket
  };
}

export interface AnimState {
  speed: number; // horizontal meters/sec
  grounded: boolean;
  shootRecoil: number; // 0..1
  hitReact: number; // 0..1
  lobbyMode?: boolean;
  holdingWeapon?: boolean;
}

/**
 * Unified animator supporting:
 * 1. Full 23-bone procedural skeletal animation for all 6 Hero Skins!
 * 2. Baked glTF AnimationMixer clips (`Run`, `Walk`, `Idle`, `Attack`, `Hit`) for Halloween monsters!
 * 3. Lively hover/tilt/bob motion for Cyber Drones & Delivery Bots!
 */
export class CharacterAnimator {
  public heroRig: HeroRig | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Record<string, THREE.AnimationAction> = {};
  private currentClip = '';
  private targetObj: THREE.Object3D;
  private isHoverUnit = false;
  private phase = Math.random() * Math.PI * 2;
  private lobbyWaveTimer = 2.0;

  constructor(root: THREE.Object3D, animations: THREE.AnimationClip[], isHoverUnit = false) {
    this.targetObj = root;
    this.isHoverUnit = isHoverUnit;

    // 1. Check if this is a 23-bone Santa Village Hero model
    this.heroRig = buildHeroSkinnedRig(root);

    // 2. Otherwise check if this GLB has built-in skeletal AnimationClips (vampire/frankenstein/witch/dokkaebi)
    if (!this.heroRig && animations && animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(root);
      for (const clip of animations) {
        this.actions[clip.name.toLowerCase()] = this.mixer.clipAction(clip);
      }
      this.playClip('idle');
    }
  }

  public attachHandWeapon(weaponClone: THREE.Object3D) {
    if (!this.heroRig) return;
    // Scale & orient blaster naturally in right hand pointing forward (+Z in hero local space!)
    weaponClone.scale.setScalar(0.42);
    weaponClone.position.set(-0.02, -0.02, 0.09);
    weaponClone.rotation.set(0.15, Math.PI, 0);
    this.heroRig.handRSocket.add(weaponClone);
  }

  private playClip(preferred: string) {
    if (!this.mixer) return;
    const keys = Object.keys(this.actions);
    if (keys.length === 0) return;
    const match =
      this.actions[preferred] ||
      this.actions[keys.find((k) => k.includes(preferred)) || ''] ||
      this.actions[keys[0]];
    if (!match) return;
    const name = match.getClip().name;
    if (this.currentClip === name) return;

    const prev = this.currentClip ? this.actions[this.currentClip.toLowerCase()] : null;
    match.reset().fadeIn(0.16).play();
    if (prev && prev !== match) prev.fadeOut(0.16);
    this.currentClip = name;
  }

  public update(dt: number, state: AnimState) {
    this.phase += dt * (state.speed > 0.5 ? 2.1 * Math.min(9, state.speed) : 2.8);

    // Case 1: Full 23-Bone Skinned Hero Animation!
    if (this.heroRig) {
      const b = this.heroRig.bones;
      const runBlend = THREE.MathUtils.clamp(state.speed / 5.5, 0, 1);
      const t = this.phase;
      const s = Math.sin(t);
      const c = Math.cos(t);

      // Reset base rotations gently
      const hipBob = state.grounded
        ? runBlend * Math.abs(s) * 0.045 + (1 - runBlend) * Math.sin(t * 0.8) * 0.008
        : 0.04;
      b.root.position.y = this.heroRig.restY + hipBob;

      // Torso forward lean when running + twist + hit flinch
      b.root.rotation.set(
        runBlend * 0.14 - state.hitReact * 0.28,
        runBlend * s * 0.1,
        runBlend * c * 0.04
      );
      b.spine.rotation.set(
        (1 - runBlend) * Math.sin(t * 0.7) * 0.03 + runBlend * 0.08,
        -runBlend * s * 0.09,
        0
      );
      b.chest.rotation.set(
        (1 - runBlend) * Math.sin(t * 0.7) * 0.035 - state.shootRecoil * 0.12,
        -runBlend * s * 0.12 + (state.holdingWeapon ? -0.18 : 0),
        0
      );

      // Head looks alive & stabilizes during run
      b.neck.rotation.set(-runBlend * 0.08, 0, 0);
      b.head.rotation.set(
        Math.sin(t * 0.5) * 0.04 - state.hitReact * 0.2,
        state.lobbyMode ? Math.sin(t * 0.35) * 0.22 : (state.holdingWeapon ? 0.18 : 0),
        Math.cos(t * 0.4) * 0.04
      );

      // Cute ear bounce (bear/bunny/elf ears!)
      if (b.earL && b.earR) {
        const earBounce = runBlend * Math.abs(s) * 0.18 + Math.sin(t * 0.9) * 0.04;
        b.earL.rotation.z = earBounce;
        b.earR.rotation.z = -earBounce;
      }

      // Legs: Full energetic run stride OR mid-air jump tuck OR relaxed idle stance
      if (!state.grounded) {
        b.thighL.rotation.set(-0.55, 0, 0.08);
        b.shinL.rotation.set(0.85, 0, 0);
        b.footL.rotation.set(0.25, 0, 0);

        b.thighR.rotation.set(0.35, 0, -0.08);
        b.shinR.rotation.set(0.55, 0, 0);
        b.footR.rotation.set(0.15, 0, 0);
      } else if (runBlend > 0.05) {
        const stride = 0.85 * runBlend;
        b.thighL.rotation.set(s * stride, 0, 0.04);
        b.shinL.rotation.set(Math.max(0, -c) * 1.15 * runBlend + 0.12 * runBlend, 0, 0);
        b.footL.rotation.set(Math.max(0, c) * 0.35 * runBlend, 0, 0);

        b.thighR.rotation.set(-s * stride, 0, -0.04);
        b.shinR.rotation.set(Math.max(0, c) * 1.15 * runBlend + 0.12 * runBlend, 0, 0);
        b.footR.rotation.set(Math.max(0, -c) * 0.35 * runBlend, 0, 0);
      } else {
        b.thighL.rotation.set(0.03, 0, 0.04);
        b.shinL.rotation.set(0.05, 0, 0);
        b.footL.rotation.set(0, 0, 0);

        b.thighR.rotation.set(-0.03, 0, -0.04);
        b.shinR.rotation.set(0.05, 0, 0);
        b.footR.rotation.set(0, 0, 0);
      }

      // Arms: Relaxed natural posture (bringing A-pose arms comfortably down!) + run swing / aim / lobby wave!
      if (state.lobbyMode) {
        this.lobbyWaveTimer -= dt;
        const waving = this.lobbyWaveTimer < 0 && this.lobbyWaveTimer > -2.2;
        if (this.lobbyWaveTimer <= -2.2) this.lobbyWaveTimer = 4.5 + Math.random() * 2.5;

        // Left arm friendly wave or relaxed heroic stance
        if (waving) {
          const wPhase = Math.sin(t * 3.2) * 0.45;
          b.upperArmL.rotation.set(-0.4, 0, 1.45 + wPhase * 0.35);
          b.foreArmL.rotation.set(0, 0, 0.55 + wPhase);
          b.handL.rotation.set(0, 0, wPhase * 0.4);
        } else {
          b.upperArmL.rotation.set(0.08, 0, -0.52 + Math.sin(t * 0.6) * 0.04);
          b.foreArmL.rotation.set(-0.22, 0, -0.18);
          b.handL.rotation.set(0, 0, 0);
        }

        // Right arm proudly holds the Pulse Blaster at ready!
        b.upperArmR.rotation.set(-0.58 + Math.sin(t * 0.7) * 0.05, 0.18, 0.42);
        b.foreArmR.rotation.set(-0.52, -0.15, 0.12);
        b.handR.rotation.set(0.1, 0, 0);
      } else {
        // Combat mode: Left arm swings naturally during sprint, Right arm aims blaster forward with shoot recoil!
        const armSwing = -s * 0.78 * runBlend;
        b.upperArmL.rotation.set(armSwing + 0.12, 0, -0.52);
        b.foreArmL.rotation.set(-0.45 - Math.max(0, -armSwing) * 0.5, 0, -0.15);
        b.handL.rotation.set(0, 0, 0);

        if (state.holdingWeapon) {
          // Aim blaster forward with live kickback recoil on shots!
          b.upperArmR.rotation.set(-0.98 - state.shootRecoil * 0.38, 0.16, 0.42);
          b.foreArmR.rotation.set(-0.32 - state.shootRecoil * 0.25, -0.1, 0.08);
          b.handR.rotation.set(0.15, 0, 0);
        } else {
          b.upperArmR.rotation.set(-armSwing + 0.12, 0, 0.52);
          b.foreArmR.rotation.set(-0.45 - Math.max(0, armSwing) * 0.5, 0, 0.15);
          b.handR.rotation.set(0, 0, 0);
        }
      }
      return;
    }

    // Case 2: Baked AnimationMixer Clips (Vampire, Frankenstein, Witch, Dokkaebi!)
    if (this.mixer) {
      if (state.hitReact > 0.4 && this.actions['hit']) {
        this.playClip('hit');
      } else if (state.shootRecoil > 0.35 && this.actions['attack']) {
        this.playClip('attack');
      } else if (state.speed > 3.5) {
        this.playClip('run');
      } else if (state.speed > 0.4) {
        this.playClip('walk');
      } else {
        this.playClip('idle');
      }
      this.mixer.update(dt);
      return;
    }

    // Case 3: Procedural Hover / Mechanical Bob for Cyber Drones & Delivery Bots
    const child = this.targetObj.children[0];
    if (child) {
      if (this.isHoverUnit) {
        child.position.y = 0.28 + Math.sin(this.phase * 1.4) * 0.18;
        child.rotation.x = THREE.MathUtils.clamp(state.speed * 0.035, 0, 0.25) - state.shootRecoil * 0.25;
        child.rotation.z = Math.sin(this.phase * 0.9) * 0.12;
      } else {
        const bounce = state.speed > 0.5 ? Math.abs(Math.sin(this.phase)) * 0.12 : Math.sin(this.phase * 0.6) * 0.03;
        child.position.y = bounce;
        child.rotation.z = state.speed > 0.5 ? Math.sin(this.phase) * 0.08 : 0;
      }
    }
  }
}
