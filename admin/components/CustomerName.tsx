/* A customer's name as they gave it on the order. If they have since deleted their account, the name stays
   and a small "Inactive" tag sits on the line below it (not beside it). */
import { Fragment } from "react";
import styles from "./CustomerName.module.css";

export function CustomerName({ name, isInactive = false }: { name: string; isInactive?: boolean }) {
  if (!isInactive) return <span className={styles["customer-name"]}>{name}</span>;
  return (
    <span className={styles["customer-name"]}>
      <span>{name}</span>
      <span className={styles["inactive-tag"]} title="This customer deleted their account">Inactive</span>
    </span>
  );
}

/* Everyone on one table, e.g. "Asha, Ravi": each name once, each with its own tag if inactive */
export function CustomerNameList({ people }: { people: { customerName: string; customerId?: string | null }[] }) {
  const seen = new Map<string, boolean>();
  for (const person of people) {
    const key = `${person.customerName}|${person.customerId ? "active" : "inactive"}`;
    if (!seen.has(key)) seen.set(key, !person.customerId);
  }
  const names = [...seen.entries()].map(([key, isInactive]) => ({ name: key.slice(0, key.lastIndexOf("|")), isInactive }));
  return (
    <>
      {names.map((person, index) => (
        <Fragment key={`${person.name}|${person.isInactive}`}>
          {index > 0 && ", "}
          <CustomerName name={person.name} isInactive={person.isInactive} />
        </Fragment>
      ))}
    </>
  );
}

/* For search: the names as plain text */
export const customerNamesText = (people: { customerName: string }[]) => [...new Set(people.map((person) => person.customerName))].join(", ");
