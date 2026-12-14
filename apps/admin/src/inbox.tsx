import { useQuery } from "@tanstack/react-query";
import { tagged } from "./forms";
import { useState } from "react";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { Avatar, StagePill, WaitBadge } from "./ui";
import { useSession } from "./session";
import { BulkBar, ImportExport } from "./leads-bulk";

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  stage: string;
  channel: string;
  formTitle: string | null;
  answers: { eventType?: string; eventDate?: string; guests?: number; message?: string };
  /** FR-3.4: campaign tags from the share link, e.g. { source: "facebook" }. */
  utm?: Record<string, string>;
  lostReason?: string | null;
  createdAt: string;
  /** When the agency first answered; null while the enquiry waits (FR-3.18). */
  firstReplyAt?: string | null;
  /** FR-3.17 */
  assigneeUserId?: string | null;
  tags?: string[];
}

/** Waiting for the agency's first reply: not answered yet, and not already won or lost. */
export const waitingForReply = (l: Lead) => !l.firstReplyAt && l.stage !== "won" && l.stage !== "lost";

const STAGES = ["new", "contacted", "qualified", "quoted", "won", "lost"] as const;

interface View {
  stage: string;
  q: string;
}

/** Saved inbox filters, per agency, kept in this browser until accounts store them. */
function useSavedViews(tenantId: string | undefined) {
  const key = `rally.inboxViews.${tenantId ?? "none"}`;
  const read = (): (View & { name: string })[] => {
    try {
      return JSON.parse(window.localStorage.getItem(key) ?? "[]") as (View & { name: string })[];
    } catch {
      return [];
    }
  };
  const [list, setList] = useState(read);
  const write = (next: (View & { name: string })[]) => {
    window.localStorage.setItem(key, JSON.stringify(next));
    setList(next);
  };
  return {
    list,
    save: (v: View & { name: string }) => write([...list.filter((x) => x.name !== v.name), v]),
    remove: (name: string) => write(list.filter((x) => x.name !== name)),
  };
}

const PORTAL = ((import.meta.env.VITE_PORTAL_URL as string | undefined) ?? "http://localhost:3001").replace(/\/+$/, "");
export const EVENT_LABELS: Record<string, { en: string; bn: string }> = {
  wedding: { en: "Wedding", bn: "বিয়ে" },
  holud: { en: "Gaye holud", bn: "গায়ে হলুদ" },
  corporate: { en: "Corporate event", bn: "কর্পোরেট ইভেন্ট" },
  birthday: { en: "Birthday", bn: "জন্মদিন" },
  other: { en: "Something else", bn: "অন্য কিছু" },
};

/** FR-3.11 (first slice): every enquiry, newest first. Checks every 5 s until the realtime ticket pushes them. */
export function InboxPage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const [filter, setFilter] = useState<View>({ stage: "", q: "" });
  const views = useSavedViews(session?.tenantId);
  const [viewName, setViewName] = useState("");
  const query = new URLSearchParams({
    ...(filter.stage ? { stage: filter.stage } : {}),
    ...(filter.q.trim() ? { q: filter.q.trim() } : {}),
  }).toString();
  const leads = useQuery({
    queryKey: ["leads", session?.tenantId, query],
    queryFn: () => api<{ leads: Lead[] }>(`/leads${query ? `?${query}` : ""}`, { token: session?.accessToken ?? "" }),
    // Live updates come over the socket; this is only the fallback.
    refetchInterval: 30_000,
    enabled: Boolean(session?.accessToken),
  });
  const link = session?.agencySlug ? `${PORTAL}/${session.agencySlug}/f/enquiry` : null;
  const [copied, setCopied] = useState(false);
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const [chosen, setChosen] = useState<string[]>([]);
  const shown = leads.data?.leads ?? [];
  const allChosen = shown.length > 0 && shown.every((l) => chosen.includes(l.id));
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <main className="r-page" style={{ maxWidth: 1200 }}>
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.inbox")}</h1>
          <p className="r-sub">{t("inbox.lead")}</p>
        </div>
      </header>

      {link && (
        <section aria-label={t("inbox.share")} style={card}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{t("inbox.share")}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 14 }}
            >
              {link}
            </a>
            <button
              type="button"
              style={small}
              onClick={() => {
                void navigator.clipboard?.writeText(link);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? t("inbox.copied") : t("inbox.copy")}
            </button>
            <a
              style={{
                ...small,
                display: "inline-flex",
                alignItems: "center",
                background: "#1e8e3e",
                color: "#fff",
                textDecoration: "none",
                border: 0,
              }}
              href={`https://wa.me/?text=${encodeURIComponent(tagged(link, "whatsapp"))}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("inbox.whatsapp")}
            </a>
          </div>
        </section>
      )}

      <div role="search" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <input
          type="search"
          aria-label={t("inbox.search")}
          placeholder={t("inbox.search")}
          value={filter.q}
          onChange={(e) => setFilter({ ...filter, q: e.target.value })}
          style={{ ...small, minWidth: 240, fontWeight: 400, cursor: "text" }}
        />
        <select
          aria-label={t("inbox.stage")}
          value={filter.stage}
          onChange={(e) => setFilter({ ...filter, stage: e.target.value })}
          style={small}
        >
          <option value="">{t("inbox.allStages")}</option>
          {STAGES.map((st) => (
            <option key={st} value={st}>
              {t(`stage.${st}` as MessageKey)}
            </option>
          ))}
        </select>
        {views.list.map((v) => (
          <span key={v.name} style={{ display: "inline-flex" }}>
            <button
              type="button"
              onClick={() => setFilter({ stage: v.stage, q: v.q })}
              style={{ ...small, borderRadius: "8px 0 0 8px" }}
            >
              {v.name}
            </button>
            <button
              type="button"
              aria-label={`${t("inbox.deleteView")} ${v.name}`}
              onClick={() => views.remove(v.name)}
              style={{ ...small, borderRadius: "0 8px 8px 0", borderLeft: 0 }}
            >
              ×
            </button>
          </span>
        ))}
        {(filter.stage || filter.q.trim()) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (viewName.trim()) views.save({ name: viewName.trim(), ...filter });
              setViewName("");
            }}
            style={{ display: "inline-flex", gap: 4 }}
          >
            <input
              aria-label={t("inbox.viewName")}
              placeholder={t("inbox.viewName")}
              value={viewName}
              onChange={(e) => setViewName(e.target.value)}
              style={{ ...small, fontWeight: 400, width: 140 }}
            />
            <button type="submit" style={small}>
              {t("inbox.saveView")}
            </button>
          </form>
        )}
        <span style={{ marginLeft: "auto" }}>
          <ImportExport query={query} />
        </span>
      </div>

      {chosen.length > 0 && <BulkBar ids={chosen} onDone={() => setChosen([])} />}

      {leads.isError && <p role="alert">{t("inbox.failed")}</p>}
      {leads.data && leads.data.leads.length === 0 && (
        <p style={{ ...card, color: "var(--color-muted)" }}>{t("inbox.empty")}</p>
      )}
      {leads.data && leads.data.leads.length > 0 && (
        <div className="r-card" style={{ overflow: "hidden" }}>
          <table className="r-table">
            <thead>
              <tr style={{ textAlign: "left", fontSize: 13, color: "var(--color-muted)" }}>
                <th style={{ ...th, width: 32, paddingRight: 0 }}>
                  <input
                    type="checkbox"
                    aria-label={t("bulk.chooseAll")}
                    checked={allChosen}
                    onChange={() => setChosen(allChosen ? [] : shown.map((l) => l.id))}
                  />
                </th>
                <th style={th}>{t("inbox.who")}</th>
                <th style={th}>{t("inbox.what")}</th>
                <th style={th}>{t("inbox.stage")}</th>
                <th style={th}>{t("inbox.when")}</th>
              </tr>
            </thead>
            <tbody>
              {leads.data.leads.map((l) => (
                <tr key={l.id}>
                  <td style={{ ...td, width: 32, paddingRight: 0 }}>
                    <input
                      type="checkbox"
                      aria-label={t("bulk.choose").replace("{name}", l.name)}
                      checked={chosen.includes(l.id)}
                      onChange={() => toggle(l.id)}
                    />
                  </td>
                  <td style={td}>
                    <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                      <Avatar name={l.name} size={36} />
                      <div>
                        <div style={{ fontWeight: 650 }}>{l.name}</div>
                        <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                          <a
                            className="r-phone"
                            href={`https://wa.me/${l.phone.replace(/^\+/, "")}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {l.phone}
                          </a>
                          {l.email ? ` · ${l.email}` : ""}
                        </div>
                        {l.utm?.source && (
                          <div style={{ fontSize: 12, color: "var(--color-muted)" }}>
                            {t("inbox.via").replace(
                              "{source}",
                              [l.utm.source, l.utm.campaign].filter(Boolean).join(" · "),
                            )}
                          </div>
                        )}
                        {l.tags && l.tags.length > 0 && (
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                            {l.tags.map((tag) => (
                              <span
                                key={tag}
                                style={{ fontSize: 12, padding: "1px 8px", borderRadius: 999, background: "#eef2f7" }}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td style={td}>
                    <div>
                      {(l.answers.eventType && EVENT_LABELS[l.answers.eventType]?.[lang]) ?? l.answers.eventType ?? "—"}
                    </div>
                    <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                      {[
                        l.answers.eventDate &&
                          new Date(l.answers.eventDate).toLocaleDateString(locale, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          }),
                        l.answers.guests !== undefined && `${l.answers.guests} ${t("inbox.guests")}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    {l.answers.message && <div style={{ fontSize: 13, marginTop: 4 }}>“{l.answers.message}”</div>}
                  </td>
                  <td style={td}>
                    <StagePill stage={l.stage} label={t(`stage.${l.stage}` as MessageKey)} />
                  </td>
                  <td style={{ ...td, fontSize: 13, whiteSpace: "nowrap" }}>
                    {new Date(l.createdAt).toLocaleString(locale, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {waitingForReply(l) && (
                      <div style={{ marginTop: 4 }}>
                        <WaitBadge since={l.createdAt} label={t("reply.waiting")} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

const card = {
  background: "#fff",
  padding: "18px 20px",
  borderRadius: 14,
  margin: "0 0 16px",
  border: "1px solid var(--line)",
  boxShadow: "var(--shadow-1)",
} as const;
const small = {
  padding: "0 14px",
  height: 38,
  borderRadius: 9,
  border: "1.5px solid #d8d5cc",
  background: "#fff",
  font: "inherit",
  fontSize: 14,
  fontWeight: 600,
  cursor: "pointer",
} as const;
const th = { padding: "12px 18px", fontWeight: 600 } as const;
const td = { padding: "14px 18px", verticalAlign: "top" } as const;
