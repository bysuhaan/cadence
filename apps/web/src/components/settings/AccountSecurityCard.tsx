'use client';

import React, { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, LoaderCircle, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';

export function AccountSecurityCard() {
  const { currentUserId, members, logoutSession, setSetupModalOpen, applyTrackingStatuses } = useWorkspace();
  const me = members.find((m) => m.id === currentUserId) ?? null;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwFeedback, setPwFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const [testing, setTesting] = useState(false);
  const [lastCheck, setLastCheck] = useState<{
    checkedAt: string;
    overall: string;
    desktop: string;
    extension: string;
  } | null>(null);

  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwFeedback(null);
    if (newPassword.length < 10) {
      setPwFeedback({ text: 'Choose a password with at least 10 characters.', error: true });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwFeedback({ text: 'New passwords do not match.', error: true });
      return;
    }
    setSavingPw(true);
    try {
      const res = await apiFetch<{ token?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (typeof window !== 'undefined' && res.token) {
        window.localStorage.setItem('tracker_token', res.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwFeedback({ text: 'Password updated with Argon2id. Other sessions signed out.', error: false });
    } catch (err) {
      setPwFeedback({ text: apiErrorMessage(err), error: true });
    } finally {
      setSavingPw(false);
    }
  };

  const handleTestConnections = async () => {
    setTesting(true);
    try {
      const res = await apiFetch<{
        checkedAt: string;
        overall: string;
        desktop: { state: string };
        extension: { state: string };
        summary?: Parameters<typeof applyTrackingStatuses>[0][number];
      }>('/api/tracking/check', { method: 'POST', body: '{}' });
      setLastCheck({
        checkedAt: res.checkedAt,
        overall: res.overall,
        desktop: res.desktop.state,
        extension: res.extension.state,
      });
      if (res.summary) applyTrackingStatuses([res.summary]);
    } catch {
      setLastCheck({
        checkedAt: new Date().toISOString(),
        overall: 'unknown',
        desktop: 'unknown',
        extension: 'unknown',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleLogoutAll = async () => {
    setLoggingOutAll(true);
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST', body: '{}' });
      await logoutSession();
    } finally {
      setLoggingOutAll(false);
    }
  };

  return (
    <section className="glass-primary col-span-full space-y-5 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4.5 w-4.5 text-[var(--text-secondary)]" />
          <div>
            <h2 className="text-[17px] font-semibold">Account &amp; security</h2>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Signed in as{' '}
              <strong className="font-semibold text-[var(--text-primary)]">
                {me?.displayName || me?.name || 'Account'}
              </strong>
              {me?.username && (
                <span className="ml-1.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                  @{me.username}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTestConnections()}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[12.5px] font-medium hover:bg-[var(--surface-secondary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
            <span>Test all connections</span>
          </button>
          <button
            type="button"
            onClick={() => setSetupModalOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-3 text-[12.5px] font-medium text-[var(--action-primary-fg)]"
          >
            <span>Guided setup</span>
          </button>
          <button
            type="button"
            disabled={loggingOutAll}
            onClick={() => void handleLogoutAll()}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[var(--status-overdue)]/40 bg-[var(--status-overdue-soft)] px-3 text-[12.5px] font-medium text-[var(--status-overdue)] disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Log out all devices</span>
          </button>
        </div>
      </div>

      {lastCheck && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3.5 py-2 text-[12px]">
          <span className="font-semibold text-[var(--text-primary)]">
            Last verified: {new Date(lastCheck.checkedAt).toLocaleTimeString()}
          </span>
          <span className="text-[var(--text-secondary)]">
            Focus Island: <strong className="capitalize text-[var(--text-primary)]">{lastCheck.desktop.replace('_', ' ')}</strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Extension: <strong className="capitalize text-[var(--text-primary)]">{lastCheck.extension.replace('_', ' ')}</strong>
          </span>
        </div>
      )}

      <form onSubmit={handlePasswordChange} className="grid gap-3 border-t border-[var(--hairline)] pt-4 sm:grid-cols-4 sm:items-end">
        <label className="space-y-1">
          <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <KeyRound className="h-3 w-3" />
            Current password
          </span>
          <div className="relative">
            <input
              type={showPw ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="h-9 w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] pl-3 pr-8 text-[13px]"
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              aria-label="Toggle password visibility"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            >
              {showPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        </label>
        <label className="space-y-1">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">New password</span>
          <input
            type={showPw ? 'text' : 'password'}
            required
            minLength={10}
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="10+ characters"
            className="h-9 w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[13px]"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">Confirm password</span>
          <input
            type={showPw ? 'text' : 'password'}
            required
            minLength={10}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-[13px]"
          />
        </label>
        <button
          type="submit"
          disabled={savingPw}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--action-primary)] px-4 text-[12.5px] font-semibold text-[var(--action-primary-fg)] disabled:opacity-50"
        >
          {savingPw ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          <span>Update password</span>
        </button>
      </form>

      {pwFeedback && (
        <p
          role="alert"
          className="text-[12px] font-medium"
          style={{ color: pwFeedback.error ? 'var(--status-overdue)' : 'var(--status-completed)' }}
        >
          {pwFeedback.text}
        </p>
      )}
    </section>
  );
}
