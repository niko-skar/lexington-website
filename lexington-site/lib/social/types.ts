// The daily social posts. calendar.json is produced by the separate "lexington-social" project (pictures in
// public/social, captions, and the live checks each post carries) and copied in here.

export interface SocialCheck {
  note: string;
  /** a GROQ query against the published Sanity dataset ... */
  q?: string;
  /** ... or a path on the live website whose text must contain `includes` */
  page?: string;
  equals?: unknown;
  includes?: string;
  includesAll?: string[];
}

export interface SocialPost {
  id: string;
  /** the day it goes out (UTC date, YYYY-MM-DD) */
  date: string;
  pillar: string;
  title: string;
  /** picture file names inside public/social, in swipe order */
  images: string[];
  /** screen-reader text, one per picture */
  alt: string[];
  fb: string;
  ig: string;
  checks: SocialCheck[];
  notes: string;
}

export interface SocialCalendar {
  generated: string;
  postHourUtc: number;
  posts: SocialPost[];
}

export type Platform = "fb" | "ig";

export interface PlatformResult {
  ok: boolean;
  id?: string;
  url?: string;
  at?: string;
  error?: string;
  attempts?: number;
}

/** What happened on one day, kept in the private dataset so a retry never double-posts. */
export interface SocialLog {
  _id: string;
  _type: "socialLog";
  date: string;
  post: string;
  status: "posted" | "partial" | "held" | "failed";
  fb?: PlatformResult;
  ig?: PlatformResult;
  heldReasons?: string[];
  noticeSent?: boolean;
}

// ---------------------------------------------------------------- posts waiting for Niko's OK (16 Dec 2026)
// Niko: "make instagram posts and other social media to be posting every day and site update posts. put them somewhere so
// it's easy for me to approve them on the app." Each post is one record in the PRIVATE dataset; its pictures and videos are
// files in the website's image store (public links Facebook and Instagram fetch). Nothing goes out until he presses
// "Post it" in the app's Site updates part; then the daily run posts it on its day.

export type QueueStatus = "waiting" | "approved" | "skipped" | "posted" | "partial" | "held" | "failed";

export interface QueueMedia {
  kind: "image" | "video";
  /** the file itself: a JPEG, or an MP4 (H.264) */
  url: string;
  /** a picture of a video, for the app (and Instagram's cover) */
  poster?: string;
  w: number;
  h: number;
  alt: string;
  /** a picture's id in the image store (a site update puts its photos on the website too) */
  assetId?: string;
}

export interface QueuePost {
  _id: string;
  _type: "socialQueuePost";
  _rev?: string;
  /** "production" on the live site; "dev" while testing on a computer (never posted by the live site) */
  env: "production" | "dev";
  id: string;
  /** the day it goes out (UTC date, YYYY-MM-DD), at the daily run (6 pm in Accra) */
  date: string;
  /** "post": Facebook + Instagram. "update": a site update, also at the top of the website's Construction Progress page */
  kind: "post" | "update";
  /** what sort of post, for the list: Site, Site update, 3D, Render, Season */
  tag: string;
  title: string;
  media: QueueMedia[];
  fb: string;
  ig: string;
  /** a site update's words for the website */
  update?: { title: string; text: string; stage: string };
  checks: SocialCheck[];
  /** what was checked by eye before it was offered, in plain words (shown on the card) */
  checked: string[];
  status: QueueStatus;
  decidedBy?: string;
  decidedAt?: string;
  wordsBy?: string;
  fbResult?: PlatformResult;
  igResult?: PlatformResult;
  webResult?: PlatformResult;
  heldReasons?: string[];
  /** his "Post it anyway" on a post held back for a fact: the run posts it without the checks */
  overrideChecks?: boolean;
  /** the "waiting for your OK" alert has gone (once a post) */
  reminded?: boolean;
}
