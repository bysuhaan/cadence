'use client';

import { useState, type FormEvent } from 'react';
import { apiErrorMessage, apiFetch } from '@/lib/api';

export function InviteTeammateCard() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch<{ inviteCode: string }>('/api/auth/invites', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setCode(result.inviteCode);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="glass-primary col-span-full space-y-3 p-6">
      <h2 className="text-[17px] font-semibold">Invite a teammate</h2>
      <p className="text-sm text-[var(--text-secondary)]">
        New members can see the shared board and invite others. Cadence does not send email.
      </p>
      {code ? (
        <div role="status" className="space-y-3 text-sm">
          <p>Share this single-use code privately with <strong>{email}</strong>. It expires in seven days.</p>
          <code className="block select-all text-xl tracking-widest">{code}</code>
          <p>Choose Join workspace on the sign-in page and use the invited email.</p>
          <button type="button" className="glass-interactive rounded-xl px-4 py-2"
            onClick={() => { setEmail(''); setCode(''); }}>
            Invite another teammate
          </button>
        </div>
      ) : (
        <form onSubmit={invite} className="flex flex-wrap gap-2">
          <input type="email" required maxLength={255} aria-label="Teammate email" placeholder="friend@example.com"
            disabled={busy} value={email} onChange={(event) => setEmail(event.target.value)}
            className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--control-border)] bg-[var(--surface-primary)] px-3 text-sm" />
          <button type="submit" disabled={busy}
            className="h-11 rounded-xl bg-[var(--action-primary)] px-4 text-sm font-semibold text-[var(--action-primary-fg)]">
            {busy ? 'Creating…' : 'Create invite code'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-[var(--status-overdue)]">{error}</p>}
    </section>
  );
}
