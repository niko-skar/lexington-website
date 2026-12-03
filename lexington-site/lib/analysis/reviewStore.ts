import "server-only";

import { randomBytes } from "node:crypto";

import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { ANALYSIS_REVIEW_PREFIX } from "@/lib/site/ids";

import type { Review, ReviewSnapshot } from "./review";

// Where the weekly reviews are kept (lib/analysis/weekly.ts writes them): one document per day written, in the PRIVATE
// buyers dataset, "analysisreview-live-2026-12-07" (a laptop or a preview build writes "-dev-" ones). With each: the
// facts it was written from and what the check dropped, so a review can always be traced back to the numbers.

interface Saved {
  date: string;
  by: Review["by"];
  points: { title: string; text: string }[] | null;
  snapshot: string | null;
  createdAt: string | null;
}

const parse = (json: string | null): ReviewSnapshot | null => {
  try {
    return json ? (JSON.parse(json) as ReviewSnapshot) : null;
  } catch {
    return null;
  }
};

/** The newest review kept (null: none yet, or it can't be read just now; the tab then says so). */
export async function latestReview(): Promise<Review | null> {
  try {
    const saved = await getBuyersClient().fetch<Saved | null>(
      `*[_type == "analysisReview" && string::startsWith(_id, $prefix) && count(points) > 0] | order(date desc, createdAt desc)[0]{ date, by, "points": points[]{ title, text }, snapshot, createdAt }`,
      { prefix: ANALYSIS_REVIEW_PREFIX }
    );
    if (!saved?.points?.length) return null;
    return { date: saved.date, by: saved.by, points: saved.points, snapshot: parse(saved.snapshot) };
  } catch (error) {
    console.error("[review] read failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** When the newest one was written by the site (null: never). */
export async function lastWritten(): Promise<{ date: string; by: Review["by"]; createdAt: string } | null> {
  return getBuyersClient().fetch(
    `*[_type == "analysisReview" && string::startsWith(_id, $prefix)] | order(createdAt desc)[0]{ date, by, createdAt }`,
    { prefix: ANALYSIS_REVIEW_PREFIX }
  );
}

/** Keeps a review (one a day: a second the same day replaces the first), with the facts behind it and what was dropped. */
export async function saveReview(review: Review, facts: string, dropped: { title: string; problems: string[] }[], model: string): Promise<void> {
  await getBuyersClient().createOrReplace({
    _id: `${ANALYSIS_REVIEW_PREFIX}${review.date}`,
    _type: "analysisReview",
    date: review.date,
    by: review.by,
    points: review.points.map((p) => ({ _key: randomBytes(4).toString("hex"), title: p.title, text: p.text })),
    // As JSON: its keys are group names ("Wood & formwork").
    snapshot: JSON.stringify(review.snapshot),
    facts,
    dropped: JSON.stringify(dropped),
    model,
    createdAt: new Date().toISOString(),
  });
}
