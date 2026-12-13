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
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0A0A09]/75 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[16px] border border-[rgba(244,241,234,0.1)] bg-[#0E0D0B] sm:max-w-lg sm:rounded-[var(--r-card)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[rgba(244,241,234,0.08)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[#F4F1EA]">Remote Control</h2>
          <button
            type="button"
            aria-label="Close remote control dialog"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-[#1C1B18] hover:text-[#F4F1EA]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-3 sm:p-4">
          {isAndroid ? <RemotePhoneSection /> : <RemoteControlSection />}
        </div>
      </div>
    </div>
  );
}
