/* The number cards at the top of every admin page: a label, a big number, a short note and an icon. */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./StatCard.module.css";

type StatCardProps = {
  label: string;
  value: ReactNode;
  note: ReactNode;
  Icon: LucideIcon;
  isHighlighted?: boolean; // e.g. new orders waiting
};

export function StatCard({ label, value, note, Icon, isHighlighted = false }: StatCardProps) {
  return (
    <article className={`${styles["stat-card"]} ${isHighlighted ? styles["stat-card-highlighted"] : ""}`}>
      <div className={styles["stat-card-top"]}>
        <h2 className={styles["stat-card-label"]}>{label}</h2>
        <span className={styles["stat-card-icon-box"]}><Icon aria-hidden="true" strokeWidth={1.8} /></span>
      </div>
      <p className={styles["stat-card-value"]}>{value}</p>
      <p className={styles["stat-card-note"]}>{note}</p>
    </article>
  );
}

export function StatCardRow({ children }: { children: ReactNode }) {
  return <section className={styles["stat-card-row"]}>{children}</section>;
}
