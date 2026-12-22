import { NEARBY_PLACES } from "@/lib/places";

import styles from "./ProximityGrid.module.css";

export function ProximityGrid() {
  return (
    <div className={styles.grid}>
      {/* The same list the chat assistant gives (lib/places.ts). */}
      {NEARBY_PLACES.map((p) => (
        <div className={styles.item} key={p.place}>
          <span className={styles.place}>{p.place}</span>
          <span className={styles.time}>{p.time}</span>
        </div>
      ))}
    </div>
  );
}
