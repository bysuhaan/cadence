'use client';

import React, { useEffect, useRef } from 'react';
import type { LandscapeMode, LandscapeTheme } from '@tracker/shared';
import {
  useTheme,
  type TimeOfDayPhase,
  type WorkLandscapeSignal,
} from '@/components/shell/ThemeProvider';
import {
  createSceneState,
  detectLocalTimePhase,
  renderLandscapeFrame,
  type LandscapeRenderConfig,
} from './landscapeEngine';

interface AtmosphericCanvasProps {
  preview?: boolean;
  overrideTheme?: LandscapeTheme;
  overrideMode?: LandscapeMode;
  overrideIntensity?: number;
  overrideTimeOfDay?: 'auto' | TimeOfDayPhase;
  overrideParticles?: boolean;
  overrideProductivityReactive?: boolean;
  overrideWorkSignal?: WorkLandscapeSignal;
}

/**
 * Persistent 6-layer Living Landscape renderer backed by requestAnimationFrame (~30fps cap).
 * Used identically for BOTH the full-viewport shell backdrop AND the Settings live preview.
 */
export function AtmosphericCanvas({
  preview = false,
  overrideTheme,
  overrideMode,
  overrideIntensity,
  overrideTimeOfDay = 'auto',
  overrideParticles,
  overrideProductivityReactive,
  overrideWorkSignal,
}: AtmosphericCanvasProps) {
  const {
    theme: uiTheme,
    landscapeTheme,
    landscapeMode,
    landscapeIntensity,
    landscapeDayNightAuto,
    landscapeParticles,
    landscapeProductivityReactive,
    workLandscapeSignal,
    completionWave,
    osReducedMotion,
  } = useTheme();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef(createSceneState(preview ? 0.55 : 1));

  const effectiveTheme = overrideTheme ?? landscapeTheme;
  const effectiveMode = overrideMode ?? landscapeMode;
  const effectiveIntensity = overrideIntensity ?? landscapeIntensity;
  const effectiveParticles = overrideParticles ?? landscapeParticles;
  const effectiveReactive = overrideProductivityReactive ?? landscapeProductivityReactive;
  const effectiveWorkSignal = overrideWorkSignal ?? workLandscapeSignal;

  // Store latest config in ref so the rAF loop NEVER restarts on ordinary React rerenders
  const configRef = useRef<LandscapeRenderConfig>({
    theme: effectiveTheme,
    mode: effectiveMode,
    uiTheme,
    timeOfDay: 'afternoon',
    intensity: effectiveIntensity,
    particlesEnabled: effectiveParticles,
    productivityReactive: effectiveReactive,
    workSignal: effectiveWorkSignal,
    completionWave,
  });

  const resolvedTimeOfDay: TimeOfDayPhase =
    overrideTimeOfDay !== 'auto'
      ? overrideTimeOfDay
      : landscapeDayNightAuto
        ? detectLocalTimePhase()
        : uiTheme === 'dark'
          ? 'night'
          : 'afternoon';

  configRef.current = {
    theme: effectiveTheme,
    mode: effectiveMode,
    uiTheme,
    timeOfDay: resolvedTimeOfDay,
    intensity: effectiveIntensity,
    particlesEnabled: effectiveParticles,
    productivityReactive: effectiveReactive,
    workSignal: effectiveWorkSignal,
    completionWave,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = preview ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const nextW = Math.max(1, Math.round(rect.width * dpr));
      const nextH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    const drawStaticOnce = () => {
      resize();
      renderLandscapeFrame(ctx, canvas.width, canvas.height, 4.2, configRef.current, sceneRef.current);
    };

    if (effectiveMode === 'static' || effectiveMode === 'disabled') {
      drawStaticOnce();
    }
  }, [effectiveMode, effectiveTheme, uiTheme, preview, resolvedTimeOfDay, effectiveIntensity, effectiveParticles, effectiveReactive]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let disposed = false;
    let lastDrawMs = 0;
    const startMs = performance.now();
    const targetFrameMs = 1000 / 30; // Calm 30fps ambient budget

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = preview ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const nextW = Math.max(1, Math.round(rect.width * dpr));
      const nextH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    const drawStaticOnce = () => {
      resize();
      renderLandscapeFrame(ctx, canvas.width, canvas.height, 4.2, configRef.current, sceneRef.current);
    };

    const tick = (nowMs: number) => {
      if (disposed) return;
      const cfg = configRef.current;

      if (document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (nowMs - lastDrawMs >= targetFrameMs) {
        lastDrawMs = nowMs;
        resize();
        const elapsedSec = (nowMs - startMs) / 1000;
        const effectiveCfg: LandscapeRenderConfig =
          osReducedMotion && cfg.mode === 'dynamic'
            ? { ...cfg, mode: 'subtle' }
            : cfg;
        renderLandscapeFrame(ctx, canvas.width, canvas.height, elapsedSec, effectiveCfg, sceneRef.current);
      }

      if (cfg.mode !== 'static' && cfg.mode !== 'disabled') {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    drawStaticOnce();

    if (effectiveMode !== 'static' && effectiveMode !== 'disabled') {
      rafId = window.requestAnimationFrame(tick);
    }

    const onResize = () => drawStaticOnce();
    const onVisChange = () => {
      if (!document.hidden && configRef.current.mode !== 'static' && configRef.current.mode !== 'disabled') {
        lastDrawMs = 0;
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [effectiveMode, osReducedMotion, preview]);

  return (
    <div
      aria-hidden="true"
      data-landscape-theme={effectiveTheme}
      data-landscape-mode={effectiveMode}
      data-time-phase={resolvedTimeOfDay}
      data-work-signal={effectiveWorkSignal}
      className={`pointer-events-none ${preview ? 'absolute' : 'fixed'} inset-0 z-0 h-full w-full overflow-hidden transition-opacity duration-500`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" style={{ opacity: preview ? 1 : 0.84 }} />
    </div>
  );
}
