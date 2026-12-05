// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const routerMocks = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

const actionMocks = vi.hoisted(() => ({
  inspectLargestFileForDeleteAction: vi.fn(),
  deleteSingleStorageFileAction: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMocks,
}));

vi.mock('@/lib/system-usage/actions', () => ({
  inspectLargestFileForDeleteAction: actionMocks.inspectLargestFileForDeleteAction,
  deleteSingleStorageFileAction: actionMocks.deleteSingleStorageFileAction,
}));

import { LargestFilesTable } from '@/components/system-usage/largest-files-table';

const SAMPLE_FILES = [
  {
    bucket: 'banners',
    name: 'campaigns/festive-hero.webp',
    sizeBytes: 3_145_728, // 3.00 MB
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    bucket: 'banner-drafts',
    name: 'banners/_draft/orphan-draft.webp',
    sizeBytes: 1_048_576, // 1.00 MB
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
];

describe('LargestFilesTable UI (Super Admin System Usage)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('hides Delete controls when isSuperAdmin is false', () => {
    render(<LargestFilesTable files={SAMPLE_FILES} isSuperAdmin={false} />);
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('shows Delete buttons next to each file for Super Admin and deletes a draft/orphan file after confirmation', async () => {
    actionMocks.inspectLargestFileForDeleteAction.mockResolvedValue({
      ok: true,
      inspection: {
        bucket: 'banner-drafts',
        path: 'banners/_draft/orphan-draft.webp',
        fileName: 'orphan-draft.webp',
        exists: true,
        sizeBytes: 1_048_576,
        mimeType: 'image/webp',
        updatedAt: '2026-12-02T00:00:00.000Z',
        classification: 'orphan_or_draft',
        canDelete: true,
        requiresForceConfirmation: false,
        blockReason: null,
        dependencies: [],
      },
    });
    actionMocks.deleteSingleStorageFileAction.mockResolvedValue({
      ok: true,
      bucket: 'banner-drafts',
      path: 'banners/_draft/orphan-draft.webp',
      sizeBytes: 1_048_576,
      deletedAt: '2026-12-05T12:00:00.000Z',
    });

    const user = userEvent.setup();
    render(<LargestFilesTable files={SAMPLE_FILES} isSuperAdmin={true} />);

    const desktopTable = screen.getByTestId('largest-files-desktop-table');
    const deleteButtons = within(desktopTable).getAllByRole('button', { name: /delete/i });
    expect(deleteButtons).toHaveLength(2);

    // Click Delete on the second file (orphan draft)
    await user.click(deleteButtons[1]!);

    const dialog = await screen.findByRole('dialog');
    // Confirmation popup displays filename, bucket, and file size
    expect(within(dialog).getByText('orphan-draft.webp')).toBeTruthy();
    expect(within(dialog).getByText('banner-drafts')).toBeTruthy();
    expect(within(dialog).getByText(/1\.00 MB/)).toBeTruthy();

    // Wait for dependency check to finish — no active dependencies, Confirm Delete enabled directly
    await waitFor(() => {
      expect(within(dialog).getByText(/No active dependencies found/i)).toBeTruthy();
    });

    const confirmBtn = within(dialog).getByRole('button', { name: /confirm delete/i });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(false);

    await user.click(confirmBtn);

    await waitFor(() => {
      expect(actionMocks.deleteSingleStorageFileAction).toHaveBeenCalledWith({
        bucket: 'banner-drafts',
        path: 'banners/_draft/orphan-draft.webp',
        expectedSizeBytes: 1_048_576,
        confirmActiveDependency: false,
        reason: null,
      });
    });

    // Triggers router.refresh() to reload Storage Used, file count, and Largest Files
    expect(routerMocks.refresh).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(/Storage metrics and Largest Files have been refreshed/i),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Super Admin Audit Log/i }).getAttribute('href'),
    ).toBe('/admin/control-center?tab=audit');
  });

  it('warns and disables Confirm Delete until explicit confirmation checkbox is checked when file has active dependencies', async () => {
    actionMocks.inspectLargestFileForDeleteAction.mockResolvedValue({
      ok: true,
      inspection: {
        bucket: 'banners',
        path: 'campaigns/festive-hero.webp',
        fileName: 'festive-hero.webp',
        exists: true,
        sizeBytes: 3_145_728,
        mimeType: 'image/webp',
        updatedAt: '2026-12-01T00:00:00.000Z',
        classification: 'active_dependency',
        canDelete: true,
        requiresForceConfirmation: true,
        blockReason: null,
        dependencies: [
          {
            entityType: 'banner',
            entityLabel: 'Banner',
            entityId: 'b-1',
            entityName: 'Festive Hero Campaign',
            field: 'banners.image_url',
            isActive: true,
            statusLabel: 'Active live banner',
          },
        ],
      },
    });
    actionMocks.deleteSingleStorageFileAction.mockResolvedValue({
      ok: true,
      bucket: 'banners',
      path: 'campaigns/festive-hero.webp',
      sizeBytes: 3_145_728,
      deletedAt: '2026-12-05T12:05:00.000Z',
    });

    const user = userEvent.setup();
    render(<LargestFilesTable files={SAMPLE_FILES} isSuperAdmin={true} />);

    const desktopTable = screen.getByTestId('largest-files-desktop-table');
    const firstDeleteBtn = within(desktopTable).getAllByRole('button', { name: /delete/i })[0]!;
    await user.click(firstDeleteBtn);

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText(/Warning: File is currently used in/i)).toBeTruthy();
    });
    expect(within(dialog).getByText(/Festive Hero Campaign/)).toBeTruthy();

    const confirmBtn = within(dialog).getByRole('button', { name: /confirm delete/i }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    // Explicitly check the override checkbox
    const checkbox = within(dialog).getByRole('checkbox');
    await user.click(checkbox);
    expect(confirmBtn.disabled).toBe(false);

    await user.click(confirmBtn);
    await waitFor(() => {
      expect(actionMocks.deleteSingleStorageFileAction).toHaveBeenCalledWith(
        expect.objectContaining({
          bucket: 'banners',
          path: 'campaigns/festive-hero.webp',
          confirmActiveDependency: true,
        }),
      );
    });
  });

  it('displays a clear error alert inside the modal if deletion fails', async () => {
    actionMocks.inspectLargestFileForDeleteAction.mockResolvedValue({
      ok: true,
      inspection: {
        bucket: 'banner-drafts',
        path: 'banners/_draft/orphan-draft.webp',
        fileName: 'orphan-draft.webp',
        exists: true,
        sizeBytes: 1_048_576,
        mimeType: 'image/webp',
        updatedAt: '2026-12-02T00:00:00.000Z',
        classification: 'orphan_or_draft',
        canDelete: true,
        requiresForceConfirmation: false,
        blockReason: null,
        dependencies: [],
      },
    });
    actionMocks.deleteSingleStorageFileAction.mockResolvedValue({
      ok: false,
      code: 'STORAGE_DELETE_FAILED',
      error: 'Failed to delete "orphan-draft.webp" from "banner-drafts": Storage lock conflict',
    });

    const user = userEvent.setup();
    render(<LargestFilesTable files={SAMPLE_FILES} isSuperAdmin={true} />);

    const desktopTable = screen.getByTestId('largest-files-desktop-table');
    await user.click(within(desktopTable).getAllByRole('button', { name: /delete/i })[1]!);

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(within(dialog).getByText(/No active dependencies found/i)).toBeTruthy();
    });

    await user.click(within(dialog).getByRole('button', { name: /confirm delete/i }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('Storage lock conflict');
    expect(routerMocks.refresh).not.toHaveBeenCalled();
  });
});
