// File System Access feature detection for the set picker's directory mode.
// Structural types (not lib.dom's) so the picked handle is typed as exactly
// what the store tap consumes — the browser's real FileSystemDirectoryHandle
// satisfies WyredDirectoryHandle as-is.

import type { WyredDirectoryHandle } from '../storeTap';

export type PickedDirectoryHandle = WyredDirectoryHandle & { readonly name: string };

interface DirectoryPickerHost {
  showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<PickedDirectoryHandle>;
}

/**
 * The directory picker, or null when this browser lacks the API (it is
 * Chromium-only). Feature detection only — the returned function MUST be
 * invoked inside a user gesture (click handlers), per the API's activation
 * requirement.
 */
export function directoryPicker(): (() => Promise<PickedDirectoryHandle>) | null {
  const host = globalThis as unknown as DirectoryPickerHost;
  const picker = host.showDirectoryPicker;
  if (typeof picker !== 'function') return null;
  return () => picker.call(globalThis, { mode: 'read' });
}

/** True when `err` is the user cancelling the picker (not an error state). */
export function isPickerCancel(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}
