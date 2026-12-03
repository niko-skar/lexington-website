import { weeklyReview } from "@/lib/analysis/weekly";

// Working out the books and Claude's writing (asked again once when a number doesn't match) can take a minute or two.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Every Monday at 06:00 (vercel.json): this week's review on the Analysis tab, from the books as they are, and an alert
 * on Niko's phone with it (lib/analysis/weekly.ts). Vercel sends "Authorization: Bearer <CRON_SECRET>"; without it
 * nothing runs.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const result = await weeklyReview();
    console.log(`[review] weekly: ${result.status} (${result.detail})`);
    return Response.json(result);
  } catch (error) {
    console.error("[review] weekly run failed:", error instanceof Error ? error.message : error);
    return new Response("Weekly review failed.", { status: 500 });
  }
}
