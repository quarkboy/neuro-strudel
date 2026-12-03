import type { VisualAccentColor, VisualPreset } from '../neuro/actions';
import type { LayerBlock } from '../strudel/layerManager';
import type { MusicalTelemetry } from '../strudel/telemetry';
import { AudioFrameAnalyzer, type AudioFrame } from './audioAnalyzer';

export interface VisualPalette {
  primary: string;
  secondary: string;
  tertiary: string;
  glow: string;
  bgTop: string;
  bgBottom: string;
  grid: string;
}

export const VISUAL_PALETTES: Record<VisualAccentColor, VisualPalette> = {
  magenta: {
    primary: '#ff2e97',
    secondary: '#00f5d4',
    tertiary: '#ffb703',
    glow: 'rgba(255, 46, 151, 0.55)',
    bgTop: '#0d0b1a',
    bgBottom: '#190f2b',
    grid: 'rgba(255, 46, 151, 0.35)',
  },
  cyan: {
    primary: '#00f5d4',
    secondary: '#8338ec',
    tertiary: '#ff2e97',
    glow: 'rgba(0, 245, 212, 0.5)',
    bgTop: '#08101c',
    bgBottom: '#0f1c2e',
    grid: 'rgba(0, 245, 212, 0.3)',
  },
  gold: {
    primary: '#ffb703',
    secondary: '#ff2e97',
    tertiary: '#00f5d4',
    glow: 'rgba(255, 183, 3, 0.5)',
    bgTop: '#141019',
    bgBottom: '#241824',
    grid: 'rgba(255, 183, 3, 0.32)',
  },
  violet: {
    primary: '#a855f7',
    secondary: '#00f5d4',
    tertiary: '#ff2e97',
    glow: 'rgba(168, 85, 247, 0.55)',
    bgTop: '#0d0b1c',
    bgBottom: '#1c1233',
    grid: 'rgba(168, 85, 247, 0.35)',
  },
};

export interface VisualizerRenderState {
  preset: VisualPreset;
  accentColor: VisualAccentColor;
  isPlaying: boolean;
  bpm: number;
  layers: LayerBlock[];
  telemetry: MusicalTelemetry | null;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  tone: 0 | 1 | 2;
}

interface ShockwaveRing {
  active: boolean;
  radius: number;
  maxRadius: number;
  alpha: number;
  tone: 0 | 1;
}

const PARTICLE_COUNT = 72;
const RING_COUNT = 6;

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha)).toFixed(3);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * 60fps Canvas2D multi-preset audio visualizer with pre-allocated particle/ring pools.
 */
export class VisualizerEngine {
  private readonly analyzer = new AudioFrameAnalyzer(2048);
  private readonly particles: Particle[];
  private readonly rings: ShockwaveRing[];

  private lastNowMs = 0;
  private elapsedSec = 0;
  private gridPhase = 0;
  private impulse = 0;
  private rngState = 0x9e3779b9;

  constructor() {
    this.particles = Array.from({ length: PARTICLE_COUNT }, () => ({
      x: this.rand(),
      y: this.rand(),
      vx: (this.rand() - 0.5) * 0.04,
      vy: -0.04 - this.rand() * 0.12,
      size: 1.2 + this.rand() * 2.4,
      alpha: 0.25 + this.rand() * 0.6,
      life: this.rand() * 4,
      maxLife: 2 + this.rand() * 3,
      tone: (Math.floor(this.rand() * 3) % 3) as 0 | 1 | 2,
    }));

    this.rings = Array.from({ length: RING_COUNT }, () => ({
      active: false,
      radius: 0,
      maxRadius: 1,
      alpha: 0,
      tone: 0,
    }));
  }

  triggerImpulse(strength = 0.85): void {
    const s = Math.max(0.1, Math.min(1.5, strength));
    this.impulse = Math.min(1.2, Math.max(this.impulse, s));
    this.spawnRing(0);

    // Energize a subset of particles upward
    let boosted = 0;
    for (let i = 0; i < this.particles.length && boosted < 14; i++) {
      const p = this.particles[i];
      p.vy -= 0.08 * s;
      p.alpha = Math.min(1, p.alpha + 0.35);
      boosted++;
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    analyser: AnalyserNode | null,
    state: VisualizerRenderState,
    nowMs: number,
  ): void {
    if (width <= 0 || height <= 0) return;

    const dtSec = this.lastNowMs > 0 ? Math.max(0.001, Math.min(0.05, (nowMs - this.lastNowMs) / 1000)) : 1 / 60;
    this.lastNowMs = nowMs;
    this.elapsedSec += dtSec;

    const frame = this.analyzer.sample(analyser, nowMs, state.isPlaying);
    const palette = VISUAL_PALETTES[state.accentColor] ?? VISUAL_PALETTES.magenta;

    const tempoScale = Math.max(0.5, Math.min(2.2, (state.bpm || 120) / 120));
    this.gridPhase = (this.gridPhase + dtSec * tempoScale * (0.65 + frame.bass * 1.45)) % 1;
    this.impulse = Math.max(0, this.impulse * Math.exp(-dtSec * 4.2));

    if (frame.beatPulse) {
      this.spawnRing(1);
    }

    this.updateParticles(dtSec, frame, tempoScale);
    this.updateRings(dtSec, Math.min(width, height) * 0.55);

    switch (state.preset) {
      case 'orbital':
        this.renderOrbital(ctx, width, height, frame, palette, state);
        break;
      case 'ribbon':
        this.renderRibbon(ctx, width, height, frame, palette);
        break;
      case 'minimal':
        this.renderMinimal(ctx, width, height, frame, palette);
        break;
      case 'cyber':
      default:
        this.renderCyber(ctx, width, height, frame, palette);
        break;
    }
  }

  private rand(): number {
    // Lightweight deterministic PRNG to avoid allocation & flaky snapshots
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }

  private spawnRing(tone: 0 | 1): void {
    let slot = this.rings.find((r) => !r.active);
    if (!slot) {
      slot = this.rings[0];
    }
    slot.active = true;
    slot.radius = 0.04;
    slot.maxRadius = 1;
    slot.alpha = 0.85;
    slot.tone = tone;
  }

  private updateRings(dtSec: number, scalePx: number): void {
    void scalePx;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.radius += dtSec * 1.15;
      r.alpha = Math.max(0, 1 - r.radius);
      if (r.radius >= 1 || r.alpha <= 0.01) {
        r.active = false;
      }
    }
  }

  private updateParticles(dtSec: number, frame: AudioFrame, tempoScale: number): void {
    const speedBoost = 1 + frame.bass * 1.8 + frame.beatEnergy * 1.2 + this.impulse;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dtSec;
      p.x += p.vx * dtSec * speedBoost * tempoScale;
      p.y += p.vy * dtSec * speedBoost * tempoScale;

      if (p.y < -0.05 || p.x < -0.05 || p.x > 1.05 || p.life > p.maxLife) {
        p.x = this.rand();
        p.y = 1.02;
        p.vx = (this.rand() - 0.5) * 0.05;
        p.vy = -0.05 - this.rand() * 0.14;
        p.life = 0;
        p.maxLife = 2.2 + this.rand() * 3.5;
        p.alpha = 0.25 + this.rand() * 0.55 + frame.high * 0.3;
      }
    }
  }

  private drawBackdrop(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    palette: VisualPalette,
    energy: number,
  ): void {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, palette.bgTop);
    bg.addColorStop(1, palette.bgBottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const glowR = Math.max(w, h) * (0.48 + energy * 0.14);
    const rad = ctx.createRadialGradient(w * 0.5, h * 0.52, 0, w * 0.5, h * 0.52, glowR);
    rad.addColorStop(0, hexWithAlpha(palette.primary, 0.16 + energy * 0.18));
    rad.addColorStop(0.55, hexWithAlpha(palette.secondary, 0.06 + energy * 0.07));
    rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);
  }

  private renderCyber(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: VisualPalette,
  ): void {
    const energy = Math.min(1, frame.rms * 1.4 + frame.beatEnergy * 0.35 + this.impulse * 0.4);
    this.drawBackdrop(ctx, w, h, palette, energy);

    const horizonY = h * 0.56;

    // 1. Retro Horizon Sun with scanline slices
    const sunRadius = Math.min(w, h) * (0.21 + frame.bass * 0.04 + frame.beatEnergy * 0.03 + this.impulse * 0.025);
    const sunGrad = ctx.createLinearGradient(0, horizonY - sunRadius, 0, horizonY);
    sunGrad.addColorStop(0, palette.tertiary);
    sunGrad.addColorStop(0.5, palette.primary);
    sunGrad.addColorStop(1, hexWithAlpha(palette.secondary, 0.65));

    ctx.save();
    ctx.beginPath();
    ctx.arc(w * 0.5, horizonY - sunRadius * 0.18, sunRadius, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = sunGrad;
    ctx.fill();

    // Scanline cutouts near bottom of sun
    ctx.fillStyle = palette.bgTop;
    for (let s = 1; s <= 4; s++) {
      const sliceY = horizonY - sunRadius * (0.14 * s);
      const sliceH = Math.max(1.5, sunRadius * 0.025 * (5 - s) * 0.5);
      ctx.fillRect(w * 0.5 - sunRadius - 2, sliceY, sunRadius * 2 + 4, sliceH);
    }
    ctx.restore();

    // 2. 3D Perspective Grid Floor
    ctx.save();
    ctx.strokeStyle = hexWithAlpha(palette.primary, 0.25 + frame.bass * 0.25);
    ctx.lineWidth = 1;
    const vanishX = w * 0.5;
    const rays = 18;
    for (let i = -rays; i <= rays; i++) {
      const spreadX = vanishX + i * (w / rays) * 1.75;
      ctx.beginPath();
      ctx.moveTo(vanishX + i * 6, horizonY);
      ctx.lineTo(spreadX, h);
      ctx.stroke();
    }

    const rowCount = 10;
    for (let r = 0; r < rowCount; r++) {
      const t = (r + this.gridPhase) / rowCount;
      const y = horizonY + Math.pow(t, 2.05) * (h - horizonY);
      ctx.strokeStyle = hexWithAlpha(palette.secondary, 0.12 + t * 0.32 + frame.beatEnergy * 0.12);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Shockwave Rings on Beat / Neuro Impulse
    const maxRingPx = Math.min(w, h) * 0.52;
    for (let i = 0; i < this.rings.length; i++) {
      const ring = this.rings[i];
      if (!ring.active) continue;
      const color = ring.tone === 0 ? palette.secondary : palette.primary;
      ctx.strokeStyle = hexWithAlpha(color, ring.alpha * 0.6);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(w * 0.5, horizonY, ring.radius * maxRingPx, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4. Mirrored 64-bar Spectrum rising from Horizon
    const bars = frame.bars;
    const peaks = frame.peaks;
    const count = bars.length;
    const slotW = w / count;
    const barW = Math.max(2, slotW * 0.64);
    const maxUp = horizonY * 0.72;
    const maxDown = (h - horizonY) * 0.45;

    for (let i = 0; i < count; i++) {
      const val = frame.isActive
        ? bars[i]
        : 0.04 + 0.03 * Math.sin(this.elapsedSec * 2.1 + i * 0.25);
      const peakVal = frame.isActive ? peaks[i] : val;
      const x = i * slotW + (slotW - barW) * 0.5;
      const upH = Math.max(2, val * maxUp);
      const downH = Math.max(1, val * maxDown);

      const barGrad = ctx.createLinearGradient(0, horizonY - upH, 0, horizonY + downH);
      barGrad.addColorStop(0, palette.secondary);
      barGrad.addColorStop(0.55, palette.primary);
      barGrad.addColorStop(1, hexWithAlpha(palette.primary, 0.15));
      ctx.fillStyle = barGrad;
      ctx.fillRect(x, horizonY - upH, barW, upH);

      ctx.fillStyle = hexWithAlpha(palette.secondary, 0.22);
      ctx.fillRect(x, horizonY + 1, barW, downH);

      const capY = horizonY - Math.max(upH, peakVal * maxUp) - 3;
      ctx.fillStyle = palette.tertiary;
      ctx.fillRect(x, capY, barW, 2);
    }

    // 5. Oscilloscope Wave across Horizon
    this.drawWaveformTrace(
      ctx,
      w,
      horizonY,
      h * 0.16,
      frame,
      palette.secondary,
      2,
      this.elapsedSec,
    );

    // 6. Floating Neon Sparks
    this.drawParticles(ctx, w, h, palette, 0.75 + frame.high * 0.5);
  }

  private renderOrbital(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: VisualPalette,
    state: VisualizerRenderState,
  ): void {
    const energy = Math.min(1, frame.rms * 1.3 + frame.beatEnergy * 0.35 + this.impulse * 0.4);
    this.drawBackdrop(ctx, w, h, palette, energy);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const baseR = minDim * (0.21 + frame.subBass * 0.04 + frame.beatEnergy * 0.025 + this.impulse * 0.02);

    // Starfield particles
    this.drawParticles(ctx, w, h, palette, 0.55 + frame.high * 0.45);

    // Radial 64-bar FFT Halo
    const bars = frame.bars;
    const count = bars.length;
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 - Math.PI * 0.5 + this.elapsedSec * 0.12;
      const amp = frame.isActive
        ? bars[i]
        : 0.06 + 0.04 * Math.sin(this.elapsedSec * 2 + i * 0.3);
      const barLen = minDim * (0.03 + amp * 0.2);

      const x0 = cx + Math.cos(angle) * (baseR + 4);
      const y0 = cy + Math.sin(angle) * (baseR + 4);
      const x1 = cx + Math.cos(angle) * (baseR + 4 + barLen);
      const y1 = cy + Math.sin(angle) * (baseR + 4 + barLen);

      ctx.strokeStyle = i % 2 === 0 ? hexWithAlpha(palette.secondary, 0.85) : hexWithAlpha(palette.primary, 0.85);
      ctx.lineWidth = Math.max(2, (minDim / 180) * 1.4);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();

    // Inner Polar Waveform Ring
    const td = frame.timeDomainData;
    const points = 96;
    ctx.save();
    ctx.strokeStyle = palette.secondary;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const t = i / points;
      const angle = t * Math.PI * 2;
      const sampleIdx = Math.floor((i % points) * (td.length / points));
      const raw = frame.isActive
        ? td[sampleIdx]
        : 0.03 * Math.sin(angle * 4 + this.elapsedSec * 3);
      const r = baseR * 0.82 + raw * minDim * 0.09;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // Pulsing Core Orb
    const coreR = baseR * (0.36 + frame.beatEnergy * 0.1 + this.impulse * 0.08);
    const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.35, palette.secondary);
    coreGrad.addColorStop(0.75, hexWithAlpha(palette.primary, 0.55));
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // Shockwave Rings
    for (let i = 0; i < this.rings.length; i++) {
      const ring = this.rings[i];
      if (!ring.active) continue;
      ctx.strokeStyle = hexWithAlpha(palette.primary, ring.alpha * 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + ring.radius * minDim * 0.32, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Orbiting Layer Satellites
    const layers = state.layers;
    const telemetryByName = new Map(state.telemetry?.layers.map((l) => [l.name, l]) ?? []);
    const orbitBaseR = minDim * 0.36;

    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      const tInfo = telemetryByName.get(layer.name);
      const evDensity = Math.max(1, tInfo?.eventsPerCycle ?? 4);
      const isMuted = layer.state === 'muted';
      const isSolo = layer.state === 'solo';
      const isVocal = layer.name.toLowerCase().startsWith('vocal');

      const speed = (0.35 + Math.min(2.0, evDensity * 0.06)) * (i % 2 === 0 ? 1 : -1);
      const ringR = orbitBaseR + (i % 3) * (minDim * 0.055);
      const angle = (i / Math.max(1, layers.length)) * Math.PI * 2 + this.elapsedSec * speed;

      const sx = cx + Math.cos(angle) * ringR;
      const sy = cy + Math.sin(angle) * ringR;

      // Orbit path ring
      ctx.strokeStyle = hexWithAlpha(palette.grid, isMuted ? 0.08 : 0.18);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      const nodeR = isVocal ? 7 + frame.mid * 4 : 5 + frame.bass * 2.5;
      const nodeColor = isSolo
        ? '#ffb703'
        : isVocal
          ? palette.secondary
          : palette.primary;

      ctx.save();
      ctx.globalAlpha = isMuted ? 0.35 : 0.95;
      if (isVocal) {
        ctx.strokeStyle = hexWithAlpha(palette.secondary, 0.7);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, nodeR + 4 + frame.mid * 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = nodeColor;
      ctx.beginPath();
      ctx.arc(sx, sy, nodeR, 0, Math.PI * 2);
      ctx.fill();

      if (h >= 240) {
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillStyle = isMuted ? 'rgba(238, 240, 255, 0.45)' : 'rgba(238, 240, 255, 0.9)';
        ctx.fillText(layer.name, sx + nodeR + 6, sy + 4);
      }
      ctx.restore();
    }
  }

  private renderRibbon(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: VisualPalette,
  ): void {
    const energy = Math.min(1, frame.rms * 1.4 + frame.beatEnergy * 0.3 + this.impulse * 0.35);
    this.drawBackdrop(ctx, w, h, palette, energy);

    const baseY = h * 0.56;
    const layers = [
      {
        color: palette.tertiary,
        ampScale: h * (0.2 + frame.subBass * 0.22),
        yOffset: -h * 0.05,
        phase: this.elapsedSec * 1.1,
        alpha: 0.42,
        width: 2,
      },
      {
        color: palette.primary,
        ampScale: h * (0.24 + frame.mid * 0.24 + frame.beatEnergy * 0.08),
        yOffset: 0,
        phase: this.elapsedSec * 1.5 + 1.4,
        alpha: 0.72,
        width: 2.5,
      },
      {
        color: palette.secondary,
        ampScale: h * (0.18 + frame.high * 0.22),
        yOffset: h * 0.05,
        phase: this.elapsedSec * 2.1 + 2.8,
        alpha: 0.85,
        width: 2,
      },
    ];

    const td = frame.timeDomainData;
    const stepCount = 96;

    for (let l = 0; l < layers.length; l++) {
      const cfg = layers[l];
      const yAnchor = baseY + cfg.yOffset;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= stepCount; i++) {
        const u = i / stepCount;
        const x = u * w;
        const sampleIdx = Math.min(td.length - 1, Math.floor(u * (td.length - 1)));
        const envelope = Math.sin(u * Math.PI); // Taper edges smoothly
        const wave = frame.isActive
          ? td[sampleIdx] * 0.8 + 0.2 * Math.sin(u * Math.PI * 4 + cfg.phase)
          : 0.18 * Math.sin(u * Math.PI * (3 + l) + cfg.phase);
        const y = yAnchor + wave * cfg.ampScale * (0.35 + 0.65 * envelope);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.strokeStyle = hexWithAlpha(cfg.color, cfg.alpha);
      ctx.lineWidth = cfg.width;
      ctx.stroke();

      // Translucent area fill below aurora ribbon
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      const fillGrad = ctx.createLinearGradient(0, yAnchor - cfg.ampScale * 0.5, 0, h);
      fillGrad.addColorStop(0, hexWithAlpha(cfg.color, 0.24));
      fillGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = fillGrad;
      ctx.fill();
      ctx.restore();
    }

    this.drawParticles(ctx, w, h, palette, 0.8 + frame.high * 0.45);
  }

  private renderMinimal(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: VisualPalette,
  ): void {
    const energy = Math.min(1, frame.rms * 1.1 + frame.beatEnergy * 0.25 + this.impulse * 0.3);
    this.drawBackdrop(ctx, w, h, palette, energy * 0.7);

    // Subtle bottom translucent spectrum floor
    const bars = frame.bars;
    const count = bars.length;
    const slotW = w / count;
    const maxFloorH = h * 0.24;
    ctx.fillStyle = hexWithAlpha(palette.primary, 0.26);
    for (let i = 0; i < count; i++) {
      const val = frame.isActive ? bars[i] : 0.03;
      const barH = val * maxFloorH;
      ctx.fillRect(i * slotW + 1, h - barH, Math.max(1, slotW - 2), barH);
    }

    // Center precision oscilloscope
    this.drawWaveformTrace(
      ctx,
      w,
      h * 0.5,
      h * 0.26,
      frame,
      palette.secondary,
      2.2,
      this.elapsedSec,
    );
  }

  private drawWaveformTrace(
    ctx: CanvasRenderingContext2D,
    w: number,
    centerY: number,
    ampPx: number,
    frame: AudioFrame,
    color: string,
    lineWidth: number,
    elapsedSec: number,
  ): void {
    const td = frame.timeDomainData;
    const samples = 128;

    ctx.save();
    ctx.strokeStyle = hexWithAlpha(color, 0.9);
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const x = u * w;
      const idx = Math.min(td.length - 1, Math.floor(u * (td.length - 1)));
      const val = frame.isActive
        ? td[idx]
        : 0.08 * Math.sin(u * Math.PI * 4 + elapsedSec * 2.2) * Math.sin(u * Math.PI);
      const y = centerY + val * ampPx;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    palette: VisualPalette,
    alphaMul: number,
  ): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const color =
        p.tone === 0 ? palette.primary : p.tone === 1 ? palette.secondary : palette.tertiary;
      ctx.fillStyle = hexWithAlpha(color, p.alpha * alphaMul);
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
