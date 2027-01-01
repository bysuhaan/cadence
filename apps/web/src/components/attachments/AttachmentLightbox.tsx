'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Download, FileText, X } from 'lucide-react';
import { formatBytes } from '@/components/reports/reportUtils';

export interface LightboxItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewSrc: string | null;
  downloadUrl?: string | null;
  isExpired?: boolean;
}

interface AttachmentLightboxProps {
  items: LightboxItem[];
  activeIndex: number | null;
  onChangeIndex: (idx: number) => void;
  onClose: () => void;
  onDownloadItem?: (item: LightboxItem) => void;
}

export function AttachmentLightbox({
  items,
  activeIndex,
  onChangeIndex,
  onClose,
  onDownloadItem,
}: AttachmentLightboxProps) {
  const open = activeIndex !== null && activeIndex >= 0 && activeIndex < items.length;
  const current = open ? items[activeIndex!] : null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        onChangeIndex((activeIndex! + 1) % items.length);
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        onChangeIndex((activeIndex! - 1 + items.length) % items.length);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, activeIndex, items.length, onChangeIndex, onClose]);

  if (typeof document === 'undefined' || !open || !current) return null;

  const isImage = current.mimeType.startsWith('image/');
  const isPdf = current.mimeType === 'application/pdf';
  const isText = current.mimeType.startsWith('text/');

  return createPortal(
    <AnimatePresence>
      <div
        className="fixed inset-0 z-[120] flex flex-col items-center justify-center p-4 sm:p-8"
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${current.name}`}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/78 backdrop-blur-md"
        />

        {/* Top bar */}
        <div className="relative z-10 mb-3 flex w-full max-w-4xl items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#16181e]/92 px-4 py-2.5 text-white shadow-xl">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-semibold">{current.name}</p>
            <p className="tabular-nums text-[11.5px] text-white/65">
              {formatBytes(current.sizeBytes)} · {activeIndex! + 1} of {items.length}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {(current.downloadUrl || onDownloadItem) && !current.isExpired && (
              <button
                type="button"
                onClick={() => {
                  if (onDownloadItem) {
                    onDownloadItem(current);
                  } else if (current.downloadUrl) {
                    window.open(current.downloadUrl, '_blank', 'noopener,noreferrer');
                  }
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/12 px-3 text-[12px] font-medium text-white hover:bg-white/20"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Center canvas */}
        <motion.div
          key={current.id}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.18 }}
          className="relative z-10 flex max-h-[75vh] w-full max-w-4xl items-center justify-center overflow-hidden rounded-2xl border border-white/12 bg-[#121419]/95 p-3 shadow-2xl"
        >
          {current.isExpired ? (
            <div className="py-16 text-center text-white/75">
              <FileText className="mx-auto mb-2 h-10 w-10 opacity-50" />
              <p className="text-[14px] font-medium">This file has expired and been removed.</p>
            </div>
          ) : isImage && current.previewSrc ? (
            <img
              src={current.previewSrc}
              alt={current.name}
              className="max-h-[70vh] max-w-full rounded-xl object-contain"
            />
          ) : (isPdf || isText) && current.previewSrc ? (
            <iframe
              src={current.previewSrc}
              title={current.name}
              className="h-[68vh] w-full rounded-xl bg-white"
            />
          ) : (
            <div className="py-16 text-center text-white/80">
              <FileText className="mx-auto mb-2 h-10 w-10 opacity-60" />
              <p className="text-[14px] font-medium">{current.name}</p>
              <p className="mt-1 text-[12px] text-white/55">
                Preview unavailable for this file type. Use Download to open locally.
              </p>
            </div>
          )}

          {items.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous attachment"
                onClick={() => onChangeIndex((activeIndex! - 1 + items.length) % items.length)}
                className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Next attachment"
                onClick={() => onChangeIndex((activeIndex! + 1) % items.length)}
                className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}
