import { useEffect, useState } from 'react';
import { usePlatform } from '../../hooks/usePlatform';
import {
  acknowledgeVesperMigration,
  dismissVesperMigrationPrompt,
  getVesperMigrationStatus,
  importTransferArchive,
  isVesperInstalled,
  isVesperMigrationAcknowledged,
  isVesperMigrationDismissed,
  openVesperApp,
} from '../../services/vesperMigration';
import { useToastStore } from '../../stores/useToastStore';

const CARD_BTN_CLASS = 'v-btn min-h-11! text-sm!';

const CARD_BTN_ACCENT_CLASS = 'v-btn v-btn-primary min-h-11! text-sm!';

/**
 * One-time Vesper migration helper, mounted once at the app root.
 * Android: offers a dismissible card when the old Vesper app (`com.agmusic.app`) is installed.
 * Desktop: shows a one-time notice after Vesper data has been imported.
 */
export function VesperMigrationPrompt() {
  const { isAndroid } = usePlatform();
  const showToast = useToastStore((s) => s.showToast);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState('');
  const [openError, setOpenError] = useState('');

  useEffect(() => {
    let cancelled = false;

    if (isAndroid) {
      if (isVesperMigrationDismissed()) {
        return;
      }
      isVesperInstalled()
        .then((installed) => {
          if (!cancelled && installed && !isVesperMigrationDismissed()) {
            setVisible(true);
          }
        })
        .catch(() => {
          // Package check unavailable: stay silent rather than block the app.
        });
    } else {
      if (isVesperMigrationAcknowledged()) {
        return;
      }
      void getVesperMigrationStatus().then((status) => {
        if (cancelled || !status?.migrated || isVesperMigrationAcknowledged()) {
          return;
        }
        acknowledgeVesperMigration();
        showToast('Your Vesper library was imported into Cueform.', { durationMs: 6000 });
      });
    }

    return () => {
      cancelled = true;
    };
  }, [isAndroid, showToast]);

  if (!isAndroid || !visible) {
    return null;
  }

  const dismiss = () => {
    dismissVesperMigrationPrompt();
    setVisible(false);
  };

  const handleOpenVesper = async () => {
    setOpenError('');
    try {
      const opened = await openVesperApp();
      if (!opened) {
        setOpenError('Vesper could not be opened. Open it from your app drawer.');
      }
    } catch (error) {
      setOpenError(String(error));
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setReport('');
    try {
      setReport(await importTransferArchive());
    } catch (error) {
      setReport(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-labelledby="vesper-migration-title"
      className="fixed inset-x-4 bottom-52 z-50 mx-auto max-h-[60vh] max-w-md space-y-3 overflow-y-auto rounded-[var(--r-sheet)] border border-line bg-canvas p-4 text-ink shadow-[var(--shadow-pop)] md:bottom-36"
    >
      <h2 id="vesper-migration-title" className="text-2xl">
        Move your Vesper library
      </h2>

      <ol className="space-y-3 text-sm">
        <li className="flex flex-wrap items-center justify-between gap-2">
          <span>1) Open Vesper</span>
          <button type="button" className={CARD_BTN_CLASS} onClick={() => void handleOpenVesper()}>
            Open Vesper
          </button>
        </li>
        <li>
          <span>2) In Vesper, go to Settings, then Transfer and export</span>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-2">
          <span>3) Tap &ldquo;Import&rdquo; here</span>
          <button
            type="button"
            className={CARD_BTN_ACCENT_CLASS}
            disabled={busy}
            onClick={() => void handleImport()}
          >
            {busy ? 'Importing…' : 'Import'}
          </button>
        </li>
      </ol>

      {openError && <p role="alert" className="text-sm text-bad">{openError}</p>}
      {report && <p role="status" className="whitespace-pre-wrap text-sm">{report}</p>}

      <p className="text-sm text-ink-2">
        Downloaded songs come across. Account sign-ins need signing in again.
      </p>

      <div className="flex justify-end gap-2">
        <button type="button" className={CARD_BTN_CLASS} onClick={dismiss}>
          Not now
        </button>
        <button type="button" className={CARD_BTN_ACCENT_CLASS} onClick={dismiss}>
          Done
        </button>
      </div>
    </div>
  );
}
