import "server-only";

import { Resend } from "resend";

import { firstName } from "@/lib/crm";
import { priceListEmail } from "@/lib/email/templates";
import { formatUSD, whatsappNumberOf, whatsappUrl } from "@/lib/format";
import { priceListFileName, type PriceListData } from "@/lib/priceList/data";
import { loadPriceList } from "@/lib/priceList/load";
import { buildPriceListPdf } from "@/lib/priceList/pdf";
import type { SiteSettings } from "@/lib/sanity/types";

// The price list email, in one place (14 Dec 2026): what a visitor gets after asking for it on the website
// (lib/actions/priceList.ts), and all that a lead form entry with a budget below the cheapest home gets
// (lib/agents/leadReply.ts; Niko: "make a lower budget that skips the messages, like 50k to 70k just sends them the price
// list"). Today's prices, made from the live data, with the PDF attached.

export const PRICE_LIST_FROM = "The Lexington <sales@lexington.com.gh>";

export interface MadePriceList {
  data: PriceListData;
  pdf: Awaited<ReturnType<typeof buildPriceListPdf>>;
}

/** Today's price list from the live data, and its PDF; null when it can't be made (logged). Never throws. */
export async function makePriceList(): Promise<MadePriceList | null> {
  try {
    const data = await loadPriceList();
    return { data, pdf: await buildPriceListPdf(data) };
  } catch (error) {
    console.error("[price list] could not be made:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** Each kind of home in a line for the email: "Studios", "from $76,800", "9 available". */
export function kindsAtAGlance(data: PriceListData) {
  return data.kinds
    .filter((k) => k.available > 0)
    .map((k) => ({ label: k.label, from: k.from !== null ? `from ${formatUSD(k.from)}${data.vatSuffix}` : "", available: `${k.available} available` }));
}

/** Emails today's price list to one person, the PDF attached. Never throws. */
export async function emailPriceList(opts: {
  name: string;
  email: string;
  made: MadePriceList;
  settings: SiteSettings;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY is not set: the price list can't be emailed.");
    return { ok: false, error: "the email service isn't set up (RESEND_API_KEY)" };
  }
  const { name, email, made, settings } = opts;
  try {
    const mail = priceListEmail({
      name,
      kinds: kindsAtAGlance(made.data),
      offerLine: made.data.offer ? `${made.data.offer.headline}: ${made.data.offer.detail}` : "",
      vatOn: made.data.vatOn,
      links: { residences: made.data.links.residences, visit: made.data.links.visit },
      whatsappHref: whatsappUrl(whatsappNumberOf(settings), `Hi, I'm ${firstName(name)}. I've just received your price list.`),
      siteSettings: settings,
    });
    const result = await new Resend(apiKey).emails.send({
      from: PRICE_LIST_FROM,
      to: email,
      replyTo: settings.contactEmail,
      subject: mail.subject,
      html: mail.html,
      attachments: [{ filename: priceListFileName(made.data.issuedOn), content: Buffer.from(made.pdf).toString("base64") }],
    });
    if (result.error) {
      console.error("[price list] Resend refused the email:", result.error);
      return { ok: false, error: `the email service refused it (${result.error.message})` };
    }
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[price list] the email could not be sent:", message);
    return { ok: false, error: message };
  }
}
