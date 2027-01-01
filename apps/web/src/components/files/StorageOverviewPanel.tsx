'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, HardDrive, Package, RefreshCw, Timer } from 'lucide-react';
import { formatBytesCompact } from '@tracker/shared';
import { apiFetch } from '@/lib/api';

interface StorageOverviewData {
  totalBytes: number;
  temporary: {
    usedBytes: number;
    quotaBytes: number;
    usedPct: number;
    warningLevel: 'normal' | 'warning' | 'critical';
  };
  marketplace: {
    usedBytes: number;
    quotaBytes: number;
    usedPct: number;
    warningLevel: 'normal' | 'warning' | 'critical';
  };
  expiringTodayCount: number;
  expectedReclaimableBytes: number;
  availableDiskBytes: number | null;
  minFreeDiskReserveBytes: number;
  largestFiles: Array<{
    id: string;
    name: string;
    sizeBytes: number;
    storageClass: string;
    expiresAt: string | null;
  }>;
  limits: {
    tempFileMaxMb: number;
    tempTransferMaxMb: number;
    marketplaceFileMaxMb: number;
  };
}

export function StorageOverviewPanel() {
  const [data, setData] = useState<StorageOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<StorageOverviewData>('/api/storage/overview');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load storage overview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="glass-primary rounded-[24px] p-6 text-[13px] text-[var(--text-secondary)]">
        Loading authorized storage overview…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="glass-primary flex items-center justify-between rounded-[24px] p-6 text-[13px]">
        <span className="text-[var(--status-overdue)]">{error || 'Storage data unavailable'}</span>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] font-medium hover:bg-[var(--surface-secondary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  const showDiskWarn =
    data.availableDiskBytes !== null && data.availableDiskBytes < data.minFreeDiskReserveBytes;

  return (
    <div className="space-y-4">
      {(showDiskWarn ||
        data.temporary.warningLevel !== 'normal' ||
        data.marketplace.warningLevel !== 'normal') && (
        <div className="flex items-start gap-2.5 rounded-[16px] border border-[var(--status-approval)]/40 bg-[var(--status-approval)]/10 px-4 py-3 text-[13px] text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-approval)]" />
          <div>
            <p className="font-medium">Storage capacity warning</p>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              {showDiskWarn
                ? 'Server free disk space is below the 15 GB safety reserve. New uploads may be blocked until space clears.'
                : 'One or more storage classes crossed the 75% quota threshold.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="glass-primary rounded-[20px] p-5">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
            <HardDrive className="h-4 w-4" />
            <span>Total authorized</span>
          </div>
          <p className="mt-2 text-[26px] font-semibold tracking-[-0.03em] tabular-nums">
            {formatBytesCompact(data.totalBytes)}
          </p>
          <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
            {data.availableDiskBytes !== null
              ? `${formatBytesCompact(data.availableDiskBytes)} free on server`
              : 'Dynamic disk check active'}
          </p>
        </div>

        <div className="glass-primary rounded-[20px] p-5">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
            <Timer className="h-4 w-4" />
            <span>Temporary transfers (7d)</span>
          </div>
          <p className="mt-2 text-[26px] font-semibold tracking-[-0.03em] tabular-nums">
            {formatBytesCompact(data.temporary.usedBytes)}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${data.temporary.usedPct}%`,
                background:
                  data.temporary.warningLevel === 'critical'
                    ? 'var(--status-overdue)'
                    : data.temporary.warningLevel === 'warning'
                      ? 'var(--status-approval)'
                      : 'var(--status-progress)',
              }}
            />
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)] tabular-nums">
            {data.temporary.usedPct}% of {formatBytesCompact(data.temporary.quotaBytes)} ·{' '}
            {data.expiringTodayCount} expiring soon ({formatBytesCompact(data.expectedReclaimableBytes)})
          </p>
        </div>

        <div className="glass-primary rounded-[20px] p-5">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
            <Package className="h-4 w-4" />
            <span>Marketplace permanent</span>
          </div>
          <p className="mt-2 text-[26px] font-semibold tracking-[-0.03em] tabular-nums">
            {formatBytesCompact(data.marketplace.usedBytes)}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${data.marketplace.usedPct}%`,
                background:
                  data.marketplace.warningLevel === 'critical'
                    ? 'var(--status-overdue)'
                    : data.marketplace.warningLevel === 'warning'
                      ? 'var(--status-approval)'
                      : 'var(--status-productive)',
              }}
            />
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)] tabular-nums">
            {data.marketplace.usedPct}% of {formatBytesCompact(data.marketplace.quotaBytes)} · excluded from 7d purge
          </p>
        </div>
      </div>

      <div className="glass-primary rounded-[20px] p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">Largest authorized files</h3>
          <span className="text-[12px] text-[var(--text-tertiary)]">
            Limits: {data.limits.tempFileMaxMb} MB temp / {data.limits.marketplaceFileMaxMb} MB Marketplace
          </span>
        </div>
        {data.largestFiles.length === 0 ? (
          <p className="text-[13px] text-[var(--text-tertiary)]">No files stored yet.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {data.largestFiles.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
                <span className="min-w-0 truncate font-medium">{f.name}</span>
                <div className="flex shrink-0 items-center gap-3 tabular-nums">
                  <span className="text-[11.5px] text-[var(--text-tertiary)]">
                    {f.storageClass === 'MARKETPLACE_PERMANENT' ? 'Permanent' : '7d temp'}
                  </span>
                  <span className="font-medium">{formatBytesCompact(f.sizeBytes)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
