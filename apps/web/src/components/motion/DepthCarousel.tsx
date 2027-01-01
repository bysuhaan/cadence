'use client';

import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { applyRubberBand, MOTION_SPRING } from '@/styles/motion';

interface DepthCarouselProps<T> {
  items: T[];
  activeIndex: number;
  onChangeIndex: (idx: number) => void;
  getKey: (item: T) => string;
  renderItem: (item: T, isCenter: boolean, index: number) => React.ReactNode;
  ariaLabel: string;
}

export function DepthCarousel<T>({
  items,
  activeIndex,
  onChangeIndex,
  getKey,
  renderItem,
  ariaLabel,
}: DepthCarouselProps<T>) {
  const reducedMotion = useReducedMotion();
  const [dragOffset, setDragOffset] = useState(0);
  const startXRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, textarea, select, a')) return;
    startXRef.current = e.clientX;
    startTimeRef.current = performance.now();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (startXRef.current === null) return;
    const rawDx = e.clientX - startXRef.current;
    const atStartEdge = activeIndex === 0 && rawDx > 0;
    const atEndEdge = activeIndex === items.length - 1 && rawDx < 0;
    const dx = atStartEdge || atEndEdge ? applyRubberBand(rawDx, 28, 0.25) : rawDx;
    setDragOffset(dx);
  };

  const handlePointerUp = () => {
    if (startXRef.current === null) return;
    const elapsedMs = Math.max(16, performance.now() - startTimeRef.current);
    const velocity = dragOffset / elapsedMs;
    if ((dragOffset < -56 || velocity < -0.35) && activeIndex < items.length - 1) {
      onChangeIndex(activeIndex + 1);
    } else if ((dragOffset > 56 || velocity > 0.35) && activeIndex > 0) {
      onChangeIndex(activeIndex - 1);
    }
    startXRef.current = null;
    setDragOffset(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight' && activeIndex < items.length - 1) {
      e.preventDefault();
      onChangeIndex(activeIndex + 1);
    } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
      e.preventDefault();
      onChangeIndex(activeIndex - 1);
    }
  };

  return (
    <section
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="relative select-none outline-none"
    >
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative overflow-hidden py-2"
        style={{ touchAction: 'pan-y' }}
      >
        <div className="relative flex items-stretch justify-center">
          {items.map((item, idx) => {
            const rel = idx - activeIndex + dragOffset / 320;
            const distance = Math.abs(rel);
            const isCenter = idx === activeIndex && Math.abs(dragOffset) < 40;
            const scale = Math.max(0.88, 1 - distance * 0.09);
            const opacity = Math.max(0.42, 1 - distance * 0.48);
            const blurPx = reducedMotion ? 0 : Math.min(2, distance * 1.4);
            const translateX = rel * 86;

            return (
              <motion.div
                key={getKey(item)}
                aria-hidden={idx !== activeIndex}
                animate={{
                  transform: `translate3d(${translateX}%, 0, 0) scale(${scale})`,
                  opacity,
                }}
                transition={
                  startXRef.current !== null || reducedMotion
                    ? { duration: 0 }
                    : MOTION_SPRING.smooth
                }
                style={{
                  filter: blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                  zIndex: idx === activeIndex ? 20 : 10 - Math.abs(idx - activeIndex),
                  position: idx === activeIndex ? 'relative' : 'absolute',
                  width: '100%',
                  maxWidth: '100%',
                }}
                onClick={() => {
                  if (idx !== activeIndex) onChangeIndex(idx);
                }}
                className={idx !== activeIndex ? 'cursor-pointer' : ''}
              >
                {renderItem(item, isCenter, idx)}
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* Controls & Position Indicators */}
      <div className="mt-3 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => activeIndex > 0 && onChangeIndex(activeIndex - 1)}
          disabled={activeIndex === 0}
          aria-label="Previous card"
          className="flex h-8 w-8 items-center justify-center rounded-full border bg-[var(--surface-primary)] text-[var(--text-secondary)] transition-opacity disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-1.5">
          {items.map((item, idx) => (
            <button
              key={getKey(item)}
              type="button"
              aria-label={`Slide ${idx + 1}`}
              onClick={() => onChangeIndex(idx)}
              className="h-1.5 rounded-full transition-[width,background-color] duration-200"
              style={{
                width: idx === activeIndex ? 20 : 6,
                backgroundColor:
                  idx === activeIndex ? 'var(--text-primary)' : 'var(--border-hover)',
              }}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => activeIndex < items.length - 1 && onChangeIndex(activeIndex + 1)}
          disabled={activeIndex === items.length - 1}
          aria-label="Next card"
          className="flex h-8 w-8 items-center justify-center rounded-full border bg-[var(--surface-primary)] text-[var(--text-secondary)] transition-opacity disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}
