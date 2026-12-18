"use client";

import { Fragment, useMemo, useState } from "react";

import {
  buildingFrom,
  HOME_TYPES,
  lessPct,
  perM2,
  TYPE_NAMES,
  TYPE_WORDS,
  type HomeType,
  type MarketBuilding,
  type MarketData,
  type VatWords,
} from "@/lib/market/shared";
import m from "./MarketCompare.module.css";

// Market (lib/market/shared.ts says what and why): pick a type of home and see every building's starting price for it,
// cheapest first, ours among them; or every building at once. Tap a building for its plan, its notes and where its price
// was read.

type View = HomeType | "all";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const sqm = (n: number) => `${n.toLocaleString("en-GB", { maximumFractionDigits: 1 })} m²`;
const day = (iso: string) => {
  const [y, mo, d] = iso.split("-").map(Number);
  if (!y || !mo || !d) return iso;
  return new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const VAT_SHORT: Record<VatWords, string> = { included: "VAT included", excluded: "Before VAT", "not stated": "VAT not stated" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "A", "A and B", "A, B and C". */
const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** One line of a ranking: ours or another building's starting price for the type on screen. */
type Row =
  | { kind: "ours"; price: number; size: number; unitNumber: string; forSale: number }
  | { kind: "other"; price: number; size: number | null; note: string | null; b: MarketBuilding };

export function MarketCompare({ data }: { data: MarketData }) {
  // Open on the type with most buildings to compare, ours among them (studios, as it stands).
  const firstType = useMemo<HomeType>(() => {
    const count = (t: HomeType) => data.buildings.filter((b) => b.types.some((p) => p.type === t)).length;
    const ours = data.ours.types.map((t) => t.type);
    return [...HOME_TYPES].sort((a, b) => Number(ours.includes(b)) - Number(ours.includes(a)) || count(b) - count(a))[0] ?? "studio";
  }, [data]);
  const [view, setView] = useState<View>(firstType);
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));

  return (
    <div className={m.root}>
      <p className={m.lead}>
        {data.checkedOn ? (
          <>
            Other buildings&rsquo; prices as their developers advertised them, checked <b>{day(data.checkedOn)}</b>.{" "}
          </>
        ) : (
          "No other buildings saved yet. "
        )}
        Ours are today&rsquo;s price list{data.ours.vatOn ? `, VAT included` : ""}.
      </p>
      <div className={m.chips} role="tablist" aria-label="Type of home">
        {HOME_TYPES.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={view === t} className={view === t ? m.chipOn : m.chip} onClick={() => setView(t)}>
            {TYPE_NAMES[t]}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={view === "all"} className={view === "all" ? m.chipOn : m.chip} onClick={() => setView("all")}>
          All buildings
        </button>
      </div>
      {view === "all" ? <AllBuildings data={data} open={open} onToggle={toggle} /> : <Ranking data={data} type={view} open={open} onToggle={toggle} />}
      <Notes data={data} />
    </div>
  );
}

/* ---------- one type of home, cheapest first ---------- */

function Ranking({ data, type, open, onToggle }: { data: MarketData; type: HomeType; open: string | null; onToggle: (id: string) => void }) {
  const ours = data.ours.types.find((t) => t.type === type) ?? null;
  const others: Row[] = data.buildings.flatMap((b) =>
    b.types.filter((p) => p.type === type).map((p): Row => ({ kind: "other", price: p.fromUSD, size: p.sizeM2, note: p.note, b })),
  );
  const rows: Row[] = [...others, ...(ours ? [{ kind: "ours", price: ours.fromUSD, size: ours.sizeM2, unitNumber: ours.unitNumber, forSale: ours.forSale } as Row] : [])].sort(
    (a, b) => a.price - b.price || (a.kind === "ours" ? -1 : 1),
  );
  const top = Math.max(1, ...rows.map((r) => r.price));
  // Buildings that give one price for the whole building: usually their smallest home, so shown under the studios.
  const wholeBuilding = type === "studio" ? data.buildings.filter((b) => !b.types.length && b.fromUSD !== null).sort((a, b) => (a.fromUSD ?? 0) - (b.fromUSD ?? 0)) : [];
  const word = TYPE_WORDS[type];

  return (
    <>
      <Summary ours={ours} offer={data.ours.offer} others={others} word={word} />
      {rows.length === 0 ? (
        <p className={m.empty}>No building has a {word} price saved.</p>
      ) : (
        <ol className={m.rows}>
          {rows.map((row, i) =>
            row.kind === "ours" ? (
              <li key="ours" className={`${m.row} ${m.ours}`}>
                <div className={m.rowMain}>
                  <span className={m.rank}>{i + 1}</span>
                  <span className={m.who}>
                    <b>The Lexington</b>
                    <small>
                      East Legon · ours · {row.forSale} for sale
                    </small>
                  </span>
                  <span className={m.price}>
                    <b>{usd(row.price)}</b>
                    <small>
                      {sqm(row.size)} · {usd(perM2(row.price, row.size) ?? 0)} a m²
                    </small>
                  </span>
                </div>
                <Bar value={row.price} top={top} ours />
                <div className={m.tags}>
                  <span className={m.tagOk}>{data.ours.vatOn ? `VAT included (${data.ours.vatRate}%)` : "No VAT added"}</span>
                  <span className={m.tag}>Home {row.unitNumber}</span>
                </div>
              </li>
            ) : (
              <BuildingRow key={row.b.id} row={row} rank={i + 1} top={top} checkedOn={data.checkedOn} open={open === row.b.id} onToggle={() => onToggle(row.b.id)} />
            ),
          )}
        </ol>
      )}
      {wholeBuilding.length > 0 && (
        <section className={m.group}>
          <h3 className={m.groupTitle}>One price for the whole building</h3>
          <p className={m.small}>These give a single starting price, usually for their smallest home.</p>
          <ul className={m.rows}>
            {wholeBuilding.map((b) => (
              <BuildingRow
                key={b.id}
                row={{ kind: "other", price: b.fromUSD ?? 0, size: null, note: null, b }}
                rank={null}
                top={top}
                checkedOn={data.checkedOn}
                open={open === b.id}
                onToggle={() => onToggle(b.id)}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Summary({
  ours,
  offer,
  others,
  word,
}: {
  ours: MarketData["ours"]["types"][number] | null;
  offer: MarketData["ours"]["offer"];
  others: Row[];
  word: string;
}) {
  if (!ours) return <p className={m.summary}>We have no {word} for sale right now{others.length ? `; ${plural(others.length, "other building")} advertise one.` : "."}</p>;
  const each = perM2(ours.fromUSD, ours.sizeM2);
  const dearer = others.filter((r) => r.price > ours.fromUSD).length;
  const cheapest = others.reduce<Row | null>((low, r) => (!low || r.price < low.price ? r : low), null);
  return (
    <div className={m.summary}>
      <p className={m.summaryBig}>
        Our cheapest {word}: <b>{usd(ours.fromUSD)}</b>
        <small>
          {" "}
          · {sqm(ours.sizeM2)}
          {each ? ` · ${usd(each)} a m²` : ""}
        </small>
      </p>
      {offer && (
        <p className={m.summaryLine}>
          With today&rsquo;s offer:{" "}
          {[
            offer.fullPct ? `${usd(lessPct(ours.fromUSD, offer.fullPct))} paying in full` : null,
            offer.planPct ? `${usd(lessPct(ours.fromUSD, offer.planPct))} on a payment plan` : null,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
      )}
      {others.length > 0 && (
        <p className={m.summaryLine}>
          {dearer === others.length ? (
            others.length === 1 ? (
              <>Cheaper than the one other building with a {word} price.</>
            ) : (
              <>
                Cheaper than all {others.length} other buildings with a {word} price.
              </>
            )
          ) : (
            <>
              Cheaper than {dearer} of the {plural(others.length, "other building")} with a {word} price.
              {cheapest && cheapest.kind === "other" && cheapest.price < ours.fromUSD && (
                <>
                  {" "}
                  Lowest elsewhere: {cheapest.b.name} ({cheapest.b.area}) at {usd(cheapest.price)}.
                </>
              )}
            </>
          )}
        </p>
      )}
    </div>
  );
}

function Bar({ value, top, ours = false }: { value: number; top: number; ours?: boolean }) {
  return (
    <span className={m.bar} aria-hidden="true">
      <span className={ours ? m.barOurs : m.barFill} style={{ width: `${Math.max(2, Math.round((value / top) * 100))}%` }} />
    </span>
  );
}

function BuildingRow({
  row,
  rank,
  top,
  checkedOn,
  open,
  onToggle,
}: {
  row: Extract<Row, { kind: "other" }>;
  rank: number | null;
  top: number;
  checkedOn: string | null;
  open: boolean;
  onToggle: () => void;
}) {
  const { b } = row;
  const each = perM2(row.price, row.size);
  const older = b.priceDate && checkedOn && b.priceDate < checkedOn;
  return (
    <li className={m.row}>
      <button type="button" className={m.rowButton} aria-expanded={open} onClick={onToggle}>
        <span className={m.rowMain}>
          {rank !== null && <span className={m.rank}>{rank}</span>}
          <span className={m.who}>
            <b>{b.name}</b>
            <small>
              {b.area}
              {b.developer ? ` · ${b.developer}` : ""}
            </small>
          </span>
          <span className={m.price}>
            <b>{usd(row.price)}</b>
            <small>{row.size ? `${sqm(row.size)}${each ? ` · ${usd(each)} a m²` : ""}` : "size not given"}</small>
          </span>
        </span>
        <Bar value={row.price} top={top} />
        <span className={m.tags}>
          <span className={b.vat === "included" ? m.tagOk : b.vat === "excluded" ? m.tagWarn : m.tag}>{VAT_SHORT[b.vat]}</span>
          {older && <span className={m.tagWarn}>Price from {day(b.priceDate)}</span>}
          {b.status && <span className={m.tag}>{b.status}</span>}
        </span>
      </button>
      {open && <Details b={b} note={row.note} />}
    </li>
  );
}

function Details({ b, note }: { b: MarketBuilding; note: string | null }) {
  const from = buildingFrom(b);
  const facts = [
    b.completion ? `Due ${b.completion}` : null,
    b.homes ? plural(b.homes, "home") : null,
    b.floors ? plural(b.floors, "floor") : null,
  ].filter(Boolean);
  return (
    <div className={m.details}>
      {facts.length > 0 && <p>{facts.join(" · ")}</p>}
      {b.types.length > 0 && (
        <p>
          {b.types.map((t, i) => (
            <span key={t.type}>
              {i > 0 ? " · " : ""}
              {TYPE_NAMES[t.type]} from <b>{usd(t.fromUSD)}</b>
              {t.sizeM2 ? ` (${sqm(t.sizeM2)})` : ""}
            </span>
          ))}
        </p>
      )}
      {note && <p>{note}</p>}
      {b.plan && (
        <p>
          <span className={m.label}>Payment plan</span> {b.plan}
        </p>
      )}
      {b.notes && <p>{b.notes}</p>}
      {b.octFromUSD !== null && from !== null && (
        <p>
          <span className={m.label}>October list</span> from {usd(b.octFromUSD)}
          {b.octFromUSD === from ? " (the same now)" : from > b.octFromUSD ? `: now ${usd(from)}, up ${usd(from - b.octFromUSD)}` : `: now ${usd(from)}, down ${usd(b.octFromUSD - from)}`}
        </p>
      )}
      <p className={m.small}>
        From {b.sourceName || "the developer"}
        {b.priceDate ? `, ${day(b.priceDate)}` : ""}.{" "}
        {b.source && (
          <a href={b.source} target="_blank" rel="noopener noreferrer">
            Open their page
          </a>
        )}
      </p>
    </div>
  );
}

/* ---------- every building at once ---------- */

function AllBuildings({ data, open, onToggle }: { data: MarketData; open: string | null; onToggle: (id: string) => void }) {
  const list = [...data.buildings].sort((a, b) => (buildingFrom(a) ?? Infinity) - (buildingFrom(b) ?? Infinity) || a.name.localeCompare(b.name));
  const oursOf = (t: HomeType) => data.ours.types.find((o) => o.type === t)?.fromUSD ?? null;
  const cell = (n: number | null) => (n === null ? <span className={m.none}>–</span> : usd(n));
  return (
    <>
      <div className={m.tableWrap}>
        <table className={m.table}>
          <thead>
            <tr>
              <th scope="col">Building</th>
              <th scope="col">From</th>
              {HOME_TYPES.map((t) => (
                <th key={t} scope="col">
                  {TYPE_NAMES[t]}
                </th>
              ))}
              <th scope="col">VAT</th>
            </tr>
          </thead>
          <tbody>
            <tr className={m.oursRow}>
              <th scope="row">
                <b>The Lexington</b>
                <small>East Legon · ours</small>
              </th>
              <td>{cell(data.ours.fromUSD)}</td>
              {HOME_TYPES.map((t) => (
                <td key={t}>{cell(oursOf(t))}</td>
              ))}
              <td>{data.ours.vatOn ? "Included" : "None"}</td>
            </tr>
            {list.map((b) => {
              const priceOf = (t: HomeType) => b.types.find((p) => p.type === t)?.fromUSD ?? null;
              const isOpen = open === b.id;
              return (
                <Fragment key={b.id}>
                  <tr className={isOpen ? m.openRow : undefined}>
                    <th scope="row">
                      <button type="button" className={m.linkButton} aria-expanded={isOpen} onClick={() => onToggle(b.id)}>
                        <b>{b.name}</b>
                      </button>
                      <small>
                        {b.area}
                        {b.developer ? ` · ${b.developer}` : ""}
                      </small>
                    </th>
                    <td>{cell(buildingFrom(b))}</td>
                    {HOME_TYPES.map((t) => (
                      <td key={t}>{cell(priceOf(t))}</td>
                    ))}
                    <td>{b.vat === "included" ? "Included" : b.vat === "excluded" ? "Before VAT" : "Not stated"}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td className={m.detailsCell} colSpan={HOME_TYPES.length + 3}>
                        <div className={m.detailsSticky}>
                          <Details b={b} note={null} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={m.small}>Tap a building&rsquo;s name for its plan, notes and where the price was read. &ldquo;From&rdquo; is its cheapest home.</p>
      {data.unpriced.length > 0 && (
        <section className={m.group}>
          <h3 className={m.groupTitle}>Selling, no price published ({data.unpriced.length})</h3>
          <ul className={m.plain}>
            {data.unpriced.map((u) => (
              <li key={u.name}>
                <b>{u.name}</b>
                <span className={m.small}>
                  {[u.area, u.developer].filter(Boolean).join(" · ")}
                  {u.note ? `. ${u.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.leftOut.length > 0 && (
        <section className={m.group}>
          <h3 className={m.groupTitle}>Left out</h3>
          <ul className={m.plain}>
            {data.leftOut.map((l) => (
              <li key={l.name}>
                <b>{l.name}</b>
                <span className={m.small}>{l.why}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/* ---------- what to keep in mind ---------- */

function Notes({ data }: { data: MarketData }) {
  // By developer when all of theirs say the same, else by building (one developer can quote both ways).
  const named = (vat: VatWords) => {
    const names: string[] = [];
    const developer = (b: MarketBuilding) => b.developer.replace(/\s*\(.*\)$/, "") || b.name;
    for (const b of data.buildings.filter((x) => x.vat === vat)) {
      const theirs = data.buildings.filter((x) => developer(x) === developer(b));
      const name = theirs.every((x) => x.vat === vat) ? developer(b) : b.name;
      if (!names.includes(name)) names.push(name);
    }
    return names;
  };
  const incl = named("included");
  const excl = named("excluded");
  const offer = data.ours.offer;
  return (
    <section className={m.notes} aria-label="What to keep in mind">
      <h3 className={m.groupTitle}>Keep in mind</h3>
      <ul>
        <li>
          <b>VAT.</b> {data.ours.vatOn ? `Ours include VAT at ${data.ours.vatRate}%.` : "Ours have no VAT added."}
          {incl.length > 0 && ` ${listed(incl)} say${incl.length === 1 ? "s" : ""} theirs include VAT.`}
          {excl.length > 0 && ` ${listed(excl)} ${excl.length === 1 ? "quotes" : "quote"} before VAT.`} The others don&rsquo;t say.
        </li>
        <li>
          <b>Sizes.</b> Ours are each home&rsquo;s total area, balcony included. Developers measure in different ways (some quote &ldquo;gross&rdquo; sizes, walls included), so a
          price per m² is a rough guide.
        </li>
        {offer && (
          <li>
            <b>Our offer.</b>{" "}
            {[offer.fullPct ? `${offer.fullPct}% off paying in full` : null, offer.planPct ? `${offer.planPct}% off on a payment plan` : null].filter(Boolean).join(", ")}
            {offer.until ? ` (to ${offer.until})` : ""}. The lists compare list prices, before any offer, ours or theirs.
          </li>
        )}
        <li>
          <b>Their prices are starting prices.</b> The cheapest home of a type can sell first, and some developers&rsquo; pages are months old: each building shows when its price
          was read.
        </li>
      </ul>
    </section>
  );
}
