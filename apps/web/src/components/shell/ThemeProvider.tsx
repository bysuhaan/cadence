'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { LandscapeMode, LandscapeTheme } from '@tracker/shared';
import type { MotionIntensity } from '@/styles/motion';

export type Theme = 'light' | 'dark';
export type ThemeMode = 'light' | 'dark' | 'system';
export type { LandscapeMode };
export type TimeOfDayPhase = 'early_morning' | 'morning' | 'afternoon' | 'evening' | 'night';
export type WorkLandscapeSignal = 'idle' | 'focusing' | 'paused' | 'all_done' | 'focus_together';

export interface CompletionWaveEvent {
  id: number;
  xRatio: number;
  yRatio: number;
  startedAt: number;
}

interface ThemeContextValue {
  theme: Theme;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
  landscapeTheme: LandscapeTheme;
  setLandscapeTheme: (t: LandscapeTheme) => void;
  landscapeMode: LandscapeMode;
  setLandscapeMode: (m: LandscapeMode) => void;
  landscapeIntensity: number;
  setLandscapeIntensity: (v: number) => void;
  landscapeDayNightAuto: boolean;
  setLandscapeDayNightAuto: (v: boolean) => void;
  landscapeParticles: boolean;
  setLandscapeParticles: (v: boolean) => void;
  landscapeProductivityReactive: boolean;
  setLandscapeProductivityReactive: (v: boolean) => void;
  resetLandscapeDefaults: () => void;
  workLandscapeSignal: WorkLandscapeSignal;
  setWorkLandscapeSignal: (s: WorkLandscapeSignal) => void;
  completionWave: CompletionWaveEvent | null;
  triggerCompletionWave: (xRatio?: number, yRatio?: number) => void;
  reducedTransparency: boolean;
  setReducedTransparency: (v: boolean) => void;
  motionIntensity: MotionIntensity;
  setMotionIntensity: (v: MotionIntensity) => void;
  effectiveMotionIntensity: MotionIntensity;
  osReducedMotion: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  themeMode: 'light',
  setThemeMode: () => {},
  toggleTheme: () => {},
  setTheme: () => {},
  landscapeTheme: 'sage_hills',
  setLandscapeTheme: () => {},
  landscapeMode: 'dynamic',
  setLandscapeMode: () => {},
  landscapeIntensity: 75,
  setLandscapeIntensity: () => {},
  landscapeDayNightAuto: true,
  setLandscapeDayNightAuto: () => {},
  landscapeParticles: true,
  setLandscapeParticles: () => {},
  landscapeProductivityReactive: true,
  setLandscapeProductivityReactive: () => {},
  resetLandscapeDefaults: () => {},
  workLandscapeSignal: 'idle',
  setWorkLandscapeSignal: () => {},
  completionWave: null,
  triggerCompletionWave: () => {},
  reducedTransparency: false,
  setReducedTransparency: () => {},
  motionIntensity: 'expressive',
  setMotionIntensity: () => {},
  effectiveMotionIntensity: 'expressive',
  osReducedMotion: false,
});

const VALID_THEMES = new Set<LandscapeTheme>([
  'sage_hills',
  'apricot_mountains',
  'lavender_valleys',
  'ocean',
  'aurora',
]);
const VALID_MODES = new Set<LandscapeMode>(['static', 'subtle', 'dynamic', 'disabled']);

function resolveSystemTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyResolvedTheme(resolved: Theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.style.colorScheme = resolved;
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeMode, setThemeModeState] = useState<ThemeMode>('light');
  const [theme, setThemeState] = useState<Theme>('light');
  const [landscapeTheme, setLandscapeThemeState] = useState<LandscapeTheme>('sage_hills');
  const [landscapeMode, setLandscapeModeState] = useState<LandscapeMode>('dynamic');
  const [landscapeIntensity, setLandscapeIntensityState] = useState<number>(75);
  const [landscapeDayNightAuto, setLandscapeDayNightAutoState] = useState<boolean>(true);
  const [landscapeParticles, setLandscapeParticlesState] = useState<boolean>(true);
  const [landscapeProductivityReactive, setLandscapeProductivityReactiveState] = useState<boolean>(true);
  const [workLandscapeSignal, setWorkLandscapeSignal] = useState<WorkLandscapeSignal>('idle');
  const [completionWave, setCompletionWave] = useState<CompletionWaveEvent | null>(null);
  const [reducedTransparency, setReducedTransparencyState] = useState(false);
  const [motionIntensity, setMotionIntensityState] = useState<MotionIntensity>('expressive');
  const [osReducedMotion, setOsReducedMotion] = useState(false);

  useEffect(() => {
    const savedMode = window.localStorage.getItem('tracker_theme_mode') as ThemeMode | null;
    const legacyTheme = window.localStorage.getItem('tracker_theme') as Theme | null;
    const initialMode: ThemeMode =
      savedMode === 'light' || savedMode === 'dark' || savedMode === 'system'
        ? savedMode
        : legacyTheme === 'dark' || legacyTheme === 'light'
          ? legacyTheme
          : 'light';

    setThemeModeState(initialMode);
    const resolved = initialMode === 'system' ? resolveSystemTheme() : initialMode;
    setThemeState(resolved);
    applyResolvedTheme(resolved);

    const savedLandscape = window.localStorage.getItem('tracker_landscape_theme') as LandscapeTheme | null;
    if (savedLandscape && VALID_THEMES.has(savedLandscape)) {
      setLandscapeThemeState(savedLandscape);
    }

    const savedLandscapeMode = window.localStorage.getItem('tracker_landscape_mode') as LandscapeMode | null;
    if (savedLandscapeMode && VALID_MODES.has(savedLandscapeMode)) {
      setLandscapeModeState(savedLandscapeMode);
    }

    const savedIntensity = Number(window.localStorage.getItem('tracker_landscape_intensity'));
    if (Number.isFinite(savedIntensity) && savedIntensity >= 0 && savedIntensity <= 100) {
      setLandscapeIntensityState(Math.round(savedIntensity));
    }

    const savedAutoTod = window.localStorage.getItem('tracker_landscape_tod_auto');
    if (savedAutoTod === 'true' || savedAutoTod === 'false') {
      setLandscapeDayNightAutoState(savedAutoTod === 'true');
    }

    const savedParticles = window.localStorage.getItem('tracker_landscape_particles');
    if (savedParticles === 'true' || savedParticles === 'false') {
      setLandscapeParticlesState(savedParticles === 'true');
    }

    const savedReactive = window.localStorage.getItem('tracker_landscape_reactive');
    if (savedReactive === 'true' || savedReactive === 'false') {
      setLandscapeProductivityReactiveState(savedReactive === 'true');
    }

    const savedRT = window.localStorage.getItem('tracker_reduced_transparency') === 'true';
    setReducedTransparencyState(savedRT);
    document.documentElement.setAttribute('data-reduced-transparency', savedRT ? 'true' : 'false');

    const savedMotion = window.localStorage.getItem('tracker_motion_intensity') as MotionIntensity | null;
    if (savedMotion === 'reduced' || savedMotion === 'standard' || savedMotion === 'expressive') {
      setMotionIntensityState(savedMotion);
    }

    const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    setOsReducedMotion(mqMotion.matches);
    const onMotionChange = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    mqMotion.addEventListener('change', onMotionChange);

    const mqScheme = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
      const currentMode = window.localStorage.getItem('tracker_theme_mode');
      if (currentMode === 'system') {
        const nextResolved = mqScheme.matches ? 'dark' : 'light';
        setThemeState(nextResolved);
        applyResolvedTheme(nextResolved);
      }
    };
    mqScheme.addEventListener('change', onSchemeChange);

    return () => {
      mqMotion.removeEventListener('change', onMotionChange);
      mqScheme.removeEventListener('change', onSchemeChange);
    };
  }, []);

  const effectiveMotionIntensity: MotionIntensity = osReducedMotion ? 'reduced' : motionIntensity;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-motion-intensity', effectiveMotionIntensity);
      document.documentElement.setAttribute(
        'data-reduced-motion',
        effectiveMotionIntensity === 'reduced' ? 'true' : 'false'
      );
    }
  }, [effectiveMotionIntensity]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    const resolved = mode === 'system' ? resolveSystemTheme() : mode;
    setThemeState(resolved);
    applyResolvedTheme(resolved);
    window.localStorage.setItem('tracker_theme_mode', mode);
    window.localStorage.setItem('tracker_theme', resolved);
  }, []);

  const setTheme = useCallback((t: Theme) => {
    setThemeMode(t);
  }, [setThemeMode]);

  const toggleTheme = useCallback(() => {
    setThemeMode(theme === 'light' ? 'dark' : 'light');
  }, [setThemeMode, theme]);

  const setLandscapeTheme = useCallback((t: LandscapeTheme) => {
    if (!VALID_THEMES.has(t)) return;
    setLandscapeThemeState(t);
    window.localStorage.setItem('tracker_landscape_theme', t);
  }, []);

  const setLandscapeMode = useCallback((m: LandscapeMode) => {
    if (!VALID_MODES.has(m)) return;
    setLandscapeModeState(m);
    window.localStorage.setItem('tracker_landscape_mode', m);
  }, []);

  const setLandscapeIntensity = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(v)));
    setLandscapeIntensityState(clamped);
    window.localStorage.setItem('tracker_landscape_intensity', String(clamped));
  }, []);

  const setLandscapeDayNightAuto = useCallback((v: boolean) => {
    setLandscapeDayNightAutoState(v);
    window.localStorage.setItem('tracker_landscape_tod_auto', String(v));
  }, []);

  const setLandscapeParticles = useCallback((v: boolean) => {
    setLandscapeParticlesState(v);
    window.localStorage.setItem('tracker_landscape_particles', String(v));
  }, []);

  const setLandscapeProductivityReactive = useCallback((v: boolean) => {
    setLandscapeProductivityReactiveState(v);
    window.localStorage.setItem('tracker_landscape_reactive', String(v));
  }, []);

  const resetLandscapeDefaults = useCallback(() => {
    setLandscapeTheme('sage_hills');
    setLandscapeMode('dynamic');
    setLandscapeIntensity(75);
    setLandscapeDayNightAuto(true);
    setLandscapeParticles(true);
    setLandscapeProductivityReactive(true);
  }, [
    setLandscapeDayNightAuto,
    setLandscapeIntensity,
    setLandscapeMode,
    setLandscapeParticles,
    setLandscapeProductivityReactive,
    setLandscapeTheme,
  ]);

  const triggerCompletionWave = useCallback((xRatio = 0.4, yRatio = 0.35) => {
    setCompletionWave({
      id: Date.now(),
      xRatio: Math.max(0.05, Math.min(0.95, xRatio)),
      yRatio: Math.max(0.05, Math.min(0.95, yRatio)),
      startedAt: performance.now(),
    });
  }, []);

  const setReducedTransparency = useCallback((v: boolean) => {
    setReducedTransparencyState(v);
    document.documentElement.setAttribute('data-reduced-transparency', v ? 'true' : 'false');
    window.localStorage.setItem('tracker_reduced_transparency', v ? 'true' : 'false');
  }, []);

  const setMotionIntensity = useCallback((v: MotionIntensity) => {
    setMotionIntensityState(v);
    window.localStorage.setItem('tracker_motion_intensity', v);
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        themeMode,
        setThemeMode,
        toggleTheme,
        setTheme,
        landscapeTheme,
        setLandscapeTheme,
        landscapeMode,
        setLandscapeMode,
        landscapeIntensity,
        setLandscapeIntensity,
        landscapeDayNightAuto,
        setLandscapeDayNightAuto,
        landscapeParticles,
        setLandscapeParticles,
        landscapeProductivityReactive,
        setLandscapeProductivityReactive,
        resetLandscapeDefaults,
        workLandscapeSignal,
        setWorkLandscapeSignal,
        completionWave,
        triggerCompletionWave,
        reducedTransparency,
        setReducedTransparency,
        motionIntensity,
        setMotionIntensity,
        effectiveMotionIntensity,
        osReducedMotion,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function useMotionIntensity() {
  const { motionIntensity, setMotionIntensity, effectiveMotionIntensity, osReducedMotion } =
    useContext(ThemeContext);
  return {
    intensity: effectiveMotionIntensity,
    configuredIntensity: motionIntensity,
    setIntensity: setMotionIntensity,
    isReduced: effectiveMotionIntensity === 'reduced',
    osReducedMotion,
  };
}
