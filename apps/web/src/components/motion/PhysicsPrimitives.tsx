'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check } from 'lucide-react';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import {
  MOTION_EASING,
  scaleSquashValue,
  SPRINGS,
  SQUASH_PRESETS,
  type SquashPresetKey,
} from '@/styles/motion';

export interface OriginGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius?: number;
  pointerX?: number;
  pointerY?: number;
}

export function captureElementOrigin(
  el: HTMLElement | null | undefined,
  pointer?: { clientX?: number; clientY?: number }
): OriginGeometry | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
  const radius = cs ? parseFloat(cs.borderRadius) || 14 : 14;
  return {
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
    borderRadius: radius,
    pointerX: pointer?.clientX,
    pointerY: pointer?.clientY,
  };
}

/**
 * Tracks relative pointer coordinates (0%-100%) on the target element
 * so compression, ripples, and highlights originate cleanly under the finger/cursor.
 */
export function usePointerOrigin() {
  const [origin, setOrigin] = useState('50% 50%');
  const [ripple, setRipple] = useState<{ x: number; y: number; key: number } | null>(null);

  const capturePointerOrigin = useCallback(
    (e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const pctX = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
      const pctY = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
      setOrigin(`${pctX.toFixed(1)}% ${pctY.toFixed(1)}%`);
      setRipple({
        x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
        key: Date.now() + Math.random(),
      });
    },
    []
  );

  const resetKeyboardOrigin = useCallback(() => {
    setOrigin('50% 50%');
  }, []);

  return { origin, ripple, capturePointerOrigin, resetKeyboardOrigin, setRipple };
}

/**
 * Multi-phase physical press state:
 * idle -> compress (asymmetric squash) -> release (elastic overshoot) -> idle
 */
export function usePhysicalPress(preset: SquashPresetKey = 'button', disabled = false) {
  const { intensity, isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;

  const [phase, setPhase] = useState<'idle' | 'compress' | 'release'>('idle');
  const releaseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    };
  }, []);

  const startPress = useCallback(() => {
    if (disabled || reduced) return;
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    setPhase('compress');
  }, [disabled, reduced]);

  const endPress = useCallback(() => {
    if (disabled || reduced) {
      setPhase('idle');
      return;
    }
    setPhase('release');
    if (releaseTimerRef.current) window.clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = window.setTimeout(() => setPhase('idle'), 145);
  }, [disabled, reduced]);

  const cfg = SQUASH_PRESETS[preset];
  const scaleTarget =
    reduced || phase === 'idle'
      ? { scaleX: 1, scaleY: 1 }
      : phase === 'compress'
        ? {
            scaleX: scaleSquashValue(cfg.compressX, intensity),
            scaleY: scaleSquashValue(cfg.compressY, intensity),
          }
        : {
            scaleX: scaleSquashValue(cfg.releaseX, intensity),
            scaleY: scaleSquashValue(cfg.releaseY, intensity),
          };

  return {
    phase,
    reduced,
    scaleTarget,
    spring:
      phase === 'compress'
        ? SPRINGS.snappy
        : preset === 'card'
          ? SPRINGS.precise
          : SPRINGS.expressive,
    pressHandlers: {
      onPointerDown: startPress,
      onPointerUp: endPress,
      onPointerCancel: () => setPhase('idle'),
      onPointerLeave: () => {
        if (phase === 'compress') setPhase('idle');
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
          startPress();
        }
      },
      onKeyUp: () => {
        if (phase === 'compress') endPress();
      },
    },
  };
}

export function ImpactRipple({
  ripple,
  color = 'currentColor',
}: {
  ripple: { x: number; y: number; key: number } | null;
  color?: string;
}) {
  const { isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  if (!ripple || isReduced || osReduced) return null;

  return (
    <AnimatePresence>
      <motion.span
        key={ripple.key}
        aria-hidden="true"
        initial={{ scale: 0.25, opacity: 0.26 }}
        animate={{ scale: 2.8, opacity: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.42, ease: MOTION_EASING.entrance }}
        style={{
          left: ripple.x,
          top: ripple.y,
          width: 48,
          height: 48,
          marginLeft: -24,
          marginTop: -24,
          background: color,
        }}
        className="pointer-events-none absolute rounded-full opacity-20"
      />
    </AnimatePresence>
  );
}

interface ElasticButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onAnimationStart'> {
  preset?: SquashPresetKey;
  withRipple?: boolean;
  rippleColor?: string;
}

export const ElasticButton = React.forwardRef<HTMLButtonElement, ElasticButtonProps>(
  function ElasticButton(
    {
      preset = 'button',
      withRipple = true,
      rippleColor = 'currentColor',
      disabled = false,
      className = '',
      style,
      children,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
      onPointerLeave,
      onKeyDown,
      onKeyUp,
      ...rest
    },
    ref
  ) {
    const { origin, ripple, capturePointerOrigin, resetKeyboardOrigin } = usePointerOrigin();
    const { scaleTarget, spring, pressHandlers, reduced } = usePhysicalPress(preset, disabled);

    return (
      <motion.button
        ref={ref}
        disabled={disabled}
        animate={reduced ? undefined : scaleTarget}
        transition={spring}
        style={{
          transformOrigin: origin,
          ...style,
        }}
        className={`relative overflow-hidden ${className}`}
        onPointerDown={(e) => {
          capturePointerOrigin(e);
          pressHandlers.onPointerDown();
          onPointerDown?.(e);
        }}
        onPointerUp={(e) => {
          pressHandlers.onPointerUp();
          onPointerUp?.(e);
        }}
        onPointerCancel={(e) => {
          pressHandlers.onPointerCancel();
          onPointerCancel?.(e);
        }}
        onPointerLeave={(e) => {
          pressHandlers.onPointerLeave();
          onPointerLeave?.(e);
        }}
        onKeyDown={(e) => {
          resetKeyboardOrigin();
          pressHandlers.onKeyDown(e);
          onKeyDown?.(e);
        }}
        onKeyUp={(e) => {
          pressHandlers.onKeyUp();
          onKeyUp?.(e);
        }}
        {...(rest as any)}
      >
        {withRipple && <ImpactRipple ripple={ripple} color={rippleColor} />}
        {children}
      </motion.button>
    );
  }
);

export function SquashableIcon({
  children,
  triggerKey,
  className = '',
}: {
  children: React.ReactNode;
  triggerKey?: string | number | boolean;
  className?: string;
}) {
  const { intensity, isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;

  if (reduced) {
    return <span className={`inline-flex items-center justify-center ${className}`}>{children}</span>;
  }

  return (
    <motion.span
      key={triggerKey !== undefined ? String(triggerKey) : undefined}
      initial={
        triggerKey !== undefined
          ? {
              scaleX: scaleSquashValue(1.12, intensity),
              scaleY: scaleSquashValue(0.84, intensity),
            }
          : false
      }
      animate={{ scaleX: 1, scaleY: 1 }}
      whileHover={{ scale: scaleSquashValue(1.06, intensity) }}
      whileTap={{
        scaleX: scaleSquashValue(SQUASH_PRESETS.icon.compressX, intensity),
        scaleY: scaleSquashValue(SQUASH_PRESETS.icon.compressY, intensity),
      }}
      transition={SPRINGS.expressive}
      className={`inline-flex items-center justify-center ${className}`}
    >
      {children}
    </motion.span>
  );
}

interface PhysicalToggleProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}

/**
 * Tactile Toggle Switch supporting click, touch, drag, keyboard activation,
 * horizontal thumb widening during travel, and destination edge compression.
 */
export function PhysicalToggle({
  checked,
  disabled = false,
  onChange,
  label,
}: PhysicalToggleProps) {
  const { intensity, isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;

  const [pressing, setPressing] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'travel' | 'land'>('idle');
  const prevCheckedRef = useRef(checked);
  const dragStartXRef = useRef<number | null>(null);
  const didDragRef = useRef(false);

  useEffect(() => {
    if (prevCheckedRef.current === checked) return;
    prevCheckedRef.current = checked;
    if (reduced) return;

    setPhase('travel');
    const t1 = window.setTimeout(() => setPhase('land'), 110);
    const t2 = window.setTimeout(() => setPhase('idle'), 260);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [checked, reduced]);

  const thumbScaleX = reduced
    ? 1
    : phase === 'travel'
      ? scaleSquashValue(1.26, intensity)
      : phase === 'land'
        ? scaleSquashValue(0.88, intensity)
        : pressing
          ? scaleSquashValue(1.18, intensity)
          : 1;
  const thumbScaleY = reduced
    ? 1
    : phase === 'travel'
      ? scaleSquashValue(0.84, intensity)
      : phase === 'land'
        ? scaleSquashValue(1.08, intensity)
        : pressing
          ? scaleSquashValue(0.88, intensity)
          : 1;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (disabled) return;
        setPressing(true);
        dragStartXRef.current = e.clientX;
        didDragRef.current = false;
      }}
      onPointerMove={(e) => {
        if (disabled || dragStartXRef.current === null) return;
        const dx = e.clientX - dragStartXRef.current;
        if (Math.abs(dx) >= 8) {
          didDragRef.current = true;
          if (dx > 0 && !checked) {
            dragStartXRef.current = null;
            onChange(true);
          } else if (dx < 0 && checked) {
            dragStartXRef.current = null;
            onChange(false);
          }
        }
      }}
      onPointerUp={() => {
        setPressing(false);
        dragStartXRef.current = null;
      }}
      onPointerCancel={() => {
        setPressing(false);
        dragStartXRef.current = null;
      }}
      onClick={() => {
        if (didDragRef.current) {
          didDragRef.current = false;
          return;
        }
        onChange(!checked);
      }}
      className="relative -my-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full disabled:opacity-45"
    >
      <motion.span
        animate={{
          backgroundColor: checked ? 'var(--action-primary)' : 'var(--border-hover)',
          scaleX: reduced ? 1 : pressing ? scaleSquashValue(1.02, intensity) : 1,
          scaleY: reduced ? 1 : pressing ? scaleSquashValue(0.95, intensity) : 1,
        }}
        transition={reduced ? { duration: 0.05 } : SPRINGS.snappy}
        className="relative inline-flex h-6 w-10 items-center rounded-full p-0.5"
      >
        <motion.span
          animate={{
            x: checked ? 16 : 0,
            scaleX: thumbScaleX,
            scaleY: thumbScaleY,
          }}
          transition={reduced ? { duration: 0.05 } : SPRINGS.elastic}
          className="block h-5 w-5 rounded-full bg-[var(--action-primary-fg)] shadow-xs"
        />
      </motion.span>
    </button>
  );
}

interface ElasticAvatarProps {
  initials: string;
  size?: number;
  photoUrl?: string | null;
  tone?: 'neutral' | 'gold' | 'silver' | 'bronze' | 'sage' | 'apricot' | 'lavender';
  selected?: boolean;
  nudged?: boolean;
  taskReceived?: boolean;
  statusColor?: string;
  userId?: string;
  className?: string;
}

const AVATAR_TONES: Record<NonNullable<ElasticAvatarProps['tone']>, string> = {
  neutral: 'var(--avatar-tone-neutral)',
  gold: 'var(--avatar-tone-gold)',
  silver: 'var(--avatar-tone-silver)',
  bronze: 'var(--avatar-tone-bronze)',
  sage: 'var(--avatar-tone-sage)',
  apricot: 'var(--avatar-tone-apricot)',
  lavender: 'var(--avatar-tone-lavender)',
};

/**
 * Circular teammate avatar with true 9999px geometry, photo fallback monogram,
 * press/selection ring draw, confirmation check, incoming task squash, and double-impact nudge reaction.
 */
export function ElasticAvatar({
  initials,
  size = 44,
  photoUrl,
  tone = 'neutral',
  selected = false,
  nudged = false,
  taskReceived = false,
  statusColor,
  userId,
  className = '',
}: ElasticAvatarProps) {
  const { intensity, isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;
  const f = intensity === 'reduced' ? 0 : intensity === 'standard' ? 0.6 : 1;

  const animateProps = reduced
    ? { scale: 1, rotate: 0 }
    : nudged
      ? {
          scale: [
            1,
            1 - 0.12 * f,
            1 + 0.12 * f,
            1 - 0.03 * f,
            1 + 0.04 * f,
            1,
          ],
          rotate: [0, -4 * f, 4 * f, -2 * f, 1 * f, 0],
        }
      : taskReceived
        ? {
            scaleX: [1, 1 + 0.14 * f, 0.94, 1],
            scaleY: [1, 1 - 0.14 * f, 1.08, 1],
          }
        : { scale: 1, rotate: 0 };

  return (
    <motion.div
      data-avatar-user={userId}
      animate={animateProps}
      transition={
        nudged
          ? { duration: 0.48, ease: MOTION_EASING.entrance }
          : taskReceived
            ? SPRINGS.expressive
            : SPRINGS.snappy
      }
      style={{
        width: size,
        height: size,
        borderRadius: '9999px',
        background: photoUrl ? undefined : AVATAR_TONES[tone],
      }}
      className={`relative flex shrink-0 items-center justify-center !rounded-full border border-[var(--border-subtle)] text-[13px] font-semibold text-[var(--text-primary)] shadow-xs ${className}`}
    >
      {/* Nudge or Incoming Task Dissipating Ring */}
      {!reduced && (nudged || taskReceived) && (
        <motion.span
          key={nudged ? 'nudge-ring' : 'task-ring'}
          initial={{ scale: 0.9, opacity: 0.75 }}
          animate={{ scale: 1.75, opacity: 0 }}
          transition={{ duration: 0.62, ease: MOTION_EASING.entrance }}
          className="pointer-events-none absolute inset-0 rounded-full border-2"
          style={{
            borderColor: nudged ? 'var(--status-approval)' : 'var(--status-progress)',
          }}
        />
      )}

      {/* Selection Circumference Ring */}
      {selected && (
        <svg
          width={size + 6}
          height={size + 6}
          viewBox={`0 0 ${size + 6} ${size + 6}`}
          className="pointer-events-none absolute -inset-[3px]"
          aria-hidden="true"
        >
          <motion.circle
            cx={(size + 6) / 2}
            cy={(size + 6) / 2}
            r={(size + 2) / 2}
            fill="none"
            stroke="var(--action-primary)"
            strokeWidth="2"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0.05 : 0.28, ease: MOTION_EASING.entrance }}
          />
        </svg>
      )}

      {photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl}
          alt={initials}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span>{initials}</span>
      )}

      {selected && (
        <motion.span
          initial={reduced ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={SPRINGS.expressive}
          className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--action-primary)] text-[var(--action-primary-fg)]"
        >
          <Check className="h-2.5 w-2.5" strokeWidth={2.6} />
        </motion.span>
      )}

      {statusColor && !selected && (
        <span
          className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg-ivory)] dark:border-[#181a20]"
          style={{ backgroundColor: statusColor }}
        />
      )}
    </motion.div>
  );
}

const lastNavIndexByLayoutId = new Map<string, number>();

/**
 * Elastic Navigation Pill that stretches horizontally along travel direction
 * and compresses on landing when switching active tabs, without shifting text widths.
 */
export function ElasticNavigationPill({
  layoutId,
  activeIndex,
  className = 'glass-interactive absolute inset-0 rounded-[12px]',
}: {
  layoutId: string;
  activeIndex: number;
  className?: string;
}) {
  const { intensity, isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;

  const [animState, setAnimState] = useState<{
    dir: 0 | 1 | -1;
    phase: 'rest' | 'stretch' | 'compress';
  }>(() => {
    const prev = lastNavIndexByLayoutId.get(layoutId);
    if (prev !== undefined && prev !== activeIndex) {
      return { dir: activeIndex > prev ? 1 : -1, phase: 'stretch' };
    }
    return { dir: 0, phase: 'rest' };
  });

  useEffect(() => {
    const prev = lastNavIndexByLayoutId.get(layoutId);
    lastNavIndexByLayoutId.set(layoutId, activeIndex);

    if (reduced || prev === undefined || prev === activeIndex) {
      return;
    }

    const dir: 1 | -1 = activeIndex > prev ? 1 : -1;
    setAnimState({ dir, phase: 'stretch' });

    const t1 = window.setTimeout(() => {
      setAnimState({ dir, phase: 'compress' });
    }, 150);
    const t2 = window.setTimeout(() => {
      setAnimState({ dir: 0, phase: 'rest' });
    }, 300);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [layoutId, activeIndex, reduced]);

  const stretchX =
    reduced || animState.phase === 'rest'
      ? 1
      : animState.phase === 'stretch'
        ? scaleSquashValue(1.24, intensity)
        : scaleSquashValue(0.92, intensity);
  const stretchY =
    reduced || animState.phase === 'rest'
      ? 1
      : animState.phase === 'stretch'
        ? scaleSquashValue(0.84, intensity)
        : scaleSquashValue(1.08, intensity);

  return (
    <motion.span
      layoutId={layoutId}
      animate={{ scaleX: stretchX, scaleY: stretchY }}
      transition={
        reduced
          ? { duration: 0 }
          : {
              layout: { type: 'spring', stiffness: 420, damping: 28, mass: 0.72 },
              scaleX: { type: 'spring', stiffness: 520, damping: 22, mass: 0.55 },
              scaleY: { type: 'spring', stiffness: 520, damping: 22, mass: 0.55 },
            }
      }
      className={className}
      style={{
        transformOrigin:
          animState.dir > 0 ? 'left center' : animState.dir < 0 ? 'right center' : 'center',
      }}
    />
  );
}

/**
 * Curved miniature task capsule + glowing arc flying from composer/origin
 * towards recipient teammate's avatar along a quadratic Bezier trajectory.
 */
export function CurvedFlightTransition({
  flight,
}: {
  flight: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    title?: string;
    key: number;
  } | null;
}) {
  const { isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  if (!flight || isReduced || osReduced) return null;

  const midX = (flight.fromX + flight.toX) / 2;
  const midY = Math.min(flight.fromY, flight.toY) - 86;
  const pathD = `M ${flight.fromX} ${flight.fromY} Q ${midX} ${midY} ${flight.toX} ${flight.toY}`;

  return (
    <div key={flight.key} className="pointer-events-none fixed inset-0 z-[95]" aria-hidden="true">
      <svg className="h-full w-full">
        <motion.path
          d={pathD}
          fill="none"
          stroke="var(--status-progress)"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0.85 }}
          animate={{ pathLength: 1, opacity: 0 }}
          transition={{ duration: 0.56, ease: MOTION_EASING.entrance }}
        />
        <motion.circle
          cx={flight.toX}
          cy={flight.toY}
          r="7"
          fill="var(--status-progress)"
          initial={{ scale: 0.35, opacity: 0 }}
          animate={{ scale: [0.5, 1.5, 2.2], opacity: [0, 0.55, 0] }}
          transition={{ duration: 0.52, delay: 0.28 }}
        />
      </svg>

      {/* Miniature task capsule flying along arc */}
      <motion.div
        initial={{
          left: flight.fromX,
          top: flight.fromY,
          scale: 0.92,
          opacity: 0.96,
        }}
        animate={{
          left: [flight.fromX, midX, flight.toX],
          top: [flight.fromY, midY, flight.toY],
          scale: [0.95, 1.06, 0.42],
          opacity: [0.96, 1, 0],
          rotate: [0, flight.toX >= flight.fromX ? 4 : -4, 0],
        }}
        transition={{
          duration: 0.52,
          times: [0, 0.48, 1],
          ease: MOTION_EASING.entrance,
        }}
        style={{ transform: 'translate(-50%, -50%)' }}
        className="glass-floating fixed flex max-w-[180px] items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] shadow-md"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-progress)]" />
        <span className="truncate">{flight.title || 'New task'}</span>
      </motion.div>
    </div>
  );
}

export function AnimatedDisclosure({
  open,
  children,
  className = '',
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const { isReduced } = useMotionIntensity();
  const osReduced = useReducedMotion();
  const reduced = Boolean(osReduced) || isReduced;

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0, y: -4 }}
          animate={{ opacity: 1, height: 'auto', y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, y: -4 }}
          transition={reduced ? { duration: 0.05 } : SPRINGS.precise}
          className={`overflow-hidden ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
