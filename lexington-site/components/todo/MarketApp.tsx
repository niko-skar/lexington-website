"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { MarketCompare } from "@/components/market/MarketCompare";
import type { MarketData } from "@/lib/market/shared";
import type { TodoMe } from "@/lib/todo/shared";
import { AccessSheet } from "./AccessSheet";
import { startPolling } from "./api";
import { SiteHeader, SiteMenu } from "./SiteChrome";
import styles from "./Todo.module.css";

// Market (lib/market/shared.ts says what and why), Finance's last tab: The Lexington next to the other new buildings for
// sale in Accra. The other buildings change only when their prices are checked again; ours follow the price list.

const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

export function MarketApp({
  me,
  active,
  initial,
  startedOffline,
  fresh,
  tabs,
}: {
  me: TodoMe;
  active: boolean;
  initial: MarketData | null;
  startedOffline: boolean;
  fresh: boolean;
  /** Finance's tabs, under the header. */
  tabs?: React.ReactNode;
}) {
  const [data, setData] = useState<MarketData | null>(initial);
  const [offline, setOffline] = useState(startedOffline);
  const [signedOut, setSignedOut] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const inFlight = useRef(false);
  const lastLoadedAt = useRef(0);
  const skipFirst = useRef(fresh);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch("/api/market", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      setData((await response.json()) as MarketData);
      lastLoadedAt.current = Date.now();
      setOffline(false);
    } catch {
      setOffline(true);
    } finally {
      inFlight.current = false;
    }
  }, []);
  // It changes slowly: looked at again now and then while on screen.
  useEffect(() => {
    if (!active) return;
    if (skipFirst.current) skipFirst.current = false;
    else if (Date.now() - lastLoadedAt.current > 60_000) void refresh();
    return startPolling(refresh, 600_000, 1_800_000);
  }, [active, refresh]);

  const sub = !data
    ? "Loading…"
    : `${data.buildings.length} other buildings${data.checkedOn ? `, checked ${day(data.checkedOn)}` : ""}`;
  return (
    <>
      <SiteHeader eyebrow={tabs ? "Finance" : undefined} title="Market" sub={sub} onMenu={() => setMenuOpen(true)}>
        {tabs}
      </SiteHeader>
      {signedOut && (
        <div className={styles.banner} role="alert">
          You&rsquo;ve been signed out. <a href="/todo/market">Sign in again</a>
        </div>
      )}
      {offline && !signedOut && (
        <div className={styles.banner} role="status">
          No signal: showing the prices as they were.
        </div>
      )}
      <main className={styles.main}>{!data ? <p className={styles.loading}>Loading the prices…</p> : <MarketCompare data={data} />}</main>
      {menuOpen && <SiteMenu me={me} onClose={() => setMenuOpen(false)} onRefresh={() => void refresh()} onLogins={() => setAccessOpen(true)} />}
      {accessOpen && <AccessSheet onClose={() => setAccessOpen(false)} />}
    </>
  );
}
