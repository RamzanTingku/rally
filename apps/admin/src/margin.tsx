import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "./api";
import { askText } from "./question";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, primaryBtn } from "./ui";

interface Margin {
  state: "not-needed" | "needed" | "requested" | "approved" | "rejected";
  marginBp: number;
  minMarginBp: number;
  note: string | null;
  canDecide: boolean;
}
const pct = (bp: number) => `${(bp / 100).toFixed(1).replace(/\.0$/, "")}%`;
const COLOR = { needed: "#a05a00", requested: "#a05a00", approved: "#1e8e3e", rejected: "#b3261e" } as const;

/** FR-4.4: a quote below the agency's minimum margin waits for the owner before it can be sent. */
export function MarginApproval({ quoteId, version }: { quoteId: string; version: number }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["quote-margin", quoteId, version];
  const margin = useQuery({
    queryKey: key,
    queryFn: () => api<Margin>(`/quotes/${quoteId}/margin`, { token }),
    enabled: Boolean(token),
  });
  const act = useMutation({
    mutationFn: (body?: { approve: boolean; note?: string }) =>
      api<Margin>(`/quotes/${quoteId}/margin/${body ? "decide" : "request"}`, {
        token,
        ...(body ? { body } : { method: "POST" }),
      }),
    onSuccess: (m) => {
      qc.setQueryData(key, m);
      void qc.invalidateQueries({ queryKey: ["quote-approvals"] });
    },
  });
  const m = margin.data;
  if (!m || m.state === "not-needed") return null;
  return (
    <div
      className="r-card"
      role="status"
      data-testid="margin-approval"
      style={{ padding: 14, borderLeft: `4px solid ${COLOR[m.state]}`, display: "grid", gap: 8 }}
    >
      <div style={{ fontWeight: 650 }}>
        {t(`margin.${m.state}` as MessageKey)
          .replace("{margin}", pct(m.marginBp))
          .replace("{min}", pct(m.minMarginBp))}
      </div>
      {m.note && <div style={{ fontSize: 14 }}>“{m.note}”</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!m.canDecide && (m.state === "needed" || m.state === "rejected") && (
          <button type="button" style={primaryBtn} disabled={act.isPending} onClick={() => act.mutate(undefined)}>
            {t("margin.ask")}
          </button>
        )}
        {m.canDecide && (
          <>
            <button
              type="button"
              style={primaryBtn}
              disabled={act.isPending}
              onClick={() => act.mutate({ approve: true })}
            >
              {t("margin.approve")}
            </button>
            <button
              type="button"
              style={btn}
              disabled={act.isPending}
              onClick={async () => {
                const note = (await askText(t("margin.why")))?.trim();
                if (note !== undefined) act.mutate({ approve: false, ...(note ? { note } : {}) });
              }}
            >
              {t("margin.reject")}
            </button>
          </>
        )}
        {act.isError && (
          <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
            {act.error.message}
          </span>
        )}
      </div>
    </div>
  );
}

/** The owner's list of low-margin quotes waiting for them (FR-4.4); nothing for anyone else. */
export function QuoteApprovals() {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const list = useQuery({
    queryKey: ["quote-approvals"],
    queryFn: () =>
      api<{ quotes: { id: string; number: number; title: string; clientName: string }[] }>("/quote-approvals", {
        token,
      }),
    enabled: Boolean(token),
  });
  const quotes = list.data?.quotes ?? [];
  if (quotes.length === 0) return null;
  return (
    <section className="r-card" style={{ padding: 14, borderLeft: "4px solid #a05a00" }} aria-labelledby="q-approvals">
      <h2 id="q-approvals" style={{ margin: "0 0 6px", fontSize: 17 }}>
        {t("margin.waitingForYou").replace("{n}", String(quotes.length))}
      </h2>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {quotes.map((q) => (
          <li key={q.id}>
            <Link to="/quotes/$quoteId" params={{ quoteId: q.id }}>
              {q.title}
            </Link>{" "}
            · {q.clientName}
          </li>
        ))}
      </ul>
    </section>
  );
}
