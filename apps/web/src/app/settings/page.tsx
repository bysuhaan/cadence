'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Clock,
  Check,
  LoaderCircle,
  Plus,
  Shield,
} from 'lucide-react';
import type { LandscapeTheme, CapacitySettingsSchema } from '@tracker/shared';
import type { z } from 'zod';
import { useTheme, type LandscapeMode } from '@/components/shell/ThemeProvider';
import { ThemedSelect } from '@/components/ui/ThemedSelect';
import { LandscapeSettingsCard } from '@/components/settings/LandscapeSettingsCard';
import {
  ConnectedDevicesSection,
  type CompanionIntegrity,
  type DeviceRow,
  type DownloadStatus,
} from '@/components/settings/ConnectedDevicesSection';
import { InviteTeammateCard } from '@/components/settings/InviteTeammateCard';
import { AccountSecurityCard } from '@/components/settings/AccountSecurityCard';
import { HelpAndSetupCard } from '@/components/settings/HelpAndSetupCard';
import { apiFetch, apiErrorMessage } from '@/lib/api';

interface FocusRuleRow {
  id: string;
  pattern: string;
  matchType: 'domain' | 'app';
  category: 'productive' | 'neutral' | 'distracting';
}

type Schedule = z.infer<typeof CapacitySettingsSchema>;
const categories = [
  { value: 'productive', label: 'Productive' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'distracting', label: 'Distracting' },
];

export default function SettingsPage() {
  const {
    setLandscapeTheme,
    setLandscapeMode,
    setLandscapeIntensity,
    setLandscapeDayNightAuto,
    setLandscapeParticles,
    setLandscapeProductivityReactive,
  } = useTheme();
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [integrity, setIntegrity] = useState<CompanionIntegrity | null>(null);
  const [latestVersions, setLatestVersions] = useState<{ desktop: string; extension: string } | undefined>(undefined);
  const [rules, setRules] = useState<FocusRuleRow[]>([]);
  const [newPattern, setNewPattern] = useState('');
  const [newType, setNewType] = useState<'domain' | 'app'>('domain');
  const [newCat, setNewCat] = useState<'productive' | 'neutral' | 'distracting'>('productive');

  // Capacity & Schedule

  const [workStartHour, setWorkStartHour] = useState('9');
  const [workEndHour, setWorkEndHour] = useState('18');
  const [breakMinutes, setBreakMinutes] = useState('60');
  const [dailyReviewTime, setDailyReviewTime] = useState('20:00');
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('08:00');
  const [leaveDate, setLeaveDate] = useState('');
  const [approvedLeave, setApprovedLeave] = useState<string[]>([]);

  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [rulesLoaded, setRulesLoaded] = useState(false);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<FocusRuleRow | null>(null);
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, { text: string; error: boolean }>>({});
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const inFlight = useRef(new Set<string>());
  const appearanceEdited = useRef(false);
  const formPattern = useRef<HTMLInputElement>(null);

  const [downloads, setDownloads] = useState<DownloadStatus>({
    extensionAvailable: false,
    desktopExeAvailable: false,
    desktopInstallerAvailable: false,
    installerFilename: null,
  });
  const flashSaved = (text: string) => setFeedback((prev) => ({ ...prev, devices: { text, error: false } }));
  const reportLoad = useCallback((key: string, error?: unknown) => {
    setLoadErrors((previous) => ({ ...previous, [key]: error ? apiErrorMessage(error) : '' }));
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await apiFetch<{
        devices: DeviceRow[];
        integrity?: CompanionIntegrity;
        latestVersions?: { desktop: string; extension: string };
      }>('/api/auth/devices');
      setDevices(res.devices);
      setIntegrity(res.integrity ?? null);
      setLatestVersions(res.latestVersions);
      reportLoad('devices');
    } catch (error) {
      reportLoad('devices', error);
      throw error;
    }
  }, [reportLoad]);

  const loadDownloads = useCallback(async () => {
    try {
      setDownloads(await apiFetch<DownloadStatus>('/api/downloads/status'));
      reportLoad('downloads');
    } catch (error) {
      reportLoad('downloads', error);
    }
  }, [reportLoad]);

  const loadSettings = useCallback(async () => {
    await Promise.all([
      apiFetch<{
        user: {
          landscapeTheme: LandscapeTheme;
          landscapeMode: LandscapeMode;
          landscapeDayNightAuto?: boolean;
          landscapeIntensity?: number;
          landscapeParticles?: boolean;
          landscapeProductivityReactive?: boolean;
        };
      }>('/api/auth/me')
        .then(({ user }) => {
          if (!appearanceEdited.current) {
            setLandscapeTheme(user.landscapeTheme);
            setLandscapeMode(user.landscapeMode);
            if (user.landscapeDayNightAuto !== undefined) setLandscapeDayNightAuto(user.landscapeDayNightAuto);
            if (typeof user.landscapeIntensity === 'number') setLandscapeIntensity(user.landscapeIntensity);
            if (user.landscapeParticles !== undefined) setLandscapeParticles(user.landscapeParticles);
            if (user.landscapeProductivityReactive !== undefined) setLandscapeProductivityReactive(user.landscapeProductivityReactive);
          }
          reportLoad('appearance');
        }).catch((error) => reportLoad('appearance', error)),
      apiFetch<{ rules: FocusRuleRow[] }>('/api/focus-rules')
        .then(({ rules }) => { setRules(rules); setRulesLoaded(true); reportLoad('rules'); })
        .catch((error) => reportLoad('rules', error)),
      apiFetch<{ settings: Schedule; adjustments: { date: string; kind: string }[] }>('/api/capacity')
        .then(({ settings, adjustments }) => {
          setSchedule(settings);
          setApprovedLeave(adjustments.filter((entry) => entry.kind === "leave").map((entry) => entry.date));
          setWorkStartHour(String(settings.workStartHour));
          setWorkEndHour(String(settings.workEndHour));
          setBreakMinutes(String(settings.breakMinutes));
          setDailyReviewTime(settings.dailyReviewTime ?? '20:00');
          setQuietStart(settings.quietHoursStart ?? '');
          setQuietEnd(settings.quietHoursEnd ?? '');
          reportLoad('schedule');
        }).catch((error) => reportLoad('schedule', error)),
    ]);
  }, [reportLoad, setLandscapeDayNightAuto, setLandscapeIntensity, setLandscapeMode, setLandscapeParticles, setLandscapeProductivityReactive, setLandscapeTheme]);

  useEffect(() => { void loadSettings(); void loadDownloads(); }, [loadSettings, loadDownloads]);
  useEffect(() => {
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try { await loadDevices(); } catch { /* Shown beside Connected Devices. */ }
      finally { refreshing = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [loadDevices]);

  async function mutate(key: string, success: string, operation: () => Promise<void>) {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setPending((prev) => ({ ...prev, [key]: true }));
    setFeedback((prev) => ({ ...prev, [key]: { text: '', error: false } }));
    try {
      await operation();
      setFeedback((prev) => ({ ...prev, [key]: { text: success, error: false } }));
    } catch (error) {
      setFeedback((prev) => ({ ...prev, [key]: { text: apiErrorMessage(error), error: true } }));
    } finally {
      inFlight.current.delete(key);
      setPending((prev) => ({ ...prev, [key]: false }));
    }
  }

  const notice = (key: string) => {
    const result = feedback[key];
    if (!result?.text) return null;
    return (
      <p role={result.error ? 'alert' : 'status'} className={result.error ? 'text-sm text-[var(--status-overdue)]' : 'flex items-center gap-1.5 text-sm text-[var(--status-completed)]'}>
        {!result.error && <Check className="h-4 w-4" />} {result.text}
      </p>
    );
  };
  const visibleRules = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rules.filter((rule) => [rule.pattern, rule.category, rule.matchType].some((value) => value.includes(query)));
  }, [rules, search]);

  function saveSchedule() {
    return mutate('schedule', 'Schedule saved', async () => {
      if (!schedule) throw new Error('Reload the schedule before saving.');
      const start = Number(workStartHour);
      const end = Number(workEndHour);
      const breaks = Number(breakMinutes);
      if (!workStartHour || !workEndHour || ![start, end].every((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23)) {
        throw new Error('Enter start and end hours between 0 and 23.');
      }
      const startMinute = start === schedule.workStartHour ? schedule.workStartMinute : 0;
      const endMinute = end === schedule.workEndHour ? schedule.workEndMinute : 0;
      const duration = (end - start) * 60 + endMinute - startMinute;
      if (duration <= 0) throw new Error('End time must be later than start time.');
      if (!breakMinutes || !Number.isInteger(breaks) || breaks < 0 || breaks > 360 || breaks >= duration) {
        throw new Error('Enter a break from 0 to 360 minutes that is shorter than the working day.');
      }
      if (!dailyReviewTime) throw new Error('Enter a daily review time.');
      if (Boolean(quietStart) !== Boolean(quietEnd) || (quietStart && quietStart === quietEnd)) {
        throw new Error('Enter two different quiet hours, or clear both.');
      }
      const { settings } = await apiFetch<{ settings: Schedule }>('/api/capacity', {
        method: 'PUT',
        body: JSON.stringify({
          workStartHour: start, workStartMinute: startMinute, workEndHour: end, workEndMinute: endMinute,
          breakMinutes: breaks, workingDays: schedule.workingDays, dailyReviewTime,
          quietHoursStart: quietStart || null, quietHoursEnd: quietEnd || null,
        }),
      });
      setSchedule(settings);
    });
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[30px] font-semibold tracking-[-0.025em]">Settings &amp; Focus</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
            Configure working schedule, quiet hours, Living Landscape theme, focus rules, and device pairing.
          </p>
        </div>

      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {Object.entries(loadErrors).filter(([, error]) => error).map(([section, error]) => (
          <p role="alert" key={section} className="col-span-full text-sm text-[var(--status-overdue)]">{section}: {error}</p>
        ))}
        {Object.values(loadErrors).some(Boolean) && (
          <button type="button" className="col-span-full justify-self-start rounded-lg border px-3 py-2 text-sm" onClick={() => { void loadSettings(); void loadDownloads(); }}>
            Retry loading settings
          </button>
        )}
        {notice('devices')}
        <InviteTeammateCard />
        <AccountSecurityCard />
        <HelpAndSetupCard />
        {/* Connected Devices (full-width first for instant discoverability) */}
        <ConnectedDevicesSection
          devices={devices}
          integrity={integrity}
          downloads={downloads}
          latestVersions={latestVersions}
          onReload={loadDevices}
          onFlash={flashSaved}
        />

        {/* Working Schedule & Quiet Hours */}
        <section className="glass-primary space-y-4 p-6">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[17px] font-semibold">Capacity &amp; quiet hours</h2>
          </div>

          <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">Start hour</span>
              <input
                type="number"
                min={0}
                max={23}
                value={workStartHour}
                onChange={(e) => setWorkStartHour(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">End hour</span>
              <input
                type="number"
                min={0}
                max={23}
                value={workEndHour}
                onChange={(e) => setWorkEndHour(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">Breaks (min)</span>
              <input
                type="number"
                min={0}
                max={360}
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">Daily review</span>
              <input
                type="time"
                value={dailyReviewTime}
                onChange={(e) => setDailyReviewTime(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-2.5 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">Quiet start</span>
              <input
                type="time"
                value={quietStart}
                onChange={(e) => setQuietStart(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-2.5 tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-secondary)]">Quiet end</span>
              <input
                type="time"
                value={quietEnd}
                onChange={(e) => setQuietEnd(e.target.value)}
                className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-2.5 tabular-nums"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[var(--text-tertiary)]" />
              <input
                type="date"
                aria-label="Approved leave date"
                value={leaveDate}
                onChange={(e) => setLeaveDate(e.target.value)}
                className="h-9 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-2.5 text-[12.5px]"
              />
              <button
                type="button"
                disabled={pending.leave}
                onClick={() => void mutate('leave', 'Approved leave saved', async () => {
                  if (!leaveDate) throw new Error('Choose an approved leave date.');
                  await apiFetch('/api/capacity/adjustments', {
                    method: 'POST',
                    body: JSON.stringify({ date: leaveDate, kind: 'leave', note: 'Approved leave' }),
                  });
                  setApprovedLeave((previous) => Array.from(new Set([leaveDate, ...previous])).sort().reverse());
                })}
                className="h-9 rounded-[var(--radius-control)] border px-3 text-[12.5px] font-medium"
              >
                {pending.leave ? "Saving…" : "Mark approved leave"}
              </button>
            </div>

            <button
              type="button"
              disabled={!schedule || pending.schedule}
              onClick={() => void saveSchedule()}
              className="h-9 rounded-[var(--radius-button)] bg-[var(--action-primary)] px-4 text-[13px] font-medium text-[var(--action-primary-fg)]"
            >
              {pending.schedule ? "Saving…" : "Save schedule"}
            </button>
          </div>
          {notice('schedule')}
          {notice('leave')}
          {approvedLeave.length > 0 && <p className="text-sm text-[var(--text-secondary)]">Approved leave · {approvedLeave.join(', ')}</p>}
        </section>

        {/* Living Landscape & Appearance */}
        <LandscapeSettingsCard onEdited={() => { appearanceEdited.current = true; }} />

        {/* Focus Rules */}
        <section className="glass-primary space-y-4 p-6">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--text-secondary)]" />
            <h2 className="text-[17px] font-semibold">Focus classification rules</h2>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void mutate('rules', editing ? 'Rule updated' : 'Rule added', async () => {
                if (!newPattern.trim()) throw new Error('Enter a domain or application name.');
                const { rule } = await apiFetch<{ rule: FocusRuleRow }>(editing ? '/api/focus-rules/' + editing.id : '/api/focus-rules', {
                  method: editing ? 'PATCH' : 'POST',
                  body: JSON.stringify({ pattern: newPattern.trim(), matchType: newType, category: newCat }),
                });
                setRules((previous) => editing ? previous.map((row) => row.id === rule.id ? rule : row) : [rule, ...previous]);
                setNewPattern('');
                setSearch('');
                setEditing(null);
              });
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              type="text"
              aria-label="Domain or application name"
              ref={formPattern}
              disabled={pending.rules}
              value={newPattern}
              onChange={(e) => setNewPattern(e.target.value)}
              placeholder="e.g. figma.com or code.exe"
              className="h-9 min-w-[160px] flex-1 rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-[13px]"
            />
            <ThemedSelect
              ariaLabel="Rule match type"
              value={newType}
              onChange={(v) => setNewType(v as 'domain' | 'app')}
              size="sm"
              className="min-w-[110px]"
              options={[
                { value: 'domain', label: 'Domain' },
                { value: 'app', label: 'App' },
              ]}
            />
            <ThemedSelect
              ariaLabel="Rule category"
              value={newCat}
              onChange={(v) => setNewCat(v as 'productive' | 'neutral' | 'distracting')}
              size="sm"
              className="min-w-[130px]"
              options={categories}
            />
            <button
              type="submit"
              disabled={!rulesLoaded || pending.rules}
              className="inline-flex h-9 items-center gap-1 rounded-[var(--radius-control)] bg-[var(--action-primary)] px-3 text-[13px] font-medium text-[var(--action-primary-fg)]"
            >
              {pending.rules ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              <span>{pending.rules ? (editing ? 'Saving…' : 'Adding…') : (editing ? 'Save rule' : 'Add')}</span>
            </button>
            {editing && <button type="button" disabled={pending.rules} onClick={() => { setEditing(null); setNewPattern(''); }}>Cancel edit</button>}
          </form>

          {notice('rules')}
          <input type="search" aria-label="Search focus rules" placeholder="Search rules" value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-9 w-full rounded-[var(--radius-control)] border bg-[var(--surface-primary)] px-3 text-sm" />
          <div className="max-h-72 divide-y overflow-y-auto rounded-[var(--radius-task)] border">
            {visibleRules.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-[var(--text-tertiary)]">
                {rulesLoaded ? 'No matching rules.' : loadErrors.rules ? 'Rules could not load.' : 'Loading rules…'}
              </p>
            )}
            {visibleRules.map((rule) => (
              <div key={rule.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]">
                <span className="min-w-0 break-all font-mono">{rule.pattern} <span className="font-sans text-[var(--text-tertiary)]">({rule.matchType})</span></span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="capitalize text-[var(--text-secondary)]">{rule.category}</span>
                  <button type="button" aria-label={'Edit ' + rule.pattern} disabled={pending.rules} className="rounded-md border px-2 py-1"
                    onClick={() => { setEditing(rule); setNewPattern(rule.pattern); setNewType(rule.matchType); setNewCat(rule.category); formPattern.current?.focus(); }}>Edit</button>
                  <button type="button" aria-label={'Delete ' + rule.pattern} disabled={pending.rules} className="rounded-md border px-2 py-1"
                    onClick={() => {
                      if (!window.confirm('Delete the classification for ' + rule.pattern + '?')) return;
                      void mutate('rules', 'Rule deleted', async () => {
                        await apiFetch('/api/focus-rules/' + rule.id, { method: 'DELETE' });
                        setRules((previous) => previous.filter((item) => item.id !== rule.id));
                        if (editing?.id === rule.id) { setEditing(null); setNewPattern(''); }
                      });
                    }}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
