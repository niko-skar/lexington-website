"use client";

import { useMemo, useState } from "react";

import { findWorkers, tradeName, workerName, type StoreWorker } from "@/lib/store/shared";
import site from "./Site.module.css";
import styles from "./Todo.module.css";

/**
 * Who takes things out of the store (or brings them back), picked from the roll call's workers and never typed
 * (Niko, 18 Dec 2026: "Names need to match store room and employees"). Found by a few letters of the name or the
 * nickname (spelled a little off, the closest names are offered), with the people picked lately as buttons.
 */
export function WorkerPick({
  id,
  label,
  workers,
  failed,
  onRetry,
  value,
  onChange,
  recent,
  optional = false,
}: {
  id: string;
  label: string;
  /** The workers list; null while it's on its way. */
  workers: StoreWorker[] | null;
  /** It didn't come (no signal). */
  failed: boolean;
  onRetry: () => void;
  /** The worker picked (their id). */
  value: string | null;
  onChange: (workerId: string | null) => void;
  /** Workers picked lately (ids, newest first), offered as buttons. */
  recent: string[];
  optional?: boolean;
}) {
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const byId = useMemo(() => new Map((workers ?? []).map((w) => [w.id, w])), [workers]);
  const picked = value ? (byId.get(value) ?? null) : null;
  const lately = useMemo(
    () =>
      recent
        .map((r) => byId.get(r))
        .filter((w): w is StoreWorker => !!w)
        .slice(0, 6),
    [recent, byId]
  );
  const { found, near } = useMemo(() => findWorkers(workers ?? [], find), [workers, find]);

  const pick = (w: StoreWorker) => {
    onChange(w.id);
    setFind("");
    setAll(false);
  };
  const row = (w: StoreWorker) => (
    <button key={w.id} type="button" className={site.whoRow} onClick={() => pick(w)}>
      <span className={site.pickName}>
        {workerName(w)}
        {tradeName(w.trade) && <small>{tradeName(w.trade)}</small>}
      </span>
    </button>
  );

  return (
    <>
      <label className={styles.label} htmlFor={picked ? undefined : id}>
        {label}
        {optional ? " (optional)" : ""}
      </label>
      {picked ? (
        <div className={site.whoPicked}>
          <span className={site.pickName}>
            {workerName(picked)}
            {tradeName(picked.trade) && <small>{tradeName(picked.trade)}</small>}
          </span>
          <button type="button" className={site.pickAdd} onClick={() => onChange(null)} aria-label={`Change who (now ${workerName(picked)})`}>
            Change
          </button>
        </div>
      ) : !workers ? (
        failed ? (
          <p className={styles.sheetError}>
            The workers list didn&rsquo;t come (no signal?).{" "}
            <button type="button" className={styles.linkButton} onClick={onRetry}>
              Try again
            </button>
          </p>
        ) : (
          <p className={styles.sheetNote}>Getting the workers list…</p>
        )
      ) : workers.length === 0 ? (
        <p className={site.gapOdd}>Nobody is on the workers list yet. The office adds workers in the roll call.</p>
      ) : (
        <>
          <input
            id={id}
            className={styles.input}
            type="search"
            value={find}
            onChange={(e) => setFind(e.target.value)}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="search"
            placeholder="Type a name or nickname"
          />
          {find.trim() ? (
            found.length > 0 ? (
              <>
                {near && <p className={styles.sheetNote}>Nobody spelled like that. Is it one of these?</p>}
                <div className={site.pickList}>{found.slice(0, 8).map(row)}</div>
              </>
            ) : (
              <p className={site.gapOdd}>Nobody called that on the workers list. Check the spelling, or ask the office to add them in the roll call first.</p>
            )
          ) : (
            <>
              {lately.length > 0 && (
                <div className={styles.chips}>
                  {lately.map((w) => (
                    <button key={w.id} type="button" className={styles.chip} onClick={() => pick(w)}>
                      {workerName(w)}
                    </button>
                  ))}
                </div>
              )}
              <button type="button" className={site.whoAll} aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? "Hide the workers list" : `Pick from the workers list (${workers.length})`}
              </button>
              {all && <div className={site.pickList}>{workers.map(row)}</div>}
            </>
          )}
        </>
      )}
    </>
  );
}
