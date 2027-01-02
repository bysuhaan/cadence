'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { Eye, EyeOff, LoaderCircle, Lock } from 'lucide-react';
import { apiFetch, apiErrorMessage } from '@/lib/api';
import { useWorkspace } from '@/components/shell/WorkspaceProvider';

export default function LoginPage() {
  const router = useRouter();
  const { onAuthSuccess } = useWorkspace();

  const [step, setStep] = useState<'login' | 'change_password'>('login');
  const [joining, setJoining] = useState(false);
  const [name, setName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [staySignedIn, setStaySignedIn] = useState(true);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{
        token: string;
        user: {
          username?: string | null;
          displayName?: string | null;
          mustChangePassword?: boolean;
          onboardingCompletedAt?: string | null;
          onboardingDismissedAt?: string | null;
        };
      }>(joining ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(joining ? {
          email: username.trim(), name: name.trim(), password, inviteCode: inviteCode.trim(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        } : {
          username: username.trim(),
          password,
          staySignedIn,
        }),
      });
      if (typeof window !== 'undefined') {
        if (staySignedIn) {
          window.localStorage.setItem('tracker_token', res.token);
        } else {
          window.sessionStorage.setItem('tracker_token', res.token);
          window.localStorage.setItem('tracker_token', res.token);
        }
      }
      if (res.user.mustChangePassword) {
        setStep('change_password');
        return;
      }
      await onAuthSuccess();
      const needsOnboarding =
        !res.user.onboardingCompletedAt && !res.user.onboardingDismissedAt;
      router.push(needsOnboarding ? '/onboarding' : '/my-day');
    } catch (err: unknown) {
      setError(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (newPassword.length < 10) {
      setError('Choose a password with at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: password,
          newPassword,
        }),
      });
      if (typeof window !== 'undefined' && res.token) {
        window.localStorage.setItem('tracker_token', res.token);
      }
      await onAuthSuccess();
      router.push('/onboarding');
    } catch (err: unknown) {
      setError(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
        className="glass-floating relative z-10 w-full max-w-[410px] space-y-6 rounded-[28px] p-8 text-[var(--text-primary)]"
      >
        {/* Minimal Cadence Logo */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[13px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] shadow-sm">
            <span className="h-4.5 w-4.5 rounded-[5px] border-[2.4px] border-[var(--text-primary)]" />
          </div>
          <h1 className="mt-4 text-[24px] font-semibold tracking-[-0.025em]">
            {step === 'login' ? joining ? 'Join Cadence' : 'Welcome back' : 'Create your password'}
          </h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            {step === 'login'
              ? joining ? 'Use the email your teammate invited.' : 'Sign in to Cadence.'
              : 'Replace your temporary password before continuing.'}
          </p>
        </div>

        {step === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                {joining ? 'Email' : 'Username or email'}
              </label>
              <input
                id="login-username"
                name="username"
                type={joining ? 'email' : 'text'}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={joining ? 'Email' : 'Username or email'}
                className="mt-1.5 h-11 w-full rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3.5 text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--status-progress)]"
              />
            </div>

            {joining && (
              <>
                <label className="block text-sm">Your name
                  <input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-[var(--control-border)] bg-[var(--surface-primary)] px-3" />
                </label>
                <label className="block text-sm">Invite code
                  <input required minLength={6} maxLength={64} autoComplete="one-time-code" value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-[var(--control-border)] bg-[var(--surface-primary)] px-3" />
                </label>
              </>
            )}
            <div>
              <label
                htmlFor="login-password"
                className="block text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={joining ? 'new-password' : 'current-password'}
                  minLength={joining ? 8 : undefined}
                  maxLength={joining ? 128 : undefined}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={joining ? 'At least 8 characters' : 'Enter your password'}
                  className="h-11 w-full rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] pl-3.5 pr-10 text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--status-progress)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {!joining && <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={staySignedIn}
                onChange={(e) => setStaySignedIn(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--action-primary)]"
              />
              <span>Stay signed in</span>
            </label>}

            {error && (
              <p role="alert" className="text-[12.5px] font-medium text-[var(--status-overdue)]">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--action-primary)] text-[14px] font-semibold text-[var(--action-primary-fg)] shadow-sm transition hover:opacity-95 disabled:opacity-55"
            >
              {submitting && <LoaderCircle className="h-4 w-4 animate-spin" />}
              <span>{joining ? (submitting ? 'Joining…' : 'Join workspace') : (submitting ? 'Signing in…' : 'Sign in')}</span>
            </button>
            <button type="button" disabled={submitting} className="w-full text-sm underline underline-offset-4"
              onClick={() => {
                setJoining(!joining);
                setPassword('');
                setShowPassword(false);
                setError(null);
              }}>
              {joining ? 'Back to sign in' : 'Have an invite code? Join workspace'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSetNewPassword} className="space-y-4">
            <div className="flex items-center gap-2 rounded-[12px] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Minimum 10 characters. You&apos;ll use this from now on.</span>
            </div>

            <div>
              <label
                htmlFor="new-password"
                className="block text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                New password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-11 w-full rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] pl-3.5 pr-10 text-[14px] outline-none focus:border-[var(--status-progress)]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[var(--text-secondary)]"
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="block text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                Confirm new password
              </label>
              <input
                id="confirm-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 h-11 w-full rounded-[12px] border border-[var(--control-border)] bg-[var(--surface-primary)] px-3.5 text-[14px] outline-none focus:border-[var(--status-progress)]"
              />
            </div>

            {error && (
              <p role="alert" className="text-[12.5px] font-medium text-[var(--status-overdue)]">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--action-primary)] text-[14px] font-semibold text-[var(--action-primary-fg)] disabled:opacity-55"
            >
              {submitting && <LoaderCircle className="h-4 w-4 animate-spin" />}
              <span>{submitting ? 'Saving…' : 'Save password & continue'}</span>
            </button>
          </form>
        )}
      </motion.div>
    </main>
  );
}
