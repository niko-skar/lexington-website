"use client";

import { useMemo, useState } from "react";

import type { QueueMedia, QueuePost } from "@/lib/social/types";
import p from "./Posts.module.css";

// The posts waiting for Niko's OK (16 Dec 2026), at the top of the app's Site updates part. Niko: "put them somewhere so
// it's easy for me to approve them on the app." One card a day: the pictures or the video, the words, what was checked
// by eye, and two buttons. "Post it" sends it out on its day at 6 pm (the daily run); "Don't post" keeps it back. Both can
// be undone until it has gone out. His own words can replace the written ones.

const DONE: QueuePost["status"][] = ["posted", "partial"];

const dayName = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Accra",
      })
    : "";

/** A smaller copy for the phone when the file is in the image store (it makes them on request). */
const small = (url: string, w = 900) =>
  url.startsWith("https://cdn.sanity.io/images/")
    ? `${url}?w=${w}&fm=jpg&q=80`
    : url;

function stateOf(post: QueuePost): { label: string; cls: string } {
  switch (post.status) {
    case "approved":
      return { label: "OK'd", cls: p.stateOk };
    case "skipped":
      return { label: "Won't post", cls: p.stateOff };
    case "held":
      return { label: "Held back", cls: p.stateWaiting };
    case "failed":
      return { label: "Problem", cls: p.stateWaiting };
    case "posted":
      return { label: "Posted", cls: p.stateOk };
    case "partial":
      return { label: "Partly posted", cls: p.stateWaiting };
    default:
      return { label: "Needs your OK", cls: p.stateWaiting };
  }
}

function Media({ media }: { media: QueueMedia[] }) {
  return (
    <div className={p.strip}>
      {media.map((m, i) => (
        <div
          key={m.url}
          className={p.slide}
          style={{ aspectRatio: `${m.w} / ${m.h}` }}
        >
          {m.kind === "video" ? (
            <video
              src={m.url}
              poster={m.poster ? small(m.poster) : undefined}
              controls
              playsInline
              preload="none"
              aria-label={m.alt}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a picture from the image store, at phone size
            <img src={small(m.url)} alt={m.alt} loading="lazy" />
          )}
          {media.length > 1 && (
            <span className={p.slideNo}>
              {i + 1} / {media.length}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Card({
  post,
  today,
  busy,
  error,
  onAnswer,
}: {
  post: QueuePost;
  today: string;
  busy: boolean;
  error?: string;
  onAnswer: (
    action: "approve" | "skip" | "undo" | "words",
    extra?: Record<string, string>,
  ) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showFb, setShowFb] = useState(false);
  const [editing, setEditing] = useState(false);
  const [ig, setIg] = useState(post.ig);
  const [fb, setFb] = useState(post.fb);
  const [title, setTitle] = useState(post.update?.title ?? post.title);
  const [text, setText] = useState(post.update?.text ?? "");
  const st = stateOf(post);
  const isUpdate = post.kind === "update";
  // short words show whole; only long ones are cut to six lines with a "Show all the words"
  const long = post.ig.split("\n").length > 6 || post.ig.length > 300;
  const label =
    post.date === today ? `Today, ${dayName(post.date)}` : dayName(post.date);
  const cardCls =
    post.status === "approved"
      ? p.cardOk
      : post.status === "skipped"
        ? p.cardOff
        : p.card;

  const save = () => {
    onAnswer("words", isUpdate ? { title, text } : { ig, fb });
    setEditing(false);
  };

  return (
    <li className={cardCls} id={`post-${post.id}`}>
      <div className={p.head}>
        <span className={p.day}>{label}</span>
        <span className={p.tag}>{post.tag}</span>
        <span className={st.cls}>{st.label}</span>
      </div>
      <Media media={post.media} />
      <div className={p.body}>
        <div className={p.title}>{post.title}</div>

        {editing ? (
          <div className={p.edit}>
            {isUpdate ? (
              <>
                <label>
                  Title (website, Facebook and Instagram)
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={120}
                  />
                </label>
                <label>
                  Words
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    maxLength={1200}
                  />
                </label>
              </>
            ) : (
              <>
                <label>
                  Instagram
                  <textarea
                    value={ig}
                    onChange={(e) => setIg(e.target.value)}
                    maxLength={2200}
                  />
                </label>
                <label>
                  Facebook
                  <textarea
                    value={fb}
                    onChange={(e) => setFb(e.target.value)}
                    maxLength={5000}
                  />
                </label>
              </>
            )}
            <div className={p.actions}>
              <button
                type="button"
                className={p.ok}
                disabled={busy}
                onClick={save}
              >
                Save the words
              </button>
              <button
                type="button"
                className={p.no}
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            {isUpdate && post.update && (
              <div className={p.web}>
                <strong>
                  Also goes on the website&rsquo;s Construction Progress page:
                </strong>
                <br />
                {post.update.title}. {post.update.text}
              </div>
            )}
            <p className={open || !long ? p.words : p.wordsShort}>{post.ig}</p>
            <div className={p.actions}>
              {long && (
                <button
                  type="button"
                  className={p.more}
                  onClick={() => setOpen((o) => !o)}
                >
                  {open ? "Show less" : "Show all the words"}
                </button>
              )}
              {post.fb !== post.ig && (
                <button
                  type="button"
                  className={p.more}
                  onClick={() => setShowFb((o) => !o)}
                >
                  {showFb ? "Hide Facebook's words" : "Facebook's words"}
                </button>
              )}
            </div>
            {showFb && <p className={p.words}>{post.fb}</p>}
          </>
        )}

        {post.checked?.length > 0 && (
          <ul className={p.checked} aria-label="Checked before it was offered">
            {post.checked.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}

        {post.heldReasons?.length ? (
          <div className={p.held}>
            {post.status === "held" ? "Held back: " : "Problem: "}
            {post.heldReasons.join(" · ")}
          </div>
        ) : null}

        {error && <div className={p.error}>{error}</div>}

        {DONE.includes(post.status) ? (
          <div className={p.decided}>
            {post.fbResult?.url && (
              <a href={post.fbResult.url} target="_blank" rel="noreferrer">
                Facebook post
              </a>
            )}
            {post.fbResult?.url && post.igResult?.url && " · "}
            {post.igResult?.url && (
              <a href={post.igResult.url} target="_blank" rel="noreferrer">
                Instagram post
              </a>
            )}
          </div>
        ) : !editing ? (
          post.status === "waiting" ||
          post.status === "held" ||
          post.status === "failed" ? (
            <div className={p.actions}>
              <button
                type="button"
                className={p.ok}
                disabled={busy}
                onClick={() => onAnswer("approve")}
              >
                {post.status === "held" ? "Post it anyway" : "Post it"}
              </button>
              <button
                type="button"
                className={p.no}
                disabled={busy}
                onClick={() => onAnswer("skip")}
              >
                Don&rsquo;t post
              </button>
              <button
                type="button"
                className={p.link}
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                Change the words
              </button>
            </div>
          ) : (
            <div className={p.actions}>
              <span className={p.decided}>
                {post.status === "approved"
                  ? `OK'd${post.decidedBy ? ` by ${post.decidedBy}` : ""}`
                  : "Won't post"}
                {post.decidedAt ? `, ${when(post.decidedAt)}` : ""}.{" "}
                {post.status === "approved" && "Goes out at 6 pm on its day."}
              </span>
              <button
                type="button"
                className={p.link}
                disabled={busy}
                onClick={() => onAnswer("undo")}
              >
                Undo
              </button>
              {post.status === "approved" && (
                <button
                  type="button"
                  className={p.link}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  Change the words
                </button>
              )}
            </div>
          )
        ) : null}
        {post.wordsBy && !editing && (
          <div className={p.decided}>Words changed by {post.wordsBy}.</div>
        )}
      </div>
    </li>
  );
}

export function PostsQueue({
  posts,
  today,
  onChange,
}: {
  posts: QueuePost[];
  today: string;
  onChange: (changed: QueuePost[]) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmAll, setConfirmAll] = useState(false);

  const upcoming = useMemo(
    () => posts.filter((x) => x.date >= today && !DONE.includes(x.status)),
    [posts, today],
  );
  const gone = useMemo(
    () =>
      posts
        .filter((x) => DONE.includes(x.status))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [posts],
  );
  const waiting = upcoming.filter((x) => x.status === "waiting");
  const stuck = upcoming.filter(
    (x) => x.status === "held" || x.status === "failed",
  );

  async function answer(
    ids: string[],
    action: "approve" | "skip" | "undo" | "words",
    extra?: Record<string, string>,
  ) {
    const key = ids.length > 1 ? "all" : ids[0];
    setBusy(key);
    setErrors((e) => ({ ...e, [key]: "" }));
    try {
      const res = await fetch("/api/updates/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          ids.length > 1 ? { ids, action } : { id: ids[0], action, ...extra },
        ),
      });
      const json = (await res.json().catch(() => ({}))) as {
        posts?: QueuePost[];
        error?: string;
      };
      if (!res.ok)
        throw new Error(
          json.error || "That didn't save. Check your signal and try again.",
        );
      onChange(json.posts ?? []);
    } catch (e) {
      setErrors((x) => ({
        ...x,
        [key]: e instanceof Error ? e.message : "That didn't save.",
      }));
    } finally {
      setBusy(null);
      setConfirmAll(false);
    }
  }

  return (
    <section aria-label="Posts">
      <div className={p.top}>
        <span className={p.count}>
          {upcoming.length === 0
            ? "No posts lined up."
            : waiting.length
              ? `${waiting.length} post${waiting.length === 1 ? "" : "s"} need${waiting.length === 1 ? "s" : ""} your OK.`
              : stuck.length
                ? `${stuck.length} post${stuck.length === 1 ? " was" : "s were"} held back: see below.`
                : "Every post lined up has an answer."}
        </span>
        {waiting.length > 1 && !confirmAll && (
          <button
            type="button"
            className={p.no}
            disabled={!!busy}
            onClick={() => setConfirmAll(true)}
          >
            OK all {waiting.length}
          </button>
        )}
      </div>
      {confirmAll && (
        <div className={p.confirm} role="alertdialog" aria-label="OK all">
          <span>
            OK all {waiting.length}? Each goes out on its own day at 6 pm. You
            can still take any one back before its day.
          </span>
          <button
            type="button"
            className={p.ok}
            disabled={!!busy}
            onClick={() =>
              answer(
                waiting.map((x) => x.id),
                "approve",
              )
            }
          >
            Yes, OK all
          </button>
          <button
            type="button"
            className={p.no}
            disabled={!!busy}
            onClick={() => setConfirmAll(false)}
          >
            Cancel
          </button>
        </div>
      )}
      {errors.all && <p className={p.error}>{errors.all}</p>}

      <ul className={p.list}>
        {upcoming.map((post) => (
          <Card
            key={post.id + (post._rev ?? "")}
            post={post}
            today={today}
            busy={busy === post.id || busy === "all"}
            error={errors[post.id]}
            onAnswer={(action, extra) => answer([post.id], action, extra)}
          />
        ))}
      </ul>

      {gone.length > 0 && (
        <>
          <h3 className={p.count} style={{ margin: "22px 0 8px" }}>
            Gone out
          </h3>
          <ul className={p.doneList}>
            {gone.map((x) => (
              <li key={x.id}>
                <strong>{dayName(x.date)}</strong> {x.title}
                {x.fbResult?.url && (
                  <a href={x.fbResult.url} target="_blank" rel="noreferrer">
                    Facebook
                  </a>
                )}
                {x.igResult?.url && (
                  <a href={x.igResult.url} target="_blank" rel="noreferrer">
                    Instagram
                  </a>
                )}
                {x.status === "partial" && (
                  <span>
                    (only partly:{" "}
                    {[
                      x.fbResult?.ok ? "" : "Facebook",
                      x.igResult?.ok ? "" : "Instagram",
                    ]
                      .filter(Boolean)
                      .join(", ")}{" "}
                    failed)
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
