// Facebook Page + Instagram publishing through the Graph API (the same route as scripts/post-to-meta.ts, extended to
// swipe-through posts). Both platforms fetch the pictures themselves from public URLs, so nothing is uploaded from here.

// A stand-in server (META_GRAPH_BASE) is only ever used for testing; production always posts to Meta.
const GRAPH_BASE =
  process.env.VERCEL_ENV !== "production" && process.env.META_GRAPH_BASE
    ? process.env.META_GRAPH_BASE.replace(/\/+$/, "")
    : "https://graph.facebook.com";
const VERSION = process.env.META_GRAPH_VERSION || "v23.0";
const GRAPH = `${GRAPH_BASE}/${VERSION}`;
// Videos go to Facebook through its video host (Page videos) or its upload host (Reels); a test stand-in replaces both.
const testBase = process.env.VERCEL_ENV !== "production" && process.env.META_GRAPH_BASE ? GRAPH_BASE : "";
const VIDEO_GRAPH = `${testBase || "https://graph-video.facebook.com"}/${VERSION}`;
const RUPLOAD = `${testBase || "https://rupload.facebook.com"}/video-upload/${VERSION}`;

export class MetaError extends Error {
  code?: number;
  subcode?: number;
  constructor(message: string, code?: number, subcode?: number) {
    super(message);
    this.code = code;
    this.subcode = subcode;
  }
  /** the saved login was cancelled by Facebook (password change, permissions removed...) */
  get tokenDead() {
    return this.code === 190 || this.code === 102;
  }
}

export interface MetaEnv {
  pageId: string;
  pageToken: string;
  igUserId?: string;
}

export function metaEnv(): MetaEnv {
  const pageId = process.env.META_PAGE_ID;
  const pageToken = process.env.META_PAGE_TOKEN;
  if (!pageId || !pageToken) throw new Error("META_PAGE_ID / META_PAGE_TOKEN are not set.");
  return { pageId, pageToken, igUserId: process.env.META_IG_USER_ID };
}

async function graph<T = Record<string, unknown>>(method: "GET" | "POST", path: string, params: Record<string, string>, token: string, base = GRAPH): Promise<T> {
  const url = new URL(`${base}/${path}`);
  let res: Response;
  if (method === "GET") {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("access_token", token);
    res = await fetch(url, { cache: "no-store" });
  } else {
    const body = new URLSearchParams({ ...params, access_token: token });
    res = await fetch(url, { method: "POST", body, cache: "no-store" });
  }
  const json = (await res.json()) as { error?: { message: string; code?: number; error_subcode?: number } } & T;
  // The Graph API can answer 200 with an error payload, so the status alone is not enough.
  if (json.error) throw new MetaError(json.error.message, json.error.code, json.error.error_subcode);
  return json;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Names the two accounts the token can reach; throws a MetaError (code 190) if the login is dead. */
export async function describeAccounts(env: MetaEnv): Promise<{ page: string; instagram?: string }> {
  const page = await graph<{ name: string }>("GET", env.pageId, { fields: "name" }, env.pageToken);
  let instagram: string | undefined;
  if (env.igUserId) {
    const ig = await graph<{ username: string }>("GET", env.igUserId, { fields: "username" }, env.pageToken);
    instagram = ig.username;
  }
  return { page: page.name, instagram };
}

// ---------------------------------------------------------------- Facebook
export async function postFacebook(env: MetaEnv, opts: { caption: string; imageUrls: string[]; alts: string[] }): Promise<{ id: string; url: string }> {
  const { caption, imageUrls, alts } = opts;
  if (imageUrls.length === 1) {
    const r = await graph<{ id: string; post_id?: string }>(
      "POST",
      `${env.pageId}/photos`,
      { url: imageUrls[0], caption, alt_text_custom: alts[0] ?? "", published: "true" },
      env.pageToken,
    );
    const id = r.post_id || r.id;
    return { id, url: `https://www.facebook.com/${id}` };
  }
  // several pictures: upload each unpublished, then publish one post that carries them all
  const uploaded = await Promise.all(
    imageUrls.map((url, i) => graph<{ id: string }>("POST", `${env.pageId}/photos`, { url, published: "false", alt_text_custom: alts[i] ?? "" }, env.pageToken)),
  );
  const params: Record<string, string> = { message: caption };
  uploaded.forEach((u, i) => {
    params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: u.id });
  });
  const post = await graph<{ id: string }>("POST", `${env.pageId}/feed`, params, env.pageToken);
  return { id: post.id, url: `https://www.facebook.com/${post.id}` };
}

// ---------------------------------------------------------------- Instagram
async function waitForContainer(id: string, token: string, tries = 45, what = "picture") {
  for (let i = 0; i < tries; i++) {
    const r = await graph<{ status_code?: string; status?: string }>("GET", id, { fields: "status_code,status" }, token);
    if (r.status_code === "FINISHED") return;
    if (r.status_code === "ERROR" || r.status_code === "EXPIRED") throw new MetaError(`Instagram rejected the ${what}: ${r.status || r.status_code}`);
    await sleep(2000);
  }
  throw new MetaError(`Instagram did not finish processing the ${what} in time.`);
}

async function createContainer(env: MetaEnv, params: Record<string, string>, alt?: string) {
  try {
    return await graph<{ id: string }>("POST", `${env.igUserId}/media`, alt ? { ...params, alt_text: alt.slice(0, 1000) } : params, env.pageToken);
  } catch (e) {
    // alt text is a nice-to-have: if Instagram refuses the field, post without it rather than not at all
    if (alt && e instanceof MetaError && !e.tokenDead && /alt_text|param/i.test(e.message)) {
      return graph<{ id: string }>("POST", `${env.igUserId}/media`, params, env.pageToken);
    }
    throw e;
  }
}

export async function postInstagram(env: MetaEnv, opts: { caption: string; imageUrls: string[]; alts: string[] }): Promise<{ id: string; url: string }> {
  if (!env.igUserId) throw new Error("META_IG_USER_ID is not set.");
  const { caption, imageUrls, alts } = opts;
  let creation: string;
  if (imageUrls.length === 1) {
    const c = await createContainer(env, { image_url: imageUrls[0], caption }, alts[0]);
    await waitForContainer(c.id, env.pageToken);
    creation = c.id;
  } else {
    const children = await Promise.all(imageUrls.map((url, i) => createContainer(env, { image_url: url, is_carousel_item: "true" }, alts[i])));
    await Promise.all(children.map((c) => waitForContainer(c.id, env.pageToken)));
    const parent = await graph<{ id: string }>(
      "POST",
      `${env.igUserId}/media`,
      { media_type: "CAROUSEL", children: children.map((c) => c.id).join(","), caption },
      env.pageToken,
    );
    await waitForContainer(parent.id, env.pageToken);
    creation = parent.id;
  }
  const published = await graph<{ id: string }>("POST", `${env.igUserId}/media_publish`, { creation_id: creation }, env.pageToken);
  let url = "";
  try {
    url = (await graph<{ permalink?: string }>("GET", published.id, { fields: "permalink" }, env.pageToken)).permalink || "";
  } catch {
    /* the post is live either way */
  }
  return { id: published.id, url };
}

// ---------------------------------------------------------------- videos (16 Dec 2026)
// A tall video (9:16) goes out as a Reel on both; any other shape as a Page video on Facebook and a Reel on Instagram
// (Instagram's only kind of video post). Both fetch the MP4 themselves from its public link, as with the pictures.

const isTall = (w?: number, h?: number) => !!w && !!h && h / w > 1.7;

/** A Facebook Reel from a hosted MP4: start an upload, hand Facebook the file's link, publish. */
async function facebookReel(env: MetaEnv, caption: string, videoUrl: string): Promise<{ id: string; url: string }> {
  const start = await graph<{ video_id: string }>("POST", `${env.pageId}/video_reels`, { upload_phase: "start" }, env.pageToken);
  const res = await fetch(`${RUPLOAD}/${start.video_id}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${env.pageToken}`, file_url: videoUrl },
    cache: "no-store",
  });
  const up = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number } };
  if (!up.success) throw new MetaError(`Facebook did not take the video: ${up.error?.message || res.status}`, up.error?.code);
  const fin = await graph<{ success?: boolean; post_id?: string }>(
    "POST",
    `${env.pageId}/video_reels`,
    { upload_phase: "finish", video_id: start.video_id, video_state: "PUBLISHED", description: caption },
    env.pageToken,
  );
  if (fin.success === false) throw new MetaError("Facebook did not publish the Reel.");
  return { id: fin.post_id || start.video_id, url: `https://www.facebook.com/reel/${start.video_id}` };
}

/** A Page video from a hosted MP4 (Facebook fetches it). */
async function facebookPageVideo(env: MetaEnv, caption: string, videoUrl: string, published = true): Promise<{ id: string; url: string }> {
  const v = await graph<{ id: string }>(
    "POST",
    `${env.pageId}/videos`,
    { file_url: videoUrl, description: caption, published: published ? "true" : "false" },
    env.pageToken,
    VIDEO_GRAPH,
  );
  return { id: v.id, url: `https://www.facebook.com/${env.pageId}/videos/${v.id}` };
}

export async function postFacebookVideo(env: MetaEnv, opts: { caption: string; videoUrl: string; w?: number; h?: number }): Promise<{ id: string; url: string }> {
  if (isTall(opts.w, opts.h)) {
    try {
      return await facebookReel(env, opts.caption, opts.videoUrl);
    } catch (e) {
      // the login itself is gone: no point trying the other way
      if (e instanceof MetaError && e.tokenDead) throw e;
      console.warn("[social] Facebook Reel failed, posting as a Page video:", e instanceof Error ? e.message : e);
    }
  }
  return facebookPageVideo(env, opts.caption, opts.videoUrl);
}

export async function postInstagramVideo(env: MetaEnv, opts: { caption: string; videoUrl: string; coverUrl?: string }): Promise<{ id: string; url: string }> {
  if (!env.igUserId) throw new Error("META_IG_USER_ID is not set.");
  const c = await graph<{ id: string }>(
    "POST",
    `${env.igUserId}/media`,
    { media_type: "REELS", video_url: opts.videoUrl, caption: opts.caption, share_to_feed: "true", ...(opts.coverUrl && { cover_url: opts.coverUrl }) },
    env.pageToken,
  );
  // a short video takes Instagram a minute or two; the run's time limit is five minutes for both platforms
  await waitForContainer(c.id, env.pageToken, 75, "video");
  const published = await graph<{ id: string }>("POST", `${env.igUserId}/media_publish`, { creation_id: c.id }, env.pageToken);
  let url = "";
  try {
    url = (await graph<{ permalink?: string }>("GET", published.id, { fields: "permalink" }, env.pageToken)).permalink || "";
  } catch {
    /* the post is live either way */
  }
  return { id: published.id, url };
}

/** The video rehearsal: Facebook takes it as an unpublished Page video (deleted again), Instagram processes it unpublished. */
export async function rehearseVideo(env: MetaEnv, videoUrl: string, coverUrl?: string): Promise<string[]> {
  const notes: string[] = [];
  const v = await facebookPageVideo(env, "rehearsal", videoUrl, false);
  notes.push("Facebook fetched and accepted the video (unpublished).");
  await graph("POST", v.id, { method: "delete" }, env.pageToken).catch(() => undefined);
  if (env.igUserId) {
    const c = await graph<{ id: string }>(
      "POST",
      `${env.igUserId}/media`,
      { media_type: "REELS", video_url: videoUrl, ...(coverUrl && { cover_url: coverUrl }) },
      env.pageToken,
    );
    await waitForContainer(c.id, env.pageToken, 75, "video");
    notes.push("Instagram fetched and processed the video (not published).");
  }
  return notes;
}

// ---------------------------------------------------------------- rehearsal
// Everything up to, but not including, going public: Facebook uploads the pictures unpublished (and they are deleted
// again straight away); Instagram builds and processes the post but never publishes it (it expires by itself).
export async function rehearse(env: MetaEnv, imageUrls: string[]): Promise<string[]> {
  const notes: string[] = [];
  const uploaded = await Promise.all(imageUrls.map((url) => graph<{ id: string }>("POST", `${env.pageId}/photos`, { url, published: "false" }, env.pageToken)));
  notes.push(`Facebook fetched and accepted ${uploaded.length} picture(s) (unpublished).`);
  await Promise.all(uploaded.map((u) => graph("POST", u.id, { method: "delete" }, env.pageToken).catch(() => undefined)));
  if (env.igUserId) {
    const children = await Promise.all(imageUrls.map((url) => graph<{ id: string }>("POST", `${env.igUserId}/media`, imageUrls.length > 1 ? { image_url: url, is_carousel_item: "true" } : { image_url: url }, env.pageToken)));
    await Promise.all(children.map((c) => waitForContainer(c.id, env.pageToken)));
    notes.push(`Instagram fetched and processed ${children.length} picture(s) (not published).`);
  }
  return notes;
}
