/**
 * The address of Meta's Graph API for the chat assistant and WhatsApp (lib/agents/chat.ts, whatsapp.ts,
 * whatsappLines.ts): META_GRAPH_VERSION picks the version, and a test copy (never the live site) may point
 * META_GRAPH_BASE at a stand-in.
 */
export function graphBase(): string {
  const version = /^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION ?? "") ? process.env.META_GRAPH_VERSION : "v23.0";
  const base =
    process.env.VERCEL_ENV !== "production" && process.env.META_GRAPH_BASE
      ? process.env.META_GRAPH_BASE.replace(/\/+$/, "")
      : "https://graph.facebook.com";
  return `${base}/${version}`;
}
