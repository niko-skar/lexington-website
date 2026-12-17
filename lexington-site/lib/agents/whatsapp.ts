import "server-only";

import { randomUUID } from "node:crypto";

import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { SITE_URL } from "@/lib/seo";

import { graphBase, startWhatsAppThread, threadIdFor } from "./chat";
import {
  DEFAULT_TEMPLATE,
  DEFAULT_TEMPLATE_LANG,
  FIRST_PICTURE_PATH,
  MAX_ATTEMPTS,
  PLAIN_TEMPLATE,
  daytimeFor,
  failureWords,
  firstWindowStart,
  greetingName,
  hasPicture,
  mayWhatsAppFirst,
  pictureTemplateRefused,
  templateRequest,
  templateWords,
  whatsAppModeOf,
  whatsAppNumber,
  whereTheyLive,
  type FirstWhatsAppLead,
  type WhatsAppStatus,
} from "./whatsappCore";

/**
 * THE FIRST WHATSAPP (Niko, 26 Nov 2026: "we can do the api ourselves ... just have to go out an get a new sim"). The
 * Lexington's own number runs on Meta's WhatsApp Cloud API. Every ten minutes (/api/cron/agents), a Facebook / Instagram
 * lead form entry from the last three days whose email reply has been decided gets one WhatsApp, the template Meta
 * approved (a picture of the building, then "Hi Ama, we received your enquiry about The Lexington Apartments, ..."), in
 * their daytime. When they answer, the chat assistant takes over as on Messenger (lib/agents/chat.ts), and Niko or the
 * team can type in the WhatsApp box on their record. The rules are in whatsappCore.ts.
 *
 * On with WHATSAPP_FIRST_MESSAGE=on, once WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TOKEN are set. WHATSAPP_TEMPLATE and
 * WHATSAPP_TEMPLATE_LANG name the template (default lexington_enquiry_photo, with the picture; lexington_enquiry_reply is
 * the words-only one, and the fallback). The words they say are kept in templateWords(): they must stay the same as the
 * templates' in WhatsApp Manager.
 */

const newKey = () => randomUUID().replace(/-/g, "").slice(0, 12);

export function whatsAppConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() && process.env.WHATSAPP_TOKEN?.trim());
}

export function firstWhatsAppOn(): boolean {
  return whatsAppModeOf(process.env.WHATSAPP_FIRST_MESSAGE) === "on" && whatsAppConfigured();
}

const template = () => process.env.WHATSAPP_TEMPLATE?.trim() || DEFAULT_TEMPLATE;
const templateLang = () => process.env.WHATSAPP_TEMPLATE_LANG?.trim() || DEFAULT_TEMPLATE_LANG;

type SendResult = { ok: true; mid: string } | { ok: false; error: string; passing: boolean };

/** The picture's full web address (WhatsApp fetches it from the live website). */
export const firstPictureUrl = () => `${SITE_URL}${FIRST_PICTURE_PATH}`;

/**
 * Sends the approved template to one number: the one with the picture of the building at its top, or, when WhatsApp
 * refuses that one (not approved yet, paused, the picture not fetched), the words-only one straight after. A passing
 * failure (Meta busy, no connection) may be tried again. `picture` is the picture's address when it went with it.
 */
export async function sendFirstTemplate(to: string, name: string | null | undefined): Promise<SendResult & { words: string; picture: string | null }> {
  const words = templateWords(greetingName(name));
  const chosen = template();
  const picture = hasPicture(chosen) ? firstPictureUrl() : null;
  const sent = await sendTemplate(to, name, chosen, picture);
  if (sent.ok || !picture || !pictureTemplateRefused(sent.error)) return { ...sent, words, picture: sent.ok ? picture : null };
  console.error(`[whatsapp] the picture template was refused (${sent.error}): sending the words-only one`);
  return { ...(await sendTemplate(to, name, PLAIN_TEMPLATE, null)), words, picture: null };
}

async function sendTemplate(to: string, name: string | null | undefined, chosen: string, picture: string | null): Promise<SendResult> {
  const first = greetingName(name);
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!phoneId || !token) return { ok: false, error: "WhatsApp isn't connected yet (WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TOKEN).", passing: false };
  try {
    const response = await fetch(`${graphBase()}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(templateRequest(to, chosen, templateLang(), first, picture)),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const out = (await response.json().catch(() => null)) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number; error_data?: { details?: string } };
    } | null;
    const mid = out?.messages?.[0]?.id;
    if (response.ok && mid) return { ok: true, mid };
    const e = out?.error;
    const error = [e?.code ? `(${e.code})` : "", e?.message ?? `Meta answered ${response.status}`, e?.error_data?.details ?? ""].filter(Boolean).join(" ");
    return { ok: false, error, passing: response.status >= 500 || response.status === 429 };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "no connection", passing: true };
  }
}

const graphError = (out: { error?: { message?: string; code?: number; error_data?: { details?: string } } } | null, status: number) =>
  [out?.error?.code ? `(${out.error.code})` : "", out?.error?.message ?? `Meta answered ${status}`, out?.error?.error_data?.details ?? ""]
    .filter(Boolean)
    .join(" ");

/** The number as Meta sees it, and whether it is switched on for the API (registered), for the Connect page. */
export async function whatsAppNumberInfo(): Promise<{ display: string; name: string; on: boolean } | null> {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!phoneId || !token) return null;
  try {
    const response = await fetch(`${graphBase()}/${phoneId}?fields=display_phone_number,verified_name,platform_type`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const out = (await response.json()) as { display_phone_number?: string; verified_name?: string; platform_type?: string };
    return { display: out.display_phone_number ?? "", name: out.verified_name ?? "", on: out.platform_type === "CLOUD_API" };
  } catch {
    return null;
  }
}

/**
 * What the website's WhatsApp key may do, in Meta's own words (its permissions, and for the WhatsApp ones which WhatsApp
 * accounts they reach), for the Connect page (26 Nov 2026: "Switch on the number" was refused with (#10) even with full
 * access to the account). Only names and ids come back, never the key.
 */
export async function whatsAppKeyScopes(): Promise<{ scopes: string[]; wabas: Record<string, string[]> } | null> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!token) return null;
  const get = (path: string) =>
    fetch(`${graphBase()}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
  try {
    const debug = await get(`/debug_token?input_token=${encodeURIComponent(token)}`);
    if (debug.ok) {
      const out = (await debug.json()) as { data?: { scopes?: string[]; granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> } };
      if (Array.isArray(out.data?.scopes)) {
        const wabas: Record<string, string[]> = {};
        for (const g of out.data.granular_scopes ?? []) if (g.scope?.startsWith("whatsapp")) wabas[g.scope] = g.target_ids ?? [];
        return { scopes: out.data.scopes, wabas };
      }
    }
    const perms = await get("/me/permissions");
    if (!perms.ok) return null;
    const out = (await perms.json()) as { data?: Array<{ permission?: string; status?: string }> };
    return { scopes: (out.data ?? []).filter((p) => p.status === "granted" && p.permission).map((p) => p.permission as string), wabas: {} };
  } catch {
    return null;
  }
}

/**
 * Switches the number on for the API (Meta's "register", 26 Nov 2026: possible only through the API, not in WhatsApp
 * Manager; Meta allows 10 tries per number in 3 days, so nothing here tries again by itself). The 6 digits become the
 * number's two-step verification PIN, or must be that PIN when it already has one. They go straight to Meta and are
 * never kept or logged.
 */
export async function registerWhatsAppNumber(pin: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const token = process.env.WHATSAPP_TOKEN?.trim();
  if (!phoneId || !token) return { ok: false, error: "WhatsApp isn't connected yet (WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TOKEN)." };
  try {
    const response = await fetch(`${graphBase()}/${phoneId}/register`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", pin }),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const out = (await response.json().catch(() => null)) as { success?: boolean; error?: { message?: string; code?: number; error_data?: { details?: string } } } | null;
    if (response.ok && out?.success) return { ok: true };
    return { ok: false, error: graphError(out, response.status) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "no connection" };
  }
}

async function note(leadId: string, text: string): Promise<void> {
  await getBuyersClient()
    .transaction()
    .patch(leadId, (p) => p.setIfMissing({ notes: [] }))
    .patch(leadId, (p) => p.append("notes", [{ _key: newKey(), at: new Date().toISOString(), kind: "system", text: text.slice(0, 3000) }]))
    .commit()
    .catch((e: Error) => console.error("[whatsapp] note not saved:", e.message));
}

type Candidate = FirstWhatsAppLead & {
  _id: string;
  _rev: string;
  name?: string;
  formAnswers?: Array<{ question?: string; answer?: string }>;
};

export interface FirstWhatsAppRun {
  sent: Array<{ id: string; name: string }>;
  failed: Array<{ id: string; name: string; why: string }>;
  /** Waiting for their daytime. */
  later: number;
}

/**
 * Sends the first WhatsApp to every prospect who should get it now (at most `max` a run). Each prospect is claimed
 * first (a change that only succeeds if nobody else changed them in between), so two runs at once never send twice.
 */
export async function sendFirstWhatsApps(nowMs = Date.now(), max = 5, onlyIds: string[] | null = null): Promise<FirstWhatsAppRun | null> {
  if (!firstWhatsAppOn()) return null;
  // A test run names its own throwaway prospects, so it can never reach a real one.
  if (onlyIds && process.env.VERCEL_ENV === "production") return null;
  const buyers = getBuyersClient();
  // Three days back, or from WHATSAPP_FIRST_SINCE for a one-off catch-up of older form entries.
  const fromMs = firstWindowStart(nowMs, process.env.WHATSAPP_FIRST_SINCE);
  const since = new Date(fromMs).toISOString();
  const found = await buyers.fetch<Candidate[]>(
    `*[_type == "lead" && defined(metaLeadId) && defined(phone) && defined(replyDraft) && !defined(chatThread) && !defined(metaInboxUrl)
       && coalesce(stage, "new") in ["new", "contacted"] && (!defined(whatsappFirst) || whatsappFirst.status == "retry") && _createdAt > $since
       && count(*[_type == "siteVisit" && leadId == ^._id]) == 0 && !defined(priceListOnly)
       && ($ids == null || _id in $ids)]
       | order(_createdAt asc)[0...25]{ _id, _rev, _createdAt, name, phone, metaLeadId, metaInboxUrl, chatThread, stage,
         "replyDraft": replyDraft{ status, sentVia }, whatsappFirst, formAnswers, priceListOnly }`,
    { since, ids: onlyIds }
  );
  const run: FirstWhatsAppRun = { sent: [], failed: [], later: 0 };
  for (const lead of found) {
    if (run.sent.length + run.failed.length >= max) break;
    if (!mayWhatsAppFirst(lead, nowMs, fromMs)) continue;
    if (!daytimeFor(whereTheyLive(lead.formAnswers), nowMs)) {
      run.later += 1;
      continue;
    }
    const to = whatsAppNumber(lead.phone);
    const name = lead.name ?? "";
    // Already writing to us on WhatsApp (they found the number themselves): their chat joins their record, nothing is sent.
    const existing = await buyers.getDocument<{ _id: string; messages?: unknown[] }>(threadIdFor("whatsapp", to));
    if (existing?.messages?.length) {
      await buyers.patch(lead._id).setIfMissing({ chatThread: existing._id }).commit().catch(() => undefined);
      continue;
    }
    const attempts = (lead.whatsappFirst?.attempts ?? 0) + 1;
    const at = new Date().toISOString();
    try {
      await buyers.patch(lead._id).ifRevisionId(lead._rev).set({ whatsappFirst: { status: "sending", at, attempts } }).commit();
    } catch {
      continue; // someone else changed them a moment ago: the next run looks again
    }
    const result = await sendFirstTemplate(to, name);
    if (result.ok) {
      const threadId = await startWhatsAppThread({ to, leadId: lead._id, name, text: result.words, mid: result.mid, at, image: result.picture });
      await buyers
        .patch(lead._id)
        .set({ whatsappFirst: { status: "sent", at, attempts, mid: result.mid, to } })
        .setIfMissing({ chatThread: threadId })
        .commit();
      const how = result.picture ? "sent by itself from The Lexington's number, with a picture of the building" : "sent by itself from The Lexington's number";
      await note(lead._id, `WhatsApp, first message (${how}): ${result.words}`);
      run.sent.push({ id: lead._id, name });
    } else {
      const again = result.passing && attempts < MAX_ATTEMPTS;
      await buyers
        .patch(lead._id)
        .set({ whatsappFirst: { status: again ? "retry" : "failed", at, attempts, error: result.error.slice(0, 300) } })
        .commit()
        .catch(() => undefined);
      if (!again) {
        const why = failureWords(result.error);
        await note(lead._id, `WhatsApp, first message NOT sent: ${why}. Call them or email them instead.`);
        run.failed.push({ id: lead._id, name, why });
      }
    }
  }
  return run;
}

/**
 * WhatsApp's delivery reports: only a failed first message changes anything (its record says why, so Niko calls or
 * emails instead). Every other report (sent, delivered, read) is ignored, so a busy chat costs no extra reads.
 */
export async function recordWhatsAppStatuses(statuses: WhatsAppStatus[]): Promise<void> {
  const failed = statuses.filter((s) => s.status === "failed");
  if (!failed.length) return;
  const buyers = getBuyersClient();
  try {
    const leads = await buyers.fetch<Array<{ _id: string; mid: string }>>(
      `*[_type == "lead" && whatsappFirst.mid in $mids]{ _id, "mid": whatsappFirst.mid }`,
      { mids: failed.map((s) => s.mid) }
    );
    for (const lead of leads) {
      const report = failed.find((s) => s.mid === lead.mid);
      const why = failureWords(report?.error);
      await buyers
        .patch(lead._id)
        .set({ "whatsappFirst.status": "failed", "whatsappFirst.error": (report?.error ?? "").slice(0, 300) })
        .commit()
        .catch(() => undefined);
      await note(lead._id, `WhatsApp, first message NOT delivered: ${why}. Call them or email them instead.`);
    }
    for (const s of failed) if (!leads.some((l) => l.mid === s.mid)) console.error(`[whatsapp] a message to ${s.to} failed: ${s.error ?? "no reason given"}`);
  } catch (error) {
    console.error("[whatsapp] delivery reports not saved:", error instanceof Error ? error.message : error);
  }
}
