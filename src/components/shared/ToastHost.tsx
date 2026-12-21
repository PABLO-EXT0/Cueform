import { X } from 'lucide-react';
import { useToastStore } from '../../stores/useToastStore';
import { triggerHaptic } from '../../utils/haptics';

/** Short notice with an optional Undo. Sits at the bottom of the page area, so it never covers the player. */
export function ToastHost() {
  const toast = useToastStore((s) => s.toast);
  const dismissToast = useToastStore((s) => s.dismissToast);

  if (!toast) {
    return null;
  }

  function handleAction() {
    if (!toast?.onAction) {
      return;
    }
    triggerHaptic('light');
    toast.onAction();
    dismissToast();
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 bottom-3 z-50 flex justify-center px-4"
    >
      <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-md bg-ink py-1.5 pl-4 pr-1.5 text-sm font-semibold text-canvas shadow-xl">
        <span className="truncate">{toast.message}</span>
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            onClick={handleAction}
            className="min-h-9 shrink-0 rounded px-2.5 font-bold underline underline-offset-4"
          >
            {toast.actionLabel}
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={dismissToast}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded"
        >
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
