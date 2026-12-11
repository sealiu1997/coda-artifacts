import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { MouseEvent, ReactElement, ReactNode } from 'react';
import { onApplePlatform, spokenShortcut } from './key-chord.ts';

/** Props of {@link Tooltip}. */
export interface TooltipProps {
  /** Tooltip text. */
  label: ReactNode;
  /** Optional keyboard shortcut, shown dimmed after the label. */
  shortcut?: string;
  /** Where the tooltip opens relative to its trigger. */
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** The trigger element; it must accept a ref and DOM props. */
  children: ReactElement<Record<string, unknown>>;
}

/**
 * A press on a tooltip leaves focus where it was: the tip floats over a
 * field or text being edited, and a stray click on it must not end that.
 */
export function keepFocusOnTipPress(event: MouseEvent<HTMLElement>): void {
  event.preventDefault();
}

/** Wraps any element with a hover tooltip. Put one {@link TooltipProvider} near the app root. */
export function Tooltip({ label, shortcut, side = 'bottom', children }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="z-[1000]">
          <BaseTooltip.Popup onMouseDown={keepFocusOnTipPress} className="rounded-md bg-fg px-2 py-1 text-xs text-surface shadow-popup data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 transition-opacity">
            {label}
            {shortcut ? (
              <>
                <span aria-hidden="true" className="ml-2 opacity-60">
                  {shortcut}
                </span>
                <span className="sr-only">{spokenShortcut(shortcut, onApplePlatform())}</span>
              </>
            ) : null}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

/** Shares hover delays between neighbouring tooltips. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <BaseTooltip.Provider delay={500} closeDelay={0}>
      {children}
    </BaseTooltip.Provider>
  );
}
