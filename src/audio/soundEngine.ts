import type { ArenaId } from '../types';

/**
 * Punchy Arcade Web Audio SFX Synthesizer + Curated BGM Player.
 * Zero latency shooting/hit/jump/dash sounds tuned for maximum FPS game-feel!
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private volume = 0.7;
  private currentArena: ArenaId | null = null;

  public unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
    if (this.bgmAudio) this.bgmAudio.volume = this.volume * 0.24;
  }

  public playBgm(arena: ArenaId) {
    if (this.currentArena === arena && this.bgmAudio && !this.bgmAudio.paused) return;
    this.stopBgm();
    this.currentArena = arena;
    const src =
      arena === 'city'
        ? './assets/snd/bgm_city.mp3'
        : arena === 'snow'
          ? './assets/snd/bgm_snow.mp3'
          : './assets/snd/bgm_control.mp3';
    const audio = new Audio(src);
    audio.loop = true;
    audio.volume = this.volume * 0.24;
    audio.play().catch(() => {});
    this.bgmAudio = audio;
  }

  public stopBgm() {
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.src = '';
      this.bgmAudio = null;
    }
    this.currentArena = null;
  }

  private ensure(): { ctx: AudioContext; out: GainNode } | null {
    this.unlock();
    if (!this.ctx || !this.masterGain) return null;
    return { ctx: this.ctx, out: this.masterGain };
  }

  public playShoot(weaponId: number) {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;

    if (weaponId === 0) {
      // Pulse Blaster: crisp neon pew + sub punch
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(170, now + 0.09);
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.1);
    } else if (weaponId === 1) {
      // Scatter Shotgun: heavy noise burst + bass thump
      this.noiseBurst(ctx, out, now, 0.18, 1200, 0.38);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);
      g.gain.setValueAtTime(0.45, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.21);
    } else if (weaponId === 2) {
      // Rail Sniper: hyper-bright magnetic crack + resonant tail
      this.noiseBurst(ctx, out, now, 0.14, 3400, 0.28);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1650, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.26);
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.3);
    } else {
      // Bouncy Launcher: bubbly pneumatic thump!
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.22);
      g.gain.setValueAtTime(0.42, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.25);
    }
  }

  public playHit(headshot: boolean) {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = headshot ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(headshot ? 1560 : 780, now);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 2340 : 420, now + 0.075);
    g.gain.setValueAtTime(headshot ? 0.34 : 0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playKill() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playExplosion() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    this.noiseBurst(ctx, out, now, 0.38, 650, 0.45);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.36);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  public playJumpPad() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.24);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playDash() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    this.noiseBurst(ctx, out, now, 0.16, 2200, 0.22);
  }

  public playReload() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    [380, 620].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.08);
    });
  }

  public playPickup() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    [587, 880].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.07;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.24, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  public playHurt() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.14);
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playUltimate() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      const t = now + i * 0.06;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  public playJetpack() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    this.noiseBurst(ctx, out, now, 0.22, 1600, 0.2);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.18);
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playStep() {
    const a = this.ensure();
    if (!a) return;
    const { ctx, out } = a;
    const now = ctx.currentTime;
    this.noiseBurst(ctx, out, now, 0.045, 520, 0.08);
  }

  private noiseBurst(
    ctx: AudioContext,
    out: GainNode,
    startTime: number,
    duration: number,
    cutoffHz: number,
    gainLevel: number
  ) {
    const bufLen = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoffHz;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainLevel, startTime);
    g.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
    src.connect(filter).connect(g).connect(out);
    src.start(startTime);
  }
}
