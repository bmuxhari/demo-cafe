/* The small BOT or KOT tag beside an item: where it is made and which printer its ticket comes out of */
import type { Station } from "../live-orders/orderStations";
import styles from "./StationTag.module.css";

export function StationTag({ station }: { station: Station }) {
  return (
    <span
      className={`${styles["station-tag"]} ${styles[station === "BOT" ? "station-tag-bot" : "station-tag-kot"]}`}
      title={station === "BOT" ? "Beverage: made at the bar, prints on the BOT printer" : "Food: made in the kitchen, prints on the KOT printer"}
    >
      {station}
    </span>
  );
}
