'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import {
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  Copy,
  EyeOff,
  Loader2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  archiveBannerAction,
  deleteBannerAction,
  duplicateBannerAction,
  publishBannerAction,
  reorderBannerAction,
  restoreBannerAction,
  toggleBannerActiveAction,
  unpublishBannerAction,
} from '@/lib/admin/banners-actions';
import type { DerivedBannerStatus } from '@/lib/storefront/banner-schedule';

/**
 * Per-banner lifecycle controls.
 *
 * Every control maps to exactly one Server Action, and each action re-checks
 * `banners.manage` on the server — this component is a convenience, not the
 * permission boundary. The set shown depends on the row's derived status so an
 * operator cannot "publish" an archived banner or "restore" a live one:
 *
 *   draft     → Publish, Edit, Duplicate, Delete
 *   scheduled → Unpublish (back to draft), Edit, Duplicate
 *   live      → Pause/Resume, Unpublish, Edit, Duplicate
 *   paused    → Resume, Unpublish, Edit, Duplicate
 *   expired   → Republish (extends by re-publishing), Edit, Archive
 *   archived  → Restore, Edit, Delete
 *
 * Destructive actions ask first; a failed action shows its message in the row
 * instead of closing silently.
 */
export function BannerRowActions({
  bannerId,
  isActive,
  status,
  derivedStatus,
  isFirst,
  isLast,
}: {
  bannerId: string;
  isActive: boolean;
  status: 'draft' | 'published';
  /** Derived (live/scheduled/expired/…) — enables Archive/Restore. */
  derivedStatus?: DerivedBannerStatus;
  isFirst?: boolean;
  isLast?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const derived = derivedStatus ?? (status === 'published' ? (isActive ? 'live' : 'paused') : 'draft');
  const archived = derived === 'archived';
  const published = status === 'published';

  function run(action: () => Promise<void>) {
    setError(null);
    startTransition(async () => {
      try {
        await action();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'That did not work. Please retry.');
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center justify-end gap-1">
        {/* Visibility toggle: keeps the row published but hides it immediately. */}
        {!archived ? (
          <IconButton
            label={isActive ? 'Pause this banner' : 'Resume this banner'}
            onClick={() => run(() => toggleBannerActiveAction(bannerId, !isActive))}
            disabled={pending}
          >
            {isActive ? <PauseCircle className="h-4 w-4" aria-hidden="true" /> : <PlayCircle className="h-4 w-4" aria-hidden="true" />}
          </IconButton>
        ) : null}

        {!archived ? (
          published ? (
            <IconButton label="Unpublish (back to draft)" onClick={() => run(() => unpublishBannerAction(bannerId))} disabled={pending}>
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          ) : (
            <IconButton label="Publish this banner" onClick={() => run(() => publishBannerAction(bannerId))} disabled={pending}>
              <Send className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          )
        ) : (
          <IconButton label="Restore this banner" onClick={() => run(() => restoreBannerAction(bannerId))} disabled={pending}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        )}

        <Link
          href={`/admin/banners/${bannerId}`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-500 transition hover:bg-ink-100 hover:text-ink-900"
          aria-label="Edit this banner"
          title="Edit"
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </Link>

        <IconButton label="Duplicate this banner" onClick={() => run(() => duplicateBannerAction(bannerId))} disabled={pending}>
          <Copy className="h-4 w-4" aria-hidden="true" />
        </IconButton>

        {/* Reordering is a real priority change shared with the storefront. */}
        <IconButton
          label="Move up in priority"
          onClick={() => run(() => reorderBannerAction(bannerId, 'up'))}
          disabled={pending || isFirst}
        >
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <IconButton
          label="Move down in priority"
          onClick={() => run(() => reorderBannerAction(bannerId, 'down'))}
          disabled={pending || isLast}
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </IconButton>

        {archived ? (
          <IconButton
            label="Delete this banner permanently"
            onClick={() => {
              if (!window.confirm('Delete this banner permanently? Its artwork is removed too. This cannot be undone.')) return;
              run(() => deleteBannerAction(bannerId));
            }}
            disabled={pending}
            tone="danger"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        ) : (
          <IconButton label="Archive this banner" onClick={() => run(() => archiveBannerAction(bannerId))} disabled={pending}>
            <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        )}

        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-400" aria-hidden="true" /> : null}
      </div>

      {/* A failure the operator can actually act on. */}
      {error ? (
        <p className="max-w-[220px] rounded-md bg-amber-50 px-2 py-1 text-right text-[11px] font-medium leading-4 text-amber-800">
          {error}
        </p>
      ) : null}

      {/* Screen-reader summary of the current state for this row. */}
      <span className="sr-only">
        Status {derived}
        {isActive ? ', visible' : ', switched off'}
      </span>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  tone = 'default',
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  tone?: 'default' | 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={
        tone === 'danger'
          ? 'inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-500 transition hover:bg-amber-50 hover:text-amber-800 disabled:cursor-not-allowed disabled:opacity-40'
          : 'inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-500 transition hover:bg-ink-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-40'
      }
    >
      {children}
    </button>
  );
}
