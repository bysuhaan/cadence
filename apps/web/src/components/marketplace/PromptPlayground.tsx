'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy, Save } from 'lucide-react';
import {
  extractPromptVariables,
  renderPromptTemplate,
  type PromptVariableDef,
} from '@tracker/shared';
import { apiFetch } from '@/lib/api';
import { SafeMarkdown } from './SafeMarkdown';
import { ThemedSelect } from '@/components/ui/ThemedSelect';

interface PromptPlaygroundProps {
  resourceId: string;
  template: string;
  variableDefs?: PromptVariableDef[];
  initialPresets?: Array<{ id: string; name: string; valuesJson: Record<string, string> }>;
  onCopy?: (mode: 'rendered' | 'raw') => void;
}

export function PromptPlayground({
  resourceId,
  template,
  variableDefs = [],
  initialPresets = [],
  onCopy,
}: PromptPlaygroundProps) {
  const detectedKeys = useMemo(() => extractPromptVariables(template), [template]);
  const defMap = useMemo(() => new Map(variableDefs.map((d) => [d.key, d])), [variableDefs]);

  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const def of variableDefs) {
      if (def.defaultValue) init[def.key] = def.defaultValue;
    }
    return init;
  });
  const [viewMode, setViewMode] = useState<'formatted' | 'raw'>('formatted');
  const [copied, setCopied] = useState<'rendered' | 'raw' | null>(null);
  const [presets, setPresets] = useState(initialPresets);
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  const rendered = useMemo(
    () => renderPromptTemplate(template, values, variableDefs),
    [template, values, variableDefs]
  );

  const copyText = async (text: string, mode: 'rendered' | 'raw') => {
    await navigator.clipboard.writeText(text);
    setCopied(mode);
    onCopy?.(mode);
    void apiFetch(`/api/marketplace/resources/${resourceId}/use`, {
      method: 'POST',
      body: JSON.stringify({ action: 'copy_prompt' }),
    }).catch(() => {});
    setTimeout(() => setCopied(null), 1600);
  };

  const savePreset = async () => {
    if (!presetName.trim() || savingPreset) return;
    setSavingPreset(true);
    try {
      const safeValues: Record<string, string> = {};
      for (const key of detectedKeys) {
        if (!defMap.get(key)?.sensitive && values[key]) {
          safeValues[key] = values[key];
        }
      }
      const res = await apiFetch<{
        preset: { id: string; name: string; valuesJson: Record<string, string> };
      }>(`/api/marketplace/resources/${resourceId}/presets`, {
        method: 'POST',
        body: JSON.stringify({ name: presetName.trim(), values: safeValues }),
      });
      setPresets((prev) => [res.preset, ...prev]);
      setPresetName('');
    } finally {
      setSavingPreset(false);
    }
  };

  return (
    <div className="space-y-4">
      {detectedKeys.length > 0 && (
        <div className="space-y-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
              Variables ({detectedKeys.length})
            </h4>
            {presets.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setValues((prev) => ({ ...prev, ...p.valuesJson }))}
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-0.5 text-[11.5px] font-medium hover:bg-[var(--surface-secondary)]"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {detectedKeys.map((key) => {
              const def = defMap.get(key);
              const label = def?.label || key.replace(/_/g, ' ');
              const val = values[key] ?? '';
              const placeholder = def?.exampleValue || def?.defaultValue || `Enter ${label}`;
              return (
                <div key={key} className={def?.type === 'multiline' ? 'sm:col-span-2' : ''}>
                  <label className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                    <span>{label}</span>
                    {def?.required && <span className="text-[var(--status-overdue)]">*</span>}
                    {def?.sensitive && (
                      <span className="text-[10.5px] text-[var(--status-approval)]">(not saved)</span>
                    )}
                  </label>
                  {def?.type === 'multiline' ? (
                    <textarea
                      rows={3}
                      value={val}
                      onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                      placeholder={placeholder}
                      className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] outline-none"
                    />
                  ) : def?.type === 'select' && def.options?.length ? (
                    <ThemedSelect
                      value={val}
                      onChange={(next) => setValues((prev) => ({ ...prev, [key]: next }))}
                      placeholder="Select…"
                      options={def.options.map((opt) => ({ value: opt, label: opt }))}
                      ariaLabel={label}
                      className="w-full"
                    />
                  ) : (
                    <input
                      type={def?.type === 'number' ? 'number' : def?.sensitive ? 'password' : 'text'}
                      value={val}
                      onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                      placeholder={placeholder}
                      className="h-9 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[13px] outline-none"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Save private preset name…"
              className="h-8 flex-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-[12px] outline-none"
            />
            <button
              type="button"
              disabled={!presetName.trim() || savingPreset}
              onClick={() => void savePreset()}
              className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 text-[12px] font-medium disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" /> Save preset
            </button>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-[16px] border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
          <div className="flex items-center gap-1 rounded-[9px] bg-[var(--surface-secondary)] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setViewMode('formatted')}
              className={`rounded-[7px] px-2.5 py-1 font-medium ${viewMode === 'formatted' ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              Formatted
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`rounded-[7px] px-2.5 py-1 font-medium ${viewMode === 'raw' ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-secondary)]'}`}
            >
              Raw
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(template, 'raw')}
              className="inline-flex h-8 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] px-2.5 text-[12px] font-medium hover:bg-[var(--surface-secondary)]"
            >
              {copied === 'raw' ? <Check className="h-3.5 w-3.5 text-[var(--status-productive)]" /> : <Copy className="h-3.5 w-3.5" />}
              Copy template
            </button>
            <button
              type="button"
              onClick={() => void copyText(rendered, 'rendered')}
              className="inline-flex h-8 items-center gap-1 rounded-[9px] bg-[var(--action-primary)] px-3 text-[12px] font-medium text-[var(--action-primary-fg)]"
            >
              {copied === 'rendered' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {detectedKeys.length > 0 ? 'Copy with variables' : 'Copy prompt'}
            </button>
          </div>
        </div>
        <div className="max-h-[360px] overflow-y-auto p-4">
          {viewMode === 'raw' ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-[var(--text-primary)]">
              {rendered}
            </pre>
          ) : (
            <SafeMarkdown content={rendered} />
          )}
        </div>
      </div>
    </div>
  );
}
