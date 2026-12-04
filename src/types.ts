export type ArenaId = 'city' | 'snow' | 'spooky';
export type GameMode = 'tdm' | 'ffa' | 'wave';
export type QualityPreset = 'high' | 'medium' | 'low';
export type TeamId = 'blue' | 'red' | 'none';

export interface SkinDef {
  id: string;
  name: string;
  model: string;
  accent: string;
}

export const SKINS: SkinDef[] = [
  { id: 'hero_guard', name: '캡틴 가드', model: './assets/models/skins/hero_guard.glb', accent: '#38bdf8' },
  { id: 'hero_iceprince', name: '아이스 프린스', model: './assets/models/skins/hero_iceprince.glb', accent: '#60a5fa' },
  { id: 'hero_iceprincess', name: '아이스 프린세스', model: './assets/models/skins/hero_iceprincess.glb', accent: '#c084fc' },
  { id: 'hero_bear', name: '베어 레인저', model: './assets/models/skins/hero_bear.glb', accent: '#fb923c' },
  { id: 'hero_bunny', name: '버니 점퍼', model: './assets/models/skins/hero_bunny.glb', accent: '#f472b6' },
  { id: 'hero_star', name: '스타 스트라이커', model: './assets/models/skins/hero_star.glb', accent: '#facc15' }
];

export interface WeaponDef {
  id: number;
  key: 'pulse' | 'shotgun' | 'sniper' | 'launcher';
  name: string;
  shortName: string;
  model: string;
  damage: number;
  headshotMult: number;
  fireRate: number; // shots per second
  magSize: number;
  reloadTime: number; // seconds
  pellets: number;
  spread: number;
  adsSpread: number;
  adsFov: number;
  recoilKick: number;
  color: number;
  cssColor: string;
  projectileSpeed?: number; // if set, spawns bouncy energy orb
  splashRadius?: number;
  automatic: boolean;
}

export const WEAPONS: WeaponDef[] = [
  {
    id: 0,
    key: 'pulse',
    name: '펄스 블래스터',
    shortName: '펄스',
    model: './assets/models/weapons/pulse_blaster.glb',
    damage: 22,
    headshotMult: 1.75,
    fireRate: 8.5,
    magSize: 30,
    reloadTime: 1.35,
    pellets: 1,
    spread: 0.016,
    adsSpread: 0.005,
    adsFov: 56,
    recoilKick: 0.045,
    color: 0x00f0ff,
    cssColor: '#00f0ff',
    automatic: true
  },
  {
    id: 1,
    key: 'shotgun',
    name: '스플래시 샷건',
    shortName: '샷건',
    model: './assets/models/weapons/scatter_shotgun.glb',
    damage: 16,
    headshotMult: 1.5,
    fireRate: 1.45,
    magSize: 8,
    reloadTime: 1.65,
    pellets: 6,
    spread: 0.068,
    adsSpread: 0.045,
    adsFov: 64,
    recoilKick: 0.13,
    color: 0xff8a1e,
    cssColor: '#ff8a1e',
    automatic: false
  },
  {
    id: 2,
    key: 'sniper',
    name: '볼트 스나이퍼',
    shortName: '스나이퍼',
    model: './assets/models/weapons/rail_sniper.glb',
    damage: 68,
    headshotMult: 2.1,
    fireRate: 0.95,
    magSize: 5,
    reloadTime: 1.85,
    pellets: 1,
    spread: 0.025,
    adsSpread: 0.0008,
    adsFov: 26,
    recoilKick: 0.16,
    color: 0xff2ad4,
    cssColor: '#ff2ad4',
    automatic: false
  },
  {
    id: 3,
    key: 'launcher',
    name: '바운스 런처',
    shortName: '런처',
    model: './assets/models/weapons/bouncy_launcher.glb',
    damage: 78,
    headshotMult: 1.2,
    fireRate: 1.2,
    magSize: 6,
    reloadTime: 1.75,
    pellets: 1,
    spread: 0.012,
    adsSpread: 0.006,
    adsFov: 60,
    recoilKick: 0.14,
    color: 0x76ff2a,
    cssColor: '#76ff2a',
    projectileSpeed: 34,
    splashRadius: 5.5,
    automatic: false
  }
];

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  isRamp?: boolean;
  rampDir?: '+x' | '-x' | '+z' | '-z';
}

export interface JumpPad {
  x: number;
  y: number;
  z: number;
  radius: number;
  powerY: number;
  boostX?: number;
  boostZ?: number;
}

export interface PickupItem {
  id: string;
  type: 'heal' | 'shield' | 'speed';
  x: number;
  y: number;
  z: number;
  active: boolean;
  respawnTimer: number;
}

export interface PlayerNetState {
  uid: string;
  name: string;
  skin: string;
  team: TeamId;
  hp: number;
  shield: number;
  x: number;
  y: number;
  z: number;
  ry: number;
  rx: number;
  weapon: number;
  kills: number;
  deaths: number;
  score: number;
  alive: boolean;
  ts: number;
}

export interface RoomMeta {
  hostId: string;
  map: ArenaId;
  mode: GameMode;
  botCount: number;
  startedAt: number;
  durationSec: number;
  blueScore: number;
  redScore: number;
  wave: number;
}

export interface NetEvent {
  id?: string;
  type: 'shoot' | 'hit' | 'kill' | 'chat';
  from: string;
  fromName?: string;
  to?: string;
  toName?: string;
  weapon: number;
  dmg?: number;
  headshot?: boolean;
  text?: string;
  ox?: number;
  oy?: number;
  oz?: number;
  hx?: number;
  hy?: number;
  hz?: number;
  ts: number;
}

export interface RoomSummary {
  code: string;
  map: ArenaId;
  mode: GameMode;
  playerCount: number;
  hostName: string;
}

export const QUICK_EMOTES = [
  '👍 나이스!',
  '🔥 가즈아!',
  '🛡️ 모여라!',
  '🎉 GG!'
];

export interface LeaderboardEntry {
  id: string;
  name: string;
  score: number;
  kills: number;
  mode: GameMode;
  ts: number;
}

export const RANDOM_NICKS = [
  '번개레인저', '네온폭풍', '하늘저격수', '별빛가드', '스카이울프',
  '플라즈마킹', '아이스노바', '로켓점퍼', '블래스터짱', '갤럭시호크',
  '무지개슈터', '초코타이거', '윈터나이츠', '레이저스타'
];
