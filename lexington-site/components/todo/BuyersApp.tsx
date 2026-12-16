"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  BUYER_METHODS,
  cleanEvat,
  isEmail,
  KYC_ID_TYPES,
  KYC_SOURCES,
  kycIdLabel,
  kycSourceLabel,
  MAX_ID_NUMBER,
  MAX_KYC_NOTE,
  MAX_NOTE,
  paymentText,
  usd,
  type BuyerMethod,
  type BuyerRow,
  type BuyersData,
  type BuyersTax,
  type KycIdType,
  type KycSource,
} from "@/lib/buyers/shared";
import { paymentHasVat } from "@/lib/filings/shared";
import type { TodoMe } from "@/lib/todo/shared";
import { AccessSheet } from "./AccessSheet";
import b from "./Buyers.module.css";
import { errorText, send, startPolling } from "./api";
import { niceDate } from "./ExpenseForm";
import { SiteHeader, SiteMenu } from "./SiteChrome";
import styles from "./Todo.module.css";

// The buyers and their payments (lib/buyers/shared.ts says what and why): each buyer with what they've paid of
// their price, and "Log a payment": saved on their account, numbered, and the receipt emailed to them at once;
// their buyer page shows it as soon as it's saved.

type ToastData = { text: string; tone?: "error" };
const todayGhana = () => new Date().toISOString().slice(0, 10);
const methodLabel = (m: string | null) => BUYER_METHODS.find((x) => x.value === m)?.label ?? (m ? m : "—");
const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
type Emailed = { ok: true; to: string } | { ok: false; error: string; noEmail?: boolean };

export function BuyersApp({
  me,
  active,
  initial,
  startedOffline,
  fresh,
  tabs,
}: {
  me: TodoMe;
  active: boolean;
  initial: BuyersData | null;
  startedOffline: boolean;
  fresh: boolean;
  /** Finance's tabs, under the header. */
  tabs?: React.ReactNode;
}) {
  const [data, setData] = useState<BuyersData>(initial ?? { buyers: [], lastRate: null });
  const [loaded, setLoaded] = useState(initial !== null);
  const [offline, setOffline] = useState(startedOffline);
  const [signedOut, setSignedOut] = useState(false);
  const [paying, setPaying] = useState<BuyerRow | null>(null);
  const [evatFor, setEvatFor] = useState<{ buyer: BuyerRow; paymentKey: string; evat: string | null; receipt: string | null } | null>(null);
  const [kycFor, setKycFor] = useState<BuyerRow | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const inFlight = useRef(false);
  const lastLoadedAt = useRef(0);
  const localAt = useRef(0);
  const skipFirst = useRef(fresh);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((t: ToastData) => {
    clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const startedAt = Date.now();
    try {
      const response = await fetch("/api/buyers", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const next = (await response.json()) as BuyersData;
      lastLoadedAt.current = Date.now();
      setLoaded(true);
      setOffline(false);
      if (startedAt >= localAt.current) setData(next);
    } catch {
      setOffline(true);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    if (skipFirst.current) skipFirst.current = false;
    else if (Date.now() - lastLoadedAt.current > 4_000) void refresh();
    return startPolling(refresh, 60_000, 180_000);
  }, [active, refresh]);

  const totals = data.buyers.reduce((t, x) => ({ paid: t.paid + x.paidUSD, price: t.price + x.priceUSD }), { paid: 0, price: 0 });
  // From the switch-over every buyer paying needs their ID and source of money written down (lib/buyers/shared.ts).
  const from = data.tax?.from ?? null;
  const kycDue = (x: BuyerRow) => !!from && x.payments.some((p) => !!p.date && p.date >= from);

  return (
    <>
      <SiteHeader
        eyebrow={tabs ? "Finance" : undefined}
        title="Buyers"
        sub={data.buyers.length ? `${data.buyers.length} ${data.buyers.length === 1 ? "buyer" : "buyers"} · ${usd(totals.paid)} paid of ${usd(totals.price)}` : "No buyers yet"}
        onMenu={() => setMenuOpen(true)}
      >
        {tabs}
      </SiteHeader>
      {signedOut && (
        <div className={styles.banner} role="alert">
          You&rsquo;ve been signed out. <a href="/todo/buyers">Sign in again</a>
        </div>
      )}
      {offline && !signedOut && (
        <div className={styles.banner} role="status">
          No signal: showing the buyers as they were. Logging a payment needs a signal.
        </div>
      )}

      <main className={styles.main}>
        {!loaded ? (
          <p className={styles.loading}>Loading the buyers…</p>
        ) : data.buyers.length === 0 ? (
          <p className={styles.empty}>No buyer accounts yet. A buyer&rsquo;s account is made in Studio; they then show here.</p>
        ) : (
          <div className={b.list}>
          {data.buyers.map((x) => {
            const share = x.priceUSD > 0 ? Math.min(100, Math.round((x.paidUSD / x.priceUSD) * 100)) : 0;
            const last = x.payments[0];
            return (
              <article key={x.id} className={b.card}>
                <div className={b.top}>
                  <span className={b.name}>{x.name}</span>
                  {x.unit && <span className={b.unit}>{x.unit}</span>}
                </div>
                <div className={b.bar} aria-hidden="true">
                  <span style={{ width: `${share}%` }} />
                </div>
                <p className={b.line}>
                  <b>{usd(x.paidUSD)}</b> paid of {usd(x.priceUSD)} · <b>{usd(x.balanceUSD)}</b> to come
                </p>
                {x.missingRate > 0 && <p className={b.warn}>{x.missingRate} cedi payment{x.missingRate === 1 ? " has" : "s have"} no rate, so {x.missingRate === 1 ? "it isn't" : "they aren't"} counted in dollars.</p>}
                {last && (
                  <p className={b.line}>
                    Last: {paymentText(last)}
                    {last.date ? ` on ${niceDate(last.date)}` : ""}
                    {last.receipt ? ` · ${last.receipt}` : ""}
                    {last.emailedAt ? " emailed ✓" : last.receipt && !last.noEmail ? " not emailed yet" : ""}
                  </p>
                )}
                {x.kyc ? (
                  <p className={b.line}>
                    {kycIdLabel(x.kyc.idType)} {x.kyc.idNumber} · money from {kycSourceLabel(x.kyc.source).toLowerCase()}
                    {x.kyc.note ? ` (${x.kyc.note})` : ""}{" "}
                    <button type="button" className={b.link} onClick={() => setKycFor(x)}>
                      Change
                    </button>
                  </p>
                ) : (
                  <p className={kycDue(x) ? b.warn : b.muted}>
                    Their ID and where the money comes from aren&rsquo;t written down yet{kycDue(x) ? ` (needed from ${longDay(from!)})` : ""}.{" "}
                    <button type="button" className={b.link} onClick={() => setKycFor(x)}>
                      Add them
                    </button>
                  </p>
                )}
                {x.payments.some((p) => p.vat && !p.evat) && <p className={b.warn}>{x.payments.filter((p) => p.vat && !p.evat).length === 1 ? "A payment has" : "Some payments have"} no E-VAT invoice number yet: open Payments.</p>}
                <div className={b.buttons}>
                  <button type="button" className={b.pay} onClick={() => setPaying(x)}>
                    Log a payment
                  </button>
                  {x.payments.length > 0 && (
                    <button type="button" className={b.more} onClick={() => setOpen(open === x.id ? null : x.id)} aria-expanded={open === x.id}>
                      {open === x.id ? "Hide payments" : `Payments (${x.payments.length})`}
                    </button>
                  )}
                </div>
                {open === x.id && (
                  <ul className={b.payments}>
                    {x.payments.map((p) => (
                      <li key={p.key}>
                        <span>
                          {p.date ? niceDate(p.date) : "No date"} · <b>{paymentText(p)}</b>
                          {p.currency === "GHS" ? (p.usd !== null ? ` = ${usd(p.usd)}` : " (no rate)") : ""} · {methodLabel(p.method)}
                          {p.note ? ` · ${p.note}` : ""}
                          {p.entry ? ` · ${p.entry.ref ?? "a money in"} in the expenses` : ""}
                        </span>
                        <span className={b.receipt}>
                          {p.receipt ? (
                            <a href={`/admin/receipts/${x.id}/${p.key}`} target="_blank" rel="noreferrer">
                              {p.receipt}
                            </a>
                          ) : (
                            "No receipt yet"
                          )}
                          {p.receipt && !p.noEmail
                            ? p.emailedAt
                              ? ` · emailed ${niceDate(p.emailedAt.slice(0, 10))}`
                              : p.emailError
                                ? " · email not sent yet (tries again)"
                                : " · email on its way"
                            : p.receipt && !isEmail(x.email)
                              ? " · no email: open it and send it yourself"
                              : ""}
                        </span>
                        {p.vat && (
                          <span className={p.evat ? b.receipt : b.warnSmall}>
                            {p.evat ? `E-VAT invoice ${p.evat}` : "No E-VAT invoice number yet"}{" "}
                            <button type="button" className={b.link} onClick={() => setEvatFor({ buyer: x, paymentKey: p.key, evat: p.evat, receipt: p.receipt })}>
                              {p.evat ? "Change" : "Add it"}
                            </button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
          </div>
        )}
      </main>

      {paying && (
        <PaymentSheet
          buyer={paying}
          lastRate={data.lastRate}
          tax={data.tax}
          onClose={() => setPaying(null)}
          onSaved={(next, receipt, emailed, tiedRef, needsKyc) => {
            localAt.current = Date.now();
            setData(next);
            setPaying(null);
            setOpen(paying.id);
            // The money in the bank's text made for it is this payment now (lib/buyers/payments.ts), and from the
            // switch-over: their ID and source of money, when they aren't written down.
            const tied = `${tiedRef ? ` ${tiedRef} in the expenses is this payment.` : ""}${needsKyc ? " Write down their ID and where the money comes from." : ""}`;
            showToast(
              emailed.ok
                ? { text: `${receipt ?? "The receipt"} emailed to ${paying.name} (${emailed.to}); it's on their buyer page too.${tied}` }
                : emailed.noEmail
                  ? { text: `${receipt ?? "The receipt"} is made and on their buyer page. ${paying.name} has no email on the account: open the receipt in the list and send it yourself.${tied}` }
                  : { text: `${receipt ?? "The receipt"} is made and on their buyer page; the email didn't go yet (${emailed.error}). It tries again in a few minutes.${tied}`, tone: "error" }
            );
          }}
        />
      )}

      {evatFor && (
        <EvatSheet
          {...evatFor}
          onClose={() => setEvatFor(null)}
          onSaved={(next, evat) => {
            localAt.current = Date.now();
            setData(next);
            setEvatFor(null);
            showToast({ text: evat ? `E-VAT invoice ${evat} is on ${evatFor.receipt ?? "the receipt"} now.` : "The E-VAT number is off the receipt." });
          }}
        />
      )}
      {kycFor && (
        <KycSheet
          buyer={kycFor}
          onClose={() => setKycFor(null)}
          onSaved={(next) => {
            localAt.current = Date.now();
            setData(next);
            setKycFor(null);
            showToast({ text: `${kycFor.name}'s ID and source of money are written down.` });
          }}
        />
      )}
      {menuOpen && <SiteMenu me={me} onClose={() => setMenuOpen(false)} onRefresh={() => void refresh()} onLogins={() => setAccessOpen(true)} />}
      {accessOpen && <AccessSheet onClose={() => setAccessOpen(false)} />}
      {toast && (
        <div className={`${styles.toast} ${toast.tone === "error" ? styles.toastError : ""}`} role="status">
          <span>{toast.text}</span>
        </div>
      )}
    </>
  );
}

/* ---------- a payment ---------- */

function PaymentSheet({
  buyer,
  lastRate,
  tax,
  onClose,
  onSaved,
}: {
  buyer: BuyerRow;
  lastRate: number | null;
  tax: BuyersTax | undefined;
  onClose: () => void;
  onSaved: (data: BuyersData, receipt: string | null, emailed: Emailed, tiedRef: string | null, needsKyc: boolean) => void;
}) {
  // A buyer with a username and no email: the receipt is made and kept for the office to send.
  const hasEmail = isEmail(buyer.email);
  const previous = buyer.payments[0];
  const [currency, setCurrency] = useState<"USD" | "GHS">(previous?.currency ?? "USD");
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState(String(buyer.payments.find((p) => p.currency === "GHS" && p.exchangeRate)?.exchangeRate ?? lastRate ?? ""));
  const [date, setDate] = useState(todayGhana());
  const [method, setMethod] = useState<BuyerMethod>((previous?.method as BuyerMethod) ?? "bank-transfer");
  const [note, setNote] = useState("");
  const [evat, setEvat] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const value = Number(amount.replace(/,/g, ""));
  const r = Number(rate.replace(/,/g, ""));
  const inUsd = currency === "USD" ? value : r > 0 ? value / r : null;
  // From the switch-over: no cash (the money goes through the company's bank), and from the VAT date 1/6 of it is tax.
  const noCash = !!tax?.from && date >= tax.from;
  const payBy: BuyerMethod = noCash && method === "cash" ? "bank-transfer" : method;
  const vatOn = !!tax && paymentHasVat({ id: buyer.id, payments: [...buyer.payments, { date }] }, date, tax);

  const save = async () => {
    if (!(value > 0)) return setError("Type the amount paid.");
    if (currency === "GHS" && !(r > 1)) return setError("Type the rate used: cedis per US dollar that day.");
    if (vatOn && cleanEvat(evat) === undefined) return setError("The E-VAT invoice number is letters and figures (and - / .) only.");
    setSaving(true);
    setError("");
    try {
      const result = await send<BuyersData & { receipt: string | null; emailed: Emailed; tiedRef?: string | null; needsKyc?: boolean }>("/api/buyers", "POST", {
        buyerId: buyer.id,
        amount: value,
        currency,
        exchangeRate: currency === "GHS" ? r : undefined,
        date,
        method: payBy,
        note: note.trim(),
        ...(vatOn && evat.trim() ? { evat: evat.trim() } : {}),
      });
      onSaved({ buyers: result.buyers, lastRate: result.lastRate, tax: result.tax ?? tax }, result.receipt, result.emailed, result.tiedRef ?? null, result.needsKyc === true);
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label="Log a payment">
        <h2 className={styles.sheetTitle}>Payment from {buyer.name}</h2>
        <p className={styles.sheetNote}>
          {buyer.unit ? `Unit ${buyer.unit} · ` : ""}
          {usd(buyer.balanceUSD)} still to come.
        </p>
        <span className={styles.label}>Paid in</span>
        <div className={styles.chips}>
          {(["USD", "GHS"] as const).map((c) => (
            <button key={c} type="button" className={currency === c ? styles.chipOn : styles.chip} aria-pressed={currency === c} onClick={() => setCurrency(c)} disabled={saving}>
              {c === "USD" ? "US dollars" : "Cedis"}
            </button>
          ))}
        </div>
        <label className={styles.label} htmlFor="bp-amount">
          Amount ({currency === "USD" ? "US$" : "GH₵"})
        </label>
        <input id="bp-amount" className={styles.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" disabled={saving} />
        {currency === "GHS" && (
          <>
            <label className={styles.label} htmlFor="bp-rate">
              Rate used: GH₵ per US$ that day
            </label>
            <input id="bp-rate" className={styles.input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="e.g. 15.5" disabled={saving} />
            {inUsd !== null && value > 0 && <p className={styles.sheetNote}>Counts as {usd(Math.round(inUsd * 100) / 100)} towards the price.</p>}
          </>
        )}
        <label className={styles.label} htmlFor="bp-date">
          Paid on
        </label>
        <input id="bp-date" className={styles.input} type="date" value={date} max={todayGhana()} onChange={(e) => e.target.value && setDate(e.target.value)} disabled={saving} />
        <span className={styles.label}>Paid by</span>
        <div className={styles.chips}>
          {BUYER_METHODS.filter((m) => !(noCash && m.value === "cash")).map((m) => (
            <button key={m.value} type="button" className={payBy === m.value ? styles.chipOn : styles.chip} aria-pressed={payBy === m.value} onClick={() => setMethod(m.value)} disabled={saving}>
              {m.label}
            </button>
          ))}
        </div>
        {noCash && <p className={styles.sheetNote}>No cash from {longDay(tax!.from!)}: buyers pay into the company&rsquo;s bank account. If they bring cash, have them pay it in at the bank first.</p>}
        {vatOn && value > 0 && (
          <p className={styles.sheetNote}>
            It carries the company&rsquo;s VAT: {paymentText({ amount: Math.round((value / 6) * 100) / 100, currency })} of it is VAT, NHIL and GETFund. Issue its E-VAT invoice on GRA&rsquo;s system.
          </p>
        )}
        {vatOn && (
          <>
            <label className={styles.label} htmlFor="bp-evat">
              E-VAT invoice number (if it&rsquo;s issued already)
            </label>
            <input id="bp-evat" className={styles.input} value={evat} onChange={(e) => setEvat(e.target.value)} maxLength={40} placeholder="Add it later in Payments if not" disabled={saving} />
          </>
        )}
        <label className={styles.label} htmlFor="bp-note">
          Note on the receipt (optional)
        </label>
        <input id="bp-note" className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE} placeholder="e.g. Second instalment" disabled={saving} />
        <p className={styles.sheetNote}>
          {hasEmail ? (
            <>
              Saving puts it on {buyer.name.split(" ")[0]}&rsquo;s buyer page and emails the receipt to <b>{buyer.email}</b> straight away.
            </>
          ) : (
            <>
              Saving puts it on {buyer.name.split(" ")[0]}&rsquo;s buyer page and makes the receipt. There&rsquo;s no email on this account (the login is <b>{buyer.email}</b>), so open the receipt from the
              list and send it yourself.
            </>
          )}
        </p>
        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button type="button" className={styles.sheetCancel} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className={styles.sheetSave} onClick={() => void save()} disabled={saving}>
            {saving ? (hasEmail ? "Saving and emailing…" : "Saving…") : hasEmail ? "Save and email the receipt" : "Save and make the receipt"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- a payment's E-VAT invoice number ---------- */

function EvatSheet({
  buyer,
  paymentKey,
  evat: current,
  receipt,
  onClose,
  onSaved,
}: {
  buyer: BuyerRow;
  paymentKey: string;
  evat: string | null;
  receipt: string | null;
  onClose: () => void;
  onSaved: (data: BuyersData, evat: string | null) => void;
}) {
  const [evat, setEvat] = useState(current ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const payment = buyer.payments.find((p) => p.key === paymentKey);

  const save = async (value: string) => {
    const clean = cleanEvat(value);
    if (clean === undefined) return setError("The E-VAT invoice number is letters and figures (and - / .) only.");
    if (clean === null && !current) return setError("Type the E-VAT invoice number.");
    setSaving(true);
    setError("");
    try {
      const next = await send<BuyersData>("/api/buyers", "POST", { action: "evat", buyerId: buyer.id, key: paymentKey, evat: clean ?? "" });
      onSaved(next, clean);
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label="E-VAT invoice number">
        <h2 className={styles.sheetTitle}>E-VAT invoice</h2>
        <p className={styles.sheetNote}>
          {buyer.name}
          {payment ? ` · ${paymentText(payment)}${payment.date ? ` on ${niceDate(payment.date)}` : ""}` : ""}
          {receipt ? ` · ${receipt}` : ""}. Issue the invoice on GRA&rsquo;s E-VAT system, then type its number: it shows on the receipt.
        </p>
        <label className={styles.label} htmlFor="ev-number">
          E-VAT invoice number
        </label>
        <input id="ev-number" className={styles.input} value={evat} onChange={(e) => setEvat(e.target.value)} maxLength={40} disabled={saving} autoFocus />
        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button type="button" className={styles.sheetCancel} onClick={current ? () => void save("") : onClose} disabled={saving}>
            {current ? "Take it off" : "Cancel"}
          </button>
          <button type="button" className={styles.sheetSave} onClick={() => void save(evat)} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
        {current && (
          <button type="button" className={b.link} onClick={onClose} disabled={saving}>
            Close without changing it
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- a buyer's ID and source of money ---------- */

function KycSheet({ buyer, onClose, onSaved }: { buyer: BuyerRow; onClose: () => void; onSaved: (data: BuyersData) => void }) {
  const [idType, setIdType] = useState<KycIdType | null>(buyer.kyc?.idType ?? null);
  const [idNumber, setIdNumber] = useState(buyer.kyc?.idNumber ?? "");
  const [source, setSource] = useState<KycSource | null>(buyer.kyc?.source ?? null);
  const [note, setNote] = useState(buyer.kyc?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (!idType) return setError("Pick the kind of ID.");
    if (!idNumber.trim()) return setError("Type the number on their ID.");
    if (!source) return setError("Pick where the money comes from.");
    if (source === "other" && !note.trim()) return setError("Say where the money comes from.");
    setSaving(true);
    setError("");
    try {
      onSaved(await send<BuyersData>("/api/buyers", "POST", { action: "kyc", buyerId: buyer.id, idType, idNumber: idNumber.trim(), source, note: note.trim() }));
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label="ID and source of money">
        <h2 className={styles.sheetTitle}>{buyer.name}: ID and money</h2>
        <p className={styles.sheetNote}>
          Once for each buyer: the ID you&rsquo;ve seen, and where the money for the home comes from. The anti-money-laundering rules ask it of property sellers. Only the office sees it, never their buyer page.
        </p>
        <span className={styles.label}>ID seen</span>
        <div className={styles.chips}>
          {KYC_ID_TYPES.map((t) => (
            <button key={t.value} type="button" className={idType === t.value ? styles.chipOn : styles.chip} aria-pressed={idType === t.value} onClick={() => setIdType(t.value)} disabled={saving}>
              {t.label}
            </button>
          ))}
        </div>
        <label className={styles.label} htmlFor="kyc-number">
          Number on it
        </label>
        <input
          id="kyc-number"
          className={styles.input}
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value)}
          maxLength={MAX_ID_NUMBER}
          placeholder={idType === "ghana-card" ? "GHA-123456789-0" : ""}
          autoCapitalize="characters"
          disabled={saving}
        />
        <span className={styles.label}>The money comes from</span>
        <div className={styles.chips}>
          {KYC_SOURCES.map((t) => (
            <button key={t.value} type="button" className={source === t.value ? styles.chipOn : styles.chip} aria-pressed={source === t.value} onClick={() => setSource(t.value)} disabled={saving}>
              {t.label}
            </button>
          ))}
        </div>
        <label className={styles.label} htmlFor="kyc-note">
          {source === "other" ? "Where from" : "More about it (optional)"}
        </label>
        <input id="kyc-note" className={styles.input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_KYC_NOTE} placeholder="e.g. works abroad, savings from a business" disabled={saving} />
        {buyer.kyc && (
          <p className={styles.sheetNote}>
            Written down by {buyer.kyc.by || "the office"}
            {buyer.kyc.at ? ` on ${niceDate(buyer.kyc.at.slice(0, 10))}` : ""}.
          </p>
        )}
        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button type="button" className={styles.sheetCancel} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className={styles.sheetSave} onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
