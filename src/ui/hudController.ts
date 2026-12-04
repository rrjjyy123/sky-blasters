import * as THREE from 'three';
import { WEAPONS, type AABB, type GameMode, type JumpPad, type LeaderboardEntry, type PickupItem, type RoomSummary, type TeamId } from '../types';
import type { CombatTarget } from '../entities/actorManager';

export class HudController {
  private minimapCtx: CanvasRenderingContext2D;
  private minimapSize = 164;

  private hpFill = document.getElementById('hp-fill')!;
  private hpText = document.getElementById('hp-text')!;
  private shieldFill = document.getElementById('shield-fill')!;
  private shieldText = document.getElementById('shield-text')!;
  private dashCdFill = document.getElementById('dash-cd-fill')!;
  private shieldCdFill = document.getElementById('shield-cd-fill')!;
  private ultCdFill = document.getElementById('ult-cd-fill')!;
  private ultLabel = document.getElementById('ult-label')!;
  private ultPill = document.getElementById('pill-ult')!;
  private overdriveVignette = document.getElementById('overdrive-vignette')!;
  private dmgDirArc = document.getElementById('dmg-dir-arc')!;
  private chatFeed = document.getElementById('chat-feed')!;
  private dmgDirTimeout = 0;

  private weaponName = document.getElementById('weapon-name')!;
  private ammoCur = document.getElementById('ammo-cur')!;
  private ammoMax = document.getElementById('ammo-max')!;
  private weaponSlots = Array.from(document.querySelectorAll<HTMLElement>('#weapon-slots .w-slot'));

  private scoreBlue = document.getElementById('score-blue')!;
  private scoreRed = document.getElementById('score-red')!;
  private scoreLabelLeft = document.getElementById('score-label-left')!;
  private scoreLabelRight = document.getElementById('score-label-right')!;
  private modeBadge = document.getElementById('hud-mode-badge')!;
  private timerEl = document.getElementById('hud-timer')!;
  private roomCodeEl = document.getElementById('hud-room-code')!;
  private fpsEl = document.getElementById('hud-fps')!;
  private mapNameEl = document.getElementById('hud-map-name')!;

  private crosshair = document.getElementById('crosshair')!;
  private hitmarker = document.getElementById('hitmarker')!;
  private streakBanner = document.getElementById('streak-banner')!;
  private reloadWrap = document.getElementById('reload-bar-wrap')!;
  private reloadFill = document.getElementById('reload-bar-fill')!;
  private killFeed = document.getElementById('kill-feed')!;
  private dmgLayer = document.getElementById('floating-dmg-layer')!;
  private dmgVignette = document.getElementById('damage-vignette')!;
  private shieldVignette = document.getElementById('shield-vignette')!;
  private sniperScope = document.getElementById('sniper-scope')!;

  private hitmarkerTimeout = 0;
  private streakTimeout = 0;

  constructor() {
    const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = canvas.getContext('2d')!;
  }

  public setHeaderInfo(mode: GameMode, mapName: string, roomCode: string | null) {
    this.modeBadge.textContent =
      mode === 'tdm' ? '팀 데스매치' : mode === 'ffa' ? '개인전 FFA' : '웨이브 디펜스';
    if (mode === 'tdm') {
      this.scoreLabelLeft.textContent = 'BLUE';
      this.scoreLabelRight.textContent = 'RED';
    } else if (mode === 'ffa') {
      this.scoreLabelLeft.textContent = '내 처치';
      this.scoreLabelRight.textContent = '목표';
    } else {
      this.scoreLabelLeft.textContent = 'WAVE';
      this.scoreLabelRight.textContent = '처치';
    }
    this.mapNameEl.textContent = mapName;
    this.roomCodeEl.textContent = roomCode || 'SOLO';
    document.getElementById('sb-room-info')!.textContent = `방 코드: ${roomCode || 'SOLO'}`;
  }

  public updateVitals(
    hp: number,
    maxHp: number,
    shield: number,
    maxShield: number,
    dashReadyRatio: number,
    shieldSkillReadyRatio: number,
    shieldActive: boolean,
    ultCharge: number,
    overdriveActive: boolean
  ) {
    const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    const shPct = Math.max(0, Math.min(100, (shield / maxShield) * 100));
    this.hpFill.style.width = `${hpPct}%`;
    this.hpFill.style.background =
      hpPct < 30
        ? 'linear-gradient(90deg, #dc2626, #f87171)'
        : 'linear-gradient(90deg, #22c55e, #4ade80)';
    this.hpText.textContent = String(Math.ceil(hp));
    this.shieldFill.style.width = `${shPct}%`;
    this.shieldText.textContent = String(Math.ceil(shield));

    this.dashCdFill.style.width = `${Math.round(dashReadyRatio * 100)}%`;
    this.shieldCdFill.style.width = `${Math.round(shieldSkillReadyRatio * 100)}%`;
    this.shieldVignette.style.opacity = shieldActive ? '1' : '0';

    const uPct = Math.max(0, Math.min(100, Math.round(ultCharge)));
    this.ultCdFill.style.width = `${uPct}%`;
    this.ultLabel.textContent = overdriveActive ? '폭주!' : uPct >= 100 ? '발동!' : `${uPct}%`;
    this.ultPill.classList.toggle('ready', uPct >= 100 || overdriveActive);
    this.overdriveVignette.style.opacity = overdriveActive ? '1' : '0';
  }

  public updateWeapon(weaponIdx: number, ammo: number, reloading: boolean, reloadProgress: number, spreadPx: number, showScope: boolean) {
    const def = WEAPONS[weaponIdx];
    this.weaponName.textContent = def.name;
    this.weaponName.style.color = def.cssColor;
    this.ammoCur.textContent = String(ammo);
    this.ammoCur.style.color = ammo <= Math.ceil(def.magSize * 0.25) ? '#fb7185' : '#ffffff';
    this.ammoMax.textContent = String(def.magSize);

    this.weaponSlots.forEach((el, i) => el.classList.toggle('active', i === weaponIdx));

    this.reloadWrap.classList.toggle('hidden', !reloading);
    if (reloading) {
      this.reloadFill.style.width = `${Math.round(reloadProgress * 100)}%`;
    }

    this.crosshair.style.setProperty('--spread', `${Math.round(spreadPx)}px`);
    this.crosshair.classList.toggle('ch-shotgun', def.key === 'shotgun');
    this.crosshair.classList.toggle('ch-launcher', def.key === 'launcher');
    this.crosshair.classList.toggle('hidden', showScope);
    this.sniperScope.classList.toggle('hidden', !showScope);
  }

  public flashDamageDirection(angleRad: number) {
    const deg = (angleRad * 180) / Math.PI;
    this.dmgDirArc.style.transform = `rotate(${deg}deg)`;
    this.dmgDirArc.style.opacity = '1';
    window.clearTimeout(this.dmgDirTimeout);
    this.dmgDirTimeout = window.setTimeout(() => {
      this.dmgDirArc.style.opacity = '0';
    }, 450);
  }

  public pushQuickChat(sender: string, text: string) {
    const el = document.createElement('div');
    el.className = 'chat-bubble';
    el.innerHTML = `<strong>${escapeHtml(sender)}</strong>${escapeHtml(text)}`;
    this.chatFeed.appendChild(el);
    while (this.chatFeed.children.length > 4) {
      this.chatFeed.firstElementChild?.remove();
    }
    window.setTimeout(() => el.remove(), 4500);
  }

  public renderOpenRooms(rooms: RoomSummary[], onJoin: (code: string) => void) {
    const el = document.getElementById('open-rooms-list');
    if (!el) return;
    if (rooms.length === 0) {
      el.innerHTML = '<div class="room-empty">열려 있는 공개 방이 없습니다. 새 방을 만들어 보세요!</div>';
      return;
    }
    el.innerHTML = rooms
      .map((r) => {
        const mapLabel = r.map === 'city' ? '🏙️시티' : r.map === 'snow' ? '❄️스노우' : '🎃캐슬';
        const modeLabel = r.mode === 'tdm' ? '팀전' : r.mode === 'ffa' ? '개인전' : '웨이브';
        return `<div class="room-row">
          <span><strong>${escapeHtml(r.code)}</strong>${mapLabel} · ${modeLabel} (${r.playerCount}명)</span>
          <button class="btn-mini join-room-btn" data-code="${escapeHtml(r.code)}">참가</button>
        </div>`;
      })
      .join('');
    el.querySelectorAll<HTMLButtonElement>('.join-room-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.code) onJoin(btn.dataset.code);
      });
    });
  }

  public updateMatchHeader(mode: GameMode, blueScore: number, redScore: number, remainingSec: number, wave: number, fps: number) {
    if (mode === 'wave') {
      this.scoreBlue.textContent = `W${wave}`;
      this.scoreRed.textContent = `${redScore}`;
    } else if (mode === 'ffa') {
      this.scoreBlue.textContent = String(blueScore);
      this.scoreRed.textContent = '20';
    } else {
      this.scoreBlue.textContent = String(blueScore);
      this.scoreRed.textContent = String(redScore);
    }
    const mins = Math.floor(Math.max(0, remainingSec) / 60);
    const secs = Math.floor(Math.max(0, remainingSec) % 60);
    this.timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.fpsEl.textContent = `${fps} FPS`;
  }

  public flashHitmarker(headshot: boolean) {
    this.hitmarker.classList.toggle('crit', headshot);
    this.hitmarker.classList.add('show');
    window.clearTimeout(this.hitmarkerTimeout);
    this.hitmarkerTimeout = window.setTimeout(() => {
      this.hitmarker.classList.remove('show');
    }, 140);
  }

  public flashDamage() {
    this.dmgVignette.style.opacity = '1';
    window.setTimeout(() => {
      this.dmgVignette.style.opacity = '0';
    }, 170);
  }

  public showFloatingDamage(worldPos: THREE.Vector3, camera: THREE.Camera, amount: number, headshot: boolean) {
    const p = worldPos.clone().project(camera);
    if (p.z > 1) return;
    const x = (p.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-p.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement('div');
    el.className = headshot ? 'float-dmg crit' : 'float-dmg';
    el.textContent = headshot ? `치명타 -${amount}!` : `-${amount}`;
    el.style.left = `${x + (Math.random() - 0.5) * 18}px`;
    el.style.top = `${y - 10}px`;
    this.dmgLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 750);
  }

  public showStreakBanner(text: string) {
    this.streakBanner.textContent = text;
    this.streakBanner.classList.remove('hidden');
    window.clearTimeout(this.streakTimeout);
    this.streakTimeout = window.setTimeout(() => {
      this.streakBanner.classList.add('hidden');
    }, 2100);
  }

  public pushKillFeed(killer: string, victim: string, weaponShort: string, headshot: boolean) {
    const item = document.createElement('div');
    item.className = headshot ? 'kf-item hs' : 'kf-item';
    item.innerHTML = `<span class="kf-killer">${escapeHtml(killer)}</span><span class="kf-wpn">[${escapeHtml(weaponShort)}${headshot ? ' ★' : ''}]</span><span class="kf-victim">${escapeHtml(victim)}</span>`;
    this.killFeed.prepend(item);
    while (this.killFeed.children.length > 5) {
      this.killFeed.lastElementChild?.remove();
    }
    window.setTimeout(() => item.remove(), 5500);
  }

  public renderScoreboard(
    me: { name: string; team: TeamId; kills: number; deaths: number; score: number },
    targets: Map<string, CombatTarget>
  ) {
    const rows: Array<{ name: string; team: TeamId; kills: number; deaths: number; score: number; isMe: boolean }> = [
      { ...me, isMe: true }
    ];
    for (const t of targets.values()) {
      if (t.isWaveMob) continue;
      rows.push({
        name: t.name,
        team: t.team,
        kills: t.kills,
        deaths: t.deaths,
        score: t.score,
        isMe: false
      });
    }
    rows.sort((a, b) => b.score - a.score);
    const tbody = document.getElementById('sb-tbody')!;
    tbody.innerHTML = rows
      .map(
        (r) => `<tr class="${r.isMe ? 'me' : ''}">
          <td>${escapeHtml(r.name)}${r.isMe ? ' (나)' : ''}</td>
          <td style="color:${r.team === 'blue' ? '#38bdf8' : r.team === 'red' ? '#fb7185' : '#facc15'}">${r.team === 'blue' ? 'BLUE' : r.team === 'red' ? 'RED' : 'FFA'}</td>
          <td>${r.kills}</td>
          <td>${r.deaths}</td>
          <td>${r.score}</td>
        </tr>`
      )
      .join('');
  }

  public renderLeaderboard(entries: LeaderboardEntry[]) {
    const el = document.getElementById('leaderboard-list')!;
    if (entries.length === 0) {
      el.innerHTML = '<div class="lb-empty">아직 등록된 기록이 없어요! 첫 1등에 도전하세요!</div>';
      return;
    }
    el.innerHTML = entries
      .slice(0, 7)
      .map(
        (e, i) => `<div class="lb-row">
          <span class="lb-rank">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`}</span>
          <span class="lb-name">${escapeHtml(e.name)}</span>
          <span class="lb-score">${e.score.toLocaleString()}점</span>
        </div>`
      )
      .join('');
  }

  public renderMinimap(
    playerPos: THREE.Vector3,
    playerYaw: number,
    playerTeam: TeamId,
    mode: GameMode,
    colliders: AABB[],
    jumpPads: JumpPad[],
    pickups: PickupItem[],
    targets: Map<string, CombatTarget>
  ) {
    const ctx = this.minimapCtx;
    const S = this.minimapSize;
    const half = S / 2;
    const scale = 2.05; // pixels per world meter

    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(7, 14, 32, 0.9)';
    ctx.fillRect(0, 0, S, S);

    // Subtle radar grid rings
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    ctx.lineWidth = 1;
    for (const r of [24, 50, 76]) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rotate world so player always faces UP on radar!
    ctx.translate(half, half);
    ctx.rotate(playerYaw);

    // Draw colliders
    ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
    for (const b of colliders) {
      if (b.maxY < 0.8) continue;
      const rx = (b.minX - playerPos.x) * scale;
      const rz = (b.minZ - playerPos.z) * scale;
      const rw = (b.maxX - b.minX) * scale;
      const rd = (b.maxZ - b.minZ) * scale;
      ctx.fillRect(rx, rz, rw, rd);
    }

    // Jump pads
    ctx.fillStyle = '#00f0ff';
    for (const jp of jumpPads) {
      const rx = (jp.x - playerPos.x) * scale;
      const rz = (jp.z - playerPos.z) * scale;
      ctx.beginPath();
      ctx.arc(rx, rz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active pickups
    ctx.fillStyle = '#4ade80';
    for (const pk of pickups) {
      if (!pk.active) continue;
      const rx = (pk.x - playerPos.x) * scale;
      const rz = (pk.z - playerPos.z) * scale;
      ctx.fillRect(rx - 2, rz - 2, 4, 4);
    }

    // Targets (teammates & enemies)
    for (const t of targets.values()) {
      if (!t.alive) continue;
      const rx = (t.pos.x - playerPos.x) * scale;
      const rz = (t.pos.z - playerPos.z) * scale;
      const isAlly = mode === 'tdm' && playerTeam !== 'none' && t.team === playerTeam;
      ctx.fillStyle = isAlly ? '#38bdf8' : t.isBoss ? '#facc15' : '#fb7185';
      ctx.beginPath();
      ctx.arc(rx, rz, t.isBoss ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Local player arrow & FOV cone (center, facing UP)
    ctx.save();
    ctx.translate(half, half);
    ctx.fillStyle = 'rgba(0, 240, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 34, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
