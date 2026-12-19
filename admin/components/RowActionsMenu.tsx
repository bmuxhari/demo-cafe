/* The "⋯" button on a row. It opens a short list of actions (Edit, Remove …).
   Closes on a click outside, on Esc, on scroll, or after choosing. Arrow keys move through the actions. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import styles from "./RowActionsMenu.module.css";

export type RowAction = {
  label: string;
  Icon?: LucideIcon;
  onSelect: () => void;
  isDanger?: boolean;
  isHidden?: boolean;
};

export function RowActionsMenu({ actions, menuLabel }: { actions: RowAction[]; menuLabel: string }) {
  const [menuPosition, setMenuPosition] = useState<CSSProperties | null>(null);
  const toggleButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const visibleActions = actions.filter((action) => !action.isHidden);
  const isOpen = menuPosition !== null;

  function openMenu() {
    const buttonBox = toggleButtonRef.current!.getBoundingClientRect();
    const roomBelow = window.innerHeight - buttonBox.bottom;
    const menuHeight = visibleActions.length * 44 + 12;
    setMenuPosition({
      right: Math.max(8, window.innerWidth - buttonBox.right),
      ...(roomBelow > menuHeight + 8 ? { top: buttonBox.bottom + 6 } : { bottom: window.innerHeight - buttonBox.top + 6 }),
    });
  }
  function closeMenu(returnFocus = true) {
    setMenuPosition(null);
    if (returnFocus) toggleButtonRef.current?.focus();
  }

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const closeOnOutsideClick = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !toggleButtonRef.current?.contains(target)) closeMenu(false);
    };
    const closeOnScroll = () => closeMenu(false);
    document.addEventListener("pointerdown", closeOnOutsideClick);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnScroll);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnScroll);
    };
  }, [isOpen]);

  function moveFocusWithKeys(event: React.KeyboardEvent) {
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") { event.preventDefault(); closeMenu(); }
    if (event.key === "ArrowDown") { event.preventDefault(); buttons[(index + 1) % buttons.length]?.focus(); }
    if (event.key === "ArrowUp") { event.preventDefault(); buttons[(index - 1 + buttons.length) % buttons.length]?.focus(); }
    if (event.key === "Tab") closeMenu(false);
  }

  return (
    <>
      <button
        ref={toggleButtonRef}
        type="button"
        className={styles["row-actions-toggle"]}
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? closeMenu(false) : openMenu())}
      >
        <MoreHorizontal aria-hidden="true" strokeWidth={1.8} />
      </button>
      {isOpen && createPortal(
        <div ref={menuRef} role="menu" aria-label={menuLabel} className={styles["row-actions-menu"]} style={menuPosition} onKeyDown={moveFocusWithKeys}>
          {visibleActions.map(({ label, Icon, onSelect, isDanger }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className={`${styles["row-actions-item"]} ${isDanger ? styles["row-actions-item-danger"] : ""}`}
              onClick={() => { closeMenu(); onSelect(); }}
            >
              {Icon && <Icon aria-hidden="true" strokeWidth={1.8} />}
              {label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
