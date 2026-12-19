/**
 * Lines posts up for Niko's OK (the app's Site updates part, "Posts" tab). Nothing is published from here: each post is
 * saved as "waiting", and the daily run posts it on its day only after he presses "Post it".
 *
 *   npm run social:queue -- --file <posts.json>                     test copies ("dev": never posted by the live site)
 *   npm run social:queue -- --file <posts.json> --env production    the real ones (shown in the live app)
 *   npm run social:queue -- --file <posts.json> --only id1,id2      just these
 *   npm run social:queue -- --list [--env production]
 *   npm run social:queue -- --delete <id> [--env production]       only a post that hasn't gone out
 *
 * posts.json: { "posts": [ { id, date, kind: "post" | "update", tag, title, media: [{ file, alt, poster? }], ig, fb,
 *   update?: { title, text, stage }, checks: [...], checked: [...] } ] }
 * Pictures must be JPEGs, videos H.264 MP4s. They go to the website's image store (the public links Facebook and Instagram
 * fetch). A site update's Facebook and Instagram words are written from its website words, as the app's own updates are.
 * A post that already has an answer from Niko (or has gone out) is never replaced.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { createClient } from "next-sanity";

import { facebookCaption, instagramCaption } from "../lib/agents/progressCore";
import {
  deleteQueuePost,
  listAllQueue,
  QUEUE_ID_RE,
  queueDocId,
  queueReportId,
  readQueuePost,
  saveQueuePost,
} from "../lib/social/queue";
import type { QueueMedia, QueuePost, SocialCheck } from "../lib/social/types";

const FFMPEG =
  process.env.FFMPEG_PATH || "C:/Users/Niko/dev/audio-tools/ffmpeg/ffmpeg.exe";

function flag(name: string) {
  return process.argv.includes(`--${name}`);
}
function value(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

interface InMedia {
  file: string;
  alt: string;
  poster?: string;
}
interface InPost {
  id: string;
  date: string;
  kind: "post" | "update";
  tag: string;
  title: string;
  media: InMedia[];
  ig?: string;
  fb?: string;
  update?: { title: string; text: string; stage: string };
  checks?: SocialCheck[];
  checked?: string[];
}

const store = () => {
  const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
  const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || "production";
  const token = process.env.SANITY_API_TOKEN;
  if (!projectId || !token)
    throw new Error(
      "NEXT_PUBLIC_SANITY_PROJECT_ID / SANITY_API_TOKEN are not set.",
    );
  return createClient({
    projectId,
    dataset,
    token,
    apiVersion: "2024-06-01",
    useCdn: false,
  });
};

/** width, height and length of a video, from ffmpeg's own description of the file */
function videoInfo(file: string): {
  w: number;
  h: number;
  seconds: number;
  codec: string;
} {
  let out = "";
  try {
    execFileSync(FFMPEG, ["-hide_banner", "-i", file], {
      stdio: ["ignore", "ignore", "pipe"],
    });
  } catch (e) {
    out = String((e as { stderr?: Buffer }).stderr ?? "");
  }
  const v = out.match(/Video: (\w+)[^\n]*?, (\d{2,5})x(\d{2,5})/);
  const d = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!v || !d) throw new Error(`Could not read the video ${file}`);
  return {
    codec: v[1],
    w: Number(v[2]),
    h: Number(v[3]),
    seconds: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
  };
}

const isJpeg = (file: string) => {
  const b = fs.readFileSync(file).subarray(0, 3);
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
};

function problemsWith(p: InPost): string[] {
  const bad: string[] = [];
  if (!QUEUE_ID_RE.test(p.id))
    bad.push("id: lower-case letters, digits and dashes only");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) bad.push("date: YYYY-MM-DD");
  if (!p.media?.length) bad.push("no pictures or video");
  if (p.media.length > 10) bad.push("at most 10 pictures");
  const videos = p.media.filter((m) => /\.mp4$/i.test(m.file));
  if (videos.length && p.media.length > 1)
    bad.push("a video post has just the one video");
  if (videos.length && p.kind === "update")
    bad.push("a site update takes pictures only");
  for (const m of p.media) {
    if (!fs.existsSync(m.file)) bad.push(`missing file ${m.file}`);
    else if (!/\.mp4$/i.test(m.file) && !isJpeg(m.file))
      bad.push(`not a JPEG: ${m.file}`);
    if (m.poster && !fs.existsSync(m.poster))
      bad.push(`missing poster ${m.poster}`);
    if (!m.alt?.trim()) bad.push(`no description for ${path.basename(m.file)}`);
  }
  if (p.kind === "update" && (!p.update?.title || !p.update?.text))
    bad.push("a site update needs its website title and words");
  if (p.kind === "post" && (!p.ig?.trim() || !p.fb?.trim()))
    bad.push("the Instagram and Facebook words");
  const ig =
    p.kind === "update" && p.update ? instagramCaption(p.update) : (p.ig ?? "");
  if (ig.length > 2200)
    bad.push(`Instagram words too long (${ig.length} of 2200)`);
  if ((ig.match(/#/g) || []).length > 30) bad.push("more than 30 hashtags");
  return bad;
}

async function upload(m: InMedia): Promise<QueueMedia & { _key: string }> {
  const client = store();
  const name = path.basename(m.file);
  if (/\.mp4$/i.test(m.file)) {
    const info = videoInfo(m.file);
    if (info.codec !== "h264")
      throw new Error(`${name}: H.264 only (this is ${info.codec})`);
    if (info.seconds < 3 || info.seconds > 90)
      throw new Error(
        `${name}: 3 to 90 seconds (this is ${info.seconds.toFixed(1)})`,
      );
    const size = fs.statSync(m.file).size;
    if (size > 100 * 1024 * 1024) throw new Error(`${name}: over 100 MB`);
    const file = await client.assets.upload("file", fs.readFileSync(m.file), {
      filename: name,
      contentType: "video/mp4",
    });
    let poster: string | undefined;
    if (m.poster)
      poster = (
        await client.assets.upload("image", fs.readFileSync(m.poster), {
          filename: path.basename(m.poster),
        })
      ).url;
    return {
      _key: file._id.slice(-12),
      kind: "video",
      url: file.url,
      poster,
      w: info.w,
      h: info.h,
      alt: m.alt.trim(),
      assetId: file._id,
    };
  }
  const img = await client.assets.upload("image", fs.readFileSync(m.file), {
    filename: name,
  });
  const dim = (
    img.metadata as
      { dimensions?: { width: number; height: number } } | undefined
  )?.dimensions;
  return {
    _key: img._id.slice(-12),
    kind: "image",
    url: img.url,
    w: dim?.width ?? 0,
    h: dim?.height ?? 0,
    alt: m.alt.trim(),
    assetId: img._id,
  };
}

async function main() {
  const env = (value("env") || "dev") as QueuePost["env"];
  if (env !== "dev" && env !== "production")
    throw new Error("--env dev or --env production");

  if (flag("list")) {
    const posts = await listAllQueue(env);
    for (const p of posts)
      console.log(
        p.date,
        p.id.padEnd(28),
        p.status.padEnd(9),
        p.kind.padEnd(6),
        `${p.media.length} file(s)`,
        p.title,
      );
    if (!posts.length) console.log(`No ${env} posts.`);
    return;
  }

  const del = value("delete");
  if (del) {
    const p = await readQueuePost(del, env);
    if (!p) throw new Error(`No ${env} post ${del}.`);
    if (p.status === "posted" || p.status === "partial")
      throw new Error(`${del} has gone out; it stays as the record.`);
    await deleteQueuePost(del, env);
    console.log(
      `Deleted ${env} post ${del} (${p.title}). Its files stay in the image store.`,
    );
    return;
  }

  const file = value("file");
  if (!file) throw new Error("--file <posts.json>, --list or --delete <id>");
  const only = value("only")?.split(",");
  const posts = (
    JSON.parse(fs.readFileSync(file, "utf8")) as { posts: InPost[] }
  ).posts.filter((p) => !only || only.includes(p.id));
  if (!posts.length) throw new Error("No posts to line up.");

  // check every post before uploading anything
  const ids = new Set<string>();
  let stop = false;
  for (const p of posts) {
    const bad = problemsWith(p);
    if (ids.has(p.id)) bad.push("the same id twice");
    ids.add(p.id);
    if (bad.length) {
      stop = true;
      console.error(`${p.id}: ${bad.join("; ")}`);
    }
  }
  if (stop) process.exit(1);

  for (const p of posts) {
    const existing = await readQueuePost(p.id, env);
    if (existing && existing.status !== "waiting") {
      console.log(`${p.id}: left as it is (${existing.status}).`);
      continue;
    }
    const media = [];
    for (const m of p.media) media.push(await upload(m));
    const words =
      p.kind === "update" && p.update
        ? {
            fb: facebookCaption(p.update, queueReportId(p.id)),
            ig: instagramCaption(p.update),
          }
        : { fb: p.fb!.trim(), ig: p.ig!.trim() };
    const doc: QueuePost = {
      _id: queueDocId(p.id, env),
      _type: "socialQueuePost",
      env,
      id: p.id,
      date: p.date,
      kind: p.kind,
      tag: p.tag,
      title: p.title,
      media,
      ...words,
      ...(p.update && { update: p.update }),
      checks: (p.checks ?? []).map((c, i) => ({ ...c, _key: `c${i}` })),
      checked: p.checked ?? [],
      status: "waiting",
    };
    await saveQueuePost(doc);
    console.log(
      `${p.id}: ${existing ? "replaced" : "lined up"} for ${p.date} (${media.length} file(s)) — ${p.title}`,
    );
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
