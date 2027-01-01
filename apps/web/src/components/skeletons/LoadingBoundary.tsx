'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { resolveLoadingMode } from '@/lib/loadingState.mjs';
import { LOADING_MOTION, PAGE_TRANSITION_EASING } from '@/styles/motion';

/**
 * Delays showing a skeleton by `delayMs` (~120ms) so fast cached/network hits
 * transition cleanly without any flash of placeholders.
 */
export function DelayedSkeleton({
  active,
  delayMs = LOADING_MOTION.skeletonDelayMs,
  children,
}: {
  active: boolean;
  delayMs?: number;
  children: (opts: { paused: boolean }) => React.ReactNode;
}) {
  const [visible, setVisible] = useState(delayMs <= 0 && active);
  const [tabHidden, setTabHidden] = useState(false);

  useEffect(() => {
    const syncVisibility = () =>
      setTabHidden(typeof document !== 'undefined' && document.visibilityState === 'hidden');
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, []);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);

  if (!active || !visible) return null;
  return <>{children({ paused: tabHidden })}</>;
}

/**
 * Coordinates content reveal after loading completes:
 * subtle 4px vertical settle + opacity 200-260ms, capped stagger <= 150ms.
 */
export function ContentReveal({
  children,
  staggerIndex = 0,
  skipAnimation = false,
  className,
}: {
  children: React.ReactNode;
  staggerIndex?: number;
  skipAnimation?: boolean;
  className?: string;
}) {
  const reducedMotion = useReducedMotion();

  if (reducedMotion || skipAnimation) {
    return <div className={className}>{children}</div>;
  }

  const delaySec =
    Math.min(staggerIndex * LOADING_MOTION.staggerMs, LOADING_MOTION.maxStaggerMs) / 1000;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: LOADING_MOTION.contentRevealMs / 1000,
        delay: delaySec,
        ease: PAGE_TRANSITION_EASING.enter,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface LoadingBoundaryProps {
  /** Whether a request is currently in flight */
  isLoading: boolean;
  /** Whether usable cached or live data is already available */
  hasData: boolean;
  /** Request failure message, if the fetch failed */
  error?: string | null;
  /** Retry handler for failed states */
  onRetry?: () => void;
  /** Destination-matched frosted skeleton renderer */
  skeleton: (opts: { paused: boolean }) => React.ReactNode;
  /** Optional delay before revealing slow-network indicator */
  slowHintDelayMs?: number;
  slowMessage?: string;
  children: React.ReactNode;
}

/**
 * Implements Scenario A (Instant/Cached), Scenario B (>120ms skeleton -> smooth morph),
 * and Scenario C (Slow hint + clear error/retry with zero stuck skeleton).
 */
export function LoadingBoundary({
  isLoading,
  hasData,
  error,
  onRetry,
  skeleton,
  slowHintDelayMs = LOADING_MOTION.slowHintDelayMs,
  slowMessage = 'Syncing is taking longer than usual…',
  children,
}: LoadingBoundaryProps) {
  const reducedMotion = useReducedMotion();
  const [skeletonShown, setSkeletonShown] = useState(false);
  const [morphingFromSkeleton, setMorphingFromSkeleton] = useState(false);
  const [slowHintVisible, setSlowHintVisible] = useState(false);
  const prevHasDataRef = useRef(hasData);

  // Track if a skeleton actually became visible past the 120ms threshold
  useEffect(() => {
    if (!isLoading || hasData || error) {
      setSlowHintVisible(false);
      return;
    }

    const skelTimer = window.setTimeout(
      () => setSkeletonShown(true),
      LOADING_MOTION.skeletonDelayMs
    );
    const slowTimer = window.setTimeout(
      () => setSlowHintVisible(true),
      slowHintDelayMs
    );

    return () => {
      window.clearTimeout(skelTimer);
      window.clearTimeout(slowTimer);
    };
  }, [isLoading, hasData, error, slowHintDelayMs]);

  // Morph when real data arrives AFTER skeleton was visible
  useEffect(() => {
    if (!prevHasDataRef.current && hasData) {
      if (skeletonShown && !reducedMotion) {
        setMorphingFromSkeleton(true);
        const done = window.setTimeout(
          () => setMorphingFromSkeleton(false),
          LOADING_MOTION.contentRevealMs + 60
        );
        prevHasDataRef.current = true;
        setSkeletonShown(false);
        return () => window.clearTimeout(done);
      }
      setSkeletonShown(false);
    }
    prevHasDataRef.current = hasData;
  }, [hasData, skeletonShown, reducedMotion]);

  const mode = resolveLoadingMode({ isLoading, hasData, error });

  // Error with no usable fallback data -> immediate clear + Retry
  if (mode === 'error') {
    return (
      <div
        role="alert"
        className="glass-primary mx-auto flex max-w-[540px] flex-col items-center px-7 py-10 text-center"
      >
        <div
          className="mb-3 flex h-11 w-11 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'var(--status-overdue-soft)',
            color: 'var(--status-overdue)',
          }}
        >
          <AlertCircle className="h-5 w-5" />
        </div>
        <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
          Unable to load this view
        </h2>
        <p className="mt-1.5 max-w-[38ch] text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
          {error}
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-5 inline-flex h-10 items-center gap-2 rounded-[12px] bg-[var(--action-primary)] px-4 text-[13.5px] font-medium text-[var(--action-primary-fg)] transition-transform active:scale-[0.98]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  // Scenario B/C: Waiting on initial data with no cache
  if (mode === 'loading') {
    return (
      <div aria-busy="true" aria-live="polite" className="relative">
        <DelayedSkeleton active delayMs={LOADING_MOTION.skeletonDelayMs}>
          {({ paused }) => (
            <motion.div
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{
                duration: reducedMotion ? 0 : 0.16,
                ease: PAGE_TRANSITION_EASING.enter,
              }}
            >
              {skeleton({ paused })}
            </motion.div>
          )}
        </DelayedSkeleton>

        {slowHintVisible && (
          <motion.p
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22 }}
            className="mt-4 text-center text-[12.5px] text-[var(--text-tertiary)]"
          >
            {slowMessage}
          </motion.p>
        )}
      </div>
    );
  }

  // Scenario A (hasData immediately) or smooth reveal from skeleton
  return (
    <ContentReveal skipAnimation={!morphingFromSkeleton}>
      {error && (
        <div
          role="status"
          className="glass-interactive mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[12.5px]"
        >
          <span className="text-[var(--text-secondary)]">
            Showing last synced view · {error}
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry sync</span>
            </button>
          )}
        </div>
      )}
      {children}
    </ContentReveal>
  );
}
