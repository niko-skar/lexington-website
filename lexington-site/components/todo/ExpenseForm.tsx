"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  CATEGORIES,
  EXTRA_CATEGORIES,
  EXTRA_WORDS,
  FLOORS,
  FOR_WHO,
  isInflow,
  MAX_DESCRIPTION,
  MAX_EXTRAS,
  MAX_LINES,
  MAX_MATERIAL,
  MAX_RECEIPTS,
  MAX_SUPPLIER,
  METHODS,
  isSsnit,
  isTaxOffice,
  money,
  TAX_PAID,
  todayISO,
  VAT_RATE,
  vatParts,
  type Expense,
  type ExtraCategory,
  type ForWho,
  type TaxPaidForm,
} from "@/lib/expenses/shared";
import type { ReceiptReading } from "@/lib/expenses/readReceipt";
import {
  beforeWht,
  isWages,
  monthName,
  nextMonth,
  prevMonth,
  supplierKey as taxKeyOf,
  switchDay,
  WHT_THRESHOLD,
  WHT_KINDS,
  WHT_WORDS,
  whtFor,
  whtPaymentOf,
  type SupplierTax,
  type WhtPayment,
  type WhtType,
} from "@/lib/filings/shared";
import { areasWith, guessClass, type BookLists, type BookNamed } from "@/lib/quickbooks/books";
import { WAGES_FROM_WEEK } from "@/lib/rollcall/payday";
import { arrivalsFor, mustAsk, qtyWords, type OpenArrival } from "@/lib/store/deliveries";
import { MAX_UNIT, qtyUnit, UNITS, type StoreItem } from "@/lib/store/shared";
import { photoAt } from "@/lib/todo/shared";
import { supplierKey, type OpenBill } from "@/lib/suppliers/shared";
import { BUYER_MARK } from "@/lib/buyers/shared";
import { errorText, send } from "./api";
import { BuyerLinkBox, type BuyerToast } from "./BuyerMoney";
import { QtyPicker } from "./QtyPicker";
import { forgetReceipt, isPdf, uploadReceipt } from "./receipt";
import dl from "./Deliveries.module.css";
import site from "./Site.module.css";
import styles from "./Todo.module.css";

// The entry form, as on the old expense page (same buttons in the same order), plus "into the
// store room" for materials and VAT. It keeps its own state, so typing never redraws the totals
// and the list below it.

export type Receipt = { id: string; url: string; type: string };
/**
 * A new one started for the user: from a bank text waiting in the app (debitId: money out as an expense, money in as a
 * money in, lib/expenses/bankWaiting.ts; what the text gives, and a line saying so), paying a supplier's bill (billId,
 * with the bill's photo as its receipt), or paying a purchase order there and then (poId, with its lines, floor and
 * cost type, lib/orders).
 */
export type ExpensePrefill = {
  debitId?: string;
  /** A money in (from the bank's credit text); an expense otherwise. */
  kind?: "expense" | "inflow";
  billId?: string;
  poId?: string;
  receipt?: Receipt | null;
  date: string;
  amount: number;
  method: string | null;
  supplier: string;
  description: string;
  note: string;
  category?: string | null;
  /** The materials: the first is the entry's own, the rest its more lines. */
  lines?: { material: string; qty: number; unit: string }[];
  floor?: string | null;
  costClass?: { id: string; name: string } | null;
};
const RECEIPT_CAMERA = "exp-receipt-camera";
const RECEIPT_FILE = "exp-receipt-file";
const MORE_CAMERA = "exp-more-camera";
const MORE_FILE = "exp-more-file";

const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const pdfType = (type: string | null | undefined) => type === "application/pdf";

export function niceDate(iso: string) {
  const today = todayISO();
  if (iso === today) return "Today";
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (iso === todayISO(y)) return "Yesterday";
  const [yy, mm, dd] = iso.split("-").map(Number);
  const d = new Date(yy, mm - 1, dd);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: yy === new Date().getFullYear() ? undefined : "numeric" });
}

/* ---------- the receipt being added (uploads as soon as it's picked) ---------- */

type Slot = { preview: string | null; name: string; pdf: boolean; state: "uploading" | "ready" | "error"; stored?: Receipt; error?: string };

function useReceiptSlot() {
  const [slot, setSlot] = useState<Slot | null>(null);
  const job = useRef<Promise<Receipt | null> | null>(null);
  const token = useRef(0);

  const start = useCallback((file: File) => {
    const mine = ++token.current;
    const pdf = isPdf(file);
    const preview = pdf ? null : URL.createObjectURL(file);
    setSlot((old) => {
      if (old?.preview) URL.revokeObjectURL(old.preview);
      if (old?.stored) forgetReceipt(old.stored.id);
      return { preview, name: file.name || (pdf ? "Receipt.pdf" : "Photo"), pdf, state: "uploading" };
    });
    job.current = uploadReceipt(file).then(
      (stored) => {
        if (token.current !== mine) {
          forgetReceipt(stored.id); // replaced or removed meanwhile
          return null;
        }
        setSlot((s) => (s ? { ...s, state: "ready", stored } : s));
        return stored;
      },
      (e) => {
        if (token.current === mine) setSlot((s) => (s ? { ...s, state: "error", error: errorText(e) } : s));
        return null;
      }
    );
  }, []);

  const clear = useCallback((keepStored = false) => {
    token.current++;
    job.current = null;
    setSlot((old) => {
      if (old?.preview) URL.revokeObjectURL(old.preview);
      if (old?.stored && !keepStored) forgetReceipt(old.stored.id);
      return null;
    });
  }, []);

  /** Waits for an upload still on its way; null when there's none or it failed. */
  const settled = useCallback(async () => (job.current ? job.current : null), []);
  return { slot, start, clear, settled };
}

/* ---------- more photos with the receipt (each uploads as soon as it's picked) ---------- */

type MorePhoto = { key: number; preview: string | null; pdf: boolean; state: "uploading" | "ready" | "error"; stored?: Receipt; kept?: boolean };

function useMorePhotos(initial: readonly Receipt[]) {
  const [list, setList] = useState<MorePhoto[]>(() => initial.map((r, i) => ({ key: -1 - i, preview: null, pdf: pdfType(r.type), state: "ready", stored: r, kept: true })));
  const jobs = useRef(new Map<number, Promise<Receipt | null>>());
  const next = useRef(0);
  const add = useCallback((file: File) => {
    const key = ++next.current;
    const pdf = isPdf(file);
    setList((l) => [...l, { key, preview: pdf ? null : URL.createObjectURL(file), pdf, state: "uploading" }]);
    jobs.current.set(
      key,
      uploadReceipt(file).then(
        (stored) => {
          if (!jobs.current.has(key)) {
            forgetReceipt(stored.id); // taken off meanwhile
            return null;
          }
          setList((l) => l.map((p) => (p.key === key ? { ...p, state: "ready", stored } : p)));
          return stored;
        },
        () => {
          setList((l) => l.map((p) => (p.key === key ? { ...p, state: "error" } : p)));
          return null;
        }
      )
    );
  }, []);
  const remove = useCallback((key: number) => {
    jobs.current.delete(key);
    setList((l) => {
      const gone = l.find((p) => p.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      if (gone?.stored && !gone.kept) forgetReceipt(gone.stored.id);
      return l.filter((p) => p.key !== key);
    });
  }, []);
  /** The photos' ids to save with (waiting for those still uploading); null if one didn't upload. */
  const settled = useCallback(async (current: readonly MorePhoto[]) => {
    const ids: string[] = [];
    for (const p of current) {
      const got = p.stored ?? (await jobs.current.get(p.key)) ?? null;
      if (!got) return null;
      ids.push(got.id);
    }
    return ids;
  }, []);
  /** Empties it; the uploads are kept only when they were just saved with the entry. */
  const clear = useCallback((keepStored = false) => {
    setList((l) => {
      for (const p of l) {
        if (p.preview) URL.revokeObjectURL(p.preview);
        if (p.stored && !p.kept && !keepStored) forgetReceipt(p.stored.id);
      }
      return [];
    });
    jobs.current.clear();
  }, []);
  return { list, add, remove, settled, clear };
}

/* ---------- more materials on one entry ---------- */

type LineDraft = { key: number; material: string; qty: number; unit: string; toStore: boolean | null; alreadyIn?: string | null; answered?: boolean };

/**
 * "Already in the store?": the material was checked in at the store (a delivery, or a count that found more) and nobody
 * has paid for it yet. Yes ties this line to it, so the stock isn't added twice (lib/store/deliveries.ts).
 */
function AlreadyIn({
  open,
  unit,
  tied,
  answered,
  onAnswer,
}: {
  open: OpenArrival[];
  unit: string;
  tied: string | null;
  answered: boolean;
  onAnswer: (moveId: string | null) => void;
}) {
  if (!open.length && !tied) return null;
  const shown = open.slice(0, 3);
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const words = (a: OpenArrival) =>
    a.kind === "count"
      ? `${a.by}'s count on ${day(a.at)} found ${qtyWords(a.qty, unit)} more than the record`
      : a.kind === "added"
        ? `${a.by} added it to the store with ${qtyWords(a.qty, unit)} on ${day(a.at)}`
        : `${a.by} checked in ${qtyWords(a.qty, unit)} on ${day(a.at)}`;
  if (tied && !shown.some((a) => a.moveId === tied)) {
    return (
      <div className={dl.ask} role="group" aria-label="Already in the store?">
        <p>Paying for goods checked in at the store already: the stock had them then.</p>
        <div className={dl.askButtons}>
          <button type="button" onClick={() => onAnswer(null)}>
            Not those: add them to the stock
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className={dl.ask} role="group" aria-label="Already in the store?">
      <p>
        <b>Already in the store?</b> {shown.length === 1 ? `${words(shown[0])}.` : "Checked in, not paid for yet:"}
      </p>
      <div className={dl.askButtons}>
        {shown.map((a) => (
          <button key={a.moveId} type="button" className={tied === a.moveId ? dl.on : undefined} aria-pressed={tied === a.moveId} onClick={() => onAnswer(a.moveId)}>
            {shown.length === 1 ? "Yes, it's these" : `Yes: ${words(a)}`}
          </button>
        ))}
        <button type="button" className={answered && !tied ? dl.on : undefined} aria-pressed={answered && !tied} onClick={() => onAnswer(null)}>
          No, these are more
        </button>
      </div>
    </div>
  );
}
/** Another cost on the same receipt (transport): saved as its own entry. */
type ExtraDraft = { key: number; description: string; amount: string; category: ExtraCategory; classPick: string | null; classTouched: boolean };
const toAmount = (text: string) => {
  const n = parseFloat(text.replace(/[^0-9.,]/g, "").replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/** One other cost: what it is, how much, Service or Other, and its QuickBooks class (guessed until picked). */
function ExtraLine({
  n,
  line,
  classes,
  guessed,
  onChange,
  onRemove,
}: {
  n: number;
  line: ExtraDraft;
  /** The QuickBooks classes, when the entry has one (a Site entry). */
  classes: BookNamed[] | null;
  guessed: BookNamed | null;
  onChange: (line: ExtraDraft) => void;
  onRemove: () => void;
}) {
  const chosen = line.classTouched ? (classes?.find((c) => c.id === line.classPick) ?? null) : guessed;
  return (
    <div className={site.matBox} role="group" aria-label={`Other cost ${n}`}>
      <div className={site.lineHead}>
        <label className={styles.label} htmlFor={`exp-extra-${n}`}>
          Other cost {n}
        </label>
        <button type="button" className={styles.linkButton} onClick={onRemove}>
          Take this line off
        </button>
      </div>
      <input
        id={`exp-extra-${n}`}
        className={styles.input}
        value={line.description}
        onChange={(e) => onChange({ ...line, description: e.target.value })}
        maxLength={MAX_DESCRIPTION}
        autoCapitalize="sentences"
        placeholder="e.g. Transport"
      />
      {!line.description.trim() && (
        <div className={styles.chips} aria-label={`What other cost ${n} is`}>
          {EXTRA_WORDS.map((w) => (
            <button key={w} type="button" className={site.smallChip} onClick={() => onChange({ ...line, description: w })}>
              {w}
            </button>
          ))}
        </div>
      )}
      <div className={site.amount}>
        <span>GH₵</span>
        <input id={`exp-extra-amount-${n}`} type="text" inputMode="decimal" placeholder="0.00" value={line.amount} onChange={(e) => onChange({ ...line, amount: e.target.value })} aria-label={`How much: other cost ${n}`} />
      </div>
      <div className={site.chipsTwo} role="group" aria-label={`Other cost ${n}: Service or Other`}>
        {EXTRA_CATEGORIES.map((c) => (
          <button key={c} type="button" className={line.category === c ? styles.chipOn : styles.chip} aria-pressed={line.category === c} onClick={() => onChange({ ...line, category: c })}>
            {c}
          </button>
        ))}
      </div>
      {classes && (
        <select
          className={styles.input}
          aria-label={`Cost type (QuickBooks class): other cost ${n}`}
          value={chosen?.id ?? ""}
          onChange={(e) => onChange({ ...line, classPick: e.target.value || null, classTouched: true })}
        >
          <option value="">No class</option>
          <ClassOptions classes={classes} kept={null} />
        </select>
      )}
    </div>
  );
}

/** A material after the first: what, how many, into the store room or not (a new item says what it's counted in). */
function MaterialLine({
  n,
  line,
  items,
  arrivals,
  forWho,
  onChange,
  onRemove,
}: {
  n: number;
  line: LineDraft;
  items: StoreItem[];
  arrivals: OpenArrival[];
  forWho: ForWho;
  onChange: (line: LineDraft) => void;
  onRemove: () => void;
}) {
  const match = line.material.trim() ? items.find((i) => key(i.name) === key(line.material)) : undefined;
  const toStore = line.toStore ?? (forWho === "Site" && (match ? match.stocked : true));
  const open = toStore ? arrivalsFor(match?.id ?? null, line.qty, arrivals) : [];
  return (
    <div className={site.matBox} role="group" aria-label={`Material ${n}`}>
      <div className={site.lineHead}>
        <label className={styles.label} htmlFor={`exp-material-${n}`}>
          Material {n}
        </label>
        <button type="button" className={styles.linkButton} onClick={onRemove}>
          Take this line off
        </button>
      </div>
      <input
        id={`exp-material-${n}`}
        className={styles.input}
        list="exp-material-list"
        value={line.material}
        onChange={(e) => onChange({ ...line, material: e.target.value })}
        maxLength={MAX_MATERIAL}
        autoCapitalize="sentences"
        placeholder={'e.g. 4" nails'}
      />
      <span className={styles.label}>Quantity</span>
      <QtyPicker id={`exp-qty-${n}`} value={line.qty} onChange={(qty) => onChange({ ...line, qty })} unit={match?.unit} />
      <button type="button" className={toStore ? site.storeOn : site.storeOff} aria-pressed={toStore} onClick={() => onChange({ ...line, toStore: !toStore })}>
        {toStore ? "✓ Into the store room" : "Not into the store room"}
      </button>
      {toStore && (
        <AlreadyIn open={open} unit={match?.unit ?? ""} tied={line.alreadyIn ?? null} answered={!!line.answered} onAnswer={(moveId) => onChange({ ...line, alreadyIn: moveId, answered: true })} />
      )}
      {toStore &&
        (match ? (
          <p className={site.storeNote}>
            In the store now: {qtyUnit(match.level, match.unit)}. {line.alreadyIn ? "This pays for what's there already." : `This adds ${qtyUnit(line.qty, match.unit)}.`}
          </p>
        ) : line.material.trim() ? (
          <>
            <p className={site.storeNote}>New in the store room. Counted in:</p>
            <div className={styles.chips}>
              {UNITS.map((u) => (
                <button key={u} type="button" className={line.unit === u ? styles.chipOn : styles.chip} aria-pressed={line.unit === u} onClick={() => onChange({ ...line, unit: u })}>
                  {u}
                </button>
              ))}
            </div>
          </>
        ) : null)}
    </div>
  );
}

/** The classes as QuickBooks groups them: "Materials" with its Blocks, Cement Bags... under it. */
function ClassOptions({ classes, kept }: { classes: BookNamed[]; kept: BookNamed | null }) {
  const tops = classes.filter((c) => !c.name.includes(":"));
  const under = (top: BookNamed) => classes.filter((c) => c.name.startsWith(`${top.name}:`));
  const orphans = classes.filter((c) => c.name.includes(":") && !tops.some((t) => c.name.startsWith(`${t.name}:`)));
  return (
    <>
      {kept && !classes.some((c) => c.id === kept.id) && <option value={kept.id}>{kept.name}</option>}
      {tops.map((top) =>
        under(top).length ? (
          <optgroup key={top.id} label={top.name}>
            <option value={top.id}>{top.name} (general)</option>
            {under(top).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name.slice(top.name.length + 1)}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={top.id} value={top.id}>
            {top.name}
          </option>
        )
      )}
      {orphans.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </>
  );
}

/* ---------- the form ---------- */

export function ExpenseForm({
  editing,
  expenses,
  items,
  onSaved,
  onDeleted,
  onCancel,
  onBusy,
  onOpenReceipt,
  focusAmount,
  prefill,
  books,
  bills,
  vendors,
  arrivals = [],
  tax = null,
  onTax,
  buyersOk = false,
  onFromBuyer,
  onBuyerChanged,
}: {
  /** The entry being changed; null for a new one. */
  editing: Expense | null;
  /** A new one made from a bank debit waiting in the app. */
  prefill?: ExpensePrefill | null;
  /** The QuickBooks classes and locations (null until they've come). */
  books?: BookLists | null;
  /** The suppliers' bills still to pay: "Pays a bill?" under the supplier (lib/suppliers). */
  bills?: OpenBill[];
  /** QuickBooks' supplier names, offered as the supplier is typed (so the names match). */
  vendors?: string[];
  /** Goods checked in at the store and not paid for yet ("Already in the store?", lib/store/deliveries.ts). */
  arrivals?: OpenArrival[];
  /** The switch-over and each supplier's tax kind and TIN (Tax & filings), for "Tax to keep back"; null until they've come. */
  tax?: SupplierTax | null;
  /** A supplier's tax kind or TIN changed here: as they are now. */
  onTax?: (tax: SupplierTax) => void;
  expenses: Expense[];
  items: StoreItem[];
  /** Saved, with the other costs that went in with it as entries of their own. */
  onSaved: (expense: Expense, wasEdit: boolean, extras: Expense[]) => void;
  onDeleted: (expense: Expense) => void;
  onCancel: () => void;
  onBusy: (busy: boolean) => void;
  onOpenReceipt: (x: Expense) => void;
  /** Straight after a save: ready for the next amount, as on the old page. */
  focusAmount?: boolean;
  /** The login can open Buyers: a money in can be made a buyer's payment (BuyerMoney.tsx). */
  buyersOk?: boolean;
  /** "From a buyer?" on a money in: the sheet that picks the buyer and the payment. */
  onFromBuyer?: (x: Expense) => void;
  /** The money in stopped being a buyer's payment ("Take it off"): as the expenses show it now. */
  onBuyerChanged?: (expense: Expense | null, toast: BuyerToast) => void;
}) {
  const x = editing;
  const p = x ? null : (prefill ?? null);
  const [kind, setKind] = useState<"expense" | "inflow">(x?.kind ?? p?.kind ?? "expense");
  const [forWho, setForWho] = useState<ForWho>(x?.forWho ?? "Site");
  const [date, setDate] = useState(() => x?.date ?? p?.date ?? todayISO());
  const [dateTouched, setDateTouched] = useState(!!x || !!p);
  const [dateOpen, setDateOpen] = useState(false);
  // Started for the user with no amount ("Pay part" on a bill): left empty to type.
  const [amount, setAmount] = useState(x ? (x.amount || 0).toFixed(2) : p && p.amount > 0 ? p.amount.toFixed(2) : "");
  const [vat, setVat] = useState(x?.vat ?? false);
  const [vatRate, setVatRate] = useState(String(x?.vatRate ?? VAT_RATE));
  // Paying a purchase order: what it was for, its materials, floor and cost type as the order had them.
  const firstLine = p?.lines?.[0];
  const [category, setCategory] = useState<string | null>(x?.category ?? p?.category ?? null);
  const [material, setMaterial] = useState(x?.material ?? firstLine?.material ?? "");
  const [qty, setQty] = useState(x?.qty || firstLine?.qty || 1);
  const [toStoreChoice, setToStoreChoice] = useState<boolean | null>(x?.category === "Material" ? x.toStore : null);
  const [unit, setUnit] = useState(firstLine?.unit || "pcs");
  // Paying for goods checked in already (and whether "Already in the store?" was answered).
  const [alreadyMain, setAlreadyMain] = useState<string | null>(x?.alreadyIn ?? null);
  const [answeredMain, setAnsweredMain] = useState(!!x?.alreadyIn);
  const [supplier, setSupplier] = useState(x?.supplier ?? p?.supplier ?? "");
  // The supplier's bill this pays (lib/suppliers), if any.
  const [billId, setBillId] = useState<string | null>(x?.billId ?? p?.billId ?? null);
  const [description, setDescription] = useState(x?.description ?? p?.description ?? "");
  const [floor, setFloor] = useState<string | null>(x?.floor ?? p?.floor ?? null);
  const [method, setMethod] = useState<string | null>(x?.method ?? p?.method ?? null);
  // The QuickBooks class: suggested from what it is until one is picked by hand.
  const [classPick, setClassPick] = useState<string | null>(x?.costClass?.id ?? p?.costClass?.id ?? null);
  const [classTouched, setClassTouched] = useState(!!x?.costClass || !!p?.costClass);
  // A supplier's tax from the switch-over: kept back from the payment (the usual) or paid in full (the company owes it).
  const [keepWht, setKeepWht] = useState(x ? !!x.taxKept : true);
  // Changing the supplier's tax kind or TIN, and the TIN the receipt showed.
  const [taxEdit, setTaxEdit] = useState<{ type: WhtType | ""; tin: string; place: string } | null>(null);
  const [taxSaving, setTaxSaving] = useState(false);
  const [readTin, setReadTin] = useState<string | null>(null);
  // A payment to GRA, SSNIT or the pension trustee: which return it paid (undefined: not tapped yet), and its month
  // (null: the month before the payment's).
  const [taxPaidPick, setTaxPaidPick] = useState<TaxPaidForm | null | undefined>(x ? (x.taxPaid?.form ?? null) : undefined);
  const [taxMonth, setTaxMonth] = useState<string | null>(x?.taxPaid?.month ?? null);
  // Paying a supplier's bill: the bill's photo is the receipt from the start (it stays the bill's too).
  const [kept, setKept] = useState<Receipt | null>(x?.receiptId && x.receiptUrl ? { id: x.receiptId, url: x.receiptUrl, type: x.receiptType ?? "image/jpeg" } : (p?.receipt ?? null));
  const more = useMorePhotos(x?.moreReceipts ?? []);
  // More materials on this entry (the first is the one above).
  const [lines, setLines] = useState<LineDraft[]>(() =>
    x
      ? (x.moreLines ?? []).map((l, i) => ({ key: i + 1, material: l.material, qty: l.qty, unit: "pcs", toStore: l.toStore, alreadyIn: l.alreadyIn ?? null, answered: !!l.alreadyIn }))
      : (p?.lines ?? []).slice(1).map((l, i) => ({ key: i + 1, material: l.material, qty: l.qty, unit: l.unit || "pcs", toStore: null }))
  );
  const nextLine = useRef(lines.length);
  // Other costs on this receipt (a new entry only): each saved as its own entry.
  const [extras, setExtras] = useState<ExtraDraft[]>([]);
  const nextExtra = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [armed, setArmed] = useState(false);
  const receipt = useReceiptSlot();
  const amountRef = useRef<HTMLInputElement>(null);
  // Receipt first: a new entry's receipt is read as soon as it's uploaded, and fills what's still empty.
  const [reading, setReading] = useState<{ state: "reading" | "done" | "failed"; note: string } | null>(null);
  const readFor = useRef<string | null>(null);
  const now = useRef({ amount, supplier, description, category, material, qty, vat, method, dateTouched, kind });
  useEffect(() => {
    now.current = { amount, supplier, description, category, material, qty, vat, method, dateTouched, kind };
  });

  // Past midnight with the page still open: a new entry is for the new day.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!dateTouched) setDate((d) => (d === todayISO() ? d : todayISO()));
    }, 60_000);
    return () => clearInterval(timer);
  }, [dateTouched]);

  useEffect(() => {
    if (focusAmount) amountRef.current?.focus();
    // On opening only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The parent locks the list while a save is on its way.
  useEffect(() => onBusy(saving), [saving, onBusy]);

  /** Puts what the receipt says into the fields that are still empty (what was typed stays). */
  const fillFrom = useCallback((r: ReceiptReading) => {
    if (!r.readable) {
      setReading({ state: "failed", note: ["The app couldn't read this as a receipt: fill in the form yourself.", ...r.notes].join(" ") });
      return;
    }
    const v = now.current;
    const filled: string[] = [];
    if (r.amount && !v.amount.trim()) {
      setAmount(r.amount.toFixed(2));
      filled.push("amount");
    }
    if (r.date && !v.dateTouched) {
      setDate(r.date);
      setDateTouched(true);
      filled.push("date");
    }
    if (r.supplier && !v.supplier.trim()) {
      setSupplier(r.supplier);
      filled.push(v.kind === "inflow" ? "from" : "supplier");
    }
    if (r.description && !v.description.trim()) {
      setDescription(r.description);
      filled.push("description");
    }
    if (r.vat && !v.vat) {
      setVat(true);
      if (r.vatRate) setVatRate(String(r.vatRate));
      filled.push("VAT");
    }
    if (r.method && !v.method) {
      setMethod(r.method);
      filled.push(v.kind === "inflow" ? "received by" : "paid by");
    }
    if (v.kind !== "inflow") {
      if (r.category && !v.category) {
        setCategory(r.category);
        filled.push("what for");
      }
      if ((v.category ?? r.category) === "Material") {
        if (r.material && !v.material.trim()) {
          setMaterial(r.material);
          filled.push("material");
        }
        if (r.qty && v.qty === 1) {
          setQty(r.qty);
          filled.push("quantity");
        }
      }
    }
    const seen = [r.invoiceNumber ? `receipt no. ${r.invoiceNumber}` : "", r.supplierTin ? `supplier TIN ${r.supplierTin}` : ""].filter(Boolean).join(", ");
    if (r.supplierTin) setReadTin(r.supplierTin);
    setReading({
      state: "done",
      note: [
        filled.length ? `Filled in from the receipt: ${filled.join(", ")}. Check them before saving.` : "Read the receipt: everything it shows was already filled in.",
        seen ? `It also shows ${seen}.` : "",
        ...r.notes,
      ]
        .filter(Boolean)
        .join(" "),
    });
  }, []);

  const stored = receipt.slot?.state === "ready" ? receipt.slot.stored : undefined;
  useEffect(() => {
    if (x || !stored || readFor.current === stored.id) return;
    const id = stored.id;
    readFor.current = id;
    setReading({ state: "reading", note: "Reading the receipt…" });
    send<{ reading: ReceiptReading }>("/api/expenses/receipt/read", "POST", { receiptId: id }).then(
      ({ reading: r }) => {
        if (readFor.current === id) fillFrom(r);
      },
      (e) => {
        if (readFor.current === id) {
          const why = errorText(e);
          setReading({ state: "failed", note: /fill in the form yourself/i.test(why) ? why : `${why} Fill in the form yourself.` });
        }
      }
    );
  }, [x, stored, fillFrom]);

  const removeReceipt = () => {
    readFor.current = null;
    setReading(null);
    receipt.clear();
  };

  const inflow = kind === "inflow";
  // This supplier's bills still to pay (and the one this already pays).
  const supplierBills = useMemo(
    () => (inflow || !supplier.trim() ? [] : (bills ?? []).filter((b) => supplierKey(b.supplier) === supplierKey(supplier))),
    [bills, supplier, inflow]
  );
  const billKept = !!billId && (supplierBills.some((b) => b.id === billId) || billId === x?.billId);
  const payingBill = !x && billKept ? (supplierBills.find((b) => b.id === billId) ?? null) : null;
  // Paying a supplier's bill (a new payment, or one being changed): only a payment. Niko, 14 Dec 2026: "the materials
  // should already have counted into the store room from the bill as the goods were delivered ... it's just a payment
  // on an existing bill, not a whole new expense". What it was for, its floor and cost type are the bill's
  // (lib/expenses/server.ts), and the store room doesn't change: the form asks how much, when, how it was paid, the VAT
  // (its receipt may carry it) and the receipt.
  const billPay = !inflow && billKept;
  const billInfo: OpenBill | null = billPay ? (payingBill ?? (bills ?? []).find((b) => b.id === billId) ?? null) : null;
  const isMaterial = !inflow && !billPay && category === "Material";
  const match = useMemo(() => (material.trim() ? items.find((i) => key(i.name) === key(material)) : undefined), [items, material]);
  const toStore = isMaterial && (toStoreChoice ?? (forWho === "Site" && (match ? match.stocked : true)));
  // A payment of the company's own taxes: which return it paid, so the books take it off what the company owes and it
  // isn't counted as a building cost (lib/quickbooks/feed.ts), so no floor or cost type. SSNIT's are always SSNIT's;
  // GRA's can be any return.
  const taxOffice = !inflow && !billPay && forWho === "Site" && (isTaxOffice(supplier) || !!x?.taxPaid);
  const paysTax: TaxPaidForm | null = taxOffice ? (taxPaidPick === undefined ? (isSsnit(supplier) ? "ssnit" : null) : taxPaidPick) : null;
  const taxMonthNow = taxMonth ?? prevMonth(date.slice(0, 7));
  const showFloors = !inflow && !billPay && forWho === "Site" && !paysTax;
  // The floors, with the books' locations that aren't one ("Foundations", "Stormdrain").
  const areas = useMemo(() => areasWith(FLOORS, books?.locations ?? []), [books]);
  const classes = useMemo(() => books?.classes ?? [], [books]);
  const showClass = showFloors && classes.length > 0;
  const classHistory = useMemo(
    () =>
      [...expenses]
        .filter((e) => e.costClass && !e.payday)
        .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
        .map((e) => ({ category: e.category, material: e.material, description: e.description, supplier: e.supplier, costClass: e.costClass })),
    [expenses]
  );
  const guessed = useMemo(
    () => (showClass ? guessClass({ category, material: isMaterial ? material : null, description, supplier }, classes, classHistory) : null),
    [showClass, category, isMaterial, material, description, supplier, classes, classHistory]
  );
  const keptClass: BookNamed | null = x?.costClass && x.costClass.id === classPick ? x.costClass : null;
  const chosenClass: BookNamed | null = classTouched ? (classes.find((c) => c.id === classPick) ?? keptClass) : guessed;
  // Typing the week's wages by hand, now that Payday puts them in by itself.
  const looksLikeWages = !x && !inflow && !billPay && forWho === "Site" && date >= WAGES_FROM_WEEK && /payroll|\bwages?\b|labou?r for the week|all labou?r/i.test(`${supplier} ${description}`);

  const parsedAmount = () => {
    const n = parseFloat(amount.replace(/[^0-9.,]/g, "").replace(/,/g, ""));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  // With other costs, the amount is all that was paid: this entry's part is what they leave.
  const extrasTotal = Math.round(extras.reduce((n, l) => n + (toAmount(l.amount) || 0), 0) * 100) / 100;
  const ownAmount = () => Math.round((parsedAmount() - extrasTotal) * 100) / 100;
  // The other costs' cost types: a bill's payment hides its own (the bill's), not theirs.
  const extraClassesOn = (showFloors || billPay) && classes.length > 0;
  const extraGuess = (l: ExtraDraft) => (extraClassesOn ? guessClass({ category: l.category, material: null, description: l.description, supplier }, classes, classHistory) : null);
  const extraClass = (l: ExtraDraft): BookNamed | null => (l.classTouched ? (classes.find((c) => c.id === l.classPick) ?? null) : extraGuess(l));
  const addExtra = (amountText = "") => {
    setExtras((list) => [...list, { key: ++nextExtra.current, description: "", amount: amountText, category: "Service", classPick: null, classTouched: false }]);
  };
  const rate = Number(vatRate);
  const vatPreview = vat && parsedAmount() > 0 && rate > 0 ? vatParts(parsedAmount(), rate) : null;

  // The supplier's tax to keep back (from the switch-over, Niko 3 Dec 2026): the company's payments to a supplier over
  // GH₵2,000 in the year carry withholding tax (goods 3%, building work 5%, services 7.5%), kept back from what they're
  // paid and paid to GRA by the 15th. lib/filings/shared.ts whtFor is the rule; the WHT return uses the same.
  const whtOthers = useMemo(() => (tax?.payFrom ? expenses.map(whtPaymentOf).filter((e): e is WhtPayment => !!e) : []), [expenses, tax]);
  const whtSelf: WhtPayment | null =
    tax?.payFrom && !inflow && supplier.trim() && !paysTax
      ? {
          id: x?.id ?? "new",
          ref: x?.ref ?? null,
          date,
          forWho: billPay ? "Site" : forWho,
          amount: extras.length ? ownAmount() : parsedAmount(),
          supplier,
          description,
          // A bill's payment: what the bill is for, and its cost type.
          category: billPay ? (billInfo?.category ?? x?.category ?? category) : category,
          costClass: billPay ? (billInfo?.costClass?.name ?? x?.costClass?.name ?? null) : (chosenClass?.name ?? x?.costClass?.name ?? null),
          wages: !!x?.payday || isWages({ wages: null, machines: false, supplier, description }),
        }
      : null;
  const wht = whtSelf && whtSelf.amount > 0 && tax ? whtFor(whtSelf, whtOthers, tax) : null;
  const taxKey = taxKeyOf(supplier);
  const supplierSet = tax?.suppliers[taxKey] ?? null;
  // Made from the bank's debit: that's what was paid out. With the tax kept back, the price was more.
  const bankPaid = p?.debitId && !extras.length ? p.amount : null;
  const grossUp = wht && bankPaid && Math.abs(parsedAmount() - bankPaid) < 0.005 ? beforeWht(bankPaid, wht.rate) : null;
  // The company pays from its bank or MoMo from the switch-over: cash leaves no record for GRA.
  const cashAfterSwitch = !inflow && method === "Cash" && (forWho === "Site" || forWho === "Event") && !!tax?.payFrom && date >= (switchDay(tax) ?? "9999");

  const saveSupplierTax = async () => {
    if (!taxEdit) return;
    setTaxSaving(true);
    setError("");
    try {
      const got = await send<{ tax: SupplierTax }>("/api/expenses/supplier-tax", "POST", { supplier: supplier.trim(), type: taxEdit.type || null, tin: taxEdit.tin.trim(), place: taxEdit.place.trim() });
      onTax?.(got.tax);
      setTaxEdit(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setTaxSaving(false);
    }
  };
  const hasReceipt = !!receipt.slot || !!kept;

  // New money in with the same day and amount as one already in (often the bank's text added it):
  // saving it again would count it twice.
  const twins = useMemo(() => {
    const value = Math.round(parseFloat(amount.replace(/[^0-9.,]/g, "").replace(/,/g, "")) * 100) / 100;
    if (x || !inflow || !(value > 0)) return [];
    return expenses.filter((e) => isInflow(e) && e.date === date && Math.abs(e.amount - value) < 0.005);
  }, [x, inflow, amount, date, expenses]);

  /* ---------- suggestions ---------- */

  const suppliers = useMemo(() => {
    const seen = new Map<string, string>();
    [...expenses]
      .filter((e) => isInflow(e) === inflow)
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
      .forEach((e) => {
        const s = e.supplier.trim();
        if (s && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
      });
    return [...seen.values()];
  }, [expenses, inflow]);
  // The suggestions as the supplier is typed: those used before, then QuickBooks' own (money out only).
  const supplierOptions = useMemo(() => {
    if (inflow) return suppliers;
    const seen = new Set(suppliers.map((s) => s.toLowerCase()));
    return [...suppliers, ...(vendors ?? []).filter((v) => !seen.has(v.toLowerCase()))];
  }, [suppliers, vendors, inflow]);
  // Paying a bill more than it's owed (the transport on top): the rest can be its own cost.
  const overBill = payingBill && parsedAmount() > 0 ? Math.round((ownAmount() - payingBill.left) * 100) / 100 : 0;
  // Paying less than the bill has left (a part payment, 12 Dec 2026): the rest stays on it.
  const underBill = payingBill && ownAmount() > 0 ? Math.round((payingBill.left - ownAmount()) * 100) / 100 : 0;
  const materials = useMemo(() => {
    const stats = new Map<string, { name: string; count: number; lastAt: string }>();
    for (const e of expenses) {
      if (isInflow(e) || !e.material) continue;
      const k = e.material.toLowerCase();
      const row = stats.get(k) ?? { name: e.material, count: 0, lastAt: "" };
      row.count++;
      if ((e.createdAt ?? "") > row.lastAt) {
        row.lastAt = e.createdAt ?? "";
        row.name = e.material;
      }
      stats.set(k, row);
    }
    const top = [...stats.values()].sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt)).slice(0, 5).map((r) => r.name);
    const names = new Map<string, string>();
    for (const i of items) if (i.stocked) names.set(key(i.name), i.name);
    for (const r of stats.values()) if (!names.has(key(r.name))) names.set(key(r.name), r.name);
    return { top, all: [...names.values()].sort((a, b) => a.localeCompare(b)) };
  }, [expenses, items]);

  /* ---------- saving ---------- */

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const value = parsedAmount();
    if (!(value > 0)) {
      setError(inflow ? "Enter the amount received." : "Enter the amount paid.");
      amountRef.current?.focus();
      return;
    }
    if (vat && !(rate > 0 && rate <= 50)) return setError("Type the VAT rate in percent, e.g. 20.");
    if (showFloors && !floor) return setError("Pick the floor or area.");
    if (!inflow && !billPay && !category) return setError("Pick Material, Service or Other.");
    if (isMaterial && !material.trim()) return setError("Write which material you bought.");
    if (isMaterial && lines.some((l) => !l.material.trim())) return setError("Write which material each line is, or take the empty line off.");
    if (toStore && !answeredMain && mustAsk(match?.id ?? null, qty, arrivals)) return setError(`Already in the store? ${material.trim()} was checked in at the store: tap Yes or No.`);
    const unanswered = isMaterial
      ? lines.find((l) => {
          const m = items.find((i) => key(i.name) === key(l.material));
          const into = l.toStore ?? (forWho === "Site" && (m ? m.stocked : true));
          return into && !l.answered && mustAsk(m?.id ?? null, l.qty, arrivals);
        })
      : undefined;
    if (unanswered) return setError(`Already in the store? ${unanswered.material.trim()} was checked in at the store: tap Yes or No.`);
    if (!method) return setError(inflow ? "Pick how the money came in." : "Pick how it was paid.");
    if (vat && !hasReceipt) return setError("With VAT, the receipt is a must: take a photo of it or upload it.");
    for (const l of extras) {
      if (!l.description.trim()) return setError("Say what each other cost is, e.g. Transport.");
      if (!(toAmount(l.amount) > 0)) return setError(`Enter how much the ${l.description.trim().toLowerCase()} was.`);
    }
    if (extras.length && !(ownAmount() > 0)) return setError("The other costs come to more than the total paid: check the amounts.");
    setError("");
    setSaving(true);
    try {
      let receiptId = kept?.id ?? null;
      if (receipt.slot) {
        const stored = await receipt.settled();
        if (!stored) {
          setError("The receipt didn't upload. Try it again, or remove it to save without it.");
          return;
        }
        receiptId = stored.id;
      }
      const moreIds = await more.settled(more.list);
      if (moreIds === null) {
        setError("A photo didn't upload: take it off (✕) and add it again.");
        return;
      }
      // The receipt taken off but other photos kept: the first of them is the receipt now.
      if (!receiptId && moreIds.length) receiptId = moreIds.shift() ?? null;
      const body = {
        date,
        kind,
        // A bill's payment is the site's, on the bill's floor (the server takes them from the bill; its other costs
        // go on the same floor).
        forWho: billPay ? "Site" : forWho,
        amount: extras.length ? ownAmount() : value,
        // The supplier's tax kept back (from the switch-over); without the settings here, an entry keeps what it had.
        ...(tax ? { taxKept: wht && keepWht ? wht.tax : null } : {}),
        // Which return a tax payment paid (cleared when it's no longer one).
        ...(taxOffice ? { taxPaid: paysTax ? { form: paysTax, month: taxMonthNow } : null } : x?.taxPaid ? { taxPaid: null } : {}),
        vat,
        vatRate: vat ? rate : null,
        supplier: supplier.trim(),
        description: description.trim(),
        floor: billPay ? billInfo?.floor || "Whole building" : showFloors ? floor : null,
        method,
        category: inflow ? null : billPay ? (billInfo?.category ?? null) : category,
        material: isMaterial ? material.trim() : null,
        qty: isMaterial ? qty : null,
        toStore,
        alreadyIn: toStore ? alreadyMain : null,
        unit: unit.trim() || "pcs",
        receiptId,
        moreReceiptIds: moreIds,
        moreLines: isMaterial
          ? lines.map((l) => {
              const m = items.find((i) => key(i.name) === key(l.material));
              const into = l.toStore ?? (forWho === "Site" && (m ? m.stocked : true));
              return { material: l.material.trim(), qty: l.qty, unit: l.unit.trim() || "pcs", toStore: into, alreadyIn: into ? (l.alreadyIn ?? null) : null };
            })
          : [],
        // The QuickBooks class (site expenses); without the lists here, an entry keeps the one it had.
        costClass: billPay ? (billInfo?.costClass ?? null) : showFloors ? (showClass ? (chosenClass ? { id: chosenClass.id, name: chosenClass.name } : null) : (x?.costClass ?? null)) : null,
        // Made from a bank debit: that debit is done once this is saved.
        ...(p?.debitId ? { bankDebitId: p.debitId } : {}),
        // The supplier's bill it pays (money out only).
        billId: inflow || !billKept ? null : billId,
        // Paying a purchase order there and then (a new entry only): the order is paid, or part of it.
        ...(!x && !inflow && p?.poId ? { poId: p.poId } : {}),
        // Other costs on the same receipt: each its own entry (a new one only).
        ...(!x && !inflow && extras.length
          ? {
              extras: extras.map((l) => {
                const c = extraClassesOn ? extraClass(l) : null;
                return { description: l.description.trim(), amount: toAmount(l.amount), category: l.category, costClass: c ? { id: c.id, name: c.name } : null };
              }),
            }
          : {}),
      };
      const { expense, extras: madeExtras } = x
        ? await send<{ expense: Expense; extras?: Expense[] }>(`/api/expenses/${x.id}`, "PATCH", body)
        : await send<{ expense: Expense; extras?: Expense[] }>("/api/expenses", "POST", body);
      receipt.clear(true);
      more.clear(true);
      readFor.current = null;
      setReading(null);
      setSaving(false);
      onSaved(expense, !!x, madeExtras ?? []);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!x) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    setSaving(true);
    try {
      await send(`/api/expenses/${x.id}`, "DELETE");
      setSaving(false);
      onDeleted(x);
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  /** More photos with the receipt, as many as there's room for. */
  const addMore = (files: File[]) => {
    const room = MAX_RECEIPTS - 1 - more.list.length;
    for (const file of files.slice(0, Math.max(0, room))) {
      if (!isPdf(file) && !file.type.startsWith("image/")) {
        setError("That file can't be attached. Use a photo or a PDF.");
        continue;
      }
      more.add(file);
    }
    if (files.length > room) setError(`${MAX_RECEIPTS} photos at most on one entry.`);
  };

  // Several picked at once from the phone's photos (Niko, 5 Nov 2026: "have it allow me to select multiple photos from
  // my photo library"): the first is the receipt (the one that's read), the others go with it.
  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!files.length) return;
    const usable = files.filter((f) => isPdf(f) || f.type.startsWith("image/"));
    const [file, ...others] = usable;
    if (!file) {
      setError("That file can't be attached. Use a photo or a PDF.");
      return;
    }
    setError(usable.length < files.length ? "That file can't be attached. Use a photo or a PDF." : "");
    setKept(null);
    receipt.start(file);
    if (others.length) addMore(others);
  };

  const pickMore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    addMore(files);
  };

  // Wages from Payday are kept by the roll call: shown here, changed there.
  if (x?.payday) {
    const paid = x.payday;
    return (
      <div id="exp-form" className={`${site.card} ${site.cardEditing}`}>
        <h2 className={site.formTitle}>
          {x.ref ?? ""} · {paid.kind === "machines" ? "steel machines" : paid.kind === "charges" ? "MoMo charges" : "wages"} from Payday
        </h2>
        <p className={site.storeNote}>
          {x.description} · {money(x.amount)} by {x.method}. It follows Payday: change or take back a payment there and this changes too (and QuickBooks with it).
        </p>
        <ul className={site.sheetEntries}>
          {paid.lines.map((l) => (
            <li key={l.id}>
              {l.name}: {money(l.amount)}
              {l.ref ? ` (${l.ref})` : ""}
            </li>
          ))}
        </ul>
        <button type="button" className={styles.sheetCancel} onClick={onCancel}>
          Close
        </button>
      </div>
    );
  }

  return (
    <form id="exp-form" className={`${site.card} ${x ? site.cardEditing : inflow ? site.cardInflow : ""}`} onSubmit={save} noValidate autoComplete="off">
      {/* Nothing can change while a save is on its way: when it lands the form clears for the next one. */}
      <fieldset className={site.formFields} disabled={saving}>
        {/* From a bank text, the text says which it is: money in or out. */}
        {!p?.debitId && (
        <div className={site.kind} role="group" aria-label="Entry type">
          <button
            type="button"
            aria-pressed={!inflow}
            onClick={() => {
              setKind("expense");
              setError("");
            }}
          >
            Expense
          </button>
          <button
            type="button"
            className={site.kindIn}
            aria-pressed={inflow}
            onClick={() => {
              setKind("inflow");
              setError("");
            }}
          >
            Money in
          </button>
        </div>
        )}
        {!billPay && (
          <div className={site.chipsEven} role="group" aria-label="Who it's for">
            {FOR_WHO.map((f) => (
              <button key={f} type="button" className={forWho === f ? styles.chipOn : styles.chip} aria-pressed={forWho === f} onClick={() => setForWho(f)}>
                {f}
              </button>
            ))}
          </div>
        )}

        {p && (
          <p className={site.storeNote} role="status">
            {p.note}
          </p>
        )}
        {!x && !billPay && !receipt.slot && !kept && (
          <div className={site.receiptFirst}>
            <span>Have the receipt? Start with it: the app reads it and fills in the rest.</span>
            <div className={styles.slotButtons}>
              <label htmlFor={RECEIPT_CAMERA} role="button" tabIndex={0}>
                📷 Photo of the receipt
              </label>
              <label htmlFor={RECEIPT_FILE} role="button" tabIndex={0}>
                Upload
              </label>
            </div>
          </div>
        )}
        {reading && (
          <p className={reading.state === "failed" ? site.receiptNeeded : site.storeNote} role="status" aria-live="polite">
            {reading.note}
          </p>
        )}
        {x?.bank && (
          <p className={site.storeNote}>
            {x.bank.matched ? "Confirmed by your bank's text" : "Added by your bank's text"} of {niceDate(x.bank.at.slice(0, 10))}
            {x.bank.at.length > 10 ? `, ${x.bank.at.slice(11)}` : ""} (account ending {x.bank.account.replace(/^.*x/, "")}).
            {x.bank.matched || x.buyerPayment || x.supplier.includes(BUYER_MARK) ? "" : " Not from Leo? Change who it's from below, or delete it."}
          </p>
        )}
        {x && x.kind === "inflow" && inflow && (
          <BuyerLinkBox x={x} canEdit={buyersOk && !!onFromBuyer} onOpen={() => onFromBuyer?.(x)} onChanged={(expense, toast) => onBuyerChanged?.(expense, toast)} />
        )}

        <div className={site.formHead}>
          <h2 className={site.formTitle}>
            {x ? `Edit ${x.ref ?? ""} ` : "New "}
            {inflow ? "money in" : billPay ? "bill payment" : "expense"}
          </h2>
          <div className={site.dateBar}>
            <span>{niceDate(date)}</span>
            <button type="button" className={styles.linkButton} onClick={() => setDateOpen(!dateOpen)}>
              {dateOpen ? "Done" : "Change date"}
            </button>
          </div>
        </div>
        {dateOpen && (
          <input
            className={styles.input}
            type="date"
            aria-label="Date"
            value={date}
            max={todayISO()}
            onChange={(e) => {
              if (e.target.value) {
                setDate(e.target.value);
                setDateTouched(true);
              }
            }}
          />
        )}

        <label className={styles.label} htmlFor="exp-amount">
          {extras.length ? "Total paid" : "Amount"}
        </label>
        <div className={site.amount}>
          <span>GH₵</span>
          <input id="exp-amount" ref={amountRef} type="text" inputMode="decimal" enterKeyHint="next" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        {payingBill && underBill > 0.004 && (
          <p className={site.storeNote} role="status">
            Part payment: <b>{money(underBill)}</b> stays on {payingBill.appRef ?? "the bill"} to pay later.
          </p>
        )}
        {twins.length > 0 && (
          <p className={site.receiptNeeded} role="status">
            Already in for this day:{" "}
            {twins
              .map((t) => `${t.ref ?? "an entry"}, ${money(t.amount)}${t.supplier ? ` from ${t.supplier}` : ""}${t.bank && !t.bank.matched ? " (added by your bank's text)" : ""}`)
              .join("; ")}
            . Only save this if it&rsquo;s another payment.
          </p>
        )}
        <div className={site.vatRow} role="group" aria-label="VAT">
          <button type="button" className={!vat ? styles.chipOn : styles.chip} aria-pressed={!vat} onClick={() => setVat(false)}>
            No VAT
          </button>
          <button type="button" className={vat ? styles.chipOn : styles.chip} aria-pressed={vat} onClick={() => setVat(true)}>
            VAT included
          </button>
        </div>
        {vat && (
          <>
            <label className={site.vatRate}>
              <span>VAT rate</span>
              <input type="text" inputMode="decimal" value={vatRate} onChange={(e) => setVatRate(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="VAT rate in percent" />
              <span>%</span>
            </label>
            {vatPreview && (
              <p className={site.vatNote}>
                VAT <b>{money(vatPreview.vat)}</b> · before VAT <b>{money(vatPreview.net)}</b>
              </p>
            )}
          </>
        )}

        {!inflow && !billPay && (
          <>
            <span className={styles.label}>What for</span>
            <div className={site.chipsEven} role="group" aria-label="What for">
              {CATEGORIES.map((c) => (
                <button key={c} type="button" className={category === c ? styles.chipOn : styles.chip} aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}>
                  {c}
                </button>
              ))}
            </div>
          </>
        )}

        {isMaterial && (
          <div className={site.matBox}>
            <label className={styles.label} htmlFor="exp-material">
              Material
            </label>
            <input
              id="exp-material"
              className={styles.input}
              list="exp-material-list"
              value={material}
              onChange={(e) => setMaterial(e.target.value)}
              maxLength={MAX_MATERIAL}
              autoCapitalize="sentences"
              placeholder="e.g. Cement 50kg bag"
            />
            <datalist id="exp-material-list">
              {materials.all.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {materials.top.length > 0 && (
              <div className={styles.chips} aria-label="Most used materials">
                {materials.top.map((n) => (
                  <button key={n} type="button" className={site.smallChip} onClick={() => setMaterial(n)}>
                    {n}
                  </button>
                ))}
              </div>
            )}
            <span className={styles.label}>Quantity</span>
            <QtyPicker id="exp-qty" value={qty} onChange={setQty} unit={match?.unit} />
            <button type="button" className={toStore ? site.storeOn : site.storeOff} aria-pressed={toStore} onClick={() => setToStoreChoice(!toStore)}>
              {toStore ? "✓ Into the store room" : "Not into the store room"}
            </button>
            {toStore && (
              <AlreadyIn
                open={arrivalsFor(match?.id ?? null, qty, arrivals)}
                unit={match?.unit ?? ""}
                tied={alreadyMain}
                answered={answeredMain}
                onAnswer={(moveId) => {
                  setAlreadyMain(moveId);
                  setAnsweredMain(true);
                }}
              />
            )}
            {toStore &&
              (match ? (
                <p className={site.storeNote}>
                  In the store now: {qtyUnit(match.level, match.unit)}. {alreadyMain ? "This pays for what's there already." : `This adds ${qtyUnit(qty, match.unit)}.`}
                </p>
              ) : material.trim() ? (
                <>
                  <p className={site.storeNote}>New in the store room. Counted in:</p>
                  <div className={styles.chips}>
                    {UNITS.map((u) => (
                      <button key={u} type="button" className={unit === u ? styles.chipOn : styles.chip} aria-pressed={unit === u} onClick={() => setUnit(u)}>
                        {u}
                      </button>
                    ))}
                  </div>
                  <input
                    className={styles.input}
                    aria-label="Another unit"
                    placeholder="Or type one, e.g. bundles"
                    maxLength={MAX_UNIT}
                    value={(UNITS as readonly string[]).includes(unit) ? "" : unit}
                    onChange={(e) => setUnit(e.target.value.toLowerCase())}
                  />
                </>
              ) : null)}
            {!toStore && match && match.stocked && <p className={site.storeNote}>The stock of {match.name} won&rsquo;t change.</p>}
          </div>
        )}
        {isMaterial &&
          lines.map((l, i) => (
            <MaterialLine
              key={l.key}
              n={i + 2}
              line={l}
              items={items}
              arrivals={arrivals}
              forWho={forWho}
              onChange={(next) => setLines((ls) => ls.map((x2) => (x2.key === l.key ? next : x2)))}
              onRemove={() => setLines((ls) => ls.filter((x2) => x2.key !== l.key))}
            />
          ))}
        {isMaterial && lines.length < MAX_LINES - 1 && (
          <button type="button" className={site.addLine} onClick={() => setLines((ls) => [...ls, { key: ++nextLine.current, material: "", qty: 1, unit: "pcs", toStore: null }])}>
            + Another material on this receipt
          </button>
        )}
        {!x && !inflow && (
          <>
            {extras.map((l, i) => (
              <ExtraLine
                key={l.key}
                n={i + 1}
                line={l}
                classes={extraClassesOn ? classes : null}
                guessed={extraGuess(l)}
                onChange={(next) => setExtras((list) => list.map((e) => (e.key === l.key ? next : e)))}
                onRemove={() => setExtras((list) => list.filter((e) => e.key !== l.key))}
              />
            ))}
            {extras.length > 0 && parsedAmount() > 0 && (
              <p className={ownAmount() > 0 ? site.storeNote : styles.slotError} role="status">
                {ownAmount() > 0 ? (
                  <>
                    Total {money(parsedAmount())}: {payingBill ? `${payingBill.appRef ?? "the bill"}` : isMaterial ? material.trim() || "the materials" : description.trim() || category || "this"}{" "}
                    <b>{money(ownAmount())}</b>
                    {extras.map((l) => ` + ${l.description.trim() || "other cost"} ${money(toAmount(l.amount) || 0)}`).join("")}. Each goes in as its own entry.
                  </>
                ) : (
                  "The other costs come to more than the total paid: check the amounts."
                )}
              </p>
            )}
            {extras.length < MAX_EXTRAS && !billPay && (
              <button type="button" className={site.addLine} onClick={() => addExtra()}>
                + Transport or another cost
              </button>
            )}
          </>
        )}

        {/* A bill's payment: the supplier and what it pays are the bill's. */}
        {!billPay && (
          <div className={site.row2}>
            <div className={site.field}>
              <label className={styles.label} htmlFor="exp-supplier">
                {inflow ? "From" : "Supplier"}
              </label>
              <input
                id="exp-supplier"
                className={styles.input}
                list="exp-supplier-list"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                maxLength={MAX_SUPPLIER}
                autoCapitalize="words"
                placeholder={inflow ? "e.g. tenant, buyer, bank" : "e.g. block factory"}
              />
              <datalist id="exp-supplier-list">
                {supplierOptions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className={site.field}>
              <label className={styles.label} htmlFor="exp-desc">
                Description
              </label>
              <input
                id="exp-desc"
                className={styles.input}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={MAX_DESCRIPTION}
                autoCapitalize="sentences"
                placeholder={inflow ? "e.g. deposit for flat 2B" : "e.g. 40 bags cement"}
              />
            </div>
          </div>
        )}
        {!inflow && (supplierBills.length > 0 || billKept) && (
          <>
            <span className={styles.label}>Pays a bill?</span>
            <div className={styles.chips} role="group" aria-label="Pays a bill">
              <button type="button" className={!billKept ? styles.chipOn : styles.chip} aria-pressed={!billKept} onClick={() => setBillId(null)}>
                No bill
              </button>
              {supplierBills.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={billId === b.id ? styles.chipOn : styles.chip}
                  aria-pressed={billId === b.id}
                  onClick={() => {
                    setBillId(b.id);
                    // An empty amount takes what's left to pay.
                    if (!amount.trim()) setAmount(String(b.left));
                  }}
                >
                  {b.appRef ?? "Bill"} · {b.description.slice(0, 40)} · {money(b.left)} left
                </button>
              ))}
              {billKept && !supplierBills.some((b) => b.id === billId) && (
                <button type="button" className={styles.chipOn} aria-pressed>
                  Pays a bill (paid off)
                </button>
              )}
            </div>
            {payingBill && overBill > 0.004 && (
              <p className={site.receiptNeeded} role="status">
                That&rsquo;s {money(overBill)} more than the {money(payingBill.left)} left on {payingBill.appRef ?? "the bill"}. Transport, or something else?{" "}
                <button type="button" className={styles.linkButton} onClick={() => addExtra(overBill.toFixed(2))}>
                  Add {money(overBill)} as another cost
                </button>
              </p>
            )}
            {billPay && (
              <p className={site.storeNote}>
                To {supplier.trim() || billInfo?.supplier || "the supplier"}. Only a payment: what it was for, the floor and the cost type stay as the bill has them, and the
                store room doesn&rsquo;t change.
              </p>
            )}
          </>
        )}
        {!billPay && suppliers.length > 0 && (
          <div className={styles.chips} aria-label="Recent suppliers">
            {suppliers.slice(0, 5).map((s) => (
              <button key={s} type="button" className={site.smallChip} onClick={() => setSupplier(s)}>
                {s}
              </button>
            ))}
          </div>
        )}

        {/* Right under the name, above the floors: the answer decides whether there's a floor to pick at all. */}
        {taxOffice && (
          <div className={site.taxBox} role="group" aria-label="Which tax it paid">
            <span className={styles.label}>Which tax it paid</span>
            <div className={styles.chips}>
              {TAX_PAID.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={paysTax === t.value ? styles.chipOn : styles.chip}
                  aria-pressed={paysTax === t.value}
                  onClick={() => setTaxPaidPick(paysTax === t.value ? null : t.value)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {paysTax ? (
              <>
                <p className={site.taxLine}>
                  For the <b>{monthName(taxMonthNow)}</b> return.
                </p>
                <div className={site.taxLinks}>
                  <button type="button" className={styles.linkButton} onClick={() => setTaxMonth(prevMonth(taxMonthNow))}>
                    A month earlier
                  </button>
                  <button type="button" className={styles.linkButton} onClick={() => setTaxMonth(nextMonth(taxMonthNow))}>
                    A month later
                  </button>
                </div>
                <p className={site.taxLine}>It pays what the company owes, so it isn&rsquo;t counted as a cost of the building.</p>
              </>
            ) : (
              <p className={site.taxLine}>Tap the tax this paid. Not a tax return (stamp duty or a permit, say)? Leave it: it counts as a cost.</p>
            )}
          </div>
        )}

        {showFloors && (
          <>
            <span className={styles.label}>Floor / area</span>
            <div className={styles.chips} role="group" aria-label="Floor or area">
              {areas.map((f) => (
                <button key={f} type="button" className={floor === f ? styles.chipOn : styles.chip} aria-pressed={floor === f} onClick={() => setFloor(floor === f ? null : f)}>
                  {f}
                </button>
              ))}
            </div>
          </>
        )}
        {showClass && (
          <>
            <label className={styles.label} htmlFor="exp-class">
              Cost type (QuickBooks class)
            </label>
            <select
              id="exp-class"
              className={styles.input}
              value={chosenClass?.id ?? ""}
              onChange={(e) => {
                setClassPick(e.target.value || null);
                setClassTouched(true);
              }}
            >
              <option value="">No class</option>
              <ClassOptions classes={classes} kept={keptClass} />
            </select>
            {!classTouched && guessed && <p className={site.storeNote}>Suggested from what it is: change it if it&rsquo;s wrong.</p>}
          </>
        )}
        {looksLikeWages && (
          <p className={site.receiptNeeded} role="status">
            Wages paid in Payday go into the expenses and QuickBooks by themselves: typing them here as well counts them twice.
          </p>
        )}

        {wht && whtSelf && (
          <div className={site.taxBox} role="group" aria-label="Tax to keep back">
            <span className={styles.label}>Tax to keep back</span>
            <p className={site.taxLine}>
              {WHT_WORDS[wht.type]} withholding tax: keep back <b>{money(wht.tax)}</b> and pay {supplier.trim()} <b>{money(Math.round((parsedAmount() - wht.tax) * 100) / 100)}</b>.
              {wht.yearBefore <= WHT_THRESHOLD ? ` This payment takes them over ${money(WHT_THRESHOLD)} this year.` : ""}
            </p>
            <div className={styles.chips}>
              <button type="button" className={keepWht ? styles.chipOn : styles.chip} aria-pressed={keepWht} onClick={() => setKeepWht(true)}>
                Kept back
              </button>
              <button type="button" className={!keepWht ? styles.chipOn : styles.chip} aria-pressed={!keepWht} onClick={() => setKeepWht(false)}>
                Paid in full
              </button>
            </div>
            {!keepWht && (
              <p className={site.receiptNeeded}>The company still owes GRA the {money(wht.tax)}: it goes on the month&rsquo;s WHT return, paid from the company&rsquo;s own money.</p>
            )}
            {grossUp && bankPaid && (
              <>
                <p className={site.taxLine}>
                  The bank paid {money(bankPaid)}. If that was after keeping the tax back, the price was {money(grossUp)}.
                </p>
                <div className={site.taxLinks}>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => {
                      setAmount(grossUp.toFixed(2));
                      setKeepWht(true);
                    }}
                  >
                    Make it {money(grossUp)}
                  </button>
                </div>
              </>
            )}
            {taxEdit ? (
              <div className={site.taxEdit}>
                <label className={styles.label} htmlFor="exp-wht-kind">
                  What {supplier.trim()} is paid for
                </label>
                <select id="exp-wht-kind" className={styles.input} value={taxEdit.type} onChange={(e) => setTaxEdit({ ...taxEdit, type: e.target.value as WhtType | "" })} disabled={taxSaving}>
                  <option value="">Guess from each expense</option>
                  {WHT_KINDS.map((t) => (
                    <option key={t} value={t}>
                      {WHT_WORDS[t]}
                    </option>
                  ))}
                </select>
                <label className={styles.label} htmlFor="exp-wht-tin">
                  Their TIN (on their invoice), or a person&rsquo;s Ghana Card number
                </label>
                <input id="exp-wht-tin" className={styles.input} value={taxEdit.tin} onChange={(e) => setTaxEdit({ ...taxEdit, tin: e.target.value.toUpperCase() })} maxLength={20} placeholder="e.g. C0001234567" disabled={taxSaving} />
                <label className={styles.label} htmlFor="exp-wht-place">
                  Where their business is (GRA&rsquo;s return asks)
                </label>
                <input id="exp-wht-place" className={styles.input} value={taxEdit.place} onChange={(e) => setTaxEdit({ ...taxEdit, place: e.target.value })} maxLength={80} placeholder="e.g. Spintex, Accra" disabled={taxSaving} />
                <div className={styles.chips}>
                  <button type="button" className={styles.chipOn} onClick={() => void saveSupplierTax()} disabled={taxSaving}>
                    {taxSaving ? "Saving…" : "Save for this supplier"}
                  </button>
                  <button type="button" className={styles.chip} onClick={() => setTaxEdit(null)} disabled={taxSaving}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className={site.taxLine}>
                  {supplierSet?.tin ? `TIN ${supplierSet.tin}.` : "No TIN for them yet: GRA's return needs it."}
                  {supplierSet?.place ? ` ${supplierSet.place}.` : " Where their business is: GRA's return asks."}
                  {!supplierSet?.type && " The kind is a guess: change it with the button below if it's wrong."}
                </p>
                <div className={site.taxLinks}>
                  <button type="button" className={styles.linkButton} onClick={() => setTaxEdit({ type: supplierSet?.type ?? "", tin: supplierSet?.tin ?? readTin ?? "", place: supplierSet?.place ?? "" })}>
                    {supplierSet?.tin && supplierSet?.place ? "Change" : readTin && !supplierSet?.tin ? `Save ${readTin} from the receipt` : supplierSet?.tin ? "Add where they are" : "Add their TIN"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <span className={styles.label}>{inflow ? "Received by" : "Paid by"}</span>
        <div className={site.chipsTwo} role="group" aria-label={inflow ? "Received by" : "Paid by"}>
          {METHODS.map((m) => (
            <button key={m} type="button" className={method === m ? styles.chipOn : styles.chip} aria-pressed={method === m} onClick={() => setMethod(method === m ? null : m)}>
              {m}
            </button>
          ))}
        </div>
        {cashAfterSwitch && <p className={site.receiptNeeded}>From the switch-over the company pays from its bank or MoMo, not cash: cash leaves no record for GRA.</p>}

        <span className={styles.label}>{vat ? "Receipt (needed for VAT)" : "Receipt"}</span>
        {receipt.slot ? (
          <div className={site.preview}>
            {receipt.slot.preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- the phone's own preview of the photo
              <img src={receipt.slot.preview} alt="" />
            ) : (
              <span className={site.pdf}>PDF</span>
            )}
            <span className={receipt.slot.state === "error" ? styles.slotError : site.previewText}>
              {receipt.slot.state === "uploading"
                ? "Uploading…"
                : receipt.slot.state === "ready"
                  ? reading?.state === "reading"
                    ? "Reading the receipt…"
                    : "Receipt ready"
                  : receipt.slot.error}
            </span>
            <button type="button" className={styles.linkButton} onClick={removeReceipt}>
              Remove
            </button>
          </div>
        ) : kept ? (
          <div className={site.preview}>
            {pdfType(kept.type) ? (
              <span className={site.pdf}>PDF</span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- a resized copy from the image store
              <img src={photoAt(kept.url, 160)} alt="" />
            )}
            <button type="button" className={site.previewOpen} onClick={() => x && onOpenReceipt({ ...x, receiptUrl: kept.url, receiptType: kept.type })}>
              Receipt attached
            </button>
            <button type="button" className={styles.linkButton} onClick={() => setKept(null)}>
              Remove
            </button>
          </div>
        ) : (
          <>
            {vat && <p className={site.receiptNeeded}>Take a photo of the VAT receipt or upload it.</p>}
            <div className={styles.slotButtons}>
              <label htmlFor={RECEIPT_CAMERA} role="button" tabIndex={0}>
                📷 Take photo
              </label>
              <label htmlFor={RECEIPT_FILE} role="button" tabIndex={0}>
                Upload
              </label>
            </div>
          </>
        )}
        {(receipt.slot || kept || more.list.length > 0) && (
          <>
            {more.list.length > 0 && (
              <div className={site.morePhotos} aria-label="More photos">
                {more.list.map((m, i) => (
                  <span key={m.key} className={site.moreTile}>
                    {m.pdf ? (
                      <span className={site.pdf}>PDF</span>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- the phone's own preview, or a resized copy from the image store
                      <img src={m.preview ?? photoAt(m.stored!.url, 160)} alt={`Photo ${i + 2}`} />
                    )}
                    <small className={m.state === "error" ? styles.slotError : undefined}>{m.state === "uploading" ? "Uploading…" : m.state === "error" ? "Didn't upload" : `Photo ${i + 2}`}</small>
                    <button type="button" onClick={() => more.remove(m.key)} aria-label={`Take photo ${i + 2} off`}>
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
            {more.list.length < MAX_RECEIPTS - 1 && (
              <div className={styles.slotButtons}>
                <label htmlFor={MORE_CAMERA} role="button" tabIndex={0}>
                  📷 Another photo
                </label>
                <label htmlFor={MORE_FILE} role="button" tabIndex={0}>
                  Upload more
                </label>
              </div>
            )}
          </>
        )}
        <input id={RECEIPT_CAMERA} data-picker="receipt-camera" className={styles.hiddenInput} type="file" accept="image/*" capture="environment" onChange={pickFile} />
        <input id={RECEIPT_FILE} data-picker="receipt-file" className={styles.hiddenInput} type="file" accept="image/*,application/pdf" multiple onChange={pickFile} />
        <input id={MORE_CAMERA} data-picker="receipt-more-camera" className={styles.hiddenInput} type="file" accept="image/*" capture="environment" onChange={pickMore} />
        <input id={MORE_FILE} data-picker="receipt-more-file" className={styles.hiddenInput} type="file" accept="image/*,application/pdf" multiple onChange={pickMore} />

        {error && (
          <p className={styles.sheetError} role="alert">
            {error}
          </p>
        )}
        <button type="submit" className={inflow ? site.saveIn : site.save} disabled={saving}>
          {saving ? (receipt.slot?.state === "uploading" ? "Uploading the receipt…" : "Saving…") : x ? "Save changes" : inflow ? "Save money in" : billPay ? "Save payment" : "Save expense"}
        </button>
        {x && (
          <div className={site.editButtons}>
            <button type="button" className={styles.sheetCancel} onClick={onCancel} disabled={saving}>
              Cancel
            </button>
            <button type="button" className={armed ? styles.dangerArmed : site.deleteButton} onClick={() => void remove()} disabled={saving}>
              {armed ? "Tap again to delete" : "Delete"}
            </button>
          </div>
        )}
        {p && (
          <button type="button" className={styles.sheetCancel} onClick={onCancel} disabled={saving}>
            Not now: keep it waiting
          </button>
        )}
      </fieldset>
    </form>
  );
}
