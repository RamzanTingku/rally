import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";
import { formatMoney, quoteTotals, type LineUnit } from "@rally/shared";
import { api } from "./api";
import { useI18n } from "./i18n";
import type { Lead } from "./inbox";
import { useSession } from "./session";
import { SpeakButton } from "./speak";
import { backdrop, btn, field, input, panelBox, primaryBtn } from "./ui";

// AI help (FR-16). Every answer here is a draft: it lands in a form a person checks, and only their click saves or
// sends. The buttons don't appear where AI isn't switched on.

export function useAiOn(): boolean {
  const { session } = useSession();
  const on = useQuery({
    queryKey: ["ai", session?.tenantId],
    queryFn: () => api<{ enabled: boolean }>("/ai", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken && session.tenantId),
    staleTime: Infinity,
    retry: false,
  });
  return on.data?.enabled === true;
}

const warn = { color: "#b3261e", margin: 0 } as const;
const quiet = { color: "var(--color-muted)", fontSize: 13, margin: 0 } as const;

interface DraftLine {
  section: string | null;
  catalogItemId: string;
  name: string;
  description: string | null;
  unit: LineUnit;
  qtyMilli: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  reason: string;
}
interface QuoteDraft {
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  eventType: string;
  title: string;
  eventDate: string | null;
  guests: number | null;
  budgetMinor: number | null;
  lines: DraftLine[];
  notInCatalogue: string[];
}

/** FR-16.1: paste a client's message, check what the AI understood, then make the enquiry and the quote. */
export function MessageToQuote({
  currency,
  onClose,
  onCreated,
}: {
  currency: string;
  onClose: () => void;
  onCreated: (quoteId: string) => void;
}) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const token = session?.accessToken ?? "";
  const [message, setMessage] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [d, setD] = useState<QuoteDraft | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [leadId, setLeadId] = useState<string | null>(null);
  const read = useMutation({
    mutationFn: () => api<QuoteDraft>("/quotes/ai-draft", { token, body: { message } }),
    onSuccess: (r) => {
      setOff(new Set());
      setD(r);
    },
  });
  const lines = d?.lines.filter((_, i) => !off.has(i)) ?? [];
  const total = quoteTotals({
    lines: lines.map((l) => ({ ...l, discountBp: 0 })),
    guests: d?.guests ?? 0,
    discountBp: 0,
    vatBp: 1500,
  }).totalMinor;
  const create = useMutation({
    mutationFn: async () => {
      if (!d) throw new Error("nothing to save");
      // The enquiry needs a phone number; without one only the quote is made. Kept, so trying again makes no second one.
      let lead = leadId;
      if (!lead && d.clientPhone) {
        const answers = {
          eventType: d.eventType,
          message,
          ...(d.eventDate ? { eventDate: d.eventDate } : {}),
          ...(d.guests ? { guests: d.guests } : {}),
        };
        lead = (
          await api<{ id: string }>("/leads", {
            token,
            body: { name: d.clientName, phone: d.clientPhone, email: d.clientEmail, answers },
          })
        ).id;
        setLeadId(lead);
      }
      return api<{ id: string }>("/quotes", {
        token,
        body: {
          clientName: d.clientName,
          clientPhone: d.clientPhone,
          clientEmail: d.clientEmail,
          title: d.title,
          eventDate: d.eventDate,
          guests: d.guests ?? 0,
          currency,
          leadId: lead,
          lines: lines.map(({ reason: _, ...l }) => l),
        },
      });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["quotes"] });
      void qc.invalidateQueries({ queryKey: ["leads"] });
      onCreated(r.id);
    },
  });
  const money = (m: number) => formatMoney(m, currency, lang);
  const set = (more: Partial<QuoteDraft>) => setD((x) => x && { ...x, ...more });
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t("ai.fromMessage")} style={backdrop}>
      <div
        className="r-pop"
        style={{ ...panelBox, width: 640, maxHeight: "90vh", overflowY: "auto", display: "grid", gap: 14 }}
      >
        <h2 style={{ margin: 0, fontFamily: "var(--font-heading)" }}>{t("ai.fromMessage")}</h2>
        {!d ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              read.mutate();
            }}
            style={{ display: "grid", gap: 14 }}
          >
            <label style={field}>
              {t("ai.message")}
              <textarea
                autoFocus
                required
                minLength={5}
                maxLength={4000}
                rows={8}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                style={{ ...input, height: "auto", padding: 10 }}
              />
            </label>
            <SpeakButton
              onBusy={setSpeaking}
              onText={(said) => setMessage((m) => (m.trim() ? `${m.trim()}\n${said}` : said).slice(0, 4000))}
            />
            <p style={quiet}>{t("ai.messageHint")}</p>
            {read.error && (
              <p role="alert" style={warn}>
                {read.error.message}
              </p>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" style={btn} onClick={onClose}>
                {t("pipeline.cancel")}
              </button>
              <button
                type="submit"
                style={primaryBtn}
                disabled={message.trim().length < 5 || read.isPending || speaking}
              >
                {read.isPending ? t("ai.reading") : t("ai.read")}
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
            style={{ display: "grid", gap: 14 }}
          >
            <p style={quiet}>{t("ai.check")}</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <label style={field}>
                {t("quote.client")}
                <input
                  required
                  value={d.clientName ?? ""}
                  onChange={(e) => set({ clientName: e.target.value })}
                  style={input}
                />
              </label>
              <label style={field}>
                {t("ai.phone")}
                <input
                  value={d.clientPhone ?? ""}
                  onChange={(e) => set({ clientPhone: e.target.value || null })}
                  style={input}
                />
              </label>
              <label style={field}>
                {t("quote.title")}
                <input required value={d.title} onChange={(e) => set({ title: e.target.value })} style={input} />
              </label>
              <label style={field}>
                {t("quote.eventDate")}
                <input
                  type="date"
                  value={d.eventDate ?? ""}
                  onChange={(e) => set({ eventDate: e.target.value || null })}
                  style={input}
                />
              </label>
              <label style={field}>
                {t("pipeline.guests")}
                <input
                  inputMode="numeric"
                  value={d.guests ?? ""}
                  onChange={(e) => set({ guests: Math.trunc(Number(e.target.value)) || null })}
                  style={input}
                />
              </label>
            </div>
            {d.lines.length === 0 && <p style={quiet}>{t("ai.noLines")}</p>}
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {d.lines.map((l, i) => (
                <li key={i} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                  <label style={{ display: "flex", gap: 10, alignItems: "start" }}>
                    <input
                      type="checkbox"
                      checked={!off.has(i)}
                      onChange={() =>
                        setOff((s) => {
                          const next = new Set(s);
                          if (!next.delete(i)) next.add(i);
                          return next;
                        })
                      }
                    />
                    <span style={{ flex: 1 }}>
                      <b>{l.name}</b>
                      <small style={{ display: "block", color: "var(--color-muted)" }}>{l.reason}</small>
                    </span>
                    <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {l.unit === "per_guest" ? (d.guests ?? 0) : l.qtyMilli / 1000} × {money(l.unitPriceMinor)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {d.notInCatalogue.length > 0 && (
              <p style={{ margin: 0 }}>
                <b>{t("ai.notInCatalogue")}</b> {d.notInCatalogue.join(", ")}
              </p>
            )}
            <p style={{ margin: 0 }}>
              <b>
                {t("ai.total")} {money(total)}
              </b>
              {d.budgetMinor !== null && (
                <span style={{ color: total > d.budgetMinor ? "#b3261e" : "var(--color-muted)" }}>
                  {" "}
                  · {t("ai.budget")} {money(d.budgetMinor)}
                </span>
              )}
            </p>
            {!d.clientPhone && <p style={quiet}>{t("ai.noPhone")}</p>}
            {create.error && (
              <p role="alert" style={warn}>
                {create.error.message}
              </p>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" style={btn} onClick={() => setD(null)} disabled={create.isPending}>
                {t("ai.back")}
              </button>
              <button
                type="submit"
                style={primaryBtn}
                disabled={!d.clientName?.trim() || !d.title.trim() || create.isPending}
              >
                {t("quote.create")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

interface Usage {
  limit: number;
  used: number;
  helpers: { name: string; asked: number; cached: number; failed: number; avgMs: number; guarded: number }[];
}
const HELPERS = ["quote_draft", "speech", "client_reply", "receipt", "report_plan"] as const;

/** How AI help went today: counts and times, never what was asked. */
export function AiUse() {
  const { t } = useI18n();
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const usage = useQuery({
    queryKey: ["ai-usage", session?.tenantId],
    queryFn: () => api<Usage>("/ai/usage", { token: session?.accessToken ?? "" }),
    enabled: open && Boolean(session?.accessToken),
    staleTime: 0,
  });
  const u = usage.data;
  const cell = { padding: "8px 12px 8px 0", textAlign: "right", borderBottom: "1px solid var(--line)" } as const;
  const first = { ...cell, textAlign: "left", fontWeight: 400 } as const;
  return (
    <details style={{ marginTop: 28 }} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary style={{ cursor: "pointer" }}>{t("aiuse.title")}</summary>
      {usage.isError && <p style={warn}>{usage.error.message}</p>}
      {u && (
        <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
          <p style={{ margin: 0 }}>
            {t("aiuse.used").replace("{n}", String(u.used)).replace("{max}", String(u.limit))}
          </p>
          {u.helpers.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", width: "100%", whiteSpace: "nowrap" }}>
                <thead>
                  <tr>
                    <th style={first}>{t("aiuse.helper")}</th>
                    {(["asked", "cached", "failed", "time", "guarded"] as const).map((k) => (
                      <th key={k} style={{ ...cell, fontWeight: 400 }}>
                        {t(`aiuse.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {u.helpers.map((h) => {
                    const known = HELPERS.find((k) => k === h.name);
                    return (
                      <tr key={h.name}>
                        <th scope="row" style={first}>
                          {known ? t(`aiuse.${known}`) : h.name}
                        </th>
                        <td style={cell}>{h.asked}</td>
                        <td style={cell}>{h.cached}</td>
                        <td style={cell}>{h.failed}</td>
                        <td style={cell}>{h.avgMs ? `${(h.avgMs / 1000).toFixed(1)} s` : "–"}</td>
                        <td style={cell}>{h.guarded}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p style={quiet}>{t("aiuse.note")}</p>
        </div>
      )}
    </details>
  );
}

/** FR-16.2: a first draft of the next message, to edit and then send from WhatsApp. */
export function ReplyWriter({ lead }: { lead: Lead }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const [language, setLanguage] = useState<"en" | "bn">(lang);
  const [goal, setGoal] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const write = useMutation({
    mutationFn: () =>
      api<{ reply: string }>(`/leads/${lead.id}/ai-reply`, {
        token: session?.accessToken ?? "",
        body: {
          language,
          signAs: session?.agency ?? "Rally",
          ...(goal.trim() ? { goal: goal.trim() } : {}),
          fresh: text !== null,
        },
      }),
    onSuccess: (r) => {
      setText(r.reply);
      setCopied(false);
    },
  });
  return (
    <section aria-labelledby="ai-reply" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14 }}>
      <h3 id="ai-reply" style={{ fontSize: 15, margin: "0 0 8px" }}>
        {t("ai.reply")}
      </h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input
          aria-label={t("ai.goal")}
          placeholder={t("ai.goal")}
          maxLength={300}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          style={{ ...input, flex: 1, minWidth: 180 }}
        />
        <select
          aria-label={t("ai.language")}
          value={language}
          onChange={(e) => setLanguage(e.target.value as "en" | "bn")}
          style={input}
        >
          <option value="bn">বাংলা</option>
          <option value="en">English</option>
        </select>
        <button type="button" style={btn} disabled={write.isPending} onClick={() => write.mutate()}>
          {write.isPending ? t("ai.writing") : text === null ? t("ai.write") : t("ai.again")}
        </button>
      </div>
      {write.error && (
        <p role="alert" style={{ ...warn, marginTop: 8 }}>
          {write.error.message}
        </p>
      )}
      {text !== null && (
        <>
          <textarea
            aria-label={t("ai.draft")}
            rows={7}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCopied(false);
            }}
            style={{ ...input, width: "100%", boxSizing: "border-box", height: "auto", padding: 10, marginTop: 10 }}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <a
              style={{ ...primaryBtn, textDecoration: "none", display: "inline-flex", alignItems: "center" }}
              href={`https://wa.me/${lead.phone.replace(/^\+/, "")}?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("ai.whatsapp")}
            </a>
            <button
              type="button"
              style={btn}
              onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
            >
              {copied ? t("ai.copied") : t("ai.copy")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export interface Receipt {
  found: boolean;
  paidTo: string | null;
  description: string | null;
  amountMinor: number | null;
  currency: string | null;
  paidOn: string | null;
  method: string | null;
}

/** A phone photo is far bigger than reading it needs: at most 1600 pixels a side, as JPEG. */
async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // a see-through PNG would turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** FR-16.3: photograph a receipt to fill in the expense form. */
export function ReceiptReader({ currency, onRead }: { currency: string; onRead: (r: Receipt) => void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const read = useMutation({
    mutationFn: async (file: File) => {
      const image = await shrink(file).catch(() => {
        throw new Error(t("ai.notPicture"));
      });
      return api<Receipt>("/expenses/read-receipt", { token: session?.accessToken ?? "", body: { image } });
    },
    onSuccess: (r) => r.found && onRead(r),
  });
  const r = read.data;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}>
      <label style={{ ...btn, display: "inline-flex", alignItems: "center", cursor: "pointer" }}>
        {read.isPending ? t("ai.reading") : t("ai.receipt")}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="r-sr-only"
          disabled={read.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) read.mutate(file);
          }}
        />
      </label>
      <span role="status" style={quiet}>
        {r && !r.found && t("ai.notReceipt")}
        {r?.found &&
          (r.currency && r.currency !== currency
            ? t("ai.otherCurrency").replace("{c}", r.currency)
            : t("ai.receiptCheck"))}
      </span>
      {read.error && (
        <span role="alert" style={warn}>
          {read.error.message}
        </span>
      )}
    </div>
  );
}
