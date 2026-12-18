import "server-only";
import { randomBytes } from "node:crypto";

import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { BANK_TEXT_PREFIX, BANK_TEXT_SETTINGS_ID } from "@/lib/site/ids";
import { TodoError } from "@/lib/todo/server";
import type { TodoMe } from "@/lib/todo/shared";
import { chainOf, momentOf, type ChainStart, type ChainText } from "./bankChain";
import type { BankAccountLine } from "./shared";

// Each bank account's balance, as the bank's own texts give it and as the app has them (lib/expenses/bankChain.ts).
// An account is counted from its first text that waited for Niko to say what it was ("flow": "allocate", from
// 18 Dec 2026; the texts before then went straight into the books as Leo's, and the money out never came at all), or
// from the balance he started again from once texts went missing ("Count again from the bank's balance now").

type Restart = { _key: string; account: string; after: string; balance: number; at: string; by: string };
type TextRow = ChainText & { account: string; flow: string | null; result: string };

/** Every account the texts have counted so far, the Leo account first. */
export async function bankAccountLines(): Promise<BankAccountLine[]> {
  const client = getBuyersClient();
  const [rows, settings] = await Promise.all([
    client.fetch<TextRow[]>(
      `*[_type == "bankText" && string::startsWith(_id, $prefix) && defined(account) && defined(amount)][0...5000]{ account, "direction": coalesce(direction, "credit"), amount, "balance": coalesce(balance, null), date, "stamp": coalesce(stamp, ""), "time": coalesce(time, ""), "flow": coalesce(flow, null), result }`,
      { prefix: BANK_TEXT_PREFIX }
    ),
    client.fetch<{ accounts?: string[]; restarts?: Restart[] } | null>(`*[_id == $id][0]{ accounts, restarts }`, { id: BANK_TEXT_SETTINGS_ID }),
  ]);
  const site = settings?.accounts ?? [];
  const restarts = settings?.restarts ?? [];
  const byAccount = new Map<string, TextRow[]>();
  for (const r of rows) byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);

  const lines: BankAccountLine[] = [];
  for (const [account, texts] of byAccount) {
    const restart = restarts.find((x) => x.account === account) ?? null;
    const start: ChainStart | null = restart ? { after: restart.after, balance: restart.balance } : null;
    let counted = texts;
    if (!start) {
      // From the first text that waited for him: the ones before went into the books by themselves.
      const first = texts.filter((t) => t.flow === "allocate").map(momentOf).sort()[0];
      if (!first) continue;
      counted = texts.filter((t) => momentOf(t) >= first);
    }
    const chain = chainOf(
      counted.map((t) => ({ ...t, waiting: t.result === "pending" || t.result === "working" })),
      start
    );
    lines.push({ account, siteAccount: site.length === 0 || site.includes(account), ...chain });
  }
  return lines.sort((a, b) => Number(b.siteAccount) - Number(a.siteAccount) || a.account.localeCompare(b.account));
}

/**
 * "Count again from the bank's balance now": the account is counted from its latest text's balance, as the bank gave
 * it. For when texts went missing and the gap is explained (or the iPhone wasn't passing them all on yet).
 */
export async function restartAccount(me: TodoMe, account: unknown): Promise<void> {
  if (typeof account !== "string" || !/^[0-9x]{6,24}$/i.test(account)) throw new TodoError(400, "That account isn't known.");
  const client = getBuyersClient();
  const latest = await client.fetch<(ChainText & { balance: number }) | null>(
    `*[_type == "bankText" && string::startsWith(_id, $prefix) && account == $account && defined(balance)] | order(date desc, coalesce(stamp, time) desc)[0]{ "direction": coalesce(direction, "credit"), amount, balance, date, "stamp": coalesce(stamp, ""), "time": coalesce(time, "") }`,
    { prefix: BANK_TEXT_PREFIX, account }
  );
  if (!latest) throw new TodoError(404, "No text with a balance has come for that account yet.");
  const settings = await client.fetch<{ _rev: string; restarts?: Restart[] } | null>(`*[_id == $id][0]{ _rev, restarts }`, { id: BANK_TEXT_SETTINGS_ID });
  if (!settings) throw new TodoError(404, "The bank texts aren't set up yet.");
  const restart: Restart = {
    _key: randomBytes(6).toString("hex"),
    account,
    after: momentOf(latest),
    balance: latest.balance,
    at: new Date().toISOString(),
    by: me.name,
  };
  await client
    .patch(BANK_TEXT_SETTINGS_ID)
    .ifRevisionId(settings._rev)
    .set({ restarts: [...(settings.restarts ?? []).filter((x) => x.account !== account), restart] })
    .commit();
}
