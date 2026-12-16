import { createClient, type SanityClient } from "@sanity/client";

import type { QueuePost, QueueStatus } from "./types";

// The posts waiting for Niko's OK (16 Dec 2026), one record each in the PRIVATE dataset. Read by the app's Site updates
// part (one read when it opens) and by the daily run (one read a run). A computer that is testing reads and writes only
// its own "dev" records, so a test can never be posted by the live site.

let cached: SanityClient | null = null;
function privateClient(): SanityClient {
  if (cached) return cached;
  const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
  const dataset = process.env.NEXT_PUBLIC_SANITY_BUYERS_DATASET;
  const token = process.env.SANITY_BUYERS_API_TOKEN;
  if (!projectId || !dataset || !token) {
    throw new Error(
      "Missing NEXT_PUBLIC_SANITY_PROJECT_ID / NEXT_PUBLIC_SANITY_BUYERS_DATASET / SANITY_BUYERS_API_TOKEN.",
    );
  }
  cached = createClient({
    projectId,
    dataset,
    token,
    apiVersion: "2024-06-01",
    useCdn: false,
  });
  return cached;
}

export const queueEnv = (): QueuePost["env"] =>
  process.env.VERCEL_ENV === "production" ? "production" : "dev";
export const queueDocId = (id: string, env = queueEnv()) =>
  env === "production" ? `socialQueue.${id}` : `socialQueue.dev-${id}`;
export const QUEUE_ID_RE = /^[a-z0-9-]{2,40}$/;
/** A site update's id on the website and in its links (Site updates' own ids are 20 letters and digits at most). */
export const queueReportId = (id: string) =>
  `post${id.replace(/[^a-z0-9]/g, "")}`.slice(0, 20);

const FIELDS = `_id, _rev, _type, env, id, date, kind, tag, title, media, fb, ig, update, checks, checked, status, decidedBy, decidedAt, wordsBy, fbResult, igResult, webResult, heldReasons, overrideChecks, reminded`;

/** The posts from `from` on (and the last few days before it, to show what went out), in date order. */
export async function listQueue(
  from: string,
  daysBack = 7,
  env = queueEnv(),
): Promise<QueuePost[]> {
  const since = new Date(Date.parse(`${from}T00:00:00Z`) - daysBack * 86400000)
    .toISOString()
    .slice(0, 10);
  return privateClient().fetch<QueuePost[]>(
    `*[_type == "socialQueuePost" && env == $env && date >= $since] | order(date asc, id asc){ ${FIELDS} }`,
    { env, since },
  );
}

/** The post planned for one day (if two were ever planned for a day, the first one by its id). */
export async function queueForDate(date: string): Promise<QueuePost | null> {
  return privateClient().fetch<QueuePost | null>(
    `*[_type == "socialQueuePost" && env == $env && date == $date] | order(id asc)[0]{ ${FIELDS} }`,
    { env: queueEnv(), date },
  );
}

export async function readQueuePost(
  id: string,
  env = queueEnv(),
): Promise<QueuePost | null> {
  return privateClient()
    .getDocument<QueuePost>(queueDocId(id, env))
    .then((d) => d ?? null);
}

/** Every post of one kind of copy (the live site's, or the test copies), oldest first: for the command-line script. */
export async function listAllQueue(
  env: QueuePost["env"],
): Promise<QueuePost[]> {
  return privateClient().fetch<QueuePost[]>(
    `*[_type == "socialQueuePost" && env == $env] | order(date asc, id asc){ ${FIELDS} }`,
    { env },
  );
}

/** Saves what changed on one post. With `rev`, only if nobody changed it meanwhile (two phones, or the daily run). */
export async function patchQueuePost(
  id: string,
  set: Partial<QueuePost>,
  opts: { rev?: string; unset?: string[] } = {},
): Promise<QueuePost> {
  let p = privateClient().patch(queueDocId(id)).set(set);
  if (opts.unset?.length) p = p.unset(opts.unset);
  if (opts.rev) p = p.ifRevisionId(opts.rev);
  return p.commit<QueuePost>({ returnDocuments: true });
}

export async function saveQueuePost(post: QueuePost): Promise<void> {
  await privateClient().createOrReplace(post);
}

export async function deleteQueuePost(
  id: string,
  env = queueEnv(),
): Promise<void> {
  await privateClient().delete(queueDocId(id, env));
}

/** A decision from the app: OK, don't post, or back to waiting. Posts that have gone out can't be changed here. */
export const DECIDABLE: readonly QueueStatus[] = [
  "waiting",
  "approved",
  "skipped",
  "held",
  "failed",
];
