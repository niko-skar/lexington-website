"use client";

import { useEffect, useState } from "react";

import {
  BUYER_MARK,
  BUYER_METHODS,
  buyerNamedBy,
  isEmail,
  MAX_NOTE,
  methodOfEntry,
  paymentsFor,
  paymentText,
  usd,
  type BuyerMethod,
  type BuyerPaymentRow,
  type BuyerRow,
  type BuyersData,
} from "@/lib/buyers/shared";
import { money, todayISO, type Expense } from "@/lib/expenses/shared";
import { errorText, send } from "./api";
import site from "./Site.module.css";
import styles from "./Todo.module.css";

// Money in that is a buyer's payment (lib/buyers/shared.ts says what and why): on the money in, "From a buyer?"
// picks the buyer, then either logs it as a new payment on their account (numbered, receipt emailed at once) or ties
// it to a payment already there (logged in Buyers or typed in Studio, its receipt sent then). Once tied, the money in
// shows whose payment it is, and "Take it off" undoes the tie (the payment stays on their page).

type Emailed = { ok: true; to: string } | { ok: false; error: string; noEmail?: boolean };
export type BuyerToast = { text: string; tone?: "error" };

/** "3 Dec" */
const shortDay = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : iso;
};
const firstName = (name: string) => name.replace(/^(dr|mr|mrs|ms|miss|prof|rev|hon)\.?\s+/i, "").split(/\s+/)[0] || name;

/* ---------- on the money in ---------- */

/**
 * On a saved money in: whose payment it is (with its receipt), or the way to say it's a buyer's. `canEdit`: the login
 * can open Buyers (the office); others only see whose payment it is.
 */
export function BuyerLinkBox({
  x,
  canEdit,
  onOpen,
  onChanged,
}: {
  x: Expense;
  canEdit: boolean;
  /** Opens the sheet that picks the buyer and the payment. */
  onOpen: () => void;
  /** The money in changed here ("Take it off"): as the expenses show it now. */
  onChanged: (expense: Expense | null, toast: BuyerToast) => void;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const link = x.buyerPayment;

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const takeOff = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    setError("");
    try {
      const r = await send<BuyersData & { expense: Expense | null }>("/api/buyers", "POST", { action: "untie", expenseId: x.id });
      onChanged(r.expense, {
        text: `${x.ref ?? "It"} isn't ${link?.name ?? "the buyer"}'s payment any more. The payment${link?.receipt ? ` (${link.receipt})` : ""} stays on their buyer page.`,
      });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
      setArmed(false);
    }
  };

  if (link) {
    const name = link.name?.trim() || "A buyer";
    const gone = link.onPage !== true;
    return (
      <div className={gone ? site.buyerAsk : site.buyerBox} role="status">
        {gone ? (
          <span>
            This was {name}&rsquo;s payment{link.receipt ? ` ${link.receipt}` : ""}, but it isn&rsquo;t on their buyer page any more.
            {canEdit ? " Take it off here, then log it again if it's theirs." : ""}
          </span>
        ) : (
          <span>
            {name}&rsquo;s payment on their buyer page{link.receipt ? ` · ${link.receipt}` : ""}
            {link.emailedAt ? ` · receipt emailed ${shortDay(link.emailedAt)}` : link.receipt ? " · receipt not emailed yet" : ""}.
          </span>
        )}
        {canEdit && (
          <div className={styles.slotButtons}>
            {!gone && link.receipt && (
              <a className={site.buyerLinkButton} href={`/admin/receipts/${link.buyerId}/${link.key}`} target="_blank" rel="noreferrer">
                Open the receipt
              </a>
            )}
            <button type="button" className={armed ? styles.dangerArmed : styles.danger} onClick={() => void takeOff()} disabled={busy}>
              {busy ? "Taking it off…" : armed ? "Tap again: not their payment" : "Take it off"}
            </button>
          </div>
        )}
        {error && <p className={styles.slotError}>{error}</p>}
      </div>
    );
  }

  if (!canEdit) return null;
  if (x.supplier.includes(BUYER_MARK)) {
    return (
      <div className={site.buyerAsk}>
        <span>From a buyer: put it on their buyer page and email them the receipt.</span>
        <div className={styles.slotButtons}>
          <button type="button" onClick={onOpen}>
            Log it as their payment
          </button>
        </div>
      </div>
    );
  }
  return (
    <button type="button" className={styles.linkButton} onClick={onOpen}>
      From a buyer?
    </button>
  );
}

/* ---------- the sheet ---------- */

async function loadBuyers(): Promise<BuyersData> {
  let r: Response;
  try {
    r = await fetch("/api/buyers", { cache: "no-store" });
  } catch {
    throw new Error("No signal: the buyers didn't load. Try again when you have data.");
  }
  if (r.status === 401 || r.status === 403) throw new Error("This login can't open the buyers.");
  if (!r.ok) throw new Error("The buyers didn't load. Try again.");
  return (await r.json()) as BuyersData;
}

/** The buyer's own last cedi rate, or the last one used for anyone. */
const rateFor = (buyer: BuyerRow, lastRate: number | null) => String(buyer.payments.find((p) => p.currency === "GHS" && p.exchangeRate)?.exchangeRate ?? lastRate ?? "");

export function BuyerMoneySheet({
  entry,
  onClose,
  onDone,
}: {
  /** A saved money in that isn't anyone's payment yet. */
  entry: Expense;
  onClose: () => void;
  /** It's their payment now: the money in as the expenses show it, and what to say. */
  onDone: (expense: Expense | null, toast: BuyerToast) => void;
}) {
  const [data, setData] = useState<BuyersData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [buyerId, setBuyerId] = useState<string | null>(null);
  // Named by the money in (who it's from, the bank's words): only that buyer shows, until "Someone else?".
  const [namedId, setNamedId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Payments on their page that could be this money: "It's a new payment" opens the form anyway.
  const [logNew, setLogNew] = useState(false);
  const [rate, setRate] = useState("");
  const [date, setDate] = useState(entry.date);
  const [method, setMethod] = useState<BuyerMethod>(methodOfEntry(entry.method));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let gone = false;
    loadBuyers()
      .then((d) => {
        if (gone) return;
        setData(d);
        setLoadError("");
        const named = buyerNamedBy(`${entry.supplier.replace(BUYER_MARK, " ")} ${entry.description}`, d.buyers);
        if (named) {
          setNamedId(named.id);
          setBuyerId(named.id);
          setRate(rateFor(named, d.lastRate));
        }
      })
      .catch((e) => !gone && setLoadError(errorText(e)));
    return () => {
      gone = true;
    };
  }, [entry, tries]);

  const buyer = data?.buyers.find((b) => b.id === buyerId) ?? null;
  const options = buyer ? paymentsFor(buyer, { id: entry.id, amount: entry.amount, date: entry.date }) : [];
  const showForm = !!buyer && (options.length === 0 || logNew);
  const shown = data ? (namedId && !showAll ? data.buyers.filter((b) => b.id === namedId) : data.buyers) : [];
  const r = Number(rate.replace(/,/g, ""));
  const busy = saving !== null;

  const pick = (b: BuyerRow) => {
    setBuyerId(b.id);
    setRate(rateFor(b, data?.lastRate ?? null));
    setLogNew(false);
    setError("");
  };

  const tieTo = async (p: BuyerPaymentRow) => {
    if (!buyer) return;
    setSaving(p.key);
    setError("");
    try {
      const res = await send<BuyersData & { expense: Expense | null }>("/api/buyers", "POST", { action: "tie", expenseId: entry.id, buyerId: buyer.id, key: p.key });
      onDone(res.expense, { text: `${entry.ref ?? "It"} is now ${buyer.name}'s payment${p.receipt ? ` ${p.receipt}` : ""}. Nothing new is emailed.` });
    } catch (e) {
      setError(errorText(e));
      setSaving(null);
    }
  };

  const save = async () => {
    if (!buyer) return;
    if (!(r > 1)) return setError("Type the rate used: cedis per US dollar that day.");
    setSaving("new");
    setError("");
    try {
      const res = await send<BuyersData & { receipt: string | null; emailed: Emailed; expense: Expense | null }>("/api/buyers", "POST", {
        buyerId: buyer.id,
        amount: entry.amount,
        currency: "GHS",
        exchangeRate: r,
        date,
        method,
        note: note.trim(),
        expenseId: entry.id,
      });
      const what = res.receipt ?? "The receipt";
      const e = res.emailed;
      onDone(
        res.expense,
        e.ok
          ? { text: `${what} emailed to ${buyer.name} (${e.to}). ${entry.ref ?? "The money in"} is on their buyer page.` }
          : e.noEmail
            ? { text: `${what} is made and ${entry.ref ?? "the money in"} is on their buyer page. ${buyer.name} has no email: open the receipt in Buyers and send it yourself.` }
            : { text: `${what} is made and on their buyer page; the email didn't go yet (${e.error}). It tries again in a few minutes.`, tone: "error" }
      );
    } catch (err) {
      setError(errorText(err));
      setSaving(null);
    }
  };

  const hasEmail = buyer ? isEmail(buyer.email) : false;
  const inUsd = r > 0 ? Math.round((entry.amount / r) * 100) / 100 : null;

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label="From a buyer">
        <h2 className={styles.sheetTitle}>From a buyer</h2>
        <p className={styles.sheetNote}>
          {entry.ref ? `${entry.ref} · ` : ""}
          <b>{money(entry.amount)}</b> in on {shortDay(entry.date)}
          {entry.description ? ` · ${entry.description}` : ""}
        </p>

        {!data ? (
          loadError ? (
            <>
              <p className={styles.sheetError}>{loadError}</p>
              <button type="button" className={styles.linkButton} onClick={() => setTries((n) => n + 1)}>
                Try again
              </button>
            </>
          ) : (
            <p className={styles.sheetNote}>Loading the buyers…</p>
          )
        ) : data.buyers.length === 0 ? (
          <p className={styles.sheetNote}>No buyer accounts yet: a buyer&rsquo;s account is made in Studio.</p>
        ) : (
          <>
            <span className={styles.label}>Whose payment is it?</span>
            <div className={styles.chips}>
              {shown.map((b) => (
                <button key={b.id} type="button" className={buyerId === b.id ? styles.chipOn : styles.chip} aria-pressed={buyerId === b.id} onClick={() => pick(b)} disabled={busy}>
                  {b.name}
                  {b.unit ? ` · ${b.unit}` : ""}
                </button>
              ))}
            </div>
            {namedId && !showAll && data.buyers.length > 1 && (
              <button type="button" className={styles.linkButton} onClick={() => setShowAll(true)} disabled={busy}>
                Someone else?
              </button>
            )}

            {buyer && options.length > 0 && !logNew && (
              <>
                <span className={styles.label}>Already on their page?</span>
                <ul className={site.buyerPayments}>
                  {options.map((p) => (
                    <li key={p.key}>
                      <span>
                        {p.date ? shortDay(p.date) : "No date"} · <b>{paymentText(p)}</b>
                        {p.receipt ? ` · ${p.receipt}` : ""}
                        {p.note ? ` · ${p.note}` : ""}
                      </span>
                      <button type="button" className={styles.sheetSave} onClick={() => void tieTo(p)} disabled={busy}>
                        {saving === p.key ? "Saving…" : "That's this money"}
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" className={styles.linkButton} onClick={() => setLogNew(true)} disabled={busy}>
                  Not there yet? Log it as a new payment
                </button>
              </>
            )}

            {buyer && showForm && (
              <>
                <p className={styles.sheetNote}>
                  {buyer.unit ? `Unit ${buyer.unit} · ` : ""}
                  {usd(buyer.balanceUSD)} still to come.
                </p>
                <label className={styles.label} htmlFor="bm-rate">
                  Rate used: GH₵ per US$ that day
                </label>
                <input id="bm-rate" className={styles.input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 11.9" disabled={busy} />
                {inUsd !== null && <p className={styles.sheetNote}>{money(entry.amount)} counts as {usd(inUsd)} towards the price.</p>}
                <label className={styles.label} htmlFor="bm-date">
                  Paid on
                </label>
                <input id="bm-date" className={styles.input} type="date" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)} disabled={busy} />
                <span className={styles.label}>Paid by</span>
                <div className={styles.chips}>
                  {BUYER_METHODS.map((m) => (
                    <button key={m.value} type="button" className={method === m.value ? styles.chipOn : styles.chip} aria-pressed={method === m.value} onClick={() => setMethod(m.value)} disabled={busy}>
                      {m.label}
                    </button>
                  ))}
                </div>
                <label className={styles.label} htmlFor="bm-note">
                  Note on the receipt (optional)
                </label>
                <input id="bm-note" className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE} placeholder="e.g. Second deposit" disabled={busy} />
                <p className={styles.sheetNote}>
                  {hasEmail ? (
                    <>
                      Saving puts it on {firstName(buyer.name)}&rsquo;s buyer page and emails the receipt to <b>{buyer.email}</b> straight away.
                    </>
                  ) : (
                    <>Saving puts it on {firstName(buyer.name)}&rsquo;s buyer page and makes the receipt. There&rsquo;s no email on this account: open the receipt in Buyers and send it yourself.</>
                  )}
                </p>
              </>
            )}
          </>
        )}

        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons} style={showForm ? undefined : { gridTemplateColumns: "1fr" }}>
          <button type="button" className={styles.sheetCancel} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          {showForm && (
            <button type="button" className={styles.sheetSave} onClick={() => void save()} disabled={busy}>
              {saving === "new" ? (hasEmail ? "Saving and emailing…" : "Saving…") : hasEmail ? "Save and email the receipt" : "Save and make the receipt"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
