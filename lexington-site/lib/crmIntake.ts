import "server-only";
import { randomUUID } from "node:crypto";

import { addDaysISO, firstName, todayISO } from "@/lib/crm";
import { samePerson } from "@/lib/crmMatch";
import { closeIfChatAnswered } from "@/lib/crmReplies";
import { internationalDigits } from "@/lib/format";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { leadByEmailQuery } from "@/lib/sanity/crmQueries";

const newKey = () => randomUUID().replace(/-/g, "").slice(0, 12);

interface WebsiteEnquiry {
  name: string;
  email: string;
  phone: string;
  unit: string;
  message: string;
}

// Saves a website enquiry as a prospect (or adds to the existing one with the
// same email) and returns its id for the "Open in CRM" link. Never throws: a
// problem here must not stop the enquiry email from going out.
export async function saveWebsiteLead(input: WebsiteEnquiry): Promise<string | null> {
  try {
    const client = getBuyersClient();
    const name = input.name.slice(0, 120);
    const email = input.email.toLowerCase().slice(0, 160);
    const phone = input.phone.slice(0, 40);
    const unit = input.unit.slice(0, 120);
    const message = input.message.slice(0, 2000);
    const now = new Date().toISOString();

    const what = unit ? ` about ${unit}` : "";
    const said = message ? `: ${message}` : " (no message)";

    const existing = await client.fetch<{ _id: string; stage?: string } | null>(leadByEmailQuery, { email });

    if (existing) {
      const task = {
        _key: newKey(),
        text: `Reply to ${firstName(name)}'s new enquiry`,
        due: todayISO(),
        waitingOn: "me",
        done: false,
        createdAt: now,
      };
      const entry = { _key: newKey(), at: now, kind: "system", text: `Enquired again on the website${what}${said}` };

      await client
        .transaction()
        .patch(existing._id, (p) => p.setIfMissing({ tasks: [], notes: [] }))
        // One append per patch: two on the same patch overwrite each other and only the last is kept.
        .patch(existing._id, (p) => p.append("tasks", [task]))
        .patch(existing._id, (p) => {
          // A new enquiry wants a new suggested reply (the old one, sent or not, is in the timeline).
          const next = p.append("notes", [entry]).set({ replyWanted: true }).unset(["replyDraft"]);
          // Someone written off who comes back is a live prospect again.
          return existing.stage === "lost" ? next.set({ stage: "new" }).unset(["lostReason"]) : next;
        })
        .commit();
      return existing._id;
    }

    const doc = await client.create({
      _type: "lead",
      name,
      email,
      ...(phone && { phone }),
      source: "website",
      stage: "new",
      ...(unit && { interest: unit }),
      paymentPreference: "undecided",
      // The lead responder writes a suggested first reply for it (lib/agents/leadReply.ts).
      replyWanted: true,
      tasks: [
        {
          _key: newKey(),
          text: `Reply to ${firstName(name)}'s enquiry`,
          due: todayISO(),
          waitingOn: "me",
          done: false,
          createdAt: now,
        },
      ],
      notes: [{ _key: newKey(), at: now, kind: "system", text: `Website enquiry${what}${said}` }],
    });
    return doc._id;
  } catch (err) {
    console.error("Could not save the website enquiry to the CRM:", err);
    return null;
  }
}

// ---- reservation requests (the "Reserve a residence" flow) ----------------

export interface ReservationLead {
  name: string;
  email: string;
  phone: string;
  /** What to show as "what they asked about", e.g. "Reservation: One Bedroom, unit 205B". */
  interest: string;
  /** A unit number, or "" when they only picked a type. */
  unitNumber: string;
  /** One of the CRM's payment keys (cash / plan / mortgage / undecided). */
  paymentPreference: string;
  /** Used only when this is a brand-new prospect. */
  source: string;
  /** Everything they answered, written out for the notes timeline. */
  summary: string;
  /** The first things Niko has to do (and wait for). */
  tasks: Array<{ text: string; dueInDays: number; waitingOn: "me" | "them" }>;
}

const DAY_MS = 86_400_000;

// How many reservation requests this address has made in the last day. Used to
// stop the same inbox being sent the form again and again. Never throws: if the
// CRM can't be read the request goes ahead (the per-connection limit still applies).
export async function countRecentReservationRequests(emailInput: string): Promise<number> {
  try {
    const email = emailInput.toLowerCase().slice(0, 160);
    const lead = await getBuyersClient().fetch<{ notes?: Array<{ at?: string; text?: string }> } | null>(
      `*[_type == "lead" && lower(email) == $email][0]{ notes }`,
      { email }
    );
    const since = Date.now() - DAY_MS;
    return (lead?.notes ?? []).filter(
      (n) => n.text?.startsWith("Reservation request") && n.at && new Date(n.at).getTime() > since
    ).length;
  } catch (err) {
    console.error("Could not count recent reservation requests:", err);
    return 0;
  }
}

// Saves a reservation request as a prospect (or adds to the existing one with the
// same email) and returns its id. Never throws: a problem here must not stop the
// reservation form being sent.
export async function saveReservationLead(input: ReservationLead): Promise<string | null> {
  try {
    const client = getBuyersClient();
    const name = input.name.slice(0, 120);
    const email = input.email.toLowerCase().slice(0, 160);
    const phone = input.phone.slice(0, 40);
    const now = new Date().toISOString();
    const today = todayISO();

    const tasks = input.tasks.map((t) => ({
      _key: newKey(),
      text: t.text.slice(0, 200),
      due: addDaysISO(today, t.dueInDays),
      waitingOn: t.waitingOn,
      done: false,
      createdAt: now,
    }));
    const entry = { _key: newKey(), at: now, kind: "system" as const, text: input.summary.slice(0, 3000) };

    const existing = await client.fetch<{ _id: string; stage?: string; paymentPreference?: string } | null>(
      `*[_type == "lead" && lower(email) == $email][0]{ _id, stage, paymentPreference }`,
      { email }
    );

    if (existing) {
      const wantsPayment = input.paymentPreference && input.paymentPreference !== "undecided";
      await client
        .transaction()
        .patch(existing._id, (p) => p.setIfMissing({ tasks: [], notes: [] }))
        // One append per patch (see saveWebsiteLead).
        .patch(existing._id, (p) => p.append("tasks", tasks))
        .patch(existing._id, (p) => {
          let next = p.append("notes", [entry]).setIfMissing({ phone }).set({ interest: input.interest.slice(0, 120) });
          if (input.unitNumber) next = next.set({ unitNumber: input.unitNumber.slice(0, 20) });
          if (wantsPayment && (!existing.paymentPreference || existing.paymentPreference === "undecided")) {
            next = next.set({ paymentPreference: input.paymentPreference });
          }
          // Someone written off who comes back is a live prospect again.
          return existing.stage === "lost" ? next.set({ stage: "new" }).unset(["lostReason"]) : next;
        })
        .commit();
      return existing._id;
    }

    const doc = await client.create({
      _type: "lead",
      name,
      email,
      ...(phone && { phone }),
      source: input.source,
      stage: "new",
      interest: input.interest.slice(0, 120),
      ...(input.unitNumber && { unitNumber: input.unitNumber.slice(0, 20) }),
      paymentPreference: input.paymentPreference,
      tasks,
      notes: [entry],
    });
    return doc._id;
  } catch (err) {
    console.error("Could not save the reservation request to the CRM:", err);
    return null;
  }
}

// Adds a line to a prospect's timeline, and optionally one more task. Never throws.
export async function noteOnLead(
  leadId: string,
  text: string,
  task?: { text: string; dueInDays: number; waitingOn: "me" | "them" }
) {
  try {
    const now = new Date().toISOString();
    const entry = { _key: newKey(), at: now, kind: "system" as const, text: text.slice(0, 600) };
    const tx = getBuyersClient()
      .transaction()
      .patch(leadId, (p) => p.setIfMissing({ tasks: [], notes: [] }))
      // One append per patch (see saveWebsiteLead).
      .patch(leadId, (p) => p.append("notes", [entry]));
    await (task
      ? tx.patch(leadId, (p) =>
          p.append("tasks", [
            {
              _key: newKey(),
              text: task.text.slice(0, 200),
              due: addDaysISO(todayISO(), task.dueInDays),
              waitingOn: task.waitingOn,
              done: false,
              createdAt: now,
            },
          ])
        )
      : tx
    ).commit();
  } catch (err) {
    console.error("Could not add a note to the prospect:", err);
  }
}

// ---- Facebook / Instagram lead forms ----------------------------------------

export interface MetaFormLead {
  /** Meta's id for this form entry: a prospect is never added twice for one entry. */
  metaLeadId: string;
  createdAt: string;
  name: string;
  email: string;
  phone: string;
  formName: string;
  adName: string;
  /** The campaign and ad set the entry came from (empty when Meta doesn't say). */
  campaignId?: string;
  adsetId?: string;
  adId?: string;
  /** Where it was filled in: "fb" (Facebook) or "ig" (Instagram). */
  platform?: "fb" | "ig";
  /** Meta's link to the Messenger chat the form opened, if it opened one. */
  inboxUrl?: string;
  /** Every other question on the form, as asked. */
  answers: Array<{ question: string; answer: string }>;
}

const digitsOf = (phone: string) => internationalDigits(phone).replace(/\D/g, "");
/** The person's Messenger id in Meta's link to the chat a lead form opened (business.facebook.com/latest/<id>?...). */
const chatPsid = (inboxUrl?: string) => /business\.facebook\.com\/latest\/(\d+)/.exec(inboxUrl ?? "")?.[1];

/**
 * Saves a lead form entry as a prospect: a new one, or the person already in the CRM
 * with the same email or phone number. Returns the prospect's id and whether it is
 * new, "exists" when this entry was saved before, or null when it could not be saved
 * (it is then tried again on the next look). Never throws.
 */
export async function saveMetaLead(input: MetaFormLead): Promise<{ id: string; isNew: boolean } | "exists" | null> {
  try {
    const client = getBuyersClient();
    const already = await client.fetch<string | null>(`*[_type == "lead" && metaLeadId == $id][0]._id`, { id: input.metaLeadId });
    if (already) return "exists";

    const name = (input.name || "Facebook lead").slice(0, 120);
    const email = input.email.toLowerCase().slice(0, 160);
    const phone = input.phone.slice(0, 40);
    const now = new Date().toISOString();
    const answers = input.answers.slice(0, 20).map((a) => ({
      _key: newKey(),
      question: a.question.slice(0, 200),
      answer: a.answer.slice(0, 300),
    }));
    const where = [input.formName && `form "${input.formName}"`, input.adName && `ad "${input.adName}"`].filter(Boolean).join(", ");
    const fromAd = {
      ...(input.campaignId && { metaCampaignId: input.campaignId }),
      ...(input.adsetId && { metaAdsetId: input.adsetId }),
      ...(input.adId && { metaAdId: input.adId }),
      ...(input.platform && { metaPlatform: input.platform }),
      ...(input.inboxUrl && { metaInboxUrl: input.inboxUrl }),
    };
    const said = answers.length ? `: ${answers.map((a) => `${a.question}: ${a.answer}`).join("; ")}` : "";
    const entry = { _key: newKey(), at: now, kind: "system" as const, text: `Facebook / Instagram lead form${where ? ` (${where})` : ""}${said}`.slice(0, 3000) };
    const task = { _key: newKey(), text: `Reply to ${firstName(name)} (Facebook lead form)`, due: todayISO(), waitingOn: "me", done: false, createdAt: now };

    // Only a question about which home (not "what will the home be for?").
    const unitAnswer = answers.find((a) => /\bunits?\b|apartment|bedroom|type of home|interested in/i.test(a.question))?.answer;
    const payAnswer = answers.find((a) => /pay|plan|finance|cash/i.test(`${a.question} ${a.answer}`))?.answer ?? "";
    const payment = /mortgage/i.test(payAnswer) ? "mortgage" : /plan|instal/i.test(payAnswer) ? "plan" : /full|cash/i.test(payAnswer) ? "cash" : "undecided";

    // The same person already in the CRM: by email, else by phone number.
    let existing: { _id: string; stage?: string } | null = null;
    if (email) existing = await client.fetch(`*[_type == "lead" && lower(email) == $email][0]{ _id, stage }`, { email });
    if (!existing && phone && digitsOf(phone).length >= 9) {
      const withPhones = await client.fetch<Array<{ _id: string; stage?: string; phone: string }>>(
        `*[_type == "lead" && defined(phone)]{ _id, stage, phone }`
      );
      existing = withPhones.find((l) => digitsOf(l.phone) === digitsOf(phone)) ?? null;
    }

    if (existing) {
      await client
        .transaction()
        .patch(existing._id, (p) => p.setIfMissing({ tasks: [], notes: [] }))
        // One append per patch (see saveWebsiteLead).
        .patch(existing._id, (p) => p.append("tasks", [task]))
        .patch(existing._id, (p) => {
          let next = p
            .append("notes", [entry])
            .set({ replyWanted: true, metaLeadId: input.metaLeadId, formAnswers: answers, ...fromAd })
            // A new entry is judged afresh, its budget too (the price list rule, lib/agents/leadReply.ts).
            .unset(["replyDraft", "priceListOnly"]);
          if (email) next = next.setIfMissing({ email });
          if (phone) next = next.setIfMissing({ phone });
          return existing!.stage === "lost" ? next.set({ stage: "new" }).unset(["lostReason"]) : next;
        })
        .commit();
      await closeIfChatAnswered(existing._id, chatPsid(input.inboxUrl));
      return { id: existing._id, isNew: false };
    }

    const doc = await client.create({
      _type: "lead",
      name,
      ...(email && { email }),
      ...(phone && { phone }),
      source: "meta_ads",
      stage: "new",
      ...(unitAnswer && { interest: unitAnswer.slice(0, 120) }),
      paymentPreference: payment,
      replyWanted: true,
      metaLeadId: input.metaLeadId,
      ...fromAd,
      formAnswers: answers,
      tasks: [task],
      notes: [entry],
    });
    await closeIfChatAnswered(doc._id, chatPsid(input.inboxUrl));
    return { id: doc._id, isNew: true };
  } catch (err) {
    console.error("Could not save the Facebook lead to the CRM:", err);
    return null;
  }
}

export interface PriceListLead {
  name: string;
  /** One of the two, as they gave it. */
  email: string;
  phone: string;
  /** Used only when this is a brand-new prospect (website, meta_ads, google_ads). */
  source: string;
  /** The advert's tag they came with (utm_source), kept on a new prospect. */
  adSource: string;
  /** The line for their timeline: what they asked for and what was sent. */
  note: string;
  task: { text: string; dueInDays: number; waitingOn: "me" | "them" };
}

/**
 * Someone who asked for the price list on the website (25 Nov 2026): the same person's record if there is one (by
 * email, else by phone: lib/crmMatch.ts), else a new prospect, with the request in the timeline and a step to follow
 * up. Answers the record's id, or null. Never throws: the price list must go out whatever happens here.
 */
export async function savePriceListLead(input: PriceListLead): Promise<string | null> {
  try {
    const client = getBuyersClient();
    const now = new Date().toISOString();
    const email = input.email.trim().toLowerCase().slice(0, 160);
    const phone = input.phone.trim().slice(0, 40);
    const task = {
      _key: newKey(),
      text: input.task.text.slice(0, 200),
      due: addDaysISO(todayISO(), input.task.dueInDays),
      waitingOn: input.task.waitingOn,
      done: false,
      createdAt: now,
    };
    const entry = { _key: newKey(), at: now, kind: "system" as const, text: input.note.slice(0, 1000) };
    const existingId = await samePerson(email, phone);
    if (existingId) {
      const existing = await client.fetch<{ stage?: string; email?: string; phone?: string } | null>(`*[_id == $id][0]{ stage, email, phone }`, { id: existingId });
      if (existing) {
        await client
          .transaction()
          .patch(existingId, (p) => p.setIfMissing({ tasks: [], notes: [] }))
          // One append per patch (see saveWebsiteLead).
          .patch(existingId, (p) => p.append("tasks", [task]))
          .patch(existingId, (p) => {
            let next = p.append("notes", [entry]);
            if (!existing.email && email) next = next.set({ email });
            if (!existing.phone && phone) next = next.set({ phone });
            // Someone written off who comes back is a live prospect again.
            return existing.stage === "lost" ? next.set({ stage: "new" }).unset(["lostReason"]) : next;
          })
          .commit();
        return existingId;
      }
    }
    const doc = await client.create({
      _type: "lead",
      name: input.name.trim().slice(0, 120),
      ...(email && { email }),
      ...(phone && { phone }),
      source: input.source,
      ...(input.adSource && { adSource: input.adSource.slice(0, 40) }),
      stage: "new",
      interest: "Price list",
      paymentPreference: "undecided",
      tasks: [task],
      notes: [entry],
    });
    return doc._id;
  } catch (err) {
    console.error("Could not save the price list request to the CRM:", err);
    return null;
  }
}
