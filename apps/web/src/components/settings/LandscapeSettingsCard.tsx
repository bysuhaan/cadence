'use client';

import React, { useState } from 'react';
import { Check, LoaderCircle, Mountain, RotateCcw } from 'lucide-react';
import type { LandscapeMode, LandscapeTheme } from '@tracker/shared';
import {
  useTheme,
  type ThemeMode,
  type TimeOfDayPhase,
} from '@/components/shell/ThemeProvider';
import { AtmosphericCanvas } from '@/components/landscape/AtmosphericCanvas';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { apiFetch, apiErrorMessage } from '@/lib/api';

const LANDSCAPE_OPTIONS: Array<{ value: LandscapeTheme; label: string }> = [
  { value: 'sage_hills', label: 'Emerald Hills' },
  { value: 'lavender_valleys', label: 'Lavender Valleys' },
  { value: 'apricot_mountains', label: 'Apricot Mountains' },
  { value: 'ocean', label: 'Ocean' },
  { value: 'aurora', label: 'Aurora' },
];

const MOTION_MODES: Array<{ value: LandscapeMode; label: string }> = [
  { value: 'static', label: 'Static' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'dynamic', label: 'Dynamic' },
  { value: 'disabled', label: 'Off' },
];

const TOD_PREVIEW_OPTIONS: Array<{ value: 'auto' | TimeOfDayPhase; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'night', label: 'Night' },
];

export function LandscapeSettingsCard({
  onEdited,
}: {
  onEdited?: () => void;
}) {
  const {
    themeMode,
    setThemeMode,
    landscapeTheme,
    setLandscapeTheme,
    landscapeMode,
    setLandscapeMode,
    landscapeIntensity,
    setLandscapeIntensity,
    landscapeDayNightAuto,
    setLandscapeDayNightAuto,
    landscapeParticles,
    setLandscapeParticles,
    landscapeProductivityReactive,
    setLandscapeProductivityReactive,
    resetLandscapeDefaults,
    motionIntensity,
    setMotionIntensity,
    osReducedMotion,
  } = useTheme();

  const [previewTod, setPreviewTod] = useState<'auto' | TimeOfDayPhase>('auto');
  const [completionSound, setCompletionSound] = useState(() =>
    typeof window !== 'undefined'
      ? window.localStorage.getItem('tracker_completion_sound') === 'true'
      : false
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);

  const markDirty = () => {
    onEdited?.();
    setStatus(null);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setStatus(null);
    try {
      await apiFetch('/api/auth/landscape', {
        method: 'PATCH',
        body: JSON.stringify({
          theme: landscapeTheme,
          mode: landscapeMode,
          dayNightAuto: landscapeDayNightAuto,
          motionIntensity: landscapeIntensity,
          particlesEnabled: landscapeParticles,
          productivityReactive: landscapeProductivityReactive,
        }),
      });
      setStatus({ text: 'Appearance saved', error: false });
    } catch (err) {
      setStatus({ text: apiErrorMessage(err), error: true });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    resetLandscapeDefaults();
    setPreviewTod('auto');
    markDirty();
  };

  return (
    <section className="glass-primary space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mountain className="h-4 w-4 text-[var(--text-secondary)]" />
          <h2 className="text-[17px] font-semibold">Living Landscape &amp; theme</h2>
        </div>
        <ThemedSelect
          ariaLabel="Appearance"
          value={themeMode}
          size="sm"
          onChange={(v) => setThemeMode(v as ThemeMode)}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'System' },
          ]}
        />
      </div>

      {/* Live Miniature Renderer (identical 6-layer engine) */}
      <div className="relative h-36 w-full overflow-hidden rounded-[18px] border border-[var(--border-subtle)]">
        <AtmosphericCanvas
          preview
          overrideTimeOfDay={previewTod}
        />
        <div className="absolute right-2.5 bottom-2.5 flex items-center gap-1 rounded-full bg-[var(--glass-floating-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] backdrop-blur-md">
          <span className="capitalize">{landscapeMode}</span>
          {previewTod !== 'auto' && <span>· {previewTod}</span>}
        </div>
        {osReducedMotion && landscapeMode === 'dynamic' && (
          <div className="absolute left-2.5 bottom-2.5 rounded-full bg-[var(--glass-floating-bg)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-approval)] backdrop-blur-md">
            OS reduced motion active (softened)
          </div>
        )}
      </div>

      {/* Time-of-day preview chips */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[var(--text-secondary)]">Preview lighting</span>
        <div className="inline-flex rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-0.5 text-[11.5px]">
          {TOD_PREVIEW_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setPreviewTod(opt.value)}
              className={`rounded-[7px] px-2.5 py-1 font-medium transition ${
                previewTod === opt.value
                  ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Theme Selector + Motion Mode Segmented Control */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1 text-[12.5px]">
          <span className="block text-[var(--text-secondary)]">Landscape</span>
          <ThemedSelect
            ariaLabel="Landscape identity"
            value={landscapeTheme}
            onChange={(v) => {
              setLandscapeTheme(v as LandscapeTheme);
              markDirty();
            }}
            className="w-full"
            size="sm"
            options={LANDSCAPE_OPTIONS}
          />
        </div>

        <div className="space-y-1 text-[12.5px]">
          <span className="block text-[var(--text-secondary)]">Landscape motion</span>
          <div
            role="radiogroup"
            aria-label="Landscape motion mode"
            className="grid grid-cols-4 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-0.5 text-[12px]"
          >
            {MOTION_MODES.map((m) => {
              const active = landscapeMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setLandscapeMode(m.value);
                    markDirty();
                  }}
                  className={`h-7 rounded-[7px] font-medium transition ${
                    active
                      ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Motion Intensity Slider */}
      <div className="space-y-1.5 text-[12.5px]">
        <div className="flex items-center justify-between">
          <span className="text-[var(--text-secondary)]">Ambient motion intensity</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {landscapeIntensity}%
          </span>
        </div>
        <input
          type="range"
          min={10}
          max={100}
          step={5}
          aria-label="Ambient motion intensity"
          value={landscapeIntensity}
          onChange={(e) => {
            setLandscapeIntensity(Number(e.target.value));
            markDirty();
          }}
          className="h-1.5 w-full cursor-pointer accent-[var(--action-primary)]"
        />
      </div>

      {/* Toggles */}
      <div className="grid grid-cols-1 gap-2 text-[12.5px] sm:grid-cols-2">
        <label className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
          <input
            type="checkbox"
            checked={landscapeDayNightAuto}
            onChange={(e) => {
              setLandscapeDayNightAuto(e.target.checked);
              markDirty();
            }}
          />
          <span>Time-of-day lighting</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
          <input
            type="checkbox"
            checked={landscapeParticles}
            onChange={(e) => {
              setLandscapeParticles(e.target.checked);
              markDirty();
            }}
          />
          <span>Atmospheric particles</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
          <input
            type="checkbox"
            checked={landscapeProductivityReactive}
            onChange={(e) => {
              setLandscapeProductivityReactive(e.target.checked);
              markDirty();
            }}
          />
          <span>Work-state reactivity</span>
        </label>
        <label className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2">
          <input
            type="checkbox"
            checked={completionSound}
            onChange={(e) => {
              setCompletionSound(e.target.checked);
              window.localStorage.setItem('tracker_completion_sound', String(e.target.checked));
            }}
          />
          <span>Completion sound</span>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2">
          <ThemedSelect
            ariaLabel="UI motion intensity"
            value={motionIntensity}
            size="sm"
            onChange={(v) => setMotionIntensity(v as typeof motionIntensity)}
            options={[
              { value: 'expressive', label: 'Expressive UI motion' },
              { value: 'standard', label: 'Standard UI motion' },
              { value: 'reduced', label: 'Reduced UI motion' },
            ]}
          />
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)] disabled:opacity-50"
        >
          {saving && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
          <span>{saving ? 'Saving…' : 'Save appearance'}</span>
        </button>
      </div>

      {status && (
        <p
          role={status.error ? 'alert' : 'status'}
          className={
            status.error
              ? 'text-sm text-[var(--status-overdue)]'
              : 'flex items-center gap-1.5 text-sm text-[var(--status-completed)]'
          }
        >
          {!status.error && <Check className="h-4 w-4" />}
          <span>{status.text}</span>
        </p>
      )}
    </section>
  );
}
