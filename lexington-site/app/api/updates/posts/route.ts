import { facebookCaption, instagramCaption } from "@/lib/agents/progressCore";
import {
  patchQueuePost,
  QUEUE_ID_RE,
  queueReportId,
  readQueuePost,
} from "@/lib/social/queue";
import type { QueuePost } from "@/lib/social/types";
import { errorResponse, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/updates/posts (16 Dec 2026): Niko's answer on a post waiting in the app's Site updates part.
 *   { id, action: "approve" }   OK: it goes out on its day (6 pm in Accra)
 *   { ids: [...], action: "approve" }   OK several at once
 *   { id, action: "skip" }      don't post it
 *   { id, action: "undo" }      back to waiting
 *   { id, action: "words", ig, fb }   his own words instead
 * The office only. A post that has gone out (or partly) can't be changed here. Answers { posts: [the changed posts] }.
 */
const IG_MAX = 2200; // Instagram's own limit for a caption
const FB_MAX = 5000;

export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(true, "updates");
    const body = (await request.json().catch(() => null)) as {
      id?: unknown;
      ids?: unknown;
      action?: unknown;
      ig?: unknown;
      fb?: unknown;
      title?: unknown;
      text?: unknown;
    } | null;
    if (!body) throw new TodoError(400, "Nothing was sent.");
    const action = String(body.action ?? "");
    const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).map((x) =>
      String(x ?? ""),
    );
    if (
      !ids.length ||
      ids.length > 60 ||
      !ids.every((id) => QUEUE_ID_RE.test(id))
    )
      throw new TodoError(400, "Which post?");
    if (!["approve", "skip", "undo", "words"].includes(action))
      throw new TodoError(400, "Unknown answer.");
    if (action !== "approve" && ids.length !== 1)
      throw new TodoError(400, "One post at a time.");

    const now = new Date().toISOString();
    const changed: QueuePost[] = [];
    for (const id of ids) {
      const post = await readQueuePost(id);
      if (!post) throw new TodoError(404, "That post isn't there any more.");
      if (post.status === "posted" || post.status === "partial") {
        if (ids.length > 1) continue; // (OK all: the ones that went out meanwhile are left alone)
        throw new TodoError(
          409,
          "It has already gone out, so it can't be changed here.",
        );
      }
      if (action === "approve") {
        if (post.status === "approved" && ids.length > 1) continue;
        // a post held back for a fact is only ever sent on its own, after he has read why ("Post it anyway")
        if (post.status === "held" && ids.length > 1) continue;
        changed.push(
          await patchQueuePost(
            id,
            {
              status: "approved",
              decidedBy: me.name,
              decidedAt: now,
              ...(post.status === "held" && { overrideChecks: true }),
            },
            { unset: ["heldReasons"] },
          ),
        );
      } else if (action === "skip") {
        changed.push(
          await patchQueuePost(id, {
            status: "skipped",
            decidedBy: me.name,
            decidedAt: now,
          }),
        );
      } else if (action === "undo") {
        changed.push(
          await patchQueuePost(
            id,
            { status: "waiting" },
            { unset: ["decidedBy", "decidedAt", "overrideChecks"] },
          ),
        );
      } else if (post.kind === "update") {
        // a site update: his title and words go on the website, and Facebook and Instagram are written from them
        const title = typeof body.title === "string" ? body.title.trim() : "";
        const text =
          typeof body.text === "string"
            ? body.text.replace(/\r\n/g, "\n").trim()
            : "";
        if (!title || !text)
          throw new TodoError(400, "The title and the words can't be empty.");
        if (title.length > 120 || text.length > 1200)
          throw new TodoError(400, "That's too long for the website.");
        const words = { title, text };
        changed.push(
          await patchQueuePost(id, {
            update: { ...(post.update ?? { stage: "" }), title, text },
            title,
            fb: facebookCaption(words, queueReportId(id)),
            ig: instagramCaption(words),
            wordsBy: me.name,
          }),
        );
      } else {
        const ig =
          typeof body.ig === "string"
            ? body.ig.replace(/\r\n/g, "\n").trim()
            : null;
        const fb =
          typeof body.fb === "string"
            ? body.fb.replace(/\r\n/g, "\n").trim()
            : null;
        if (!ig || !fb) throw new TodoError(400, "The words can't be empty.");
        if (ig.length > IG_MAX)
          throw new TodoError(
            400,
            `Instagram takes at most ${IG_MAX} characters (this is ${ig.length}).`,
          );
        if (fb.length > FB_MAX)
          throw new TodoError(
            400,
            `That's too long for Facebook (${fb.length} characters).`,
          );
        changed.push(await patchQueuePost(id, { ig, fb, wordsBy: me.name }));
      }
    }
    return Response.json(
      { posts: changed },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
