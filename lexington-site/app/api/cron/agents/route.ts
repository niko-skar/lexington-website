import { followUpQuietChats } from "@/lib/agents/chat";
import { leadAlertText, type FormAnswer } from "@/lib/agents/leadAlertCore";
import { draftMissingReplies } from "@/lib/agents/leadReply";
import { metaLeadsConfigured, pollMetaLeads } from "@/lib/agents/metaLeads";
import { sendFirstWhatsApps } from "@/lib/agents/whatsapp";
import { notifyOwner } from "@/lib/alerts/notify";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import type { ReplyDraft } from "@/lib/sanity/crmTypes";

// Writing a few suggested replies can take a minute or two.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Every ten minutes (vercel.json): new Facebook / Instagram lead form entries go into
 * the CRM, every recent enquiry still without a suggested reply gets one, form entries
 * whose reply is decided get their first WhatsApp from The Lexington's number (when it is
 * switched on, lib/agents/whatsapp.ts), and Niko gets an alert in the site app (a buzz on
 * his phone) about each new Facebook lead.
 * Vercel sends "Authorization: Bearer <CRON_SECRET>"; without it nothing runs.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const meta = metaLeadsConfigured() ? await pollMetaLeads() : null;
    const drafted = await draftMissingReplies(4);
    // After the replies are written (and emailed by themselves where they may be): the first WhatsApp. Never stops the run.
    const whatsapp = await sendFirstWhatsApps().catch((error: unknown) => {
      console.error("[whatsapp] first messages failed:", error instanceof Error ? error.message : error);
      return null;
    });
    // Once an hour (the run in the hour's first ten minutes): the site-visit follow-up to chats that went quiet.
    const followUps = process.env.VERCEL_ENV !== "production" || new Date().getUTCMinutes() < 10 ? await followUpQuietChats() : null;

    if (meta?.added.length) {
      const ids = meta.added.map((a) => a.id);
      const leads = await getBuyersClient().fetch<
        Array<{ _id: string; name: string; replyDraft?: ReplyDraft; formAnswers?: FormAnswer[]; priceListOnly?: { emailed?: boolean } }>
      >(
        `*[_type == "lead" && _id in $ids]{ _id, name, replyDraft, formAnswers, priceListOnly }`,
        { ids }
      );
      // One alert (and one buzz) per lead, the budget first in its title: the phone shows it before he opens anything
      // (30 Nov 2026). The alert says when the first reply went by email by itself, or he'd send a second one.
      for (const lead of leads) {
        const text = leadAlertText({
          name: lead.name,
          formAnswers: lead.formAnswers,
          reply: lead.replyDraft,
          whatsapp: whatsapp?.sent.some((s) => s.id === lead._id) ? "sent" : whatsapp?.failed.some((s) => s.id === lead._id) ? "failed" : null,
          priceListOnly: lead.priceListOnly,
        });
        await notifyOwner({
          kind: "lead",
          // A budget below every home that got its price list: in the Alerts tab, without a buzz (14 Dec 2026).
          urgent: !lead.priceListOnly?.emailed,
          title: text.title,
          lines: text.lines,
          links: [{ label: "Open their record", url: `/admin/crm/${lead._id}` }],
          tag: lead._id,
        });
      }
    }

    return Response.json({ meta, drafted, whatsapp, followUps });
  } catch (err) {
    console.error("Agents run failed:", err);
    return new Response("Agents run failed.", { status: 500 });
  }
}
