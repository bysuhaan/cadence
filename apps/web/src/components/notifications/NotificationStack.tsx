'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Bell, X } from 'lucide-react';
import type { ToastNotice } from '@/lib/types';
import { useMotionIntensity } from '@/components/shell/ThemeProvider';
import { scaleSquashValue, SPRINGS } from '@/styles/motion';

interface NotificationStackProps {
  toasts: ToastNotice[];
  onDismiss: (id: string) => void;
  onOpenTask?: (taskId: string) => void;
}

const STACK_DEPTH = [
  { scale: 1.0, opacity: 1.0, y: 0 },
  { scale: 0.96, opacity: 0.82, y: -10 },
  { scale: 0.92, opacity: 0.6, y: -20 },
];

export function NotificationStack({
  toasts,
  onDismiss,
  onOpenTask,
}: NotificationStackProps) {
  const osReduced = useReducedMotion();
  const { intensity, isReduced } = useMotionIntensity();
  const reducedMotion = Boolean(osReduced) || isReduced;
  const [expanded, setExpanded] = useState(false);

  // Auto-dismiss non-undoable or completed toasts after 6s unless hovered/focused
  useEffect(() => {
    if (expanded || toasts.length === 0) return;
    const latest = toasts[0];
    const ttl = latest.onUndo ? 7500 : 5500;
    const timer = setTimeout(() => {
      onDismiss(latest.id);
    }, ttl);
    return () => clearTimeout(timer);
  }, [toasts, expanded, onDismiss]);

  if (toasts.length === 0) return null;

  const visible = expanded ? toasts.slice(0, 6) : toasts.slice(0, 3);

  return (
    <aside
      aria-label="Live notifications"
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setExpanded(false);
        }
      }}
      className="fixed right-4 bottom-20 z-40 w-[min(360px,calc(100vw-32px))] sm:right-6 sm:bottom-6"
    >
      <div className={expanded ? 'flex flex-col-reverse gap-2.5' : 'relative h-[92px]'}>
        <AnimatePresence initial={false}>
          {visible.map((toast, idx) => {
            const depth = STACK_DEPTH[Math.min(idx, STACK_DEPTH.length - 1)];
            const initials = (toast.actorName || 'T').slice(0, 2).toUpperCase();

            return (
              <motion.div
                key={toast.id}
                layout
                drag="x"
                dragConstraints={{ left: 0, right: 200 }}
                dragElastic={0.18}
                onDragEnd={(_, info) => {
                  if (info.offset.x > 80 || info.velocity.x > 300) {
                    onDismiss(toast.id);
                  }
                }}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: 26,
                        scaleX: scaleSquashValue(0.95, intensity),
                        scaleY: scaleSquashValue(1.08, intensity),
                      }
                }
                animate={
                  expanded
                    ? { opacity: 1, y: 0, scaleX: 1, scaleY: 1, scale: 1 }
                    : {
                        opacity: depth.opacity,
                        y: depth.y,
                        scaleX: 1,
                        scaleY: 1,
                        scale: depth.scale,
                      }
                }
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        x: 48,
                        scaleX: scaleSquashValue(0.94, intensity),
                        scaleY: scaleSquashValue(1.02, intensity),
                      }
                }
                transition={reducedMotion ? { duration: 0.05 } : idx === 0 ? SPRINGS.elastic : SPRINGS.precise}
                onClick={() => !expanded && setExpanded(true)}
                style={{
                  zIndex: 30 - idx,
                  position: expanded ? 'relative' : 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                }}
                className="glass-floating cursor-pointer rounded-[20px] p-3.5"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-primary)]">
                    {toast.actorName ? initials : <Bell className="h-3.5 w-3.5" />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                        {toast.title}
                        {toast.count && toast.count > 1 ? (
                          <span className="ml-1.5 tabular-nums text-[11px] text-[var(--text-secondary)]">
                            ×{toast.count}
                          </span>
                        ) : null}
                      </p>
                      <button
                        type="button"
                        aria-label="Dismiss notification"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDismiss(toast.id);
                        }}
                        className="rounded-md p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {toast.subtitle && (
                      <p className="mt-0.5 line-clamp-1 text-[12.5px] text-[var(--text-secondary)]">
                        {toast.subtitle}
                      </p>
                    )}

                    {(toast.onUndo || (toast.taskId && onOpenTask) || toast.onAction) && (
                      <div className="mt-2 flex items-center gap-3">
                        {toast.onUndo && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toast.onUndo?.();
                              onDismiss(toast.id);
                            }}
                            className="text-[12px] font-medium text-[var(--status-progress)] hover:underline"
                          >
                            {toast.undoLabel || 'Undo'}
                          </button>
                        )}
                        {toast.onAction && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toast.onAction?.();
                              onDismiss(toast.id);
                            }}
                            className="text-[12px] font-medium text-[var(--text-primary)] hover:underline"
                          >
                            {toast.actionLabel || 'Review'}
                          </button>
                        )}
                        {toast.taskId && onOpenTask && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenTask(toast.taskId!);
                              onDismiss(toast.id);
                            }}
                            className="text-[12px] font-medium text-[var(--text-primary)] hover:underline"
                          >
                            Open task
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </aside>
  );
}
