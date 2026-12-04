import './styles.css';
import * as THREE from 'three';
import {
  RANDOM_NICKS,
  SKINS,
  WEAPONS,
  type ArenaId,
  type GameMode,
  type NetEvent,
  type PlayerNetState,
  type QualityPreset,
  type RoomMeta,
  type TeamId
} from './types';
import { AssetLoader } from './engine/assetLoader';
import { moveWithColliders, raycastColliders } from './engine/physics';
import { ArenaBuilder, type ArenaData } from './world/arenaBuilder';
import { WeaponSystem, type BouncyOrb } from './weapons/weaponSystem';
import { ActorManager, type CombatTarget } from './entities/actorManager';
import { FirebaseNet } from './net/firebaseNet';
import { SoundEngine } from './audio/soundEngine';
import { HudController } from './ui/hudController';

class SkyBlastersGame {
  private canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 220);

  private loader = new AssetLoader();
  private arenaBuilder: ArenaBuilder;
  private weapons: WeaponSystem;
  private actors: ActorManager;
  private sound = new SoundEngine();
  private hud = new HudController();
  private net: FirebaseNet;

  private arena: ArenaData | null = null;
  private lobbyHeroGroup = new THREE.Group();
  private lobbyPedestal = new THREE.Group();
  private lobbyOrbitAngle = 0;
  private lobbyDragging = false;
  private lastDragX = 0;

  // Game settings & state
  private appState: 'lobby' | 'playing' | 'paused' | 'ended' = 'lobby';
  private nickname = RANDOM_NICKS[Math.floor(Math.random() * RANDOM_NICKS.length)];
  private selectedSkin = SKINS[0].id;
  private selectedArena: ArenaId = 'city';
  private selectedMode: GameMode = 'tdm';
  private botCount = 5;
  private quality: QualityPreset = 'medium';
  private sensitivity = 1.0;

  // Local player physics & combat
  private playerPos = new THREE.Vector3(0, 0.1, -30);
  private playerVel = new THREE.Vector3();
  private playerYaw = 0;
  private playerPitch = 0;
  private playerGrounded = true;
  private playerTeam: TeamId = 'blue';
  private playerHp = 100;
  private playerMaxHp = 100;
  private playerShield = 50;
  private playerMaxShield = 50;
  private playerAlive = true;
  private respawnTimer = 0;
  private lastDamageTime = 0;

  private playerKills = 0;
  private playerDeaths = 0;
  private playerScore = 0;
  private killStreak = 0;
  private lastKillTime = 0;

  // Abilities
  private dashCooldown = 0;
  private readonly dashMaxCd = 3.2;
  private dashBoostTime = 0;
  private speedBoostTime = 0;
  private shieldSkillCooldown = 0;
  private readonly shieldSkillMaxCd = 11.0;
  private shieldSkillActiveTime = 0;
  private jumpPadLock = 0;

  // Match state
  private matchRemainingSec = 180;
  private blueScore = 0;
  private redScore = 0;
  private currentWave = 1;
  private waveCooldown = 0;
  private cameraShake = 0;

  // Input state
  private keys = new Set<string>();
  private mouseDownLeft = false;
  private mouseDownRight = false;
  private pointerLocked = false;

  // Timing & FPS
  private clock = new THREE.Clock();
  private elapsed = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;

    this.camera.rotation.order = 'YXZ';
    this.loader.initDecoders(this.renderer);
    this.arenaBuilder = new ArenaBuilder(this.loader, this.renderer);
    this.weapons = new WeaponSystem(this.loader, this.scene);
    this.actors = new ActorManager(this.loader, this.scene);

    this.net = new FirebaseNet({
      onConnectionChange: (online) => this.updateNetStatus(online),
      onPlayersUpdate: (players) => this.handleRemotePlayers(players),
      onRoomMetaUpdate: (meta) => this.handleRoomMeta(meta),
      onEvent: (ev) => this.handleNetEvent(ev)
    });

    this.setupLobbyPedestal();
    this.bindUI();
    this.bindInput();
    this.boot();

    // Expose clean read-only state hook for verification
    (window as unknown as Record<string, unknown>).__skyBlasters = {
      getState: () => ({
        appState: this.appState,
        arena: this.selectedArena,
        mode: this.selectedMode,
        roomCode: this.net.roomCode,
        connected: this.net.connected,
        hp: this.playerHp,
        shield: this.playerShield,
        ammo: this.weapons.currentAmmo,
        weapon: this.weapons.currentWeapon.name,
        kills: this.playerKills,
        score: this.playerScore,
        targetsCount: this.actors.targets.size
      })
    };
  }

  private async boot() {
    const bar = document.getElementById('loader-bar-fill')!;
    const txt = document.getElementById('loader-text')!;
    bar.style.width = '25%';
    txt.textContent = 'Blender 5.2 커스텀 블래스터 4종 로드 중...';
    await this.weapons.init();
    this.weapons.onResize(window.innerWidth / window.innerHeight);

    bar.style.width = '60%';
    txt.textContent = '3D 아레나 & HDRI 조명 구축 중...';
    await this.loadArena(this.selectedArena);

    bar.style.width = '88%';
    txt.textContent = '캐릭터 프리뷰 & 명예의 전당 동기화 중...';
    await this.refreshLobbyHeroPreview();
    this.refreshLeaderboard();

    bar.style.width = '100%';
    txt.textContent = '준비 완료!';
    const loaderEl = document.getElementById('loading-overlay')!;
    loaderEl.style.opacity = '0';
    setTimeout(() => loaderEl.classList.add('hidden'), 380);

    this.clock.start();
    this.animate();
  }

  private requestLockSafe() {
    try {
      const res = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // Ignore in sandboxed/headless environments
    }
  }
  private setupLobbyPedestal() {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.8, 0.35, 24),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.25 })
    );
    base.position.y = 0.175;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.45, 0.06, 12, 32),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.36;
    const spot = new THREE.PointLight(0x38bdf8, 8, 10);
    spot.position.set(1.5, 3.2, 2.2);

    this.lobbyPedestal.add(base, ring, spot, this.lobbyHeroGroup);
    this.lobbyPedestal.position.set(0, 3.2, 0); // Perched right on the central high-ground platform!
    this.scene.add(this.lobbyPedestal);
  }

  private async refreshLobbyHeroPreview() {
    while (this.lobbyHeroGroup.children.length > 0) {
      this.lobbyHeroGroup.remove(this.lobbyHeroGroup.children[0]);
    }
    const skin = SKINS.find((s) => s.id === this.selectedSkin) || SKINS[0];
    document.getElementById('preview-skin-name')!.textContent = skin.name;
    try {
      const { root } = await this.loader.spawnNormalizedGLB(skin.model, 2.15, 0);
      root.position.y = 0.35;
      this.lobbyHeroGroup.add(root);
      // Floating mini pulse blaster beside hero
      const wLoaded = await this.loader.loadGLB(WEAPONS[0].model);
      const blaster = wLoaded.scene.clone(true);
      blaster.scale.setScalar(1.1);
      blaster.position.set(0.85, 1.35, 0.35);
      blaster.rotation.set(0.1, -0.5, 0.15);
      this.lobbyHeroGroup.add(blaster);
    } catch {
      // ignore
    }
  }

  private async loadArena(id: ArenaId) {
    if (this.arena) {
      this.scene.remove(this.arena.group);
      this.arena = null;
    }
    this.arena = await this.arenaBuilder.buildArena(id, this.scene, this.quality);
  }

  private applyQuality(q: QualityPreset) {
    this.quality = q;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 2) : q === 'medium' ? Math.min(window.devicePixelRatio, 1.35) : 1);
    this.renderer.shadowMap.enabled = q !== 'low';
  }

  private updateNetStatus(online: boolean) {
    const pill = document.getElementById('net-status-pill')!;
    const txt = document.getElementById('net-status-text')!;
    pill.classList.toggle('online', online);
    pill.classList.toggle('offline', !online);
    txt.textContent = online ? 'Firebase 실시간 서버 연결됨' : '오프라인 솔로 모드';
    if (online) this.refreshLeaderboard();
  }

  private async refreshLeaderboard() {
    const entries = await this.net.fetchLeaderboard();
    this.hud.renderLeaderboard(entries);
  }

  private bindUI() {
    // Saved nickname
    const savedNick = localStorage.getItem('sky_blasters_nick');
    if (savedNick) this.nickname = savedNick;
    const nickInput = document.getElementById('input-nickname') as HTMLInputElement;
    nickInput.value = this.nickname;
    nickInput.addEventListener('input', () => {
      this.nickname = nickInput.value.trim() || '파일럿';
      localStorage.setItem('sky_blasters_nick', this.nickname);
    });
    document.getElementById('btn-random-nick')!.addEventListener('click', () => {
      this.nickname = RANDOM_NICKS[Math.floor(Math.random() * RANDOM_NICKS.length)];
      nickInput.value = this.nickname;
      localStorage.setItem('sky_blasters_nick', this.nickname);
    });

    // Skin selector buttons
    const skinGrid = document.getElementById('skin-grid')!;
    skinGrid.innerHTML = SKINS.map(
      (s, i) => `<button class="skin-btn ${i === 0 ? 'active' : ''}" data-skin="${s.id}">
        <span class="swatch" style="background:${s.accent}"></span>
        <span>${s.name}</span>
      </button>`
    ).join('');
    skinGrid.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        skinGrid.querySelectorAll('.skin-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedSkin = btn.dataset.skin || SKINS[0].id;
        this.refreshLobbyHeroPreview();
      });
    });

    // Map selector
    const mapGrid = document.getElementById('map-grid')!;
    mapGrid.querySelectorAll<HTMLButtonElement>('.choice-card').forEach((btn) => {
      btn.addEventListener('click', async () => {
        mapGrid.querySelectorAll('.choice-card').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedArena = (btn.dataset.map as ArenaId) || 'city';
        await this.loadArena(this.selectedArena);
      });
    });

    // Mode selector
    const modeGrid = document.getElementById('mode-grid')!;
    modeGrid.querySelectorAll<HTMLButtonElement>('.choice-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        modeGrid.querySelectorAll('.choice-card').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedMode = (btn.dataset.mode as GameMode) || 'tdm';
      });
    });

    // Settings
    const botSlider = document.getElementById('input-bot-count') as HTMLInputElement;
    botSlider.addEventListener('input', () => {
      this.botCount = Number(botSlider.value);
      document.getElementById('bot-count-val')!.textContent = `${this.botCount}명`;
    });

    const qualSelect = document.getElementById('input-quality') as HTMLSelectElement;
    qualSelect.addEventListener('change', async () => {
      this.applyQuality(qualSelect.value as QualityPreset);
      (document.getElementById('pause-quality') as HTMLSelectElement).value = qualSelect.value;
      await this.loadArena(this.selectedArena);
    });

    const sensSlider = document.getElementById('input-sens') as HTMLInputElement;
    sensSlider.addEventListener('input', () => {
      this.sensitivity = Number(sensSlider.value);
      document.getElementById('sens-val')!.textContent = this.sensitivity.toFixed(1);
      (document.getElementById('pause-sens') as HTMLInputElement).value = sensSlider.value;
      document.getElementById('pause-sens-val')!.textContent = this.sensitivity.toFixed(1);
    });

    // Pause menu controls
    const pauseSens = document.getElementById('pause-sens') as HTMLInputElement;
    pauseSens.addEventListener('input', () => {
      this.sensitivity = Number(pauseSens.value);
      document.getElementById('pause-sens-val')!.textContent = this.sensitivity.toFixed(1);
      sensSlider.value = pauseSens.value;
      document.getElementById('sens-val')!.textContent = this.sensitivity.toFixed(1);
    });
    const pauseVol = document.getElementById('pause-vol') as HTMLInputElement;
    pauseVol.addEventListener('input', () => {
      const v = Number(pauseVol.value);
      this.sound.setVolume(v);
      document.getElementById('pause-vol-val')!.textContent = `${Math.round(v * 100)}%`;
    });
    const pauseQual = document.getElementById('pause-quality') as HTMLSelectElement;
    pauseQual.addEventListener('change', async () => {
      this.applyQuality(pauseQual.value as QualityPreset);
      qualSelect.value = pauseQual.value;
      await this.loadArena(this.selectedArena);
    });

    // Lobby Drag to rotate 3D Hero Preview
    window.addEventListener('pointerdown', (e) => {
      if (this.appState !== 'lobby') return;
      if ((e.target as HTMLElement).closest('.lobby-panel, .cta-stack')) return;
      this.lobbyDragging = true;
      this.lastDragX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (this.appState !== 'lobby' || !this.lobbyDragging) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.lobbyHeroGroup.rotation.y += dx * 0.012;
    });
    window.addEventListener('pointerup', () => {
      this.lobbyDragging = false;
    });

    // Start Solo / Quick Match
    document.getElementById('btn-play-solo')!.addEventListener('click', () => {
      this.sound.unlock();
      this.startMatch();
    });

    // Create Multiplayer Room (Firebase RTDB)
    document.getElementById('btn-create-room')!.addEventListener('click', async () => {
      this.sound.unlock();
      const code = await this.net.createRoom(
        this.selectedArena,
        this.selectedMode,
        this.botCount,
        this.buildLocalNetState()
      );
      if (!code) {
        alert('Firebase 방 생성에 실패했습니다. 네트워크 연결을 확인해 주세요.');
        return;
      }
      document.getElementById('room-lobby-status')!.classList.remove('hidden');
      document.getElementById('lobby-room-code')!.textContent = code;
      this.startMatch();
    });

    // Join Multiplayer Room
    document.getElementById('btn-join-room')!.addEventListener('click', async () => {
      this.sound.unlock();
      const input = document.getElementById('input-room-code') as HTMLInputElement;
      const res = await this.net.joinRoom(input.value, this.buildLocalNetState());
      if (!res.ok || !res.meta) {
        alert(res.error || '방 입장에 실패했습니다.');
        return;
      }
      this.selectedArena = res.meta.map;
      this.selectedMode = res.meta.mode;
      this.botCount = res.meta.botCount;
      await this.loadArena(this.selectedArena);
      this.startMatch();
    });

    document.getElementById('btn-copy-code')!.addEventListener('click', () => {
      const code = this.net.roomCode || '';
      if (code) navigator.clipboard?.writeText(code).catch(() => {});
    });

    // Pause / End buttons
    document.getElementById('btn-resume')!.addEventListener('click', () => this.resumeGame());
    document.getElementById('btn-exit-lobby')!.addEventListener('click', () => this.returnToLobby());
    document.getElementById('btn-rematch')!.addEventListener('click', () => this.startMatch());
    document.getElementById('btn-end-lobby')!.addEventListener('click', () => this.returnToLobby());
  }

  private bindInput() {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.weapons.onResize(w / h);
      this.renderer.setSize(w, h);
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked && this.appState === 'playing') {
        this.pauseGame();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (this.appState !== 'playing') return;
      this.keys.add(e.code);

      if (e.code === 'Digit1') this.weapons.switchWeapon(0);
      if (e.code === 'Digit2') this.weapons.switchWeapon(1);
      if (e.code === 'Digit3') this.weapons.switchWeapon(2);
      if (e.code === 'Digit4') this.weapons.switchWeapon(3);
      if (e.code === 'KeyR') {
        if (this.weapons.startReload()) this.sound.playReload();
      }
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.triggerDash();
      }
      if (e.code === 'KeyE') {
        this.triggerEnergyShield();
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        document.getElementById('scoreboard-overlay')!.classList.remove('hidden');
        this.hud.renderScoreboard(this.getLocalScoreRow(), this.actors.targets);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') {
        document.getElementById('scoreboard-overlay')!.classList.add('hidden');
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.appState !== 'playing' || !this.pointerLocked) return;
      const sensMult = (this.mouseDownRight && this.weapons.currentIndex === 2 ? 0.38 : 1.0) * 0.0021 * this.sensitivity;
      this.playerYaw -= e.movementX * sensMult;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - e.movementY * sensMult, -1.42, 1.42);
    });

    window.addEventListener('mousedown', (e) => {
      if (this.appState !== 'playing') return;
      if (!this.pointerLocked) {
        this.requestLockSafe();
        return;
      }
      if (e.button === 0) {
        this.mouseDownLeft = true;
        this.tryFire();
      } else if (e.button === 2) {
        this.mouseDownRight = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDownLeft = false;
      if (e.button === 2) this.mouseDownRight = false;
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('wheel', (e) => {
      if (this.appState !== 'playing') return;
      const dir = e.deltaY > 0 ? 1 : -1;
      const next = (this.weapons.currentIndex + dir + WEAPONS.length) % WEAPONS.length;
      this.weapons.switchWeapon(next);
    });
  }

  private async startMatch() {
    if (!this.arena) await this.loadArena(this.selectedArena);
    this.lobbyPedestal.visible = false;

    this.appState = 'playing';
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.playerScore = 0;
    this.killStreak = 0;
    this.blueScore = 0;
    this.redScore = 0;
    this.currentWave = 1;
    this.waveCooldown = 0;
    this.matchRemainingSec = this.selectedMode === 'wave' ? 300 : 180;
    this.playerTeam = this.selectedMode === 'tdm' ? 'blue' : 'none';
    this.dashCooldown = 0;
    this.shieldSkillCooldown = 0;
    this.shieldSkillActiveTime = 0;
    this.weapons.resetAllAmmo();
    this.weapons.switchWeapon(0);

    // Clear & spawn bots/wave enemies
    this.actors.clearAll();
    if (this.arena) {
      if (this.selectedMode === 'wave') {
        await this.actors.spawnWave(1, this.arena.ffaSpawns);
        this.hud.showStreakBanner('🛡️ WAVE 1 시작!');
      } else if (!this.net.roomCode || this.net.isHost) {
        await this.actors.spawnBots(
          this.botCount,
          this.selectedMode,
          this.arena.blueSpawns,
          this.arena.redSpawns,
          this.arena.ffaSpawns
        );
      }
    }

    this.respawnPlayer();

    // UI visibility
    document.getElementById('lobby-overlay')!.classList.add('hidden');
    document.getElementById('pause-overlay')!.classList.add('hidden');
    document.getElementById('match-end-overlay')!.classList.add('hidden');
    document.getElementById('respawn-overlay')!.classList.add('hidden');
    document.getElementById('hud')!.classList.remove('hidden');

    this.hud.setHeaderInfo(this.selectedMode, this.arena?.name || '아레나', this.net.roomCode);
    this.sound.playBgm(this.selectedArena);
    this.net.pushPlayerState(this.buildLocalNetState(), true);

    this.requestLockSafe();
  }

  private pauseGame() {
    this.appState = 'paused';
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.keys.clear();
    document.getElementById('pause-overlay')!.classList.remove('hidden');
  }

  private resumeGame() {
    this.appState = 'playing';
    document.getElementById('pause-overlay')!.classList.add('hidden');
    this.requestLockSafe();
  }

  private async returnToLobby() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.appState = 'lobby';
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.keys.clear();
    this.sound.stopBgm();
    await this.net.leaveRoom();
    this.actors.clearAll();
    this.lobbyPedestal.visible = true;

    document.getElementById('hud')!.classList.add('hidden');
    document.getElementById('pause-overlay')!.classList.add('hidden');
    document.getElementById('match-end-overlay')!.classList.add('hidden');
    document.getElementById('respawn-overlay')!.classList.add('hidden');
    document.getElementById('scoreboard-overlay')!.classList.add('hidden');
    document.getElementById('room-lobby-status')!.classList.add('hidden');
    document.getElementById('lobby-overlay')!.classList.remove('hidden');
    this.refreshLeaderboard();
  }

  private endMatch(victoryTitle: string) {
    if (this.appState === 'ended') return;
    this.appState = 'ended';
    if (document.pointerLockElement) document.exitPointerLock();
    this.mouseDownLeft = false;
    this.mouseDownRight = false;

    this.net.submitScore(this.nickname, this.playerScore, this.playerKills, this.selectedMode);

    document.getElementById('end-title')!.textContent = victoryTitle;
    document.getElementById('end-subtitle')!.textContent = `최종 점수 ${this.playerScore.toLocaleString()}점 · 처치 ${this.playerKills}회 · 방전 ${this.playerDeaths}회`;

    const all = [
      { name: `${this.nickname} (나)`, score: this.playerScore, kills: this.playerKills },
      ...Array.from(this.actors.targets.values())
        .filter((t) => !t.isWaveMob)
        .map((t) => ({ name: t.name, score: t.score, kills: t.kills }))
    ].sort((a, b) => b.score - a.score);

    document.getElementById('end-rankings')!.innerHTML = all
      .slice(0, 6)
      .map(
        (r, i) => `<div class="end-rank-row">
          <span>#${i + 1} ${r.name}</span>
          <span>${r.kills}킬 · ${r.score}점</span>
        </div>`
      )
      .join('');

    document.getElementById('match-end-overlay')!.classList.remove('hidden');
    this.sound.playKill();
  }

  private respawnPlayer() {
    if (!this.arena) return;
    const pool =
      this.playerTeam === 'blue'
        ? this.arena.blueSpawns
        : this.playerTeam === 'red'
          ? this.arena.redSpawns
          : this.arena.ffaSpawns;
    const sp = pool[Math.floor(Math.random() * pool.length)];
    this.playerPos.copy(sp);
    this.playerVel.set(0, 0, 0);
    // Camera faces -Z when yaw=0, so atan2(sp.x, sp.z) faces straight toward arena center (0,0,0)!
    this.playerYaw = Math.atan2(sp.x, sp.z);
    this.playerPitch = 0;
    this.playerHp = this.playerMaxHp;
    this.playerShield = this.playerMaxShield;
    this.playerAlive = true;
    this.weapons.resetAllAmmo();
    document.getElementById('respawn-overlay')!.classList.add('hidden');
  }

  private triggerDash() {
    if (!this.playerAlive || this.dashCooldown > 0) return;
    this.dashCooldown = this.dashMaxCd;
    this.dashBoostTime = 0.22;
    const fwd = new THREE.Vector3(-Math.sin(this.playerYaw), 0, -Math.cos(this.playerYaw));
    const right = new THREE.Vector3(Math.cos(this.playerYaw), 0, -Math.sin(this.playerYaw));
    const dir = new THREE.Vector3();
    if (this.keys.has('KeyW')) dir.add(fwd);
    if (this.keys.has('KeyS')) dir.sub(fwd);
    if (this.keys.has('KeyD')) dir.add(right);
    if (this.keys.has('KeyA')) dir.sub(right);
    if (dir.lengthSq() < 0.01) dir.copy(fwd);
    dir.normalize();
    this.playerVel.x = dir.x * 24;
    this.playerVel.z = dir.z * 24;
    this.playerVel.y = Math.max(this.playerVel.y, 4.2);
    this.sound.playDash();
  }

  private triggerEnergyShield() {
    if (!this.playerAlive || this.shieldSkillCooldown > 0) return;
    this.shieldSkillCooldown = this.shieldSkillMaxCd;
    this.shieldSkillActiveTime = 4.5;
    this.playerShield = this.playerMaxShield;
    this.sound.playPickup();
  }

  private tryFire() {
    if (!this.playerAlive || !this.arena) return;
    if (!this.weapons.consumeShot()) return;

    const def = this.weapons.currentWeapon;
    this.sound.playShoot(def.id);
    this.cameraShake = Math.min(0.35, this.cameraShake + def.recoilKick * 0.7);
    this.playerPitch = Math.min(1.42, this.playerPitch + def.recoilKick * 0.14);

    const origin = this.camera.position.clone();
    const muzzle = this.weapons.getMuzzleWorldPosition(this.camera);

    // Bouncy Launcher shoots a physical bouncing orb!
    if (def.projectileSpeed) {
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.weapons.spawnBouncyOrb(origin.clone().addScaledVector(forward, 0.75), forward, this.net.uid, def);
      this.net.sendEvent({
        type: 'shoot',
        from: this.net.uid,
        weapon: def.id,
        ox: muzzle.x,
        oy: muzzle.y,
        oz: muzzle.z,
        hx: origin.x + forward.x * 20,
        hy: origin.y + forward.y * 20,
        hz: origin.z + forward.z * 20
      });
      return;
    }

    const spread = THREE.MathUtils.lerp(def.spread, def.adsSpread, this.weapons.adsBlend);
    let lastEnd = origin.clone();

    for (let p = 0; p < def.pellets; p++) {
      const dir = new THREE.Vector3(
        (Math.random() - 0.5) * spread * 2,
        (Math.random() - 0.5) * spread * 2,
        -1
      )
        .normalize()
        .applyQuaternion(this.camera.quaternion)
        .normalize();

      const wallHit = raycastColliders(origin, dir, 140, this.arena.colliders);
      const maxDist = wallHit ? wallHit.dist : 140;
      const actorHit = this.actors.raycastTargets(origin, dir, maxDist, this.playerTeam, this.selectedMode);

      if (actorHit) {
        lastEnd = actorHit.point;
        this.weapons.spawnTracer(muzzle, actorHit.point, def.color, def.key === 'sniper' ? 0.055 : 0.028);
        this.weapons.spawnSparks(actorHit.point, actorHit.headshot ? 0xfacc15 : def.color, actorHit.headshot ? 14 : 8);

        const dmg = Math.round(def.damage * (actorHit.headshot ? def.headshotMult : 1));
        this.applyDamageToTarget(actorHit.target, dmg, actorHit.headshot, actorHit.point, def.id);
      } else if (wallHit) {
        lastEnd = wallHit.point;
        this.weapons.spawnTracer(muzzle, wallHit.point, def.color, def.key === 'sniper' ? 0.055 : 0.026);
        this.weapons.spawnSparks(wallHit.point, def.color, 5, 0.7);
      } else {
        lastEnd = origin.clone().addScaledVector(dir, 90);
        this.weapons.spawnTracer(muzzle, lastEnd, def.color, def.key === 'sniper' ? 0.055 : 0.026);
      }
    }

    this.net.sendEvent({
      type: 'shoot',
      from: this.net.uid,
      weapon: def.id,
      ox: muzzle.x,
      oy: muzzle.y,
      oz: muzzle.z,
      hx: lastEnd.x,
      hy: lastEnd.y,
      hz: lastEnd.z
    });
  }

  private handleOrbExplosion(orb: BouncyOrb) {
    this.sound.playExplosion();
    this.cameraShake = Math.min(0.45, this.cameraShake + 0.22);

    // Rocket jump impulse for local player!
    const distSelf = this.playerPos.distanceTo(orb.pos);
    if (distSelf < orb.splashRadius) {
      const pushDir = new THREE.Vector3().subVectors(this.playerPos, orb.pos);
      pushDir.y = Math.max(1.2, pushDir.y + 1.4);
      pushDir.normalize();
      const falloff = 1 - distSelf / orb.splashRadius;
      this.playerVel.addScaledVector(pushDir, 15 * falloff);
      this.playerGrounded = false;
    }

    // Splash damage to all enemy targets in radius
    for (const t of this.actors.targets.values()) {
      if (!t.alive) continue;
      if (this.selectedMode === 'tdm' && this.playerTeam !== 'none' && t.team === this.playerTeam) continue;
      const center = new THREE.Vector3(t.pos.x, t.pos.y + t.height * 0.5, t.pos.z);
      const d = center.distanceTo(orb.pos);
      if (d <= orb.splashRadius) {
        const dmg = Math.max(18, Math.round(orb.damage * (1 - (d / orb.splashRadius) * 0.6)));
        this.applyDamageToTarget(t, dmg, false, center, 3);
      }
    }
  }

  private applyDamageToTarget(
    target: CombatTarget,
    dmg: number,
    headshot: boolean,
    hitPoint: THREE.Vector3,
    weaponId: number
  ) {
    this.sound.playHit(headshot);
    this.hud.flashHitmarker(headshot);
    this.hud.showFloatingDamage(hitPoint, this.camera, dmg, headshot);
    target.hitFlash = 1.0;

    if (!target.isBot) {
      // Remote real player: transmit hit event over Firebase RTDB
      this.net.sendEvent({
        type: 'hit',
        from: this.net.uid,
        fromName: this.nickname,
        to: target.id,
        toName: target.name,
        weapon: weaponId,
        dmg,
        headshot
      });
      return;
    }

    // Local AI Bot / Wave Mob
    target.hp -= dmg;
    if (target.hp <= 0) {
      target.hp = 0;
      target.alive = false;
      target.deaths++;
      target.respawnTimer = 3.2;
      this.weapons.spawnSparks(hitPoint, 0xfacc15, 22, 1.6);
      this.onLocalPlayerScoredKill(target.name, weaponId, headshot, target.isBoss ? 350 : 120);
    }
  }

  private onLocalPlayerScoredKill(victimName: string, weaponId: number, headshot: boolean, baseScore: number) {
    this.sound.playKill();
    this.playerKills++;
    this.playerScore += baseScore + (headshot ? 40 : 0);

    if (this.selectedMode === 'tdm') {
      this.blueScore++;
      this.net.updateRoomScores(this.blueScore, this.redScore);
      if (this.blueScore >= 25) this.endMatch('🎉 BLUE TEAM VICTORY!');
    } else if (this.selectedMode === 'ffa') {
      this.blueScore = this.playerKills;
      if (this.playerKills >= 20) this.endMatch('👑 개인전 1등 우승!');
    } else if (this.selectedMode === 'wave') {
      this.redScore++;
    }

    const now = performance.now();
    if (now - this.lastKillTime < 6500) {
      this.killStreak++;
    } else {
      this.killStreak = 1;
    }
    this.lastKillTime = now;

    if (this.killStreak === 2) this.hud.showStreakBanner('🔥 DOUBLE KILL!');
    else if (this.killStreak === 3) this.hud.showStreakBanner('⚡ TRIPLE KILL!');
    else if (this.killStreak === 4) this.hud.showStreakBanner('🌟 MEGA KILL!');
    else if (this.killStreak >= 5) this.hud.showStreakBanner('👑 UNSTOPPABLE!');
    else if (headshot) this.hud.showStreakBanner('🎯 HEADSHOT!');

    this.hud.pushKillFeed(this.nickname, victimName, WEAPONS[weaponId].shortName, headshot);
    this.net.pushPlayerState(this.buildLocalNetState(), true);
  }

  private takeDamage(amount: number, attackerName: string, attackerId?: string, weaponId = 0, headshot = false) {
    if (!this.playerAlive || amount <= 0) return;
    if (this.shieldSkillActiveTime > 0) {
      amount = Math.round(amount * 0.35);
    }
    this.lastDamageTime = performance.now();
    this.sound.playHurt();
    this.hud.flashDamage();
    this.cameraShake = Math.min(0.4, this.cameraShake + 0.14);

    if (this.playerShield > 0) {
      const absorbed = Math.min(this.playerShield, amount);
      this.playerShield -= absorbed;
      amount -= absorbed;
    }
    this.playerHp = Math.max(0, this.playerHp - amount);

    if (this.playerHp <= 0) {
      this.playerAlive = false;
      this.playerDeaths++;
      this.killStreak = 0;
      this.respawnTimer = 3.0;

      if (this.selectedMode === 'tdm') {
        this.redScore++;
        this.net.updateRoomScores(this.blueScore, this.redScore);
      }

      document.getElementById('respawn-by')!.textContent = `${attackerName}의 블래스터에 에너지 방전!`;
      document.getElementById('respawn-overlay')!.classList.remove('hidden');
      this.hud.pushKillFeed(attackerName, this.nickname, WEAPONS[weaponId]?.shortName || '블래스터', headshot);

      if (attackerId && !attackerId.startsWith('bot_') && !attackerId.startsWith('wave_')) {
        this.net.sendEvent({
          type: 'kill',
          from: attackerId,
          fromName: attackerName,
          to: this.net.uid,
          toName: this.nickname,
          weapon: weaponId,
          headshot
        });
      }
      this.net.pushPlayerState(this.buildLocalNetState(), true);
    }
  }

  private handleRemotePlayers(players: Record<string, PlayerNetState>) {
    const count = Object.keys(players).length;
    const el = document.getElementById('lobby-room-players');
    if (el) el.textContent = `참가자 ${count}명`;
    if (this.appState === 'playing' || this.appState === 'paused') {
      this.actors.syncRemotePlayers(players, this.net.uid);
    }
  }

  private handleRoomMeta(meta: RoomMeta) {
    if (!this.net.isHost) {
      this.blueScore = meta.blueScore || 0;
      this.redScore = meta.redScore || 0;
      if (meta.wave) this.currentWave = meta.wave;
    }
  }

  private handleNetEvent(ev: NetEvent) {
    if (this.appState !== 'playing') return;
    if (ev.type === 'shoot' && ev.ox !== undefined && ev.hx !== undefined) {
      const def = WEAPONS[ev.weapon] || WEAPONS[0];
      this.weapons.spawnTracer(
        new THREE.Vector3(ev.ox, ev.oy || 1.5, ev.oz || 0),
        new THREE.Vector3(ev.hx, ev.hy || 1.5, ev.hz || 0),
        def.color
      );
    } else if (ev.type === 'hit' && ev.to === this.net.uid && ev.dmg) {
      this.takeDamage(ev.dmg, ev.fromName || '상대', ev.from, ev.weapon, Boolean(ev.headshot));
    } else if (ev.type === 'kill' && ev.from === this.net.uid) {
      this.onLocalPlayerScoredKill(ev.toName || '상대', ev.weapon, Boolean(ev.headshot), 150);
    }
  }

  private buildLocalNetState(): PlayerNetState {
    return {
      uid: this.net.uid,
      name: this.nickname,
      skin: this.selectedSkin,
      team: this.playerTeam,
      hp: Math.round(this.playerHp),
      shield: Math.round(this.playerShield),
      x: Number(this.playerPos.x.toFixed(2)),
      y: Number(this.playerPos.y.toFixed(2)),
      z: Number(this.playerPos.z.toFixed(2)),
      ry: Number(this.playerYaw.toFixed(3)),
      rx: Number(this.playerPitch.toFixed(3)),
      weapon: this.weapons.currentIndex,
      kills: this.playerKills,
      deaths: this.playerDeaths,
      score: this.playerScore,
      alive: this.playerAlive,
      ts: Date.now()
    };
  }

  private getLocalScoreRow() {
    return {
      name: this.nickname,
      team: this.playerTeam,
      kills: this.playerKills,
      deaths: this.playerDeaths,
      score: this.playerScore
    };
  }

  private updatePlayer(dt: number) {
    if (!this.arena) return;

    // Cooldowns
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashBoostTime > 0) this.dashBoostTime = Math.max(0, this.dashBoostTime - dt);
    if (this.speedBoostTime > 0) this.speedBoostTime = Math.max(0, this.speedBoostTime - dt);
    if (this.shieldSkillCooldown > 0) this.shieldSkillCooldown = Math.max(0, this.shieldSkillCooldown - dt);
    if (this.shieldSkillActiveTime > 0) this.shieldSkillActiveTime = Math.max(0, this.shieldSkillActiveTime - dt);
    if (this.jumpPadLock > 0) this.jumpPadLock = Math.max(0, this.jumpPadLock - dt);

    // Respawn countdown
    if (!this.playerAlive) {
      this.respawnTimer -= dt;
      document.getElementById('respawn-timer')!.textContent = String(Math.max(1, Math.ceil(this.respawnTimer)));
      if (this.respawnTimer <= 0) {
        this.respawnPlayer();
      }
      return;
    }

    // Auto shield recharge 4s after last damage
    if (performance.now() - this.lastDamageTime > 4000 && this.playerShield < this.playerMaxShield) {
      this.playerShield = Math.min(this.playerMaxShield, this.playerShield + dt * 14);
    }

    // WASD Movement
    const fwd = new THREE.Vector3(-Math.sin(this.playerYaw), 0, -Math.cos(this.playerYaw));
    const right = new THREE.Vector3(Math.cos(this.playerYaw), 0, -Math.sin(this.playerYaw));
    const moveDir = new THREE.Vector3();
    if (this.keys.has('KeyW')) moveDir.add(fwd);
    if (this.keys.has('KeyS')) moveDir.sub(fwd);
    if (this.keys.has('KeyD')) moveDir.add(right);
    if (this.keys.has('KeyA')) moveDir.sub(right);
    const isMoving = moveDir.lengthSq() > 0.001;
    if (isMoving) moveDir.normalize();

    const baseSpeed = this.speedBoostTime > 0 ? 14.5 : this.mouseDownRight ? 6.8 : 10.2;
    if (this.dashBoostTime <= 0) {
      const accel = this.playerGrounded ? 16 : 6;
      this.playerVel.x = THREE.MathUtils.lerp(this.playerVel.x, moveDir.x * baseSpeed, Math.min(1, dt * accel));
      this.playerVel.z = THREE.MathUtils.lerp(this.playerVel.z, moveDir.z * baseSpeed, Math.min(1, dt * accel));
    }

    if (this.keys.has('Space') && this.playerGrounded) {
      this.playerVel.y = 10.6;
      this.playerGrounded = false;
    }

    // Gravity & collision
    this.playerVel.y -= 26.5 * dt;
    const mv = moveWithColliders(this.playerPos, this.playerVel, dt, 0.52, 1.82, this.arena.colliders);
    this.playerGrounded = mv.grounded;

    // Arena boundary clamp
    const lim = this.arena.halfSize - 1.5;
    this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x, -lim, lim);
    this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z, -lim, lim);

    // Jump Pads!
    if (this.jumpPadLock <= 0) {
      for (const jp of this.arena.jumpPads) {
        const d = Math.hypot(this.playerPos.x - jp.x, this.playerPos.z - jp.z);
        if (d < jp.radius && Math.abs(this.playerPos.y - jp.y) < 1.2) {
          this.playerVel.y = jp.powerY;
          this.playerVel.x += jp.boostX || 0;
          this.playerVel.z += jp.boostZ || 0;
          this.playerGrounded = false;
          this.jumpPadLock = 0.5;
          this.sound.playJumpPad();
          break;
        }
      }
    }

    // Pickups!
    for (const pk of this.arena.pickups) {
      if (!pk.active) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) pk.active = true;
        continue;
      }
      const d = Math.hypot(this.playerPos.x - pk.x, this.playerPos.z - pk.z);
      if (d < 1.6 && Math.abs(this.playerPos.y - pk.y) < 1.5) {
        pk.active = false;
        pk.respawnTimer = 14;
        this.sound.playPickup();
        if (pk.type === 'heal') {
          this.playerHp = Math.min(this.playerMaxHp, this.playerHp + 45);
          this.hud.showStreakBanner('💚 HP +45 회복!');
        } else if (pk.type === 'shield') {
          this.playerShield = this.playerMaxShield;
          this.hud.showStreakBanner('🛡️ 실드 FULL 충전!');
        } else {
          this.speedBoostTime = 8.0;
          this.hud.showStreakBanner('⚡ 스피드 부스트!');
        }
      }
    }

    // Automatic firing when holding mouse down
    if (this.mouseDownLeft && this.weapons.currentWeapon.automatic) {
      this.tryFire();
    }

    // Update Weapon System
    this.weapons.update(
      dt,
      isMoving,
      this.playerGrounded,
      this.mouseDownRight,
      this.arena.colliders,
      (orb) => this.handleOrbExplosion(orb)
    );

    // Camera transform + FOV punch (ADS / Dash / Speed)
    const def = this.weapons.currentWeapon;
    const baseFov = this.dashBoostTime > 0 ? 86 : this.speedBoostTime > 0 ? 81 : 75;
    const targetFov = THREE.MathUtils.lerp(baseFov, def.adsFov, this.weapons.adsBlend);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 14);
      this.camera.updateProjectionMatrix();
    }

    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.2);
    const sx = (Math.random() - 0.5) * this.cameraShake * 0.18;
    const sy = (Math.random() - 0.5) * this.cameraShake * 0.18;

    this.camera.position.set(this.playerPos.x + sx, this.playerPos.y + 1.62 + sy, this.playerPos.z);
    this.camera.rotation.set(this.playerPitch, this.playerYaw, 0, 'YXZ');

    // Network sync (20Hz throttled)
    this.net.pushPlayerState(this.buildLocalNetState());
  }

  private animate = () => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    // FPS counter
    this.fpsFrames++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (this.arena) {
      this.arena.ambientTick(dt, this.elapsed);
      // Hide center shield pickup while lobby pedestal occupies center deck
      const centerPk = this.arena.pickupMeshes.get('pk_center');
      if (centerPk && this.appState === 'lobby') centerPk.visible = false;
    }

    if (this.appState === 'lobby') {
      // Smooth heroic 3D lobby showcase camera orbiting the center platform
      if (!this.lobbyDragging) {
        this.lobbyHeroGroup.rotation.y += dt * 0.45;
      }
      this.lobbyOrbitAngle += dt * 0.12;
      const r = 5.4;
      this.camera.fov = 48;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(
        Math.sin(this.lobbyOrbitAngle) * r,
        5.05 + Math.sin(this.elapsed * 0.7) * 0.18,
        Math.cos(this.lobbyOrbitAngle) * r
      );
      this.camera.lookAt(0, 4.35, 0);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.appState === 'playing' && this.arena) {
      this.matchRemainingSec -= dt;
      if (this.matchRemainingSec <= 0) {
        if (this.selectedMode === 'tdm') {
          this.endMatch(this.blueScore >= this.redScore ? '🎉 BLUE TEAM VICTORY!' : '🔥 RED TEAM WIN!');
        } else if (this.selectedMode === 'wave') {
          this.endMatch(`🛡️ WAVE ${this.currentWave} 생존 성공!`);
        } else {
          this.endMatch('🏁 매치 종료!');
        }
      }

      // Wave Defense progression
      if (this.selectedMode === 'wave') {
        if (this.actors.countAliveWaveMobs() === 0) {
          this.waveCooldown += dt;
          if (this.waveCooldown >= 2.2) {
            this.waveCooldown = 0;
            this.actors.removeDeadWaveMobs();
            this.currentWave++;
            this.playerHp = Math.min(this.playerMaxHp, this.playerHp + 35);
            this.playerShield = this.playerMaxShield;
            this.hud.showStreakBanner(`🛡️ WAVE ${this.currentWave} 돌입!`);
            this.actors.spawnWave(this.currentWave, this.arena.ffaSpawns);
            this.net.updateRoomScores(this.blueScore, this.redScore, this.currentWave);
          }
        }
      }

      this.updatePlayer(dt);

      // Update AI Bots & Remote Players
      this.actors.update(
        dt,
        this.camera,
        this.playerPos,
        this.playerTeam,
        this.playerAlive,
        this.selectedMode,
        this.arena.colliders,
        this.arena.blueSpawns,
        this.arena.redSpawns,
        this.arena.ffaSpawns,
        (bot, dmg, fromPos, toPos) => {
          this.weapons.spawnTracer(fromPos, toPos, bot.team === 'blue' ? 0x38bdf8 : 0xf43f5e, 0.03);
          if (dmg > 0) this.takeDamage(dmg, bot.name, bot.id, 0, false);
        },
        (killer, victim) => {
          if (this.selectedMode === 'tdm') {
            if (killer.team === 'blue') this.blueScore++;
            else if (killer.team === 'red') this.redScore++;
          }
          this.hud.pushKillFeed(killer.name, victim.name, '블래스터', false);
        }
      );

      // Update HUD & Minimap
      this.hud.updateVitals(
        this.playerHp,
        this.playerMaxHp,
        this.playerShield,
        this.playerMaxShield,
        1 - this.dashCooldown / this.dashMaxCd,
        1 - this.shieldSkillCooldown / this.shieldSkillMaxCd,
        this.shieldSkillActiveTime > 0
      );
      const showScope = this.weapons.currentIndex === 2 && this.weapons.adsBlend > 0.72;
      const spreadPx = THREE.MathUtils.lerp(
        this.weapons.currentWeapon.key === 'shotgun' ? 20 : 9,
        4,
        this.weapons.adsBlend
      );
      this.hud.updateWeapon(
        this.weapons.currentIndex,
        this.weapons.currentAmmo,
        this.weapons.reloading,
        this.weapons.reloadProgress,
        spreadPx,
        showScope
      );
      this.hud.updateMatchHeader(
        this.selectedMode,
        this.blueScore,
        this.redScore,
        this.matchRemainingSec,
        this.currentWave,
        this.currentFps
      );
      this.hud.renderMinimap(
        this.playerPos,
        this.playerYaw,
        this.playerTeam,
        this.selectedMode,
        this.arena.colliders,
        this.arena.jumpPads,
        this.arena.pickups,
        this.actors.targets
      );
    }

    // Two-pass render: World Scene + Depth-Cleared 1st-Person Weapon Viewmodel!
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.appState === 'playing' && this.playerAlive) {
      this.renderer.clearDepth();
      this.renderer.render(this.weapons.viewScene, this.weapons.viewCamera);
    }
  };
}

new SkyBlastersGame();
