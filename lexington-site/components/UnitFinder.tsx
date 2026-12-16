"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type {
  BedroomType,
  PackageTier,
  PackageTierKey,
  Unit,
  UnitStatus,
} from "@/lib/sanity/types";
import { formatFloor, formatUSD } from "@/lib/format";
import { formatArea, type AreaUnit } from "@/lib/area";
import { setAreaUnit, useAreaUnit } from "./useAreaUnit";
import { floorTierName, isTierClamped, priceAtTier, tierAddon } from "@/lib/pricing";
import { StatusBadge } from "./StatusBadge";
import { withVat, type Vat } from "@/lib/vat";
import { calculatorHref } from "@/lib/calculatorLink";

import { UnitDetailModal } from "./UnitDetailModal";
import { CompareModal } from "./CompareModal";
import { VatNote, VatTag } from "./Vat";
import { has3DModel, levelOfPlan, warm3D } from "./Penthouse3D";
import { PackageTiers } from "./PackageTiers";
import { PriceListForm } from "./PriceListForm";
import styles from "./UnitFinder.module.css";

type FloorFilter = number | "all";
type TypeFilter = BedroomType | "all";
type StatusFilter = UnitStatus | "all";
type SortColumn = "floor" | "type" | "area" | "price" | "status";
type SortDir = "asc" | "desc";

const MAX_COMPARE = 4;

// Units with a 3D model (PH2b, 405B) have a 3D floor plan in their pop-up: start fetching it as soon as someone points at the
// row or card.
const has3D = (u: Unit) => has3DModel(u.unitNumber);
function warmFor(u: Unit) {
  if (has3D(u)) warm3D(u.unitNumber, levelOfPlan(u.unitNumber, u.floorPlans?.[0]?.alt));
}

// The page address doesn't change while it is open, so there is nothing to listen to.
const noSubscription = () => () => {};
// Only the part after # can change (a link to #pricing on the page itself).
const onHashChange = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

// Alphabetical order happens to already read available < reserved < sold,
// but spelling it out keeps that from being an accident future edits break.
const STATUS_ORDER: Record<UnitStatus, number> = { available: 0, reserved: 1, sold: 2 };

// "Type" sorts by size, the way a buyer reads it: Studio, One, Two, Three, then
// the penthouses. Sorting the words alphabetically put "3BR Duplex Penthouse"
// first and "Two Bedroom" last.
function typeRank(type: string) {
  if (/penthouse|duplex/i.test(type)) return 4;
  if (/studio/i.test(type)) return 0;
  if (/\bone\b|\b1\b/i.test(type)) return 1;
  if (/\btwo\b|\b2\b/i.test(type)) return 2;
  if (/\bthree\b|\b3\b/i.test(type)) return 3;
  return 5;
}

// A link can pick the filters, so one kind of home can be sent to someone on WhatsApp, cheapest first (Niko, 11 Nov 2026):
//   /residences?type=2-bed#pricing   type = studio, 1-bed, 2-bed, 3-bed or penthouse (or the type's own name)
//   and/or floor=5 (0 or "ground" = the ground floor), status=available | reserved | sold
// A word it doesn't know leaves that filter on All; a click on a filter or a heading still changes it.
interface LinkFilters {
  floor: number | null;
  type: BedroomType | null;
  status: UnitStatus | null;
}

function linkFilters(search: string, floors: number[], types: BedroomType[]): LinkFilters {
  const q = new URLSearchParams(search);
  const typeWord = q.get("type")?.trim().toLowerCase() ?? "";
  let type = types.find((t) => t.toLowerCase() === typeWord) ?? null;
  if (!type && typeWord) {
    const rank = /penthouse|^ph/.test(typeWord)
      ? 4
      : /^studio/.test(typeWord)
        ? 0
        : /^(1|one)(?!\d)/.test(typeWord)
          ? 1
          : /^(2|two)(?!\d)/.test(typeWord)
            ? 2
            : /^(3|three)(?!\d)/.test(typeWord)
              ? 3
              : -1;
    type = types.find((t) => typeRank(t) === rank) ?? null;
  }
  const floorWord = q.get("floor")?.trim().toLowerCase() ?? "";
  const floorNumber = /^(g|ground)$/.test(floorWord) ? 0 : /^\d+$/.test(floorWord) ? Number(floorWord) : NaN;
  const statusWord = q.get("status")?.trim().toLowerCase() ?? "";
  return {
    floor: floors.includes(floorNumber) ? floorNumber : null,
    type,
    status: (Object.keys(STATUS_ORDER) as UnitStatus[]).find((s) => s === statusWord) ?? null,
  };
}

interface UnitFinderProps {
  units: Unit[];
  tiers: PackageTier[];
  /** VAT on the prices (Site settings; off until registered). */
  vat: Vat;
  /** The WhatsApp number (Site settings), for the WhatsApp button in a home's pop-up. */
  whatsappPhone: string;
}

/** The kinds of home as a buyer says them, smallest first (the row of kinds at the top of the list). */
const TYPE_WORDS = ["Studios", "One bedroom", "Two bedrooms", "Three bedrooms", "Duplex penthouses"];
const typeWords = (type: string) => TYPE_WORDS[typeRank(type)] ?? type;

export function UnitFinder({ units, tiers, vat, whatsappPhone }: UnitFinderProps) {
  // The filters a click picked; null until then (the link's filter, else All).
  const [floorPick, setFloor] = useState<FloorFilter | null>(null);
  const [typePick, setType] = useState<TypeFilter | null>(null);
  const [statusPick, setStatus] = useState<StatusFilter | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState(false);
  const [selectedTier, setSelectedTier] = useState<PackageTierKey>("standard");
  // A unit's price as people see it: at the chosen finishes, with the VAT in it while VAT is on.
  const shownAt = (u: Unit) => withVat(priceAtTier(u, selectedTier, tiers), vat);
  // null sortColumn means "default order" — whatever seed/floor order the
  // units arrived in, unchanged until someone clicks a header.
  const [sortColumn, setSortColumn] = useState<SortColumn | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const fromPricingLink = useSyncExternalStore(
    onHashChange,
    () => window.location.hash.toLowerCase() === "#pricing",
    () => false
  );
  const areaUnit = useAreaUnit();

  // A link can open one unit's pop-up straight away, e.g. /residences?unit=405B (to send someone a unit's floor plan or its 3D
  // model). Read once the page is in the browser (the page itself is the same for everyone); closing the pop-up leaves the
  // address alone.
  const linkedNumber = useSyncExternalStore(
    noSubscription,
    () => new URLSearchParams(window.location.search).get("unit"),
    () => null
  );
  const [linkClosed, setLinkClosed] = useState(false);
  const linkedUnit =
    !linkClosed && linkedNumber
      ? units.find((u) => u.unitNumber.toLowerCase() === linkedNumber.trim().toLowerCase()) ?? null
      : null;
  const openUnit = selectedUnit ?? linkedUnit;

  const floors = useMemo(
    () => Array.from(new Set(units.map((u) => u.floor))).sort((a, b) => a - b),
    [units]
  );

  const types = useMemo(
    () => Array.from(new Set(units.map((u) => u.bedroomType))),
    [units]
  );

  // Read once the page is in the browser, like ?unit= above.
  const linkSearch = useSyncExternalStore(noSubscription, () => window.location.search, () => "");
  const fromLink = useMemo(() => linkFilters(linkSearch, floors, types), [linkSearch, floors, types]);
  const floor: FloorFilter = floorPick ?? fromLink.floor ?? "all";
  const type: TypeFilter = typePick ?? fromLink.type ?? "all";
  const status: StatusFilter = statusPick ?? fromLink.status ?? "all";
  // A link to the prices (/residences#pricing, as ads and posts use) or one that picks a filter lists the homes cheapest
  // first (Niko, 5 and 11 Nov 2026); a click on a heading still sorts by that column.
  const linkPicked = fromLink.floor !== null || fromLink.type !== null || fromLink.status !== null;
  const sortBy: SortColumn | null = sortColumn ?? (fromPricingLink || linkPicked ? "price" : null);
  // Such a link opens on the prices: the browser's own jump to #pricing was lost while the page loaded (the page stayed at
  // its top, 11 Nov 2026). Once, when the page opens, and only while it is still at its top (not if the browser's jump
  // worked or they've started scrolling). A link that picks the homes opens on the list itself where the filters fill most
  // of the screen (a phone); a laptop shows the filters with the list under them.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || !(fromPricingLink || linkPicked)) return;
    // Marked when it happens, not before: a second run of this effect (React's dev check) must still get there.
    const frame = requestAnimationFrame(() => {
      landed.current = true;
      if (window.scrollY > 50) return;
      const box = document.getElementById("pricing");
      const list = linkPicked && box && box.offsetHeight > window.innerHeight * 0.45 ? document.getElementById("pricing-list") : null;
      (list ?? box)?.scrollIntoView({ behavior: "instant", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [fromPricingLink, linkPicked]);

  const filtered = useMemo(
    () =>
      units.filter(
        (u) =>
          (floor === "all" || u.floor === floor) &&
          (type === "all" || u.bedroomType === type) &&
          (status === "all" || u.status === status)
      ),
    [units, floor, type, status]
  );

  const sorted = useMemo(() => {
    if (!sortBy) return filtered;
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "floor":
          return (a.floor - b.floor) * dir;
        case "type":
          return (typeRank(a.bedroomType) - typeRank(b.bedroomType) || a.bedroomType.localeCompare(b.bedroomType)) * dir;
        case "area":
          return (a.areaSqm - b.areaSqm) * dir;
        case "price":
          return (priceAtTier(a, selectedTier, tiers) - priceAtTier(b, selectedTier, tiers)) * dir;
        case "status":
          return (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) * dir;
      }
    });
  }, [filtered, sortBy, sortDir, selectedTier, tiers]);

  const availableInFiltered = filtered.filter((u) => u.status === "available").length;

  // The row of kinds at the top of the list (Niko, 24 Nov 2026: homes first; on a phone the first home used to sit three
  // screens down, under the finish packages). Each kind says how many are still for sale and the lowest price among
  // those, at the finish chosen under the list; picking one filters the list.
  const kinds = [...types]
    .sort((a, b) => typeRank(a) - typeRank(b) || a.localeCompare(b))
    .map((t) => {
      const forSale = units.filter((u) => u.bedroomType === t && u.status === "available");
      return { type: t, available: forSale.length, from: forSale.length > 0 ? Math.min(...forSale.map(shownAt)) : null };
    });
  const availableAll = units.filter((u) => u.status === "available").length;
  const tierName = tiers.find((t) => t.key === selectedTier)?.name ?? null;

  function pickType(t: TypeFilter) {
    setType(t);
    // On a phone the list sits under the other filters: bring its top up (a laptop already shows it).
    const list = document.getElementById("pricing-list");
    if (list && list.getBoundingClientRect().top > window.innerHeight * 0.75) list.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleSort(column: SortColumn) {
    setSortColumn(column);
    if (sortBy === column) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortDir("asc");
    }
  }

  function sortIndicator(column: SortColumn) {
    if (sortBy !== column) return null;
    return <span aria-hidden="true">{sortDir === "asc" ? " ▲" : " ▼"}</span>;
  }

  const ariaSort = (column: SortColumn) => (sortBy === column ? (sortDir === "asc" ? "ascending" : "descending") : "none");

  function toggleCompare(id: string) {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_COMPARE) return prev;
      return [...prev, id];
    });
  }

  const compareUnits = units.filter((u) => compareIds.includes(u._id));
  const compareForSale = compareUnits.filter((u) => u.status === "available");

  return (
    // One region for the tap check: a filter or a finish changes the list, not itself.
    <div data-visit-region>
      {/* scrollMarginTop clears the sticky header (100px), so #pricing
          lands right under it instead of the browser's default
          flush-to-viewport-top jump. */}
      <div id="pricing" style={{ scrollMarginTop: 140 }}>
        <div className={styles.kinds} role="group" aria-label="Kind of home">
          <button type="button" className={styles.kind} aria-pressed={type === "all"} onClick={() => pickType("all")}>
            <span className={styles.kindName}>All homes</span>
            <span className={styles.kindLeft}>{availableAll} available</span>
          </button>
          {kinds.map((k) => (
            <button key={k.type} type="button" className={styles.kind} aria-pressed={type === k.type} onClick={() => pickType(k.type)}>
              <span className={styles.kindName}>{typeWords(k.type)}</span>
              <span className={styles.kindFrom}>
                {k.from !== null ? (
                  <>
                    from {formatUSD(k.from)}
                    <VatTag vat={vat} />
                  </>
                ) : (
                  "All reserved or sold"
                )}
              </span>
              <span className={styles.kindLeft}>{k.available} available</span>
            </button>
          ))}
        </div>

        {/* For visitors not ready to talk (Niko, 25 Nov 2026): the price list by email or WhatsApp, folded to one line here. */}
        <PriceListForm from="/residences" collapsed />

        <div className={styles.filters}>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>Floor</span>
          <div className={styles.pills}>
            <button
              className={floor === "all" ? styles.pillActive : styles.pill}
              aria-pressed={floor === "all"}
              onClick={() => setFloor("all")}
            >
              All
            </button>
            {floors.map((f) => (
              <button
                key={f}
                className={floor === f ? styles.pillActive : styles.pill}
                aria-pressed={floor === f}
                onClick={() => setFloor(f)}
              >
                {formatFloor(f)}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>Status</span>
          <div className={styles.pills}>
            {(["all", "available", "reserved", "sold"] as StatusFilter[]).map((s) => (
              <button
                key={s}
                className={status === s ? styles.pillActive : styles.pill}
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
              >
                {s === "all" ? "All" : s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {/* Sizes in square metres or square feet: every size on the page follows it, and the browser remembers it. */}
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel} id="area-unit-label">Area in</span>
          <div className={styles.pills} role="group" aria-labelledby="area-unit-label">
            {(["sqm", "sqft"] as AreaUnit[]).map((a) => (
              <button
                key={a}
                className={areaUnit === a ? styles.pillActive : styles.pill}
                aria-pressed={areaUnit === a}
                onClick={() => setAreaUnit(a)}
              >
                {a === "sqm" ? "sqm" : "sq ft"}
              </button>
            ))}
          </div>
        </div>
        </div>
      </div>

      <div id="pricing-list" className={styles.count} style={{ scrollMarginTop: 120 }}>
        {availableInFiltered} of {filtered.length} shown are available
        {tiers.length > 1 && tierName && (
          <span className={styles.countFinish}>
            {" "}
            · Prices with the {tierName} finish. <a href="#finishes">Finish packages</a>
          </span>
        )}
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.checkboxCol}>Compare</th>
              <th>Unit</th>
              <th aria-sort={ariaSort("floor")}>
                <button className={styles.sortButton} onClick={() => handleSort("floor")}>
                  Floor{sortIndicator("floor")}
                </button>
              </th>
              <th aria-sort={ariaSort("type")}>
                <button className={styles.sortButton} onClick={() => handleSort("type")}>
                  Type{sortIndicator("type")}
                </button>
              </th>
              <th aria-sort={ariaSort("area")}>
                <button className={styles.sortButton} onClick={() => handleSort("area")}>
                  Area{sortIndicator("area")}
                </button>
              </th>
              <th aria-sort={ariaSort("price")}>
                <button className={styles.sortButton} onClick={() => handleSort("price")}>
                  Price{sortIndicator("price")}
                </button>
              </th>
              <th aria-sort={ariaSort("status")}>
                <button className={styles.sortButton} onClick={() => handleSort("status")}>
                  Status{sortIndicator("status")}
                </button>
              </th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((u) => {
              const checked = compareIds.includes(u._id);
              const clamped = isTierClamped(u, selectedTier, tiers);
              const addon = tierAddon(u, selectedTier, tiers);
              return (
                <tr
                  key={u._id}
                  className={styles.clickableRow}
                  tabIndex={0}
                  onClick={() => setSelectedUnit(u)}
                  onPointerEnter={() => warmFor(u)}
                  onFocus={() => warmFor(u)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedUnit(u);
                    }
                  }}
                >
                  <td className={styles.checkboxCol}>
                    <label className={styles.compareCellLabel} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className={styles.compareCheckbox}
                        checked={checked}
                        onChange={() => toggleCompare(u._id)}
                        disabled={!checked && compareIds.length >= MAX_COMPARE}
                        aria-label={`Add ${u.unitNumber} to compare`}
                      />
                    </label>
                  </td>
                  <td>{u.unitNumber}</td>
                  <td>{formatFloor(u.floor)}</td>
                  <td>{u.bedroomType}</td>
                  <td>{formatArea(u.areaSqm, areaUnit)}</td>
                  <td className={styles.price}>
                    {formatUSD(shownAt(u))}
                    <VatTag vat={vat} />
                    {clamped ? (
                      <span className={styles.priceNote}>{floorTierName(u, tiers)} included as standard</span>
                    ) : (
                      addon > 0 && (
                        <span className={styles.priceBreakdown}>
                          {formatUSD(withVat(u.priceUSD, vat))} + {formatUSD(shownAt(u) - withVat(u.priceUSD, vat))}
                        </span>
                      )
                    )}
                  </td>
                  <td>
                    <StatusBadge status={u.status} />
                  </td>
                  <td>
                    <span className={styles.planLink}>Floor Plan</span>
                    {has3D(u) && <span className={styles.pill3d}>3D</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className={styles.cards}>
        {sorted.map((u) => {
          const checked = compareIds.includes(u._id);
          const clamped = isTierClamped(u, selectedTier, tiers);
          const addon = tierAddon(u, selectedTier, tiers);
          return (
            <div
              className={`${styles.card} ${styles.clickableRow}`}
              key={u._id}
              tabIndex={0}
              onClick={() => setSelectedUnit(u)}
              onPointerEnter={() => warmFor(u)}
              onFocus={() => warmFor(u)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedUnit(u);
                }
              }}
            >
              <div className={styles.cardHead}>
                <span className={styles.cardUnit}>{u.unitNumber}</span>
                <StatusBadge status={u.status} />
              </div>
              <div className={styles.cardMeta}>
                Floor {formatFloor(u.floor)} · {u.bedroomType} · {formatArea(u.areaSqm, areaUnit)}
              </div>
              <div className={styles.cardPrice}>
                {formatUSD(shownAt(u))}
                <VatTag vat={vat} />
                {clamped ? (
                  <span className={styles.priceNote}>{floorTierName(u, tiers)} included as standard</span>
                ) : (
                  addon > 0 && (
                    <span className={styles.priceBreakdown}>
                      {formatUSD(withVat(u.priceUSD, vat))} + {formatUSD(shownAt(u) - withVat(u.priceUSD, vat))}
                    </span>
                  )
                )}
              </div>
              <div className={styles.cardActions}>
                <span>
                  <span className={styles.planLink}>View Floor Plan &amp; Location</span>
                  {has3D(u) && <span className={styles.pill3d}>3D</span>}
                </span>
                <label className={styles.compareLabel} onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCompare(u._id)}
                    disabled={!checked && compareIds.length >= MAX_COMPARE}
                  />
                  Compare
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {filtered.length === 0 && (
        <p className={styles.empty}>No units match these filters.</p>
      )}
      <VatNote vat={vat} />

      <div className={styles.priceList} id="price-list">
        <PriceListForm from="/residences" />
      </div>

      {/* The finish packages, under the homes (they used to come first): choosing one changes the prices in the list. */}
      <div id="finishes" className={styles.packages} style={{ scrollMarginTop: 120 }}>
        <PackageTiers tiers={tiers} selected={selectedTier} onSelect={setSelectedTier} vat={vat} />
      </div>

      {openUnit && (
        <UnitDetailModal
          unit={openUnit}
          floorPlans={openUnit.floorPlans ?? []}
          locationPlan={openUnit.locationPlan}
          tiers={tiers}
          selectedTier={selectedTier}
          vat={vat}
          whatsappPhone={whatsappPhone}
          onClose={() => {
            setSelectedUnit(null);
            setLinkClosed(true);
          }}
        />
      )}

      {compareUnits.length > 0 && (
        <div className={styles.compareBar}>
          <div className={styles.compareBarTop}>
            <span className={styles.compareBarCount}>
              {compareUnits.length} of {MAX_COMPARE} selected — {compareUnits.map((u) => u.unitNumber).join(", ")}
            </span>
            <button className={styles.compareBarClear} onClick={() => setCompareIds([])}>
              Clear
            </button>
          </div>
          <div className={styles.compareBarActions}>
            {/* The picked homes' payments side by side, on the price calculator (only homes still for sale have one). */}
            {compareForSale.length > 0 && (
              <a className={styles.compareBarPayments} href={calculatorHref(compareForSale.map((u) => u.unitNumber))}>
                <span className={styles.compareBarWide}>Compare&nbsp;</span>payments
              </a>
            )}
            <button
              className={styles.compareBarButton}
              disabled={compareUnits.length < 2}
              onClick={() => setShowCompare(true)}
            >
              Compare {compareUnits.length > 1 ? `(${compareUnits.length})` : ""}
            </button>
          </div>
        </div>
      )}

      {showCompare && compareUnits.length > 0 && (
        <CompareModal units={compareUnits} tiers={tiers} vat={vat} onClose={() => setShowCompare(false)} />
      )}
    </div>
  );
}
