"use server";

import { revalidatePath } from "next/cache";

import { readLines, setLineAssistant, setUpAppLine } from "@/lib/agents/whatsappLines";
import { getAdminSession } from "@/lib/auth/session";

export type LineResult = { ok: true } | { ok: false; error: string };

const PAGE = "/admin/dashboard/connect";
const id = (v: unknown) => (typeof v === "string" && /^\d{5,25}$/.test(v.trim()) ? v.trim() : null);

/**
 * Meta's sign-up window connected Niko's own WhatsApp Business app number (the Connect page): the website sets it up
 * at once (Meta allows asking for the phone's contacts and chats only within 24 hours).
 */
export async function connectOwnNumberAction(wabaId: string, phoneId: string | null): Promise<LineResult> {
  if (!(await getAdminSession())) return { ok: false, error: "Your sign-in has run out. Sign in again, then press Finish the setup." };
  const waba = id(wabaId);
  if (!waba) return { ok: false, error: "Meta didn't send the account's number." };
  const result = await setUpAppLine(waba, id(phoneId));
  revalidatePath(PAGE);
  return result.ok ? { ok: true } : result;
}

/** "Finish the setup": tries again what didn't work after connecting (or sets up an account by its number). */
export async function finishOwnNumberAction(_prev: LineResult | null, formData: FormData): Promise<LineResult> {
  if (!(await getAdminSession())) return { ok: false, error: "Your sign-in has run out. Sign in again." };
  const { pending } = await readLines(true);
  const waba = id(formData.get("wabaId")) ?? pending?.wabaId ?? null;
  if (!waba) return { ok: false, error: "There is no connection waiting to be set up." };
  const result = await setUpAppLine(waba, waba === pending?.wabaId ? (pending.phoneId ?? null) : null);
  revalidatePath(PAGE);
  return result.ok ? { ok: true } : result;
}

/** The assistant on or off on one of the connected numbers. */
export async function setOwnNumberAssistantAction(formData: FormData): Promise<void> {
  if (!(await getAdminSession())) throw new Error("Not authorized.");
  const phoneId = id(formData.get("phoneId"));
  if (!phoneId) throw new Error("Which number?");
  await setLineAssistant(phoneId, formData.get("on") === "1");
  revalidatePath(PAGE);
}
