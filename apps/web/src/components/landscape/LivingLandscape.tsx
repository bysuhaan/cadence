'use client';

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { LandscapeTheme } from '@tracker/shared';
import { MOTION_EASING } from '@/styles/motion';

export type TimeOfDayPhase = 'morning' | 'afternoon' | 'evening' | 'night';
export type WorkLandscapeState =
  | 'dormant'
  | 'productive'
  | 'deep_focus'
  | 'paused'
  | 'idle'
  | 'completed'
  | 'all_completed';

export function detectTimeOfDay(date = new Date()): TimeOfDayPhase {
  const h = date.getHours();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 21) return 'evening';
  return 'night';
}

const THEME_PALETTES: Record<
  LandscapeTheme,
  {
    name: string;
    far: string;
    mid: string;
    near: string;
    skyMorning: [string, string];
    skyAfternoon: [string, string];
    skyEvening: [string, string];
    skyNight: [string, string];
  }
> = {
  sage_hills: {
    name: 'Sage Rolling Hills',
    far: '#9AB39E',
    mid: '#6D8F74',
    near: '#496850',
    skyMorning: ['#EEF3EC', '#DCE6DA'],
    skyAfternoon: ['#EFF3EE', '#E4ECE3'],
    skyEvening: ['#F5E8D7', '#DFC5AC'],
    skyNight: ['#1C2420', '#27332C'],
  },
  apricot_mountains: {
    name: 'Apricot Mountains',
    far: '#E3B89A',
    mid: '#C98A63',
    near: '#965A3B',
    skyMorning: ['#F8EFE7', '#EEDAC8'],
    skyAfternoon: ['#F6F0EA', '#EADFD5'],
    skyEvening: ['#F7DFCB', '#E4B18D'],
    skyNight: ['#241D1B', '#332724'],
  },
  lavender_valleys: {
    name: 'Lavender Valleys',
    far: '#B8B0CF',
    mid: '#8C81AC',
    near: '#625680',
    skyMorning: ['#F1EFF7', '#E2DDF0'],
    skyAfternoon: ['#F2F1F6', '#E5E3EE'],
    skyEvening: ['#F0E2E9', '#D6B8CE'],
    skyNight: ['#1E1D27', '#2B2838'],
  },
  ocean: {
    name: 'Ocean',
    far: '#81B1D4',
    mid: '#4C89B5',
    near: '#2B628C',
    skyMorning: ['#ECF4FA', '#D4E7F5'],
    skyAfternoon: ['#EEF5FA', '#D5E8F4'],
    skyEvening: ['#F2E0D6', '#A7C7DE'],
    skyNight: ['#0F2233', '#16354F'],
  },
  aurora: {
    name: 'Aurora',
    far: '#6F98B0',
    mid: '#4B748F',
    near: '#2E5168',
    skyMorning: ['#E4EEF6', '#D3E6EE'],
    skyAfternoon: ['#E4EEF6', '#C9E2E8'],
    skyEvening: ['#1D2E42', '#264752'],
    skyNight: ['#08121E', '#0F2536'],
  },
};

// Shared edge-horizon anchor y=62..64 across all 3 panels so they connect seamlessly in panorama mode
const TERRAIN_PATHS: Record<LandscapeTheme, { far: string; mid: string; near: string }> = {
  sage_hills: {
    far: 'M0,62 C65,42 135,44 205,58 C265,68 330,45 400,56 L400,120 L0,120 Z',
    mid: 'M0,74 C80,58 160,82 245,66 C310,54 355,68 400,64 L400,120 L0,120 Z',
    near: 'M0,92 C95,78 190,98 295,84 C340,78 372,82 400,80 L400,120 L0,120 Z',
  },
  apricot_mountains: {
    far: 'M0,56 L68,28 L138,54 L222,22 L305,56 L355,36 L400,58 L400,120 L0,120 Z',
    mid: 'M0,64 L92,44 L172,72 L262,40 L340,68 L400,62 L400,120 L0,120 Z',
    near: 'M0,80 L110,66 L215,92 L320,70 L400,82 L400,120 L0,120 Z',
  },
  lavender_valleys: {
    far: 'M0,58 C75,66 140,34 215,48 C280,60 335,38 400,60 L400,120 L0,120 Z',
    mid: 'M0,62 C70,74 145,52 230,68 C300,80 350,58 400,72 L400,120 L0,120 Z',
    near: 'M0,82 C90,94 185,72 285,88 C340,96 375,84 400,88 L400,120 L0,120 Z',
  },
  ocean: {
    far: 'M0,64 C65,58 135,70 205,62 C275,54 340,68 400,62 L400,120 L0,120 Z',
    mid: 'M0,74 C75,66 155,82 235,72 C305,64 355,78 400,74 L400,120 L0,120 Z',
    near: 'M0,88 C85,78 180,96 275,86 C335,80 375,88 400,84 L400,120 L0,120 Z',
  },
  aurora: {
    far: 'M0,68 C80,54 160,62 240,56 C320,50 365,64 400,60 L400,120 L0,120 Z',
    mid: 'M0,78 C95,64 195,82 295,68 C345,62 375,74 400,70 L400,120 L0,120 Z',
    near: 'M0,90 C90,82 185,96 285,86 C340,80 375,88 400,86 L400,120 L0,120 Z',
  },
};

interface LivingLandscapeProps {
  theme: LandscapeTheme;
  workState?: WorkLandscapeState;
  timeOfDay?: TimeOfDayPhase;
  mode?: 'dynamic' | 'static' | 'disabled';
  className?: string;
}

export function LivingLandscape({
  theme,
  workState = 'productive',
  timeOfDay,
  mode = 'dynamic',
  className = '',
}: LivingLandscapeProps) {
  const reducedMotion = useReducedMotion();
  if (mode === 'disabled') return null;

  const phase = timeOfDay ?? detectTimeOfDay();
  const palette = THEME_PALETTES[theme] ?? THEME_PALETTES.sage_hills;
  const paths = TERRAIN_PATHS[theme] ?? TERRAIN_PATHS.sage_hills;

  const skyPair =
    workState === 'all_completed'
      ? palette.skyEvening
      : phase === 'morning'
        ? palette.skyMorning
        : phase === 'afternoon'
          ? palette.skyAfternoon
          : phase === 'evening'
            ? palette.skyEvening
            : palette.skyNight;

  const animateActive =
    mode === 'dynamic' &&
    !reducedMotion &&
    (workState === 'productive' || workState === 'deep_focus');

  const isIdle = workState === 'idle';
  const isPaused = workState === 'paused' || workState === 'dormant';
  const gradId = `sky-${theme}-${phase}-${workState}`;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none overflow-hidden transition-[filter,opacity] duration-500 ${className}`}
      style={{
        filter: isIdle ? 'saturate(0.68)' : isPaused ? 'saturate(0.85)' : 'saturate(1)',
        ...(isPaused ? { opacity: 0.72 } : {}),
      }}
    >
      <svg
        viewBox="0 0 400 120"
        preserveAspectRatio="xMidYMax slice"
        className="h-full w-full"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skyPair[0]} />
            <stop offset="100%" stopColor={skyPair[1]} />
          </linearGradient>
        </defs>

        <rect width="400" height="120" fill={`url(#${gradId})`} />

        {/* Subtle celestial sun/moon */}
        {(workState === 'all_completed' || phase === 'morning' || phase === 'evening') && (
          <motion.g
            animate={animateActive ? { y: [0, -2, 0] } : { y: 0 }}
            transition={{ duration: 9, repeat: animateActive ? Infinity : 0, ease: 'easeInOut' }}
          >
            <circle
              cx={workState === 'all_completed' ? 310 : 88}
              cy={workState === 'all_completed' ? 36 : 30}
              r={workState === 'all_completed' ? 14 : 10}
              fill="#F6D5A9"
              opacity={0.72}
            />
          </motion.g>
        )}

        {phase === 'night' && workState !== 'all_completed' && (
          <g fill="#E8EAE3" opacity="0.55">
            <circle cx="72" cy="24" r="1.2" />
            <circle cx="156" cy="18" r="1" />
            <circle cx="242" cy="28" r="1.4" />
            <circle cx="326" cy="20" r="1.1" />
          </g>
        )}

        {/* Far Terrain */}
        <motion.g
          animate={animateActive ? { x: [0, 3, 0] } : { x: 0 }}
          transition={{ duration: 14, repeat: animateActive ? Infinity : 0, ease: 'easeInOut' }}
        >
          <path d={paths.far} fill={palette.far} opacity={0.55} />
        </motion.g>

        {/* Mid Terrain */}
        <motion.g
          animate={animateActive ? { x: [0, -3, 0] } : { x: 0 }}
          transition={{ duration: 11, repeat: animateActive ? Infinity : 0, ease: 'easeInOut' }}
        >
          <path d={paths.mid} fill={palette.mid} opacity={0.72} />
        </motion.g>

        {/* Near Terrain */}
        <motion.path
          d={paths.near}
          fill={palette.near}
          initial={false}
          animate={{ opacity: workState === 'completed' ? 0.96 : 0.9 }}
          transition={{ duration: 0.6, ease: MOTION_EASING.entrance }}
        />
      </svg>
    </div>
  );
}

export function TeamPanoramaBanner({
  themes,
  mode = 'dynamic',
}: {
  themes: [LandscapeTheme, LandscapeTheme, LandscapeTheme];
  mode?: 'dynamic' | 'static' | 'disabled';
}) {
  if (mode === 'disabled') return null;
  return (
    <motion.div
      initial={{ opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.98)' }}
      animate={{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }}
      transition={{ duration: 0.55, ease: MOTION_EASING.entrance }}
      className="relative overflow-hidden rounded-[var(--radius-surface)] border"
    >
      <div className="grid h-24 grid-cols-3">
        {themes.map((t, i) => (
          <LivingLandscape
            key={`${t}-${i}`}
            theme={t}
            workState="all_completed"
            timeOfDay="evening"
            mode={mode}
            className="h-full w-full"
          />
        ))}
      </div>
      <div className="absolute inset-0 flex items-center justify-center bg-black/15 px-4 text-center backdrop-blur-[1px]">
        <p className="rounded-full bg-[var(--surface-overlay)] px-4 py-1.5 text-[13px] font-medium text-[var(--text-primary)] shadow-sm">
          All three teammates delivered today — connected horizon unlocked
        </p>
      </div>
    </motion.div>
  );
}
