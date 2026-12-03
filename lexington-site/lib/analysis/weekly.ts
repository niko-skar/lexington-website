import "server-only";

import { notifyOwner } from "@/lib/alerts/notify";
import { CLAUDE_MODEL, claudeConfigured, writeWithClaude, type JsonSchema } from "@/lib/ai/claude";

import type { Review, ReviewPoint } from "./review";
import { checkReview, reviewFacts, snapshotOf, type ReviewFacts } from "./reviewFacts";
import { lastWritten, saveReview } from "./reviewStore";
import { analysisAndOutlook } from "./server";

// The weekly review (Niko, 3 Dec 2026: "do another analysis and automate it to do it once a week"). Every Monday
// morning (vercel.json, /api/cron/analysis-review), and when the office taps "Write a new one now": the Analysis tab's
// numbers and the Cash flow tab's outlook are worked out in code and written out as facts (lib/analysis/reviewFacts.ts),
// Claude puts them into a few plain points, and each point's numbers and dates are checked against the facts. A point
// that fails is asked for again once, then left out; with fewer than 3 good points the last review stays. The new one
// is kept (lib/analysis/reviewStore.ts) and Niko's phone gets an alert.

const SYSTEM = `You write the weekly review at the top of the Analysis tab in The Lexington's site app. The Lexington is an apartment building under construction in Accra, Ghana. Niko is its developer: he pays for the works, mostly with money Leo sends each week and buyers' payments. He reads this on his phone to see how the money is going and what needs him in the coming weeks.

How to write it:
- 5 to 7 points. Each has a short title that says the finding with its main number ("Money runs short on 14 March", "GH₵ 4.2 million spent so far") and a text of 1 to 3 short sentences.
- Plain words for someone who isn't an accountant: no jargon, no "I", no bullet characters, no headings. British spelling. Money as GH₵ 12,345, GH₵ 480k or GH₵ 1.3M; dates as "14 March".
- First what needs him: when the money runs short and the payments that cause it, and what has to be found before then. Then what changed since the last review. Then anything that looks wrong in the books, saying exactly which entry it is (its EXP or BILL number, supplier, date and amount) so he can find it. Then the steady picture, briefly: what's been spent and on what, the months, prices, the materials counted.
- You may say what the numbers mean for the coming weeks (which payments need money on top of Leo's weekly money, what to plan for when), but give no tax, investment or legal advice.

Numbers:
- Use only the numbers and dates in the facts. Rounding is fine (GH₵ 1,234,567 as GH₵ 1.23M, 35.2% as 35%), but never work out a new number yourself: no sums, differences, averages or percentages of your own. If a comparison you want isn't in the facts, say it in words ("about half", "more than last week").
- Every number and date you write is checked against the facts before Niko sees the review; a point with one that isn't there is left out.
- Say nothing about the building, the buyers, the suppliers or the people that isn't in the facts.`;

const SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    points: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, text: { type: "string" } },
        required: ["title", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["points"],
  additionalProperties: false,
};

const MAX_POINTS = 7;
const MIN_POINTS = 3;
/** QuickBooks is read every few hours: older than this, the books aren't up to date. */
const STALE_HOURS = 48;

type Dropped = { title: string; problems: string[] };

/** Claude's failures in plain words for Niko's phone (the full one is in the logs). */
function plainError(error: string): string {
  if (/^Anthropic answered|could not be reached|took too long|busy right now/i.test(error)) return "Claude didn't answer this time (a fault on Anthropic's side).";
  return error;
}
export type WriteResult = { ok: true; review: Review; dropped: Dropped[] } | { ok: false; error: string };

async function draft(facts: ReviewFacts, again: Dropped[] | null): Promise<{ ok: true; points: ReviewPoint[] } | { ok: false; error: string }> {
  const retry = again?.length
    ? `\n\nYour last draft had numbers or dates that aren't in the facts above, so these points would be left out:\n${again
        .map((d) => `- "${d.title}": ${d.problems.join(", ")}`)
        .join("\n")}\nWrite the whole review again, with only numbers and dates from the facts (rounding is fine).`
    : "";
  const result = await writeWithClaude<{ points?: { title?: unknown; text?: unknown }[] }>({
    system: SYSTEM,
    content: [{ type: "text", text: `${facts.text}${retry}\n\nWrite this week's review.` }],
    schema: SCHEMA,
    effort: "medium",
    maxTokens: 16000,
    purpose: "weekly review",
  });
  if (!result.ok) return result;
  const points = (result.value.points ?? [])
    .map((p) => ({ title: String(p.title ?? "").trim(), text: String(p.text ?? "").trim() }))
    .filter((p) => p.title && p.text);
  return points.length ? { ok: true, points } : { ok: false, error: "Claude's answer had no points." };
}

/** Writes a new review from the books as they are now, keeps it, and answers with it (or why it couldn't). */
export async function writeReview(by: "weekly" | "asked"): Promise<WriteResult> {
  if (!claudeConfigured()) return { ok: false, error: "Claude isn't connected (no Anthropic key on the website)." };
  const { data, forecast } = await analysisAndOutlook();
  if (!data.connected) return { ok: false, error: "QuickBooks isn't connected, so the books aren't up to date." };
  if (!data.fetchedAt || Date.now() - Date.parse(data.fetchedAt) > STALE_HOURS * 3_600_000)
    return { ok: false, error: `QuickBooks hasn't been read since ${data.fetchedAt ? data.fetchedAt.slice(0, 10) : "it was connected"}, so the books aren't up to date.` };

  const facts = reviewFacts(data, forecast, data.review);
  const first = await draft(facts, null);
  if (!first.ok) {
    console.error("[review] Claude:", first.error);
    return { ok: false, error: plainError(first.error) };
  }
  let checked = checkReview(first.points, facts, data.today);
  if (checked.dropped.length) {
    const second = await draft(
      facts,
      checked.dropped.map((d) => ({ title: d.point.title, problems: d.problems }))
    );
    if (second.ok) {
      const again = checkReview(second.points, facts, data.today);
      if (again.kept.length >= checked.kept.length) checked = again;
    }
  }
  const dropped = checked.dropped.map((d) => ({ title: d.point.title, problems: d.problems }));
  if (dropped.length) console.warn("[review] left out:", JSON.stringify(dropped));
  if (checked.kept.length < MIN_POINTS)
    return { ok: false, error: `Only ${checked.kept.length} of its points matched the books, so it wasn't kept.` };

  const review: Review = { date: data.today, by, points: checked.kept.slice(0, MAX_POINTS), snapshot: snapshotOf(data, forecast) };
  await saveReview(review, facts.text, dropped, CLAUDE_MODEL);
  return { ok: true, review, dropped };
}

/**
 * Monday morning's run: writes this week's review and buzzes Niko's phone with it; when it can't, an alert says why
 * (the last review stays). A second call the same morning (a cron retried) does nothing.
 */
export async function weeklyReview(): Promise<{ status: "written" | "skipped" | "failed"; detail: string }> {
  const last = await lastWritten().catch(() => null);
  if (last && last.by === "weekly" && Date.now() - Date.parse(last.createdAt) < 12 * 3_600_000)
    return { status: "skipped", detail: `already written at ${last.createdAt}` };
  let result: WriteResult;
  try {
    result = await writeReview("weekly");
  } catch (error) {
    console.error("[review] weekly run failed:", error instanceof Error ? error.message : error);
    result = { ok: false, error: "Something went wrong while writing it." };
  }
  if (!result.ok) {
    await notifyOwner({
      kind: "review",
      title: "This week's review couldn't be written",
      lines: [result.error, "Last week's stays on the Analysis tab. To try again, tap Write a new one now there."],
      links: [{ label: "Open Analysis", url: "/todo/analysis" }],
    });
    return { status: "failed", detail: result.error };
  }
  const [first, ...rest] = result.review.points;
  await notifyOwner({
    kind: "review",
    urgent: true,
    title: `This week's review: ${first.title}`,
    lines: rest.slice(0, 3).map((p) => p.title),
    links: [{ label: "Read it", url: "/todo/analysis" }],
    open: "/todo/analysis",
    tag: "weekly-review",
  });
  return { status: "written", detail: `${result.review.points.length} points${result.dropped.length ? `, ${result.dropped.length} left out` : ""}` };
}
