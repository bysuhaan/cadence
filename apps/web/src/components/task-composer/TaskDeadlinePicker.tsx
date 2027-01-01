'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { parseSmartTaskInput } from '@tracker/shared';
import { OdometerNumber } from '@/components/motion/OdometerNumber';
import { MOTION_SPRING } from '@/styles/motion';

interface TaskDeadlinePickerProps {
  dueDate: Date;
  isSelected?: boolean;
  onChange: (nextDate: Date) => void;
  timezoneLabel?: string;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES_STEP = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

export function formatDeadlineSummary(date: Date): string {
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate();

  const timePart = date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  if (isToday) return `Today, ${timePart}`;
  if (isTomorrow) return `Tomorrow, ${timePart}`;
  const dayPart = date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return `${dayPart}, ${timePart}`;
}

export function TaskDeadlinePicker({
  dueDate,
  isSelected = true,
  onChange,
  timezoneLabel,
}: TaskDeadlinePickerProps) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [showCalendar, setShowCalendar] = useState(true);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  const [calMonth, setCalMonth] = useState(
    () => new Date(dueDate.getFullYear(), dueDate.getMonth(), 1)
  );
  const [naturalText, setNaturalText] = useState('');
  const [naturalError, setNaturalError] = useState<string | null>(null);

  const tz =
    timezoneLabel ||
    (typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'UTC');

  const isPast = dueDate.getTime() < Date.now() - 60_000;

  const hour24 = dueDate.getHours();
  const isPm = hour24 >= 12;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const nearestMinute = Math.round(dueDate.getMinutes() / 5) * 5 % 60;

  const commitDate = (candidate: Date) => {
    setNaturalError(null);
    onChange(candidate);
  };

  const applyTimeParts = (nextHour12: number, nextMin: number, nextPm: boolean) => {
    const next = new Date(dueDate);
    let h24 = nextHour12 % 12;
    if (nextPm) h24 += 12;
    next.setHours(h24, nextMin, 0, 0);
    if (next.getTime() < Date.now()) {
      // Prevent accidental past deadline by advancing to tomorrow cleanly
      next.setDate(next.getDate() + 1);
    }
    commitDate(next);
  };

  const stepHour = (delta: number) => {
    const idx = HOURS_12.indexOf(hour12);
    const nextH = HOURS_12[(idx + delta + HOURS_12.length) % HOURS_12.length];
    applyTimeParts(nextH, dueDate.getMinutes(), isPm);
  };

  const stepMinute = (delta: number) => {
    const idx = MINUTES_STEP.indexOf(nearestMinute);
    const safeIdx = idx === -1 ? 0 : idx;
    const nextM = MINUTES_STEP[(safeIdx + delta + MINUTES_STEP.length) % MINUTES_STEP.length];
    applyTimeParts(hour12, nextM, isPm);
  };

  const applyDatePreset = (preset: 'today' | 'tomorrow' | 'friday' | 'next_week') => {
    const now = new Date();
    const target = new Date(dueDate);
    if (preset === 'today') {
      target.setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
      if (target.getTime() < now.getTime()) {
        target.setHours(Math.min(23, now.getHours() + 2), 0, 0, 0);
      }
    } else if (preset === 'tomorrow') {
      const tmr = new Date(now);
      tmr.setDate(tmr.getDate() + 1);
      target.setFullYear(tmr.getFullYear(), tmr.getMonth(), tmr.getDate());
    } else if (preset === 'friday') {
      const diff = (5 - now.getDay() + 7) % 7 || 7;
      const fri = new Date(now);
      fri.setDate(fri.getDate() + diff);
      target.setFullYear(fri.getFullYear(), fri.getMonth(), fri.getDate());
    } else if (preset === 'next_week') {
      const diff = (8 - now.getDay()) % 7 || 7;
      const mon = new Date(now);
      mon.setDate(mon.getDate() + diff);
      target.setFullYear(mon.getFullYear(), mon.getMonth(), mon.getDate());
    }
    commitDate(target);
    setCalMonth(new Date(target.getFullYear(), target.getMonth(), 1));
  };

  const applyRelativePreset = (kind: '30m' | '1h' | '2h' | 'eod') => {
    const now = new Date();
    if (kind === '30m') commitDate(new Date(now.getTime() + 30 * 60_000));
    else if (kind === '1h') commitDate(new Date(now.getTime() + 60 * 60_000));
    else if (kind === '2h') commitDate(new Date(now.getTime() + 120 * 60_000));
    else {
      const eod = new Date(now);
      eod.setHours(18, 0, 0, 0);
      if (eod.getTime() <= now.getTime()) eod.setDate(eod.getDate() + 1);
      commitDate(eod);
    }
  };

  const handleNaturalSubmit = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const parsed = parseSmartTaskInput(naturalText, [], []);
    if (!parsed.deadline) {
      setNaturalError('Try "tomorrow 3pm", "in 45m", or "Friday 5pm".');
      return;
    }
    const candidate = new Date(parsed.deadline.dueAtIso);
    if (candidate.getTime() < Date.now() - 60_000) {
      setNaturalError('Deadline cannot be in the past.');
      return;
    }
    commitDate(candidate);
    setCalMonth(new Date(candidate.getFullYear(), candidate.getMonth(), 1));
    setNaturalText('');
  };

  const calendarCells = useMemo(() => {
    const y = calMonth.getFullYear();
    const m = calMonth.getMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const cells: Array<{ day: number | null; date: Date | null; disabled: boolean }> = [];
    for (let i = 0; i < firstDow; i++) cells.push({ day: null, date: null, disabled: true });
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(y, m, d);
      cells.push({ day: d, date: dt, disabled: dt.getTime() < todayStart.getTime() });
    }
    return cells;
  }, [calMonth]);

  const prevHour = HOURS_12[(HOURS_12.indexOf(hour12) - 1 + HOURS_12.length) % HOURS_12.length];
  const nextHour = HOURS_12[(HOURS_12.indexOf(hour12) + 1) % HOURS_12.length];
  const minIdx = Math.max(0, MINUTES_STEP.indexOf(nearestMinute));
  const prevMin = MINUTES_STEP[(minIdx - 1 + MINUTES_STEP.length) % MINUTES_STEP.length];
  const nextMin = MINUTES_STEP[(minIdx + 1) % MINUTES_STEP.length];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={isSelected ? `Due date and time: ${formatDeadlineSummary(dueDate)}` : 'Choose deadline'}
        className="inline-flex h-9 items-center gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
      >
        <Calendar className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
        <span className="tabular-nums">{isSelected ? formatDeadlineSummary(dueDate) : 'Deadline'}</span>
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                }}
                onWheel={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                className="fixed inset-0 z-[180] flex items-center justify-center p-4 overscroll-contain"
                style={{
                  background: 'rgba(14, 17, 24, 0.44)',
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)',
                }}
              >
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.94 }}
                  animate={
                    reducedMotion
                      ? { opacity: 1 }
                      : { opacity: 1, y: 0, scale: [0.94, 1.01, 1] }
                  }
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.95 }}
                  transition={MOTION_SPRING.snappy}
                  onClick={(e) => e.stopPropagation()}
                  className="modal-surface w-full max-w-[440px] max-h-[90vh] overflow-y-auto overscroll-contain space-y-3.5 !rounded-[24px] p-5 shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-2.5">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-[var(--text-secondary)]" />
                      <h3 className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                        Set deadline
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close deadline picker"
                      className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
              {/* Quick Date & Relative Presets */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Today', fn: () => applyDatePreset('today') },
                  { label: 'Tomorrow', fn: () => applyDatePreset('tomorrow') },
                  { label: 'This Friday', fn: () => applyDatePreset('friday') },
                  { label: 'Next week', fn: () => applyDatePreset('next_week') },
                  { label: 'Custom date', fn: () => setShowCalendar((v) => !v) },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.fn}
                    className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-hover)]"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5 border-b border-[var(--hairline)] pb-3">
                {[
                  { label: 'In 30m', k: '30m' as const },
                  { label: 'In 1h', k: '1h' as const },
                  { label: 'In 2h', k: '2h' as const },
                  { label: 'End of working day', k: 'eod' as const },
                ].map((r) => (
                  <button
                    key={r.k}
                    type="button"
                    onClick={() => applyRelativePreset(r.k)}
                    className="rounded-[9px] px-2 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {/* Calendar + Odometer Scroll-Wheel Time Selector */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                {showCalendar && (
                  <div className="sm:col-span-7">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {calMonth.toLocaleDateString([], { month: 'long', year: 'numeric' })}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Previous month"
                          onClick={() =>
                            setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1))
                          }
                          className="flex h-6 w-6 items-center justify-center rounded-[7px] hover:bg-[var(--surface-secondary)]"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Next month"
                          onClick={() =>
                            setCalMonth(new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1))
                          }
                          className="flex h-6 w-6 items-center justify-center rounded-[7px] hover:bg-[var(--surface-secondary)]"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-7 gap-0.5 text-center text-[10.5px] text-[var(--text-tertiary)]">
                      {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((w) => (
                        <span key={w} className="py-1">
                          {w}
                        </span>
                      ))}
                      {calendarCells.map((cell, idx) => {
                        if (!cell.day || !cell.date) {
                          return <span key={`e-${idx}`} />;
                        }
                        const selected =
                          cell.date.getFullYear() === dueDate.getFullYear() &&
                          cell.date.getMonth() === dueDate.getMonth() &&
                          cell.date.getDate() === dueDate.getDate();
                        return (
                          <button
                            key={cell.day}
                            type="button"
                            disabled={cell.disabled}
                            onClick={() => {
                              const next = new Date(dueDate);
                              next.setFullYear(
                                cell.date!.getFullYear(),
                                cell.date!.getMonth(),
                                cell.date!.getDate()
                              );
                              if (next.getTime() < Date.now()) {
                                const now = new Date();
                                next.setHours(Math.min(23, now.getHours() + 1), 0, 0, 0);
                              }
                              commitDate(next);
                            }}
                            className="flex h-7 w-full items-center justify-center rounded-[8px] tabular-nums text-[12px] font-medium transition-colors disabled:opacity-30"
                            style={{
                              backgroundColor: selected ? 'var(--action-primary)' : 'transparent',
                              color: selected ? 'var(--action-primary-fg)' : 'var(--text-primary)',
                            }}
                          >
                            {cell.day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Snapping Scroll-Wheel Time Picker */}
                <div
                  className={`flex flex-col items-center justify-center rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 py-2.5 ${
                    showCalendar ? 'sm:col-span-5' : 'sm:col-span-12'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {/* Hours wheel */}
                    <div
                      tabIndex={0}
                      aria-label="Hour wheel"
                      onWheel={(e) => {
                        e.preventDefault();
                        stepHour(e.deltaY > 0 ? 1 : -1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          stepHour(-1);
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          stepHour(1);
                        }
                      }}
                      className="flex flex-col items-center select-none focus:outline-none"
                    >
                      <button
                        type="button"
                        onClick={() => stepHour(-1)}
                        className="tabular-nums text-[11px] text-[var(--text-tertiary)] opacity-55 hover:opacity-100"
                      >
                        {String(prevHour).padStart(2, '0')}
                      </button>
                      <div className="my-0.5 rounded-[8px] bg-[var(--surface-primary)] px-2 py-1 text-[17px] font-semibold text-[var(--text-primary)] shadow-xs">
                        <OdometerNumber value={String(hour12).padStart(2, '0')} numericValue={hour12} durationMs={190} />
                      </div>
                      <button
                        type="button"
                        onClick={() => stepHour(1)}
                        className="tabular-nums text-[11px] text-[var(--text-tertiary)] opacity-55 hover:opacity-100"
                      >
                        {String(nextHour).padStart(2, '0')}
                      </button>
                    </div>

                    <span className="text-[16px] font-semibold text-[var(--text-tertiary)]">:</span>

                    {/* Minutes wheel */}
                    <div
                      tabIndex={0}
                      aria-label="Minute wheel"
                      onWheel={(e) => {
                        e.preventDefault();
                        stepMinute(e.deltaY > 0 ? 1 : -1);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          stepMinute(-1);
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          stepMinute(1);
                        }
                      }}
                      className="flex flex-col items-center select-none focus:outline-none"
                    >
                      <button
                        type="button"
                        onClick={() => stepMinute(-1)}
                        className="tabular-nums text-[11px] text-[var(--text-tertiary)] opacity-55 hover:opacity-100"
                      >
                        {String(prevMin).padStart(2, '0')}
                      </button>
                      <div className="my-0.5 rounded-[8px] bg-[var(--surface-primary)] px-2 py-1 text-[17px] font-semibold text-[var(--text-primary)] shadow-xs">
                        <OdometerNumber
                          value={String(dueDate.getMinutes()).padStart(2, '0')}
                          numericValue={dueDate.getMinutes()}
                          durationMs={190}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => stepMinute(1)}
                        className="tabular-nums text-[11px] text-[var(--text-tertiary)] opacity-55 hover:opacity-100"
                      >
                        {String(nextMin).padStart(2, '0')}
                      </button>
                    </div>

                    {/* AM/PM toggle */}
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => applyTimeParts(hour12, dueDate.getMinutes(), false)}
                        className="rounded-[7px] px-1.5 py-1 text-[11px] font-semibold"
                        style={{
                          backgroundColor: !isPm ? 'var(--action-primary)' : 'transparent',
                          color: !isPm ? 'var(--action-primary-fg)' : 'var(--text-tertiary)',
                        }}
                      >
                        AM
                      </button>
                      <button
                        type="button"
                        onClick={() => applyTimeParts(hour12, dueDate.getMinutes(), true)}
                        className="rounded-[7px] px-1.5 py-1 text-[11px] font-semibold"
                        style={{
                          backgroundColor: isPm ? 'var(--action-primary)' : 'transparent',
                          color: isPm ? 'var(--action-primary-fg)' : 'var(--text-tertiary)',
                        }}
                      >
                        PM
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Natural / Keyboard Entry */}
              <div
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleNaturalSubmit(e);
                  }
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={naturalText}
                  onChange={(e) => setNaturalText(e.target.value)}
                  placeholder='Type time, e.g. "tomorrow 3pm" or "+90m"'
                  className="h-8 flex-1 rounded-[9px] border border-[var(--border-subtle)] bg-transparent px-2.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-hover)]"
                />
                <button
                  type="button"
                  onClick={(e) => handleNaturalSubmit(e)}
                  className="h-8 rounded-[9px] bg-[var(--action-primary)] px-2.5 text-[11.5px] font-medium text-[var(--action-primary-fg)]"
                >
                  Apply
                </button>
              </div>
              {naturalError && (
                <p className="text-[11.5px] font-medium text-[var(--status-overdue)]">
                  {naturalError}
                </p>
              )}

              {/* Authoritative Resolved Deadline + Timezone + Done */}
              <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3 text-[12px]">
                <div className="min-w-0">
                  <p
                    className="tabular-nums font-medium truncate"
                    style={{ color: isPast ? 'var(--status-overdue)' : 'var(--text-primary)' }}
                  >
                    {dueDate.toLocaleString([], {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </p>
                  <p className="text-[11px] text-[var(--text-tertiary)]">{tz}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="h-9 shrink-0 rounded-[11px] bg-[var(--action-primary)] px-4 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
                >
                  Done
                </button>
              </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
