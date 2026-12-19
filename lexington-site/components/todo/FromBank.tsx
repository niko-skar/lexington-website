"use client";

import { useState, type ReactNode } from "react";

import { accountedFor } from "@/lib/expenses/bankChain";
import { creditWords, debitWords, money, shopOf, type BankAccountLine, type FromBank } from "@/lib/expenses/shared";
import { niceDate } from "./ExpenseForm";
import bank from "./FromBank.module.css";
import styles from "./Todo.module.css";

// The bank's own texts waiting at the top of the expenses until Niko says what each one was (lib/expenses/
// bankWaiting.ts; 18 Dec 2026: "ultimately what I want is all bank texts to come through the app and I can allocate
// them accordingly"). Money out is completed in the form below (who, what for, the receipt), or put aside as not an
// expense (a transfer between his own accounts, cash taken out); the bank's fees on it are filed already, and say so.
// Money in is Leo's money or a buyer's payment in one tap (the likely one first), anyone else in the form, or his own
// transfer from another of his accounts (counted in the balance, never in the books). Above them, each account: the
// bank's balance from its latest text, the app's, and what's between them (lib/expenses/bankChain.ts).

const end = (account: string) => account.replace(/^.*x/i, "").slice(-4);
const at = (m: { date: string; time: string }) => `${niceDate(m.date)}${m.time ? ` ${m.time}` : ""}`;
const signed = (n: number) => `${n < 0 ? "−" : "+"}${money(Math.abs(n))}`;
/** Gaps listed one by one: the latest few. */
const MISSING_SHOWN = 3;

function AccountLine({ a, onRestart }: { a: BankAccountLine; onRestart: (a: BankAccountLine) => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <li className={bank.account}>
      <div className={bank.accountTop}>
        <b>Account ending {end(a.account)}</b>
        <span className={bank.when}>{a.siteAccount ? "Leo pays in" : a.from ? `since ${niceDate(a.from.date)}` : ""}</span>
      </div>
      <p className={bank.balances}>
        <span>
          Bank <b>{a.bank ? money(a.bank.balance) : "—"}</b>
        </span>
        <span>
          App <b>{a.app !== null ? money(a.app) : "—"}</b>
        </span>
      </p>
      {accountedFor(a) && <p className={bank.ok}>✓ They match: every text said what it was, none missing.</p>}
      {a.waiting.count > 0 && (
        <p className={bank.note}>
          {a.waiting.count} waiting below ({signed(a.waiting.net)}): say what {a.waiting.count === 1 ? "it was" : "they were"} and they match.
        </p>
      )}
      {/* The latest few: until the iPhone passes on every text, each day's payments leave one. */}
      {a.missing.length > MISSING_SHOWN && (
        <p className={bank.warn}>
          {a.missing.length - MISSING_SHOWN} earlier {a.missing.length - MISSING_SHOWN === 1 ? "gap" : "gaps"} ({signed(a.missing.slice(0, -MISSING_SHOWN).reduce((n, m) => n + m.amount, 0))}), then:
        </p>
      )}
      {a.missing.slice(-MISSING_SHOWN).map((m, i) => (
        <p key={i} className={bank.warn}>
          Texts missing between {at(m.after)} and {at(m.before)}: {money(Math.abs(m.amount))} {m.amount < 0 ? "out" : "in"} never came.
        </p>
      ))}
      {a.missing.length > 0 && <p className={bank.note}>Usually texts your iPhone didn&rsquo;t pass on: see Bank texts in the ☰ menu. Once you know why, count again.</p>}
      {a.missing.length > 0 && a.bank && (
        <button
          type="button"
          className={armed ? `${bank.restart} ${styles.dangerArmed}` : bank.restart}
          onClick={() => {
            if (!armed) return setArmed(true);
            setArmed(false);
            onRestart(a);
          }}
        >
          {armed ? `Tap again: count from ${money(a.bank.balance)}` : "Count again from the bank's balance now"}
        </button>
      )}
    </li>
  );
}

export function FromTheBank({
  pending,
  accounts,
  completing,
  filing,
  onComplete,
  onAllocate,
  onDismiss,
  onRestart,
}: {
  pending: FromBank[];
  accounts: BankAccountLine[];
  /** The one in the form right now. */
  completing: string | null;
  /** The one being filed by a tap right now. */
  filing: string | null;
  /** Money out: complete it in the form. Money in: "Someone else", said in the form. */
  onComplete: (d: FromBank) => void;
  onAllocate: (d: FromBank, as: "leo" | "buyer") => void;
  /** Money out: not an expense. Money in: his own transfer. */
  onDismiss: (d: FromBank) => void;
  onRestart: (a: BankAccountLine) => void;
}) {
  const [armed, setArmed] = useState<string | null>(null);
  if (!pending.length && !accounts.length) return null;
  return (
    <section className={bank.box} aria-label="From the bank">
      <h2 className={styles.groupTitle}>
        From the bank <span>{pending.length ? `${pending.length} waiting` : "all done"}</span>
      </h2>
      {accounts.length > 0 && (
        <ul className={bank.accounts}>
          {accounts.map((a) => (
            <AccountLine key={a.account} a={a} onRestart={onRestart} />
          ))}
        </ul>
      )}
      {pending.map((d) => {
        const credit = d.direction === "credit";
        const place = d.where ? shopOf(d.where).place : "";
        const aside = (
          <button
            key="aside"
            type="button"
            disabled={!!filing}
            className={armed === d.id ? `${bank.aside} ${styles.dangerArmed}` : credit && d.suggest?.kind === "own" ? bank.complete : bank.aside}
            onClick={() => {
              if (armed !== d.id) return setArmed(d.id);
              setArmed(null);
              onDismiss(d);
            }}
          >
            {armed === d.id ? (credit ? "Tap again: my own transfer" : "Tap again: not an expense") : credit ? "My own transfer" : "Not an expense"}
          </button>
        );
        let buttons: ReactNode[];
        if (!credit) {
          buttons = [
            <button key="complete" type="button" className={bank.complete} onClick={() => onComplete(d)}>
              Complete
            </button>,
            aside,
          ];
        } else {
          const s = d.suggest;
          const leo = (
            <button key="leo" type="button" disabled={!!filing} className={s?.kind === "leo" ? bank.complete : bank.aside} onClick={() => onAllocate(d, "leo")}>
              From Leo
            </button>
          );
          const someone = (
            <button key="someone" type="button" disabled={!!filing} className={bank.aside} onClick={() => onComplete(d)}>
              Someone else…
            </button>
          );
          buttons =
            s?.kind === "buyer"
              ? [
                  <button key="buyer" type="button" disabled={!!filing} className={bank.complete} onClick={() => onAllocate(d, "buyer")}>
                    {s.name}&rsquo;s payment
                  </button>,
                  leo,
                  someone,
                  aside,
                ]
              : s?.kind === "own"
                ? [aside, leo, someone]
                : [leo, someone, aside];
        }
        return (
          <article key={d.id} id={d.id} className={`${bank.card} ${credit ? bank.cardIn : ""} ${completing === d.id ? bank.cardOn : ""}`}>
            <div className={bank.top}>
              <span className={bank.amount}>
                <span className={credit ? bank.tagIn : bank.tagOut}>{credit ? "In" : "Out"}</span> {money(d.amount)}
              </span>
              <span className={bank.when}>
                {niceDate(d.date)}
                {d.time ? ` ${d.time}` : ""}
              </span>
            </div>
            <p className={bank.what}>
              {credit ? creditWords(d) : debitWords(d).replace(/^./, (c) => c.toUpperCase())}
              {place ? ` · ${place}` : ""}
            </p>
            {!d.siteAccount && <p className={bank.other}>Account ending {end(d.account)}, not the one Leo pays into.</p>}
            {d.fees.map((f, i) => (
              <p key={i} className={bank.fee}>
                + the bank&rsquo;s fee {money(f.amount)}, filed by itself{f.ref ? ` (${f.ref})` : ""}
              </p>
            ))}
            {completing === d.id ? (
              <p className={bank.now}>{credit ? "In the form below: say who it's from, and save." : "In the form below: say what it was for and add the receipt."}</p>
            ) : filing === d.id ? (
              <p className={bank.now}>Filing it…</p>
            ) : (
              <div className={credit ? bank.choices : bank.buttons}>{buttons}</div>
            )}
          </article>
        );
      })}
    </section>
  );
}
