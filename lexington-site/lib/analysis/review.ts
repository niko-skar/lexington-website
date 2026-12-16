// The written review at the top of the Analysis tab (Niko, 7 Nov 2026: "do your own analysis of how its going"; 3 Dec
// 2026: "do another analysis and automate it to do it once a week"). Claude's reading of the books on a day, in plain
// words. Written every Monday morning by the site itself (lib/analysis/weekly.ts): the numbers are worked out in code,
// Claude puts them into words, and every number and date it writes is checked against them before the review is
// saved (lib/analysis/reviewStore.ts). The reviews are kept in the PRIVATE buyers dataset, never in this code: they
// name buyers and suppliers and carry the company's money (the 3 Dec one, written in a chat, is saved there too).
// The numbers under it on the tab keep themselves up to date.

export interface ReviewPoint {
  title: string;
  text: string;
}

/** The main numbers a review was written from, kept with it so the next one can say what changed since. */
export interface ReviewSnapshot {
  spent: number;
  /** Spent in each group ("Steel", "Labour"...). */
  groups: Record<string, number>;
  /** Materials counted: the material's key ("steel", "concrete") -> how many. */
  materials: Record<string, number>;
  /** The price a unit on the last buys: the material's key -> GH₵. */
  prices: Record<string, number>;
  /** The Cash flow tab's money now, and the first day it goes below nothing (null: it doesn't). */
  cashNow: number | null;
  short: { date: string; amount: number } | null;
}

export interface Review {
  /** The day it was written (Ghana), YYYY-MM-DD. */
  date: string;
  points: ReviewPoint[];
  /** Who wrote it: Claude in a chat, the Monday run, or the office's "Write a new one now". */
  by: "chat" | "weekly" | "asked";
  snapshot: ReviewSnapshot | null;
}

/** Shown when no review has been written yet (a new test site), or the saved ones can't be read just now. */
export const NO_REVIEW: Review = {
  date: "",
  by: "chat",
  points: [
    {
      title: "No review to show yet",
      text: "Claude writes one from the books every Monday morning. Tap Write a new one now to have one today.",
    },
  ],
  snapshot: null,
};
