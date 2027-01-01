import type { LandscapeMode, LandscapeTheme } from '@tracker/shared';
import type {
  CompletionWaveEvent,
  TimeOfDayPhase,
  WorkLandscapeSignal,
} from '@/components/shell/ThemeProvider';

export interface LandscapeRenderConfig {
  theme: LandscapeTheme;
  mode: LandscapeMode;
  uiTheme: 'light' | 'dark';
  timeOfDay: TimeOfDayPhase;
  intensity: number; // 0..100
  particlesEnabled: boolean;
  productivityReactive: boolean;
  workSignal: WorkLandscapeSignal;
  completionWave: CompletionWaveEvent | null;
}

export function detectLocalTimePhase(date = new Date()): TimeOfDayPhase {
  const h = date.getHours();
  if (h >= 5 && h < 8) return 'early_morning';
  if (h >= 8 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 21) return 'evening';
  return 'night';
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  life: number;
}

interface Cloud {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
}

export interface LandscapeSceneState {
  particles: Particle[];
  clouds: Cloud[];
  stars: Star[];
}

export function createSceneState(countScale = 1): LandscapeSceneState {
  const pCount = Math.max(12, Math.round(34 * countScale));
  const particles: Particle[] = Array.from({ length: pCount }, (_, i) => ({
    x: (i * 0.2718 + Math.random() * 0.15) % 1,
    y: 0.18 + ((i * 0.193 + Math.random() * 0.22) % 0.72),
    vx: 0.008 + Math.random() * 0.016,
    vy: -0.006 + Math.random() * 0.012,
    size: 1.5 + Math.random() * 3.0,
    alpha: 0.22 + Math.random() * 0.55,
    phase: Math.random() * Math.PI * 2,
    life: 8 + Math.random() * 17,
  }));

  const clouds: Cloud[] = [
    { x: 0.05, y: 0.16, w: 0.36, h: 0.12, speed: 0.012, alpha: 0.42 },
    { x: 0.48, y: 0.24, w: 0.44, h: 0.14, speed: 0.008, alpha: 0.34 },
    { x: 0.78, y: 0.12, w: 0.30, h: 0.10, speed: 0.015, alpha: 0.38 },
    { x: 0.26, y: 0.31, w: 0.38, h: 0.11, speed: 0.010, alpha: 0.28 },
    { x: 0.65, y: 0.38, w: 0.40, h: 0.10, speed: 0.006, alpha: 0.24 },
  ];

  const starCount = Math.max(22, Math.round(58 * countScale));
  const stars: Star[] = Array.from({ length: starCount }, (_, i) => ({
    x: (i * 0.6180339 + Math.random() * 0.08) % 1,
    y: 0.04 + ((i * 0.381966 + Math.random() * 0.09) % 0.52),
    r: 0.8 + Math.random() * 1.6,
    phase: Math.random() * Math.PI * 2,
    speed: 0.9 + Math.random() * 1.8,
  }));

  return { particles, clouds, stars };
}

interface Palette {
  skyTop: string;
  skyMid: string;
  skyBot: string;
  far: string;
  mid: string;
  near: string;
  mist: string;
  particle: string;
  glow: string;
  sun: string;
}

const LIGHT_PALETTES: Record<LandscapeTheme, Palette> = {
  sage_hills: {
    skyTop: '#EDF4EE',
    skyMid: '#DCE9DE',
    skyBot: '#C9DFCE',
    far: '#9ABDA4',
    mid: '#6F997B',
    near: '#4C7458',
    mist: 'rgba(242, 249, 243, 0.58)',
    particle: 'rgba(255, 248, 200, 0.88)',
    glow: 'rgba(130, 198, 152, 0.28)',
    sun: 'rgba(255, 248, 224, 0.78)',
  },
  apricot_mountains: {
    skyTop: '#FBF2EB',
    skyMid: '#F4DFCF',
    skyBot: '#EBC8AF',
    far: '#D9A788',
    mid: '#B97B59',
    near: '#865239',
    mist: 'rgba(253, 243, 234, 0.56)',
    particle: 'rgba(255, 238, 210, 0.82)',
    glow: 'rgba(235, 168, 118, 0.26)',
    sun: 'rgba(255, 236, 204, 0.85)',
  },
  lavender_valleys: {
    skyTop: '#F4F1FA',
    skyMid: '#E3DCF4',
    skyBot: '#D1C7EA',
    far: '#A99CCC',
    mid: '#8273AC',
    near: '#5B4E82',
    mist: 'rgba(244, 240, 252, 0.62)',
    particle: 'rgba(246, 235, 255, 0.90)',
    glow: 'rgba(176, 156, 232, 0.30)',
    sun: 'rgba(249, 240, 255, 0.76)',
  },
  ocean: {
    skyTop: '#ECF4FA',
    skyMid: '#D4E7F5',
    skyBot: '#BAD8EE',
    far: '#81B1D4',
    mid: '#4C89B5',
    near: '#2B628C',
    mist: 'rgba(232, 245, 252, 0.56)',
    particle: 'rgba(240, 252, 255, 0.85)',
    glow: 'rgba(104, 182, 228, 0.28)',
    sun: 'rgba(255, 251, 232, 0.82)',
  },
  aurora: {
    skyTop: '#E4EEF6',
    skyMid: '#D3E6EE',
    skyBot: '#C5DDE8',
    far: '#6F98B0',
    mid: '#4B748F',
    near: '#2E5168',
    mist: 'rgba(224, 246, 240, 0.44)',
    particle: 'rgba(210, 255, 240, 0.86)',
    glow: 'rgba(92, 212, 182, 0.32)',
    sun: 'rgba(220, 250, 244, 0.72)',
  },
};

const DARK_PALETTES: Record<LandscapeTheme, Palette> = {
  sage_hills: {
    skyTop: '#0C120E',
    skyMid: '#132018',
    skyBot: '#1B2F23',
    far: '#284534',
    mid: '#1E3628',
    near: '#14241B',
    mist: 'rgba(130, 192, 152, 0.14)',
    particle: 'rgba(195, 242, 206, 0.78)',
    glow: 'rgba(82, 168, 118, 0.24)',
    sun: 'rgba(198, 238, 210, 0.16)',
  },
  apricot_mountains: {
    skyTop: '#140E0C',
    skyMid: '#241814',
    skyBot: '#36221A',
    far: '#573628',
    mid: '#3F251C',
    near: '#261611',
    mist: 'rgba(232, 168, 128, 0.13)',
    particle: 'rgba(255, 218, 178, 0.68)',
    glow: 'rgba(220, 134, 88, 0.22)',
    sun: 'rgba(255, 208, 168, 0.18)',
  },
  lavender_valleys: {
    skyTop: '#0F0D18',
    skyMid: '#1A162B',
    skyBot: '#292242',
    far: '#403668',
    mid: '#2E264D',
    near: '#1D1833',
    mist: 'rgba(192, 176, 242, 0.16)',
    particle: 'rgba(224, 210, 255, 0.78)',
    glow: 'rgba(148, 126, 224, 0.26)',
    sun: 'rgba(222, 210, 255, 0.16)',
  },
  ocean: {
    skyTop: '#08121A',
    skyMid: '#0F2233',
    skyBot: '#16354F',
    far: '#1F4B6E',
    mid: '#163B59',
    near: '#0C253A',
    mist: 'rgba(146, 208, 242, 0.14)',
    particle: 'rgba(210, 242, 255, 0.72)',
    glow: 'rgba(64, 158, 218, 0.24)',
    sun: 'rgba(202, 232, 255, 0.18)',
  },
  aurora: {
    skyTop: '#060A14',
    skyMid: '#0B1726',
    skyBot: '#0F2536',
    far: '#18374D',
    mid: '#11293B',
    near: '#0A1926',
    mist: 'rgba(92, 230, 198, 0.12)',
    particle: 'rgba(164, 255, 232, 0.85)',
    glow: 'rgba(72, 224, 188, 0.28)',
    sun: 'rgba(144, 248, 224, 0.14)',
  },
};

function timeOfDayTint(phase: TimeOfDayPhase, uiTheme: 'light' | 'dark'): { color: string; alpha: number } {
  const isDark = uiTheme === 'dark';
  switch (phase) {
    case 'early_morning':
      return { color: '#F2C6B0', alpha: isDark ? 0.08 : 0.20 };
    case 'morning':
      return { color: '#FFF6D8', alpha: isDark ? 0.05 : 0.16 };
    case 'afternoon':
      return { color: '#FFFFFF', alpha: 0 };
    case 'evening':
      return { color: '#E89B74', alpha: isDark ? 0.14 : 0.24 };
    case 'night':
      return { color: '#1B2248', alpha: isDark ? 0.22 : 0.14 };
  }
}

export function renderLandscapeFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  elapsedSec: number,
  config: LandscapeRenderConfig,
  scene: LandscapeSceneState
) {
  if (w <= 0 || h <= 0) return;
  const pal = (config.uiTheme === 'dark' ? DARK_PALETTES : LIGHT_PALETTES)[config.theme] ?? LIGHT_PALETTES.sage_hills;

  if (config.mode === 'disabled') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, config.uiTheme === 'dark' ? '#0e1014' : '#f7f7f5');
    grad.addColorStop(1, config.uiTheme === 'dark' ? '#13161d' : '#efefef');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  // Compute effective speed multiplier from mode, intensity slider, and work reactivity
  const intensityScale = Math.max(0.1, config.intensity / 75);
  let modeScale = config.mode === 'static' ? 0 : config.mode === 'subtle' ? 0.42 : 1.0;
  let particleScale = config.mode === 'static' ? 0 : config.mode === 'subtle' ? 0.45 : 1.0;

  if (config.productivityReactive) {
    if (config.workSignal === 'focusing') {
      modeScale *= 0.65;
      particleScale *= 0.4;
    } else if (config.workSignal === 'all_done') {
      modeScale *= 1.18;
      particleScale *= 1.3;
    }
  }

  const t = elapsedSec * modeScale * intensityScale;

  // ── LAYER 1: Evolving Sky Gradient + Ambient Time-of-Day Lighting ──
  const skyShiftX = Math.sin(t * 0.11) * w * 0.08;
  const skyShiftY = Math.cos(t * 0.08) * h * 0.05;
  const skyGrad = ctx.createLinearGradient(skyShiftX, 0, w - skyShiftX, h + skyShiftY);
  skyGrad.addColorStop(0, pal.skyTop);
  skyGrad.addColorStop(0.54, pal.skyMid);
  skyGrad.addColorStop(1, pal.skyBot);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle moving ambient orb in sky (sun/moon)
  const orbX = w * (0.56 + Math.sin(t * 0.07) * 0.14);
  const orbY = h * (0.24 + Math.cos(t * 0.05) * 0.05);
  const orbR = Math.max(w, h) * 0.24;
  const orbGrad = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, orbR);
  orbGrad.addColorStop(0, pal.sun);
  orbGrad.addColorStop(0.45, pal.glow);
  orbGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orbGrad;
  ctx.fillRect(0, 0, w, h);

  // Time-of-day color wash (subtle, never overrides explicit light/dark UI)
  const tod = timeOfDayTint(config.timeOfDay, config.uiTheme);
  if (tod.alpha > 0) {
    ctx.save();
    ctx.globalAlpha = tod.alpha;
    ctx.fillStyle = tod.color;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Stars (Aurora always; Night subtly across others)
  if (config.theme === 'aurora' || config.timeOfDay === 'night') {
    const baseStarAlpha = config.theme === 'aurora' ? (config.uiTheme === 'dark' ? 0.9 : 0.45) : 0.35;
    for (const s of scene.stars) {
      const twinkle = 0.45 + 0.55 * Math.sin(t * s.speed + s.phase);
      ctx.fillStyle = `rgba(255,255,255,${(baseStarAlpha * twinkle).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ── LAYER 2: Distant Scenery (Drifting Clouds + Aurora Ribbons) ──
  if (config.theme === 'aurora') {
    drawAuroraRibbons(ctx, w, h, t, config.uiTheme);
  } else {
    for (const c of scene.clouds) {
      const cx = (((c.x + t * c.speed) % 1.45) - 0.22) * w;
      const cy = c.y * h + Math.sin(t * 0.14 + c.x * 10) * h * 0.014;
      const rw = c.w * w * 0.5;
      const rh = c.h * h * 0.5;
      const cloudGrad = ctx.createRadialGradient(cx, cy, rw * 0.12, cx, cy, rw);
      cloudGrad.addColorStop(0, config.uiTheme === 'dark' ? `rgba(220,230,245,${(c.alpha * 0.24).toFixed(3)})` : `rgba(255,255,255,${(c.alpha * 1.15).toFixed(3)})`);
      cloudGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, rh / Math.max(1, rw));
      ctx.beginPath();
      ctx.arc(0, 0, rw, 0, Math.PI * 2);
      ctx.fillStyle = cloudGrad;
      ctx.fill();
      ctx.restore();
    }
  }

  // ── LAYER 3 & 4: Theme-Specific Midground + Foreground ──
  if (config.theme === 'ocean') {
    drawOcean(ctx, w, h, t, pal, config.uiTheme);
  } else if (config.theme === 'apricot_mountains') {
    drawMountains(ctx, w, h, t, pal, config.uiTheme);
  } else if (config.theme === 'lavender_valleys') {
    drawLavenderValleys(ctx, w, h, t, pal, config.uiTheme);
  } else if (config.theme === 'aurora') {
    drawAuroraHorizon(ctx, w, h, t, pal);
  } else {
    // sage_hills (Emerald Forest Hills)
    drawEmeraldHills(ctx, w, h, t, pal, config.uiTheme);
  }

  // ── LAYER 5: Atmospheric Particles ──
  if (config.particlesEnabled && particleScale > 0) {
    ctx.save();
    for (const p of scene.particles) {
      const px = ((p.x + t * p.vx * 1.4 + Math.sin(t * 0.32 + p.phase) * 0.03) % 1 + 1) % 1;
      const py = ((p.y + t * p.vy * 1.2 + Math.cos(t * 0.25 + p.phase) * 0.025) % 0.86 + 0.86) % 0.86 + 0.08;
      const fade = 0.4 + 0.6 * Math.sin(t * (0.45 + (p.phase % 0.4)) + p.phase);
      const a = Math.min(0.85, p.alpha * fade * particleScale * intensityScale);
      ctx.fillStyle = pal.particle.replace(/[\d.]+\)$/, `${a.toFixed(3)})`);
      ctx.beginPath();
      ctx.arc(px * w, py * h, p.size * (0.8 + 0.35 * fade), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ── LAYER 6: Ambient Lighting, Focus Together Accent & Completion Wave ──
  if (config.productivityReactive && config.workSignal === 'all_done') {
    const warm = ctx.createRadialGradient(w * 0.5, h * 0.35, 0, w * 0.5, h * 0.35, Math.max(w, h) * 0.65);
    const pulse = 0.14 + 0.06 * Math.sin(elapsedSec * 0.9);
    warm.addColorStop(0, `rgba(255, 224, 152, ${pulse.toFixed(3)})`);
    warm.addColorStop(1, 'rgba(255, 224, 152, 0)');
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, w, h);
  } else if (config.productivityReactive && config.workSignal === 'focus_together') {
    const ft = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.55);
    const pulse = 0.10 + 0.04 * Math.sin(elapsedSec * 1.1);
    ft.addColorStop(0, `rgba(115, 166, 232, ${pulse.toFixed(3)})`);
    ft.addColorStop(1, 'rgba(115, 166, 232, 0)');
    ctx.fillStyle = ft;
    ctx.fillRect(0, 0, w, h);
  }

  if (config.completionWave) {
    const ageSec = (performance.now() - config.completionWave.startedAt) / 1000;
    if (ageSec >= 0 && ageSec < 2.2) {
      const progress = ageSec / 2.2;
      const radius = progress * Math.hypot(w, h) * 0.92;
      const alpha = (1 - progress) * (config.uiTheme === 'dark' ? 0.24 : 0.34);
      const wx = config.completionWave.xRatio * w;
      const wy = config.completionWave.yRatio * h;
      const wg = ctx.createRadialGradient(wx, wy, Math.max(0, radius * 0.72), wx, wy, Math.max(1, radius));
      wg.addColorStop(0, 'rgba(255, 245, 210, 0)');
      wg.addColorStop(0.55, `rgba(142, 226, 178, ${alpha.toFixed(3)})`);
      wg.addColorStop(1, 'rgba(255, 245, 210, 0)');
      ctx.fillStyle = wg;
      ctx.fillRect(0, 0, w, h);
    }
  }
}

function drawMistBand(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  yFrac: number,
  thickness: number,
  speed: number,
  t: number,
  color: string,
  phase = 0
) {
  ctx.save();
  ctx.beginPath();
  const baseY = h * yFrac;
  ctx.moveTo(0, baseY + thickness);
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const x = frac * w;
    const y =
      baseY +
      Math.sin(frac * Math.PI * 2.5 + t * speed + phase) * (thickness * 0.36) +
      Math.cos(frac * Math.PI * 4 - t * speed * 0.6) * (thickness * 0.16);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, baseY + thickness * 1.9);
  ctx.lineTo(0, baseY + thickness * 1.9);
  ctx.closePath();

  const mg = ctx.createLinearGradient(0, baseY - thickness * 0.4, 0, baseY + thickness * 1.9);
  mg.addColorStop(0, 'rgba(255,255,255,0)');
  mg.addColorStop(0.45, color);
  mg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mg;
  ctx.fill();
  ctx.restore();
}

function drawWaveLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  yFrac: number,
  amp: number,
  freq: number,
  speed: number,
  t: number,
  fill: string,
  phase = 0
) {
  ctx.beginPath();
  ctx.moveTo(0, h);
  const steps = 42;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const y =
      h * yFrac +
      Math.sin(f * Math.PI * freq + t * speed + phase) * amp +
      Math.sin(f * Math.PI * (freq * 1.7) - t * speed * 0.55 + phase * 1.3) * (amp * 0.35);
    ctx.lineTo(f * w, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawEmeraldHills(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  pal: Palette,
  uiTheme: 'light' | 'dark'
) {
  // Moving shafts of sunlight (layer behind midground hills)
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const sx = w * (0.15 + i * 0.32 + Math.sin(t * 0.14 + i * 2.1) * 0.08);
    const beamW = w * 0.16;
    const alpha = (uiTheme === 'dark' ? 0.055 : 0.17) + Math.sin(t * 0.25 + i) * 0.03;
    const bg = ctx.createLinearGradient(sx, 0, sx + beamW * 0.8, h * 0.9);
    bg.addColorStop(0, `rgba(255, 250, 218, ${alpha.toFixed(3)})`);
    bg.addColorStop(1, 'rgba(255, 250, 218, 0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx + beamW, 0);
    ctx.lineTo(sx + beamW * 1.85, h);
    ctx.lineTo(sx + beamW * 0.55, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  drawWaveLayer(ctx, w, h, 0.62, h * 0.048, 2.2, 0.14, t, pal.far, 0.4);
  drawMistBand(ctx, w, h, 0.63, h * 0.09, 0.26, t, pal.mist, 0.5);
  drawWaveLayer(ctx, w, h, 0.72, h * 0.042, 2.8, -0.18, t, pal.mid, 1.8);
  drawMistBand(ctx, w, h, 0.76, h * 0.08, -0.22, t, pal.mist, 2.2);
  drawWaveLayer(ctx, w, h, 0.84, h * 0.032, 3.2, 0.24, t, pal.near, 3.1);

  // Subtle swaying foreground foliage silhouettes
  ctx.save();
  ctx.strokeStyle = pal.near;
  ctx.lineWidth = Math.max(1.5, w * 0.0022);
  ctx.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const bx = (i / 15) * w * 0.96 + w * 0.02;
    const bh = h * (0.06 + (i % 3) * 0.025);
    const sway = Math.sin(t * 0.85 + i * 0.9) * (w * 0.009);
    ctx.globalAlpha = 0.28 + (i % 2) * 0.12;
    ctx.beginPath();
    ctx.moveTo(bx, h);
    ctx.quadraticCurveTo(bx + sway * 0.5, h - bh * 0.55, bx + sway, h - bh);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLavenderValleys(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  pal: Palette,
  _uiTheme: 'light' | 'dark'
) {
  drawWaveLayer(ctx, w, h, 0.58, h * 0.055, 2.4, 0.10, t, pal.far, 0);
  drawMistBand(ctx, w, h, 0.60, h * 0.11, 0.34, t, pal.mist, 0.2);
  drawWaveLayer(ctx, w, h, 0.69, h * 0.048, 2.9, -0.15, t, pal.mid, 2.0);
  drawMistBand(ctx, w, h, 0.74, h * 0.10, -0.29, t, pal.mist, 1.4);
  drawWaveLayer(ctx, w, h, 0.83, h * 0.036, 3.4, 0.20, t, pal.near, 3.7);
  drawMistBand(ctx, w, h, 0.87, h * 0.08, 0.22, t, pal.mist, 2.8);
}

function drawMountains(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  pal: Palette,
  _uiTheme: 'light' | 'dark'
) {
  // Stationary alpine silhouettes with shifting atmospheric haze & moving clouds behind/across
  const drawRange = (pts: Array<[number, number]>, color: string) => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (const [x, y] of pts) ctx.lineTo(x * w, y * h);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };

  drawRange([[0, 0.70], [0.16, 0.44], [0.34, 0.62], [0.54, 0.38], [0.76, 0.61], [0.92, 0.46], [1, 0.66]], pal.far);
  drawMistBand(ctx, w, h, 0.57, h * 0.11, 0.25, t, pal.mist, 0.7);
  drawRange([[0, 0.78], [0.22, 0.54], [0.43, 0.70], [0.68, 0.49], [0.88, 0.71], [1, 0.64]], pal.mid);
  drawMistBand(ctx, w, h, 0.73, h * 0.09, -0.20, t, pal.mist, 2.1);
  drawRange([[0, 0.86], [0.28, 0.72], [0.58, 0.84], [0.82, 0.70], [1, 0.82]], pal.near);
}

function drawOcean(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  pal: Palette,
  uiTheme: 'light' | 'dark'
) {
  // Shimmering horizon reflection path
  const horizY = h * 0.54;
  ctx.save();
  const refGrad = ctx.createLinearGradient(0, horizY, 0, h);
  refGrad.addColorStop(0, uiTheme === 'dark' ? 'rgba(180, 224, 255, 0.20)' : 'rgba(255, 250, 224, 0.55)');
  refGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = refGrad;
  for (let i = 0; i < 8; i++) {
    const ry = horizY + (i / 8) * (h * 0.42);
    const rw = w * (0.08 + i * 0.045) * (0.85 + 0.25 * Math.sin(t * 1.4 + i * 1.3));
    const rx = w * 0.56 + Math.sin(t * 0.9 + i * 0.7) * w * 0.03 - rw * 0.5;
    ctx.fillRect(rx, ry, rw, Math.max(2, h * 0.009));
  }
  ctx.restore();

  // Independent multi-frequency rolling waves (6-18s periods)
  drawWaveLayer(ctx, w, h, 0.56, h * 0.022, 4.0, 0.48, t, pal.far, 0.2);
  drawMistBand(ctx, w, h, 0.57, h * 0.06, 0.30, t, pal.mist, 0.8);
  drawWaveLayer(ctx, w, h, 0.67, h * 0.030, 3.2, -0.68, t, pal.mid, 1.5);
  drawMistBand(ctx, w, h, 0.74, h * 0.06, -0.26, t, pal.mist, 2.0);
  drawWaveLayer(ctx, w, h, 0.81, h * 0.034, 2.6, 0.92, t, pal.near, 2.9);
}

function drawAuroraRibbons(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  uiTheme: 'light' | 'dark'
) {
  ctx.save();
  const ribbons = [
    { y: 0.24, amp: 0.07, speed: 0.42, c1: 'rgba(72, 224, 178, ', c2: 'rgba(84, 162, 232, ', phase: 0 },
    { y: 0.34, amp: 0.06, speed: -0.34, c1: 'rgba(138, 114, 238, ', c2: 'rgba(76, 214, 200, ', phase: 1.9 },
    { y: 0.19, amp: 0.05, speed: 0.28, c1: 'rgba(92, 232, 164, ', c2: 'rgba(146, 128, 240, ', phase: 3.4 },
  ];
  const alphaPeak = uiTheme === 'dark' ? 0.34 : 0.26;
  for (const r of ribbons) {
    ctx.beginPath();
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const y =
        h * r.y +
        Math.sin(f * Math.PI * 2.4 + t * r.speed + r.phase) * h * r.amp +
        Math.cos(f * Math.PI * 4.2 - t * r.speed * 0.65) * h * (r.amp * 0.45);
      if (i === 0) ctx.moveTo(0, y);
      else ctx.lineTo(f * w, y);
    }
    for (let i = steps; i >= 0; i--) {
      const f = i / steps;
      const y =
        h * (r.y + 0.26) +
        Math.sin(f * Math.PI * 2.4 + t * r.speed + r.phase + 0.6) * h * r.amp * 0.7;
      ctx.lineTo(f * w, y);
    }
    ctx.closePath();

    const g = ctx.createLinearGradient(0, h * (r.y - 0.1), w, h * (r.y + 0.3));
    g.addColorStop(0, `${r.c1}0)`);
    g.addColorStop(0.32, `${r.c1}${alphaPeak.toFixed(3)})`);
    g.addColorStop(0.68, `${r.c2}${(alphaPeak * 0.85).toFixed(3)})`);
    g.addColorStop(1, `${r.c2}0)`);
    ctx.fillStyle = g;
    ctx.fill();
  }
  ctx.restore();
}

function drawAuroraHorizon(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  pal: Palette
) {
  drawWaveLayer(ctx, w, h, 0.70, h * 0.04, 2.6, 0.06, t, pal.far, 0.3);
  drawMistBand(ctx, w, h, 0.74, h * 0.08, 0.18, t, pal.mist, 1.1);
  drawWaveLayer(ctx, w, h, 0.82, h * 0.032, 3.1, -0.08, t, pal.near, 2.4);
}
