import "server-only";

import { randomUUID } from "node:crypto";

import { notifyOwner } from "@/lib/alerts/notify";
import { STAGES } from "@/lib/crm";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { QBO_VENDORS_ID, ROLLCALL_PREFIX } from "@/lib/site/ids";

import { graphBase } from "./graph";
import { knownKey, lastNine, type LineEvent, type WhatsAppLine } from "./whatsappLinesCore";

/**
 * NIKO'S OWN WHATSAPP ON THE ASSISTANT TOO (the rules are in whatsappLinesCore.ts). The numbers connected from the
 * Connect page are kept in one private document (`whatsapp.lines`); the people the assistant leaves alone on a number
 * that is also in his phone's WhatsApp Business app in another (`whatsapp.known`), as marks only, never their numbers.
 * Both live with the CRM in the private dataset. Anything unreadable stops the assistant on that number rather than let
 * it answer his contacts.
 */

const PROD = process.env.VERCEL_ENV === "production";
const LINES_ID = PROD ? "whatsapp.lines" : "whatsapp-dev.lines";
const KNOWN_ID = PROD ? "whatsapp.known" : "whatsapp-dev.known";
const newKey = () => randomUUID().replace(/-/g, "").slice(0, 12);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The stages of someone he is dealing with himself (advanced negotiations onwards): never the assistant on his own number. */
const HIS_STAGES = STAGES.filter((s) => s.tone === "won" || s.tone === "done" || s.key === "viewing" || s.key === "contract").map((s) => s.key);

interface LinesDoc {
  _id: string;
  _rev?: string;
  lines?: WhatsAppLine[];
  /** A connection Meta finished but the website couldn't set up yet (it is tried again from the Connect page). */
  pending?: { wabaId: string; phoneId?: string | null; at: string; problem: string } | null;
}

let cache: { at: number; doc: LinesDoc | null } | null = null;

async function readDoc(fresh = false): Promise<LinesDoc | null> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.doc;
  // No catch: a number that can't be looked up must not be treated as an ordinary one.
  const doc = (await getBuyersClient().getDocument<LinesDoc>(LINES_ID)) ?? null;
  cache = { at: Date.now(), doc };
  return doc;
}

/** The numbers connected from the Connect page (the original Lexington number, set in Vercel, may not be among them). */
export async function readLines(fresh = false): Promise<{ lines: WhatsAppLine[]; pending: LinesDoc["pending"] }> {
  const doc = await readDoc(fresh);
  return { lines: doc?.lines ?? [], pending: doc?.pending ?? null };
}

/** The connected number a message came to, or null for one that wasn't connected here. */
export async function lineFor(phoneId: string | null | undefined): Promise<WhatsAppLine | null> {
  if (!phoneId) return null;
  return (await readLines()).lines.find((l) => l.phoneId === phoneId) ?? null;
}

/** Changes the numbers safely (read, change, write only if nobody wrote in between). */
async function updateDoc(change: (doc: LinesDoc) => LinesDoc | null): Promise<LinesDoc> {
  const client = getBuyersClient();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = (await client.getDocument<LinesDoc>(LINES_ID)) ?? null;
    const base: LinesDoc = current ? structuredClone(current) : { _id: LINES_ID, lines: [] };
    const next = change(base);
    if (!next) return current ?? base;
    const fields = { lines: next.lines ?? [], pending: next.pending ?? null };
    try {
      if (!current) await client.create({ _id: LINES_ID, _type: "whatsappLines", ...fields });
      else await client.patch(LINES_ID).ifRevisionId(current._rev as string).set(fields).commit();
      cache = { at: Date.now(), doc: { ...next, ...fields } };
      return next;
    } catch (error) {
      const e = error as { statusCode?: number; message?: string };
      if (e.statusCode !== 409 && !/revision|already exists/i.test(e.message ?? "")) throw error;
      await sleep(200 * (attempt + 1));
    }
  }
  throw new Error("The WhatsApp numbers kept changing while they were being saved.");
}

const updateLine = (phoneId: string, change: (line: WhatsAppLine) => boolean) =>
  updateDoc((doc) => {
    const line = doc.lines?.find((l) => l.phoneId === phoneId);
    return line && change(line) ? doc : null;
  });

// ---- the people the assistant leaves alone -------------------------------------------------------------

/** Whether any of these numbers or WhatsApp user ids is one the assistant leaves alone. */
export async function isKnown(ids: Array<string | null | undefined>): Promise<boolean> {
  const marks = [...new Set(ids.filter((i): i is string => Boolean(i?.trim())).map(knownKey))];
  if (!marks.length) return false;
  const n = await getBuyersClient().fetch<number | null>(`count(*[_id == $id][0].marks[@ in $marks])`, { id: KNOWN_ID, marks });
  return (n ?? 0) > 0;
}

/** Adds people to those the assistant leaves alone. Answers how many marks were new. */
export async function addKnown(ids: Array<string | null | undefined>): Promise<number> {
  const marks = [...new Set(ids.filter((i): i is string => Boolean(i?.trim())).map(knownKey))];
  if (!marks.length) return 0;
  const client = getBuyersClient();
  const have = (await client.fetch<string[] | null>(`*[_id == $id][0].marks[@ in $marks]`, { id: KNOWN_ID, marks })) ?? [];
  const add = marks.filter((m) => !have.includes(m));
  if (!add.length) return 0;
  await client.createIfNotExists({ _id: KNOWN_ID, _type: "whatsappKnown", marks: [] });
  // Appends never clash, so the chunks of his history can arrive together; a rare double mark is harmless.
  await client.patch(KNOWN_ID).setIfMissing({ marks: [] }).append("marks", add).commit();
  return add.length;
}

/** The separate numbers in a field that may hold more than one ("024 111 2222 / 055 333 4444"). */
const numbersIn = (text: unknown): string[] =>
  String(text ?? "")
    .split(/[,;/|]|\bor\b|\band\b/i)
    .map(lastNine)
    .filter(Boolean);

/**
 * Who this is when they're on the website's own records: a buyer or someone in advanced talks with him (CRM), a worker
 * (the roll call) or a supplier (QuickBooks). The assistant never answers them on his own number. Answers null for
 * nobody known. Only asked for someone new on that number, so it reads these lists rarely.
 */
export async function knownOnRecords(phone: string): Promise<string | null> {
  const nine = lastNine(phone);
  if (!nine) return null;
  const client = getBuyersClient();
  const [leads, workers, vendors] = await Promise.all([
    client.fetch<Array<{ phone?: string }>>(
      `*[_type == "lead" && defined(phone) && (stage in $stages || defined(buyerAccountId) || defined(unitNumber))]{ phone }`,
      { stages: HIS_STAGES }
    ),
    client.fetch<Array<string | null>>(`*[_type == "rollcallDoc" && col == "workers" && string::startsWith(_id, $prefix)].json`, { prefix: ROLLCALL_PREFIX }),
    client.fetch<Array<{ phone?: string }> | null>(`*[_id == $id][0].vendors[]{ phone }`, { id: QBO_VENDORS_ID }),
  ]);
  if (leads.some((l) => numbersIn(l.phone).includes(nine))) return "a buyer or someone in talks with you";
  for (const json of workers) {
    try {
      const w = JSON.parse(json ?? "{}") as { phone?: unknown; momo?: unknown };
      if ([...numbersIn(w.phone), ...numbersIn(w.momo)].includes(nine)) return "a worker";
    } catch {
      // a record that isn't readable is skipped
    }
  }
  if ((vendors ?? []).some((v) => numbersIn(v.phone).includes(nine))) return "a supplier";
  return null;
}

// ---- what Meta sends about the numbers ----------------------------------------------------------------

/** Takes in what a webhook delivery said about the numbers (lib/agents/whatsappLinesCore.ts parseLineEvents). Never throws. */
export async function handleLineEvents(events: LineEvent[]): Promise<void> {
  for (const ev of events) {
    try {
      if (ev.kind === "known") {
        await addKnown(ev.ids);
        await updateLine(ev.phoneId, (line) => {
          line.contacts = (line.contacts ?? 0) + ev.contacts;
          line.chats = (line.chats ?? 0) + ev.chats;
          if (ev.progress !== undefined && line.history !== "declined") line.history = Math.max(typeof line.history === "number" ? line.history : 0, ev.progress);
          return true;
        });
      } else if (ev.kind === "historyDeclined") {
        await updateLine(ev.phoneId, (line) => {
          line.history = "declined";
          return true;
        });
      } else if (ev.kind === "disconnected") {
        const at = new Date().toISOString();
        await updateDoc((doc) => {
          const hit = (doc.lines ?? []).filter((l) => l.wabaId === ev.wabaId && !l.disconnectedAt);
          if (!hit.length) return null;
          for (const l of hit) {
            l.disconnectedAt = at;
            l.assistant = false;
            l.problem = ev.reason;
          }
          return doc;
        });
      } else if (ev.kind === "unseen") {
        await unseenMessage(ev);
      }
    } catch (error) {
      console.error(`[whatsapp lines] couldn't take in ${ev.kind}:`, error instanceof Error ? error.message : error);
    }
  }
}

/**
 * Someone wrote to his own number but Meta kept the message back (often the first one from an advert): when the assistant
 * answers on that number and it isn't someone he knows, he hears so, as only his phone has it. Meta usually lets the
 * next messages through; a message that does arrive meanwhile is left to the assistant.
 */
async function unseenMessage(ev: Extract<LineEvent, { kind: "unseen" }>): Promise<void> {
  const line = await lineFor(ev.phoneId);
  if (!line?.app || !line.assistant || line.disconnectedAt) return;
  if (await isKnown([ev.from])) return;
  await sleep(45_000);
  const threadId = `${PROD ? "chat" : "chat-dev"}.whatsapp.${ev.from.replace(/[^A-Za-z0-9_-]/g, "")}`;
  const since = await getBuyersClient().fetch<number>(`count(*[_id == $id][0].messages[from == "them" && at >= $at])`, { id: threadId, at: ev.at });
  if (since > 0) return;
  await notifyOwner({
    kind: "chat",
    urgent: true,
    tag: threadId,
    title: `WhatsApp: someone new wrote to ${line.display}`,
    lines: [
      `From +${ev.from}.`,
      "Meta didn't pass their first message on to the assistant (it does that with some first messages, often from an advert). Answer them in the WhatsApp Business app on your phone.",
    ],
  });
}

// ---- connecting a number from the Connect page ------------------------------------------------------------

type Graph<T> = { ok: true; value: T } | { ok: false; error: string };

async function graph<T>(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<Graph<T>> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!token) return { ok: false, error: "WHATSAPP_TOKEN isn't set in Vercel" };
  try {
    const response = await fetch(`${graphBase()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const out = (await response.json().catch(() => null)) as (T & { error?: { message?: string; error_user_msg?: string } }) | null;
    if (!response.ok || !out || out.error) return { ok: false, error: out?.error?.error_user_msg || out?.error?.message || `Meta answered ${response.status}` };
    return { ok: true, value: out };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "no answer from Meta" };
  }
}

type PhoneNumber = { id: string; display_phone_number?: string; verified_name?: string; is_on_biz_app?: boolean; platform_type?: string };

/**
 * After Meta's sign-up window connected a WhatsApp Business app number (its account id, and the number's id when Meta
 * gave it): the website's key (Lexington CRM's, WHATSAPP_TOKEN) looks the number up, has the account's messages sent
 * to the website, and asks Meta, once each, for the phone's contacts and then its chats, which Meta allows only within
 * 24 hours of connecting. The assistant stays OFF on the number until Niko switches it on. Safe to run again: what
 * was done is not done twice.
 */
export async function setUpAppLine(wabaId: string, phoneId?: string | null): Promise<{ ok: true; lines: WhatsAppLine[] } | { ok: false; error: string }> {
  if (!/^\d{5,25}$/.test(wabaId) || (phoneId && !/^\d{5,25}$/.test(phoneId))) return { ok: false, error: "Meta didn't send the account's number." };
  const fail = async (problem: string) => {
    await updateDoc((doc) => ({ ...doc, pending: { wabaId, phoneId: phoneId ?? null, at: doc.pending?.wabaId === wabaId ? doc.pending.at : new Date().toISOString(), problem } }));
    return { ok: false as const, error: problem };
  };

  const numbers = await graph<{ data?: PhoneNumber[] }>(`/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`);
  if (!numbers.ok)
    return fail(
      `The website's key can't open that WhatsApp account yet (Meta: ${numbers.error}). In Business settings, Accounts, WhatsApp accounts, give the system user Lexington CRM full control of it, then press Finish the setup.`
    );
  const found = (numbers.value.data ?? []).filter((n) => n.id && (!phoneId || n.id === phoneId));
  if (!found.length) return fail("Meta's account had no number in it yet. Wait a minute, then press Finish the setup.");

  const subscribed = await graph<{ success?: boolean }>(`/${wabaId}/subscribed_apps`, "POST");
  if (!subscribed.ok) return fail(`Meta wouldn't send that account's messages to the website (${subscribed.error}).`);

  const now = new Date().toISOString();
  let doc = await updateDoc((d) => {
    const lines = d.lines ?? [];
    for (const n of found) {
      const line = lines.find((l) => l.phoneId === n.id);
      const display = n.display_phone_number?.trim() || n.id;
      if (line) {
        Object.assign(line, { wabaId, display, name: n.verified_name ?? line.name ?? null, app: true, disconnectedAt: null, problem: null });
      } else {
        // Everything connected through this window is in a phone's WhatsApp Business app: his own chats are protected.
        lines.push({ _key: newKey(), phoneId: n.id, wabaId, display, name: n.verified_name ?? null, app: true, assistant: false, connectedAt: now });
      }
    }
    return { ...d, lines, pending: null };
  });

  // The phone's contacts, then its chats: each may be asked for once only.
  const problems: string[] = [];
  for (const n of found) {
    for (const [field, syncType] of [
      ["contactsAskedAt", "smb_app_state_sync"],
      ["historyAskedAt", "history"],
    ] as const) {
      const line = doc.lines?.find((l) => l.phoneId === n.id);
      if (!line || line[field]) continue;
      const asked = await graph<{ request_id?: string }>(`/${n.id}/smb_app_data`, "POST", { messaging_product: "whatsapp", sync_type: syncType });
      if (!asked.ok) {
        problems.push(`${syncType === "history" ? "the chats" : "the contacts"}: ${asked.error}`);
        continue;
      }
      doc = await updateDoc((d) => {
        const l = d.lines?.find((x) => x.phoneId === n.id);
        if (!l) return null;
        l[field] = new Date().toISOString();
        return d;
      });
    }
  }
  if (problems.length) {
    const problem = `Meta didn't take the request for ${problems.join("; ")}. Press Finish the setup to try again (within 24 hours of connecting).`;
    await updateDoc((d) => {
      for (const n of found) {
        const l = d.lines?.find((x) => x.phoneId === n.id);
        if (l) l.problem = problem;
      }
      return { ...d, pending: { wabaId, phoneId: phoneId ?? null, at: now, problem } };
    });
    return { ok: false, error: problem };
  }
  return { ok: true, lines: doc.lines ?? [] };
}

/** The Connect page's switch: the assistant answers new people on this number, or not. */
export async function setLineAssistant(phoneId: string, on: boolean): Promise<void> {
  await updateLine(phoneId, (line) => {
    if (line.disconnectedAt) return false;
    line.assistant = on;
    return true;
  });
}
