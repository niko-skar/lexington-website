import "server-only";

import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { ROLLCALL_PREFIX } from "@/lib/site/ids";
import { TodoError } from "@/lib/todo/server";
import { plainName, workerName, type StoreWorker } from "./shared";

// Who takes things out of the store, picked from the roll call's workers (Niko, 18 Dec 2026: "Names need to match store
// room and employees"). A worker's record also holds their phone, MoMo, pay and ID photo: only the name, nickname and
// trade ever leave this file.

const WORKER_PREFIX = `${ROLLCALL_PREFIX}workers--`;
const KEY_RE = /^[A-Za-z0-9_.-]{1,100}$/;

type Row = { key: string; json: string };

const tidy = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

/** One worker's record as the store sees it (null: not readable, or no name). */
function toWorker({ key, json }: Row): (StoreWorker & { active: boolean }) | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  const name = tidy(data.name);
  if (!name) return null;
  return { id: key, name, nick: tidy(data.nick), trade: typeof data.trade === "string" ? data.trade : "", active: data.active !== false };
}

/** The workers still working there ("Stopped working" in the roll call leaves the list), A to Z. */
export async function storeWorkers(): Promise<StoreWorker[]> {
  const rows = await getBuyersClient().fetch<Row[]>(`*[_type == "rollcallDoc" && string::startsWith(_id, $prefix)]{ key, json }`, { prefix: WORKER_PREFIX });
  return rows
    .map(toWorker)
    .filter((w): w is StoreWorker & { active: boolean } => !!w?.active)
    .map(({ id, name, nick, trade }) => ({ id, name, nick, trade }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Who a take-out (or stock going out, or coming back) is with, as the page sent it: a worker picked from the list, by
 * their id. An app opened before the list came (18 Dec 2026) still sends a typed name: taken when it is one worker's
 * own name or nickname exactly, else they're asked to pick. Null: nobody given (where that's allowed).
 */
export async function pickedWorker(body: Record<string, unknown>, ask: string, needed: boolean): Promise<{ workerId: string; person: string } | null> {
  const id = typeof body.workerId === "string" ? body.workerId.trim() : "";
  const typed = typeof body.person === "string" ? plainName(body.person) : "";
  if (!id && !typed) {
    if (needed) throw new TodoError(400, ask);
    return null;
  }
  if (id) {
    if (!KEY_RE.test(id)) throw new TodoError(400, ask);
    const json = await getBuyersClient().fetch<string | null>(`*[_id == $id][0].json`, { id: `${WORKER_PREFIX}${id}` });
    const worker = json ? toWorker({ key: id, json }) : null;
    if (!worker?.active) throw new TodoError(400, "That name isn't on the workers list any more. Pick again.");
    return { workerId: worker.id, person: workerName(worker) };
  }
  const same = (await storeWorkers()).filter((w) => plainName(w.name) === typed || (!!w.nick && plainName(w.nick) === typed) || plainName(workerName(w)) === typed);
  if (same.length !== 1) throw new TodoError(400, `${ask} (No list? Close the app and open it again.)`);
  return { workerId: same[0].id, person: workerName(same[0]) };
}
