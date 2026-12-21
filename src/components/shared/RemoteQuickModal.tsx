import { X } from 'lucide-react';
import { useEffect } from 'react';
import { RemotePhoneSection } from '../mobile/RemotePhoneSection';
import { RemoteControlSection } from './RemoteControlSection';

interface RemoteQuickModalProps {
  open: boolean;
  onClose: () => void;
  isAndroid: boolean;
}

/** Quick-access modal for enabling Remote Control (desktop) or connecting to a computer (mobile). */
export function RemoteQuickModal({ open, onClose, isAndroid }: RemoteQuickModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Remote Control"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[var(--r-sheet)] border border-line bg-canvas sm:max-w-lg sm:rounded-[var(--r-card)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line py-2 pl-4 pr-2">
          <h2 className="text-[22px] font-extrabold text-ink">Remote Control</h2>
          <button
            type="button"
            aria-label="Close remote control dialog"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-soft hover:text-ink"
          >
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4">
          {isAndroid ? <RemotePhoneSection /> : <RemoteControlSection />}
        </div>
      </div>
    </div>
  );
}
