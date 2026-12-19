/* The admin's buttons: green "primary" for the main action, outlined "secondary", red "danger" for removing or refunding. */
import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./AdminButton.module.css";

type AdminButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
  Icon?: LucideIcon;
  isSmall?: boolean;
};

export function AdminButton({ variant = "primary", Icon, isSmall = false, className = "", type = "button", children, ...buttonProps }: AdminButtonProps) {
  return (
    <button
      type={type}
      className={`${styles["admin-button"]} ${styles[`admin-button-${variant}`]} ${isSmall ? styles["admin-button-small"] : ""} ${className}`}
      {...buttonProps}
    >
      {Icon && <Icon aria-hidden="true" strokeWidth={1.8} />}
      {children}
    </button>
  );
}
