import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { askText } from "./question";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { VendorBills } from "./bills";
import { Ledger } from "./ledger";
import { Reimbursements } from "./reimbursements";
import { backdrop, btn, field, input, panelBox, primaryBtn, StagePill } from "./ui";

type Status = "draft" | "sent" | "partially_paid" | "paid" | "void";
export interface Invoice {
  id: string;
  number: string;
  quoteId: string | null;
  clientName: string;
  clientPhone?: string | null;
  title: string;
  currency: string;
  issueDate: string;
  dueDate: string;
  status: Status;
  overdue: boolean;
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  voidReason: string | null;
}
interface FullInvoice extends Invoice {
  lines: { description: string; qtyMilli: number; unitPriceMinor: number; vatBp: number; amountMinor: number }[];
  payments: { id: string; amountMinor: number; method: string; paidOn: string; reference: string | null }[];
}

const COLOR: Record<Status | "overdue", string> = {
  draft: "new",
  sent: "quoted",
  partially_paid: "contacted",
  paid: "won",
  void: "lost",
  overdue: "lost",
};
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

/** FR-10.2: the agency's invoices, with what's owed and what's overdue. */
export function FinancePage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["invoices", session?.tenantId, filter],
    queryFn: () =>
      api<{ invoices: Invoice[] }>(`/invoices${filter ? `?status=${filter}` : ""}`, {
        token: session?.accessToken ?? "",
      }),
    enabled: Boolean(session?.accessToken),
  });
  const rows = list.data?.invoices ?? [];
  const owed = rows.filter((i) => i.status !== "void").reduce((a, i) => a + i.balanceMinor, 0);
  const money = (m: number, c = "BDT") => formatMoney(m, c, lang);
  return (
    <main className="r-page">
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)", margin: 0 }}>{t("inv.title")}</h1>
          <p className="r-sub" style={{ margin: "4px 0 0" }} data-testid="inv-owed">
            {t("inv.owed")} {money(owed)}
          </p>
        </div>
        <button type="button" style={primaryBtn} onClick={() => setCreating(true)}>
          {t("inv.new")}
        </button>
      </header>
      <PaymentChecks />
      <VendorBills />
      <Reimbursements />
      <Ledger />
      <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {["", "overdue", "sent", "partially_paid", "paid", "draft", "void"].map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={filter === s}
            type="button"
            style={{ ...btn, ...(filter === s ? { background: "#1f1d1a", color: "#fff" } : {}) }}
            onClick={() => setFilter(s)}
          >
            {t((s ? `inv.st.${s}` : "inv.all") as MessageKey)}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="r-card" style={{ padding: 20 }}>
          {list.isLoading ? "…" : t("inv.empty")}
        </p>
      ) : (
        <table className="r-card" style={{ width: "100%", borderCollapse: "collapse" }}>
          <tbody>
            {rows.map((i) => (
              <tr
                key={i.id}
                onClick={() => setOpen(i.id)}
                style={{ cursor: "pointer", borderBottom: "1px solid #eee" }}
              >
                <td style={td}>
                  <b>{i.number}</b>
                </td>
                <td style={td}>
                  <div style={{ fontWeight: 650 }}>{i.clientName}</div>
                  <div style={{ fontSize: 13, color: "var(--color-muted)" }}>{i.title}</div>
                </td>
                <td style={td}>
                  {t("inv.due")} {i.dueDate}
                </td>
                <td style={td}>
                  <StagePill
                    stage={COLOR[i.overdue ? "overdue" : i.status]}
                    label={t(`inv.st.${i.overdue ? "overdue" : i.status}` as MessageKey)}
                  />
                </td>
                <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {money(i.totalMinor, i.currency)}
                  {i.paidMinor > 0 && i.balanceMinor > 0 && (
                    <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                      {t("inv.balance")} {money(i.balanceMinor, i.currency)}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {creating && (
        <NewInvoice onClose={() => setCreating(false)} onCreated={(id) => (setCreating(false), setOpen(id))} />
      )}
      {/* Outside the app's own page, so that printing it leaves no blank pages behind. */}
      {open && createPortal(<InvoiceDialog id={open} onClose={() => setOpen(null)} />, document.body)}
    </main>
  );
}

const td = { padding: "12px 14px", verticalAlign: "top" } as const;

function NewInvoice({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [f, setF] = useState({ clientName: "", title: "", dueDate: today(), description: "", amount: "", vat: "15" });
  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>("/invoices", {
        token: session?.accessToken ?? "",
        body: {
          clientName: f.clientName,
          title: f.title,
          dueDate: f.dueDate,
          lines: [
            {
              description: f.description || f.title,
              qtyMilli: 1000,
              unitPriceMinor: toMinor(f.amount, "BDT") ?? 0,
              vatBp: Math.round(Number(f.vat || 0) * 100),
            },
          ],
        },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      onCreated(r.id);
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div role="dialog" aria-modal="true" aria-label={t("inv.new")} style={backdrop}>
      <form
        style={{ ...panelBox, width: 460, display: "grid", gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <h2 style={{ margin: 0 }}>{t("inv.new")}</h2>
        <label style={field}>
          {t("inv.client")}
          <input required value={f.clientName} onChange={set("clientName")} style={input} />
        </label>
        <label style={field}>
          {t("inv.what")}
          <input required value={f.title} onChange={set("title")} style={input} />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 10 }}>
          <label style={field}>
            {t("inv.amount")}
            <input required inputMode="decimal" value={f.amount} onChange={set("amount")} style={input} />
          </label>
          <label style={field}>
            {t("inv.vat")}
            <input inputMode="decimal" value={f.vat} onChange={set("vat")} style={input} />
          </label>
        </div>
        <label style={field}>
          {t("inv.dueDate")}
          <input type="date" required value={f.dueDate} onChange={set("dueDate")} style={input} />
        </label>
        {create.error && <p style={{ color: "#b3261e", margin: 0 }}>{create.error.message}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={onClose}>
            {t("pipeline.cancel")}
          </button>
          <button type="submit" style={primaryBtn} disabled={create.isPending}>
            {t("inv.create")}
          </button>
        </div>
      </form>
    </div>
  );
}

function InvoiceDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const token = session?.accessToken ?? "";
  const inv = useQuery({ queryKey: ["invoice", id], queryFn: () => api<FullInvoice>(`/invoices/${id}`, { token }) });
  const [pay, setPay] = useState({ amount: "", method: "cash", paidOn: today(), reference: "" });
  const act = useMutation({
    mutationFn: (a: { path: string; body: object }) =>
      api<FullInvoice>(`/invoices/${id}${a.path}`, { token, body: a.body }),
    onSuccess: (r) => {
      qc.setQueryData(["invoice", id], r);
      void qc.invalidateQueries({ queryKey: ["invoices"] });
      setPay((p) => ({ ...p, amount: "", reference: "" }));
    },
  });
  const i = inv.data;
  const money = (m: number) => formatMoney(m, i?.currency ?? "BDT", lang);
  return (
    <div
      data-print-root
      role="dialog"
      aria-modal="true"
      aria-label={i?.number ?? ""}
      style={backdrop}
      onClick={onClose}
    >
      <div
        data-print
        style={{ ...panelBox, width: 560, display: "grid", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        {!i ? (
          "…"
        ) : (
          <>
            <p style={{ margin: 0, color: "var(--color-muted)", fontSize: 13 }}>{session?.agency}</p>
            <h2 style={{ margin: 0, display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span>
                {i.number} · {i.clientName}
              </span>
              <button type="button" className="no-print" style={btn} onClick={() => window.print()}>
                🖨 {t("inv.print")}
              </button>
            </h2>
            <p style={{ margin: 0 }}>
              {i.title} · {t("inv.due")} {i.dueDate} ·{" "}
              <b>{t(`inv.st.${i.overdue ? "overdue" : i.status}` as MessageKey)}</b>
            </p>
            <table style={{ width: "100%", fontSize: 14 }}>
              <tbody>
                {i.lines.map((l, n) => (
                  <tr key={n}>
                    <td>{l.description}</td>
                    <td style={{ textAlign: "right" }}>{money(l.amountMinor)}</td>
                  </tr>
                ))}
                <tr>
                  <td>{t("inv.vatAmount")}</td>
                  <td style={{ textAlign: "right" }}>{money(i.vatMinor)}</td>
                </tr>
                <tr style={{ fontWeight: 700 }}>
                  <td>{t("inv.total")}</td>
                  <td style={{ textAlign: "right" }}>{money(i.totalMinor)}</td>
                </tr>
                {i.payments.map((p) => (
                  <tr key={p.id} style={{ color: "#1e8e3e" }}>
                    <td>
                      {t("inv.paid")} · {t(`inv.m.${p.method}` as MessageKey)} · {p.paidOn}
                      {p.reference ? ` · ${p.reference}` : ""}
                    </td>
                    <td style={{ textAlign: "right" }}>−{money(p.amountMinor)}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700 }}>
                  <td>{t("inv.balance")}</td>
                  <td style={{ textAlign: "right" }} data-testid="inv-balance">
                    {money(i.balanceMinor)}
                  </td>
                </tr>
              </tbody>
            </table>
            {i.voidReason && <p style={{ margin: 0 }}>🚫 {i.voidReason}</p>}
            {(i.status === "sent" || i.status === "partially_paid") && (
              <form
                style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, alignItems: "end" }}
                onSubmit={(e) => {
                  e.preventDefault();
                  act.mutate({
                    path: "/payments",
                    body: {
                      amountMinor: toMinor(pay.amount, i.currency) ?? 0,
                      method: pay.method,
                      paidOn: pay.paidOn,
                      reference: pay.reference || null,
                    },
                  });
                }}
              >
                <label style={field}>
                  {t("inv.amount")}
                  <input
                    required
                    inputMode="decimal"
                    value={pay.amount}
                    onChange={(e) => setPay({ ...pay, amount: e.target.value })}
                    style={input}
                  />
                </label>
                <label style={field}>
                  {t("inv.method")}
                  <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} style={input}>
                    {["cash", "bank", "bkash", "nagad"].map((m) => (
                      <option key={m} value={m}>
                        {t(`inv.m.${m}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={field}>
                  {t("inv.paidOn")}
                  <input
                    type="date"
                    value={pay.paidOn}
                    onChange={(e) => setPay({ ...pay, paidOn: e.target.value })}
                    style={input}
                  />
                </label>
                <label style={{ ...field, gridColumn: "1 / 3" }}>
                  {t("inv.reference")}
                  <input
                    value={pay.reference}
                    onChange={(e) => setPay({ ...pay, reference: e.target.value })}
                    style={input}
                  />
                </label>
                <button type="submit" style={primaryBtn} disabled={act.isPending}>
                  {t("inv.record")}
                </button>
              </form>
            )}
            {act.error && <p style={{ color: "#b3261e", margin: 0 }}>{act.error.message}</p>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              {(i.status === "draft" || i.status === "sent") && i.paidMinor === 0 && (
                <button
                  type="button"
                  style={btn}
                  onClick={async () => {
                    const reason = await askText(t("inv.voidWhy"));
                    if (reason && reason.trim().length >= 3) act.mutate({ path: "/void", body: { reason } });
                  }}
                >
                  {t("inv.void")}
                </button>
              )}
              {i.status === "draft" && (
                <button type="button" style={primaryBtn} onClick={() => act.mutate({ path: "/send", body: {} })}>
                  {t("inv.send")}
                </button>
              )}
              <button type="button" style={btn} onClick={onClose}>
                {t("pipeline.close")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type Claim = {
  id: string;
  invoiceNumber: string;
  clientName: string;
  amountMinor: number;
  currency: string;
  method: string;
  reference: string;
  paidOn: string;
};

/** Payments clients reported on their page (FR-10.4): check the bKash, Nagad or bank statement, then verify or reject. */
function PaymentChecks() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const claims = useQuery({
    queryKey: ["claims", session?.tenantId],
    queryFn: () => api<{ claims: Claim[] }>("/invoices/claims?status=pending", { token }),
    enabled: Boolean(token),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; verify: boolean; note?: string }) =>
      api(`/invoices/claims/${v.id}/${v.verify ? "verify" : "reject"}`, {
        token,
        method: "POST",
        ...(v.verify ? {} : { body: { note: v.note } }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["claims"] });
      void qc.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
  const list = claims.data?.claims ?? [];
  if (list.length === 0) return null;
  return (
    <section
      className="r-card"
      style={{ padding: 14, borderLeft: "4px solid var(--color-blue)" }}
      aria-labelledby="checks"
    >
      <h2 id="checks" style={{ margin: "0 0 4px", fontSize: 17 }}>
        {t("claims.title")} ({list.length})
      </h2>
      <p style={{ margin: "0 0 8px", color: "var(--color-muted)" }}>{t("claims.sub")}</p>
      {decide.error && <p style={{ color: "#b3261e" }}>{decide.error.message}</p>}
      {list.map((c) => (
        <div
          key={c.id}
          data-testid="claim"
          style={{
            display: "flex",
            gap: 12,
            alignItems: "center",
            flexWrap: "wrap",
            padding: "8px 0",
            borderTop: "1px solid var(--color-line)",
          }}
        >
          <div style={{ flex: "1 1 260px" }}>
            <b>{formatMoney(c.amountMinor, c.currency, lang)}</b> ·{" "}
            {c.method === "bkash" ? "bKash" : c.method === "nagad" ? "Nagad" : c.method} · <code>{c.reference}</code>
            <br />
            <small>
              {c.clientName} · {c.invoiceNumber} · {c.paidOn}
            </small>
          </div>
          <button
            type="button"
            style={primaryBtn}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ id: c.id, verify: true })}
          >
            {t("claims.verify")}
          </button>
          <button
            type="button"
            style={btn}
            disabled={decide.isPending}
            onClick={async () => {
              const note = await askText(t("claims.why"));
              if (note?.trim()) decide.mutate({ id: c.id, verify: false, note: note.trim() });
            }}
          >
            {t("claims.reject")}
          </button>
        </div>
      ))}
    </section>
  );
}
