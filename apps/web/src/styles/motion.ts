export const MOTION_DURATION = {
  instant: 0.07,
  press: 0.1,
  hover: 0.15,
  toggle: 0.19,
  odometerTick: 0.22,
  dropdown: 0.21,
  reorder: 0.3,
  drawer: 0.33,
  page: 0.32,
  carousel: 0.42,
  completion: 0.68,
  milestone: 1.0,
} as const;

export const MOTION_EASING = {
  standard: [0.2, 0, 0, 1] as const,
  entrance: [0.16, 1, 0.3, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
  expressive: [0.34, 1.4, 0.64, 1] as const,
  drawer: [0.32, 0.72, 0, 1] as const,
};

export type MotionIntensity = 'reduced' | 'standard' | 'expressive';

export const SPRINGS = {
  precise: { type: 'spring' as const, stiffness: 500, damping: 38, mass: 0.8 },
  snappy: { type: 'spring' as const, stiffness: 550, damping: 30, mass: 0.75 },
  elastic: { type: 'spring' as const, stiffness: 420, damping: 22, mass: 0.8 },
  expressive: { type: 'spring' as const, stiffness: 480, damping: 18, mass: 0.7 },
  heavy: { type: 'spring' as const, stiffness: 260, damping: 30, mass: 1.1 },
  celebratory: { type: 'spring' as const, stiffness: 450, damping: 15, mass: 0.75 },
} as const;

export const MOTION_SPRING = {
  snappy: SPRINGS.snappy,
  smooth: SPRINGS.heavy,
  expressive: SPRINGS.expressive,
  precise: SPRINGS.precise,
  elastic: SPRINGS.elastic,
  heavy: SPRINGS.heavy,
  celebratory: SPRINGS.celebratory,
} as const;

export const SQUASH_PRESETS = {
  button: {
    compressX: 1.025,
    compressY: 0.91,
    releaseX: 0.98,
    releaseY: 1.045,
    durationSec: 0.26,
  },
  icon: {
    compressX: 1.1,
    compressY: 0.84,
    releaseX: 0.93,
    releaseY: 1.12,
    durationSec: 0.28,
  },
  card: {
    compressX: 1.008,
    compressY: 0.975,
    releaseX: 0.995,
    releaseY: 1.015,
    durationSec: 0.24,
  },
  modal: {
    compressX: 1.006,
    compressY: 0.988,
    releaseX: 0.996,
    releaseY: 1.008,
    durationSec: 0.34,
  },
} as const;

export type SquashPresetKey = keyof typeof SQUASH_PRESETS;

export function getIntensityFactor(intensity: MotionIntensity): number {
  if (intensity === 'reduced') return 0;
  if (intensity === 'standard') return 0.55;
  return 1;
}

export function scaleSquashValue(targetScale: number, intensity: MotionIntensity): number {
  const factor = getIntensityFactor(intensity);
  return 1 + (targetScale - 1) * factor;
}

export const GESTURE_THRESHOLDS = {
  swipeLeftReveal: 24,
  swipeLeftActivate: 64,
  swipeLeftRubberLimit: 80,
  swipeRightSnap: 76,
  swipeRightMax: 220,
} as const;

export const ODOMETER_TIMING = {
  continuousTickMs: 210,
  percentageUpdateMs: 380,
  scoreRevealMs: 650,
  carryStaggerMs: 22,
} as const;

export const LOADING_MOTION = {
  pressMs: 80,
  skeletonDelayMs: 120,
  slowHintDelayMs: 2200,
  pageExitMs: 140,
  pageEnterMs: 280,
  skeletonExitMs: 140,
  contentRevealMs: 240,
  shimmerCycleMs: 1800,
  staggerMs: 40,
  maxStaggerMs: 150,
  hoverPrefetchMs: 95,
} as const;

export const NAV_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.8,
};

export const PAGE_TRANSITION_EASING = {
  enter: [0.22, 1, 0.36, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
};

/** Logarithmic rubber-band damping beyond limit */
export function applyRubberBand(offset: number, limit: number, factor = 0.26): number {
  const abs = Math.abs(offset);
  if (abs <= limit) return offset;
  const excess = abs - limit;
  const damped = limit + excess * factor;
  return offset < 0 ? -damped : damped;
}
