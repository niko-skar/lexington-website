import styles from "@/components/crm/Crm.module.css";
import { MarketCompare } from "@/components/market/MarketCompare";
import { requireAdminPage } from "@/lib/auth/requireAdmin";
import { marketData } from "@/lib/market/server";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Market | The Lexington",
};

// The Lexington next to the other new buildings for sale in Accra (Niko, 18 Dec 2026; lib/market). The app has the same
// screen as Finance's Market tab.
export default async function MarketPage() {
  await requireAdminPage();
  const data = await marketData();
  return (
    <main className={styles.crmPage}>
      <div className={styles.toolbar}>
        <h1 className={styles.toolbarTitle}>Market</h1>
        <p className={styles.sectionHint}>The Lexington next to the other new apartment buildings for sale in Accra.</p>
      </div>
      <MarketCompare data={data} />
    </main>
  );
}
