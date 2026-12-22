import { invoke } from '@tauri-apps/api/core';
import { restoreEqBands, loadSavedEqBands } from './desktopAudio';
import { getSetting, isTauriRuntime } from './tauri';
import { useLibraryStore } from '../stores/useLibraryStore';

/** Legacy Vesper app package id. Cueform only ever queries or launches this one package. */
export const VESPER_PACKAGE_NAME = 'com.agmusic.app';

/** localStorage flag set once the user taps "Not now" or "Done" on the Android migration card. */
export const VESPER_MIGRATION_DISMISSED_KEY = 'vesper_migration_dismissed';

/** localStorage flag set once the desktop "library imported" notice has been shown. */
export const VESPER_MIGRATION_ACKNOWLEDGED_KEY = 'vesper_migration_acknowledged';

export interface VesperMigrationStatus {
  supported: boolean;
  vesperFound: boolean;
  migrated: boolean;
  message: string;
}

function readFlag(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, '1');
    }
  } catch {
    // Storage unavailable: the prompt may reappear next launch, which is harmless.
  }
}

export function isVesperMigrationDismissed(): boolean {
  return readFlag(VESPER_MIGRATION_DISMISSED_KEY);
}

export function dismissVesperMigrationPrompt(): void {
  writeFlag(VESPER_MIGRATION_DISMISSED_KEY);
}

export function isVesperMigrationAcknowledged(): boolean {
  return readFlag(VESPER_MIGRATION_ACKNOWLEDGED_KEY);
}

export function acknowledgeVesperMigration(): void {
  writeFlag(VESPER_MIGRATION_ACKNOWLEDGED_KEY);
}

/** Android: whether the old Vesper app is installed (Android 11+ visibility is declared in the manifest). */
export async function isVesperInstalled(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  const result = await invoke<{ installed: boolean }>('plugin:android-audio|isPackageInstalled', {
    packageName: VESPER_PACKAGE_NAME,
  });
  return result.installed;
}

/** Android: launches the old Vesper app. Resolves `false` when it could not be started. */
export async function openVesperApp(): Promise<boolean> {
  const result = await invoke<{ opened: boolean }>('plugin:android-audio|openApp', {
    packageName: VESPER_PACKAGE_NAME,
  });
  return result.opened;
}

/**
 * Imports a Vesper transfer archive via the existing `transfer_library` flow (file picker on the
 * native side), then restores EQ bands and reloads the library. Shared by Settings and the migration card.
 */
export async function importTransferArchive(): Promise<string> {
  const result = await invoke<string>('transfer_library', {
    exportArchive: false,
    eqBands: null,
  });
  restoreEqBands(await getSetting('desktop_eq_bands'));
  await useLibraryStore.getState().loadLibrary();
  return result;
}

/** Exports a transfer archive using the existing `transfer_library` flow. */
export async function exportTransferArchive(): Promise<string> {
  return invoke<string>('transfer_library', {
    exportArchive: true,
    eqBands: loadSavedEqBands(),
  });
}

/**
 * Desktop: reads the Vesper migration status. Resolves `null` when the command is unavailable
 * (for example an older backend), so callers can ignore it safely.
 */
export async function getVesperMigrationStatus(): Promise<VesperMigrationStatus | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<VesperMigrationStatus>('vesper_migration_status');
  } catch {
    return null;
  }
}

/** Desktop: merges the Vesper library in again (nothing is replaced or removed), then reloads. */
export async function importVesperAgain(): Promise<string> {
  const report = await invoke<string>('import_vesper_again');
  restoreEqBands(await getSetting('desktop_eq_bands'));
  await useLibraryStore.getState().loadLibrary();
  return report;
}
