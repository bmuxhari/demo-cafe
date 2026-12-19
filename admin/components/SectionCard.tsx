/* The big card under the number cards: a title and note on the left, filters on the right, content below. */
import type { ReactNode } from "react";
import styles from "./SectionCard.module.css";

type SectionCardProps = {
  title: string;
  subtitle?: string;
  badge?: ReactNode; // small label next to the title, e.g. "Sample orders"
  tools?: ReactNode; // filter pills or buttons on the right
  children: ReactNode;
};

export function SectionCard({ title, subtitle, badge, tools, children }: SectionCardProps) {
  return (
    <section className={styles["section-card"]}>
      <div className={styles["section-card-header"]}>
        <div className={styles["section-card-heading"]}>
          <h2 className={styles["section-card-title"]}>{title}{badge}</h2>
          {subtitle && <p className={styles["section-card-subtitle"]}>{subtitle}</p>}
        </div>
        {tools && <div className={styles["section-card-tools"]}>{tools}</div>}
      </div>
      {children}
    </section>
  );
}
