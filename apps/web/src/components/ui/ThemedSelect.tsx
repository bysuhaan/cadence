'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { MOTION_EASING, SPRINGS } from '@/styles/motion';

export interface ThemedSelectOption {
  value: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

interface ThemedSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: ThemedSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  searchable?: boolean;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  id?: string;
}

export function ThemedSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  ariaLabel,
  searchable,
  disabled = false,
  className = '',
  size = 'md',
  id,
}: ThemedSelectProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  }>({ top: 0, left: 0, width: 220, openUpward: false });

  useEffect(() => setMounted(true), []);

  const showSearch = searchable ?? options.length > 6;
  const selected = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q))
    );
  }, [options, query]);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estimatedMenuHeight = Math.min(280, filtered.length * 40 + (showSearch ? 52 : 16));
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const openUpward = spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight;
    const width = Math.max(rect.width, 180);
    const maxLeft = Math.max(12, window.innerWidth - width - 12);
    setCoords({
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(Math.max(12, rect.left), maxLeft),
      width,
      openUpward,
    });
  }, [filtered.length, showSearch]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const selIdx = Math.max(0, filtered.findIndex((o) => o.value === value));
    setActiveIndex(selIdx);
    const t = showSearch ? window.setTimeout(() => searchRef.current?.focus(), 30) : null;

    const onScrollOrResize = () => updatePosition();
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'Enter' && document.activeElement !== triggerRef.current) {
        const picked = filtered[activeIndex];
        if (picked && !picked.disabled) {
          e.preventDefault();
          onChange(picked.value);
          setOpen(false);
          setQuery('');
          triggerRef.current?.focus();
        }
      }
    };

    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (t) window.clearTimeout(t);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, filtered, value, activeIndex, onChange, showSearch, updatePosition]);

  const heightCls = size === 'sm' ? 'h-8 px-2.5 text-[12.5px]' : 'h-10 px-3 text-[13.5px]';

  const menu = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={menuRef}
          role="listbox"
          aria-label={ariaLabel}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : {
                  opacity: 0,
                  scale: 0.96,
                  y: coords.openUpward ? 6 : -6,
                }
          }
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={
            reducedMotion
              ? { opacity: 0 }
              : {
                  opacity: 0,
                  scale: 0.97,
                  y: coords.openUpward ? 4 : -4,
                }
          }
          transition={
            reducedMotion
              ? { duration: 0.05 }
              : { duration: 0.19, ease: MOTION_EASING.entrance }
          }
          style={{
            position: 'fixed',
            top: coords.openUpward ? undefined : coords.top,
            bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
            left: coords.left,
            width: coords.width,
            transformOrigin: coords.openUpward ? 'bottom center' : 'top center',
            zIndex: 160,
          }}
          className="modal-surface overflow-hidden rounded-[18px] p-1.5 text-[var(--text-primary)]"
        >
          {showSearch && (
            <div className="mb-1 flex items-center gap-2 rounded-[12px] bg-[var(--surface-secondary)] px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search…"
                className="w-full bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
              />
            </div>
          )}

          <div className="max-h-60 overflow-y-auto overscroll-contain">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-[12.5px] text-[var(--text-tertiary)]">
                No matching options
              </p>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      setQuery('');
                      triggerRef.current?.focus();
                    }}
                    className="flex w-full items-center justify-between gap-2.5 rounded-[12px] px-3 py-2 text-left text-[13px] transition-colors disabled:opacity-40"
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--status-progress-soft)'
                        : isActive
                          ? 'var(--surface-secondary)'
                          : 'transparent',
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-[var(--text-primary)]">
                          {opt.label}
                        </span>
                        {opt.description && (
                          <span className="block truncate text-[11.5px] text-[var(--text-secondary)]">
                            {opt.description}
                          </span>
                        )}
                      </span>
                    </span>
                    {isSelected && (
                      <motion.span
                        initial={reducedMotion ? false : { scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={SPRINGS.snappy}
                        className="shrink-0 text-[var(--status-progress)]"
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </motion.span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setQuery('');
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] disabled:opacity-45 ${heightCls} ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.icon && <span className="shrink-0">{selected.icon}</span>}
          <span
            className={`truncate ${selected ? 'text-[var(--text-primary)]' : 'text-[var(--text-tertiary)]'}`}
          >
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {mounted ? createPortal(menu, document.body) : null}
    </>
  );
}
