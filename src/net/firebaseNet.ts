import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getDatabase,
  ref,
  set,
  get,
  update,
  push,
  remove,
  onValue,
  onChildAdded,
  onDisconnect,
  query,
  orderByChild,
  limitToLast,
  type Database,
  type Unsubscribe
} from 'firebase/database';
import type {
  ArenaId,
  GameMode,
  LeaderboardEntry,
  NetEvent,
  PlayerNetState,
  RoomMeta,
  RoomSummary
} from '../types';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBHQ_ks32op40zqMuUYDLEXLiGpCHcn7J4',
  authDomain: 'sky-blasters-fps.firebaseapp.com',
  databaseURL: 'https://sky-blasters-fps-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'sky-blasters-fps',
  storageBucket: 'sky-blasters-fps.firebasestorage.app',
  messagingSenderId: '360169440596',
  appId: '1:360169440596:web:00186dd226a170612234c1'
};

export interface NetCallbacks {
  onConnectionChange: (online: boolean) => void;
  onPlayersUpdate: (players: Record<string, PlayerNetState>) => void;
  onRoomMetaUpdate: (meta: RoomMeta) => void;
  onEvent: (ev: NetEvent) => void;
}

export class FirebaseNet {
  private app: FirebaseApp | null = null;
  private db: Database | null = null;
  public uid: string;
  public roomCode: string | null = null;
  public isHost = false;
  public connected = false;

  private unsubs: Unsubscribe[] = [];
  private lastSendTime = 0;
  private joinTimestamp = Date.now();
  private callbacks: NetCallbacks;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
    this.uid = this.getOrCreateUid();
    this.init();
  }

  private getOrCreateUid(): string {
    const key = 'sky_blasters_uid';
    let id = localStorage.getItem(key);
    if (!id) {
      id = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      localStorage.setItem(key, id);
    }
    return id;
  }

  private init() {
    try {
      this.app = initializeApp(FIREBASE_CONFIG);
      this.db = getDatabase(this.app);
      const connRef = ref(this.db, '.info/connected');
      onValue(connRef, (snap) => {
        this.connected = Boolean(snap.val());
        this.callbacks.onConnectionChange(this.connected);
      });
    } catch (err) {
      console.warn('Firebase init failed (falling back to offline solo):', err);
      this.connected = false;
      this.callbacks.onConnectionChange(false);
    }
  }

  public generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  public async createRoom(
    map: ArenaId,
    mode: GameMode,
    botCount: number,
    initialPlayer: PlayerNetState
  ): Promise<string | null> {
    if (!this.db) return null;
    await this.leaveRoom();

    const code = this.generateRoomCode();
    const meta: RoomMeta = {
      hostId: this.uid,
      map,
      mode,
      botCount,
      startedAt: Date.now(),
      durationSec: 180,
      blueScore: 0,
      redScore: 0,
      wave: 1
    };

    try {
      await set(ref(this.db, `rooms/${code}/meta`), meta);
      this.isHost = true;
      await this.attachRoom(code, initialPlayer);
      return code;
    } catch (e) {
      console.warn('Create room failed:', e);
      return null;
    }
  }

  public async joinRoom(
    rawCode: string,
    initialPlayer: PlayerNetState
  ): Promise<{ ok: boolean; meta?: RoomMeta; assignedTeam?: 'blue' | 'red' | 'none'; error?: string }> {
    if (!this.db) return { ok: false, error: 'Firebase 서버에 연결되지 않았습니다.' };
    const code = rawCode.trim().toUpperCase();
    if (code.length !== 4) return { ok: false, error: '방 코드는 4자리입니다.' };

    await this.leaveRoom();
    try {
      const snap = await get(ref(this.db, `rooms/${code}`));
      if (!snap.exists() || !snap.val()?.meta) {
        return { ok: false, error: `방 코드 [${code}]를 찾을 수 없습니다.` };
      }
      const roomVal = snap.val();
      const meta = roomVal.meta as RoomMeta;
      this.isHost = meta.hostId === this.uid;

      // Auto-balance TDM teams when joining an existing room!
      let assignedTeam: 'blue' | 'red' | 'none' = meta.mode === 'tdm' ? 'blue' : 'none';
      if (meta.mode === 'tdm') {
        const existing = roomVal.players ? Object.values(roomVal.players as Record<string, PlayerNetState>) : [];
        const blueCnt = existing.filter((p) => p.team === 'blue').length;
        const redCnt = existing.filter((p) => p.team === 'red').length;
        assignedTeam = redCnt < blueCnt ? 'red' : 'blue';
      }

      await this.attachRoom(code, { ...initialPlayer, team: assignedTeam });
      return { ok: true, meta, assignedTeam };
    } catch (e) {
      console.warn('Join room failed:', e);
      return { ok: false, error: '방 입장에 실패했습니다.' };
    }
  }

  public promoteHostIfNeeded(players: Record<string, PlayerNetState>, currentHostId: string) {
    if (!this.db || !this.roomCode) return;
    if (players[currentHostId]) return;
    const activeUids = Object.keys(players).sort();
    if (activeUids.length > 0 && activeUids[0] === this.uid) {
      this.isHost = true;
      update(ref(this.db, `rooms/${this.roomCode}/meta`), { hostId: this.uid }).catch(() => {});
    }
  }

  private async attachRoom(code: string, initialPlayer: PlayerNetState) {
    if (!this.db) return;
    this.roomCode = code;
    this.joinTimestamp = Date.now();

    const myPlayerRef = ref(this.db, `rooms/${code}/players/${this.uid}`);
    await set(myPlayerRef, initialPlayer);
    onDisconnect(myPlayerRef).remove().catch(() => {});

    const playersRef = ref(this.db, `rooms/${code}/players`);
    const u1 = onValue(playersRef, (snap) => {
      const data = (snap.val() || {}) as Record<string, PlayerNetState>;
      this.callbacks.onPlayersUpdate(data);
    });

    const metaRef = ref(this.db, `rooms/${code}/meta`);
    const u2 = onValue(metaRef, (snap) => {
      if (snap.exists()) {
        this.callbacks.onRoomMetaUpdate(snap.val() as RoomMeta);
      }
    });

    const eventsRef = ref(this.db, `rooms/${code}/events`);
    const u3 = onChildAdded(eventsRef, (snap) => {
      const ev = snap.val() as NetEvent | null;
      if (!ev || ev.ts < this.joinTimestamp - 2000) return;
      if (ev.from === this.uid && ev.type === 'shoot') return;
      this.callbacks.onEvent({ ...ev, id: snap.key || undefined });
    });

    this.unsubs.push(u1, u2, u3);
  }

  public async listOpenRooms(): Promise<RoomSummary[]> {
    if (!this.db) return [];
    try {
      const snap = await get(ref(this.db, 'rooms'));
      if (!snap.exists()) return [];
      const out: RoomSummary[] = [];
      const now = Date.now();
      snap.forEach((child) => {
        const val = child.val();
        if (!val?.meta) return;
        const players = val.players ? Object.values(val.players as Record<string, PlayerNetState>) : [];
        const activePlayers = players.filter((p) => now - (p.ts || 0) < 120000);
        if (activePlayers.length === 0) return;
        const host = activePlayers.find((p) => p.uid === val.meta.hostId) || activePlayers[0];
        out.push({
          code: child.key || '',
          map: val.meta.map || 'city',
          mode: val.meta.mode || 'tdm',
          playerCount: activePlayers.length,
          hostName: host?.name || '파일럿'
        });
      });
      return out.slice(0, 6);
    } catch {
      return [];
    }
  }

  public async leaveRoom() {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    if (this.db && this.roomCode) {
      try {
        await remove(ref(this.db, `rooms/${this.roomCode}/players/${this.uid}`));
      } catch {
        // ignore
      }
    }
    this.roomCode = null;
    this.isHost = false;
  }

  /**
   * 20Hz throttled state update for buttery-smooth multiplayer without spamming RTDB.
   */
  public pushPlayerState(state: PlayerNetState, force = false) {
    if (!this.db || !this.roomCode) return;
    const now = performance.now();
    if (!force && now - this.lastSendTime < 50) return;
    this.lastSendTime = now;
    set(ref(this.db, `rooms/${this.roomCode}/players/${this.uid}`), {
      ...state,
      ts: Date.now()
    }).catch(() => {});
  }

  public updateRoomScores(blueScore: number, redScore: number, wave?: number) {
    if (!this.db || !this.roomCode || !this.isHost) return;
    const payload: Partial<RoomMeta> = { blueScore, redScore };
    if (wave !== undefined) payload.wave = wave;
    update(ref(this.db, `rooms/${this.roomCode}/meta`), payload).catch(() => {});
  }

  public sendEvent(ev: Omit<NetEvent, 'ts'>) {
    if (!this.db || !this.roomCode) return;
    const eventsRef = ref(this.db, `rooms/${this.roomCode}/events`);
    const pushed = push(eventsRef);
    set(pushed, { ...ev, ts: Date.now() }).catch(() => {});
    // Keep event tree tidy by removing transient event after 8 seconds
    setTimeout(() => {
      remove(pushed).catch(() => {});
    }, 8000);
  }

  public async fetchLeaderboard(): Promise<LeaderboardEntry[]> {
    if (!this.db) return [];
    try {
      const q = query(ref(this.db, 'leaderboard'), orderByChild('score'), limitToLast(10));
      const snap = await get(q);
      if (!snap.exists()) return [];
      const list: LeaderboardEntry[] = [];
      snap.forEach((child) => {
        const val = child.val();
        if (val && typeof val.score === 'number') {
          list.push({
            id: child.key || '',
            name: String(val.name || '파일럿'),
            score: val.score,
            kills: Number(val.kills || 0),
            mode: (val.mode as GameMode) || 'tdm',
            ts: Number(val.ts || 0)
          });
        }
      });
      return list.sort((a, b) => b.score - a.score);
    } catch {
      return [];
    }
  }

  public async submitScore(name: string, score: number, kills: number, mode: GameMode) {
    if (!this.db || score <= 0) return;
    try {
      const entryRef = ref(this.db, `leaderboard/${this.uid}`);
      const existing = await get(entryRef);
      if (existing.exists() && Number(existing.val()?.score || 0) >= score) {
        return; // Keep personal best
      }
      await set(entryRef, {
        name: name.slice(0, 14),
        score: Math.min(999999, Math.round(score)),
        kills,
        mode,
        ts: Date.now()
      });
    } catch {
      // ignore offline
    }
  }
}
