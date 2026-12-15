import { useEffect, useState } from 'react';

export interface PlatformInfo {
  isMobileLayout: boolean;
  isCompactDesktop: boolean;
  isAndroid: boolean;
  isLinuxDesktop: boolean;
}

const MOBILE_BREAKPOINT_QUERY = '(max-width: 767px)';
const COMPACT_DESKTOP_BREAKPOINT_QUERY = '(min-width: 768px) and (max-width: 1179px)';

function detectUserAgentFlags(): Pick<PlatformInfo, 'isAndroid' | 'isLinuxDesktop'> {
  if (typeof navigator === 'undefined') {
    return { isAndroid: false, isLinuxDesktop: false };
  }
  const ua = navigator.userAgent;
  const isAndroid = /android/i.test(ua);
  const isLinuxDesktop = /linux/i.test(ua) && !isAndroid;
  return { isAndroid, isLinuxDesktop };
}

function readIsMobileViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches;
}

function readIsCompactDesktopViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(COMPACT_DESKTOP_BREAKPOINT_QUERY).matches;
}

/** Detects mobile, compact desktop, and host platform user agent. */
export function usePlatform(): PlatformInfo {
  const [isMobileLayout, setIsMobileLayout] = useState<boolean>(readIsMobileViewport);
  const [isCompactDesktop, setIsCompactDesktop] = useState<boolean>(
    readIsCompactDesktopViewport,
  );
  const [{ isAndroid, isLinuxDesktop }] = useState(detectUserAgentFlags);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    const compactMediaQuery = window.matchMedia(COMPACT_DESKTOP_BREAKPOINT_QUERY);
    const updateMatch = (event: MediaQueryListEvent) => {
      setIsMobileLayout(event.matches);
    };
    const updateCompactMatch = (event: MediaQueryListEvent) => {
      setIsCompactDesktop(event.matches);
    };

    setIsMobileLayout(mediaQuery.matches);
    setIsCompactDesktop(compactMediaQuery.matches);
    mediaQuery.addEventListener('change', updateMatch);
    compactMediaQuery.addEventListener('change', updateCompactMatch);
    return () => {
      mediaQuery.removeEventListener('change', updateMatch);
      compactMediaQuery.removeEventListener('change', updateCompactMatch);
    };
  }, []);

  return { isMobileLayout, isCompactDesktop, isAndroid, isLinuxDesktop };
}
