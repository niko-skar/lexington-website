import Link from "next/link";
import { randomBytes } from "node:crypto";
import type { ReactNode } from "react";

import { ConnectOwnWhatsApp, FinishOwnWhatsApp } from "@/components/dashboard/ConnectOwnWhatsApp";
import { ConnectPageButton } from "@/components/dashboard/ConnectPageButton";
import { CopyButton } from "@/components/dashboard/CopyButton";
import styles from "@/components/dashboard/Dashboard.module.css";
import { PendingButton } from "@/components/dashboard/PendingButton";
import { RegisterWhatsAppForm } from "@/components/dashboard/RegisterWhatsAppForm";
import { TestClaudeButton } from "@/components/dashboard/TestClaudeButton";
import { TestWhatsAppButton } from "@/components/dashboard/TestWhatsAppButton";
import { setChatPausedAction } from "@/lib/actions/chat";
import { setOwnNumberAssistantAction } from "@/lib/actions/whatsappLines";
import { claudeConfigured } from "@/lib/ai/claude";
import { pilotSettings, readPilotRun } from "@/lib/agents/adsPilot";
import { chatAgentOn, chatSummary, readChatSwitch } from "@/lib/agents/chat";
import { pilotConnected, usd } from "@/lib/agents/adsPilotCore";
import { autoReplyMode } from "@/lib/agents/leadReply";
import { metaLeadsConfigured, readMetaLeadsState } from "@/lib/agents/metaLeads";
import { firstWhatsAppOn, whatsAppConfigured, whatsAppKeyScopes, whatsAppNumberInfo } from "@/lib/agents/whatsapp";
import { DEFAULT_TEMPLATE, PICTURE_TEMPLATE, PLAIN_TEMPLATE } from "@/lib/agents/whatsappCore";
import { readLines } from "@/lib/agents/whatsappLines";
import { CONNECT_APP_ID, CONNECT_CONFIG_ID, historyDone, lineWords } from "@/lib/agents/whatsappLinesCore";
import { META_PIXEL_ID, capiKey, readMetaCapiState } from "@/lib/meta/conversions";
import { GOOGLE_SCRIPT_VERSION, googleAdsScript } from "@/lib/ads/google";
import { readGoogleReport } from "@/lib/ads/googleStore";
import { LEXINGTON_AD_ACCOUNT, metaConfig } from "@/lib/ads/meta";
import { requireAdminPage } from "@/lib/auth/requireAdmin";
import { formatWhen } from "@/lib/crm";
import { SITE_URL } from "@/lib/seo";

export const metadata = {
  title: "Connect ad accounts | The Lexington",
};

// A new sample secret is drawn each time the page is opened.
export const dynamic = "force-dynamic";

function Section({ title, done, children }: { title: string; done?: boolean; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <div className={styles.panel}>
        <h2 className={styles.sectionTitle} style={{ fontSize: 22 }}>
          {title}
          {done !== undefined && <span className={done ? styles.connected : styles.notConnected}>{done ? "Connected" : "Not connected yet"}</span>}
        </h2>
        <div style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6 }}>{children}</div>
      </div>
    </section>
  );
}

const Code = ({ children }: { children: ReactNode }) => <code className={styles.code}>{children}</code>;

const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: "var(--clay)", textDecoration: "underline" }}>
    {children}
  </a>
);

function Value({ name, value }: { name: string; value: string }) {
  return (
    <div className={styles.valueBox}>
      <div className={styles.valueText}>
        <div className={styles.muted} style={{ fontFamily: "var(--font-sans)", fontSize: 12, marginBottom: 2 }}>
          Name: {name}
        </div>
        {value}
      </div>
      <CopyButton text={value} />
    </div>
  );
}

/**
 * How to connect the ad accounts, step by step and in plain words. Nothing here
 * changes anything: the settings are added by Niko in Vercel; this page only
 * says what and where. Admin only, because the Google Ads script on it carries
 * the secret that makes the report address answer.
 */
export default async function ConnectPage() {
  await requireAdminPage();

  const metaDone = metaConfig() !== null;
  const googleSecret = (process.env.GOOGLE_ADS_REPORT_SECRET ?? "").trim();
  const googleSet = googleSecret.length >= 16;
  const report = googleSet ? await readGoogleReport() : null;
  const sampleSecret = googleSet ? null : randomBytes(24).toString("base64url");
  const script = googleSet
    ? googleAdsScript({ endpoint: `${SITE_URL}/api/ads/google-report`, planEndpoint: `${SITE_URL}/api/ads/google-plan`, secret: googleSecret })
    : null;
  const claudeDone = claudeConfigured();
  const leadsState = await readMetaLeadsState();
  const leadsDone = Boolean(process.env.META_LEADS_TOKEN && leadsState?.lastOkAt && !leadsState.lastError);
  const pilot = pilotSettings();
  const pilotRun = await readPilotRun();
  // Connected = its last run read the accounts and made a plan; a change Meta refused is shown below, not as a lost link.
  const pilotDone = pilotConnected(pilot.mode, pilotRun);
  const [chats, chatSwitch, capiState] = await Promise.all([chatSummary().catch(() => null), readChatSwitch(), readMetaCapiState()]);
  const capi = capiKey();
  const chatReady = Boolean(process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN);
  const waConnected = whatsAppConfigured();
  const [waNumber, waKey] = waConnected ? await Promise.all([whatsAppNumberInfo(), whatsAppKeyScopes()]) : [null, null];
  const waKeyWords = waKey
    ? waKey.scopes
        .filter((s) => s.startsWith("whatsapp"))
        .map((s) => (waKey.wabas[s] ? `${s} (WhatsApp accounts: ${waKey.wabas[s].join(", ") || "none"})` : s))
        .join("; ") || "nothing on WhatsApp"
    : null;
  // Numbers connected through Meta's sign-up window (his own, in the WhatsApp Business app): unreadable = none shown.
  const own = await readLines(true).catch(() => ({ lines: [], pending: null }));
  const graphVersion = /^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION ?? "") ? (process.env.META_GRAPH_VERSION as string) : "v23.0";
  // Shown even once it is set: the same value goes into Facebook's webhook settings afterwards.
  const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || null;
  const sampleVerify = verifyToken ? null : randomBytes(18).toString("base64url");

  return (
    <main className={styles.page} style={{ maxWidth: 860 }}>
      <p style={{ marginBottom: 14 }}>
        <Link href="/admin/dashboard" className={styles.toolLink}>
          ← Back to the dashboard
        </Link>
      </p>
      <h1 className={styles.title} style={{ marginBottom: 6 }}>
        Connect ad accounts
      </h1>
      <p className={styles.hint} style={{ marginBottom: 24 }}>
        The Visitors tab needs nothing: the website records its own visits. The Ads tab can also show what Meta and Google say
        your adverts spent and brought in, once each is connected below. They are separate; connect either, in any order.
      </p>

      <Section title="Where the settings go">
        <p>
          Each setting below is added in Vercel: open the <strong>lexington-website</strong> project, then <strong>Settings</strong>,
          then <strong>Environment Variables</strong>. Type the name, paste the value, tick <strong>Production</strong> (and
          Preview if you like), tick &ldquo;Sensitive&rdquo; and press Save.
        </p>
        <p style={{ marginTop: 8 }}>New settings work from the next deploy, so after adding one, tell me and I will redeploy.</p>
      </Section>

      <Section title="Claude: the AI that writes" done={claudeDone}>
        <p>
          Claude writes the suggested first reply to each new enquiry, the words for your site updates, and the note on the
          daily ads check. It only uses the website&rsquo;s own facts, and every reply goes through a fact check before you
          see it. Without it everything still works, with a standard reply and your own words.
        </p>
        <ol className={styles.steplist}>
          <li>
            Open <Ext href="https://console.anthropic.com">console.anthropic.com</Ext> and sign in (or create the account
            yourself).
          </li>
          <li>
            Under <strong>Settings, Billing</strong>, add a card and some credit. Under <strong>Settings, Limits</strong>, set a
            monthly spend limit you are happy with (for example $20): it can never spend more.
          </li>
          <li>
            Under <strong>API keys</strong>, press <strong>Create key</strong>, name it <Code>Lexington website</Code> and copy it.
          </li>
          <li>
            In Vercel, add it as <Code>ANTHROPIC_API_KEY</Code> (see &ldquo;Where the settings go&rdquo;). After the redeploy,
            press &ldquo;Test it&rdquo; here.
          </li>
        </ol>
        <p className={styles.sub}>
          Expected cost: a few cents per reply or site update. It uses Claude Opus 5.5; if Claude&rsquo;s safety checks ever
          refuse an ordinary request by mistake, Anthropic answers it with its recommended stand-in model instead.
        </p>
        {claudeDone && <TestClaudeButton />}
      </Section>

      <Section title="Facebook / Instagram lead forms into the CRM" done={leadsDone}>
        <p>
          Every ten minutes the website looks for new entries on your Facebook lead forms. Each one goes into Prospects with a
          suggested first reply, and you get an alert in the site app (it buzzes your phone).
        </p>
        <p style={{ marginTop: 8 }}>
          {!metaLeadsConfigured()
            ? "Not set up on this copy of the site."
            : leadsState?.lastError
              ? `Last look${leadsState.lastRunAt ? ` (${formatWhen(leadsState.lastRunAt)} GMT)` : ""}: ${leadsState.lastError}`
              : leadsState?.lastOkAt
                ? `Last look: ${formatWhen(leadsState.lastOkAt)} GMT, ${leadsState.forms ?? 0} active form(s).`
                : "It hasn't looked yet."}
        </p>
        <p style={{ marginTop: 8 }}>
          The saved Facebook login (the one the daily posts use) isn&rsquo;t allowed to read lead forms. It needs its own key,
          from a &ldquo;system user&rdquo; in Business settings: it never expires and isn&rsquo;t tied to your password. The same
          key can also read your ad numbers (the Meta ads section below).
        </p>
        <ol className={styles.steplist}>
          <li>
            Open <Ext href="https://business.facebook.com/settings/system-users">Business settings, Users, System users</Ext> with{" "}
            <strong>The Lexington Apartments</strong> chosen at the top left. Press <strong>Add</strong>, name it{" "}
            <Code>Lexington Website</Code>, role <strong>Employee</strong>.
          </li>
          <li>
            <strong>Assign assets</strong>: the Page <strong>The Lexington Apartments</strong> with access to leads and ads, and the ad
            account <strong>Lexington</strong> with <strong>Manage campaigns</strong> (the ads autopilot changes budgets).
          </li>
          <li>
            <strong>Generate new token</strong>: app <strong>Lexington Publisher</strong>, expiry <strong>Never</strong>, and tick{" "}
            <Code>leads_retrieval</Code>, <Code>pages_manage_ads</Code>, <Code>pages_manage_metadata</Code>,{" "}
            <Code>pages_read_engagement</Code>, <Code>pages_show_list</Code>, <Code>ads_read</Code> and <Code>ads_management</Code>.
            Copy it.
          </li>
          <li>
            In Vercel, add it as <Code>META_LEADS_TOKEN</Code>, and the same key again as <Code>META_ADS_ACCESS_TOKEN</Code> for the
            ad numbers.
          </li>
        </ol>
      </Section>

      <Section title="Automatic replies">
        <p>
          {autoReplyMode() === "facebook"
            ? "ON for the Facebook / Instagram lead forms: when someone fills in the form and doesn't open a Messenger chat, their reply is emailed straight away if it passes the fact check. Website enquiries still wait for you."
            : autoReplyMode() === "all"
              ? "ON: a suggested reply that passes the fact check is emailed to the person straight away, without waiting for you."
              : "OFF: every suggested reply waits for you to read it and press Send."}
        </p>
        <p style={{ marginTop: 8 }}>
          Set <Code>LEAD_AUTO_REPLY</Code> in Vercel: <Code>facebook</Code> for the lead forms only, <Code>1</Code> for every
          enquiry (the website form too); delete it to switch it off. It never sends a reply the fact check flagged, a standard
          (non-Claude) reply, a reply to someone already chatting with the assistant or past &ldquo;New enquiry&rdquo;, or a website
          reply to someone who looks like spam.
        </p>
      </Section>

      <Section title="Messages: Messenger, Instagram and WhatsApp" done={chatReady && Boolean(chats?.lastAt)}>
        <p>
          The Lexington&rsquo;s assistant answers the messages people send the Page on Messenger and Instagram (and WhatsApp
          once it&rsquo;s connected), from the website&rsquo;s facts only, with the same fact check as the email replies. It
          hands a chat to you, with an alert in the site app and a step in Prospects, when someone wants a viewing or a call, asks how to pay,
          wants a better price, has a legal question, is unhappy, asks for a person, or asks something the website doesn&rsquo;t
          answer. When you answer a chat yourself it stays quiet there for {12} hours, and their next message comes to you as
          an alert. Its first message says it is the assistant (Meta&rsquo;s rule for automatic replies). Every chat is in
          Prospects. Comments under the Page&rsquo;s posts and adverts: someone who asks something gets the assistant&rsquo;s
          answer as a private Messenger message, and you get an alert for every comment.
        </p>
        <p style={{ marginTop: 8 }}>
          {!chatAgentOn()
            ? "Switched off (CHAT_AGENT=off in Vercel)."
            : chatSwitch.paused
              ? "Paused by you: every message waits for you, and you get an alert for each chat."
              : chats?.lastAt
                ? `On. Last message ${formatWhen(chats.lastAt)} GMT; ${chats.active} chat${chats.active === 1 ? "" : "s"} in the last day${chats.waiting.length ? `; ${chats.waiting.length} waiting for you` : ""}.`
                : "On, waiting for its first message."}
        </p>
        {chatAgentOn() && (
          <form action={setChatPausedAction} style={{ marginTop: 8 }}>
            <input type="hidden" name="paused" value={chatSwitch.paused ? "0" : "1"} />
            <PendingButton label={chatSwitch.paused ? "Resume the assistant" : "Pause the assistant"} pendingLabel="Saving…" />
          </form>
        )}
        <ol className={styles.steplist}>
          <li>
            The Facebook key (the one in <Code>META_LEADS_TOKEN</Code>) also needs <Code>pages_messaging</Code>,{" "}
            <Code>instagram_basic</Code> and <Code>instagram_manage_messages</Code> ticked. Same steps as before in the Graph API
            Explorer.
          </li>
          <li>
            In Vercel add <Code>META_APP_SECRET</Code>: in{" "}
            <Ext href="https://developers.facebook.com/apps">developers.facebook.com</Ext>, open Lexington Publisher, then App
            settings, Basic, and press Show next to App secret. Copy it.
          </li>
          <li>
            In Vercel add <Code>META_WEBHOOK_VERIFY_TOKEN</Code>
            {verifyToken ? ": set. The same value goes into Facebook in the next step:" : ". Use this one:"}
            <Value name="META_WEBHOOK_VERIFY_TOKEN" value={verifyToken ?? sampleVerify ?? ""} />
            {sampleVerify && <span className={styles.sub}>A new one appears each time this page opens. Use one, and keep it.</span>}
          </li>
          <li>
            After the redeploy, in Lexington Publisher open Use cases, add <strong>Engage with customers on Messenger from Meta</strong>
            , and under its webhooks enter the callback address <Code>{`${SITE_URL}/api/meta/webhook`}</Code> and the same verify
            token, then Verify and save. Tick the fields <Code>messages</Code>, <Code>message_echoes</Code>,{" "}
            <Code>messaging_postbacks</Code> and <Code>feed</Code> (comments). For Instagram, add the Instagram messaging use case
            and tick <Code>messages</Code> there too.
          </li>
          <li>
            On your phone, in Instagram: Settings, Messages, Connected tools, switch on <strong>Allow access to messages</strong>.
          </li>
          <li>
            Press <strong>Connect the Page</strong> below (again after adding <Code>feed</Code>), then send the Page a message from
            another account to try it.
            <ConnectPageButton />
          </li>
        </ol>
        <p className={styles.sub}>
          WhatsApp: The Lexington&rsquo;s own number, on Meta&rsquo;s WhatsApp API (see the next part). Your number stays on your phone
          as it is.
        </p>
      </Section>

      <Section title="WhatsApp: The Lexington's own number" done={waConnected}>
        <p>
          A number of its own on Meta&rsquo;s WhatsApp API, with no phone app: the assistant answers it, and you or the team
          write to people from the <strong>WhatsApp</strong> box on their record in Prospects. A few minutes after someone fills in a
          Facebook / Instagram lead form (once its email reply is decided), it sends them one WhatsApp, in their daytime: the
          message Meta approved: a picture of the building, then &ldquo;Hi Ama, we received your enquiry about The Lexington
          Apartments, which unit are you looking at?&rdquo; Meta counts the one with the picture as an advert, so US numbers,
          and anyone WhatsApp holds an advert back from, get the same words without the picture. WhatsApp lets the number write
          freely only within 24 hours of a person&rsquo;s last message.
        </p>
        <p style={{ marginTop: 8 }}>
          {waConnected
            ? `Connected (number id ${process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()}). The first message after a lead form is ${firstWhatsAppOn() ? "ON" : "OFF (set WHATSAPP_FIRST_MESSAGE to on in Vercel)"}. Template: ${process.env.WHATSAPP_TEMPLATE?.trim() || DEFAULT_TEMPLATE}.`
            : `Not connected yet: ${process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ? "" : "WHATSAPP_PHONE_NUMBER_ID"}${!process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() && !process.env.WHATSAPP_TOKEN?.trim() ? " and " : ""}${process.env.WHATSAPP_TOKEN?.trim() ? "" : "WHATSAPP_TOKEN"} missing in Vercel.`}
        </p>
        <ol className={styles.steplist}>
          <li>
            The number: in <Ext href="https://developers.facebook.com/apps">developers.facebook.com</Ext>, Lexington Publisher, Use
            cases, Connect on WhatsApp, Step 2, add the new SIM&rsquo;s number (a code comes by text or call). Never put WhatsApp on
            that SIM. Its <strong>Phone number ID</strong> goes in Vercel as <Code>WHATSAPP_PHONE_NUMBER_ID</Code>. After the
            redeploy, switch it on here with <strong>Switch on the number</strong> (Meta does that only through its API).
          </li>
          <li>
            The key: in Business Settings, System users, Lexington CRM, <strong>Generate token</strong> for Lexington Publisher with{" "}
            <Code>whatsapp_business_messaging</Code> and <Code>whatsapp_business_management</Code>, expiry Never. It goes in
            Vercel as <Code>WHATSAPP_TOKEN</Code>, then a redeploy.
          </li>
          <li>
            The webhook (in the same Step 2): callback address <Code>{`${SITE_URL}/api/meta/webhook`}</Code> and the verify token from
            the Messages part above, then Verify and save, and tick <Code>messages</Code>.
          </li>
          <li>
            The message: the templates <Code>{PICTURE_TEMPLATE}</Code> (with the picture, an advert to Meta) and{" "}
            <Code>{PLAIN_TEMPLATE}</Code> (words only: US numbers, and the fallback), approved in WhatsApp Manager, and a payment
            card there for the first messages (a few US cents each).
          </li>
          <li>
            Last: <Code>WHATSAPP_FIRST_MESSAGE</Code> = <Code>on</Code> in Vercel, and a redeploy.
          </li>
        </ol>
        {waConnected && (
          <>
            <p style={{ marginTop: 8 }}>
              {waNumber
                ? `The number ${waNumber.display}${waNumber.name ? ` (${waNumber.name})` : ""} is ${waNumber.on ? "switched on." : "NOT switched on yet."}`
                : "Meta didn't say whether the number is switched on."}
              {waKeyWords ? ` The website's key may: ${waKeyWords}.` : ""}
            </p>
            {!waNumber?.on && (
              <>
                <p style={{ marginTop: 8 }}>
                  Switch it on once: choose any 6 digits and keep them somewhere safe. They become the number&rsquo;s WhatsApp PIN, which
                  Meta asks for if the number is ever moved. Meta allows 10 tries in 3 days.
                </p>
                <RegisterWhatsAppForm />
              </>
            )}
            <p style={{ marginTop: 12 }}>
              Send the first message to one number to see it arrive (while the number is Meta&rsquo;s test number, only its five test
              numbers can get it):
            </p>
            <TestWhatsAppButton />
          </>
        )}
      </Section>

      <Section title="WhatsApp: your own number, on your phone and on the assistant" done={own.lines.some((l) => !l.disconnectedAt)}>
        <p>
          Your own number can stay in the WhatsApp Business app on your phone and be on the assistant as well. You keep answering in
          the app as now; the assistant answers only new people asking about the homes, from your number. It never writes to your
          contacts, anyone you have chatted with in the last six months, anyone you message first, workers, suppliers, buyers or
          people in advanced talks with you, and it goes quiet in a chat for 12 hours when you write there yourself.
        </p>
        <ol className={styles.steplist}>
          <li>
            First switch off Meta&rsquo;s own AI for the number (in the WhatsApp Business app: <strong>Business tools</strong>,{" "}
            <strong>Meta Business Agent</strong>), or people get two answers.
          </li>
          <li>
            Press <strong>Connect your WhatsApp Business app</strong>, sign in to Facebook, choose <strong>The Lexington Apartments</strong>,
            type your number and follow the steps: WhatsApp on your phone asks you to confirm. Say yes to sharing your chat history:
            the website keeps only a private mark of each number, never the messages.
          </li>
          <li>
            Keep WhatsApp open on your phone for a few minutes while your contacts and chats come over. Meta logs out the
            number&rsquo;s linked devices once (WhatsApp Web works again after; the Windows WhatsApp app doesn&rsquo;t work with it).
            Broadcast lists become read-only, and disappearing messages, view once and live location switch off.
          </li>
          <li>When all the chats have arrived, switch the assistant on for the number below.</li>
        </ol>
        {own.lines.map((line) => (
          <div key={line._key} style={{ marginTop: 12 }}>
            <p>
              <strong>{line.display}</strong>
              {line.name ? ` (${line.name})` : ""}: {lineWords(line)}
              {line.problem && !line.disconnectedAt ? ` ${line.problem}` : ""}
            </p>
            {!line.disconnectedAt && (
              <form action={setOwnNumberAssistantAction} style={{ marginTop: 6 }}>
                <input type="hidden" name="phoneId" value={line.phoneId} />
                <input type="hidden" name="on" value={line.assistant ? "0" : "1"} />
                <PendingButton
                  label={line.assistant ? "Switch the assistant off here" : historyDone(line) ? "Switch the assistant on here" : "Switch it on anyway (chats still arriving)"}
                  pendingLabel="Saving…"
                  primary={!line.assistant && historyDone(line)}
                />
              </form>
            )}
          </div>
        ))}
        {own.pending && (
          <>
            <p style={{ marginTop: 12 }}>Connected at Meta on {formatWhen(own.pending.at)}, not set up yet: {own.pending.problem}</p>
            <FinishOwnWhatsApp wabaId={own.pending.wabaId} />
          </>
        )}
        <ConnectOwnWhatsApp appId={process.env.WA_CONNECT_APP_ID?.trim() || CONNECT_APP_ID} configId={process.env.WA_CONNECT_CONFIG_ID?.trim() || CONNECT_CONFIG_ID} version={graphVersion} another={own.lines.some((l) => !l.disconnectedAt)} />
      </Section>

      <Section title="Meta ads (Facebook and Instagram)" done={metaDone}>
        <p>
          This gives the dashboard a key for the ad account. With <Code>ads_read</Code> it reads the results; with{" "}
          <Code>ads_management</Code> the ads autopilot can also change budgets and pause adverts (it never writes, edits or
          extends an advert).
        </p>
        <ol className={styles.steplist}>
          <li>
            Open <Ext href="https://business.facebook.com/settings/system-users">Business settings, Users, System users</Ext>. Check
            that the portfolio at the top left is <strong>The Lexington Apartments</strong>.
          </li>
          <li>
            Press <strong>Add</strong>, name it <Code>Lexington Dashboard</Code> and give it the role <strong>Employee</strong>.
          </li>
          <li>
            Press <strong>Assign assets</strong>, choose <strong>Ad accounts</strong>, pick <strong>Lexington</strong> (number{" "}
            <Code>{LEXINGTON_AD_ACCOUNT}</Code>) and switch on <strong>Manage campaigns</strong>. Save.
          </li>
          <li>
            Press <strong>Generate new token</strong>, choose the app <strong>Lexington Publisher</strong>, set the expiry to{" "}
            <strong>Never</strong>, tick <Code>ads_read</Code> and <Code>ads_management</Code> and press Generate. Copy the token.
            <span className={styles.sub}>
              If <Code>ads_read</Code> is not in the list: in developers.facebook.com open Lexington Publisher, then Use cases, and
              add &ldquo;Measure ad performance data with Marketing API&rdquo;. Then try again.
            </span>
          </li>
          <li>
            In Vercel, add it as <Code>META_ADS_ACCESS_TOKEN</Code> (see &ldquo;Where the settings go&rdquo;). The ad account&rsquo;s
            number is already built in.
          </li>
        </ol>
      </Section>

      <Section title="Meta: what the website tells it" done={Boolean(capiState?.lastOk)}>
        <p>
          Every enquiry, price-list request, visit booking and reservation request is reported to Meta by the website
          itself, so Meta still sees it when the browser blocks its pixel, and can tell a visit booking (
          <Code>Schedule</Code>) from an enquiry or price list (<Code>Lead</Code>) and a reservation request (
          <Code>SubmitApplication</Code>). Email addresses and phone numbers go only as codes.
        </p>
        <p style={{ marginTop: 8 }}>
          {capiState?.lastAt
            ? capiState.lastOk
              ? `Last one: ${capiState.lastEvent ?? "an event"}, ${formatWhen(capiState.lastAt)} GMT. Meta took it.`
              : `Last one: ${capiState.lastEvent ?? "an event"}, ${formatWhen(capiState.lastAt)} GMT. Meta said: ${capiState.lastError ?? "no answer"}`
            : "Nothing reported yet: it starts with the next enquiry or booking on the website."}
          {capiState?.sent ? ` ${capiState.sent} taken so far.` : ""}
        </p>
        <p style={{ marginTop: 8 }}>
          Key in use: <Code>{capi?.which ?? "none"}</Code>.{" "}
          {capi?.which === "META_CAPI_TOKEN"
            ? "The website has its own key, which does not run out."
            : "Until the website has its own key it borrows the ads key, which runs out. To give it its own:"}
        </p>
        {capi?.which !== "META_CAPI_TOKEN" && (
          <ol className={styles.steplist}>
            <li>
              Open <Ext href={`https://business.facebook.com/events_manager2/list/dataset/${META_PIXEL_ID}/settings`}>Events Manager, the dataset&rsquo;s Settings</Ext>{" "}
              (dataset <Code>{META_PIXEL_ID}</Code>).
            </li>
            <li>
              Under <strong>Conversions API</strong>, press <strong>Generate access token</strong> and copy it.
            </li>
            <li>
              In Vercel, add it as <Code>META_CAPI_TOKEN</Code> and redeploy (see &ldquo;Where the settings go&rdquo;).
            </li>
          </ol>
        )}
        <p className={styles.hint} style={{ marginTop: 8 }}>
          To watch one arrive: in Events Manager open <strong>Test events</strong>, copy its code (it starts with TEST), then open{" "}
          <Code>/api/admin/meta-test?code=</Code> followed by the code. It shows only under Test events and counts for nothing.
        </p>
      </Section>

      <Section title="Ads autopilot and ads manager" done={pilotDone}>
        <p>
          Every morning the ads manager (5:30) looks after the ads themselves: it writes and publishes new ads from the
          website&rsquo;s facts only, with pictures from the website and the site updates, tries one new idea a week in each ad
          set, switches off ads that bring no real enquiries (and any quoting an offer that has ended, the same night), and has
          tried the UK and Canada once each. Then the autopilot (6:00) keeps all the advertising within {usd(pilot.monthlyCap)}{" "}
          a month: what is left of the month is spread over the days left, and the money moves to where real enquiries come
          from. Every change, with the reason, is on the dashboard and in the daily ads check.
        </p>
        <ul className={styles.steplist}>
          <li>
            It needs the Meta key above with <Code>ads_management</Code> and <Code>pages_manage_ads</Code>, and for Google the
            script below (version {GOOGLE_SCRIPT_VERSION}). With it, the daily ads health check also sees where Google&rsquo;s clicks
            go and takes map pins and out-of-date words off the adverts by itself.
          </li>
          <li>
            As a safety net, Facebook&rsquo;s own account spending limit is set to the month&rsquo;s budget on the 1st: Facebook
            stops by itself once it is spent, even if everything else failed.
          </li>
          <li>
            Optional settings in Vercel: <Code>ADS_MONTHLY_BUDGET</Code> (dollars a month; {usd(pilot.monthlyCap)} now) and{" "}
            <Code>ADS_PILOT</Code> set to <Code>off</Code> to switch it off completely. To stop it for a while, use Pause on the
            dashboard.
          </li>
        </ul>
        {pilotRun?.errors.length ? <p className={styles.sub}>Last run: {pilotRun.errors.join(" · ")}</p> : null}
      </Section>

      <Section title="Google Ads" done={googleSet && !!report && report.rows.length > 0}>
        <p>
          Only needed if you run Google Ads for The Lexington. Google&rsquo;s own connection takes days of approval, so instead a
          small script runs inside your Google Ads account every hour and sends the spend and clicks here, and makes the ads
          autopilot&rsquo;s budget changes. It sends figures only, nothing about the people who clicked.
        </p>
        <ol className={styles.steplist}>
          <li>
            Add a secret that only the script and this website know, as <Code>GOOGLE_ADS_REPORT_SECRET</Code>
            {sampleSecret ? ". Use this one:" : " (done: it is in the script below)."}
            {sampleSecret && (
              <>
                <Value name="GOOGLE_ADS_REPORT_SECRET" value={sampleSecret} />
                <span className={styles.sub}>A new one appears each time this page opens. Use one, then reload after the redeploy.</span>
              </>
            )}
          </li>
          <li>After the redeploy, reload this page: the script appears below with the secret already in it.</li>
          <li>
            In Google Ads open <strong>Tools</strong>, <strong>Bulk actions</strong>, <strong>Scripts</strong>, press the plus and{" "}
            <strong>New script</strong>. Name it <Code>Lexington Dashboard</Code>, delete what is there and paste the script.
          </li>
          <li>
            Press <strong>Authorize</strong> (Google asks to let it send data out), then <strong>Run</strong> once, then{" "}
            <strong>Save</strong> and set the frequency to <strong>Hourly</strong>.
          </li>
        </ol>
        {script ? (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <span className={styles.sub}>The script (it contains the secret: keep it to yourself)</span>
              <CopyButton text={script} label="Copy the script" />
            </div>
            <pre className={styles.script}>{script}</pre>
            {report?.receivedAt && (
              <p className={styles.sub}>
                Last report received: {new Date(report.receivedAt).toUTCString().slice(5, 22)} GMT
                {report.version < GOOGLE_SCRIPT_VERSION
                  ? report.version < 2
                    ? ". The script in Google Ads is an older one: replace it with this one so the autopilot can set Google's budgets."
                    : ". The script in Google Ads is an older one: replace it with this one so the daily ads check can see where the clicks go and take map pins and old prices off the adverts."
                  : "."}
              </p>
            )}
          </div>
        ) : (
          <p className={styles.sub} style={{ marginTop: 10 }}>
            The script will appear here once the secret is set and deployed.
          </p>
        )}
      </Section>
    </main>
  );
}
