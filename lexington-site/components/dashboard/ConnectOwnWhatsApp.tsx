"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";

import { connectOwnNumberAction, finishOwnNumberAction, type LineResult } from "@/lib/actions/whatsappLines";

import styles from "./Dashboard.module.css";

type LoginResponse = { authResponse?: { code?: string } | null };
type Fb = {
  init: (opts: { appId: string; autoLogAppEvents?: boolean; xfbml?: boolean; version: string }) => void;
  login: (done: (response: LoginResponse) => void, opts: Record<string, unknown>) => void;
};

declare global {
  interface Window {
    FB?: Fb;
    fbAsyncInit?: () => void;
  }
}

const SDK = "https://connect.facebook.net/en_US/sdk.js";

let sdk: Promise<void> | null = null;

/** Meta's script, loaded once and set up for the website's small app. */
function loadSdk(appId: string, version: string): Promise<void> {
  if (sdk) return sdk;
  sdk = new Promise<void>((resolve, reject) => {
    const init = () => {
      window.FB?.init({ appId, autoLogAppEvents: false, xfbml: false, version });
      resolve();
    };
    if (window.FB) return init();
    window.fbAsyncInit = init;
    const script = document.createElement("script");
    script.src = SDK;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      sdk = null;
      reject(new Error("Meta's script didn't load"));
    };
    document.body.appendChild(script);
  });
  return sdk;
}

/**
 * "Connect your WhatsApp Business app" (the Connect page, 14 Dec 2026): Meta's own sign-up window, run by the website's
 * small Meta app (Lexington Connect), puts Niko's number on Meta's API while it stays in the app on his phone. When Meta
 * says it's done, the website sets it up (lib/agents/whatsappLines.ts setUpAppLine). The window's code isn't used: the
 * website's own key does the setup.
 */
export function ConnectOwnWhatsApp({ appId, configId, version, another = false }: { appId: string; configId: string; version: string; another?: boolean }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    let live = true;
    loadSdk(appId, version).then(
      () => live && setReady(true),
      () => live && setWords("Meta's window couldn't load (an ad blocker, or no connection). Try again in another browser.")
    );
    return () => {
      live = false;
    };
  }, [appId, version]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      let host = "";
      try {
        host = new URL(event.origin).hostname;
      } catch {
        return;
      }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let data: { type?: string; event?: string; data?: Record<string, unknown> } | null = null;
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      const info = data.data ?? {};
      if (data.event === "CANCEL") {
        setBusy(false);
        setWords(`Stopped before the end${info.current_step ? ` (at "${String(info.current_step)}")` : ""}. Nothing changed.`);
        return;
      }
      if (data.event === "ERROR") {
        setBusy(false);
        setWords(`Meta's window reported a problem: ${String(info.error_message ?? "no details")} (code ${String(info.error_code ?? "?")}, session ${String(info.session_id ?? "?")}).`);
        return;
      }
      const wabaId = typeof info.waba_id === "string" || typeof info.waba_id === "number" ? String(info.waba_id) : "";
      if (!wabaId || handled.current) return;
      handled.current = true;
      setWords("Connected at Meta. Setting it up on the website and asking for your contacts and chats…");
      const phoneId = typeof info.phone_number_id === "string" || typeof info.phone_number_id === "number" ? String(info.phone_number_id) : null;
      const result = await connectOwnNumberAction(wabaId, phoneId);
      setBusy(false);
      setWords(
        result.ok
          ? "Done. Keep WhatsApp open on your phone for a few minutes while your contacts and chats come over. The assistant stays OFF on this number until you switch it on."
          : result.error
      );
      router.refresh();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [router]);

  const launch = () => {
    if (!window.FB) return;
    handled.current = false;
    setBusy(true);
    setWords(null);
    window.FB.login(
      (response) => {
        // Closed without finishing: nothing happened. (When it finished, Meta's message above does the rest.)
        if (!response.authResponse)
          setTimeout(() => {
            if (!handled.current) {
              setBusy(false);
              setWords((w) => w ?? "The window was closed before the end. Nothing changed.");
            }
          }, 1500);
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        // A number that stays in the WhatsApp Business app on the phone (Meta: "whatsapp_business_app_onboarding").
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      }
    );
  };

  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
      <button type="button" className={styles.btnPrimary} onClick={launch} disabled={!ready || busy}>
        {busy ? "Meta's window is open…" : ready ? (another ? "Connect another number (WhatsApp Business app)" : "Connect your WhatsApp Business app") : "Loading Meta's window…"}
      </button>
      {words && <span className={styles.sub}>{words}</span>}
    </div>
  );
}

/** "Finish the setup": tries again what didn't work after connecting. */
export function FinishOwnWhatsApp({ wabaId }: { wabaId: string }) {
  const [state, action, pending] = useActionState<LineResult | null, FormData>(finishOwnNumberAction, null);
  return (
    <form action={action} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
      <input type="hidden" name="wabaId" value={wabaId} />
      <button type="submit" className={styles.btn} disabled={pending}>
        {pending ? "Setting it up…" : "Finish the setup"}
      </button>
      {state && <span className={styles.sub}>{state.ok ? "Done: your contacts and chats are on their way." : state.error}</span>}
    </form>
  );
}
