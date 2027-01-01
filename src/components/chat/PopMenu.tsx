'use client';

// A small menu that opens next to its button. Drawn on top of the page (not inside the
// scrolling list), and kept within the screen on phones.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './icons';

export type MenuItem = { label: string; icon: IconName; onSelect: () => void; danger?: boolean };

type Props = {
  label: string;
  icon?: IconName;
  iconClassName?: string;
  buttonClassName: string;
  disabled?: boolean;
  /** Worked out when the menu opens */
  items: () => (MenuItem | null | false)[];
  /** Extra content above the items, such as the reaction row */
  top?: (close: () => void) => React.ReactNode;
};

const MARGIN = 8;

/** Below the button, or above it near the bottom of the screen, and never off the edge */
function place(panel: HTMLElement, button: HTMLElement) {
  const at = button.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = panel;
  const left = at.left + width + MARGIN > window.innerWidth ? at.right - width : at.left;
  const below = at.bottom + 4 + height + MARGIN <= window.innerHeight;
  panel.style.left = `${Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN))}px`;
  panel.style.top = `${Math.max(MARGIN, below ? at.bottom + 4 : at.top - height - 4)}px`;
}

export default function PopMenu({ label, icon = 'more', iconClassName, buttonClassName, disabled, items, top }: Props) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  // Placed once its size is known
  useLayoutEffect(() => {
    if (!open || !panelRef.current || !buttonRef.current) return;
    place(panelRef.current, buttonRef.current);
    panelRef.current.style.visibility = 'visible';
    panelRef.current.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    // Stays next to its button while the page moves
    const follow = () => {
      if (panelRef.current && buttonRef.current) place(panelRef.current, buttonRef.current);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const buttons = [...(panelRef.current?.querySelectorAll('button') ?? [])];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      buttons[(at + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('scroll', follow, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', follow);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('scroll', follow, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', follow);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((was) => !was)}
        disabled={disabled}
        className={buttonClassName}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Icon name={icon} className={iconClassName} />
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label={label}
            style={{ visibility: 'hidden' }}
            className="fixed left-0 top-0 z-[90] max-h-[80dvh] min-w-[200px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 shadow-xl"
          >
            {top?.(() => setOpen(false))}
            {items().map(
              (item) =>
                item && (
                  <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      item.onSelect();
                    }}
                    className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800 ${
                      item.danger ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Icon name={item.icon} />
                    {item.label}
                  </button>
                )
            )}
          </div>,
          document.body
        )}
    </>
  );
}
