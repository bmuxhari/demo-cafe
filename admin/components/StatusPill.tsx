/* A small rounded label for a state, e.g. "Paid", "Sold out", "Owner". The tone picks the colour; the words always say the state. */
import type { ReactNode } from "react";
import styles from "./StatusPill.module.css";

export type StatusPillTone = "green" | "sage" | "orange" | "red" | "grey";

export function StatusPill({ tone, children }: { tone: StatusPillTone; children: ReactNode }) {
  return <span className={`${styles["status-pill"]} ${styles[`status-pill-${tone}`]}`}>{children}</span>;
}

/* The orange "Sample" label next to a title: this part still shows made-up data until Supabase is connected */
export function SampleDataBadge({ text = "Sample" }: { text?: string }) {
  return <span className={styles["sample-data-badge"]}>{text}</span>;
}
