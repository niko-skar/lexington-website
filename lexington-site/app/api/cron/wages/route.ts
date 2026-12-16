import { catchUpWages } from "@/lib/rollcall/wages";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

// Every evening (vercel.json): Payday's last two pay weeks checked against their entries in the expenses (and so
// QuickBooks and the Google Sheet): a payment whose own update failed, or entries that changed shape, catch up.
// Vercel sends "Authorization: Bearer <CRON_SECRET>"; without it nothing runs.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    return Response.json({ weeks: await catchUpWages() });
  } catch (err) {
    console.error("Wages catch-up failed:", err);
    return new Response("Wages catch-up failed.", { status: 500 });
  }
}
