'use client';

import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, EyeOff, GripHorizontal, MoreHorizontal, Pause, Play, RotateCcw } from 'lucide-react';

type IslandState = 'ghost' | 'compact' | 'hover' | 'expanded';

const STATE_LABELS: Array<{ id: IslandState; label: string; hint: string }> = [
  { id: 'ghost', label: 'Ghost', hint: 'Nearly invisible & click-through until hovered' },
  { id: 'compact', label: 'Compact', hint: 'Minimal floating timer pill above your apps' },
  { id: 'hover', label: 'Hover', hint: 'Quick preview of active task & controls' },
  { id: 'expanded', label: 'Expanded', hint: 'Full task controls, focus score & quick actions' },
];

export function FocusIslandTutorialPreview() {
  const [islandState, setIslandState] = useState<IslandState>('compact');
  const [running, setRunning] = useState(true);
  const [elapsed, setElapsed] = useState(14 * 60 + 28);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hiddenToTray, setHiddenToTray] = useState(false);
  const [completedDemo, setCompletedDemo] = useState(false);

  useEffect(() => {
    if (!running || hiddenToTray || completedDemo) return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [running, hiddenToTray, completedDemo]);

  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-[var(--status-progress-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-progress)]">
          Interactive preview · does not track or score
        </span>
        <div className="flex flex-wrap gap-1">
          {STATE_LABELS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setHiddenToTray(false);
                setCompletedDemo(false);
                setIslandState(s.id);
              }}
              className={`rounded-[8px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                islandState === s.id && !hiddenToTray
                  ? 'bg-[var(--action-primary)] text-[var(--action-primary-fg)]'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Simulated Desktop Stage */}
      <div className="relative flex h-[250px] w-full flex-col items-center justify-center overflow-hidden rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4">
        {/* Fake subtle window chrome lines in background */}
        <div className="pointer-events-none absolute inset-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]/40" />

        {hiddenToTray ? (
          <div className="relative z-10 text-center">
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              Hidden in Windows system tray
            </p>
            <button
              type="button"
              onClick={() => setHiddenToTray(false)}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--action-primary-fg)]"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Restore from tray (Ctrl+Alt+H)</span>
            </button>
          </div>
        ) : (
          <motion.div
            drag
            dragConstraints={{ top: -80, bottom: 80, left: -100, right: 100 }}
            dragElastic={0.14}
            layout
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            onMouseEnter={() => {
              if (islandState === 'ghost') setIslandState('hover');
            }}
            className="popover-solid relative z-10 cursor-grab select-none active:cursor-grabbing"
            style={{
              opacity: islandState === 'ghost' ? 0.24 : 1,
              width:
                islandState === 'expanded'
                  ? 310
                  : islandState === 'hover'
                    ? 268
                    : islandState === 'compact'
                      ? 216
                      : 168,
              borderRadius: islandState === 'expanded' ? 20 : 999,
              padding: islandState === 'expanded' ? 14 : '8px 12px',
            }}
          >
            {completedDemo ? (
              <div className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-completed)]">
                  <Check className="h-4 w-4" strokeWidth={2.5} />
                  Preview completed
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCompletedDemo(false);
                    setRunning(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:underline"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              </div>
            ) : islandState === 'expanded' ? (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--status-completed)]">
                      <span className="h-2 w-2 rounded-full bg-[var(--status-completed)]" />
                      <span>Focus demo</span>
                    </div>
                    <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                      Draft sprint review notes
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setMenuOpen((v) => !v)}
                      aria-label="Preview menu"
                      className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIslandState('compact')}
                      aria-label="Collapse island"
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                    >
                      Collapse
                    </button>
                  </div>
                </div>

                {menuOpen && (
                  <div className="flex flex-wrap gap-1 rounded-[10px] bg-[var(--surface-secondary)] p-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setIslandState('ghost');
                      }}
                      className="rounded px-2 py-1 hover:bg-[var(--surface-primary)]"
                    >
                      Ghost mode
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setHiddenToTray(true);
                      }}
                      className="rounded px-2 py-1 hover:bg-[var(--surface-primary)]"
                    >
                      Hide to tray
                    </button>
                  </div>
                )}

                <div className="flex items-end justify-between">
                  <span className="tabular-nums text-[28px] font-semibold leading-none tracking-[-0.03em]">
                    {formatted}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    Code.exe · Demo
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRunning((r) => !r)}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] text-[12px] font-medium"
                  >
                    {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{running ? 'Pause' : 'Resume'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompletedDemo(true)}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--status-completed)] text-[12px] font-medium text-white"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Complete</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2.5">
                <span className="flex items-center gap-1.5">
                  <GripHorizontal className="h-3 w-3 text-[var(--text-tertiary)]" />
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      backgroundColor: running ? 'var(--status-completed)' : 'var(--status-approval)',
                    }}
                  />
                  <span className="tabular-nums text-[12.5px] font-semibold">{formatted}</span>
                </span>
                {islandState === 'hover' && (
                  <button
                    type="button"
                    onClick={() => setIslandState('expanded')}
                    className="rounded-full bg-[var(--surface-secondary)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)]"
                  >
                    Expand
                  </button>
                )}
                {islandState === 'compact' && (
                  <button
                    type="button"
                    onClick={() => setIslandState('expanded')}
                    className="truncate text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Sprint notes
                  </button>
                )}
              </div>
            )}
          </motion.div>
        )}

        <p className="pointer-events-none absolute bottom-3 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-0.5 text-[11px] font-medium text-[var(--text-primary)] shadow-sm">
          Drag the island anywhere · {STATE_LABELS.find((s) => s.id === islandState)?.hint}
        </p>
      </div>

      {/* Shortcut Strip */}
      <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-2">
          <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+Space</kbd>
          <p className="mt-0.5 text-[var(--text-secondary)]">Toggle ghost / active</p>
        </div>
        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-2">
          <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+E</kbd>
          <p className="mt-0.5 text-[var(--text-secondary)]">Expand / collapse</p>
        </div>
        <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-2">
          <kbd className="font-mono font-semibold text-[var(--text-primary)]">Ctrl+Alt+H</kbd>
          <p className="mt-0.5 text-[var(--text-secondary)]">Hide / restore tray</p>
        </div>
      </div>

      {!hiddenToTray && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setHiddenToTray(true)}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span>Test hide to tray</span>
          </button>
        </div>
      )}
    </div>
  );
}
