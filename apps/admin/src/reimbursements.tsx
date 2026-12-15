import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

interface Move {
  from: string;
  to: string;
  amountMinor: number;
}
interface State {
  balances: { party: string; balanceMinor: number }[];
  suggested: Move[];
  history: (Move & { id: string; note: string | null; paidOn: string })[];
}

/** Reimbursements and settle-up (FR-11.4): who is owed money, the fewest transfers to settle, and advances. */
export function Reimbursements() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const state = useQuery({
    queryKey: ["reimbursements"],
    queryFn: () => api<State>("/reimbursements", { token }),
    enabled: Boolean(token),
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string }[] }>("/team", { token }),
    enabled: Boolean(token),
  });
  const name = (party: string) =>
    party === "agency" ? t("reim.agency") : (team.data?.members.find((m) => m.userId === party)?.name ?? "…");
  const money = (m: number) => formatMoney(m, "BDT", lang);
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const blank = { from: "agency", to: "", amount: "", note: "" };
  const [f, setF] = useState(blank);
  const record = useMutation({
    mutationFn: (m: Move & { note?: string }) =>
      api("/reimbursements", { token, body: { ...m, currency: "BDT", paidOn: today } }),
    onSuccess: () => {
      setF(blank);
      void qc.invalidateQueries({ queryKey: ["reimbursements"] });
    },
  });
  const s = state.data;
  const parties = [{ userId: "agency", name: t("reim.agency") }, ...(team.data?.members ?? [])];

  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="fin-reim">
      <h2 id="fin-reim" style={{ margin: "0 0 4px", fontSize: 17 }}>
        {t("reim.title")}
      </h2>
      <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--color-muted)" }}>{t("reim.help")}</p>
      {s && s.balances.length === 0 && <p style={{ margin: "0 0 8px" }}>{t("reim.square")}</p>}
      {s && s.balances.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          {s.balances.map((b) => (
            <div
              key={b.party}
              data-testid={`reim-${b.party}`}
              style={{ border: "1px solid #e4e1d8", borderRadius: 8, padding: "6px 10px", fontSize: 14 }}
            >
              <b>{name(b.party)}</b>{" "}
              <span style={{ color: b.balanceMinor > 0 ? "#1e8e3e" : "#b3261e" }}>
                {(b.balanceMinor > 0 ? t("reim.isOwed") : t("reim.owes")).replace(
                  "{amount}",
                  money(Math.abs(b.balanceMinor)),
                )}
              </span>
            </div>
          ))}
        </div>
      )}
      {s && s.suggested.length > 0 && (
        <>
          <h3 style={{ margin: "0 0 6px", fontSize: 15 }}>
            {t("reim.settle").replace("{n}", String(s.suggested.length))}
          </h3>
          <ol style={{ margin: "0 0 10px", paddingLeft: 20, display: "grid", gap: 6 }}>
            {s.suggested.map((m) => (
              <li key={`${m.from}-${m.to}`}>
                {t("reim.pays")
                  .replace("{from}", name(m.from))
                  .replace("{to}", name(m.to))
                  .replace("{amount}", money(m.amountMinor))}{" "}
                <button
                  type="button"
                  style={{ ...btn, minHeight: 28, padding: "1px 8px", fontSize: 12 }}
                  disabled={record.isPending}
                  onClick={() => record.mutate({ ...m, note: t("reim.settleNote") })}
                >
                  {t("reim.markPaid")}
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <form
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
        onSubmit={(e) => {
          e.preventDefault();
          const amountMinor = toMinor(f.amount || "0", "BDT") ?? 0;
          if (f.to && f.from !== f.to && amountMinor > 0)
            record.mutate({ from: f.from, to: f.to, amountMinor, ...(f.note.trim() ? { note: f.note.trim() } : {}) });
        }}
      >
        <select
          aria-label={t("reim.from")}
          value={f.from}
          onChange={(e) => setF({ ...f, from: e.target.value })}
          style={input}
        >
          {parties.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.name}
            </option>
          ))}
        </select>
        <span aria-hidden="true">→</span>
        <select
          aria-label={t("reim.to")}
          value={f.to}
          onChange={(e) => setF({ ...f, to: e.target.value })}
          style={input}
        >
          <option value="">{t("reim.to")}</option>
          {parties
            .filter((p) => p.userId !== f.from)
            .map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
        </select>
        <input
          aria-label={t("reim.amount")}
          placeholder={t("reim.amount")}
          inputMode="decimal"
          value={f.amount}
          onChange={(e) => setF({ ...f, amount: e.target.value })}
          style={{ ...input, width: 110 }}
        />
        <input
          aria-label={t("reim.note")}
          placeholder={t("reim.note")}
          maxLength={200}
          value={f.note}
          onChange={(e) => setF({ ...f, note: e.target.value })}
          style={{ ...input, flex: "1 1 160px" }}
        />
        <button type="submit" style={primaryBtn} disabled={record.isPending}>
          {t("reim.record")}
        </button>
        {record.isError && (
          <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
            {record.error.message}
          </span>
        )}
      </form>
      {s && s.history.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer", fontSize: 14 }}>{t("reim.history")}</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: 20, fontSize: 13 }}>
            {s.history.map((h) => (
              <li key={h.id}>
                {h.paidOn} ·{" "}
                {t("reim.paid")
                  .replace("{from}", name(h.from))
                  .replace("{to}", name(h.to))
                  .replace("{amount}", money(h.amountMinor))}
                {h.note ? ` · ${h.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
