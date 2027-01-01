'use client';

import React from 'react';

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export interface SkeletonBaseProps {
  className?: string;
  style?: React.CSSProperties;
  /** Spatial stagger offset (ms) so the shimmer feels like one sweeping wave */
  delayMs?: number;
  paused?: boolean;
}

export function SkeletonSurface({
  children,
  variant = 'primary',
  className,
}: {
  children: React.ReactNode;
  variant?: 'primary' | 'interactive';
  className?: string;
}) {
  return (
    <div
      className={cn(
        variant === 'primary' ? 'glass-primary' : 'glass-interactive',
        className
      )}
    >
      {children}
    </div>
  );
}

export function SkeletonBlock({
  className,
  style,
  delayMs = 0,
  paused = false,
}: SkeletonBaseProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('skeleton', paused && 'skeleton-paused', className)}
      style={
        {
          '--skeleton-delay': `${delayMs}ms`,
          ...style,
        } as React.CSSProperties
      }
    />
  );
}

export function SkeletonText({
  lines = 1,
  lastLineWidth = '68%',
  height = 12,
  gap = 8,
  className,
  delayMs = 0,
  paused = false,
}: SkeletonBaseProps & {
  lines?: number;
  lastLineWidth?: string;
  height?: number;
  gap?: number;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn('flex flex-col', className)}
      style={{ gap: `${gap}px` }}
    >
      {Array.from({ length: lines }).map((_, idx) => {
        const isLast = idx === lines - 1 && lines > 1;
        return (
          <SkeletonBlock
            key={idx}
            paused={paused}
            delayMs={delayMs + idx * 45}
            className="rounded-md"
            style={{
              height: `${height}px`,
              width: isLast ? lastLineWidth : '100%',
            }}
          />
        );
      })}
    </div>
  );
}

export function SkeletonAvatar({
  size = 44,
  className,
  delayMs = 0,
  paused = false,
}: SkeletonBaseProps & { size?: number }) {
  return (
    <SkeletonBlock
      paused={paused}
      delayMs={delayMs}
      className={cn('shrink-0 rounded-full', className)}
      style={{ width: `${size}px`, height: `${size}px` }}
    />
  );
}

export function SkeletonTimer({
  width = 88,
  height = 24,
  className,
  delayMs = 80,
  paused = false,
}: SkeletonBaseProps & { width?: number; height?: number }) {
  return (
    <SkeletonBlock
      paused={paused}
      delayMs={delayMs}
      className={cn('rounded-lg', className)}
      style={{ width: `${width}px`, height: `${height}px` }}
    />
  );
}

export function SkeletonRing({
  size = 44,
  strokeWidth = 3.2,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const radius = (size - strokeWidth) / 2;
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn('shrink-0', className)}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--skeleton-ring)"
        strokeWidth={strokeWidth}
      />
    </svg>
  );
}

export function SkeletonTaskRow({
  delayMs = 0,
  paused = false,
  className,
}: SkeletonBaseProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('flex items-center justify-between gap-3 py-3', className)}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <SkeletonBlock
          paused={paused}
          delayMs={delayMs}
          className="h-[18px] w-[18px] shrink-0 rounded-full"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <SkeletonBlock
            paused={paused}
            delayMs={delayMs + 35}
            className="h-[13px] w-[74%] rounded-md"
          />
          <SkeletonBlock
            paused={paused}
            delayMs={delayMs + 65}
            className="h-[10px] w-[42%] rounded-md opacity-75"
          />
        </div>
      </div>
      <SkeletonBlock
        paused={paused}
        delayMs={delayMs + 95}
        className="h-[22px] w-[54px] shrink-0 rounded-full"
      />
    </div>
  );
}

export function SkeletonReportRow({
  delayMs = 0,
  paused = false,
  className,
}: SkeletonBaseProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex h-[84px] items-center justify-between gap-4 px-5',
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <SkeletonBlock
          paused={paused}
          delayMs={delayMs}
          className="h-11 w-11 shrink-0 rounded-[12px]"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <SkeletonBlock
            paused={paused}
            delayMs={delayMs + 40}
            className="h-[14px] w-[52%] rounded-md"
          />
          <div className="flex items-center gap-2">
            <SkeletonBlock
              paused={paused}
              delayMs={delayMs + 70}
              className="h-4 w-4 rounded-full"
            />
            <SkeletonBlock
              paused={paused}
              delayMs={delayMs + 95}
              className="h-[11px] w-[36%] rounded-md"
            />
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <SkeletonBlock
          paused={paused}
          delayMs={delayMs + 115}
          className="hidden h-[13px] w-[58px] rounded-md sm:block"
        />
        <SkeletonRing size={26} strokeWidth={2.5} />
        <SkeletonBlock
          paused={paused}
          delayMs={delayMs + 140}
          className="h-8 w-8 rounded-[10px]"
        />
      </div>
    </div>
  );
}

export function SkeletonChart({
  height = 176,
  bars = 10,
  delayMs = 0,
  paused = false,
  className,
}: SkeletonBaseProps & { height?: number; bars?: number }) {
  const barHeights = [44, 62, 51, 78, 69, 86, 58, 72, 64, 81, 48, 74];
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex items-end gap-2.5 rounded-[18px] px-4 py-4',
        className
      )}
      style={{
        height: `${height}px`,
        background: 'var(--glass-interactive-bg)',
      }}
    >
      {Array.from({ length: bars }).map((_, idx) => (
        <SkeletonBlock
          key={idx}
          paused={paused}
          delayMs={delayMs + idx * 35}
          className="flex-1 rounded-t-[8px] rounded-b-[4px]"
          style={{
            height: `${barHeights[idx % barHeights.length]}%`,
          }}
        />
      ))}
    </div>
  );
}
