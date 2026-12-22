declare global {
  interface Window {
    /** Added by Android's MainActivity. */
    CueformSystemBars?: { setDark: (dark: boolean) => void };
  }
}

/** Matches the Android status and navigation bar icons to the app theme. No-op elsewhere. */
export function syncSystemBars(dark: boolean): void {
  window.CueformSystemBars?.setDark(dark);
}
