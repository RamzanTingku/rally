import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatMoney, fromMinor, LINE_UNITS, percentOf, quoteTotals, toMinor, type LineUnit } from "@rally/shared";
import { api, ApiError } from "./api";
import { useAgency } from "./agency";
import { useCatalog } from "./catalogue";
import { MarginApproval, QuoteApprovals } from "./margin";
import { askYes } from "./question";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { MessageToQuote, useAiOn } from "./ai";
import { backdrop, btn, field, input, panelBox, primaryBtn, StagePill } from "./ui";

type Status = "draft" | "sent" | "accepted" | "declined" | "expired" | "revised";

export interface QuoteListItem {
  id: string;
  number: number;
  revision: number;
  clientName: string;
  title: string;
  eventDate: string | null;
  guests: number;
  currency: string;
  status: Status;
  totalMinor: number;
  marginMinor: number;
  validUntil: string;
  updatedAt: string;
}

interface Line {
  section: string | null;
  catalogItemId: string | null;
  name: string;
  description: string | null;
  unit: LineUnit;
  qtyMilli: number;
  unitPriceMinor: number;
  unitCostMinor: number;
  discountBp: number;
}

interface Quote {
  id: string;
  number: number;
  leadId: string | null;
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  title: string;
  eventDate: string | null;
  guests: number;
  currency: string;
  discountBp: number;
  vatBp: number;
  notes: string | null;
  terms: string | null;
  validUntil: string;
  status: Status;
  version: number;
  lines: Line[];
  sentAt: string | null;
  sentVia: string | null;
  link: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  revision: number;
  previousId: string | null;
  nextId: string | null;
  changeNote: string | null;
  changesRequestedAt: string | null;
  acceptedAt: string | null;
  acceptedName: string | null;
}

/** Statuses borrow the pipeline's colours: draft blue, sent amber, accepted green. */
const STATUS_STAGE: Record<Status, string> = {
  draft: "new",
  sent: "quoted",
  accepted: "won",
  declined: "lost",
  expired: "lost",
  revised: "contacted",
};

/** Q-0007, and Q-0007 v2 for the version made when the client asked for changes (FR-4.6). */
export const quoteNumber = (n: number, revision = 1) =>
  `Q-${String(n).padStart(4, "0")}${revision > 1 ? ` v${revision}` : ""}`;

/** FR-4.3: every quote, with its total and margin at a glance. */
export function QuotesPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [reading, setReading] = useState(false);
  const aiOn = useAiOn();
  const agency = useAgency();
  const navigate = useNavigate();
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  const quotes = useQuery({
    queryKey: ["quotes", session?.tenantId, qs],
    queryFn: () => api<{ quotes: QuoteListItem[] }>(`/quotes${qs}`, { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  return (
    <main className="r-page">
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.quotes")}</h1>
          <p className="r-sub">{t("quote.lead")}</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {aiOn && (
            <button type="button" style={btn} onClick={() => setReading(true)}>
              ✨ {t("ai.fromMessage")}
            </button>
          )}
          <button type="button" style={primaryBtn} onClick={() => setCreating(true)}>
            {t("quote.new")}
          </button>
        </div>
      </header>
      <QuoteApprovals />
      <input
        type="search"
        aria-label={t("quote.search")}
        placeholder={t("quote.search")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ ...input, minWidth: 280, marginBottom: 12 }}
      />
      {quotes.data?.quotes.length === 0 && (
        <p className="r-card" style={{ padding: 20, color: "var(--color-muted)" }}>
          {t("quote.empty")}
        </p>
      )}
      {quotes.data && quotes.data.quotes.length > 0 && (
        <div className="r-card" style={{ overflowX: "auto" }}>
          <table className="r-table" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th style={th}>{t("quote.number")}</th>
                <th style={th}>{t("quote.client")}</th>
                <th style={th}>{t("quote.eventDate")}</th>
                <th style={{ ...th, textAlign: "right" }}>{t("quote.total")}</th>
                <th style={{ ...th, textAlign: "right" }}>{t("cat.margin")}</th>
                <th style={th}>{t("quote.status")}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.data.quotes.map((x) => (
                <tr
                  key={x.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => void navigate({ to: "/quotes/$quoteId", params: { quoteId: x.id } })}
                >
                  <td style={{ ...td, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                    <a
                      href={`/quotes/${x.id}`}
                      onClick={(e) => e.preventDefault()}
                      style={{ fontWeight: 650, color: "inherit" }}
                    >
                      {quoteNumber(x.number, x.revision)}
                    </a>
                  </td>
                  <td style={td}>
                    <div style={{ fontWeight: 650 }}>{x.clientName}</div>
                    <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                      {x.title} · {x.guests} {t("inbox.guests")}
                    </div>
                  </td>
                  <td style={{ ...td, whiteSpace: "nowrap", fontSize: 13 }}>
                    {x.eventDate
                      ? new Date(x.eventDate).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })
                      : "—"}
                  </td>
                  <td style={num} data-label={t("quote.total")}>
                    {formatMoney(x.totalMinor, x.currency, lang)}
                  </td>
                  <td style={{ ...num, color: x.marginMinor < 0 ? "#b3261e" : undefined }} data-label={t("cat.margin")}>
                    {formatMoney(x.marginMinor, x.currency, lang)}
                  </td>
                  <td style={td}>
                    <StagePill stage={STATUS_STAGE[x.status]} label={t(`quote.st.${x.status}` as MessageKey)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {reading && (
        <MessageToQuote
          currency={agency.data?.currency ?? "BDT"}
          onClose={() => setReading(false)}
          onCreated={(id) => void navigate({ to: "/quotes/$quoteId", params: { quoteId: id } })}
        />
      )}
      {creating && (
        <NewQuoteDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => void navigate({ to: "/quotes/$quoteId", params: { quoteId: id } })}
        />
      )}
    </main>
  );
}

export interface NewQuoteInput {
  clientName: string;
  clientPhone?: string | null;
  clientEmail?: string | null;
  title: string;
  eventDate?: string | null;
  guests: number;
  leadId?: string | null;
}

/** Starts a draft; from an enquiry the fields arrive filled in (FR-3.16). */
export function NewQuoteDialog({
  initial,
  onClose,
  onCreated,
}: {
  initial?: NewQuoteInput;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useI18n();
  const { session } = useSession();
  const agency = useAgency();
  const qc = useQueryClient();
  const [clientName, setClientName] = useState(initial?.clientName ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [eventDate, setEventDate] = useState(initial?.eventDate ?? "");
  const [guests, setGuests] = useState(String(initial?.guests ?? ""));
  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>("/quotes", {
        token: session?.accessToken ?? "",
        body: {
          clientName: clientName.trim(),
          clientPhone: initial?.clientPhone ?? null,
          clientEmail: initial?.clientEmail ?? null,
          title: title.trim(),
          eventDate: eventDate || null,
          guests: Math.max(0, Math.trunc(Number(guests) || 0)),
          currency: agency.data?.currency ?? "BDT",
          leadId: initial?.leadId ?? null,
        },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["quotes"] });
      onCreated(r.id);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (clientName.trim() && title.trim()) create.mutate();
  };
  return (
    <div role="dialog" aria-modal="true" aria-label={t("quote.new")} style={backdrop}>
      <form onSubmit={submit} className="r-pop" style={{ ...panelBox, width: 440, display: "grid", gap: 14 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-heading)" }}>{t("quote.new")}</h2>
        <label style={field}>
          {t("quote.client")}
          <input autoFocus required value={clientName} onChange={(e) => setClientName(e.target.value)} style={input} />
        </label>
        <label style={field}>
          {t("quote.title")}
          <input
            required
            placeholder={t("quote.titleHint")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            style={input}
          />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={field}>
            {t("quote.eventDate")}
            <input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} style={input} />
          </label>
          <label style={field}>
            {t("pipeline.guests")}
            <input inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value)} style={input} />
          </label>
        </div>
        {create.error && <p style={err}>{create.error.message}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={onClose}>
            {t("pipeline.cancel")}
          </button>
          <button type="submit" style={primaryBtn} disabled={!clientName.trim() || !title.trim() || create.isPending}>
            {t("quote.create")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** A line while it is being edited: amounts stay as typed until they are valid. */
interface Draft extends Omit<Line, "qtyMilli" | "unitPriceMinor" | "unitCostMinor" | "discountBp"> {
  key: string;
  qty: string;
  price: string;
  cost: string;
  discount: string;
}

let keySeq = 0;
const nextKey = () => `l${++keySeq}`;
const pct = (bp: number) => (bp ? String(bp / 100) : "");
const toDraft = (l: Line, currency: string): Draft => ({
  ...l,
  key: nextKey(),
  qty: String(l.qtyMilli / 1000),
  price: fromMinor(l.unitPriceMinor, currency),
  cost: fromMinor(l.unitCostMinor, currency),
  discount: pct(l.discountBp),
});
function amount(text: string, currency: string): number | undefined {
  try {
    return text.trim() ? toMinor(text, currency) : 0;
  } catch {
    return undefined;
  }
}
const bp = (text: string) => {
  const n = Number(text.replace(",", ".") || 0);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : undefined;
};
const milli = (text: string) => {
  const n = Number(text.replace(",", ".") || 0);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : undefined;
};

/** FR-4.3: sections and lines, per-head pricing, discounts, VAT, and a margin only the team sees. */
export function QuoteEditorPage() {
  const { quoteId } = useParams({ strict: false }) as { quoteId: string };
  const { session } = useSession();
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const quote = useQuery({
    queryKey: ["quote", quoteId],
    queryFn: () => api<Quote>(`/quotes/${quoteId}`, { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
  const catalog = useCatalog();
  const [form, setForm] = useState<Quote | null>(null);
  const [lines, setLines] = useState<Draft[]>([]);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (quote.data) {
      setForm(quote.data);
      setLines(quote.data.lines.map((l) => toDraft(l, quote.data.currency)));
    }
  }, [quote.data]);

  const currency = form?.currency ?? "BDT";
  const parsed = useMemo(
    () =>
      lines.map((d) => ({
        d,
        qtyMilli: milli(d.qty),
        unitPriceMinor: amount(d.price, currency),
        unitCostMinor: amount(d.cost, currency),
        discountBp: bp(d.discount),
      })),
    [lines, currency],
  );
  const valid = parsed.every(
    (p) =>
      p.qtyMilli !== undefined &&
      p.unitPriceMinor !== undefined &&
      p.unitCostMinor !== undefined &&
      p.discountBp !== undefined &&
      p.d.name.trim(),
  );
  const cleanLines: Line[] = parsed.map((p) => ({
    section: p.d.section?.trim() || null,
    catalogItemId: p.d.catalogItemId,
    name: p.d.name.trim(),
    description: p.d.description,
    unit: p.d.unit,
    qtyMilli: p.qtyMilli ?? 0,
    unitPriceMinor: p.unitPriceMinor ?? 0,
    unitCostMinor: p.unitCostMinor ?? 0,
    discountBp: p.discountBp ?? 0,
  }));
  const totals = form
    ? quoteTotals({ lines: cleanLines, guests: form.guests, discountBp: form.discountBp, vatBp: form.vatBp })
    : null;

  const save = useMutation({
    mutationFn: () => {
      if (!form) throw new Error("not loaded");
      const { clientName, clientPhone, clientEmail, title, eventDate, guests, discountBp, vatBp, notes, terms } = form;
      return api<{ id: string; version: number }>(`/quotes/${quoteId}`, {
        method: "PUT",
        token: session?.accessToken ?? "",
        body: {
          clientName,
          clientPhone,
          clientEmail,
          title,
          eventDate,
          guests,
          discountBp,
          vatBp,
          notes,
          terms,
          validUntil: form.validUntil,
          version: form.version,
          lines: cleanLines,
        },
      });
    },
    onSuccess: (r) => {
      setForm((f) => (f ? { ...f, version: r.version } : f));
      setSaved(true);
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ["quotes"] });
    },
  });
  const conflict = save.error instanceof ApiError && save.error.problem.status === 409;

  if (quote.isError) return <main className="r-page">{t("quote.notFound")}</main>;
  if (!form || !totals) return <main className="r-page" aria-busy="true" />;
  const money = (m: number) => formatMoney(m, currency, lang);
  const editable = form.status === "draft";
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const set = (patch: Partial<Quote>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
    setDirty(true);
  };
  const setLine = (key: string, patch: Partial<Draft>) => {
    setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setSaved(false);
    setDirty(true);
  };

  const addFromCatalog = (value: string) => {
    if (!catalog.data || !value) return;
    const item = catalog.data.items.find((i) => i.id === value);
    const pkg = catalog.data.packages.find((p) => p.id === value);
    const added: Line[] = item
      ? [
          {
            section: item.category,
            catalogItemId: item.id,
            name: item.name,
            description: item.description,
            unit: item.unit,
            qtyMilli: 1000,
            unitPriceMinor: item.priceMinor,
            unitCostMinor: item.costMinor,
            discountBp: 0,
          },
        ]
      : (pkg?.parts.map((p) => ({
          section: pkg.name,
          catalogItemId: p.itemId,
          name: p.name,
          description: null,
          unit: p.unit,
          qtyMilli: p.qtyMilli,
          unitPriceMinor: p.priceMinor,
          unitCostMinor: p.costMinor,
          discountBp: 0,
        })) ?? []);
    setLines([...lines, ...added.map((l) => toDraft(l, currency))]);
    setSaved(false);
    setDirty(true);
  };
  const addCustom = () => {
    setLines([
      ...lines,
      toDraft(
        {
          section: lines.at(-1)?.section ?? null,
          catalogItemId: null,
          name: "",
          description: null,
          unit: "each",
          qtyMilli: 1000,
          unitPriceMinor: 0,
          unitCostMinor: 0,
          discountBp: 0,
        },
        currency,
      ),
    ]);
    setSaved(false);
    setDirty(true);
  };

  return (
    <main className="r-page">
      <header>
        <div>
          <p className="r-sub" style={{ margin: 0 }}>
            {quoteNumber(form.number, form.revision)} ·{" "}
            <StagePill stage={STATUS_STAGE[form.status]} label={t(`quote.st.${form.status}` as MessageKey)} />
          </p>
          <h1 style={{ fontFamily: "var(--font-heading)", margin: "6px 0 0" }}>{form.title || t("quote.untitled")}</h1>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {saved && <span style={{ color: "#1e8e3e", fontSize: 14 }}>{t("quote.saved")}</span>}
          <button
            type="button"
            style={btn}
            disabled={!editable || !valid || save.isPending}
            onClick={() => save.mutate()}
          >
            {t("cat.save")}
          </button>
          {(form.status === "sent" || form.status === "expired") && <EditSent quoteId={quoteId} />}
          {(form.status === "draft" || form.status === "sent") && (
            <button
              type="button"
              style={primaryBtn}
              disabled={!valid || lines.length === 0 || save.isPending}
              title={lines.length === 0 ? t("quote.noLines") : undefined}
              onClick={() =>
                dirty && editable ? save.mutate(undefined, { onSuccess: () => setSending(true) }) : setSending(true)
              }
            >
              {form.status === "sent" ? t("quote.sendAgain") : t("quote.send")}
            </button>
          )}
        </div>
      </header>
      {conflict && (
        <p className="r-card" style={{ ...err, padding: 20 }}>
          {save.error?.message}{" "}
          <button type="button" style={btn} onClick={() => void quote.refetch()}>
            {t("quote.reload")}
          </button>
        </p>
      )}
      {save.error && !conflict && <p style={err}>{save.error.message}</p>}
      {form.status === "draft" && quote.data && <MarginApproval quoteId={quoteId} version={quote.data.version} />}
      {form.changeNote && (
        <div className="r-card" style={{ padding: 20, borderLeft: "4px solid #e0a800" }}>
          <div style={{ fontWeight: 650 }}>
            ✏️ {t("quote.clientAsked")}{" "}
            {form.previousId && (
              <Link to="/quotes/$quoteId" params={{ quoteId: form.previousId }}>
                {t("quote.seePrevious")}
              </Link>
            )}
          </div>
          <p style={{ margin: "6px 0 0", whiteSpace: "pre-line" }}>“{form.changeNote}”</p>
        </div>
      )}
      {form.status === "revised" && form.nextId && (
        <p className="r-card" style={{ padding: 20 }}>
          {t("quote.revisedNote")}{" "}
          <Link to="/quotes/$quoteId" params={{ quoteId: form.nextId }}>
            {quoteNumber(form.number, form.revision + 1)}
          </Link>
        </p>
      )}
      {form.status === "accepted" && form.acceptedAt && (
        <p className="r-card" data-testid="quote-accepted" style={{ padding: 20, borderLeft: "4px solid #1e8e3e" }}>
          ✅ {t("quote.acceptedBy").replace("{name}", form.acceptedName ?? "")} · {when(form.acceptedAt)}
        </p>
      )}
      {form.sentAt && (
        <p className="r-card" style={{ padding: 20, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <span>
            📤 {t("quote.sentOn")} {when(form.sentAt)} · {t(`quote.via.${form.sentVia ?? "link"}` as MessageKey)}
          </span>
          <span data-testid="quote-opens" style={{ fontWeight: 600 }}>
            {form.openCount > 0 && form.lastOpenedAt
              ? `👀 ${form.openCount === 1 ? t("quote.openedOnce") : t("quote.opened").replace("{n}", String(form.openCount))} · ${when(form.lastOpenedAt)}`
              : t("quote.notOpened")}
          </span>
          {form.link && <CopyLink link={form.link} />}
          {form.link && <ResetLink quoteId={form.id} />}
        </p>
      )}
      {!editable && !["sent", "accepted", "revised", "expired"].includes(form.status) && (
        <p className="r-card" style={{ padding: 20 }}>
          {t("quote.locked")}
        </p>
      )}
      {sending && (
        <SendDialog
          quote={form}
          onClose={() => setSending(false)}
          onSent={() => {
            setSending(false);
            void quote.refetch();
            void qc.invalidateQueries({ queryKey: ["quotes"] });
          }}
        />
      )}

      {/* A sent quote is read-only: without this its boxes look editable but nothing can be saved. */}
      <fieldset
        disabled={!editable}
        style={{
          display: "grid",
          gap: 20,
          gridTemplateColumns: "minmax(0, 1fr) 320px",
          alignItems: "start",
          border: 0,
          margin: 0,
          padding: 0,
          minWidth: 0,
        }}
        className="r-quote"
      >
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0, 1fr)" }}>
          <section
            className="r-card"
            style={{
              padding: 20,
              display: "grid",
              gap: 12,
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            }}
          >
            <label style={field}>
              {t("quote.client")}
              <input value={form.clientName} onChange={(e) => set({ clientName: e.target.value })} style={input} />
            </label>
            <label style={field}>
              {t("quote.clientEmail")}
              <input
                type="email"
                value={form.clientEmail ?? ""}
                onChange={(e) => set({ clientEmail: e.target.value || null })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("quote.clientPhone")}
              <input
                inputMode="tel"
                value={form.clientPhone ?? ""}
                onChange={(e) => set({ clientPhone: e.target.value || null })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("quote.title")}
              <input value={form.title} onChange={(e) => set({ title: e.target.value })} style={input} />
            </label>
            <label style={field}>
              {t("quote.eventDate")}
              <input
                type="date"
                value={form.eventDate ?? ""}
                onChange={(e) => set({ eventDate: e.target.value || null })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("pipeline.guests")}
              <input
                inputMode="numeric"
                value={String(form.guests)}
                onChange={(e) => set({ guests: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
                style={input}
              />
            </label>
            <label style={field}>
              {t("quote.validUntil")}
              <input
                type="date"
                value={form.validUntil}
                onChange={(e) => e.target.value && set({ validUntil: e.target.value })}
                style={input}
              />
            </label>
          </section>

          <section className="r-card r-lines" style={{ padding: 0 }}>
            <table className="r-table">
              <thead>
                <tr>
                  <th className="r-l-section">{t("quote.section")}</th>
                  <th className="r-l-item">{t("cat.item")}</th>
                  <th className="r-l-unit">{t("cat.unit")}</th>
                  <th className="r-l-qty">{t("cat.qty")}</th>
                  <th className="r-l-price">{t("cat.price")}</th>
                  <th className="r-l-cost">{t("cat.cost")}</th>
                  <th className="r-l-disc">{t("quote.lineDiscount")}</th>
                  <th className="r-l-amount">{t("quote.amount")}</th>
                  <th className="r-l-remove" />
                </tr>
              </thead>
              <tbody>
                {parsed.map(({ d, ...p }, i) => {
                  const lt = totals.lines[i];
                  const bad = (v: unknown) => (v === undefined ? { outline: "2px solid #b3261e" } : {});
                  return (
                    <tr key={d.key}>
                      <td className="r-l-section" data-label={t("quote.section")}>
                        <input
                          aria-label={t("quote.section")}
                          value={d.section ?? ""}
                          onChange={(e) => setLine(d.key, { section: e.target.value })}
                          style={{ ...input }}
                        />
                      </td>
                      <td className="r-l-item" data-label={t("cat.item")}>
                        <input
                          aria-label={t("cat.name")}
                          value={d.name}
                          onChange={(e) => setLine(d.key, { name: e.target.value })}
                          style={{ ...input, ...(d.name.trim() ? {} : bad(undefined)) }}
                        />
                      </td>
                      <td className="r-l-unit" data-label={t("cat.unit")}>
                        <select
                          aria-label={t("cat.unit")}
                          value={d.unit}
                          onChange={(e) => setLine(d.key, { unit: e.target.value as LineUnit })}
                          style={input}
                        >
                          {LINE_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {t(`unit.${u}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="r-l-qty" data-label={t("cat.qty")}>
                        <input
                          aria-label={t("cat.qty")}
                          inputMode="decimal"
                          disabled={d.unit === "per_guest"}
                          title={d.unit === "per_guest" ? t("cat.followsGuests") : undefined}
                          value={d.unit === "per_guest" ? String(form.guests) : d.qty}
                          onChange={(e) => setLine(d.key, { qty: e.target.value })}
                          style={{ ...input, ...bad(p.qtyMilli) }}
                        />
                      </td>
                      <td className="r-l-price" data-label={t("cat.price")}>
                        <input
                          aria-label={t("cat.price")}
                          inputMode="decimal"
                          value={d.price}
                          onChange={(e) => setLine(d.key, { price: e.target.value })}
                          style={{ ...input, ...bad(p.unitPriceMinor) }}
                        />
                      </td>
                      <td className="r-l-cost" data-label={t("cat.cost")}>
                        <input
                          aria-label={t("cat.cost")}
                          inputMode="decimal"
                          value={d.cost}
                          onChange={(e) => setLine(d.key, { cost: e.target.value })}
                          style={{ ...input, background: "#faf8f2", ...bad(p.unitCostMinor) }}
                        />
                      </td>
                      <td className="r-l-disc" data-label={t("quote.lineDiscount")}>
                        <input
                          aria-label={t("quote.lineDiscount")}
                          inputMode="decimal"
                          placeholder="0"
                          value={d.discount}
                          onChange={(e) => setLine(d.key, { discount: e.target.value })}
                          style={{ ...input, ...bad(p.discountBp) }}
                        />
                      </td>
                      <td className="r-l-amount" data-label={t("quote.amount")}>
                        {lt ? money(lt.grossMinor - percentOf(lt.grossMinor, p.discountBp ?? 0)) : ""}
                      </td>
                      <td className="r-l-remove">
                        <button
                          type="button"
                          aria-label={t("cat.remove")}
                          style={btn}
                          onClick={() => {
                            setLines(lines.filter((l) => l.key !== d.key));
                            setSaved(false);
                            setDirty(true);
                          }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {lines.length === 0 && (
              <p style={{ padding: "4px 20px", color: "var(--color-muted)" }}>{t("quote.noLines")}</p>
            )}
            <div style={{ display: "flex", gap: 8, padding: "12px 20px 20px", flexWrap: "wrap" }}>
              <select
                aria-label={t("quote.addFromCatalog")}
                value=""
                onChange={(e) => addFromCatalog(e.target.value)}
                style={{ ...input, minWidth: 260 }}
              >
                <option value="">{t("quote.addFromCatalog")}</option>
                {(catalog.data?.packages.length ?? 0) > 0 && (
                  <optgroup label={t("cat.packages")}>
                    {catalog.data!.packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label={t("cat.item")}>
                  {catalog.data?.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {formatMoney(i.priceMinor, i.currency, lang)} {t(`unit.${i.unit}` as MessageKey)}
                    </option>
                  ))}
                </optgroup>
              </select>
              <button type="button" style={btn} onClick={addCustom}>
                + {t("quote.customLine")}
              </button>
            </div>
          </section>

          <section className="r-card" style={{ padding: 20, display: "grid", gap: 12, gridTemplateColumns: "1fr 1fr" }}>
            <label style={field}>
              {t("quote.notes")}
              <textarea
                rows={3}
                value={form.notes ?? ""}
                onChange={(e) => set({ notes: e.target.value || null })}
                style={{ ...input, height: "auto", padding: 8 }}
              />
            </label>
            <label style={field}>
              {t("quote.terms")}
              <textarea
                rows={3}
                placeholder={t("quote.termsHint")}
                value={form.terms ?? ""}
                onChange={(e) => set({ terms: e.target.value || null })}
                style={{ ...input, height: "auto", padding: 8 }}
              />
            </label>
          </section>
        </div>

        <aside style={{ display: "grid", gap: 16, position: "sticky", top: 16 }}>
          <section className="r-card" style={{ padding: 20 }} aria-label={t("quote.total")}>
            <dl style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "8px 12px", margin: 0 }}>
              <dt>{t("quote.subtotal")}</dt>
              <dd style={ddNum}>{money(totals.subtotalMinor)}</dd>
              <dt style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {t("quote.discount")}
                <input
                  aria-label={t("quote.discountPct")}
                  inputMode="decimal"
                  value={pct(form.discountBp)}
                  placeholder="0"
                  onChange={(e) => {
                    const v = bp(e.target.value);
                    if (v !== undefined) set({ discountBp: v });
                  }}
                  style={{ ...input, width: 52, height: 30 }}
                />
                %
              </dt>
              <dd style={ddNum}>−{money(totals.discountMinor)}</dd>
              <dt style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {t("quote.vat")}
                <input
                  aria-label={t("quote.vatPct")}
                  inputMode="decimal"
                  value={pct(form.vatBp)}
                  placeholder="0"
                  onChange={(e) => {
                    const v = bp(e.target.value);
                    if (v !== undefined) set({ vatBp: v });
                  }}
                  style={{ ...input, width: 52, height: 30 }}
                />
                %
              </dt>
              <dd style={ddNum}>{money(totals.vatMinor)}</dd>
              <dt style={{ fontWeight: 700, fontSize: 18, borderTop: "1px solid #e6e2d8", paddingTop: 10 }}>
                {t("quote.total")}
              </dt>
              <dd
                style={{ ...ddNum, fontWeight: 700, fontSize: 18, borderTop: "1px solid #e6e2d8", paddingTop: 10 }}
                data-testid="quote-total"
              >
                {money(totals.totalMinor)}
              </dd>
            </dl>
          </section>
          <section
            className="r-card"
            style={{ padding: 20, background: "#fbf7ea", border: "1px dashed #d9c58a" }}
            aria-label={t("quote.internal")}
          >
            <h2 style={{ fontSize: 13, margin: "0 0 10px", textTransform: "uppercase", letterSpacing: ".04em" }}>
              🔒 {t("quote.internal")}
            </h2>
            <dl style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "6px 12px", margin: 0 }}>
              <dt>{t("quote.cost")}</dt>
              <dd style={ddNum}>{money(totals.costMinor)}</dd>
              <dt>{t("cat.margin")}</dt>
              <dd
                style={{ ...ddNum, fontWeight: 700, color: totals.marginBp < 1500 ? "#b3261e" : "#1e8e3e" }}
                data-testid="quote-margin"
              >
                {money(totals.marginMinor)} · {(totals.marginBp / 100).toFixed(1)}%
              </dd>
            </dl>
            {totals.marginBp < 1500 && totals.netMinor > 0 && (
              <p style={{ ...err, marginTop: 10 }}>{t("quote.lowMargin")}</p>
            )}
          </section>
        </aside>
      </fieldset>
    </main>
  );
}

function CopyLink({ link }: { link: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      style={btn}
      onClick={() => {
        void navigator.clipboard?.writeText(link);
        setCopied(true);
      }}
    >
      🔗 {copied ? t("inbox.copied") : t("quote.copyLink")}
    </button>
  );
}

/** FR-2.8: a new private link when the old one went to the wrong person; the old one stops at once. */
/** A sent quote is closed to changes: this opens its next version as a draft. The client's link moves to it once sent. */
function EditSent({ quoteId }: { quoteId: string }) {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const revise = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/quotes/${quoteId}/revise`, { token: session?.accessToken ?? "", method: "POST" }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["quote", quoteId] });
      void qc.invalidateQueries({ queryKey: ["quotes"] });
      void navigate({ to: "/quotes/$quoteId", params: { quoteId: r.id } });
    },
  });
  return (
    <>
      <button
        type="button"
        style={btn}
        disabled={revise.isPending}
        onClick={async () => {
          if (await askYes(t("quote.editSentAsk"))) revise.mutate();
        }}
      >
        ✏️ {t("quote.editSent")}
      </button>
      {revise.isError && (
        <span role="alert" style={{ color: "#b3261e" }}>
          {revise.error.message}
        </span>
      )}
    </>
  );
}

function ResetLink({ quoteId }: { quoteId: string }) {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const reset = useMutation({
    mutationFn: () =>
      api<{ link: string }>(`/quotes/${quoteId}/link/reset`, { token: session?.accessToken ?? "", method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["quote", quoteId] }),
  });
  return (
    <>
      <button
        type="button"
        style={btn}
        disabled={reset.isPending}
        onClick={async () => {
          if (await askYes(t("quote.resetLinkAsk"))) reset.mutate();
        }}
      >
        ♻️ {t("quote.resetLink")}
      </button>
      {reset.isSuccess && <span role="status">{t("quote.resetLinkDone")}</span>}
      {reset.isError && (
        <span role="alert" style={{ color: "#b3261e" }}>
          {reset.error.message}
        </span>
      )}
    </>
  );
}

/** FR-4.5: by email (Rally sends it), WhatsApp (opens a ready message) or a link to paste anywhere. */
function SendDialog({ quote, onClose, onSent }: { quote: Quote; onClose: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const [via, setVia] = useState<"email" | "whatsapp" | "link">(
    quote.clientEmail ? "email" : quote.clientPhone ? "whatsapp" : "link",
  );
  const [message, setMessage] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () =>
      api<{ link: string; whatsappUrl: string | null }>(`/quotes/${quote.id}/send`, {
        token: session?.accessToken ?? "",
        body: { via, ...(message.trim() ? { message: message.trim() } : {}) },
      }),
    onSuccess: (r) => {
      if (r.whatsappUrl) window.open(r.whatsappUrl, "_blank", "noopener");
      if (via === "link") setLink(r.link);
      else onSent();
    },
  });
  const missing =
    (via === "email" && !quote.clientEmail && t("quote.needEmail")) ||
    (via === "whatsapp" && !quote.clientPhone && t("quote.needPhone")) ||
    null;
  return (
    <div role="dialog" aria-modal="true" aria-label={t("quote.send")} style={backdrop}>
      <form
        className="r-pop"
        style={{ ...panelBox, width: 460, display: "grid", gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!missing) send.mutate();
        }}
      >
        <h2 style={{ margin: 0, fontFamily: "var(--font-heading)" }}>
          {t("quote.send")} {quoteNumber(quote.number, quote.revision)}
        </h2>
        {link ? (
          <>
            <p style={{ margin: 0 }}>{t("quote.linkReady")}</p>
            <input readOnly value={link} style={input} onFocus={(e) => e.currentTarget.select()} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <CopyLink link={link} />
              <button type="button" style={primaryBtn} onClick={onSent}>
                {t("pipeline.close")}
              </button>
            </div>
          </>
        ) : (
          <>
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
              {(["email", "whatsapp", "link"] as const).map((v) => (
                <label key={v} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="radio" name="via" checked={via === v} onChange={() => setVia(v)} />
                  {t(`quote.via.${v}` as MessageKey)}
                  <span style={{ color: "var(--color-muted)", fontSize: 13 }}>
                    {v === "email" ? (quote.clientEmail ?? "") : v === "whatsapp" ? (quote.clientPhone ?? "") : ""}
                  </span>
                </label>
              ))}
            </fieldset>
            {via !== "link" && (
              <label style={field}>
                {t("quote.message")}
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  style={{ ...input, height: "auto", padding: 8 }}
                />
              </label>
            )}
            {missing && <p style={err}>{missing}</p>}
            {send.error && <p style={err}>{send.error.message}</p>}
            <p style={{ margin: 0, fontSize: 13, color: "var(--color-muted)" }}>{t("quote.sendNote")}</p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" style={btn} onClick={onClose}>
                {t("pipeline.cancel")}
              </button>
              <button type="submit" style={primaryBtn} disabled={Boolean(missing) || send.isPending}>
                {t("quote.send")}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

const th = { padding: "12px 20px", fontWeight: 600, whiteSpace: "nowrap" } as const;
const td = { padding: "14px 20px", verticalAlign: "middle" } as const;
const num = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } as const;
const ddNum = { margin: 0, textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;
const err = { color: "#b3261e", fontSize: 13, margin: 0, fontWeight: 500 } as const;
