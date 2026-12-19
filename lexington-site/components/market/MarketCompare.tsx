"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";

import {
  againstOurs,
  averagePerM2,
  buildingFrom,
  HOME_TYPES,
  lessPct,
  perM2,
  perM2ByType,
  TYPE_NAMES,
  TYPE_PLURALS,
  TYPE_WORDS,
  type HomeType,
  type MarketBuilding,
  type MarketData,
  type SizeBasis,
  type TypePrice,
  type VatWords,
} from "@/lib/market/shared";
import m from "./MarketCompare.module.css";

// Market (lib/market/shared.ts says what and why). Opens on the price per m²: every building against ours like for like
// (over the types we both have), cheapest first. Or pick a type of home and see every building's starting price for it,
// cheapest per m² first, ours among them; or every building at once. Tap a building for its homes, sizes, plan, notes
// and where its figures were read.

type View = "m2" | HomeType | "all";
type PerType = Partial<Record<HomeType, number>>;

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const sqm = (n: number) => `${n.toLocaleString("en-GB", { maximumFractionDigits: 1 })} m²`;
const day = (iso: string) => {
  const [y, mo, d] = iso.split("-").map(Number);
  if (!y || !mo || !d) return iso;
  return new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const VAT_SHORT: Record<VatWords, string> = { included: "VAT included", excluded: "Before VAT", "not stated": "VAT not stated" };
const SIZE_SHORT: Record<SizeBasis, string> = { inside: "Sizes inside the walls", gross: "Gross sizes (walls in)", "not stated": "Size basis not stated" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "A", "A and B", "A, B and C". */
const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
const ordinal = (n: number) => {
  const v = n % 100;
  return `${n}${(v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10]) ?? "th"}`;
};
const pctWords = (pct: number) => (pct === 0 ? "the same as ours" : pct > 0 ? `${pct}% more than ours` : `${-pct}% less than ours`);

export function MarketCompare({ data }: { data: MarketData }) {
  const [view, setView] = useState<View>("m2");
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  const oursByType = useMemo<PerType>(() => perM2ByType(data.ours.types), [data]);

  return (
    <div className={m.root}>
      <p className={m.lead}>
        {data.checkedOn ? (
          <>
            Other buildings&rsquo; prices and sizes as their developers published them, checked <b>{day(data.checkedOn)}</b>.{" "}
          </>
        ) : (
          "No other buildings saved yet. "
        )}
        Ours are today&rsquo;s price list{data.ours.vatOn ? `, VAT included` : ""}.
      </p>
      <div className={m.chips} role="tablist" aria-label="What to compare">
        <Chip on={view === "m2"} onClick={() => setView("m2")}>
          Price per m²
        </Chip>
        {HOME_TYPES.map((t) => (
          <Chip key={t} on={view === t} onClick={() => setView(t)}>
            {TYPE_NAMES[t]}
          </Chip>
        ))}
        <Chip on={view === "all"} onClick={() => setView("all")}>
          All buildings
        </Chip>
      </div>
      {view === "m2" ? (
        <PerM2 data={data} oursByType={oursByType} open={open} onToggle={toggle} />
      ) : view === "all" ? (
        <AllBuildings data={data} oursByType={oursByType} open={open} onToggle={toggle} />
      ) : (
        <Ranking data={data} type={view} oursByType={oursByType} open={open} onToggle={toggle} />
      )}
      <Notes data={data} oursByType={oursByType} />
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={on} className={on ? m.chipOn : m.chip} onClick={onClick}>
      {children}
    </button>
  );
}

/* ---------- the price per m²: every building against ours ---------- */

interface Compared {
  b: MarketBuilding;
  byType: PerType;
  avg: number;
  vs: ReturnType<typeof againstOurs>;
}

function compared(data: MarketData, oursByType: PerType): Compared[] {
  return data.buildings
    .map((b) => {
      const byType = perM2ByType(b.types);
      const avg = averagePerM2(byType);
      return avg === null ? null : { b, byType, avg, vs: againstOurs(byType, oursByType) };
    })
    .filter((r): r is Compared => r !== null)
    .sort((a, z) => (a.vs?.pct ?? Infinity) - (z.vs?.pct ?? Infinity) || a.avg - z.avg);
}

function PerM2({ data, oursByType, open, onToggle }: { data: MarketData; oursByType: PerType; open: string | null; onToggle: (id: string) => void }) {
  const rows = compared(data, oursByType);
  const oursAvg = averagePerM2(oursByType);
  const unsized = data.buildings.filter((b) => !rows.some((r) => r.b.id === b.id)).sort((a, z) => (buildingFrom(a) ?? Infinity) - (buildingFrom(z) ?? Infinity));
  const ourPlace = rows.filter((r) => r.vs && r.vs.pct < 0).length;
  // The bars fill their half at 60% either way (beyond is drawn full), so small differences still show.
  const most = Math.min(60, Math.max(20, ...rows.map((r) => Math.abs(r.vs?.pct ?? 0))));
  const ours = data.ours;

  return (
    <>
      {oursAvg === null ? (
        <p className={m.summary}>None of our homes for sale has a size on the price list, so there&rsquo;s no price per m² to compare.</p>
      ) : (
        <PerM2Summary data={data} rows={rows} oursByType={oursByType} oursAvg={oursAvg} />
      )}
      {rows.length > 0 && oursAvg !== null && (
        <>
          <p className={m.axis} aria-hidden="true">
            <span>&larr; cheaper per m² than ours</span>
            <span>dearer &rarr;</span>
          </p>
          <ol className={m.rows}>
            {rows.map((r, i) => (
              <Fragment key={r.b.id}>
                {i === ourPlace && <OursPerM2 rank={i + 1} avg={oursAvg} types={Object.keys(oursByType).length} forSale={ours.forSale} vatOn={ours.vatOn} vatRate={ours.vatRate} most={most} />}
                <li className={m.row}>
                  <button type="button" className={m.rowButton} aria-expanded={open === r.b.id} onClick={() => onToggle(r.b.id)}>
                    <span className={m.rowMain}>
                      <span className={m.rank}>{i + 1 + (i >= ourPlace ? 1 : 0)}</span>
                      <span className={m.who}>
                        <b>{r.b.name}</b>
                        <small>
                          {r.b.area}
                          {r.b.developer ? ` · ${r.b.developer}` : ""}
                        </small>
                      </span>
                      <span className={m.price}>
                        <span className={m.figure}>
                          <b>{usd(r.avg)}</b> a m²
                        </span>
                        <small>{r.vs ? pctWords(r.vs.pct) : "no type in common with ours"}</small>
                      </span>
                    </span>
                    <Diverge pct={r.vs?.pct ?? null} most={most} />
                    <span className={m.tags}>
                      {r.vs && <span className={m.tag}>{comparedOn(r.vs.types)}</span>}
                      <SizeTags b={r.b} />
                      <span className={r.b.vat === "included" ? m.tagOk : r.b.vat === "excluded" ? m.tagWarn : m.tag}>{VAT_SHORT[r.b.vat]}</span>
                      <OlderTag b={r.b} checkedOn={data.checkedOn} />
                    </span>
                  </button>
                  {open === r.b.id && <Details b={r.b} oursByType={oursByType} />}
                </li>
              </Fragment>
            ))}
            {ourPlace === rows.length && <OursPerM2 rank={rows.length + 1} avg={oursAvg} types={Object.keys(oursByType).length} forSale={ours.forSale} vatOn={ours.vatOn} vatRate={ours.vatRate} most={most} />}
          </ol>
        </>
      )}
      {unsized.length > 0 && (
        <section className={m.group}>
          <h3 className={m.groupTitle}>No sizes published ({unsized.length})</h3>
          <ul className={m.plain}>
            {unsized.map((b) => {
              const from = buildingFrom(b);
              return (
                <li key={b.id}>
                  <b>{b.name}</b>
                  <span className={m.small}>
                    {[b.area, b.developer].filter(Boolean).join(" · ")}
                    {from !== null ? ` · from ${usd(from)}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

/** "studio and 1-bed compared", "all 5 types compared". */
function comparedOn(types: HomeType[]) {
  return types.length === HOME_TYPES.length ? `All ${types.length} types compared` : `${listed(types.map((t) => TYPE_WORDS[t]))} compared`;
}

function PerM2Summary({ data, rows, oursByType, oursAvg }: { data: MarketData; rows: Compared[]; oursByType: PerType; oursAvg: number }) {
  const { offer, allHomesPerM2, forSale } = data.ours;
  const against = rows.filter((r) => r.vs);
  const dearer = against.filter((r) => (r.vs?.pct ?? 0) > 0).length;
  const cheaper = against.filter((r) => (r.vs?.pct ?? 0) < 0).map((r) => r.b.name);
  // Where ours stand for each type we sell: 1st = the cheapest per m² of the buildings with that type and a size.
  const places = HOME_TYPES.flatMap((t) => {
    const us = oursByType[t];
    if (us === undefined) return [];
    const others = rows.map((r) => r.byType[t]).filter((v): v is number => v !== undefined);
    return [{ t, place: 1 + others.filter((v) => v < us).length, of: others.length + 1 }];
  });
  return (
    <div className={m.summary}>
      <p className={m.summaryBig}>
        Our average: <b>{usd(oursAvg)}</b> a m²
        <small> · the cheapest home of each type we sell</small>
      </p>
      {allHomesPerM2 !== null && (
        <p className={m.summaryLine}>
          All {forSale} homes we have for sale: {usd(allHomesPerM2)} a m² on average.
        </p>
      )}
      {offer && (offer.fullPct || offer.planPct) && (
        <p className={m.summaryLine}>
          With today&rsquo;s offer:{" "}
          {[
            offer.fullPct ? `${usd(lessPct(oursAvg, offer.fullPct))} a m² paying in full` : null,
            offer.planPct ? `${usd(lessPct(oursAvg, offer.planPct))} on a payment plan` : null,
          ]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
      )}
      {against.length > 0 && (
        <p className={m.summaryLine}>
          Like for like, <b>cheaper per m² than {dearer === against.length ? `all ${against.length}` : `${dearer} of the ${against.length}`}</b> other buildings with sizes.
          {cheaper.length > 0 && ` Cheaper than ours: ${listed(cheaper)}.`}
        </p>
      )}
      {places.length > 0 && (
        <ul className={m.places} aria-label="Where ours stand per m², by type">
          {places.map(({ t, place, of }) => (
            <li key={t} className={place === 1 ? m.placeTop : undefined}>
              {TYPE_PLURALS[t]}: <b>{place === 1 ? "cheapest" : `${ordinal(place)} cheapest`}</b> of {of}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OursPerM2({ rank, avg, types, forSale, vatOn, vatRate, most }: { rank: number; avg: number; types: number; forSale: number; vatOn: boolean; vatRate: number; most: number }) {
  return (
    <li className={`${m.row} ${m.ours}`}>
      <div className={m.rowMain}>
        <span className={m.rank}>{rank}</span>
        <span className={m.who}>
          <b>The Lexington</b>
          <small>East Legon · ours · {forSale} for sale</small>
        </span>
        <span className={m.price}>
          <span className={m.figure}>
            <b>{usd(avg)}</b> a m²
          </span>
          <small>average of our {plural(types, "type")}</small>
        </span>
      </div>
      <Diverge pct={0} most={most} />
      <div className={m.tags}>
        <span className={m.tagOk}>Sizes inside the walls</span>
        <span className={m.tagOk}>{vatOn ? `VAT included (${vatRate}%)` : "No VAT added"}</span>
      </div>
    </li>
  );
}

/** Ours in the middle: a building cheaper per m² than ours reaches left, a dearer one right. */
function Diverge({ pct, most }: { pct: number | null; most: number }) {
  const width = pct === null || pct === 0 ? 0 : Math.min(100, Math.max(3, Math.round((Math.abs(pct) / most) * 100)));
  return (
    <span className={m.diverge} aria-hidden="true">
      <span className={m.divLeft}>{pct !== null && pct < 0 && <span className={m.divCheaper} style={{ width: `${width}%` }} />}</span>
      <span className={m.divRight}>{pct !== null && pct > 0 && <span className={m.divDearer} style={{ width: `${width}%` }} />}</span>
    </span>
  );
}

function SizeTags({ b }: { b: MarketBuilding }) {
  return (
    <>
      <span className={b.sizeBasis === "inside" ? m.tagOk : b.sizeBasis === "gross" ? m.tagWarn : m.tag}>{SIZE_SHORT[b.sizeBasis]}</span>
      {b.sizesByAgent && <span className={m.tagWarn}>Sizes from an agent</span>}
    </>
  );
}

function OlderTag({ b, checkedOn }: { b: MarketBuilding; checkedOn: string | null }) {
  return b.priceDate && checkedOn && b.priceDate < checkedOn ? <span className={m.tagWarn}>Price from {day(b.priceDate)}</span> : null;
}

/* ---------- one type of home, cheapest per m² first ---------- */

/** One line of a type's ranking: ours or another building's starting price for the type on screen. */
type Row =
  | { kind: "ours"; price: number; size: number; each: number | null; unitNumber: string; forSale: number }
  | { kind: "other"; price: number; size: number | null; each: number | null; type: TypePrice | null; b: MarketBuilding };

function Ranking({ data, type, oursByType, open, onToggle }: { data: MarketData; type: HomeType; oursByType: PerType; open: string | null; onToggle: (id: string) => void }) {
  const ours = data.ours.types.find((t) => t.type === type) ?? null;
  const others: Extract<Row, { kind: "other" }>[] = data.buildings.flatMap((b) =>
    b.types.filter((p) => p.type === type).map((p) => ({ kind: "other" as const, price: p.fromUSD, size: p.sizeM2, each: perM2(p.fromUSD, p.sizeM2), type: p, b })),
  );
  const sized: Row[] = [
    ...others.filter((r) => r.each !== null),
    ...(ours ? [{ kind: "ours" as const, price: ours.fromUSD, size: ours.sizeM2, each: perM2(ours.fromUSD, ours.sizeM2), unitNumber: ours.unitNumber, forSale: ours.forSale }] : []),
  ].sort((a, z) => (a.each ?? Infinity) - (z.each ?? Infinity) || (a.kind === "ours" ? -1 : 1));
  const unsized = others.filter((r) => r.each === null).sort((a, z) => a.price - z.price);
  // A building's headline price that no type explains (no types, or cheaper than all of them): usually its smallest home,
  // so shown with the studios.
  const headline =
    type === "studio"
      ? data.buildings
          .filter((b) => b.fromUSD !== null && !b.types.some((p) => p.type === "studio") && b.types.every((p) => p.fromUSD > (b.fromUSD ?? 0)))
          .sort((a, z) => (a.fromUSD ?? 0) - (z.fromUSD ?? 0))
      : [];
  const top = Math.max(1, ...sized.map((r) => r.each ?? 0));
  const word = TYPE_WORDS[type];

  return (
    <>
      <TypeSummary ours={ours} offer={data.ours.offer} others={others} word={word} />
      {sized.length === 0 ? (
        <p className={m.empty}>No building has a {word} with a price and a size saved.</p>
      ) : (
        <ol className={m.rows}>
          {sized.map((row, i) =>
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
                    <span className={m.figure}>
                      <b>{usd(row.each ?? 0)}</b> a m²
                    </span>
                    <small>
                      {usd(row.price)} · {sqm(row.size)}
                    </small>
                  </span>
                </div>
                <Bar value={row.each ?? 0} top={top} ours />
                <div className={m.tags}>
                  <span className={m.tagOk}>{data.ours.vatOn ? `VAT included (${data.ours.vatRate}%)` : "No VAT added"}</span>
                  <span className={m.tag}>Home {row.unitNumber}</span>
                </div>
              </li>
            ) : (
              <BuildingRow key={row.b.id} row={row} rank={i + 1} top={top} checkedOn={data.checkedOn} oursByType={oursByType} open={open === row.b.id} onToggle={() => onToggle(row.b.id)} />
            ),
          )}
        </ol>
      )}
      {(unsized.length > 0 || headline.length > 0) && (
        <section className={m.group}>
          <h3 className={m.groupTitle}>No size for the price</h3>
          <p className={m.small}>
            {headline.length > 0
              ? "These give a price without the size of that home. Those with one price for the whole building are usually quoting their smallest home."
              : "These give a price without the size of that home."}
          </p>
          <ul className={m.rows}>
            {unsized.map((row) => (
              <BuildingRow key={row.b.id} row={row} rank={null} top={top} checkedOn={data.checkedOn} oursByType={oursByType} open={open === row.b.id} onToggle={() => onToggle(row.b.id)} />
            ))}
            {headline.map((b) => (
              <BuildingRow
                key={b.id}
                row={{ kind: "other", price: b.fromUSD ?? 0, size: null, each: null, type: null, b }}
                rank={null}
                top={top}
                checkedOn={data.checkedOn}
                oursByType={oursByType}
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

function TypeSummary({
  ours,
  offer,
  others,
  word,
}: {
  ours: MarketData["ours"]["types"][number] | null;
  offer: MarketData["ours"]["offer"];
  others: Extract<Row, { kind: "other" }>[];
  word: string;
}) {
  if (!ours) return <p className={m.summary}>We have no {word} for sale right now{others.length ? `; ${plural(others.length, "other building")} advertise one.` : "."}</p>;
  const each = perM2(ours.fromUSD, ours.sizeM2);
  const sized = others.filter((r) => r.each !== null);
  const dearerM2 = each === null ? 0 : sized.filter((r) => (r.each ?? 0) > each).length;
  const lowerM2 = each === null ? [] : sized.filter((r) => (r.each ?? 0) < each).sort((a, z) => (a.each ?? 0) - (z.each ?? 0));
  const dearer = others.filter((r) => r.price > ours.fromUSD).length;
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
      {offer && (offer.fullPct || offer.planPct) && (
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
      {sized.length > 0 && each !== null && (
        <p className={m.summaryLine}>
          Per m², <b>cheaper than {dearerM2 === sized.length ? (sized.length === 1 ? "the one other building" : `all ${sized.length} other buildings`) : `${dearerM2} of the ${sized.length} other buildings`}</b> with a {word} size.
          {lowerM2.length > 0 && ` Cheaper per m²: ${listed(lowerM2.map((r) => `${r.b.name} (${usd(r.each ?? 0)}${r.b.sizeBasis === "gross" ? ", gross size" : r.b.sizesByAgent ? ", agent’s size" : ""})`))}.`}
        </p>
      )}
      {others.length > 0 && (
        <p className={m.summaryLine}>
          On price alone, cheaper than {dearer === others.length ? (others.length === 1 ? "the one other building" : `all ${others.length} other buildings`) : `${dearer} of the ${plural(others.length, "other building")}`} with a {word} price.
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
  oursByType,
  open,
  onToggle,
}: {
  row: Extract<Row, { kind: "other" }>;
  rank: number | null;
  top: number;
  checkedOn: string | null;
  oursByType: PerType;
  open: boolean;
  onToggle: () => void;
}) {
  const { b } = row;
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
            {row.each !== null ? (
              <>
                <span className={m.figure}>
                  <b>{usd(row.each)}</b> a m²
                </span>
                <small>
                  {usd(row.price)} · {sqm(row.size ?? 0)}
                </small>
              </>
            ) : (
              <>
                <b>{usd(row.price)}</b>
                <small>{row.type ? "size not given" : "one price for the building"}</small>
              </>
            )}
          </span>
        </span>
        {row.each !== null && <Bar value={row.each} top={top} />}
        <span className={m.tags}>
          {row.each !== null && <SizeTags b={b} />}
          <span className={b.vat === "included" ? m.tagOk : b.vat === "excluded" ? m.tagWarn : m.tag}>{VAT_SHORT[b.vat]}</span>
          <OlderTag b={b} checkedOn={checkedOn} />
        </span>
      </button>
      {open && <Details b={b} oursByType={oursByType} />}
    </li>
  );
}

function Details({ b, oursByType }: { b: MarketBuilding; oursByType: PerType }) {
  const from = buildingFrom(b);
  const vs = againstOurs(perM2ByType(b.types), oursByType);
  // Their list, when it has more than each type's cheapest home (already in the lines above it).
  const list = b.priced.some((h) => !b.types.some((t) => t.type === h.type && t.fromUSD === h.priceUSD && t.sizeM2 === h.sizeM2)) ? b.priced : [];
  const facts = [
    b.completion ? `Due ${b.completion}` : null,
    b.homes ? plural(b.homes, "home") : null,
    b.floors ? plural(b.floors, "floor") : null,
  ].filter(Boolean);
  return (
    <div className={m.details}>
      {facts.length > 0 && <p>{facts.join(" · ")}</p>}
      {b.fromUSD !== null && b.types.length > 0 && (
        <p>
          <span className={m.label}>Their headline price</span> from <b>{usd(b.fromUSD)}</b>
        </p>
      )}
      {b.types.length > 0 && (
        <ul className={m.typeList}>
          {b.types.map((t) => {
            const each = perM2(t.fromUSD, t.sizeM2);
            const gross = perM2(t.fromUSD, t.grossM2);
            return (
              <li key={t.type}>
                {TYPE_NAMES[t.type]} from <b>{usd(t.fromUSD)}</b>
                {t.sizeM2 ? ` · ${sqm(t.sizeM2)}` : " · size not given"}
                {each !== null && (
                  <>
                    {" "}
                    · <b>{usd(each)}</b> a m²
                  </>
                )}
                {gross !== null && t.grossM2 && ` (gross ${sqm(t.grossM2)}: ${usd(gross)} a m²)`}
                {t.note ? <span className={m.typeNote}>{t.note}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
      {vs && (
        <p>
          <span className={m.label}>Against ours</span>
          on {vs.types.length === HOME_TYPES.length ? "all types" : listed(vs.types.map((t) => TYPE_WORDS[t]))}: theirs <b>{usd(vs.theirs)}</b> a m², ours <b>{usd(vs.ours)}</b> (
          {vs.pct === 0 ? "the same" : vs.pct > 0 ? `theirs ${vs.pct}% more` : `theirs ${-vs.pct}% less`}).
        </p>
      )}
      {list.length > 0 && (
        <div>
          <p className={m.label}>Their list of homes</p>
          <ul className={m.typeList}>
            {list.map((h, i) => (
              <li key={`${h.label}-${i}`}>
                {h.label}: <b>{usd(h.priceUSD)}</b> · {sqm(h.sizeM2)} · {usd(perM2(h.priceUSD, h.sizeM2) ?? 0)} a m²
              </li>
            ))}
          </ul>
        </div>
      )}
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
        Prices from {b.sourceName || "the developer"}
        {b.priceDate ? `, ${day(b.priceDate)}` : ""}.{b.sizesFrom ? ` Sizes: ${b.sizesFrom}.` : ""}{" "}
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

function AllBuildings({ data, oursByType, open, onToggle }: { data: MarketData; oursByType: PerType; open: string | null; onToggle: (id: string) => void }) {
  const rows = data.buildings
    .map((b) => {
      const byType = perM2ByType(b.types);
      return { b, byType, avg: averagePerM2(byType), vs: againstOurs(byType, oursByType) };
    })
    .sort((a, z) => (a.avg ?? Infinity) - (z.avg ?? Infinity) || (buildingFrom(a.b) ?? Infinity) - (buildingFrom(z.b) ?? Infinity) || a.b.name.localeCompare(z.b.name));
  const oursAvg = averagePerM2(oursByType);
  const none = <span className={m.none}>–</span>;
  const cell = (price: number | null, each: number | undefined) =>
    price === null ? (
      none
    ) : (
      <>
        {usd(price)}
        {each !== undefined && <small className={m.cellSub}>{usd(each)} a m²</small>}
      </>
    );
  return (
    <>
      <div className={m.tableWrap}>
        <table className={m.table}>
          <thead>
            <tr>
              <th scope="col">Building</th>
              <th scope="col">Per m²</th>
              <th scope="col">Against ours</th>
              <th scope="col">From</th>
              {HOME_TYPES.map((t) => (
                <th key={t} scope="col">
                  {TYPE_NAMES[t]}
                </th>
              ))}
              <th scope="col">VAT</th>
              <th scope="col">Sizes</th>
            </tr>
          </thead>
          <tbody>
            <tr className={m.oursRow}>
              <th scope="row">
                <b>The Lexington</b>
                <small>East Legon · ours</small>
              </th>
              <td>{oursAvg === null ? none : usd(oursAvg)}</td>
              <td>{none}</td>
              <td>{data.ours.fromUSD === null ? none : usd(data.ours.fromUSD)}</td>
              {HOME_TYPES.map((t) => {
                const o = data.ours.types.find((x) => x.type === t);
                return <td key={t}>{cell(o?.fromUSD ?? null, oursByType[t])}</td>;
              })}
              <td className={m.textCell}>{data.ours.vatOn ? "Included" : "None"}</td>
              <td>Inside the walls</td>
            </tr>
            {rows.map(({ b, byType, avg, vs }) => {
              const isOpen = open === b.id;
              const from = buildingFrom(b);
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
                    <td>{avg === null ? none : usd(avg)}</td>
                    <td className={vs && vs.pct < 0 ? m.cellWarn : undefined}>{vs ? (vs.pct === 0 ? "Same" : vs.pct > 0 ? `+${vs.pct}%` : `−${-vs.pct}%`) : none}</td>
                    <td>{from === null ? none : usd(from)}</td>
                    {HOME_TYPES.map((t) => (
                      <td key={t}>{cell(b.types.find((p) => p.type === t)?.fromUSD ?? null, byType[t])}</td>
                    ))}
                    <td className={m.textCell}>{b.vat === "included" ? "Included" : b.vat === "excluded" ? "Before VAT" : "Not stated"}</td>
                    <td>{avg === null ? "–" : b.sizeBasis === "inside" ? "Inside the walls" : b.sizeBasis === "gross" ? "Gross" : "Not stated"}{b.sizesByAgent ? " (agent)" : ""}</td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td className={m.detailsCell} colSpan={HOME_TYPES.length + 6}>
                        <div className={m.detailsSticky}>
                          <Details b={b} oursByType={oursByType} />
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
      <p className={m.small}>
        Tap a building&rsquo;s name for its homes, sizes, plan and notes. &ldquo;Per m²&rdquo; is the average of its types with a size; &ldquo;Against ours&rdquo; compares only the types we both
        have. &ldquo;From&rdquo; is its own headline price, else its cheapest home.
      </p>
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

function Notes({ data, oursByType }: { data: MarketData; oursByType: PerType }) {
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
  const oursAvg = averagePerM2(oursByType);
  const sized = data.buildings.filter((b) => b.types.some((t) => t.sizeM2));
  const gross = sized.filter((b) => b.sizeBasis === "gross").map((b) => b.name);
  const both = sized.filter((b) => b.types.some((t) => t.grossM2)).map((b) => b.name);
  const byAgent = sized.filter((b) => b.sizesByAgent).map((b) => b.name);
  return (
    <section className={m.notes} aria-label="What to keep in mind">
      <h3 className={m.groupTitle}>Keep in mind</h3>
      <ul>
        <li>
          <b>How the price per m² is worked out.</b> For each type of home, the starting price over the size of that home. A building&rsquo;s average is the average of
          its types; against ours, only the types we both have count, so a building with studios only is compared with our studios only.
        </li>
        <li>
          <b>Sizes.</b> Ours are measured inside the walls, balcony included.
          {both.length > 0 && ` ${listed(both)} give an inside (“net”) and a bigger “gross” size: the inside one is used, so it’s like for like (the gross one is in their details).`}
          {gross.length > 0 && ` ${listed(gross)} ${gross.length === 1 ? "gives" : "give"} gross sizes only (walls in), which makes ${gross.length === 1 ? "its" : "their"} price per m² look lower than it is.`}
          {byAgent.length > 0 && ` ${listed(byAgent)}: sizes from an agent’s listing, not the developer.`} The rest don&rsquo;t say how they measure.
        </li>
        <li>
          <b>VAT.</b> {data.ours.vatOn ? `Ours include VAT at ${data.ours.vatRate}%` : "Ours have no VAT added"}
          {data.ours.vatOn && oursAvg !== null ? ` (before VAT, our average is ${usd(oursAvg / (1 + data.ours.vatRate / 100))} a m²).` : "."}
          {incl.length > 0 && ` ${listed(incl)} say${incl.length === 1 ? "s" : ""} theirs include VAT.`}
          {excl.length > 0 && ` ${listed(excl)} ${excl.length === 1 ? "quotes" : "quote"} before VAT.`} The others don&rsquo;t say.
        </li>
        {offer && (offer.fullPct || offer.planPct) && (
          <li>
            <b>Our offer.</b>{" "}
            {[offer.fullPct ? `${offer.fullPct}% off paying in full` : null, offer.planPct ? `${offer.planPct}% off on a payment plan` : null].filter(Boolean).join(", ")}
            {offer.until ? ` (to ${offer.until})` : ""}. The lists compare list prices, before any offer, ours or theirs.
          </li>
        )}
        <li>
          <b>Their prices are starting prices.</b> The cheapest home of a type can sell first, and some developers&rsquo; lists are months old: each building shows when its price
          was read.
        </li>
      </ul>
    </section>
  );
}
