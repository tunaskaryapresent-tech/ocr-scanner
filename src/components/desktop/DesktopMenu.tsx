import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Check } from 'lucide-react';

export interface MenuItem {
  label: string;
  /** Also works while the menu is closed, for example "Ctrl+O" or "PageDown" */
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  onSelect: () => void;
}

/** Null draws a line between groups */
export type MenuEntry = MenuItem | null;

export interface Menu {
  label: string;
  entries: MenuEntry[];
}

interface MenuButtonProps {
  className: string;
  children: ReactNode;
  entries: MenuEntry[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onHover?: () => void;
}

function MenuButton({ className, children, entries, isOpen, onOpenChange, onHover }: MenuButtonProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    // On the document: a menu opened by pointing at it does not hold the focus
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onOpenChange(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [isOpen, onOpenChange]);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!isOpen) {
      onOpenChange(true);
      return;
    }
    const items = Array.from(
      rootRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [],
    );
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next = current < 0 ? (step > 0 ? 0 : items.length - 1) : current + step;
    items[(next + items.length) % items.length]?.focus();
  };

  return (
    <div ref={rootRef} className="kw-menu" onKeyDown={handleKeyDown} onPointerEnter={onHover}>
      <button
        ref={buttonRef}
        type="button"
        className={`${className} ${isOpen ? 'open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => onOpenChange(!isOpen)}
      >
        {children}
      </button>
      {isOpen && (
        <div className="kw-menu-popup" role="menu">
          {entries.map((entry, i) =>
            entry === null ? (
              <hr key={i} />
            ) : (
              <button
                key={entry.label}
                type="button"
                role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={entry.checked}
                disabled={entry.disabled}
                onClick={() => {
                  onOpenChange(false);
                  entry.onSelect();
                }}
              >
                <span className="kw-menu-check">{entry.checked && <Check size={14} />}</span>
                <span>{entry.label}</span>
                {entry.shortcut && <kbd>{entry.shortcut}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function MenuBar({ menus }: { menus: Menu[] }) {
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  useShortcuts(menus);

  return (
    <nav className="kw-menubar-menus" aria-label="Menu">
      {menus.map((menu) => (
        <MenuButton
          key={menu.label}
          className="kw-menu-title"
          entries={menu.entries}
          isOpen={openLabel === menu.label}
          onOpenChange={(open) =>
            setOpenLabel((prev) => (open ? menu.label : prev === menu.label ? null : prev))
          }
          // With one menu open, the others open by pointing at them
          onHover={() => setOpenLabel((prev) => (prev === null ? null : menu.label))}
        >
          {menu.label}
        </MenuButton>
      ))}
    </nav>
  );
}

export function DropdownButton({
  className,
  entries,
  children,
}: Pick<MenuButtonProps, 'className' | 'entries' | 'children'>) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <MenuButton className={className} entries={entries} isOpen={isOpen} onOpenChange={setIsOpen}>
      {children}
    </MenuButton>
  );
}

function useShortcuts(menus: Menu[]): void {
  const menusRef = useRef(menus);
  menusRef.current = menus;

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const pressed = `${e.ctrlKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${key}`;
      const item = menusRef.current
        .flatMap((menu) => menu.entries)
        .find((entry) => entry?.shortcut === pressed);
      if (!item) return;
      const isTyping = (e.target as HTMLElement).closest?.('input, textarea, select');
      if (isTyping && !e.ctrlKey) return;
      // Ctrl+S and the like must not reach the browser either
      e.preventDefault();
      // A sheet or the camera is on top
      if (item.disabled || document.querySelector('[aria-modal="true"]')) return;
      item.onSelect();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
