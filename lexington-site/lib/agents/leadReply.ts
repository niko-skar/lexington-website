import "server-only";

import { randomUUID } from "node:crypto";

import { Resend } from "resend";

import { claudeConfigured, writeWithClaude } from "@/lib/ai/claude";
import { addDaysISO, firstName, todayISO } from "@/lib/crm";
import { leadReplyEmailHtml } from "@/lib/email/templates";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { answeredAnotherWay } from "@/lib/crmReplies";
import { client } from "@/lib/sanity/client";
import type { Lead, ReplyDraft } from "@/lib/sanity/crmTypes";
import { emailPriceList, makePriceList } from "@/lib/priceList/send";
import { siteSettingsQuery } from "@/lib/sanity/queries";
import type { SiteSettings } from "@/lib/sanity/types";

import { loadFactPack } from "./facts";
import { factCheck } from "./factcheck";
import { priceListOnlyBudget, type FormAnswer } from "./leadAlertCore";
import {
  LEAD_REPLY_SCHEMA,
  LEAD_REPLY_SYSTEM,
  autoReplyModeOf,
  detectWanted,
  leadPrompt,
  mayAutoReply,
  pickUnits,
  templateReply,
  type AutoReplyLead,
  type AutoReplyMode,
  type LeadChannel,
  type LeadContext,
  type LeadReplyOut,
} from "./leadReplyCore";

/**
 * THE LEAD RESPONDER. When someone enquires (the website form, a Facebook or
 * Instagram lead form), it writes a first reply within a minute or so, from the
 * live unit list and the current offer only, and puts it on the prospect's page
 * in the CRM as "Suggested reply": Niko reads it, changes what he likes, and
 * presses Send email (or opens it in WhatsApp). Every suggested reply has been
 * through the fact check; what it found is shown as "check before sending".
 *
 * Sending by itself, without Niko, happens only when LEAD_AUTO_REPLY is set in
 * Vercel: "facebook" (on since 20 Nov 2026) for a Facebook / Instagram lead form
 * entry whose form didn't open a chat, "1" for every enquiry. Even then only for a
 * reply the fact check passed, to a new enquiry with an email address who isn't in
 * a chat with the assistant (mayAutoReply in leadReplyCore.ts).
 */

const newKey = () => randomUUID().replace(/-/g, "").slice(0, 12);

const LEAD_FIELDS = `{ _id, _createdAt, name, email, phone, source, stage, interest, unitNumber, tasks, notes, replyWanted, replyDraft, formAnswers }`;

function channelOf(source: string | undefined): LeadChannel {
  if (source === "website") return "website";
  if (source === "meta_ads") return "facebook";
  return "manual";
}

function contextOf(lead: Lead, message?: string): LeadContext {
  const history = [...(lead.notes ?? [])]
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-6)
    .map((n) => `${n.at.slice(0, 10)}: ${n.text.slice(0, 700)}`);
  return {
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    channel: channelOf(lead.source),
    interest: lead.interest,
    unitNumber: lead.unitNumber,
    message: message?.trim() || undefined,
    answers: lead.formAnswers?.map((a) => ({ question: a.question, answer: a.answer })),
    history,
  };
}

/**
 * Writes a suggested reply for one prospect and saves it on them. `message` is what
 * they wrote, when it is known on its own (their timeline is used either way).
 * Returns the draft, or null when the prospect can't be found. Never throws.
 */
export async function draftReply(leadId: string, opts: { message?: string } = {}): Promise<ReplyDraft | null> {
  try {
    const buyers = getBuyersClient();
    const lead = await buyers.fetch<Lead | null>(`*[_type == "lead" && _id == $id][0]${LEAD_FIELDS}`, { id: leadId });
    if (!lead) return null;

    const pack = await loadFactPack();
    const ctx = contextOf(lead, opts.message);
    const picks = pickUnits(pack, detectWanted(ctx, pack));

    let draft: ReplyDraft;
    let note: string | undefined;
    const written = claudeConfigured()
      ? await writeWithClaude<LeadReplyOut>({
          system: LEAD_REPLY_SYSTEM,
          content: [{ type: "text", text: leadPrompt(pack, ctx, picks) }],
          schema: LEAD_REPLY_SCHEMA,
          effort: "medium",
          purpose: "lead reply",
        })
      : null;

    if (written?.ok && written.value.email_body.trim()) {
      const out = written.value;
      draft = {
        createdAt: new Date().toISOString(),
        writer: "claude",
        subject: out.email_subject.trim().slice(0, 160),
        body: out.email_body.trim().slice(0, 6000),
        whatsapp: out.whatsapp_text.trim().slice(0, 1500),
        temperature: out.temperature,
        temperatureReason: out.temperature_reason.trim().slice(0, 300),
        warnings: out.needs_owner.filter((q) => q.trim()).map((q) => `Only you can answer: ${q.trim()}`),
        // The units Claude actually put in the reply (it may choose better ones than the suggestions).
        units: pack.units
          .filter((u) => new RegExp(`\\b${u.unitNumber.replace(/\s+/g, "\\s*")}\\b`, "i").test(out.email_body))
          .map((u) => u.unitNumber),
        status: "draft",
      };
    } else {
      if (written && !written.ok) note = `Claude couldn't write this one (${written.error.replace(/\.$/, "")}), so this is the standard reply.`;
      const plain = templateReply(ctx, pack, picks);
      draft = {
        createdAt: new Date().toISOString(),
        writer: "template",
        ...plain,
        warnings: [],
        units: picks.map((u) => u.unitNumber),
        status: "draft",
        ...(note && { note }),
      };
    }

    // The fact check runs on what will actually be sent, whoever wrote it. Their own words
    // (a budget they gave) may be repeated back to them.
    const theirWords = [ctx.message, ...(ctx.answers ?? []).map((a) => a.answer), ...(ctx.history ?? [])].filter(Boolean).join("\n");
    const checked = factCheck(`${draft.subject}\n${draft.body}\n${draft.whatsapp}`, pack, theirWords);
    draft.warnings = [...checked, ...draft.warnings];
    if (!lead.email && !lead.phone) draft.warnings.push("They left no email or phone number.");

    await buyers.patch(lead._id).set({ replyDraft: draft }).commit();
    return draft;
  } catch (error) {
    console.error("[lead responder] could not write a reply:", error instanceof Error ? error.message : error);
    return null;
  }
}

// ---- sending ------------------------------------------------------------------

export type SendResult = { ok: true } | { ok: false; error: string };

/** Sends the reply by email from the sales address. Never throws. */
export async function sendReplyEmail(lead: Pick<Lead, "email" | "name">, subject: string, body: string): Promise<SendResult> {
  if (!lead.email) return { ok: false, error: `${lead.name} has no email address.` };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "Email sending is not set up (RESEND_API_KEY)." };
  try {
    const settings = await client.fetch<{ contactEmail?: string; contactPhone?: string; officeAddress?: string } | null>(
      `*[_type == "siteSettings"][0]{ contactEmail, contactPhone, officeAddress }`
    );
    const contactEmail = settings?.contactEmail || "sales@lexington.com.gh";
    const result = await new Resend(apiKey).emails.send({
      from: "The Lexington <sales@lexington.com.gh>",
      to: lead.email,
      replyTo: contactEmail,
      subject,
      // The Lexington's own email look (banner, render, homes box, visit button), the words exactly as written.
      html: leadReplyEmailHtml(body, { contactEmail, contactPhone: settings?.contactPhone ?? "", officeAddress: settings?.officeAddress ?? "" }),
      text: body,
    });
    // Resend reports a refused email in `error` rather than by throwing.
    if (result.error) return { ok: false, error: `The email was refused: ${result.error.message}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The email could not be sent." };
  }
}

/**
 * The CRM side of a sent reply: the draft is marked sent (with what was really
 * sent), the "Reply to ..." step is ticked off, a new prospect moves to
 * Contacted, and a "waiting on them" step follows in three days.
 */
export async function recordReplySent(
  leadId: string,
  sent: { subject: string; body: string; via: "email" | "whatsapp" | "auto-email" }
): Promise<void> {
  const buyers = getBuyersClient();
  const lead = await buyers.fetch<Lead | null>(`*[_type == "lead" && _id == $id][0]${LEAD_FIELDS}`, { id: leadId });
  if (!lead) throw new Error("Prospect not found.");

  const now = new Date().toISOString();
  const replySteps = (lead.tasks ?? []).filter((t) => !t.done && /^reply to\b/i.test(t.text));
  const how = sent.via === "whatsapp" ? "on WhatsApp" : sent.via === "auto-email" ? "by email, automatically" : "by email";
  const followUp = {
    _key: newKey(),
    text: `Waiting for ${firstName(lead.name)} to answer our first reply`,
    due: addDaysISO(todayISO(), 3),
    waitingOn: "them",
    done: false,
    createdAt: now,
  };

  let tx = buyers
    .transaction()
    .patch(leadId, (p) => p.setIfMissing({ tasks: [], notes: [] }))
    .patch(leadId, (p) => {
      let next = p.set({
        "replyDraft.status": "sent",
        "replyDraft.sentAt": now,
        "replyDraft.sentVia": sent.via,
        "replyDraft.subject": sent.subject,
        "replyDraft.body": sent.body,
        replyWanted: false,
      });
      for (const t of replySteps) next = next.set({ [`tasks[_key=="${t._key}"].done`]: true, [`tasks[_key=="${t._key}"].doneAt`]: now });
      if ((lead.stage ?? "new") === "new") next = next.set({ stage: "contacted" });
      return next;
    })
    // One append per patch: two on the same patch overwrite each other.
    .patch(leadId, (p) =>
      p.append("notes", [
        {
          _key: newKey(),
          at: now,
          kind: "system",
          text: `First reply sent ${how}${sent.via === "whatsapp" ? "" : `: "${sent.subject}"`}`,
        },
      ])
    );
  if ((lead.stage ?? "new") === "new") {
    tx = tx.patch(leadId, (p) => p.append("notes", [{ _key: newKey(), at: now, kind: "stage", text: "Moved: New enquiry → Contacted" }]));
  }
  tx = tx.patch(leadId, (p) => p.append("tasks", [followUp]));
  await tx.commit();
}

/** Puts the suggested reply aside (Niko answered some other way). */
export async function discardReply(leadId: string): Promise<void> {
  // "I answered another way": the first-reply step closes as well (19 Nov 2026; it used to stay "waiting").
  await answeredAnotherWay(leadId);
}

// ---- the automatic part ---------------------------------------------------------

export function autoReplyMode(): AutoReplyMode {
  return autoReplyModeOf(process.env.LEAD_AUTO_REPLY);
}

/**
 * A new enquiry has just been saved: write the suggested reply, and send it by itself
 * only when automatic replies are switched on for this kind of enquiry and nothing
 * needs checking. Never throws.
 */
export async function respondToNewLead(leadId: string, opts: { message?: string } = {}): Promise<ReplyDraft | null> {
  // A lead form budget below every home: the price list, and nothing else (below).
  if (await priceListInstead(leadId)) return null;
  const draft = await draftReply(leadId, opts);
  const mode = autoReplyMode();
  if (!draft || mode === "off") return draft;
  try {
    // Read again just before sending: a chat, or a reply of Niko's, may have come in while it was being written.
    const lead = await getBuyersClient().fetch<(AutoReplyLead & { name: string }) | null>(
      `*[_type == "lead" && _id == $id][0]{ email, name, stage, replyWanted, metaLeadId, metaInboxUrl, chatThread }`,
      { id: leadId }
    );
    if (!lead?.email || !mayAutoReply(lead, draft, mode)) return draft;
    const sent = await sendReplyEmail({ email: lead.email, name: lead.name }, draft.subject, draft.body);
    if (sent.ok) {
      await recordReplySent(leadId, { subject: draft.subject, body: draft.body, via: "auto-email" });
      return { ...draft, status: "sent", sentVia: "auto-email" };
    }
    console.error("[lead responder] automatic reply not sent:", sent.error);
  } catch (error) {
    console.error("[lead responder] automatic reply failed:", error instanceof Error ? error.message : error);
  }
  return draft;
}

/**
 * A lead form entry whose budget is below every home ("$50,000 to $70,000": priceListOnlyBudget) gets today's price list
 * by email, with the PDF, and nothing else: no written reply, no WhatsApp, no follow-up step (Niko, 14 Dec 2026: "make a
 * lower budget that skips the messages, like 50k to 70k just sends them the price list. to weed out those that always
 * only click the lowest one"). If they write or call after it, they are answered like anyone else. Only while automatic
 * replies are on, and only for someone still New or Contacted. True when it took the lead (the email went, or a step to
 * send it by hand was left); false when the usual reply should be written. Never throws.
 */
async function priceListInstead(leadId: string): Promise<boolean> {
  if (autoReplyMode() === "off") return false;
  const buyers = getBuyersClient();
  type Entry = { _rev: string; name: string; email?: string; stage?: string; metaLeadId?: string; formAnswers?: FormAnswer[]; tasks?: Lead["tasks"] };
  let lead: Entry | null;
  try {
    lead = await buyers.fetch<Entry | null>(`*[_type == "lead" && _id == $id][0]{ _rev, name, email, stage, metaLeadId, formAnswers, tasks }`, { id: leadId });
  } catch (error) {
    console.error("[lead responder] could not read the prospect for the price list rule:", error instanceof Error ? error.message : error);
    return false;
  }
  const budget = lead?.metaLeadId ? priceListOnlyBudget(lead.formAnswers) : "";
  const stage = lead?.stage ?? "new";
  if (!lead || !budget || (stage !== "new" && stage !== "contacted")) return false;

  // Taken first, so no other run can send it twice: from here on this prospect gets no written reply.
  const at = new Date().toISOString();
  try {
    await buyers.patch(leadId).ifRevisionId(lead._rev).set({ replyWanted: false, priceListOnly: { at, budget } }).commit();
  } catch (error) {
    // Changed meanwhile (or Sanity is down): nothing was sent; the next run looks again.
    console.error("[lead responder] price list rule: the prospect changed or could not be saved:", error instanceof Error ? error.message : error);
    return true;
  }

  const email = lead.email?.includes("@") ? lead.email.trim() : "";
  let sent: { ok: true } | { ok: false; error: string };
  try {
    const [settings, made] = await Promise.all([client.fetch<SiteSettings>(siteSettingsQuery), makePriceList()]);
    sent = !email
      ? { ok: false, error: "no email address on the form" }
      : !made
        ? { ok: false, error: "the price list could not be made" }
        : await emailPriceList({ name: lead.name, email, made, settings });
  } catch (error) {
    sent = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  const first = firstName(lead.name);
  const replySteps = (lead.tasks ?? []).filter((t) => !t.done && /^reply to\b/i.test(t.text));
  const note = sent.ok
    ? `Budget "${budget}" is below every home, so they were emailed today's price list (with the PDF) and nothing else: no written reply, no WhatsApp, no follow-ups. If they write back, answer them as usual.`
    : `Budget "${budget}" is below every home: price list only. The email did NOT go out (${sent.error.slice(0, 160)}): a step to send it by hand was added.`;
  try {
    let tx = buyers
      .transaction()
      .patch(leadId, (p) => p.setIfMissing({ tasks: [], notes: [] }))
      .patch(leadId, (p) => {
        let next = p.set({ priceListOnly: { at, budget, emailed: sent.ok, ...(!sent.ok && { error: sent.error.slice(0, 200) }) } });
        for (const t of replySteps) next = next.set({ [`tasks[_key=="${t._key}"].done`]: true, [`tasks[_key=="${t._key}"].doneAt`]: at });
        if (sent.ok && stage === "new") next = next.set({ stage: "contacted" });
        return next;
      })
      // One append per patch: two on the same patch overwrite each other.
      .patch(leadId, (p) => p.append("notes", [{ _key: newKey(), at, kind: "system", text: note }]));
    if (sent.ok && stage === "new") {
      tx = tx.patch(leadId, (p) => p.append("notes", [{ _key: newKey(), at, kind: "stage", text: "Moved: New enquiry → Contacted" }]));
    }
    if (!sent.ok) {
      const step = { _key: newKey(), text: `Email ${first} the price list (it could not go by itself)`, due: todayISO(), waitingOn: "me", done: false, createdAt: at };
      tx = tx.patch(leadId, (p) => p.append("tasks", [step]));
    }
    await tx.commit();
  } catch (error) {
    console.error("[lead responder] the price list went, but the prospect could not be updated:", error instanceof Error ? error.message : error);
  }
  return true;
}

/**
 * The safety net, run by the every-10-minutes job: any recent enquiry that should
 * have a suggested reply but has none (the first try failed, or it came in some
 * other way) gets one now. A few per run, oldest first.
 */
export async function draftMissingReplies(max = 3): Promise<string[]> {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const waiting = await getBuyersClient().fetch<Array<{ _id: string }>>(
    `*[_type == "lead" && replyWanted == true && !defined(replyDraft) && _createdAt > $since] | order(_createdAt asc)[0...$max]{ _id }`,
    { since, max }
  );
  const done: string[] = [];
  for (const { _id } of waiting) {
    const draft = await respondToNewLead(_id);
    if (draft) done.push(_id);
  }
  return done;
}
