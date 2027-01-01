'use client';

import React, { useEffect, useRef, useState } from 'react';
import { OdometerNumber } from './OdometerNumber';
import { computeLiveElapsedSeconds, formatHMS } from '@/lib/time';
import { ODOMETER_TIMING } from '@/styles/motion';

// Shared across route navigations so returning to Today computes elapsed time
// synchronously on render #1 while keeping initial SSR hydration deterministic.
let clientClockBooted = false;

interface OdometerTimerProps {
  baseSeconds: number;
  activeStartedAt?: string | null;
  serverClockOffsetMs?: number;
  mode?: 'elapsed' | 'overdue' | 'countdown';
  targetTimestamp?: string;
  className?: string;
  durationMs?: number;
}

export function OdometerTimer({
  baseSeconds,
  activeStartedAt,
  serverClockOffsetMs = 0,
  mode = 'elapsed',
  targetTimestamp,
  className = '',
  durationMs = ODOMETER_TIMING.continuousTickMs,
}: OdometerTimerProps) {
  const [nowMs, setNowMs] = useState<number | null>(() =>
    clientClockBooted ? Date.now() : null
  );
  const prevTickNowRef = useRef<number | null>(nowMs);
  const suppressRoll =
    nowMs === null ||
    prevTickNowRef.current === null ||
    nowMs - prevTickNowRef.current > 2500;

  useEffect(() => {
    prevTickNowRef.current = nowMs;
  }, [nowMs]);

  useEffect(() => {
    clientClockBooted = true;
    const tick = () => setNowMs(Date.now());
    tick();

    const isRunning =
      Boolean(activeStartedAt) || mode === 'overdue' || mode === 'countdown';
    if (!isRunning) return;

    const interval = setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeStartedAt, mode]);

  let seconds = baseSeconds;
  if (nowMs !== null) {
    if (mode === 'elapsed') {
      seconds = computeLiveElapsedSeconds(
        baseSeconds,
        activeStartedAt,
        nowMs,
        serverClockOffsetMs
      );
    } else if (mode === 'overdue' && targetTimestamp) {
      const dueMs = new Date(targetTimestamp).getTime();
      seconds = Math.max(
        0,
        Math.floor((nowMs + serverClockOffsetMs - dueMs) / 1000)
      );
    } else if (mode === 'countdown' && targetTimestamp) {
      const dueMs = new Date(targetTimestamp).getTime();
      seconds = Math.max(
        0,
        Math.floor((dueMs - (nowMs + serverClockOffsetMs)) / 1000)
      );
    }
  }

  const formatted = formatHMS(seconds);

  return (
    <OdometerNumber
      value={formatted}
      numericValue={seconds}
      durationMs={durationMs}
      suppressAnimation={suppressRoll}
      className={className}
      ariaLabel={`Timer ${formatted}`}
    />
  );
}
