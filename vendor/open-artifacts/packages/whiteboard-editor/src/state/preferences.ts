// 已修改（Coda Artifacts）：去掉计时器的铃声偏好（白板计时器已裁掉）。见 vendor/open-artifacts/CHANGES.md。
/**
 * Per-viewer preferences kept in localStorage: single-key tool shortcuts,
 * and whether flowing lines move. Nothing here is shared with others.
 */

import { create } from 'zustand';

const LETTER_KEYS_KEY = 'open-artifacts-whiteboard-letter-keys';
const ANIMATE_LINES_KEY = 'open-artifacts-whiteboard-animate-lines';

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === '1';
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    /* storage may be unavailable */
  }
}

export interface PreferencesState {
  /** Single-letter tool shortcuts (V, H, T…). Off by default. */
  letterKeys: boolean;
  /** Flowing arrows move (off: they stay plain dashed lines). On by default. */
  animateLines: boolean;
  setLetterKeys(on: boolean): void;
  setAnimateLines(on: boolean): void;
}

export const usePreferences = create<PreferencesState>()((set) => ({
  letterKeys: readFlag(LETTER_KEYS_KEY, false),
  animateLines: readFlag(ANIMATE_LINES_KEY, true),
  setLetterKeys(on) {
    writeFlag(LETTER_KEYS_KEY, on);
    set({ letterKeys: on });
  },
  setAnimateLines(on) {
    writeFlag(ANIMATE_LINES_KEY, on);
    set({ animateLines: on });
  },
}));
