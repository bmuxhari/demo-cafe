/* A pop-up window for adding or editing, with numbered sections like "1 Item details", "2 Price".
   Esc or the × closes it, the page behind does not scroll, and focus goes back where it was. */
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./AdminModal.module.css";

type AdminModalProps = {
  title: string;
  subtitle?: string;
  onClose: () => void;
  onSubmit?: () => void; // when given, the modal is a form and Enter submits it
  footer: ReactNode;
  children: ReactNode;
  isWide?: boolean;
};

export function AdminModal({ title, subtitle, onClose, onSubmit, footer, children, isWide = false }: AdminModalProps) {
  const titleId = useId();
  const windowRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const focusBefore = document.activeElement as HTMLElement | null;
    const firstField = windowRef.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea");
    (firstField ?? windowRef.current)?.focus();
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeRef.current(); };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
      focusBefore?.focus();
    };
  }, []);

  // Keep Tab inside the window while it is open
  function keepFocusInside(event: React.KeyboardEvent) {
    if (event.key !== "Tab") return;
    const focusable = [...windowRef.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]")];
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit?.();
  }

  const body = (
    <>
      <header className={styles["modal-header"]}>
        <div>
          <h2 id={titleId} className={styles["modal-title"]}>{title}</h2>
          {subtitle && <p className={styles["modal-subtitle"]}>{subtitle}</p>}
        </div>
        <button type="button" className={styles["modal-close-button"]} aria-label="Close" onClick={onClose}>
          <X aria-hidden="true" strokeWidth={1.8} />
        </button>
      </header>
      <div className={styles["modal-body"]}>{children}</div>
      <footer className={styles["modal-footer"]}>{footer}</footer>
    </>
  );

  return createPortal(
    <div className={styles["modal-backdrop"]} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={windowRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`${styles["modal-window"]} ${isWide ? styles["modal-window-wide"] : ""}`}
        onKeyDown={keepFocusInside}
      >
        {onSubmit ? <form className={styles["modal-form"]} onSubmit={submit} noValidate>{body}</form> : body}
      </div>
    </div>,
    document.body,
  );
}

/* "1  Item details" — one numbered part of a modal */
export function ModalSection({ number, title, note, children }: { number: number; title: string; note?: string; children?: ReactNode }) {
  return (
    <section className={styles["modal-section"]}>
      <h3 className={styles["modal-section-title"]}>
        <span className={styles["modal-section-number"]} aria-hidden="true">{number}</span>
        {title}
      </h3>
      {note && <p className={styles["modal-section-note"]}>{note}</p>}
      {children && <div className={styles["modal-section-fields"]}>{children}</div>}
    </section>
  );
}

/* A label, the field, and a hint or an error under it */
export function FormField({ label, hint, error, htmlFor, children }: { label: string; hint?: string; error?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className={styles["form-field"]}>
      <label htmlFor={htmlFor} className={styles["form-field-label"]}>{label}</label>
      {children}
      {error ? <p className={styles["form-field-error"]} role="alert">{error}</p> : hint && <p className={styles["form-field-hint"]}>{hint}</p>}
    </div>
  );
}

/* Class names for inputs inside a FormField */
export const formInputClass = styles["form-input"];
export const formTwoColumnClass = styles["form-two-columns"];
