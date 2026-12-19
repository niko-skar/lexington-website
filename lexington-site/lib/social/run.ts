import { notifyOwner } from "@/lib/alerts/notify";
import { SITE_URL } from "@/lib/seo";

import { calendar, postForDate } from "./calendar";
import { runChecks } from "./checks";
import { MetaError, metaEnv, postFacebook, postFacebookVideo, postInstagram, postInstagramVideo, rehearse, rehearseVideo, type MetaEnv } from "./meta";
import { patchQueuePost, queueForDate, queueReportId } from "./queue";
import { logId, readLog, saveLog } from "./state";
import type { Platform, PlatformResult, QueuePost, SocialLog, SocialPost } from "./types";

export interface RunOptions {
  /** the day to post (UTC, YYYY-MM-DD); today when left out */
  date?: string;
  /** do everything except publish */
  dryRun?: boolean;
  /** like a dry run, but also hands the pictures to Facebook and Instagram to prove they accept them (nothing goes public) */
  rehearse?: boolean;
  /** only these platforms */
  only?: Platform[];
  /** ignore the pause switch, the retry limit and a "held" day */
  force?: boolean;
  /** skip the live fact check (never used by the cron) */
  skipChecks?: boolean;
  log?: (message: string) => void;
}

export type Outcome = "no-post" | "paused" | "already-done" | "held" | "dry-run" | "posted" | "partial" | "failed" | "not-approved" | "skipped";

export interface RunResult {
  date: string;
  post?: string;
  title?: string;
  outcome: Outcome;
  detail?: string[];
  fb?: PlatformResult;
  ig?: PlatformResult;
}

const MAX_ATTEMPTS = 3;
const NAME: Record<Platform, string> = { fb: "Facebook", ig: "Instagram" };

// Meta fetches each picture itself, so first make sure every one is really there and really a JPEG.
async function missingPictures(post: SocialPost): Promise<string[]> {
  const bad: string[] = [];
  await Promise.all(
    post.images.map(async (file) => {
      try {
        const res = await fetch(`${SITE_URL}/social/${file}`, { method: "HEAD", cache: "no-store" });
        if (!res.ok || !(res.headers.get("content-type") || "").includes("image/jpeg")) bad.push(`${file} (${res.status})`);
      } catch {
        bad.push(`${file} (unreachable)`);
      }
    }),
  );
  return bad;
}

export async function runDaily(opts: RunOptions = {}): Promise<RunResult> {
  const log = opts.log ?? (() => {});
  const date = opts.date ?? new Date().toISOString().slice(0, 10);

  if (process.env.SOCIAL_PAUSED === "1" && !opts.force) return { date, outcome: "paused", detail: ["SOCIAL_PAUSED is set."] };

  // The posts Niko OKs in the app (16 Dec 2026) come first; the old fixed calendar only covers the days before them.
  const queued = await queueForDate(date);
  const remind = () => (opts.dryRun || opts.rehearse ? Promise.resolve() : remindAboutTomorrow(date).catch((e) => log(`reminder failed: ${e instanceof Error ? e.message : e}`)));
  if (queued) {
    const result = await runQueued(queued, date, opts, log);
    await remind();
    return result;
  }
  await remind();

  const post = postForDate(date);
  if (!post) return { date, outcome: "no-post", detail: [`Nothing is scheduled for ${date} (the calendar runs ${calendar.posts[0].date} to ${calendar.posts[calendar.posts.length - 1].date}).`] };
  const base = { date, post: post.id, title: post.title };

  const platforms: Platform[] = opts.only?.length ? opts.only : ["fb", "ig"];
  // A record from the same day only counts if it was for THIS post (the calendar can be re-planned: a day's post may change).
  const logged = opts.dryRun || opts.rehearse ? null : await readLog(date);
  const prior = logged && logged.post === post.id ? logged : null;
  const todo = platforms.filter((p) => !prior?.[p]?.ok);
  if (!todo.length) return { ...base, outcome: "already-done", detail: ["Everything for this day has already gone out."], fb: prior?.fb, ig: prior?.ig };

  // 1. the facts still hold?
  if (!opts.skipChecks) {
    log(`checking ${post.checks.length} facts…`);
    const failed = await runChecks(post.checks);
    if (failed.length) {
      log("held back: " + failed.join(" | "));
      if (!opts.dryRun) {
        const entry: SocialLog = { ...(prior ?? { _id: logId(date), _type: "socialLog", date, post: post.id }), status: "held", heldReasons: failed, noticeSent: true };
        await saveLog(entry);
        if (!prior?.noticeSent) {
          await notifyOwner({
            kind: "post",
            urgent: true,
            title: `Daily post held back: ${post.title}`,
            lines: [
              `Today's post ("${post.title}", ${date}) was NOT published, because something it quotes has changed on the website:`,
              ...failed.map((f) => "• " + f),
              "Tell Claude and it will be updated. Nothing else is affected: tomorrow's post goes out as normal.",
            ],
          });
        }
      }
      return { ...base, outcome: "held", detail: failed };
    }
  }

  // 2. the pictures are reachable?
  const imageUrls = post.images.map((f) => `${SITE_URL}/social/${f}`);
  const missing = await missingPictures(post);
  if (missing.length && (opts.dryRun || opts.rehearse)) log(`warning: ${missing.length} picture(s) are not on the website yet (a rehearsal before the first deploy is expected to say this)`);
  else if (missing.length) {
    const detail = [`Pictures not reachable on the website yet: ${missing.join(", ")}`];
    log(detail[0]);
    if (!opts.force) {
      await saveLog({ ...(prior ?? { _id: logId(date), _type: "socialLog", date, post: post.id }), status: "failed", heldReasons: detail });
      await notifyOwner({
        kind: "post",
        urgent: true,
        title: `Daily post could not go out: ${post.title}`,
        lines: [`The pictures for today's post are not on the website: ${missing.join(", ")}.`, "The next scheduled run will try again."],
      });
    }
    return { ...base, outcome: "failed", detail };
  }

  if (opts.rehearse) {
    const notes = await rehearse(metaEnv(), imageUrls);
    notes.forEach((n) => log(n));
    return { ...base, outcome: "dry-run", detail: notes };
  }

  if (opts.dryRun) {
    log(`dry run: would post "${post.title}" to ${todo.map((p) => NAME[p]).join(" and ")} with ${imageUrls.length} picture(s)`);
    return { ...base, outcome: "dry-run", detail: [`${post.title}: ${imageUrls.length} picture(s) to ${todo.map((p) => NAME[p]).join(" and ")}`, ...imageUrls] };
  }

  // 3. publish, one platform at a time; one failing never stops the other
  const env: MetaEnv = metaEnv();
  const results: Partial<Record<Platform, PlatformResult>> = { fb: prior?.fb, ig: prior?.ig };
  const problems: string[] = [];
  let tokenDead = false;
  for (const p of todo) {
    const attempts = (prior?.[p]?.attempts ?? 0) + 1;
    if (attempts > MAX_ATTEMPTS && !opts.force) {
      problems.push(`${NAME[p]}: gave up after ${MAX_ATTEMPTS} tries (${prior?.[p]?.error})`);
      continue;
    }
    try {
      log(`posting to ${NAME[p]}…`);
      const r = p === "fb"
        ? await postFacebook(env, { caption: post.fb, imageUrls, alts: post.alt })
        : await postInstagram(env, { caption: post.ig, imageUrls, alts: post.alt });
      results[p] = { ok: true, id: r.id, url: r.url, at: new Date().toISOString(), attempts };
      log(`${NAME[p]} done: ${r.url || r.id}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof MetaError && e.tokenDead) tokenDead = true;
      results[p] = { ok: false, error: message, attempts };
      problems.push(`${NAME[p]}: ${message}`);
      log(`${NAME[p]} failed: ${message}`);
    }
  }

  const okCount = platforms.filter((p) => results[p]?.ok).length;
  const status: SocialLog["status"] = okCount === platforms.length ? "posted" : okCount > 0 ? "partial" : "failed";
  const entry: SocialLog = { ...(prior ?? { _id: logId(date), _type: "socialLog", date, post: post.id }), status, fb: results.fb, ig: results.ig, heldReasons: undefined };
  await saveLog(entry);

  // 4. tell the owner what matters (an alert in the site app; problems buzz his phone)
  if (tokenDead) {
    await notifyOwner({
      kind: "post",
      urgent: true,
      title: "Daily posts: Facebook needs reconnecting",
      lines: [
        "Facebook has cancelled the saved login the daily posts use (this happens when the Facebook password is changed).",
        `Today's post ("${post.title}") did not go out. Tell Claude: "reconnect Facebook" and it will be fixed.`,
      ],
    });
  } else if (problems.length) {
    await notifyOwner({
      kind: "post",
      urgent: true,
      title: `Daily post problem: ${post.title}`,
      lines: [`Today's post ("${post.title}") hit a problem:`, ...problems.map((x) => "• " + x), "It will try again at the next scheduled run."],
    });
  } else if (process.env.SOCIAL_NOTIFY_OK !== "0") {
    await notifyOwner({
      kind: "post",
      title: `Posted: ${post.title}`,
      lines: [`Today's post is live: "${post.title}".`],
      links: [
        ...(results.fb?.url ? [{ label: "Facebook post", url: results.fb.url }] : []),
        ...(results.ig?.url ? [{ label: "Instagram post", url: results.ig.url }] : []),
      ],
    });
  }

  return { ...base, outcome: status === "posted" ? "posted" : status === "partial" ? "partial" : "failed", detail: problems, fb: results.fb, ig: results.ig };
}

// ---------------------------------------------------------------- the posts Niko OKs in the app (16 Dec 2026)

const APP_PAGE = "/todo/updates";
const APP_LINK = { label: "Open Site updates", url: APP_PAGE };
const plusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Meta fetches every file itself, so first make sure each is there and is what it says it is.
async function missingFiles(q: QueuePost): Promise<string[]> {
  const bad: string[] = [];
  const files = q.media.flatMap((m) => [{ url: m.url, type: m.kind === "video" ? "video/mp4" : "image/jpeg" }, ...(m.poster ? [{ url: m.poster, type: "image/jpeg" }] : [])]);
  await Promise.all(
    files.map(async (f) => {
      try {
        const res = await fetch(f.url, { method: "HEAD", cache: "no-store" });
        if (!res.ok || !(res.headers.get("content-type") || "").includes(f.type)) bad.push(`${f.url.split("/").pop()} (${res.status})`);
      } catch {
        bad.push(`${f.url.split("/").pop()} (unreachable)`);
      }
    }),
  );
  return bad;
}

const notSaved = (e: unknown) => console.error("[social] could not save the post's record:", e instanceof Error ? e.message : e);

async function runQueued(q: QueuePost, date: string, opts: RunOptions, log: (m: string) => void): Promise<RunResult> {
  const base = { date, post: q.id, title: q.title };
  const quiet = opts.dryRun || opts.rehearse;
  if (q.status === "posted") return { ...base, outcome: "already-done", detail: ["It has already gone out."], fb: q.fbResult, ig: q.igResult };
  if (q.status === "skipped" && !opts.force) return { ...base, outcome: "skipped", detail: ["Niko said not to post it."] };
  if (q.status === "held" && !opts.force) return { ...base, outcome: "held", detail: q.heldReasons ?? ["Held back."] };
  if (q.status === "waiting" && !opts.force) {
    // One alert a post: at its day's first run (if he wasn't already told the day before). An OK before the second run
    // (7:30 pm in Accra) still gets it out today.
    if (!quiet && !q.reminded) {
      await notifyOwner({
        kind: "post",
        title: `Today's post is waiting for your OK: ${q.title}`,
        lines: [`"${q.title}" goes out today once you press Post it in Site updates (before 7:30 pm). If you don't, it stays unposted.`],
        links: [APP_LINK],
        open: APP_PAGE,
      });
      await patchQueuePost(q.id, { reminded: true }).catch(notSaved);
    }
    return { ...base, outcome: "not-approved", detail: ["Waiting for Niko's OK in the app."] };
  }

  // 1. the facts it quotes still hold?
  if (!opts.skipChecks && !q.overrideChecks && q.checks?.length) {
    log(`checking ${q.checks.length} facts…`);
    const failed = await runChecks(q.checks);
    if (failed.length) {
      log("held back: " + failed.join(" | "));
      if (!quiet) {
        await patchQueuePost(q.id, { status: "held", heldReasons: failed }).catch(notSaved);
        await notifyOwner({
          kind: "post",
          urgent: true,
          title: `Post held back: ${q.title}`,
          lines: [
            `Today's post ("${q.title}") was NOT published, because something it says has changed on the website:`,
            ...failed.map((f) => "• " + f),
            "Tell Claude and it will be updated.",
          ],
          links: [APP_LINK],
        });
      }
      return { ...base, outcome: "held", detail: failed };
    }
  }

  // 2. the files are reachable?
  const missing = await missingFiles(q);
  if (missing.length) {
    const detail = [`Files not reachable: ${missing.join(", ")}`];
    log(detail[0]);
    if (!quiet && !opts.force) {
      await patchQueuePost(q.id, { status: "failed", heldReasons: detail }).catch(notSaved);
      await notifyOwner({ kind: "post", urgent: true, title: `Post could not go out: ${q.title}`, lines: [detail[0], "The next run will try again."], links: [APP_LINK] });
    }
    return { ...base, outcome: "failed", detail };
  }

  const video = q.media.find((m) => m.kind === "video");
  if (opts.dryRun) {
    const what = video ? "a video" : `${q.media.length} picture(s)`;
    log(`dry run: would post "${q.title}" (${q.kind === "update" ? "a site update: website, Facebook and Instagram" : "Facebook and Instagram"}) with ${what}`);
    return { ...base, outcome: "dry-run", detail: [`${q.title}: ${what}`, ...q.media.map((m) => m.url)] };
  }
  const env: MetaEnv = metaEnv();
  if (opts.rehearse) {
    const notes = video ? await rehearseVideo(env, video.url, video.poster) : await rehearse(env, q.media.map((m) => m.url));
    notes.forEach((n) => log(n));
    return { ...base, outcome: "dry-run", detail: notes };
  }

  // 3. publish
  const now = () => new Date().toISOString();
  const problems: string[] = [];
  let tokenDead = false;
  const results: { fb?: PlatformResult; ig?: PlatformResult; web?: PlatformResult } = { fb: q.fbResult, ig: q.igResult, web: q.webResult };

  if (q.kind === "update") {
    // A site update goes the way the app's own Site updates go (the website's Construction Progress page, then Facebook
    // and Instagram); that path remembers what is done, so a second run never repeats a part.
    const { publishProgress } = await import("@/lib/agents/progress");
    const photos = q.media.filter((m) => m.kind === "image" && m.assetId).map((m) => ({ assetId: m.assetId as string, alt: m.alt }));
    const r = await publishProgress({
      reportId: queueReportId(q.id),
      photos,
      title: q.update?.title ?? q.title,
      text: q.update?.text ?? "",
      stage: q.update?.stage ?? "",
      targets: { website: true, facebook: true, instagram: true },
    });
    results.web = r.website;
    results.fb = r.fb;
    results.ig = r.ig;
    problems.push(...r.problems);
    tokenDead = r.problems.some((x) => /reconnect Facebook/.test(x));
  } else {
    for (const p of ["fb", "ig"] as Platform[]) {
      if (results[p]?.ok) continue;
      const attempts = (results[p]?.attempts ?? 0) + 1;
      if (attempts > MAX_ATTEMPTS && !opts.force) {
        problems.push(`${NAME[p]}: gave up after ${MAX_ATTEMPTS} tries (${results[p]?.error})`);
        continue;
      }
      try {
        log(`posting to ${NAME[p]}…`);
        const caption = p === "fb" ? q.fb : q.ig;
        const r = video
          ? p === "fb"
            ? await postFacebookVideo(env, { caption, videoUrl: video.url, w: video.w, h: video.h })
            : await postInstagramVideo(env, { caption, videoUrl: video.url, coverUrl: video.poster })
          : p === "fb"
            ? await postFacebook(env, { caption, imageUrls: q.media.map((m) => m.url), alts: q.media.map((m) => m.alt) })
            : await postInstagram(env, { caption, imageUrls: q.media.map((m) => m.url), alts: q.media.map((m) => m.alt) });
        results[p] = { ok: true, id: r.id, url: r.url, at: now(), attempts };
        log(`${NAME[p]} done: ${r.url || r.id}`);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof MetaError && e.tokenDead) tokenDead = true;
        results[p] = { ok: false, error: message, attempts };
        problems.push(`${NAME[p]}: ${message}`);
        log(`${NAME[p]} failed: ${message}`);
      }
    }
  }

  const parts = q.kind === "update" ? [results.web, results.fb, results.ig] : [results.fb, results.ig];
  const okCount = parts.filter((r) => r?.ok).length;
  const status: QueuePost["status"] = okCount === parts.length ? "posted" : okCount > 0 ? "partial" : "failed";
  await patchQueuePost(
    q.id,
    { status, ...(results.fb && { fbResult: results.fb }), ...(results.ig && { igResult: results.ig }), ...(results.web && { webResult: results.web }) },
    { unset: ["heldReasons"] },
  ).catch(notSaved);

  if (tokenDead) {
    await notifyOwner({
      kind: "post",
      urgent: true,
      title: "Daily posts: Facebook needs reconnecting",
      lines: ["Facebook has cancelled the saved login the posts use (this happens when the Facebook password is changed).", `Today's post ("${q.title}") did not go out. Tell Claude: "reconnect Facebook".`],
    });
  } else if (problems.length) {
    await notifyOwner({
      kind: "post",
      urgent: true,
      title: `Post problem: ${q.title}`,
      lines: [`Today's post ("${q.title}") hit a problem:`, ...problems.map((x) => "• " + x), "It will try again at the next run."],
      links: [APP_LINK],
    });
  } else if (process.env.SOCIAL_NOTIFY_OK !== "0") {
    await notifyOwner({
      kind: "post",
      title: `Posted: ${q.title}`,
      lines: [`Today's post is live: "${q.title}".`],
      links: [
        ...(results.fb?.url ? [{ label: "Facebook post", url: results.fb.url }] : []),
        ...(results.ig?.url ? [{ label: "Instagram post", url: results.ig.url }] : []),
      ],
    });
  }
  return { ...base, outcome: status === "posted" ? "posted" : status === "partial" ? "partial" : "failed", detail: problems, fb: results.fb, ig: results.ig };
}

/** At the evening run: tomorrow's post still needs his OK? One alert (never twice for the same post). */
async function remindAboutTomorrow(date: string): Promise<void> {
  const q = await queueForDate(plusDays(date, 1));
  if (!q || q.status !== "waiting" || q.reminded) return;
  await notifyOwner({
    kind: "post",
    title: `Tomorrow's post needs your OK: ${q.title}`,
    lines: [`"${q.title}" goes out tomorrow at 6 pm once you press Post it in Site updates. The posts after it are there too.`],
    links: [APP_LINK],
    open: APP_PAGE,
  });
  await patchQueuePost(q.id, { reminded: true });
}
