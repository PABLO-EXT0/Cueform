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

const CARD_BTN_CLASS =
  'rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs text-[#F4F1EA] transition-colors hover:border-white/[0.18] hover:bg-white/[0.11] disabled:opacity-50';

const CARD_BTN_ACCENT_CLASS =
  'rounded-full bg-[var(--accent-gold)] px-3 py-1.5 text-xs font-semibold text-[#0B0D12] transition-all hover:brightness-110 disabled:opacity-50';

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
      className="fixed inset-x-4 bottom-36 z-50 mx-auto max-w-md space-y-3 rounded-[16px] border border-white/[0.08] bg-[#16181F] p-4 text-[#F4F1EA] shadow-2xl"
    >
      <h2 id="vesper-migration-title" className="text-base font-semibold">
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
          <span>2) In Vesper, go to Settings › Transfer and export</span>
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

      {openError && <p role="alert" className="text-xs text-[#D96B6B]">{openError}</p>}
      {report && <p role="status" className="whitespace-pre-wrap text-sm">{report}</p>}

      <p className="text-xs text-[#A09A8E]">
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
