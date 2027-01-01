'use client';

import React, { useState } from 'react';

interface ReasonFieldProps {
  label?: string;
  suggestions: string[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  rows?: number;
}

export function ReasonField({
  label = 'Reason',
  suggestions,
  value,
  onChange,
  placeholder = 'Write your own reason…',
  required = false,
  rows = 2,
}: ReasonFieldProps) {
  const [customExpanded, setCustomExpanded] = useState(
    Boolean(value && !suggestions.includes(value))
  );

  return (
    <div className="space-y-2">
      {label && (
        <label className="block text-[12.5px] font-medium text-[var(--text-secondary)]">
          {label}
          {required && <span className="ml-0.5 text-[var(--status-overdue)]">*</span>}
        </label>
      )}

      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((preset) => {
          const active = value === preset && !customExpanded;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setCustomExpanded(false);
                onChange(preset);
              }}
              className="rounded-[10px] border px-2.5 py-1.5 text-[12px] font-medium transition-colors"
              style={{
                backgroundColor: active ? 'var(--action-primary)' : 'var(--surface-secondary)',
                borderColor: active ? 'var(--action-primary)' : 'var(--border-subtle)',
                color: active ? 'var(--action-primary-fg)' : 'var(--text-secondary)',
              }}
            >
              {preset}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setCustomExpanded(true);
            if (suggestions.includes(value)) onChange('');
          }}
          className="rounded-[10px] border px-2.5 py-1.5 text-[12px] font-medium transition-colors"
          style={{
            backgroundColor: customExpanded ? 'var(--action-primary)' : 'var(--surface-primary)',
            borderColor: customExpanded ? 'var(--action-primary)' : 'var(--border-subtle)',
            color: customExpanded ? 'var(--action-primary-fg)' : 'var(--text-primary)',
          }}
        >
          Write your own reason
        </button>
      </div>

      {(customExpanded || !suggestions.includes(value)) && (
        <textarea
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--status-progress)]"
        />
      )}
    </div>
  );
}
