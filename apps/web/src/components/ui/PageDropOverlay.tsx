'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Upload } from 'lucide-react';
import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from '@/styles/motion';

interface DropRegistryEntry {
  id: number;
  priority: number;
  onDrop: (files: File[]) => void;
}

const dropRegistry: DropRegistryEntry[] = [];
let nextRegistryId = 1;

function getTopDropEntry(): DropRegistryEntry | null {
  if (dropRegistry.length === 0) return null;
  let best = dropRegistry[0];
  for (let i = 1; i < dropRegistry.length; i += 1) {
    const entry = dropRegistry[i];
    if (entry.priority > best.priority || (entry.priority === best.priority && entry.id > best.id)) {
      best = entry;
    }
  }
  return best;
}

export function isTopPageFileDrop(id: number): boolean {
  return getTopDropEntry()?.id === id;
}

export interface UsePageFileDropOptions {
  /** Whether this drop target is currently active and eligible to receive files. */
  enabled: boolean;
  /** Higher priority wins when multiple uploaders are mounted (e.g. modals > drawers > inline). */
  priority?: number;
  /** Called with dropped File objects when a file is dropped anywhere on the page. */
  onDrop: (files: File[]) => void;
  /** Whether to only accept files when dragging Files (always true by default). */
  stopPropagation?: boolean;
}

export interface PageFileDropState {
  isDragging: boolean;
  dragOffset: { x: number; y: number };
}

/**
 * Registers a window-wide drag-and-drop file handler.
 * When multiple uploaders are mounted simultaneously, only the highest-priority
 * enabled target displays its overlay and receives the dropped files.
 */
export function usePageFileDrop({
  enabled,
  priority = 20,
  onDrop,
}: UsePageFileDropOptions): PageFileDropState {
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const onDropRef = useRef(onDrop);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    onDropRef.current = onDrop;
  }, [onDrop]);

  useEffect(() => {
    if (!enabled) {
      dragCounterRef.current = 0;
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    const entry: DropRegistryEntry = {
      id: nextRegistryId++,
      priority,
      onDrop: (files) => onDropRef.current(files),
    };
    dropRegistry.push(entry);

    const hasFiles = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const resetDrag = () => {
      dragCounterRef.current = 0;
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
    };

    const isActiveTop = () => getTopDropEntry()?.id === entry.id;

    const handleDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (!isActiveTop()) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDragging(true);
    };

    const handleDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (!isActiveTop()) {
        if (dragCounterRef.current > 0) resetDrag();
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 28;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 28;
      setDragOffset({
        x: Math.max(-14, Math.min(14, nx)),
        y: Math.max(-14, Math.min(14, ny)),
      });
    };

    const handleDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (!isActiveTop()) {
        resetDrag();
        return;
      }
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDragging(false);
        setDragOffset({ x: 0, y: 0 });
      }
    };

    const handleDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (!isActiveTop()) {
        resetDrag();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      resetDrag();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        entry.onDrop(files);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragCounterRef.current > 0) {
        resetDrag();
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    window.addEventListener('blur', resetDrag);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      const idx = dropRegistry.findIndex((r) => r.id === entry.id);
      if (idx !== -1) dropRegistry.splice(idx, 1);
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
      window.removeEventListener('blur', resetDrag);
      window.removeEventListener('keydown', handleKeyDown);
      resetDrag();
    };
  }, [enabled, priority]);

  return { isDragging, dragOffset };
}

interface PageDropOverlayProps {
  visible: boolean;
  dragOffset?: { x: number; y: number };
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
}

export function PageDropOverlay({
  visible,
  dragOffset = { x: 0, y: 0 },
  title,
  subtitle = 'Release anywhere on the page to upload',
  icon,
}: PageDropOverlayProps) {
  const reducedMotion = useReducedMotion();

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: MOTION_DURATION.hover, ease: MOTION_EASING.standard }}
          className="pointer-events-none fixed inset-0 z-[200] flex items-center justify-center bg-black/15 p-6 backdrop-blur-[4px]"
          aria-hidden="true"
        >
          <motion.div
            animate={
              reducedMotion
                ? { opacity: 1 }
                : {
                    opacity: 1,
                    scale: 1,
                    x: dragOffset.x,
                    y: dragOffset.y,
                  }
            }
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.92, y: 12 }
            }
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.94, y: 8 }
            }
            transition={MOTION_SPRING.smooth}
            className="glass-floating flex w-full max-w-[340px] flex-col items-center rounded-[28px] px-8 py-10 text-center"
          >
            <motion.div
              animate={reducedMotion ? undefined : { y: [0, -4, 0] }}
              transition={{ repeat: Infinity, duration: 2.2, ease: 'easeInOut' }}
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--status-progress-soft)] text-[var(--status-progress)]"
            >
              {icon ?? <Upload className="h-7 w-7" />}
            </motion.div>
            <p className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {title}
            </p>
            {subtitle && (
              <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">
                {subtitle}
              </p>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
