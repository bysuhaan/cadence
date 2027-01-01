'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { lockPageScroll } from '@/lib/scrollLock';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import {
  MOTION_DURATION,
  MOTION_EASING,
  scaleSquashValue,
  SPRINGS,
} from '@/styles/motion';

export interface OriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius?: number;
  pointerX?: number;
  pointerY?: number;
}

interface OriginAwareDrawerProps {
  open: boolean;
  onClose: () => void;
  originRect: OriginRect | null;
  /** Optional live CSS selector for the originating card so close tracks its current position */
  targetSelector?: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  variant?: 'drawer' | 'sheet' | 'popover';
  maxWidthClass?: string;
}

export function OriginAwareDrawer({
  open,
  onClose,
  originRect,
  targetSelector,
  title,
  subtitle,
  children,
  variant = 'drawer',
  maxWidthClass = 'max-w-xl',
}: OriginAwareDrawerProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;

  const previousFocusRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      const unlockScroll = lockPageScroll();

      const timer = setTimeout(() => panelRef.current?.focus(), 40);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          closeRef.current();
          return;
        }
        if (e.key === 'Tab' && panelRef.current) {
          const focusable = panelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          );
          if (focusable.length === 0) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => {
        clearTimeout(timer);
        window.removeEventListener('keydown', onKey);
        unlockScroll();
      };
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus?.();
      previousFocusRef.current = null;
    }
  }, [open]);

  const computeDelta = (rect: OriginRect | null) => {
    if (!rect || typeof window === 'undefined') {
      return {
        dx: 0,
        dy: variant === 'sheet' ? 42 : 16,
        sx: 0.92,
        sy: 0.9,
        radius: 26,
      };
    }
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const origCenterX = rect.left + rect.width / 2;
    const origCenterY = rect.top + rect.height / 2;
    const factor = intensity === 'reduced' ? 0 : intensity === 'standard' ? 0.55 : 0.72;
    const dx = Math.max(-440, Math.min(440, (origCenterX - centerX) * factor));
    const dy = Math.max(-340, Math.min(340, (origCenterY - centerY) * factor));
    const sx = Math.max(0.58, Math.min(0.94, rect.width / Math.min(560, window.innerWidth - 32)));
    const sy = Math.max(0.45, Math.min(0.92, rect.height / Math.min(480, window.innerHeight * 0.7)));
    return {
      dx,
      dy,
      sx,
      sy,
      radius: rect.borderRadius ?? 20,
    };
  };

  // Resolve current live position of source card when closing
  const resolveExitRect = (): OriginRect | null => {
    if (targetSelector && typeof document !== 'undefined') {
      const liveEl = document.querySelector(targetSelector) as HTMLElement | null;
      if (liveEl) {
        const r = liveEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) {
          return {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            borderRadius: originRect?.borderRadius ?? 16,
          };
        }
        return null;
      }
    }
    return originRect;
  };

  const openMetrics = computeDelta(originRect);
  const exitMetrics = computeDelta(resolveExitRect());

  const drawerContent = (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-6">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: MOTION_DURATION.hover, ease: MOTION_EASING.standard }}
            onClick={onClose}
            className="modal-backdrop"
            aria-hidden="true"
          />

          {/* Origin-Aware Outer Container Surface */}
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={
              reducedMotion
                ? { opacity: 0 }
                : {
                    opacity: 0.35,
                    x: openMetrics.dx,
                    y: openMetrics.dy,
                    scaleX: openMetrics.sx,
                    scaleY: openMetrics.sy,
                    borderRadius: openMetrics.radius,
                  }
            }
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              scaleX: 1,
              scaleY: 1,
              borderRadius: 26,
            }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : {
                    opacity: 0,
                    x: exitMetrics.dx,
                    y: exitMetrics.dy,
                    scaleX: scaleSquashValue(exitMetrics.sx, intensity),
                    scaleY: scaleSquashValue(exitMetrics.sy, intensity),
                    borderRadius: exitMetrics.radius,
                  }
            }
            transition={reducedMotion ? { duration: 0.05 } : SPRINGS.heavy}
            className={`modal-surface relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden text-[var(--text-primary)] outline-none ${maxWidthClass} rounded-t-[26px] sm:rounded-[26px]`}
          >
            {/* Inner Content Layer — reveals cleanly without stretching typography */}
            <motion.div
              initial={reducedMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
              transition={{
                duration: reducedMotion ? 0.05 : 0.22,
                delay: reducedMotion ? 0 : 0.06,
                ease: MOTION_EASING.entrance,
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <header className="flex items-start justify-between gap-4 border-b border-[var(--hairline)] px-6 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-[18px] font-semibold tracking-[-0.015em]">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                      {subtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close panel"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] active:scale-95"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </header>

              <div className="overflow-y-auto px-6 py-5">{children}</div>
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (!mounted) return null;
  return createPortal(drawerContent, document.body);
}
