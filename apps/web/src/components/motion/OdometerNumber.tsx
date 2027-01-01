'use client';

import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { MOTION_EASING } from '@/styles/motion';

interface OdometerNumberProps {
  value: string;
  numericValue?: number;
  durationMs?: number;
  carryStaggerMs?: number;
  suppressAnimation?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function OdometerNumber({
  value,
  numericValue,
  durationMs = 210,
  carryStaggerMs = 22,
  suppressAnimation = false,
  className = '',
  ariaLabel,
}: OdometerNumberProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;
  const prevNumericRef = useRef<number | undefined>(numericValue);
  const prevValueRef = useRef<string>(value);

  let direction: 1 | -1 = 1;
  if (numericValue !== undefined && prevNumericRef.current !== undefined) {
    direction = numericValue >= prevNumericRef.current ? 1 : -1;
  } else if (value < prevValueRef.current) {
    direction = -1;
  }

  useEffect(() => {
    prevNumericRef.current = numericValue;
    prevValueRef.current = value;
  }, [numericValue, value]);

  const chars = value.split('');
  const prevChars = prevValueRef.current.padStart(chars.length, ' ').split('');

  // Count digit positions from right to left for coordinated carry stagger
  let digitIndexFromRight = 0;
  let changedDigitCount = 0;
  const delays = new Array<number>(chars.length).fill(0);
  for (let i = chars.length - 1; i >= 0; i--) {
    if (/\d/.test(chars[i])) {
      delays[i] = digitIndexFromRight * carryStaggerMs;
      digitIndexFromRight++;
      if (prevChars[i] !== chars[i]) {
        changedDigitCount++;
      }
    }
  }

  const durationSec = durationMs / 1000;
  // Never play large catch-up animations across >3 digits at once (e.g. initial clock sync)
  const disableRollThisCommit =
    Boolean(reducedMotion) || suppressAnimation || changedDigitCount > 3;

  return (
    <span
      className={`tabular-nums inline-flex items-baseline leading-none select-none ${className}`}
      aria-label={ariaLabel}
      aria-live="off"
    >
      {chars.map((char, idx) => {
        const isDigit = /\d/.test(char);
        if (!isDigit) {
          return (
            <span
              key={`sep-${idx}-${char}`}
              className="inline-block text-center opacity-70"
              style={{ width: char === ':' ? '0.38em' : '0.45em' }}
              aria-hidden="true"
            >
              {char}
            </span>
          );
        }

        const changed = !disableRollThisCommit && prevChars[idx] !== char;
        const enterFrom =
          direction === 1 ? 'translate3d(0, 100%, 0)' : 'translate3d(0, -100%, 0)';
        const overshootY =
          intensity === 'expressive' ? -3.5 * direction : intensity === 'standard' ? -2 * direction : 0;
        const exitTo =
          direction === 1 ? 'translate3d(0, -100%, 0)' : 'translate3d(0, 100%, 0)';
        const delaySec = changed ? Math.min(delays[idx], 70) / 1000 : 0;

        if (disableRollThisCommit) {
          return (
            <span
              key={`slot-${idx}`}
              className="relative inline-flex items-center justify-center overflow-hidden"
              style={{ width: '1ch', height: '1.18em', lineHeight: '1.18em' }}
              aria-hidden="true"
            >
              <span className="inline-flex items-center justify-center">{char}</span>
            </span>
          );
        }

        return (
          <span
            key={`slot-${idx}`}
            className="relative inline-flex items-center justify-center overflow-hidden"
            style={{ width: '1ch', height: '1.18em', lineHeight: '1.18em' }}
            aria-hidden="true"
          >
            <span className="invisible select-none">0</span>
            <AnimatePresence initial={false} mode="sync">
              <motion.span
                key={`${idx}-${char}`}
                initial={changed ? { transform: enterFrom, opacity: 1 } : false}
                animate={{
                  transform:
                    changed && overshootY !== 0
                      ? [
                          enterFrom,
                          `translate3d(0, ${overshootY}%, 0)`,
                          'translate3d(0, 0%, 0)',
                        ]
                      : 'translate3d(0, 0%, 0)',
                  opacity: 1,
                  transition: {
                    duration: durationSec,
                    times: changed && overshootY !== 0 ? [0, 0.74, 1] : undefined,
                    delay: delaySec,
                    ease: MOTION_EASING.entrance,
                  },
                }}
                exit={{
                  transform: exitTo,
                  opacity: 0.75,
                  transition: {
                    duration: durationSec,
                    delay: delaySec,
                    ease: MOTION_EASING.entrance,
                  },
                }}
                className="absolute inset-0 flex items-center justify-center"
              >
                {char}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
      {ariaLabel && <span className="sr-only">{ariaLabel}</span>}
    </span>
  );
}
