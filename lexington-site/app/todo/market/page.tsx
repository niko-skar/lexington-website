import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SiteApp } from "@/components/todo/SiteApp";
import { TodoSignIn } from "@/components/todo/TodoSignIn";
import { marketData } from "@/lib/market/server";
import type { MarketData } from "@/lib/market/shared";
import { getTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Market | The Lexington" };

/** Market (18 Dec 2026, the office only): The Lexington next to the other new buildings for sale in Accra. */
export default async function MarketRoute() {
  const me = await getTodoUser();
  if (!me) return <TodoSignIn next="/todo/market" />;
  if (me.kind !== "admin" || !me.sections.includes("market")) redirect("/todo");
  let market: MarketData | null = null;
  let failed = false;
  try {
    market = await marketData();
  } catch (error) {
    console.error("[market] load failed:", error instanceof Error ? error.message : error);
    failed = true;
  }
  return <SiteApp me={me} section="market" initial={market ? { market } : {}} startedOffline={failed} />;
}
